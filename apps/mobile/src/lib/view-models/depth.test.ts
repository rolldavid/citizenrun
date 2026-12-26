import type { FieldMeta } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  personSummaryFusion,
  personSummaryNonpartisan,
  personSummaryParty,
  personSummaryPartyConflict,
  personSummaryPartyUnknown,
} from './__fixtures__/civic';
import { partyFactsOf, proofOf } from './depth';

const CHECKED_AT = '2026-11-09T15:00:00.000Z';

const PLAIN: FieldMeta = {
  sourceUrl: 'https://example.test/fixture-source',
  quote: 'The treasurer is paid $52,900 a year.',
  confidence: 'high',
  checkedAt: CHECKED_AT,
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

describe('proofOf', () => {
  it('a proof carries every addition', () => {
    const proof = proofOf({
      ...PLAIN,
      confidence: 'low',
      derived: { rule: 'result_winner', inputCount: 1 },
      conflict: [
        { value: '4800000', sourceUrl: 'https://example.test/other', checkedAt: CHECKED_AT },
        { value: '5000000', sourceUrl: null, checkedAt: CHECKED_AT },
      ],
    });
    expect(proof?.derivedFrom).toEqual({
      kind: 'result',
      rule: 'result_winner',
      year: null,
      sourceUrl: null,
    });
    expect(proof?.conflict).toEqual([
      { value: '4800000', sourceUrl: 'https://example.test/other', checkedAt: CHECKED_AT },
      { value: '5000000', sourceUrl: null, checkedAt: CHECKED_AT },
    ]);
    // How often a source is checked is not sent by the API.
    expect(proof?.cadence).toBeNull();

    const plain = proofOf(PLAIN);
    expect(plain).toEqual({
      meta: PLAIN,
      derivedFrom: null,
      cadence: null,
      conflict: null,
      asOf: '2026-11-09',
      stale: false,
    });
  });

  it('reads each derivation rule as its kind', () => {
    const kindOf = (rule: NonNullable<FieldMeta['derived']>['rule']) =>
      proofOf({ ...PLAIN, confidence: 'low', derived: { rule, inputCount: 2 } })?.derivedFrom?.kind;
    expect(kindOf('result_cycle')).toBe('result');
    expect(kindOf('result_winner')).toBe('result');
    expect(kindOf('no_filing_after_close')).toBe('candidate_list');
    expect(kindOf('term_count')).toBe('term_count');
  });

  it('how often a source is checked is carried where it is sent', () => {
    expect(proofOf({ ...PLAIN, cadence: 'weekly' })?.cadence).toBe('weekly');
    expect(proofOf(PLAIN)?.cadence).toBeNull();
  });

  it('an empty conflict list is no conflict', () => {
    expect(proofOf({ ...PLAIN, conflict: [] })?.conflict).toBeNull();
  });

  it('no meta, no proof', () => {
    expect(proofOf(undefined)).toBeNull();
    expect(proofOf(null)).toBeNull();
  });

  it('age is carried', () => {
    const stale = proofOf({
      ...PLAIN,
      checkedAt: '2026-03-02T15:00:00.000Z',
      asOf: '2026-03-02',
      stale: true,
    });
    expect(stale).toMatchObject({ stale: true, asOf: '2026-03-02' });
    expect(proofOf(PLAIN)).toMatchObject({ stale: false, asOf: CHECKED_AT.slice(0, 10) });
  });
});

describe('partyFactsOf', () => {
  it("party facts read the seat's ballot", () => {
    expect(partyFactsOf(personSummaryParty, true)).toMatchObject({
      party: 'democratic',
      partisan: true,
      fusion: [],
      disputed: false,
    });
    expect(partyFactsOf(personSummaryParty, false)).toMatchObject({
      party: 'democratic',
      partisan: false,
    });
  });

  it('never makes up a party', () => {
    expect(partyFactsOf(personSummaryPartyUnknown, true)).toMatchObject({
      party: null,
      partisan: true,
      proof: null,
    });
    // A nonpartisan label keeps the person's own party; the ballot reading says nonpartisan.
    expect(partyFactsOf(personSummaryNonpartisan, false)).toMatchObject({
      party: 'republican',
      partisan: false,
    });
  });

  it('a disagreement and fusion lines are carried', () => {
    expect(partyFactsOf(personSummaryPartyConflict, true).disputed).toBe(true);
    expect(partyFactsOf(personSummaryFusion, true).fusion).toEqual(['working_families']);
  });

  it("a label's source stands as the proof when no FieldMeta is sent", () => {
    const facts = partyFactsOf(personSummaryParty, true);
    expect(facts.sourceUrl).toBe('https://example.test/fixture-county/roster');
    expect(facts.proof).toMatchObject({ meta: null, asOf: '2026-11-09', stale: false });
  });

  it('the FieldMeta of the party wins over the label', () => {
    const facts = partyFactsOf(personSummaryParty, true, personSummaryParty.partyLabel, {
      ...PLAIN,
      conflict: [{ value: 'independent', sourceUrl: null, checkedAt: CHECKED_AT }],
    });
    expect(facts.proof?.meta?.sourceUrl).toBe(PLAIN.sourceUrl);
    expect(facts.sourceUrl).toBe(PLAIN.sourceUrl);
    expect(facts.disputed).toBe(true);
  });
});
