import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SubmitResearchDto {
  @ApiProperty({
    description: 'Research project title',
    example: 'AI-Powered Personal Stylist App',
    maxLength: 500,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title!: string;

  @ApiProperty({
    description: 'Detailed description of the research project',
    example:
      'An app that uses AI to provide personalized fashion recommendations based on user preferences and body type.',
  })
  @IsString()
  @IsNotEmpty()
  description!: string;

  @ApiPropertyOptional({
    description: 'Industry sector',
    example: 'SaaS',
    maxLength: 100,
  })
  @IsString()
  @IsOptional()
  @MaxLength(100)
  industry?: string;

  @ApiPropertyOptional({
    description: 'Target locations',
    example: ['USA', 'UK'],
    type: [String],
  })
  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  target_locations?: string[];

  @ApiPropertyOptional({
    description: 'Implementation intent',
    example: 'start_business',
    maxLength: 50,
  })
  @IsString()
  @IsOptional()
  @MaxLength(50)
  implementation_intent?: string;

  @ApiPropertyOptional({
    description: 'Budget range',
    example: '50000-100000',
    maxLength: 50,
  })
  @IsString()
  @IsOptional()
  @MaxLength(50)
  budget_range?: string;

  @ApiPropertyOptional({
    description: 'Timeline goal',
    example: '6_months',
    maxLength: 50,
  })
  @IsString()
  @IsOptional()
  @MaxLength(50)
  timeline_goal?: string;

  @ApiPropertyOptional({
    description: 'Constraints or limitations',
    example: ['No technical background', 'Limited to $50K'],
    type: [String],
  })
  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  constraints?: string[];
}
