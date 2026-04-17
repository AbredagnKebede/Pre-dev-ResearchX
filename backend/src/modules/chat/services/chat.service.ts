import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { LLMAdapterService } from '../../ai/llm/services/llm-adapter.service';
import { PineconeService } from '../../../common/pinecone/pinecone.service';
import { RbacService } from '../../collaboration/services/rbac.service';
import {
  SendChatMessageDto,
  ChatResponseDto,
  PaginatedChatHistoryDto,
} from '../dto/chat-message.dto';

const TIER_CHAT_LIMITS: Record<string, number> = {
  free: 50,
  basic: 500,
  premium: 5000,
  enterprise: Infinity,
};

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llmAdapter: LLMAdapterService,
    private readonly pineconeService: PineconeService,
    private readonly rbacService: RbacService,
  ) {}

  async sendMessage(
    researchProjectId: string,
    userId: string,
    dto: SendChatMessageDto,
  ): Promise<ChatResponseDto> {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'viewer');

    const project = await this.prisma.researchProject.findUnique({
      where: { id: researchProjectId },
      include: {
        owner: {
          include: {
            subscriptions: {
              where: { status: 'active' },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Research project not found');
    }

    const tier = project.owner.subscriptions[0]?.tier || 'free';
    const chatLimit = TIER_CHAT_LIMITS[tier] || 50;

    const messageCount = await this.prisma.chatMessage.count({
      where: {
        researchProjectId,
        userId,
      },
    });

    if (messageCount >= chatLimit) {
      throw new ForbiddenException(
        `Chat message limit reached for ${tier} tier (${chatLimit} messages per project)`,
      );
    }

    const chunks = await this.prisma.mrpChunk.findFirst({
      where: { researchProjectId },
    });

    if (!chunks) {
      throw new BadRequestException(
        'Report embeddings not ready. Please wait for processing.',
      );
    }

    const queryEmbedding = await this.llmAdapter.embed({
      input: dto.message,
      tenant_id: project.ownerId,
      tenant_tier: tier,
    });

    const [queryVector] = queryEmbedding.embeddings;
    if (!queryVector) {
      throw new BadRequestException('Unable to generate embedding for query');
    }

    const queryResult = await this.pineconeService.queryVectors(
      queryVector,
      { research_project_id: researchProjectId },
      5,
    );

    const vectorIds =
      queryResult.matches?.map((match) => match.id as string) || [];

    if (vectorIds.length === 0) {
      throw new BadRequestException('No relevant context found in report');
    }

    const relevantChunks = await this.prisma.mrpChunk.findMany({
      where: {
        researchProjectId,
        pineconeVectorId: { in: vectorIds },
      },
      orderBy: {
        chunkIndex: 'asc',
      },
    });

    const contextText = relevantChunks
      .map((chunk) => `[Section: ${chunk.sectionName}]\n${chunk.content}`)
      .join('\n\n---\n\n');

    const systemPrompt = `You are a research assistant. Answer questions based ONLY on the provided research report context. Cite sources using [Section: X] format. If the answer cannot be found in the context, say "I don't have enough information in the report to answer this question."`;

    const userPrompt = `Context:\n${contextText}\n\nQuestion: ${dto.message}`;

    const chatResponse = await this.llmAdapter.chat({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      model: 'gemini-2.5-flash',
      temperature: 0.3,
      research_project_id: researchProjectId,
      tenant_id: project.ownerId,
      tenant_tier: tier,
    });

    const assistantContent = chatResponse.content;

    await this.prisma.chatMessage.createMany({
      data: [
        {
          researchProjectId,
          userId,
          role: 'user',
          content: dto.message,
        },
        {
          researchProjectId,
          userId,
          role: 'assistant',
          content: assistantContent,
          tokensUsed: chatResponse.usage.total_tokens,
        },
      ],
    });

    const citations = this.extractCitations(assistantContent, relevantChunks);

    return {
      message: assistantContent,
      citations,
    };
  }

  async getChatHistory(
    researchProjectId: string,
    userId: string,
    page: number = 1,
    limit: number = 50,
  ): Promise<PaginatedChatHistoryDto> {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'viewer');

    const skip = (page - 1) * limit;

    const [messages, total] = await Promise.all([
      this.prisma.chatMessage.findMany({
        where: {
          researchProjectId,
          userId,
        },
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: limit,
      }),
      this.prisma.chatMessage.count({
        where: {
          researchProjectId,
          userId,
        },
      }),
    ]);

    return {
      data: messages.map((msg) => ({
        id: msg.id,
        role: msg.role as 'user' | 'assistant',
        content: msg.content,
        tokensUsed: msg.tokensUsed || undefined,
        createdAt: msg.createdAt,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async clearChatHistory(researchProjectId: string, userId: string): Promise<void> {
    await this.rbacService.checkMinimumRole(researchProjectId, userId, 'viewer');

    await this.prisma.chatMessage.deleteMany({
      where: {
        researchProjectId,
        userId,
      },
    });
  }

  private extractCitations(
    content: string,
    chunks: Array<{ sectionName: string; chunkIndex: number }>,
  ): Array<{ section_name: string; chunk_index: number }> {
    const citationPattern = /\[Section:\s*([^\]]+)\]/g;
    const matches = Array.from(content.matchAll(citationPattern));
    const citations: Array<{ section_name: string; chunk_index: number }> = [];

    for (const match of matches) {
      if (!match[1]) continue;
      const cited = match[1].trim();
      const chunk = chunks.find(
        (c) =>
          c.sectionName === cited ||
          c.sectionName.replace(/__\d+$/, '') === cited,
      );
      if (chunk) {
        citations.push({
          section_name: chunk.sectionName,
          chunk_index: chunk.chunkIndex,
        });
      }
    }

    return Array.from(
      new Map(
        citations.map((c) => [`${c.section_name}-${c.chunk_index}`, c]),
      ).values(),
    );
  }
}
