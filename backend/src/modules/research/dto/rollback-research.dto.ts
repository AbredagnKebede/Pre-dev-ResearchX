import { ApiProperty } from '@nestjs/swagger';
import {
  IsOptional,
  IsNumber,
  IsString,
  IsUUID,
  ValidateIf,
} from 'class-validator';

/**
 * DTO for rollback request
 *
 * Supports rolling back to a specific version by either:
 * - target_version_number: The version number to rollback to
 * - target_version_id: The UUID of the version to rollback to
 *
 * At least one of these fields must be provided.
 */
export class RollbackResearchDto {
  @ApiProperty({
    description: 'Target version number to rollback to',
    example: 2,
    required: false,
  })
  @IsOptional()
  @IsNumber({}, { message: 'target_version_number must be a number' })
  @ValidateIf(o => !o.target_version_id)
  target_version_number?: number;

  @ApiProperty({
    description: 'Target version ID (UUID) to rollback to',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'target_version_id must be a string' })
  @IsUUID('4', { message: 'target_version_id must be a valid UUID' })
  @ValidateIf(o => !o.target_version_number)
  target_version_id?: string;
}
