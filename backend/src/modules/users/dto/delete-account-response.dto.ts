import { ApiProperty } from '@nestjs/swagger';

export class DeleteAccountResponseDto {
  @ApiProperty({
    description: 'Account deletion job status',
    enum: ['queued', 'already_deleted'],
    example: 'queued',
  })
  status!: 'queued' | 'already_deleted';

  @ApiProperty({
    description: 'Human-readable acknowledgement of the deletion request',
    example:
      'Account deletion queued successfully. Data will be permanently removed after 30 days.',
  })
  message!: string;

  @ApiProperty({
    description: 'Grace period, in days, before data is permanently purged',
    example: 30,
  })
  hard_delete_after_days!: number;
}
