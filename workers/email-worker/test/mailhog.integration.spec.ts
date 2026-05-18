import { sendEmail } from '../src/services/email.service';

const mailhogApi = process.env.MAILHOG_API_URL || 'http://127.0.0.1:8025';
let shouldSkip = false;
const allowIntegrationSkip = process.env.ALLOW_INTEGRATION_SKIP === 'true';

async function mailhogAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${mailhogApi}/api/v2/messages`);
    return response.ok;
  } catch {
    return false;
  }
}

function shouldSkipForMissingMailhog(): boolean {
  if (!shouldSkip) return false;
  if (allowIntegrationSkip) {
    console.warn('[email integration] skipped because MailHog is unavailable');
    return true;
  }
  throw new Error(
    'MailHog is required for this integration test. Start docker compose or set ALLOW_INTEGRATION_SKIP=true intentionally.',
  );
}

describe('MailHog SMTP integration', () => {
  const originalEnv = process.env;

  beforeAll(async () => {
    shouldSkip = !(await mailhogAvailable());
  });

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      SMTP_HOST: process.env.MAILHOG_SMTP_HOST || '127.0.0.1',
      SMTP_PORT: process.env.MAILHOG_SMTP_PORT || '1025',
      SMTP_ALLOW_UNAUTHENTICATED: 'true',
      EMAIL_FROM: 'staging-test@researchx.local',
      SENDGRID_API_KEY: '',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('sends a monitoring alert email through local fake SMTP', async () => {
    if (shouldSkipForMissingMailhog()) return;

    await sendEmail({
      to: 'recipient@researchx.local',
      subject: 'Monitoring alert smoke',
      html: '<p>Monitoring alert smoke</p>',
      text: 'Monitoring alert smoke',
    });

    const response = await fetch(`${mailhogApi}/api/v2/messages`);
    const body = (await response.json()) as {
      items: Array<{ Content: { Headers: Record<string, string[]> } }>;
    };

    expect(
      body.items.some((message) =>
        message.Content.Headers.Subject?.includes('Monitoring alert smoke'),
      ),
    ).toBe(true);
  });
});
