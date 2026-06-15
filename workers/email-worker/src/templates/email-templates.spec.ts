import { generateEmailContent } from './email-templates';

describe('generateEmailContent', () => {
  it.each([
    ['email_verification', { email: 'user@example.com', token: 'verify-token' }],
    ['password_reset', { email: 'user@example.com', token: 'reset-token' }],
    ['invite', { token: 'invite-token', researchTitle: 'AI Project' }],
    ['payment_failed', {}],
    [
      'monitoring_alert',
      {
        title: '<script>alert(1)</script>',
        description: 'Changed <b>content</b>',
        severity: 'high',
        sourceUrl: 'https://source.example/?q=<x>',
        researchProjectId: 'project-1',
        researchTitle: 'Market <Research>',
      },
    ],
    [
      'weekly_digest',
      {
        dateRange: 'May 10 - May 17',
        alertCount: 2,
        projectSummaries: [
          {
            projectTitle: 'AI <Market>',
            totalAlerts: 2,
            unreadCount: 1,
            criticalCount: 1,
            alerts: [{ title: 'Critical <alert>', severity: 'critical' }],
          },
        ],
      },
    ],
  ])('renders supported template %s', (type, data) => {
    const content = generateEmailContent(type, data);

    expect(content.subject).toEqual(expect.any(String));
    expect(content.html).toContain('<html>');
    expect(content.text).toEqual(expect.any(String));
  });

  it('rejects unsupported template types', () => {
    expect(() => generateEmailContent('unsupported', {})).toThrow('Unknown email type');
  });

  it('escapes monitoring alert HTML and attributes', () => {
    const content = generateEmailContent('monitoring_alert', {
      title: '<img src=x onerror=alert(1)>',
      description: 'Unsafe <strong>description</strong>',
      severity: 'critical',
      sourceUrl: 'https://source.example/?q=`<script>`',
      researchProjectId: 'project-1',
      researchTitle: 'Research <X>',
    });

    expect(content.html).not.toContain('<img src=x');
    expect(content.html).toContain('&lt;img src=x');
    expect(content.html).toContain('&#96;&lt;script&gt;&#96;');
  });

  it('renders monitoring alert defaults without a source link', () => {
    const content = generateEmailContent('monitoring_alert', {});

    expect(content.subject).toContain('[MEDIUM]');
    expect(content.html).not.toContain('View source');
    expect(content.text).toContain('your research project');
  });

  it('renders invite defaults when optional invite fields are absent', () => {
    const content = generateEmailContent('invite', { token: 'invite-token' });

    expect(content.subject).toContain('a research project');
    expect(content.html).toContain('Role:</strong> Collaborator');
    expect(content.html).toContain('Invitation expires:</strong> 7 days');
  });

  it('uses a provided invite link and explicit expiry/role when present', () => {
    const content = generateEmailContent('invite', {
      researchTitle: 'AI Project',
      role: 'editor',
      inviteLink: 'https://app.example/invites/accept?token=abc',
      inviteId: 'inv-1',
      expiresAt: '2026-06-01T00:00:00Z',
    });

    expect(content.html).toContain('https://app.example/invites/accept?token=abc');
    expect(content.html).toContain('Role:</strong> Editor');
    // An explicit expiry is rendered as a date, not the "7 days" default.
    expect(content.html).not.toContain('7 days');
  });

  it('renders verification and reset templates when the token is missing', () => {
    expect(generateEmailContent('email_verification', {}).html).toContain('verify-email?token=');
    expect(generateEmailContent('password_reset', {}).html).toContain('reset-password?token=');
  });

  it('coerces null digest summary and alert entries without throwing', () => {
    const content = generateEmailContent('weekly_digest', {
      dateRange: 'May 10 - May 17',
      alertCount: 1,
      projectSummaries: [null, { projectTitle: 'P', alerts: [null, {}] }],
    });

    expect(content.html).toContain('Research project'); // null summary → default title
    expect(content.html).toContain('Untitled alert'); // empty alert → default title
  });

  it('escapes a user-controlled invite research title and role in the HTML body (no XSS)', () => {
    const content = generateEmailContent('invite', {
      token: 'invite-token',
      researchTitle: '<img src=x onerror=alert(1)>',
      role: '<b>editor</b>',
    });

    expect(content.html).not.toContain('<img src=x');
    expect(content.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(content.html).not.toContain('<b>editor</b>');
    expect(content.html).toContain('&lt;b&gt;editor&lt;/b&gt;');
  });

  it('renders empty weekly digest fallback and coerces malformed summaries safely', () => {
    const empty = generateEmailContent('weekly_digest', {});
    const malformed = generateEmailContent('weekly_digest', {
      projectSummaries: [{ alerts: 'not-array' }],
    });

    expect(empty.html).toContain('No monitoring alerts need your attention');
    expect(malformed.html).toContain('Research project');
  });
});
