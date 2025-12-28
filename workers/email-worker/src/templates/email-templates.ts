interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

interface TemplateData {
  email?: string;
  token?: string;
  [key: string]: any;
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
    default:
      throw new Error(`Unknown email type: ${type}`);
  }
}

/**
 * Generate email verification email
 */
function generateVerificationEmail(data: TemplateData): EmailContent {
  const { email: _email, token } = data;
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
  const { email: _email, token } = data;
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

