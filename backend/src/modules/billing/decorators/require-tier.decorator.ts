import { SetMetadata } from '@nestjs/common';

export const REQUIRED_TIERS_KEY = 'required_tiers';
export const RequireTier = (...tiers: string[]) =>
  SetMetadata(REQUIRED_TIERS_KEY, tiers);
