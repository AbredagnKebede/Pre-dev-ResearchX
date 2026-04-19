import { SetMetadata } from '@nestjs/common';

export const CHECK_RESEARCH_LIMIT_KEY = 'check_research_limit';
export const CheckResearchLimit = () =>
  SetMetadata(CHECK_RESEARCH_LIMIT_KEY, true);
