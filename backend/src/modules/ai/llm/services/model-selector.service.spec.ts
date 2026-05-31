import {
  GEMINI_CHAT,
  GROQ_CHAT,
  OPENROUTER_CHAT,
} from '../constants/model-ids';
import { ModelSelectorService } from './model-selector.service';

describe('ModelSelectorService.selectModel', () => {
  let svc: ModelSelectorService;

  beforeEach(() => {
    svc = new ModelSelectorService();
  });

  // Groq
  it('should_return_small_groq_model_when_tokens_under_lower_bound', () => {
    expect(svc.selectModel('groq', 100)).toBe(GROQ_CHAT.SMALL);
    expect(svc.selectModel('groq', 4800)).toBe(GROQ_CHAT.SMALL);
  });

  it('should_return_medium_groq_model_when_tokens_between_4801_and_9600', () => {
    expect(svc.selectModel('groq', 4801)).toBe(GROQ_CHAT.MEDIUM);
    expect(svc.selectModel('groq', 9600)).toBe(GROQ_CHAT.MEDIUM);
  });

  it('should_return_large_groq_model_when_tokens_between_9601_and_24000', () => {
    expect(svc.selectModel('groq', 9601)).toBe(GROQ_CHAT.LARGE);
    expect(svc.selectModel('groq', 24000)).toBe(GROQ_CHAT.LARGE);
  });

  it('should_return_null_when_groq_tokens_exceed_all_models', () => {
    expect(svc.selectModel('groq', 24001)).toBeNull();
  });

  it('should_keep_current_groq_model_when_current_is_large_regardless_of_tokens', () => {
    // If already on LARGE, stick with it
    expect(svc.selectModel('groq', 30000, GROQ_CHAT.LARGE)).toBe(
      GROQ_CHAT.LARGE
    );
  });

  it('should_upgrade_to_large_when_on_medium_and_tokens_exceed_medium_limit', () => {
    expect(svc.selectModel('groq', 12001, GROQ_CHAT.MEDIUM)).toBe(
      GROQ_CHAT.LARGE
    );
  });

  it('should_stay_on_medium_when_tokens_still_fit', () => {
    expect(svc.selectModel('groq', 12000, GROQ_CHAT.MEDIUM)).toBe(
      GROQ_CHAT.MEDIUM
    );
  });

  it('should_start_fresh_when_current_model_is_not_in_the_hierarchy', () => {
    expect(svc.selectModel('groq', 100, 'some-unknown-model')).toBe(
      GROQ_CHAT.SMALL
    );
  });

  // Gemini
  it('should_return_flash_when_gemini_tokens_are_within_limit', () => {
    expect(svc.selectModel('google', 100)).toBe(GEMINI_CHAT.FLASH);
    expect(svc.selectModel('google', 200000)).toBe(GEMINI_CHAT.FLASH);
  });

  it('should_return_pro_when_gemini_tokens_exceed_200k', () => {
    expect(svc.selectModel('google', 200001)).toBe(GEMINI_CHAT.PRO);
  });

  // OpenRouter
  it('should_return_small_openrouter_when_tokens_under_or_at_6400', () => {
    expect(svc.selectModel('openrouter', 100)).toBe(OPENROUTER_CHAT.SMALL);
    expect(svc.selectModel('openrouter', 6400)).toBe(OPENROUTER_CHAT.SMALL);
  });

  it('should_return_large_openrouter_when_tokens_exceed_6400', () => {
    expect(svc.selectModel('openrouter', 6401)).toBe(OPENROUTER_CHAT.LARGE);
  });

  // Unknown provider
  it('should_return_current_model_when_provider_is_not_recognized', () => {
    expect(svc.selectModel('anthropic', 100, 'claude-sonnet-3.5')).toBe(
      'claude-sonnet-3.5'
    );
  });

  it('should_return_null_for_unknown_provider_without_current_model', () => {
    expect(svc.selectModel('anthropic', 100)).toBeNull();
  });

  it('should_use_structured_floor_model_for_small_structured_groq_requests_when_env_set', () => {
    const previous = process.env.GROQ_STRUCTURED_FLOOR_MODEL;
    process.env.GROQ_STRUCTURED_FLOOR_MODEL = GROQ_CHAT.MEDIUM;
    try {
      expect(
        svc.selectModel('groq', 100, undefined, { structured: true })
      ).toBe(GROQ_CHAT.MEDIUM);
      expect(
        svc.selectModel('groq', 100, undefined, { structured: false })
      ).toBe(GROQ_CHAT.SMALL);
    } finally {
      if (previous === undefined) {
        delete process.env.GROQ_STRUCTURED_FLOOR_MODEL;
      } else {
        process.env.GROQ_STRUCTURED_FLOOR_MODEL = previous;
      }
    }
  });

  it('should_keep_small_tier_when_structured_hint_is_set_without_floor_env', () => {
    const previous = process.env.GROQ_STRUCTURED_FLOOR_MODEL;
    delete process.env.GROQ_STRUCTURED_FLOOR_MODEL;
    try {
      expect(
        svc.selectModel('groq', 100, undefined, { structured: true })
      ).toBe(GROQ_CHAT.SMALL);
    } finally {
      if (previous !== undefined) {
        process.env.GROQ_STRUCTURED_FLOOR_MODEL = previous;
      }
    }
  });
});

describe('ModelSelectorService.getLargerModel', () => {
  let svc: ModelSelectorService;

  beforeEach(() => {
    svc = new ModelSelectorService();
  });

  it('should_return_next_larger_groq_model_when_small', () => {
    expect(svc.getLargerModel('groq', GROQ_CHAT.SMALL)).toBe(GROQ_CHAT.MEDIUM);
  });

  it('should_return_next_larger_groq_model_when_medium', () => {
    expect(svc.getLargerModel('groq', GROQ_CHAT.MEDIUM)).toBe(GROQ_CHAT.LARGE);
  });

  it('should_return_null_when_groq_already_largest', () => {
    expect(svc.getLargerModel('groq', GROQ_CHAT.LARGE)).toBeNull();
  });

  it('should_return_pro_when_gemini_current_is_flash', () => {
    expect(svc.getLargerModel('google', GEMINI_CHAT.FLASH)).toBe(
      GEMINI_CHAT.PRO
    );
  });

  it('should_return_null_when_gemini_already_pro', () => {
    expect(svc.getLargerModel('google', GEMINI_CHAT.PRO)).toBeNull();
  });

  it('should_return_large_when_openrouter_current_is_small', () => {
    expect(svc.getLargerModel('openrouter', OPENROUTER_CHAT.SMALL)).toBe(
      OPENROUTER_CHAT.LARGE
    );
  });

  it('should_return_null_when_openrouter_already_large', () => {
    expect(svc.getLargerModel('openrouter', OPENROUTER_CHAT.LARGE)).toBeNull();
  });

  it('should_return_null_for_unknown_provider', () => {
    expect(svc.getLargerModel('anthropic', 'some-model')).toBeNull();
  });

  it('should_return_null_when_model_not_in_hierarchy', () => {
    expect(svc.getLargerModel('groq', 'random-model')).toBeNull();
  });
});

describe('ModelSelectorService.getFallbackModel', () => {
  let svc: ModelSelectorService;

  beforeEach(() => {
    svc = new ModelSelectorService();
  });

  it('should_return_next_in_fallback_order_when_openrouter_model_found', () => {
    // Fallback order is [LARGE, SMALL] — so current LARGE → SMALL
    expect(svc.getFallbackModel('openrouter', OPENROUTER_CHAT.LARGE)).toBe(
      OPENROUTER_CHAT.SMALL
    );
  });

  it('should_return_null_when_openrouter_model_is_last_in_fallback_order', () => {
    expect(
      svc.getFallbackModel('openrouter', OPENROUTER_CHAT.SMALL)
    ).toBeNull();
  });

  it('should_return_null_for_groq_provider', () => {
    expect(svc.getFallbackModel('groq', GROQ_CHAT.SMALL)).toBeNull();
  });

  it('should_return_null_for_google_provider', () => {
    expect(svc.getFallbackModel('google', GEMINI_CHAT.FLASH)).toBeNull();
  });

  it('should_return_null_for_unknown_provider', () => {
    expect(svc.getFallbackModel('anthropic', 'some-model')).toBeNull();
  });

  it('should_return_null_when_model_not_in_fallback_order', () => {
    expect(svc.getFallbackModel('openrouter', 'unknown-model')).toBeNull();
  });
});
