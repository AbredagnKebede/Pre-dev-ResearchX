import { processEmailJob } from './email.processor';
import { sendEmail } from '../services/email.service';
import { metrics } from '@workers/shared/metrics';

jest.mock('../services/email.service', () => ({
  sendEmail: jest.fn(),
}));

describe('processEmailJob', () => {
  beforeEach(() => {
    metrics.reset();
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('generates template content and sends the email', async () => {
    (sendEmail as jest.Mock).mockResolvedValue(undefined);

    const result = await processEmailJob({
      data: {
        job_id: 'job-1',
        type: 'monitoring_alert',
        userId: '11111111-1111-4111-8111-111111111111',
        email: 'owner@example.com',
        data: {
          title: 'New alert',
          description: 'Changed',
          severity: 'medium',
          researchProjectId: 'project-1',
          researchTitle: 'Project',
        },
      },
    } as any);

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'owner@example.com',
        subject: expect.stringContaining('Monitoring alert'),
      }),
    );
    expect(result).toMatchObject({
      success: true,
      type: 'monitoring_alert',
      email: 'owner@example.com',
    });
  });

  it('rejects invalid payloads before sending', async () => {
    await expect(processEmailJob({ data: { type: 'monitoring_alert' } } as any)).rejects.toThrow();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('surfaces a non-Error rejection as a thrown error for BullMQ handling', async () => {
    (sendEmail as jest.Mock).mockRejectedValue('socket hang up');

    await expect(
      processEmailJob({
        data: {
          job_id: 'job-3',
          type: 'payment_failed',
          email: 'owner@example.com',
        },
      } as any),
    ).rejects.toBeDefined();
  });

  it('surfaces send failures for BullMQ retry/DLQ handling', async () => {
    (sendEmail as jest.Mock).mockRejectedValue(new Error('provider down'));

    await expect(
      processEmailJob({
        data: {
          job_id: 'job-2',
          type: 'weekly_digest',
          userId: '11111111-1111-4111-8111-111111111111',
          email: 'owner@example.com',
          data: {
            userId: '11111111-1111-4111-8111-111111111111',
            alertCount: 0,
            dateRange: 'May 10 - May 17',
            projectSummaries: [],
          },
        },
      } as any),
    ).rejects.toThrow('provider down');
  });
});
