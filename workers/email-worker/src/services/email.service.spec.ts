import sgMail from '@sendgrid/mail';
import * as nodemailer from 'nodemailer';
import { sendEmail } from './email.service';
import { metrics } from '@workers/shared/metrics';

jest.mock('@sendgrid/mail', () => ({
  __esModule: true,
  default: {
    setApiKey: jest.fn(),
    send: jest.fn(),
  },
}));

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));

describe('sendEmail', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    metrics.reset();
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  const email = {
    to: 'user@example.com',
    subject: 'Subject',
    html: '<p>Hello</p>',
    text: 'Hello',
  };

  it('sends through SendGrid when SENDGRID_API_KEY is configured', async () => {
    process.env.SENDGRID_API_KEY = 'test-key';
    process.env.SENDGRID_FROM_EMAIL = 'from@example.com';
    (sgMail.send as jest.Mock).mockResolvedValue(undefined);

    await sendEmail(email);

    expect(sgMail.setApiKey).toHaveBeenCalledWith('test-key');
    expect(sgMail.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'user@example.com',
        from: 'from@example.com',
        subject: 'Subject',
      }),
    );
  });

  it('sends through SMTP when SMTP credentials are configured', async () => {
    process.env.SMTP_HOST = 'smtp.test';
    process.env.SMTP_PORT = '2525';
    process.env.SMTP_USER = 'smtp-user';
    process.env.SMTP_PASSWORD = 'smtp-pass';
    const sendMail = jest.fn().mockResolvedValue(undefined);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });

    await sendEmail(email);

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.test',
        port: 2525,
        secure: false,
        auth: { user: 'smtp-user', pass: 'smtp-pass' },
      }),
    );
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'user@example.com' }));
  });

  it('uses secure SMTP on port 465 and derives text from HTML when omitted', async () => {
    process.env.SMTP_HOST = 'smtp.secure';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_USER = 'smtp-user';
    process.env.SMTP_PASSWORD = 'smtp-pass';
    delete process.env.EMAIL_FROM;
    delete process.env.SMTP_FROM;
    const sendMail = jest.fn().mockResolvedValue(undefined);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });

    await sendEmail({
      to: 'user@example.com',
      subject: 'HTML only',
      html: '<strong>Hello</strong>',
    });

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ secure: true }),
    );
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'smtp-user',
        text: 'Hello',
      }),
    );
  });

  it('allows explicit local no-op when provider config is missing outside production', async () => {
    process.env.NODE_ENV = 'test';
    process.env.EMAIL_ALLOW_NOOP = 'true';

    await expect(sendEmail(email)).resolves.toBeUndefined();
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('supports explicit unauthenticated local SMTP for MailHog-style integration tests', async () => {
    process.env.NODE_ENV = 'test';
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = '1025';
    process.env.SMTP_ALLOW_UNAUTHENTICATED = 'true';
    const sendMail = jest.fn().mockResolvedValue(undefined);
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });

    await sendEmail(email);

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.not.objectContaining({ auth: expect.any(Object) }),
    );
    expect(sendMail).toHaveBeenCalled();
  });

  it('fails loudly when provider config is missing in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.EMAIL_ALLOW_NOOP = 'true';

    await expect(sendEmail(email)).rejects.toThrow('Email provider is not configured');
  });
});
