import { describe, expect, it } from 'vitest';
import { nameKey } from '@citizenrun/shared';
import { evaluateArMunicipalCarryover } from './arkansas.ts';

function requireNameKey(first: string, last: string): string {
  const key = nameKey(first, last);
  if (key === null) throw new Error(`expected name key for ${first} ${last}`);
  return key;
}

describe('evaluateArMunicipalCarryover', () => {
  it('keeps an unopposed council member who did not appear on the ballot', () => {
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-1',
      holderFirst: 'Avery',
      holderLast: 'Holloway',
      printedTermEnd: null,
      today: '2027-01-02',
      losersByOfficeSlug: new Map(),
    });
    expect(decision).toEqual({ action: 'keep', reason: 'unopposed_or_not_on_ballot' });
  });

  it('ends a holder who lost the election for that same office once 2027 begins', () => {
    const key = requireNameKey('Jordan', 'Bramwell');
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-2',
      holderFirst: 'Jordan',
      holderLast: 'Bramwell',
      printedTermEnd: null,
      today: '2027-01-02',
      losersByOfficeSlug: new Map([['ar-pine-bluff-city-council-ward-2', new Set([key])]]),
    });
    expect(decision).toEqual({
      action: 'end',
      reason: 'lost_election',
      endedOn: '2026-12-31',
    });
  });

  it('keeps a council member whose name only lost a different city office (such as mayor)', () => {
    const key = requireNameKey('Morgan', 'Caldwell');
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-3',
      holderFirst: 'Morgan',
      holderLast: 'Caldwell',
      printedTermEnd: null,
      today: '2027-01-02',
      losersByOfficeSlug: new Map([['ar-pine-bluff-mayor', new Set([key])]]),
    });
    expect(decision).toEqual({ action: 'keep', reason: 'unopposed_or_not_on_ballot' });
  });

  it('ends a holder whose city page prints a 2026 term end once 2027 begins', () => {
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-4',
      holderFirst: 'Taylor',
      holderLast: 'Kerrigan',
      printedTermEnd: '2026-12-31',
      today: '2027-01-02',
      losersByOfficeSlug: new Map(),
    });
    expect(decision).toEqual({
      action: 'end',
      reason: 'printed_term_ended',
      endedOn: '2026-12-31',
    });
  });

  it('keeps a holder whose city page prints a future term end', () => {
    const key = requireNameKey('Riley', 'Whitaker');
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-5',
      holderFirst: 'Riley',
      holderLast: 'Whitaker',
      printedTermEnd: '2028-12-31',
      today: '2027-01-02',
      losersByOfficeSlug: new Map([['ar-pine-bluff-city-council-ward-5', new Set([key])]]),
    });
    expect(decision).toEqual({ action: 'keep', reason: 'printed_term_future' });
  });
});
