import { EngineeringAgent } from './engineering-agent';
import {
  expectAgentAcceptsValidOutput,
  expectAgentRejectsPlaceholderOutput,
} from './agent-implementation-test-utils';

describe('EngineeringAgent output contract', () => {
  it('parses valid evidence-backed output and renders markdown', async () => {
    await expectAgentAcceptsValidOutput(
      EngineeringAgent,
      {
        tech_stack: {
          frontend: ['React'],
          backend: ['NestJS'],
          database: ['PostgreSQL'],
          infrastructure: ['AWS'],
        },
        development_timeline: {
          mvp: '3 months',
          full_product: '6 months',
          phases: [
            {
              phase: 'MVP',
              duration: '3 months',
              deliverables: ['Core workflow'],
            },
          ],
        },
        team_requirements: {
          developers: 3,
          designers: 1,
          skills_required: ['TypeScript'],
        },
        technical_risks: [
          { risk: 'Provider latency', mitigation: 'Queue retries' },
        ],
        architecture_recommendations: {
          pattern: 'modular monolith',
          scalability_approach: 'horizontal workers',
        },
      },
      'Technical Feasibility Assessment'
    );
  });

  it('rejects placeholder-only output instead of manufacturing engineering fields', async () => {
    await expectAgentRejectsPlaceholderOutput(EngineeringAgent, {
      tech_stack: { frontend: ['React'] },
      development_timeline: {
        mvp: 'Not available',
        full_product: 'Not available',
      },
      architecture_recommendations: {
        pattern: 'Not specified',
        scalability_approach: 'Not specified',
      },
    });
  });
});
