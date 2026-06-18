import { Job } from 'bullmq';

import { createLogger } from '../../../shared/src/logger';
import { metrics } from '../../../shared/src/metrics';
import { EmailJobPayloadSchema } from '../../../shared/src/schemas/job-payload.schemas';
import { sendEmail } from '../services/email.service';
import { generateEmailContent } from '../templates/email-templates';

const logger = createLogger('email-worker');

export async function processEmailJob(job: Job) {
  const { type, userId: _userId, email, token, correlation_id, data } =
    EmailJobPayloadSchema.parse(job.data);

  try {
    const emailContent = generateEmailContent(type, {
      email,
      token,
      ...data,
    });

    await sendEmail({
      to: email,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    });

    metrics.increment('email_sent_total', { type });
    // Recipient address is PII and is intentionally omitted from logs; the DLQ
    // payload retains it for failure triage.
    logger.info('Email sent', { type, correlationId: correlation_id });

    return {
      success: true,
      type,
      email,
      sentAt: new Date().toISOString(),
    };
  } catch (error) {
    metrics.increment('email_failed_total', { type });
    logger.error('Failed to send email', {
      type,
      correlationId: correlation_id,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

