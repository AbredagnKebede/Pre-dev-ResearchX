import { IsString, IsNotEmpty, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SendChatMessageDto {
  @ApiProperty({
    description: 'User question for RAG (answered from report context)',
    example: 'What are the main industry trends in this report?',
    maxLength: 4000,
  })
  @IsString()
  @IsNotEmpty({ message: 'message must not be empty' })
  @MaxLength(4000, { message: 'message must not exceed 4000 characters' })
  message!: string;
}

export class ChatCitationDto {
  @ApiProperty({ description: 'Section name (unique key, e.g. Executive Summary__0)' })
  section_name!: string;

  @ApiProperty({ description: 'Chunk index within the section' })
  chunk_index!: number;
}

export class ChatResponseDto {
  @ApiProperty({ description: 'Assistant reply grounded in the report' })
  message!: string;

  @ApiProperty({ type: [ChatCitationDto], description: 'Sections used as context for the answer' })
  citations!: ChatCitationDto[];
}

export class ChatMessageDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['user', 'assistant'] })
  role!: 'user' | 'assistant';

  @ApiProperty()
  content!: string;

  @ApiProperty({ required: false })
  tokensUsed?: number;

  @ApiProperty()
  createdAt!: Date;
}

export class PaginatedChatHistoryDto {
  @ApiProperty({ type: [ChatMessageDto] })
  data!: ChatMessageDto[];

  @ApiProperty({
    description: 'Pagination metadata',
    example: { page: 1, limit: 50, total: 10, totalPages: 1 },
  })
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
