import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './guards/admin.guard';
import { LLMKeyPoolService } from '../ai/llm/keypool/key-pool.service';
import type { LLMProviderName } from '../ai/llm/types/llm.types';
import type {
  KeyDetail,
  KeyPoolSnapshot,
  KeyRestoreResult,
} from '../ai/llm/keypool/key-pool.types';

/**
 * Admin runbook surface for the multi-key rotation pool. Provides:
 *   - `GET  /admin/llm/keys`                       — counts across every provider
 *   - `GET  /admin/llm/keys/:provider`             — per-key detail for one provider
 *   - `POST /admin/llm/keys/:provider/:keyId/restore` — force a key back to `available`
 *
 * The restore endpoint is the operator escape hatch for the "key revoked
 * after env-fix" workflow: when on-call rotates a leaked key upstream and
 * updates the `.env`, restart isn't strictly required — they can poke the
 * keypool state in Redis via this endpoint and the next lease will succeed.
 *
 * All endpoints are gated by the same `JwtAuthGuard` that protects the
 * existing dead-letter admin controller; this keeps the auth surface
 * uniform and avoids accidentally exposing pool internals on a less-guarded
 * path.
 */
const PROVIDERS = ['google', 'groq', 'openrouter'] as const;
type AdminProvider = (typeof PROVIDERS)[number];

interface ProviderKeyView {
  provider: AdminProvider;
  configured: Array<{ keyId: string; slot: number }>;
  snapshot: KeyPoolSnapshot;
  keys: KeyDetail[];
}

interface MultiProviderView {
  poolEnabled: boolean;
  providers: ProviderKeyView[];
}

@ApiTags('Admin — LLM Key Pool')
@Controller('admin/llm/keys')
@UseGuards(JwtAuthGuard, AdminGuard)
@ApiBearerAuth()
export class KeyPoolAdminController {
  constructor(private readonly keyPool: LLMKeyPoolService) {}

  @Get()
  @ApiOperation({
    summary: 'List pool state for every provider (snapshot + per-key detail)',
  })
  @ApiResponse({
    status: 200,
    description: 'Aggregate runbook view across providers',
  })
  async listAll(): Promise<MultiProviderView> {
    const providers = await Promise.all(
      PROVIDERS.map(p => this.buildProviderView(p))
    );
    return {
      poolEnabled: this.keyPool.isEnabled(),
      providers,
    };
  }

  @Get(':provider')
  @ApiOperation({ summary: 'Pool state for a single provider' })
  @ApiResponse({ status: 200, description: 'Snapshot + per-key detail' })
  @ApiResponse({ status: 400, description: 'Unknown provider' })
  async listOne(@Param('provider') provider: string): Promise<ProviderKeyView> {
    return this.buildProviderView(this.assertProvider(provider));
  }

  @Post(':provider/:keyId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Force a key back to `available`, clearing all counters',
    description:
      'Use after fixing the upstream cause (key rotated, credits topped up, etc.). ' +
      'The restored state is logged at WARN level and emits the ' +
      '`llm_keypool_admin_restore_total` metric so audit trails capture every override.',
  })
  @ApiResponse({ status: 200, description: 'Key restored' })
  @ApiResponse({ status: 400, description: 'Unknown provider' })
  @ApiResponse({ status: 404, description: 'Unknown key_id for this provider' })
  async restore(
    @Param('provider') provider: string,
    @Param('keyId') keyId: string
  ): Promise<KeyRestoreResult> {
    const knownProvider = this.assertProvider(provider);
    try {
      return await this.keyPool.restoreKey(knownProvider, keyId);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('not found')) {
        throw new NotFoundException(msg);
      }
      throw error;
    }
  }

  // ─── private ─────────────────────────────────────────────────────────────

  private assertProvider(provider: string): AdminProvider {
    if (!(PROVIDERS as readonly string[]).includes(provider)) {
      throw new BadRequestException(
        `Unknown provider: ${provider}. Allowed: ${PROVIDERS.join(', ')}`
      );
    }
    return provider as AdminProvider;
  }

  private async buildProviderView(
    provider: AdminProvider
  ): Promise<ProviderKeyView> {
    const [snapshot, keys] = await Promise.all([
      this.keyPool.getSnapshot(provider as LLMProviderName),
      this.keyPool.getKeyDetails(provider as LLMProviderName),
    ]);
    return {
      provider,
      configured: this.keyPool.listConfiguredKeys(provider as LLMProviderName),
      snapshot,
      keys,
    };
  }
}
