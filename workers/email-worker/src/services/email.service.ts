import * as nodemailer from 'nodemailer';
import sgMail from '@sendgrid/mail';

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

/**
 * Send email using SendGrid (preferred) or SMTP fallback
 */
export async function sendEmail(options: EmailOptions): Promise<void> {
  const sendGridApiKey = process.env.SENDGRID_API_KEY;
  const useSendGrid = !!sendGridApiKey;

  if (useSendGrid) {
    await sendViaSendGrid(options);
  } else {
    await sendViaSMTP(options);
  }
}

/**
 * Send email via SendGrid
 */
async function sendViaSendGrid(options: EmailOptions): Promise<void> {
  const sendGridApiKey = process.env.SENDGRID_API_KEY;
  if (!sendGridApiKey) {
    throw new Error('SENDGRID_API_KEY is not configured');
  }

  sgMail.setApiKey(sendGridApiKey);

  const fromEmail = process.env.SENDGRID_FROM_EMAIL || process.env.EMAIL_FROM || 'noreply@researchx.com';

  await sgMail.send({
    to: options.to,
    from: fromEmail,
    subject: options.subject,
    html: options.html,
    text: options.text || options.html.replace(/<[^>]*>/g, ''),
  });
}

/**
 * Send email via SMTP (fallback)
 */
async function sendViaSMTP(options: EmailOptions): Promise<void> {
  const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
  const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
  const smtpUser = process.env.SMTP_USER;
  const smtpPassword = process.env.SMTP_PASSWORD;
  const fromEmail = process.env.EMAIL_FROM || process.env.SMTP_FROM || smtpUser || 'noreply@researchx.com';

  if (!smtpUser || !smtpPassword) {
    console.warn('[Email Service] SMTP not configured. Emails will not be sent.');
    console.warn('[Email Service] Set SENDGRID_API_KEY or SMTP_USER/SMTP_PASSWORD to enable email sending.');
    return;
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: {
      user: smtpUser,
      pass: smtpPassword,
    },
  });

  await transporter.sendMail({
    from: fromEmail,
    to: options.to,
    subject: options.subject,
    html: options.html,
    text: options.text || options.html.replace(/<[^>]*>/g, ''),
  });
}

