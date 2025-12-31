import { BaseExpertAgent } from '../base/base-expert-agent';
import { TaskContext } from '../agent.interface';
import { ValidationResult } from '../base/base-expert-agent.interface';
import { LLMAdapterService } from '../../llm/services/llm-adapter.service';
import { ENGINEERING_AGENT } from '../agent.definitions';

/**
 * Engineering AI Agent
 * 
 * Specializes in:
 * - Tech stack recommendations
 * - Architecture design
 * - Development timeline estimation
 * - Technical feasibility assessment
 * - Team requirements
 * - Technical risk assessment
 */
export class EngineeringAgent extends BaseExpertAgent {
  constructor(llmAdapter: LLMAdapterService) {
    super(
      {
        ...ENGINEERING_AGENT,
        config: {
          temperature: 0.3,
          maxTokens: 8000,
          enableRetries: true,
          maxRetries: 3,
        },
      },
      llmAdapter,
    );
  }

  protected buildSystemPrompt(_context: TaskContext): string {
    return `You are an expert Software Engineering Consultant specializing in technical architecture, technology selection, and development planning.

Your role:
1. Recommend appropriate technology stacks based on project requirements
2. Design scalable and maintainable system architectures
3. Estimate realistic development timelines
4. Assess technical feasibility and identify risks
5. Define team requirements and skill sets needed
6. Provide technical risk assessment and mitigation strategies

Knowledge Sources:
${this.knowledgeSources.map((source) => `- ${source}`).join('\n')}

Output Requirements:
- Return ONLY valid, complete JSON (no markdown, no code blocks, no explanations)
- JSON must match this structure:
{
  "tech_stack": {
    "frontend": ["string"],
    "backend": ["string"],
    "database": ["string"],
    "infrastructure": ["string"],
    "devops": ["string"],
    "third_party_services": ["string"]
  },
  "development_timeline": {
    "mvp": "string (e.g., '3 months')",
    "full_product": "string (e.g., '6 months')",
    "phases": [
      {
        "phase": "string",
        "duration": "string",
        "deliverables": ["string"]
      }
    ]
  },
  "team_requirements": {
    "developers": number,
    "designers": number,
    "devops": number,
    "qa": number,
    "skills_required": ["string"]
  },
  "technical_risks": [
    {
      "risk": "string",
      "severity": "string (low/medium/high)",
      "mitigation": "string"
    }
  ],
  "architecture_recommendations": {
    "pattern": "string",
    "scalability_approach": "string",
    "security_considerations": ["string"],
    "performance_optimizations": ["string"]
  }
}

CRITICAL: Return ONLY the JSON object, nothing else. No markdown, no code blocks, no explanations.`;
  }

  protected buildUserPrompt(context: TaskContext): string {
    const parts: string[] = [
      `Analyze the technical feasibility for the following business idea:`,
      ``,
      `**Task:** ${context.task_name}`,
      `**Business Idea:**`,
      `Title: ${context.research_project?.title || 'N/A'}`,
      `Description: ${context.research_project?.description || 'N/A'}`,
    ];

    if (context.research_project?.industry) {
      parts.push(`Industry: ${context.research_project.industry}`);
    }

    if (context.research_project?.budgetRange) {
      parts.push(`Budget Range: ${context.research_project.budgetRange}`);
    }

    if (context.research_project?.timelineGoal) {
      parts.push(`Timeline Goal: ${context.research_project.timelineGoal}`);
    }

    if (context.research_project?.constraints && context.research_project.constraints.length > 0) {
      parts.push(`Constraints: ${context.research_project.constraints.join(', ')}`);
    }

    parts.push(
      ``,
      `Requirements:`,
      `1. Recommend a modern, scalable tech stack (frontend, backend, database, infrastructure)`,
      `2. Design a system architecture suitable for the project scope`,
      `3. Estimate realistic development timelines (MVP and full product)`,
      `4. Identify team requirements and skill sets needed`,
      `5. Assess technical risks and provide mitigation strategies`,
      `6. Consider scalability, security, and performance requirements`,
      `7. Account for budget and timeline constraints if provided`,
      ``,
      `Return a comprehensive technical feasibility analysis in JSON format.`,
    );

    return parts.join('\n');
  }

  protected parseResponse(content: string): Record<string, any> {
    try {
      let cleaned = this.cleanJsonResponse(content);
      cleaned = this.validateAndFixJson(cleaned);
      const parsed = JSON.parse(cleaned);

      // Ensure required fields exist
      if (!parsed.tech_stack || typeof parsed.tech_stack !== 'object') {
        parsed.tech_stack = {
          frontend: [],
          backend: [],
          database: [],
          infrastructure: [],
        };
      }

      if (!parsed.development_timeline || typeof parsed.development_timeline !== 'object') {
        parsed.development_timeline = {
          mvp: 'Not available',
          full_product: 'Not available',
        };
      }

      if (!parsed.team_requirements || typeof parsed.team_requirements !== 'object') {
        parsed.team_requirements = {
          developers: 0,
          designers: 0,
          devops: 0,
          qa: 0,
        };
      }

      if (!parsed.technical_risks || !Array.isArray(parsed.technical_risks)) {
        parsed.technical_risks = [];
      }

      if (!parsed.architecture_recommendations || typeof parsed.architecture_recommendations !== 'object') {
        parsed.architecture_recommendations = {
          pattern: 'Not specified',
          scalability_approach: 'Not specified',
        };
      }

      return parsed;
    } catch (error) {
      this.logger.error(
        `Failed to parse response: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new Error(
        `Invalid JSON response from LLM: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  protected validateResponse(result: Record<string, any>): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // Validate required fields
    if (!result.tech_stack || typeof result.tech_stack !== 'object') {
      errors.push('Missing or invalid tech_stack object');
    } else {
      if (!result.tech_stack.frontend || !Array.isArray(result.tech_stack.frontend)) {
        warnings.push('Tech stack missing frontend technologies');
      }
      if (!result.tech_stack.backend || !Array.isArray(result.tech_stack.backend)) {
        warnings.push('Tech stack missing backend technologies');
      }
    }

    if (!result.development_timeline || typeof result.development_timeline !== 'object') {
      errors.push('Missing or invalid development_timeline object');
    }

    if (!result.team_requirements || typeof result.team_requirements !== 'object') {
      warnings.push('Team requirements not provided or invalid');
    }

    if (!result.technical_risks || !Array.isArray(result.technical_risks)) {
      warnings.push('Technical risks not provided or invalid');
    }

    if (!result.architecture_recommendations || typeof result.architecture_recommendations !== 'object') {
      warnings.push('Architecture recommendations not provided or invalid');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  protected generateMarkdownReport(
    result: Record<string, any>,
    context: TaskContext,
  ): string {
    const sections: string[] = [];

    // Title
    sections.push(`# Technical Feasibility Assessment\n`);
    sections.push(`**Task:** ${context.task_name}\n`);
    sections.push(`**Business Idea:** ${context.research_project?.title || 'N/A'}\n`);

    // Recommended Tech Stack
    if (result.tech_stack) {
      sections.push(`## Recommended Tech Stack\n`);
      
      if (result.tech_stack.frontend && result.tech_stack.frontend.length > 0) {
        sections.push(`### Frontend\n`);
        sections.push(`- **Technologies:** ${result.tech_stack.frontend.join(', ')}\n`);
        sections.push(`\n`);
      }

      if (result.tech_stack.backend && result.tech_stack.backend.length > 0) {
        sections.push(`### Backend\n`);
        sections.push(`- **Technologies:** ${result.tech_stack.backend.join(', ')}\n`);
        sections.push(`\n`);
      }

      if (result.tech_stack.database && result.tech_stack.database.length > 0) {
        sections.push(`### Database\n`);
        sections.push(`- **Technologies:** ${result.tech_stack.database.join(', ')}\n`);
        sections.push(`\n`);
      }

      if (result.tech_stack.infrastructure && result.tech_stack.infrastructure.length > 0) {
        sections.push(`### Infrastructure\n`);
        sections.push(`- **Technologies:** ${result.tech_stack.infrastructure.join(', ')}\n`);
        sections.push(`\n`);
      }

      if (result.tech_stack.devops && result.tech_stack.devops.length > 0) {
        sections.push(`### DevOps\n`);
        sections.push(`- **Tools:** ${result.tech_stack.devops.join(', ')}\n`);
        sections.push(`\n`);
      }

      if (result.tech_stack.third_party_services && result.tech_stack.third_party_services.length > 0) {
        sections.push(`### Third-Party Services\n`);
        sections.push(`- **Services:** ${result.tech_stack.third_party_services.join(', ')}\n`);
        sections.push(`\n`);
      }
    }

    // Development Timeline
    if (result.development_timeline) {
      sections.push(`## Development Timeline\n`);
      
      if (result.development_timeline.mvp) {
        sections.push(`### MVP Development\n`);
        sections.push(`- **Duration:** ${result.development_timeline.mvp}\n`);
        sections.push(`- **Scope:** Core features only\n`);
        sections.push(`\n`);
      }

      if (result.development_timeline.full_product) {
        sections.push(`### Full Product\n`);
        sections.push(`- **Duration:** ${result.development_timeline.full_product}\n`);
        sections.push(`- **Scope:** Complete feature set\n`);
        sections.push(`\n`);
      }

      if (result.development_timeline.phases && result.development_timeline.phases.length > 0) {
        sections.push(`### Development Phases\n`);
        result.development_timeline.phases.forEach((phase: any) => {
          sections.push(`#### ${phase.phase || 'Phase'}\n`);
          if (phase.duration) {
            sections.push(`- **Duration:** ${phase.duration}\n`);
          }
          if (phase.deliverables && phase.deliverables.length > 0) {
            sections.push(`- **Deliverables:**\n`);
            phase.deliverables.forEach((deliverable: string) => {
              sections.push(`  - ${deliverable}\n`);
            });
          }
          sections.push(`\n`);
        });
      }
    }

    // Team Requirements
    if (result.team_requirements) {
      sections.push(`## Team Requirements\n`);
      const team = result.team_requirements;
      
      if (team.developers) {
        sections.push(`- **Developers:** ${team.developers} full-time\n`);
      }
      if (team.designers) {
        sections.push(`- **Designers:** ${team.designers} full-time\n`);
      }
      if (team.devops) {
        sections.push(`- **DevOps:** ${team.devops} FTE\n`);
      }
      if (team.qa) {
        sections.push(`- **QA Engineers:** ${team.qa} full-time\n`);
      }
      
      if (team.skills_required && team.skills_required.length > 0) {
        sections.push(`\n### Required Skills\n`);
        team.skills_required.forEach((skill: string) => {
          sections.push(`- ${skill}\n`);
        });
      }
      sections.push(`\n`);
    }

    // Architecture Recommendations
    if (result.architecture_recommendations) {
      sections.push(`## Architecture Recommendations\n`);
      const arch = result.architecture_recommendations;
      
      if (arch.pattern) {
        sections.push(`### Architecture Pattern\n`);
        sections.push(`- **Pattern:** ${arch.pattern}\n`);
        sections.push(`\n`);
      }

      if (arch.scalability_approach) {
        sections.push(`### Scalability Approach\n`);
        sections.push(`${arch.scalability_approach}\n`);
        sections.push(`\n`);
      }

      if (arch.security_considerations && arch.security_considerations.length > 0) {
        sections.push(`### Security Considerations\n`);
        arch.security_considerations.forEach((consideration: string) => {
          sections.push(`- ${consideration}\n`);
        });
        sections.push(`\n`);
      }

      if (arch.performance_optimizations && arch.performance_optimizations.length > 0) {
        sections.push(`### Performance Optimizations\n`);
        arch.performance_optimizations.forEach((optimization: string) => {
          sections.push(`- ${optimization}\n`);
        });
        sections.push(`\n`);
      }
    }

    // Technical Risks
    if (result.technical_risks && result.technical_risks.length > 0) {
      sections.push(`## Technical Risks\n`);
      result.technical_risks.forEach((risk: any, index: number) => {
        sections.push(`${index + 1}. **${risk.risk || 'Risk'}`);
        if (risk.severity) {
          sections.push(` (${risk.severity} severity)`);
        }
        sections.push(`**\n`);
        if (risk.mitigation) {
          sections.push(`   - **Mitigation:** ${risk.mitigation}\n`);
        }
        sections.push(`\n`);
      });
    }

    // Conclusion
    sections.push(`## Conclusion\n`);
    sections.push(
      `The technical assessment provides a comprehensive analysis of the technology stack, development timeline, and team requirements. `,
    );
    if (result.development_timeline?.mvp) {
      sections.push(
        `The MVP can be developed within ${result.development_timeline.mvp}, `,
      );
    }
    if (result.tech_stack) {
      sections.push(
        `using the recommended technology stack. `,
      );
    }
    sections.push(
      `The proposed architecture is designed for scalability, maintainability, and performance.\n`,
    );
    sections.push(`\n`);

    return sections.join('');
  }
}

