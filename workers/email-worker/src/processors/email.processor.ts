import { Job } from 'bullmq';
import { sendEmail } from '../services/email.service';
import { generateEmailContent } from '../templates/email-templates';

export async function processEmailJob(job: Job) {
  const { type, userId: _userId, email, token, data } = job.data;

  try {
    // Generate email content based on type
    const emailContent = generateEmailContent(type, {
      email,
      token,
      ...data,
    });

    // Send email
    await sendEmail({
      to: email,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    });

    console.log(`[Email Processor] Email sent successfully - Type: ${type}, To: ${email}`);

    return {
      success: true,
      type,
      email,
      sentAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error(`[Email Processor] Failed to send email - Type: ${type}, To: ${email}:`, error);
    throw error;
  }
}

