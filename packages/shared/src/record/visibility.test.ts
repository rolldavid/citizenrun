import { describe, expect, it } from 'vitest';
import { fundingShown } from './visibility.ts';
import type { RecordContext } from './visibility.ts';

function context(fundingOn: boolean, federal: readonly number[] | null): RecordContext {
  const moneyScopes = new Map<
    string,
    { loadedCycles: readonly number[]; topicLinesLive: boolean }
  >();
  if (federal !== null) {
    moneyScopes.set('federal', { loadedCycles: federal, topicLinesLive: false });
  }
  return { switches: { fundingOn }, moneyScopes };
}

describe('fundingShown', () => {
  it('funding shows only with the switch and a loaded scope', () => {
    expect(fundingShown(context(false, [2026]), 'federal')).toBe(false);
    expect(fundingShown(context(true, null), 'federal')).toBe(false);
    expect(fundingShown(context(true, []), 'federal')).toBe(false);
    expect(fundingShown(context(true, [2026]), 'federal')).toBe(true);
    expect(fundingShown(context(true, [2026]), 'NC')).toBe(false);
  });
});
