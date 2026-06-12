import { LegalPolicyAgent } from './legal-policy-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('LegalPolicyAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      LegalPolicyAgent,
      {
        regulatory_requirements: [
          {
            requirement: 'Privacy notice for data collection',
            authority: 'State privacy regulators',
            jurisdiction: 'US',
            applicability: 'Applies to customer data collection',
          },
        ],
        compliance_checklist: [
          {
            item: 'Document data flows',
            category: 'privacy',
            priority: 'high',
            status_guidance: 'Complete before pilot',
          },
        ],
        legal_risks: [
          {
            risk: 'Unclear data retention',
            severity: 'medium',
            mitigation: 'Publish policy',
          },
        ],
        permits_licenses: [
          { name: 'Business license', issuing_authority: 'local authority' },
        ],
        data_privacy_requirements: [
          {
            requirement: 'Data subject request workflow',
            framework: 'GDPR',
            action_items: ['Build export path'],
          },
        ],
      },
      'Legal & Policy Analysis'
    );
  });

  it('rejects placeholder-only output instead of manufacturing legal fields', async () => {
    await expectAgentRejectsPlaceholderOutput(LegalPolicyAgent, {
      regulatory_requirements: [],
      compliance_checklist: [],
      legal_risks: [{ risk: 'Not available', severity: 'N/A' }],
      data_privacy_requirements: [{ requirement: 'N/A', framework: 'N/A' }],
    });
  });
});
