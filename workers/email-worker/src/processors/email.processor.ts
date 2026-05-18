import { Job } from 'bullmq';
import { EmailJobPayloadSchema } from '../../../shared/src/schemas/job-payload.schemas';
import { metrics } from '../../../shared/src/metrics';
import { sendEmail } from '../services/email.service';
import { generateEmailContent } from '../templates/email-templates';

export async function processEmailJob(job: Job) {
  const { type, userId: _userId, email, token, data } = EmailJobPayloadSchema.parse(job.data);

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
    console.log(`[Email Processor] Email sent successfully - Type: ${type}, To: ${email}`);

    return {
      success: true,
      type,
      email,
      sentAt: new Date().toISOString(),
    };
  } catch (error) {
    metrics.increment('email_failed_total', { type });
    console.error(`[Email Processor] Failed to send email - Type: ${type}, To: ${email}:`, error);
    throw error;
  }
}

