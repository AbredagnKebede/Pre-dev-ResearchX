import { BadRequestException } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { ChatService } from './chat.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { LLMAdapterService } from '../../ai/llm/services/llm-adapter.service';
import { PineconeService } from '../../../common/pinecone/pinecone.service';
import { RbacService } from '../../collaboration/services/rbac.service';
import { BillingService } from '../../billing/services/billing.service';
import { UsageCounterService } from '../../billing/services/usage-counter.service';

type PrismaMock = {
  researchProject: { findUnique: jest.Mock };
  reportVersion: { findFirst: jest.Mock };
  mrpChunk: { findFirst: jest.Mock; findMany: jest.Mock };
  chatMessage: {
    createMany: jest.Mock;
    findMany: jest.Mock;
    count: jest.Mock;
    deleteMany: jest.Mock;
  };
};

describe('ChatService', () => {
  let prisma: PrismaMock;
  let llmAdapter: { embed: jest.Mock; chat: jest.Mock };
  let pineconeService: { queryVectors: jest.Mock };
  let rbacService: { checkMinimumRole: jest.Mock };
  let billingService: { getUserTier: jest.Mock };
  let usageCounterService: {
    claimChatMessage: jest.Mock;
    refundChatMessage: jest.Mock;
  };
  let service: ChatService;

  // Exposes the private members under test without leaking `any` into the suite.
  type ChatServiceInternals = {
    extractCitations(
      content: string,
      chunks: Array<{ sectionName: string; chunkIndex: number }>
    ): Array<{ section_name: string; chunk_index: number }>;
    preview(content: string): string;
  };
  const internals = () => service as unknown as ChatServiceInternals;

  beforeEach(() => {
    prisma = {
      researchProject: { findUnique: jest.fn() },
      reportVersion: { findFirst: jest.fn() },
      mrpChunk: { findFirst: jest.fn(), findMany: jest.fn() },
      chatMessage: {
        createMany: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        deleteMany: jest.fn(),
      },
    };
    llmAdapter = { embed: jest.fn(), chat: jest.fn() };
    pineconeService = { queryVectors: jest.fn() };
    rbacService = { checkMinimumRole: jest.fn() };
    billingService = { getUserTier: jest.fn() };
    usageCounterService = {
      claimChatMessage: jest.fn(),
      refundChatMessage: jest.fn(),
    };

    service = new ChatService(
      prisma as unknown as PrismaService,
      llmAdapter as unknown as LLMAdapterService,
      pineconeService as unknown as PineconeService,
      rbacService as unknown as RbacService,
      billingService as unknown as BillingService,
      usageCounterService as unknown as UsageCounterService
    );

    prisma.researchProject.findUnique.mockResolvedValue({
      id: 'project-1',
      ownerId: 'owner-1',
    });
    prisma.reportVersion.findFirst.mockResolvedValue({
      id: 'version-1',
      versionNumber: 2,
    });
    prisma.mrpChunk.findFirst.mockResolvedValue({ id: 'chunk-ready' });
    billingService.getUserTier.mockResolvedValue({ tier: 'premium' });
    usageCounterService.claimChatMessage.mockResolvedValue(undefined);
    usageCounterService.refundChatMessage.mockResolvedValue(undefined);
    llmAdapter.embed.mockResolvedValue({ embeddings: [[0.1, 0.2, 0.3]] });
    pineconeService.queryVectors.mockResolvedValue({
      matches: [
        { id: 'vector-b', score: 0.9 },
        { id: 'vector-a', score: 0.8 },
      ],
    });
    prisma.mrpChunk.findMany.mockResolvedValue([
      {
        sectionName: 'Second',
        chunkIndex: 1,
        content: 'second content',
        pineconeVectorId: 'vector-a',
        reportVersionId: 'version-1',
      },
      {
        sectionName: 'First',
        chunkIndex: 0,
        content: 'first content',
        pineconeVectorId: 'vector-b',
        reportVersionId: 'version-1',
      },
    ]);
    llmAdapter.chat.mockResolvedValue({
      content: 'Answer [Source 1]',
      usage: { total_tokens: 12 },
    });
    prisma.chatMessage.createMany.mockResolvedValue({ count: 2 });
  });

  afterEach(() => jest.restoreAllMocks());

  describe('sendMessage', () => {
    it('should_claim_usage_before_provider_work_and_keep_pinecone_order_when_successful', async () => {
      const result = await service.sendMessage('project-1', 'user-1', {
        message: 'What changed?',
      });

      expect(
        usageCounterService.claimChatMessage.mock.invocationCallOrder[0]!
      ).toBeLessThan(llmAdapter.embed.mock.invocationCallOrder[0]!);
      expect(llmAdapter.embed).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gemini-embedding-001' })
      );
      expect(llmAdapter.chat).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gemini-2.5-flash' })
      );
      expect(pineconeService.queryVectors).toHaveBeenCalledWith(
        [0.1, 0.2, 0.3],
        { research_project_id: 'project-1', report_version_id: 'version-1' },
        5
      );
      expect(result.sources.map(source => source.section_name)).toEqual([
        'First',
        'Second',
      ]);
      expect(result.citations).toEqual([
        { section_name: 'First', chunk_index: 0 },
      ]);
    });

    it('should_refund_reserved_usage_when_retrieval_fails_before_persistence', async () => {
      pineconeService.queryVectors.mockResolvedValueOnce({ matches: [] });

      await expect(
        service.sendMessage('project-1', 'user-1', { message: 'No context?' })
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(usageCounterService.refundChatMessage).toHaveBeenCalledWith(
        'user-1',
        'project-1'
      );
      expect(prisma.chatMessage.createMany).not.toHaveBeenCalled();
    });

    it('should_reject_when_no_ready_report_version_exists', async () => {
      prisma.reportVersion.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.sendMessage('project-1', 'user-1', { message: 'Ready?' })
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(usageCounterService.claimChatMessage).not.toHaveBeenCalled();
    });

    it('should_reject_missing_project_and_missing_embeddings_before_reserving_usage', async () => {
      prisma.researchProject.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.sendMessage('missing-project', 'user-1', { message: 'Hello' })
      ).rejects.toThrow('Research project not found');

      prisma.researchProject.findUnique.mockResolvedValueOnce({
        id: 'project-1',
        ownerId: 'owner-1',
      });
      prisma.mrpChunk.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.sendMessage('project-1', 'user-1', { message: 'Hello' })
      ).rejects.toThrow('Report embeddings not ready');

      expect(usageCounterService.claimChatMessage).not.toHaveBeenCalled();
    });

    it('should_refund_usage_when_embedding_or_chunk_retrieval_yields_no_context', async () => {
      llmAdapter.embed.mockResolvedValueOnce({ embeddings: [] });
      await expect(
        service.sendMessage('project-1', 'user-1', { message: 'Hello' })
      ).rejects.toThrow('Unable to generate embedding');
      expect(usageCounterService.refundChatMessage).toHaveBeenCalledTimes(1);

      pineconeService.queryVectors.mockResolvedValueOnce({
        matches: [{ id: 'missing-vector' }],
      });
      prisma.mrpChunk.findMany.mockResolvedValueOnce([]);
      await expect(
        service.sendMessage('project-1', 'user-1', { message: 'Hello again' })
      ).rejects.toThrow('No relevant context');
      expect(usageCounterService.refundChatMessage).toHaveBeenCalledTimes(2);
    });

    it('should_filter_unusable_matches_and_refund_when_no_valid_vector_ids_remain', async () => {
      pineconeService.queryVectors.mockResolvedValueOnce({
        matches: [{ score: 0.9 }, { id: '', score: 'bad-score' }],
      });

      await expect(
        service.sendMessage('project-1', 'user-1', {
          message: 'No usable match ids',
        })
      ).rejects.toThrow('No relevant context');

      expect(prisma.mrpChunk.findMany).not.toHaveBeenCalled();
      expect(usageCounterService.refundChatMessage).toHaveBeenCalledWith(
        'user-1',
        'project-1'
      );
    });

    it('should_treat_missing_match_arrays_as_no_relevant_context', async () => {
      pineconeService.queryVectors.mockResolvedValueOnce({});

      await expect(
        service.sendMessage('project-1', 'user-1', {
          message: 'No matches property',
        })
      ).rejects.toThrow('No relevant context');

      expect(usageCounterService.refundChatMessage).toHaveBeenCalledWith(
        'user-1',
        'project-1'
      );
    });

    it('should_sort_unknown_chunks_after_ranked_matches_when_present', async () => {
      prisma.mrpChunk.findMany.mockResolvedValueOnce([
        {
          sectionName: 'Unknown',
          chunkIndex: 9,
          content: 'unknown content',
          pineconeVectorId: 'unknown-vector',
          reportVersionId: 'version-1',
        },
        {
          sectionName: 'First',
          chunkIndex: 0,
          content: 'first content',
          pineconeVectorId: 'vector-b',
          reportVersionId: 'version-1',
        },
      ]);

      const result = await service.sendMessage('project-1', 'user-1', {
        message: 'Order?',
      });

      expect(result.sources.map(source => source.section_name)).toEqual([
        'First',
        'Unknown',
      ]);
    });

    it('should_rank_two_unknown_chunks_via_the_fallback_on_both_sides', async () => {
      pineconeService.queryVectors.mockResolvedValueOnce({
        matches: [{ id: 'known-vector', score: 0.5 }],
      });
      prisma.mrpChunk.findMany.mockResolvedValueOnce([
        {
          sectionName: 'UnknownA',
          chunkIndex: 7,
          content: 'a',
          pineconeVectorId: 'orphan-a',
          reportVersionId: 'version-1',
        },
        {
          sectionName: 'UnknownB',
          chunkIndex: 8,
          content: 'b',
          pineconeVectorId: 'orphan-b',
          reportVersionId: 'version-1',
        },
      ]);

      const result = await service.sendMessage('project-1', 'user-1', {
        message: 'Both unknown',
      });

      // Both chunks fall back to MAX_SAFE_INTEGER so order is preserved.
      expect(result.sources.map(source => source.section_name)).toEqual([
        'UnknownA',
        'UnknownB',
      ]);
    });

    it('should_store_zero_assistant_tokens_when_provider_omits_usage', async () => {
      llmAdapter.chat.mockResolvedValueOnce({
        content: 'Answer without usage [Source 2]',
      });

      const result = await service.sendMessage('project-1', 'user-1', {
        message: 'Usage missing?',
      });

      expect(prisma.chatMessage.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.arrayContaining([
            expect.objectContaining({ role: 'assistant', tokensUsed: 0 }),
          ]),
        })
      );
      expect(result.citations).toEqual([
        { section_name: 'Second', chunk_index: 1 },
      ]);
    });

    it('should_fall_back_to_deterministic_sources_when_model_omits_citations', async () => {
      llmAdapter.chat.mockResolvedValueOnce({
        content: 'Answer without explicit citations',
        usage: { total_tokens: 8 },
      });

      const result = await service.sendMessage('project-1', 'user-1', {
        message: 'Summarize the report',
      });

      expect(result.citations).toEqual([
        { section_name: 'First', chunk_index: 0 },
        { section_name: 'Second', chunk_index: 1 },
      ]);
    });

    it('should_preserve_the_original_error_when_the_refund_itself_fails', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      pineconeService.queryVectors.mockResolvedValueOnce({ matches: [] });
      usageCounterService.refundChatMessage.mockRejectedValueOnce(
        new Error('refund backend down')
      );

      await expect(
        service.sendMessage('project-1', 'user-1', { message: 'boom' })
      ).rejects.toThrow('No relevant context');

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('user-1'),
        expect.any(String)
      );
    });

    it('should_log_stringified_reason_when_a_failed_refund_rejects_with_non_error', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      pineconeService.queryVectors.mockResolvedValueOnce({ matches: [] });
      usageCounterService.refundChatMessage.mockRejectedValueOnce('refund-str');

      await expect(
        service.sendMessage('project-1', 'user-1', { message: 'boom' })
      ).rejects.toThrow('No relevant context');

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('user-1'),
        'refund-str'
      );
    });
  });

  describe('getChatHistory', () => {
    it('should_return_paginated_history_with_provided_pagination_when_called', async () => {
      prisma.chatMessage.findMany.mockResolvedValue([
        {
          id: 'message-1',
          role: 'assistant',
          content: 'hello',
          tokensUsed: 10,
          createdAt: new Date('2026-05-17T00:00:00.000Z'),
        },
      ]);
      prisma.chatMessage.count.mockResolvedValue(1);

      const result = await service.getChatHistory('project-1', 'user-1', 2, 10);

      expect(prisma.chatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 10 })
      );
      expect(result.pagination).toMatchObject({ page: 2, limit: 10, total: 1 });
    });

    it('should_omit_zero_token_counts_when_building_history', async () => {
      prisma.chatMessage.findMany.mockResolvedValue([
        {
          id: 'message-1',
          role: 'assistant',
          content: 'hello',
          tokensUsed: 0,
          createdAt: new Date('2026-05-17T00:00:00.000Z'),
        },
      ]);
      prisma.chatMessage.count.mockResolvedValue(1);

      const result = await service.getChatHistory('project-1', 'user-1');

      expect(result.data[0]?.tokensUsed).toBeUndefined();
      expect(result.pagination.totalPages).toBe(1);
    });
  });

  describe('clearChatHistory', () => {
    it('should_delete_only_the_requesting_users_messages_when_called', async () => {
      prisma.chatMessage.deleteMany.mockResolvedValue({ count: 2 });

      await service.clearChatHistory('project-1', 'user-1');

      expect(prisma.chatMessage.deleteMany).toHaveBeenCalledWith({
        where: { researchProjectId: 'project-1', userId: 'user-1' },
      });
    });
  });

  describe('citation extraction', () => {
    it('should_extract_legacy_and_source_citations_and_dedupe_when_present', () => {
      const citations = internals().extractCitations(
        'See [Section: Market__0] and [Section: Market]. Also [Source 1] [Source 1].',
        [
          { sectionName: 'Market__0', chunkIndex: 0 },
          { sectionName: 'Finance__0', chunkIndex: 1 },
        ]
      );
      const legacyCitations = internals().extractCitations(
        'See [Section: Market].',
        [{ sectionName: 'Market__0', chunkIndex: 0 }]
      );

      expect(citations).toEqual([
        { section_name: 'Market__0', chunk_index: 0 },
      ]);
      expect(legacyCitations).toEqual([
        { section_name: 'Market__0', chunk_index: 0 },
      ]);
    });

    it('should_ignore_invalid_source_and_legacy_markers_when_present', () => {
      const citations = internals().extractCitations(
        'See [Source 0] [Source 99] and [Section: Missing].',
        [{ sectionName: 'Market__0', chunkIndex: 0 }]
      );

      expect(citations).toEqual([]);
    });

    it('should_truncate_long_previews_deterministically_when_called', () => {
      const preview = internals().preview(`${'word '.repeat(100)}`);

      expect(preview).toHaveLength(280);
      expect(preview.endsWith('...')).toBe(true);
    });
  });
});
