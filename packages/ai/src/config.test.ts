import { describe, expect, it } from 'vitest';
import {
  AI_MODEL,
  AI_SHARE_USD,
  ESCALATION_DAILY_BUDGET_USD,
  ESCALATION_MAX_TOKENS,
  ESCALATION_MODEL,
  ESCALATION_MONTHLY_BUDGET_USD,
  ESCALATION_ON,
  EXTRACTION_MAX_TOKENS,
} from './config.ts';

describe('AI config', () => {
  it('the pipeline share is 500 and screening 8', () => {
    expect(AI_SHARE_USD).toEqual({ pipeline: 500, screening: 8 });
  });

  it('keeps Haiku 5.5 as the default model and configures Opus 5.6 escalation with strict caps', () => {
    expect(AI_MODEL).toBe('claude-haiku-5-5');
    expect(ESCALATION_MODEL).toBe('claude-opus-5-6');
    expect(ESCALATION_ON).toBe(true);
    expect(ESCALATION_MONTHLY_BUDGET_USD).toBe(150);
    expect(ESCALATION_DAILY_BUDGET_USD).toBe(5);
    expect(ESCALATION_MAX_TOKENS).toBe(4096);
    expect(EXTRACTION_MAX_TOKENS).toBe(2500);
  });
});
