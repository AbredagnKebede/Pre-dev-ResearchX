import { BackupAgent } from './backup-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('BackupAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      BackupAgent,
      {
        analysis_summary:
          'The research task has enough evidence to support a focused recommendation.',
        key_findings: [
          {
            finding: 'Evidence supports market interest',
            significance: 'high',
            evidence: 'source-backed',
          },
        ],
        recommendations: [
          {
            recommendation: 'Run a pilot',
            rationale: 'Validate willingness to pay',
            priority: 'high',
          },
        ],
        insights: [
          {
            insight: 'Trust is central',
            implication: 'Show citations prominently',
          },
        ],
        additional_data: { domain_specific_data: { segment: 'SMB' } },
      },
      'Research Analysis'
    );
  });

  it('rejects placeholder-only output instead of manufacturing backup analysis', async () => {
    await expectAgentRejectsPlaceholderOutput(BackupAgent, {
      analysis_summary: 'Analysis completed',
      key_findings: [],
      recommendations: [],
      insights: [],
      additional_data: {},
    });
  });
});
