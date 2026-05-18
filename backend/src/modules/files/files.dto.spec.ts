import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PresignUploadRequestDto } from './dto/presign-upload-request.dto';
import { CompleteUploadRequestDto } from './dto/complete-upload-request.dto';
import { PresignUploadResponseDto } from './dto/presign-upload-response.dto';

describe('files DTO transforms and validation', () => {
  it('trims filename and normalizes content type for presign requests', async () => {
    const dto = plainToInstance(PresignUploadRequestDto, {
      research_project_id: '22222222-2222-4222-8222-222222222222',
      file_name: ' report.pdf ',
      content_type: 'Application/PDF; charset=utf-8',
      size_bytes: 1024,
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
    expect(dto.file_name).toBe('report.pdf');
    expect(dto.content_type).toBe('application/pdf');
  });

  it('leaves non-string transform inputs to class-validator', async () => {
    const dto = plainToInstance(PresignUploadRequestDto, {
      research_project_id: '22222222-2222-4222-8222-222222222222',
      file_name: 123,
      content_type: 456,
      size_bytes: 1024,
    });

    const errors = await validate(dto);
    expect(errors.map(error => error.property)).toEqual(
      expect.arrayContaining(['file_name', 'content_type'])
    );
  });

  it('normalizes optional checksum values and rejects invalid checksums', async () => {
    const valid = plainToInstance(CompleteUploadRequestDto, {
      attachment_id: '33333333-3333-4333-8333-333333333333',
      checksum:
        ' E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855 ',
    });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(valid.checksum).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );

    const invalid = plainToInstance(CompleteUploadRequestDto, {
      attachment_id: '33333333-3333-4333-8333-333333333333',
      checksum: 'nope',
    });
    await expect(validate(invalid)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'checksum' }),
      ])
    );

    const nonStringChecksum = plainToInstance(CompleteUploadRequestDto, {
      attachment_id: '33333333-3333-4333-8333-333333333333',
      checksum: 123,
    });
    await expect(validate(nonStringChecksum)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'checksum' }),
      ])
    );
  });

  it('keeps response DTO field names stable for presigned POST uploads', () => {
    const response = new PresignUploadResponseDto();
    response.attachment_id = '33333333-3333-4333-8333-333333333333';
    response.upload_method = 'POST';
    response.upload_url = 'https://s3.example.com/upload';
    response.upload_fields = { policy: 'policy' };
    response.expires_in = 900;

    expect(response).toMatchObject({
      upload_method: 'POST',
      upload_fields: { policy: 'policy' },
    });
  });
});
