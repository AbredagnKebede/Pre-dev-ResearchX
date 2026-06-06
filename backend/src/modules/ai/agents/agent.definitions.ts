import { ExpertAgent } from './agent.interface';
import type { CoverageTag } from '../validation/schemas/agent-output.schemas';

/**
 * Agent Definitions
 * Metadata and structure for all expert AI agents
 *
 * Note: These are definitions only. Actual agent implementations
 * will be created in the Expert Agent Framework.
 */

// Step 11 — every agent declares which closed-enum coverage tags it can
// satisfy. The Project Manager AI uses this for routing; the coverage
// policy uses it to verify the decomposition meets the project floor.
const COVERAGE: Record<string, CoverageTag[]> = {
  market_intelligence_ai: ['market', 'osint'],
  consumer_psychology_ai: ['consumer'],
  engineering_ai: ['tech'],
  legal_policy_ai: ['regulatory'],
  finance_ai: ['financial'],
  marketing_ai: ['gtm', 'consumer'],
  risk_analysis_ai: ['risk'],
  osint_ai: ['osint', 'market'],
  // backup_agent intentionally has no coverage tags — it is a fallback for
  // unsatisfied tags, but its presence in the registry alone must NOT
  // satisfy any required tag automatically. Coverage policy checks the
  // union of EXPLICIT task coverage_tags, so backup tasks injected by the
  // policy carry their target tag (see defaultTaskFor in coverage-policy).
  backup_agent: [],
};

export const MARKET_INTELLIGENCE_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'market_intelligence_ai',
  name: 'Market Intelligence AI',
  coverageTags: COVERAGE.market_intelligence_ai,
  description:
    'Competitive analysis, market sizing, SWOT analysis, industry trends',
  capabilities: [
    'competitive analysis',
    'market sizing',
    'swot analysis',
    'industry trends',
    'market gaps identification',
    'competitor profiling',
  ],
  knowledgeSources: [
    'Crunchbase',
    'industry reports',
    'news articles',
    'market research databases',
  ],
  outputSchema: {
    result_data: {
      competitors: 'array',
      market_size: 'string',
      growth_rate: 'string',
      market_gaps: 'array',
      trends: 'array',
      swot_analysis: 'object',
    },
    markdown_sections: [
      'Executive Summary',
      'Competitive Landscape',
      'Market Size & Growth',
      'Market Opportunities',
      'SWOT Analysis',
    ],
  },
};

export const CONSUMER_PSYCHOLOGY_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'consumer_psychology_ai',
  name: 'Consumer Psychology AI',
  coverageTags: COVERAGE.consumer_psychology_ai,
  description:
    'Target audience profiles, behavior analysis, psychographics, pain points',
  capabilities: [
    'target audience profiling',
    'behavior analysis',
    'psychographics',
    'pain point identification',
    'user persona creation',
    'behavior pattern analysis',
  ],
  knowledgeSources: [
    'academic papers',
    'consumer research',
    'social sentiment',
    'behavioral economics studies',
  ],
  outputSchema: {
    result_data: {
      target_audience: 'object',
      pain_points: 'array',
      psychographics: 'object',
      behavior_patterns: 'array',
      user_personas: 'array',
    },
    markdown_sections: [
      'Target Audience Analysis',
      'Pain Points',
      'Psychographics',
      'Behavior Patterns',
      'User Personas',
    ],
  },
};

export const ENGINEERING_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'engineering_ai',
  name: 'Engineering AI',
  coverageTags: COVERAGE.engineering_ai,
  description:
    'Tech stack recommendations, architecture design, development timeline, technical feasibility',
  capabilities: [
    'tech stack recommendations',
    'architecture design',
    'development timeline',
    'technical feasibility',
    'team requirements',
    'technical risk assessment',
  ],
  knowledgeSources: [
    'technical documentation',
    'Stack Overflow',
    'GitHub',
    'architecture patterns',
    'technology benchmarks',
  ],
  outputSchema: {
    result_data: {
      tech_stack: 'object',
      development_timeline: 'object',
      team_requirements: 'object',
      technical_risks: 'array',
      architecture_recommendations: 'object',
    },
    markdown_sections: [
      'Recommended Tech Stack',
      'Development Timeline',
      'Team Requirements',
      'Architecture Recommendations',
      'Technical Risks',
    ],
  },
};

export const LEGAL_POLICY_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'legal_policy_ai',
  name: 'Legal/Policy AI',
  coverageTags: COVERAGE.legal_policy_ai,
  description:
    'Regulatory requirements, compliance checklist, legal risk assessment, policy analysis',
  capabilities: [
    'regulatory requirements',
    'compliance checklist',
    'legal risk assessment',
    'policy analysis',
    'permits and licenses',
    'data privacy requirements',
  ],
  knowledgeSources: [
    'government databases',
    'legal documents',
    'compliance guides',
    'regulatory frameworks',
  ],
  outputSchema: {
    result_data: {
      regulatory_requirements: 'array',
      compliance_checklist: 'array',
      legal_risks: 'array',
      permits_licenses: 'array',
      data_privacy_requirements: 'array',
    },
    markdown_sections: [
      'Regulatory Requirements',
      'Compliance Checklist',
      'Legal Risks',
      'Permits & Licenses',
      'Data Privacy Requirements',
    ],
  },
};

export const FINANCE_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'finance_ai',
  name: 'Finance AI',
  coverageTags: COVERAGE.finance_ai,
  description:
    'Startup costs, revenue projections, funding options, financial modeling',
  capabilities: [
    'startup cost estimation',
    'revenue projections',
    'funding options',
    'financial modeling',
    'break-even analysis',
    'profitability timeline',
  ],
  knowledgeSources: [
    'industry benchmarks',
    'funding databases',
    'financial reports',
    'startup cost databases',
  ],
  outputSchema: {
    result_data: {
      startup_costs: 'object',
      revenue_projections: 'object',
      funding_options: 'array',
      profitability_timeline: 'string',
      break_even_analysis: 'object',
    },
    markdown_sections: [
      'Startup Costs',
      'Revenue Projections',
      'Funding Options',
      'Break-Even Analysis',
      'Profitability Timeline',
    ],
  },
};

export const MARKETING_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'marketing_ai',
  name: 'Marketing AI',
  coverageTags: COVERAGE.marketing_ai,
  description:
    'Go-to-market strategy, marketing channels, messaging, growth tactics',
  capabilities: [
    'go-to-market strategy',
    'marketing channels',
    'messaging framework',
    'growth tactics',
    'budget allocation',
    'marketing campaigns',
  ],
  knowledgeSources: [
    'marketing case studies',
    'growth hacking resources',
    'marketing benchmarks',
    'channel effectiveness data',
  ],
  outputSchema: {
    result_data: {
      go_to_market_strategy: 'object',
      marketing_channels: 'array',
      messaging_framework: 'object',
      growth_tactics: 'array',
      budget_allocation: 'object',
    },
    markdown_sections: [
      'Go-to-Market Strategy',
      'Marketing Channels',
      'Messaging Framework',
      'Growth Tactics',
      'Budget Allocation',
    ],
  },
};

export const RISK_ANALYSIS_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'risk_analysis_ai',
  name: 'Risk Analysis AI',
  coverageTags: COVERAGE.risk_analysis_ai,
  description:
    'Risk identification, mitigation strategies, probability assessment, failure analysis',
  capabilities: [
    'risk identification',
    'mitigation strategies',
    'probability assessment',
    'failure analysis',
    'contingency planning',
    'risk matrix creation',
  ],
  knowledgeSources: [
    'industry risk databases',
    'failure case studies',
    'risk assessment frameworks',
    'industry benchmarks',
  ],
  outputSchema: {
    result_data: {
      identified_risks: 'array',
      risk_probability: 'object',
      mitigation_strategies: 'array',
      contingency_plans: 'array',
      risk_matrix: 'object',
    },
    markdown_sections: [
      'Identified Risks',
      'Risk Probability Assessment',
      'Mitigation Strategies',
      'Contingency Plans',
      'Risk Matrix',
    ],
  },
};

export const OSINT_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'osint_ai',
  name: 'OSINT AI',
  coverageTags: COVERAGE.osint_ai,
  description:
    'IP analysis, funding opportunities, hiring signals, sentiment analysis, open-source intelligence',
  capabilities: [
    'ip analysis',
    'funding opportunities',
    'hiring signals',
    'sentiment analysis',
    'competitive intelligence',
    'open-source intelligence',
  ],
  knowledgeSources: [
    'patent databases',
    'grant databases',
    'job boards',
    'social media',
    'public records',
  ],
  outputSchema: {
    result_data: {
      ip_analysis: 'object',
      funding_opportunities: 'array',
      hiring_signals: 'object',
      sentiment_analysis: 'object',
      competitive_intelligence: 'object',
    },
    markdown_sections: [
      'IP Analysis',
      'Funding Opportunities',
      'Hiring Signals',
      'Sentiment Analysis',
      'Competitive Intelligence',
    ],
  },
};

export const BACKUP_AGENT: Omit<ExpertAgent, 'execute'> = {
  id: 'backup_agent',
  name: 'Backup Agent',
  coverageTags: COVERAGE.backup_agent,
  description:
    'General-purpose research agent that adapts to any domain or task type when specialized agents are unavailable',
  capabilities: [
    'general research',
    'cross-domain analysis',
    'comprehensive research',
    'adaptive analysis',
    'fallback research',
  ],
  knowledgeSources: [
    'general knowledge',
    'industry reports',
    'academic sources',
    'public databases',
    'comprehensive research databases',
  ],
  outputSchema: {
    result_data: {
      analysis_summary: 'string',
      key_findings: 'array',
      recommendations: 'array',
      insights: 'array',
      additional_data: 'object',
    },
    markdown_sections: [
      'Analysis Summary',
      'Key Findings',
      'Recommendations',
      'Insights',
      'Additional Information',
    ],
  },
};

/**
 * All agent definitions
 */
export const ALL_AGENT_DEFINITIONS = [
  MARKET_INTELLIGENCE_AGENT,
  CONSUMER_PSYCHOLOGY_AGENT,
  ENGINEERING_AGENT,
  LEGAL_POLICY_AGENT,
  FINANCE_AGENT,
  MARKETING_AGENT,
  RISK_ANALYSIS_AGENT,
  OSINT_AGENT,
  BACKUP_AGENT,
] as const;
