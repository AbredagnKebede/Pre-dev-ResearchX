import { BadRequestException } from '@nestjs/common';
import { ChatService } from './chat.service';

describe('ChatService', () => {
  const prisma = {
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
  const llmAdapter = {
    embed: jest.fn(),
    chat: jest.fn(),
  };
  const pineconeService = {
    queryVectors: jest.fn(),
  };
  const rbacService = {
    checkMinimumRole: jest.fn(),
  };
  const billingService = {
    getUserTier: jest.fn(),
  };
  const usageCounterService = {
    claimChatMessage: jest.fn(),
    refundChatMessage: jest.fn(),
  };

  let service: ChatService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new ChatService(
      prisma as any,
      llmAdapter as any,
      pineconeService as any,
      rbacService as any,
      billingService as any,
      usageCounterService as any,
    );
    prisma.researchProject.findUnique.mockResolvedValue({ id: 'project-1', ownerId: 'owner-1' });
    prisma.reportVersion.findFirst.mockResolvedValue({ id: 'version-1', versionNumber: 2 });
    prisma.mrpChunk.findFirst.mockResolvedValue({ id: 'chunk-ready' });
    billingService.getUserTier.mockResolvedValue({ tier: 'premium' });
    usageCounterService.claimChatMessage.mockResolvedValue(undefined);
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

  it('claims usage before provider work and preserves Pinecone relevance order', async () => {
    const result = await service.sendMessage('project-1', 'user-1', {
      message: 'What changed?',
    });

    expect(usageCounterService.claimChatMessage.mock.invocationCallOrder[0]!).toBeLessThan(
      llmAdapter.embed.mock.invocationCallOrder[0]!,
    );
    expect(llmAdapter.embed).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gemini-embedding-001' }),
    );
    expect(pineconeService.queryVectors).toHaveBeenCalledWith(
      [0.1, 0.2, 0.3],
      { research_project_id: 'project-1', report_version_id: 'version-1' },
      5,
    );
    expect(result.sources.map((source) => source.section_name)).toEqual(['First', 'Second']);
    expect(result.citations).toEqual([{ section_name: 'First', chunk_index: 0 }]);
  });

  it('refunds reserved usage when retrieval fails before an answer is persisted', async () => {
    pineconeService.queryVectors.mockResolvedValueOnce({ matches: [] });

    await expect(
      service.sendMessage('project-1', 'user-1', { message: 'No context?' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(usageCounterService.refundChatMessage).toHaveBeenCalledWith('user-1', 'project-1');
    expect(prisma.chatMessage.createMany).not.toHaveBeenCalled();
  });

  it('rejects chat before a ready report version exists', async () => {
    prisma.reportVersion.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.sendMessage('project-1', 'user-1', { message: 'Ready?' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(usageCounterService.claimChatMessage).not.toHaveBeenCalled();
  });

  it('rejects missing projects and missing embeddings before reserving usage', async () => {
    prisma.researchProject.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.sendMessage('missing-project', 'user-1', { message: 'Hello' }),
    ).rejects.toThrow('Research project not found');

    prisma.researchProject.findUnique.mockResolvedValueOnce({ id: 'project-1', ownerId: 'owner-1' });
    prisma.mrpChunk.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.sendMessage('project-1', 'user-1', { message: 'Hello' }),
    ).rejects.toThrow('Report embeddings not ready');

    expect(usageCounterService.claimChatMessage).not.toHaveBeenCalled();
  });

  it('refunds usage when embedding or DB chunk retrieval produces no usable context', async () => {
    llmAdapter.embed.mockResolvedValueOnce({ embeddings: [] });
    await expect(
      service.sendMessage('project-1', 'user-1', { message: 'Hello' }),
    ).rejects.toThrow('Unable to generate embedding');
    expect(usageCounterService.refundChatMessage).toHaveBeenCalledTimes(1);

    pineconeService.queryVectors.mockResolvedValueOnce({ matches: [{ id: 'missing-vector' }] });
    prisma.mrpChunk.findMany.mockResolvedValueOnce([]);
    await expect(
      service.sendMessage('project-1', 'user-1', { message: 'Hello again' }),
    ).rejects.toThrow('No relevant context');
    expect(usageCounterService.refundChatMessage).toHaveBeenCalledTimes(2);
  });

  it('filters unusable Pinecone matches and refunds when no valid vector IDs remain', async () => {
    pineconeService.queryVectors.mockResolvedValueOnce({
      matches: [{ score: 0.9 }, { id: '', score: 'bad-score' }],
    });

    await expect(
      service.sendMessage('project-1', 'user-1', { message: 'No usable match ids' }),
    ).rejects.toThrow('No relevant context');

    expect(prisma.mrpChunk.findMany).not.toHaveBeenCalled();
    expect(usageCounterService.refundChatMessage).toHaveBeenCalledWith('user-1', 'project-1');
  });

  it('handles missing Pinecone match arrays as no relevant context', async () => {
    pineconeService.queryVectors.mockResolvedValueOnce({});

    await expect(
      service.sendMessage('project-1', 'user-1', { message: 'No matches property' }),
    ).rejects.toThrow('No relevant context');

    expect(usageCounterService.refundChatMessage).toHaveBeenCalledWith('user-1', 'project-1');
  });

  it('sorts unknown returned DB chunks after ranked Pinecone matches', async () => {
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

    expect(result.sources.map((source) => source.section_name)).toEqual(['First', 'Unknown']);
  });

  it('stores zero assistant tokens when the provider omits usage', async () => {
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
      }),
    );
    expect(result.citations).toEqual([{ section_name: 'Second', chunk_index: 1 }]);
  });

  it('extracts legacy section citations and deduplicates repeated source references', () => {
    const citations = (service as any).extractCitations(
      'See [Section: Market__0] and [Section: Market]. Also [Source 1] [Source 1].',
      [
        { sectionName: 'Market__0', chunkIndex: 0 },
        { sectionName: 'Finance__0', chunkIndex: 1 },
      ],
    );
    const legacyCitations = (service as any).extractCitations(
      'See [Section: Market].',
      [{ sectionName: 'Market__0', chunkIndex: 0 }],
    );

    expect(citations).toEqual([{ section_name: 'Market__0', chunk_index: 0 }]);
    expect(legacyCitations).toEqual([{ section_name: 'Market__0', chunk_index: 0 }]);
  });

  it('ignores invalid source and legacy citation markers', () => {
    const citations = (service as any).extractCitations(
      'See [Source 0] [Source 99] and [Section: Missing].',
      [{ sectionName: 'Market__0', chunkIndex: 0 }],
    );

    expect(citations).toEqual([]);
  });

  it('falls back to deterministic sources when the model omits citations', async () => {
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

  it('returns paginated chat history with validated pagination values from the controller', async () => {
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
      expect.objectContaining({ skip: 10, take: 10 }),
    );
    expect(result.pagination).toMatchObject({ page: 2, limit: 10, total: 1 });
  });

  it('omits zero token counts from chat history responses', async () => {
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

  it('truncates long source previews deterministically', () => {
    const preview = (service as any).preview(`${'word '.repeat(100)}`);

    expect(preview).toHaveLength(280);
    expect(preview.endsWith('...')).toBe(true);
  });

  it('clears only the requesting user chat history for the project', async () => {
    prisma.chatMessage.deleteMany.mockResolvedValue({ count: 2 });

    await service.clearChatHistory('project-1', 'user-1');

    expect(prisma.chatMessage.deleteMany).toHaveBeenCalledWith({
      where: { researchProjectId: 'project-1', userId: 'user-1' },
    });
  });
});
