import sgMail from '@sendgrid/mail';
import * as nodemailer from 'nodemailer';

import { createLogger } from '../../../shared/src/logger';
import { metrics } from '../../../shared/src/metrics';

const logger = createLogger('email-worker');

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
  metrics.increment('email_provider_send_total', { provider: 'sendgrid' });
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
  const allowUnauthenticatedSmtp =
    process.env.NODE_ENV !== 'production' && process.env.SMTP_ALLOW_UNAUTHENTICATED === 'true';

  if ((!smtpUser || !smtpPassword) && !allowUnauthenticatedSmtp) {
    const allowNoop =
      process.env.NODE_ENV !== 'production' && process.env.EMAIL_ALLOW_NOOP === 'true';
    if (allowNoop) {
      logger.warn('Email provider not configured; EMAIL_ALLOW_NOOP=true so send is skipped');
      metrics.increment('email_provider_noop_total');
      return;
    }
    metrics.increment('email_provider_config_missing_total', { provider: 'smtp' });
    throw new Error(
      'Email provider is not configured. Set SENDGRID_API_KEY or SMTP_USER/SMTP_PASSWORD.',
    );
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    ...(allowUnauthenticatedSmtp
      ? {}
      : {
          auth: {
            user: smtpUser,
            pass: smtpPassword,
          },
        }),
  });

  await transporter.sendMail({
    from: fromEmail,
    to: options.to,
    subject: options.subject,
    html: options.html,
    text: options.text || options.html.replace(/<[^>]*>/g, ''),
  });
  metrics.increment('email_provider_send_total', { provider: 'smtp' });
}

