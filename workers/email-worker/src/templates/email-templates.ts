interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

// Job `data` is a free-form record on the wire (EmailJobPayloadSchema validates
// only the envelope), so values arrive as `unknown` and every template coerces
// defensively at the point of use rather than trusting a shape.
interface TemplateData {
  email?: string;
  token?: string;
  [key: string]: unknown;
}

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const APP_NAME = process.env.APP_NAME || 'ResearchX';

/**
 * Generate email content based on type
 */
export function generateEmailContent(
  type: string,
  data: TemplateData,
): EmailContent {
  switch (type) {
    case 'email_verification':
      return generateVerificationEmail(data);
    case 'password_reset':
      return generatePasswordResetEmail(data);
    case 'invite':
      return generateInviteEmail(data);
    case 'payment_failed':
      return generatePaymentFailedEmail();
    case 'monitoring_alert':
      return generateMonitoringAlertEmail(data);
    case 'weekly_digest':
      return generateWeeklyDigestEmail(data);
    default:
      throw new Error(`Unknown email type: ${type}`);
  }
}

/**
 * Generate email verification email
 */
function generateVerificationEmail(data: TemplateData): EmailContent {
  const token = encodeURIComponent(String(data.token ?? ''));
  const verificationUrl = `${FRONTEND_URL}/verify-email?token=${token}`;

  const subject = `Verify your ${APP_NAME} account`;
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
        .container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .button { display: inline-block; padding: 12px 24px; background-color: #007bff; color: white; text-decoration: none; border-radius: 4px; margin: 20px 0; }
        .footer { margin-top: 30px; font-size: 12px; color: #666; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>Verify your email address</h1>
        <p>Hello,</p>
        <p>Thank you for signing up for ${APP_NAME}! Please verify your email address by clicking the button below:</p>
        <a href="${verificationUrl}" class="button">Verify Email</a>
        <p>Or copy and paste this link into your browser:</p>
        <p><a href="${verificationUrl}">${verificationUrl}</a></p>
        <p>This link will expire in 24 hours.</p>
        <p>If you didn't create an account with ${APP_NAME}, you can safely ignore this email.</p>
        <div class="footer">
          <p>© ${new Date().getFullYear()} ${APP_NAME}. All rights reserved.</p>
        </div>
      </div>
    </body>
    </html>
  `;
  const text = `
    Verify your email address
    
    Hello,
    
    Thank you for signing up for ${APP_NAME}! Please verify your email address by visiting:
    
    ${verificationUrl}
    
    This link will expire in 24 hours.
    
    If you didn't create an account with ${APP_NAME}, you can safely ignore this email.
    
    © ${new Date().getFullYear()} ${APP_NAME}. All rights reserved.
  `;

  return { subject, html, text };
}

/**
 * Generate password reset email
 */
function generatePasswordResetEmail(data: TemplateData): EmailContent {
  const token = encodeURIComponent(String(data.token ?? ''));
  const resetUrl = `${FRONTEND_URL}/reset-password?token=${token}`;

  const subject = `Reset your ${APP_NAME} password`;
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
        .container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .button { display: inline-block; padding: 12px 24px; background-color: #dc3545; color: white; text-decoration: none; border-radius: 4px; margin: 20px 0; }
        .footer { margin-top: 30px; font-size: 12px; color: #666; }
        .warning { background-color: #fff3cd; border-left: 4px solid #ffc107; padding: 12px; margin: 20px 0; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>Reset your password</h1>
        <p>Hello,</p>
        <p>We received a request to reset your password for your ${APP_NAME} account.</p>
        <p>Click the button below to reset your password:</p>
        <a href="${resetUrl}" class="button">Reset Password</a>
        <p>Or copy and paste this link into your browser:</p>
        <p><a href="${resetUrl}">${resetUrl}</a></p>
        <div class="warning">
          <p><strong>Important:</strong> This link will expire in 1 hour. If you didn't request a password reset, please ignore this email.</p>
        </div>
        <p>If you didn't request this password reset, you can safely ignore this email. Your password will not be changed.</p>
        <div class="footer">
          <p>© ${new Date().getFullYear()} ${APP_NAME}. All rights reserved.</p>
        </div>
      </div>
    </body>
    </html>
  `;
  const text = `
    Reset your password
    
    Hello,
    
    We received a request to reset your password for your ${APP_NAME} account.
    
    Visit this link to reset your password:
    
    ${resetUrl}
    
    This link will expire in 1 hour.
    
    If you didn't request a password reset, please ignore this email. Your password will not be changed.
    
    © ${new Date().getFullYear()} ${APP_NAME}. All rights reserved.
  `;

  return { subject, html, text };
}

/**
 * Generate team invite email
 */
function generateInviteEmail(data: TemplateData): EmailContent {
  const token = encodeURIComponent(String(data.token ?? ''));
  const inviteId = String(data.inviteId ?? '');
  const inviteLink = typeof data.inviteLink === 'string' ? data.inviteLink : '';
  const finalInviteLink =
    inviteLink || `${FRONTEND_URL}/invites/accept?token=${token}&invite_id=${inviteId}`;
  const finalResearchTitle = data.researchTitle ? String(data.researchTitle) : 'a research project';
  const finalRole = data.role ? String(data.role) : 'collaborator';
  const displayRole = finalRole.charAt(0).toUpperCase() + finalRole.slice(1);
  const finalExpiresAt = data.expiresAt
    ? new Date(data.expiresAt as string | number | Date).toLocaleDateString()
    : '7 days';

  // researchTitle and role are user-controlled; escape them for the HTML body
  // (subject/text are plain-text contexts and use the raw values).
  const safeResearchTitle = escapeHtml(finalResearchTitle);
  const safeRole = escapeHtml(displayRole);
  const safeInviteLink = escapeAttribute(finalInviteLink);

  const subject = `Invitation to collaborate on ${finalResearchTitle}`;
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
        .container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .button { display: inline-block; padding: 12px 24px; background-color: #28a745; color: white; text-decoration: none; border-radius: 4px; margin: 20px 0; }
        .footer { margin-top: 30px; font-size: 12px; color: #666; }
        .info-box { background-color: #e7f3ff; border-left: 4px solid #007bff; padding: 12px; margin: 20px 0; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>You've been invited to collaborate!</h1>
        <p>Hello,</p>
        <p>You've been invited to collaborate on <strong>${safeResearchTitle}</strong> on ${APP_NAME}.</p>
        <div class="info-box">
          <p><strong>Role:</strong> ${safeRole}</p>
          <p><strong>Invitation expires:</strong> ${escapeHtml(String(finalExpiresAt))}</p>
        </div>
        <p>Click the button below to accept the invitation:</p>
        <a href="${safeInviteLink}" class="button">Accept Invitation</a>
        <p>Or copy and paste this link into your browser:</p>
        <p><a href="${safeInviteLink}">${escapeHtml(finalInviteLink)}</a></p>
        <p>If you don't have an account yet, you'll need to <a href="${FRONTEND_URL}/register">create one</a> first before accepting the invitation.</p>
        <p>If you didn't expect this invitation, you can safely ignore this email.</p>
        <div class="footer">
          <p>© ${new Date().getFullYear()} ${APP_NAME}. All rights reserved.</p>
        </div>
      </div>
    </body>
    </html>
  `;
  const text = `
    You've been invited to collaborate!
    
    Hello,
    
    You've been invited to collaborate on ${finalResearchTitle} on ${APP_NAME}.
    
    Role: ${finalRole.charAt(0).toUpperCase() + finalRole.slice(1)}
    Invitation expires: ${finalExpiresAt}
    
    Accept the invitation by visiting:
    
    ${finalInviteLink}
    
    If you don't have an account yet, you'll need to create one first at ${FRONTEND_URL}/register
    
    If you didn't expect this invitation, you can safely ignore this email.
    
    © ${new Date().getFullYear()} ${APP_NAME}. All rights reserved.
  `;

  return { subject, html, text };
}

function generatePaymentFailedEmail(): EmailContent {
  const billingUrl = `${FRONTEND_URL}/billing`;
  const subject = `Action needed: update your ${APP_NAME} billing details`;
  const html = `
    <!DOCTYPE html>
    <html>
    <body>
      <div class="container">
        <h1>Payment failed</h1>
        <p>Hello,</p>
        <p>We could not process your latest ${APP_NAME} subscription payment.</p>
        <p><a href="${billingUrl}">Update your billing details</a> to avoid losing access to paid features.</p>
      </div>
    </body>
    </html>
  `;
  const text = `Payment failed\n\nUpdate your billing details: ${billingUrl}`;

  return { subject, html, text };
}

function generateMonitoringAlertEmail(data: TemplateData): EmailContent {
  const title = escapeHtml(String(data.title || 'New monitoring alert'));
  const description = escapeHtml(String(data.description || 'A monitored source changed.'));
  const severity = escapeHtml(String(data.severity || 'medium').toUpperCase());
  const researchTitle = escapeHtml(String(data.researchTitle || 'your research project'));
  const projectUrl = `${FRONTEND_URL}/projects/${encodeURIComponent(String(data.researchProjectId || ''))}`;
  const sourceUrl = typeof data.sourceUrl === 'string' ? data.sourceUrl : null;
  const subject = `[${severity}] Monitoring alert for ${researchTitle}`;
  const html = `
    <!DOCTYPE html>
    <html>
    <body>
      <div class="container">
        <h1>${title}</h1>
        <p><strong>Project:</strong> ${researchTitle}</p>
        <p><strong>Severity:</strong> ${severity}</p>
        <p>${description}</p>
        ${sourceUrl ? `<p><a href="${escapeAttribute(sourceUrl)}">View source</a></p>` : ''}
        <p><a href="${projectUrl}">View monitoring alerts</a></p>
      </div>
    </body>
    </html>
  `;
  const text = `${title}\n\nProject: ${researchTitle}\nSeverity: ${severity}\n${description}\n\nView alerts: ${projectUrl}`;

  return { subject, html, text };
}

function generateWeeklyDigestEmail(data: TemplateData): EmailContent {
  const dateRange = escapeHtml(String(data.dateRange || 'the past week'));
  const alertCount = Number(data.alertCount || 0);
  const summaries = Array.isArray(data.projectSummaries) ? data.projectSummaries : [];
  const digestUrl = `${FRONTEND_URL}/dashboard`;
  const subject = `Weekly ${APP_NAME} monitoring digest - ${dateRange}`;
  const htmlSummaries = summaries
    .map((rawSummary: unknown) => {
      const summary = (rawSummary ?? {}) as Record<string, unknown>;
      const projectTitle = escapeHtml(String(summary.projectTitle || 'Research project'));
      const totalAlerts = Number(summary.totalAlerts || 0);
      const unreadCount = Number(summary.unreadCount || 0);
      const criticalCount = Number(summary.criticalCount || 0);
      const alerts: unknown[] = Array.isArray(summary.alerts) ? summary.alerts : [];
      return `
        <h2>${projectTitle}</h2>
        <p>${totalAlerts} alerts (${unreadCount} unread, ${criticalCount} high priority)</p>
        <ul>
          ${alerts
            .map((rawAlert: unknown) => {
              const alert = (rawAlert ?? {}) as Record<string, unknown>;
              return `<li><strong>${escapeHtml(String(alert.severity || '').toUpperCase())}</strong> ${escapeHtml(String(alert.title || 'Untitled alert'))}</li>`;
            })
            .join('')}
        </ul>
      `;
    })
    .join('<hr>');
  const html = `
    <!DOCTYPE html>
    <html>
    <body>
      <div class="container">
        <h1>Weekly monitoring digest</h1>
        <p>Date range: ${dateRange}</p>
        <p>Total alerts: ${alertCount}</p>
        ${htmlSummaries || '<p>No monitoring alerts need your attention this week.</p>'}
        <p><a href="${digestUrl}">Open ${APP_NAME}</a></p>
      </div>
    </body>
    </html>
  `;
  const text = `Weekly monitoring digest\n\nDate range: ${dateRange}\nTotal alerts: ${alertCount}\n\nOpen ${APP_NAME}: ${digestUrl}`;

  return { subject, html, text };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

