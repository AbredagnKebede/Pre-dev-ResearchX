import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LLMProviderName } from '../types/llm.types';

export class ProviderHealthDto {
  @ApiProperty({
    description: 'Provider name',
    enum: ['openai', 'anthropic', 'google'],
    example: 'openai',
  })
  provider!: LLMProviderName;

  @ApiProperty({
    description: 'Health status of the provider',
    enum: ['healthy', 'degraded', 'down'],
    example: 'healthy',
  })
  status!: 'healthy' | 'degraded' | 'down';

  @ApiProperty({
    description: 'Last time the health check was performed',
    example: '2024-01-15T10:30:00.000Z',
  })
  lastChecked!: Date;

  @ApiPropertyOptional({
    description: 'Response time in milliseconds',
    example: 125,
  })
  responseTimeMs?: number;

  @ApiPropertyOptional({
    description: 'Error message if the provider is down',
    example: 'API key invalid',
  })
  error?: string;
}

