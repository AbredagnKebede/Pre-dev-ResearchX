import {
  CHECK_CHAT_LIMIT_KEY,
  CheckChatLimit,
} from './check-chat-limit.decorator';
import {
  CHECK_RESEARCH_LIMIT_KEY,
  CheckResearchLimit,
} from './check-research-limit.decorator';
import {
  REQUIRED_FEATURE_KEY,
  RequireFeature,
} from './require-feature.decorator';
import { REQUIRED_TIERS_KEY, RequireTier } from './require-tier.decorator';

describe('billing decorators', () => {
  it('sets quota and tier metadata', () => {
    class Demo {
      @CheckChatLimit()
      chat() {}

      @CheckResearchLimit()
      research() {}

      @RequireFeature('monitoring')
      feature() {}

      @RequireTier('basic', 'premium')
      tier() {}
    }

    expect(Reflect.getMetadata(CHECK_CHAT_LIMIT_KEY, Demo.prototype.chat)).toBe(
      true
    );
    expect(
      Reflect.getMetadata(CHECK_RESEARCH_LIMIT_KEY, Demo.prototype.research)
    ).toBe(true);
    expect(
      Reflect.getMetadata(REQUIRED_FEATURE_KEY, Demo.prototype.feature)
    ).toBe('monitoring');
    expect(
      Reflect.getMetadata(REQUIRED_TIERS_KEY, Demo.prototype.tier)
    ).toEqual(['basic', 'premium']);
  });
});
