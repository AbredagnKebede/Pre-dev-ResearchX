import { ConsumerPsychologyAgent } from './consumer-psychology-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('ConsumerPsychologyAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      ConsumerPsychologyAgent,
      {
        target_audience: {
          demographics: 'US SMB operators aged 30-55',
          motivations: ['save research time'],
          needs: ['trusted evidence'],
          key_characteristics: ['time constrained'],
        },
        pain_points: [
          {
            point: 'Manual research takes too long',
            severity: 'high',
            impact: 'delayed decisions',
          },
        ],
        psychographics: {
          values: ['credibility'],
          attitudes: ['skeptical of generic AI'],
          lifestyle_factors: ['operator-led'],
          decision_drivers: ['trust and speed'],
        },
        behavior_patterns: [
          {
            pattern: 'Validates with peers',
            description: 'Asks operators for examples',
          },
        ],
        user_personas: [
          {
            name: 'Ops Owner',
            description: 'Runs a small team',
            goals: ['faster validation'],
          },
        ],
      },
      'Consumer Psychology Analysis'
    );
  });

  it('rejects placeholder-only output instead of manufacturing consumer fields', async () => {
    await expectAgentRejectsPlaceholderOutput(ConsumerPsychologyAgent, {
      target_audience: {
        demographics: 'Not available',
        motivations: [],
        needs: [],
        key_characteristics: [],
      },
      pain_points: [],
      psychographics: {
        values: [],
        attitudes: [],
        lifestyle_factors: [],
        decision_drivers: [],
      },
    });
  });
});
