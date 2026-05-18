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

  it('renders empty weekly digest fallback and coerces malformed summaries safely', () => {
    const empty = generateEmailContent('weekly_digest', {});
    const malformed = generateEmailContent('weekly_digest', {
      projectSummaries: [{ alerts: 'not-array' }],
    });

    expect(empty.html).toContain('No monitoring alerts need your attention');
    expect(malformed.html).toContain('Research project');
  });
});
