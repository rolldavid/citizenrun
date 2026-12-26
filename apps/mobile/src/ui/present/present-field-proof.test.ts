import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it, vi } from 'vitest';

import type { Proof } from '@/lib/view-models/depth.types';

import { presentFactMark, presentFieldProof } from './present-field-proof';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

// Every source here is invented: the pages of Fixture Wren County.
const BUDGET = 'https://www.wrencounty.example/budget-2026';
const HANDBOOK = 'https://hr.wrencounty.example/handbook';
const CODE = 'https://code.zz.example/title-12/chapter-4';

function meta(over: Partial<FieldMeta> = {}): FieldMeta {
  return {
    sourceUrl: BUDGET,
    quote: 'The treasurer is paid $52,900 a year.',
    confidence: 'high',
    checkedAt: '2026-11-09T15:00:00.000Z',
    ruleCitation: null,
    asOf: '2026-11-09',
    stale: false,
    secondSourceUrl: null,
    conflict: null,
    ...over,
  };
}

function proof(over: Partial<Proof> = {}): Proof {
  return {
    meta: meta(),
    derivedFrom: null,
    cadence: 'daily',
    conflict: null,
    asOf: '2026-11-09',
    stale: false,
    ...over,
  };
}

const onReport = vi.fn<() => void>();
const onClose = vi.fn<() => void>();
const BIND = { onReport, onClose };

describe('presentFieldProof', () => {
  it('a plain proof', () => {
    expect(presentFieldProof('Pays', '$52,900 a year', proof(), t, ctx, BIND)).toEqual({
      label: 'Pays',
      value: '$52,900 a year',
      sources: [
        {
          // The host without its www, as a source line writes it.
          publisher: 'wrencounty.example',
          url: BUDGET,
          quote: 'The treasurer is paid $52,900 a year.',
          checked: 'Checked Nov 9, 2026',
          value: null,
        },
      ],
      confidence: 'High confidence',
      confidenceLevel: 'high',
      cadence: 'Checked daily',
      derived: null,
      ruleCitation: null,
      disputed: null,
      stale: null,
      onReport,
      onClose,
    });
  });

  it('every confidence and every cadence has its words', () => {
    const confidenceOf = (confidence: FieldMeta['confidence']) =>
      presentFieldProof('Pays', '$1', proof({ meta: meta({ confidence }) }), t, ctx, BIND)
        .confidence;
    expect(confidenceOf('medium')).toBe('Medium confidence');
    expect(confidenceOf('low')).toBe('Low confidence');
    const cadenceOf = (cadence: Proof['cadence']) =>
      presentFieldProof('Pays', '$1', proof({ cadence }), t, ctx, BIND).cadence;
    expect(cadenceOf('nightly')).toBe('Checked every night');
    expect(cadenceOf('hourly_in_filing_window')).toBe('Checked every hour while filing is open');
    expect(cadenceOf('weekly')).toBe('Checked weekly');
    expect(cadenceOf('monthly')).toBe('Checked monthly');
    expect(cadenceOf('on_publication')).toBe('Checked when the source publishes');
    expect(cadenceOf('yearly')).toBe('Updated each year');
    // How often a source is checked is not made up when it is not sent.
    expect(cadenceOf(null)).toBeNull();
  });

  it('derived from a result', () => {
    const derivedOf = (derivedFrom: Proof['derivedFrom']) =>
      presentFieldProof('Holder since', '2025', proof({ derivedFrom }), t, ctx, BIND).derived;
    expect(derivedOf({ kind: 'result', rule: 'result_winner', year: 2024, sourceUrl: null })).toBe(
      'Worked out from the 2024 result.',
    );
    expect(
      derivedOf({
        kind: 'candidate_list',
        rule: 'no_filing_after_close',
        year: 2026,
        sourceUrl: null,
      }),
    ).toBe('Worked out from the 2026 candidate list.');
    expect(derivedOf({ kind: 'term_count', rule: 'term_count', year: null, sourceUrl: null })).toBe(
      'Worked out by counting the terms served against the limit set by law.',
    );
    // A year nobody sent is not named.
    expect(derivedOf({ kind: 'result', rule: 'result_cycle', year: null, sourceUrl: null })).toBe(
      'Worked out from an election result.',
    );
    expect(
      derivedOf({
        kind: 'candidate_list',
        rule: 'no_filing_after_close',
        year: null,
        sourceUrl: null,
      }),
    ).toBe('Worked out from the candidate list.');
  });

  it('disputed', () => {
    const shown = presentFieldProof(
      'Pays',
      '$52,900 a year',
      proof({
        conflict: [
          { value: '$51,000 a year', sourceUrl: HANDBOOK, checkedAt: '2026-10-12T09:00:00.000Z' },
        ],
      }),
      t,
      ctx,
      BIND,
    );
    // Each source with what it says: the value shown is the first source's.
    expect(shown.sources).toEqual([
      {
        publisher: 'wrencounty.example',
        url: BUDGET,
        quote: 'The treasurer is paid $52,900 a year.',
        checked: 'Checked Nov 9, 2026',
        value: '$52,900 a year',
      },
      {
        publisher: 'hr.wrencounty.example',
        url: HANDBOOK,
        quote: null,
        checked: 'Checked Oct 12, 2026',
        value: '$51,000 a year',
      },
    ]);
    expect(shown.disputed).toBe('These sources disagree. We show both until one is corrected.');
    // The value on the sheet is the one the tile shows: nothing is settled here.
    expect(shown.value).toBe('$52,900 a year');
    // A value stored as a key is worded by the caller.
    const worded = presentFieldProof(
      'Party',
      'Democratic',
      proof({
        conflict: [
          { value: 'working_families', sourceUrl: HANDBOOK, checkedAt: '2026-10-12T09:00:00.000Z' },
        ],
      }),
      t,
      ctx,
      BIND,
      (value) => (value ?? '').replaceAll('_', ' '),
    );
    expect(worded.sources[1]?.value).toBe('working families');
    // An empty list of claims is no dispute.
    const agreed = presentFieldProof('Pays', '$1', proof({ conflict: [] }), t, ctx, BIND);
    expect(agreed.disputed).toBeNull();
    expect(agreed.sources[0]?.value).toBeNull();
  });

  it('no source', () => {
    const shown = presentFieldProof(
      'Hours',
      'about 20 a week',
      proof({ meta: meta({ sourceUrl: null, quote: null, confidence: 'low' }), cadence: null }),
      t,
      ctx,
      BIND,
    );
    expect(shown.sources).toEqual([
      {
        publisher: 'A default value with no source yet',
        url: null,
        quote: null,
        checked: 'Checked Nov 9, 2026',
        value: null,
      },
    ]);
    expect(shown.confidence).toBe('Low confidence');
    // A link that is not https is read as no link.
    const plain = presentFieldProof(
      'Hours',
      'about 20 a week',
      proof({ meta: meta({ sourceUrl: 'http://wrencounty.example/hours', confidence: 'low' }) }),
      t,
      ctx,
      BIND,
    );
    expect(plain.sources[0]?.url).toBeNull();
    expect(plain.sources[0]?.publisher).toBe('A default value with no source yet');
  });

  it('a source whose address is kept back is a source, as sure as it was', () => {
    const shown = presentFieldProof(
      'Pays',
      '$52,900 a year',
      proof({
        meta: meta({ sourceUrl: null, sourceWithheld: true }),
        conflict: [
          {
            value: '$50,000',
            sourceUrl: null,
            sourceWithheld: true,
            checkedAt: '2026-11-09T15:00:00.000Z',
          },
        ],
      }),
      t,
      ctx,
      { onReport: null, onClose: vi.fn() },
    );
    const words = 'Address not shown because it holds personal details';
    expect(shown.sources.map(({ publisher, url }) => ({ publisher, url }))).toEqual([
      { publisher: words, url: null },
      { publisher: words, url: null },
    ]);
    expect(shown.sources[0]?.quote).toBe('The treasurer is paid $52,900 a year.');
    expect(shown.confidence).toBe('High confidence');
  });

  it('computed date', () => {
    const shown = presentFieldProof(
      'Filing closes',
      'Fri, Nov 20',
      proof({
        meta: meta({
          sourceUrl: CODE,
          quote: 'A declaration of candidacy is filed no later than 88 days before the election.',
          ruleCitation: 'Fixture Code 12-4-101',
        }),
      }),
      t,
      ctx,
      BIND,
    );
    expect(shown.ruleCitation).toBe('Fixture Code 12-4-101');
    expect(shown.sources[0]?.publisher).toBe('code.zz.example');
  });

  it('stale', () => {
    const aged = proof({ stale: true, asOf: '2026-03-02' });
    const shown = presentFieldProof('Pays', '$52,900 a year', aged, t, ctx, BIND);
    // The day stands once, with the source it was read from, and how often it is checked under all.
    expect(shown.sources[0]?.checked).toBe('Last confirmed Mar 2, 2026, not confirmed since');
    expect(shown).toMatchObject({ stale: null, cadence: 'Checked daily' });
    // A fresh value says nothing of its age.
    const fresh = presentFieldProof('Pays', '$52,900 a year', proof(), t, ctx, BIND);
    expect(fresh.stale).toBeNull();
    expect(fresh.sources[0]?.checked).toBe('Checked Nov 9, 2026');
    // With no date of its own the day it was checked is its age.
    expect(
      presentFieldProof('Pays', '$1', proof({ stale: true, asOf: null }), t, ctx, BIND).sources[0]
        ?.checked,
    ).toBe('Last confirmed Nov 9, 2026, not confirmed since');
  });

  it('a proof with no source of its own lists what other sources say, and no confidence', () => {
    const shown = presentFieldProof(
      'Party',
      'Democratic',
      proof({
        meta: null,
        cadence: null,
        conflict: [{ value: null, sourceUrl: HANDBOOK, checkedAt: '2026-10-12T09:00:00.000Z' }],
      }),
      t,
      ctx,
      BIND,
    );
    expect(shown.confidence).toBeNull();
    expect(shown).not.toHaveProperty('confidenceLevel');
    expect(shown.sources).toHaveLength(1);
    // One source is no disagreement, whatever it says.
    expect(shown.disputed).toBeNull();
    expect(shown.sources[0]?.value).toBe('not known yet');
  });

  it('a check time that is no instant is refused', () => {
    expect(() =>
      presentFieldProof('Pays', '$1', proof({ meta: meta({ checkedAt: 'soon' }) }), t, ctx, BIND),
    ).toThrow(RangeError);
  });
});

describe('presentFactMark', () => {
  const derivedFrom = {
    kind: 'result',
    rule: 'result_winner',
    year: 2024,
    sourceUrl: null,
  } as const;
  const conflict = [
    { value: '$51,000 a year', sourceUrl: HANDBOOK, checkedAt: '2026-10-12T09:00:00.000Z' },
  ];

  it('disputed wins over stale, and stale over derived', () => {
    expect(
      presentFactMark(proof({ conflict, stale: true, asOf: '2026-03-02', derivedFrom }), t, ctx),
    ).toEqual({ kind: 'disputed', text: 'Sources differ.' });
    expect(
      presentFactMark(proof({ stale: true, asOf: '2026-03-02', derivedFrom }), t, ctx),
    ).toEqual({ kind: 'stale', text: 'Last confirmed Mar 2.' });
    expect(presentFactMark(proof({ derivedFrom }), t, ctx)).toEqual({
      kind: 'derived',
      text: 'From the 2024 result.',
    });
  });

  it('none gives null', () => {
    expect(presentFactMark(proof(), t, ctx)).toBeNull();
    expect(presentFactMark(null, t, ctx)).toBeNull();
    expect(presentFactMark(proof({ conflict: [] }), t, ctx)).toBeNull();
  });

  it('a stale date in another year carries the year', () => {
    expect(presentFactMark(proof({ stale: true, asOf: '2025-12-30' }), t, ctx)).toEqual({
      kind: 'stale',
      text: 'Last confirmed Dec 30, 2025.',
    });
  });

  it('each derivation has its caption', () => {
    const markOf = (from: NonNullable<Proof['derivedFrom']>) =>
      presentFactMark(proof({ derivedFrom: from }), t, ctx)?.text;
    expect(markOf({ kind: 'term_count', rule: 'term_count', year: null, sourceUrl: null })).toBe(
      'From the terms served.',
    );
    expect(
      markOf({
        kind: 'candidate_list',
        rule: 'no_filing_after_close',
        year: 2026,
        sourceUrl: null,
      }),
    ).toBe('From the 2026 candidate list.');
    // A year nobody sent is not named.
    expect(markOf({ kind: 'result', rule: 'result_cycle', year: null, sourceUrl: null })).toBe(
      'From an election result.',
    );
    expect(
      markOf({
        kind: 'candidate_list',
        rule: 'no_filing_after_close',
        year: null,
        sourceUrl: null,
      }),
    ).toBe('From the candidate list.');
  });
});
