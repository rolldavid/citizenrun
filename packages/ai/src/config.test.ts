import { describe, expect, it } from 'vitest';
import { AI_SHARE_USD } from './config.ts';

describe('AI_SHARE_USD', () => {
  it('the pipeline share is 500 and screening 8', () => {
    expect(AI_SHARE_USD).toEqual({ pipeline: 500, screening: 8 });
  });
});
