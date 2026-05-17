import { ApiProperty } from '@nestjs/swagger';

export class DeleteAccountResponseDto {
  @ApiProperty({ description: 'Account deletion job status', enum: ['queued', 'already_deleted'] })
  status!: 'queued' | 'already_deleted';

  @ApiProperty({ description: 'Account deletion acknowledgement message' })
  message!: string;

  @ApiProperty({ description: 'Permanent deletion delay in days', required: false })
  hard_delete_after_days?: number;
}
