import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsInt, Min } from 'class-validator';

export class ExportResearchDto {
  @ApiProperty({
    description: 'Export format',
    enum: ['docx', 'md', 'html'],
    example: 'docx',
  })
  @IsEnum(['docx', 'md', 'html'])
  format!: 'docx' | 'md' | 'html';

  @ApiProperty({
    description:
      'Version number to export (defaults to latest if not specified)',
    required: false,
    example: 1,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  version_number?: number;
}
