import type { FieldMeta, OfficeSummary, ResultView } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_CTX,
  FIXTURE_OFFICE,
  runAgainstPayAtLeast,
} from '../__fixtures__/office.fixtures.ts';
import { FIXTURE_AREA } from '../__fixtures__/poster.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import type { SleeperWinData } from './card-data.ts';
import { altText, altTextSentences, buildSleeperModel } from './sleeper-win.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

/** The 2023 election of the fixture office, which nobody contested. */
const RESULT: ResultView = {
  id: 'fixture-result-1',
  electionDate: '2023-11-07',
  kind: 'general',
  party: null,
  seat: null,
  noVote: null,
  turnoutClass: 'midterm_general',
  totalVotes: 3900,
  turnoutPct: null,
  winnerVotes: 3900,
  marginVotes: null,
  contested: false,
  candidates: null,
  certified: true,
  sourceUrl: 'https://www.sos.example/results-2023',
  checkedAt: '2026-11-09T15:00:00Z',
  retention: null,
};

const LOW_PAY_PROOF: FieldMeta = {
  sourceUrl: null,
  quote: null,
  confidence: 'low',
  checkedAt: '2026-11-09T15:00:00Z',
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

function data(
  overrides: {
    sleeper?: SleeperWinData['sleeper'];
    office?: Partial<OfficeSummary>;
    result?: Partial<ResultView>;
  } = {},
): SleeperWinData {
  return {
    office: { ...FIXTURE_OFFICE, ...overrides.office },
    sleeper: overrides.sleeper ?? 'uncontested',
    result: { ...RESULT, ...overrides.result },
  };
}

const UNPAID_UNKNOWN: Partial<OfficeSummary> = {
  payKind: null,
  payAnnualCents: null,
  payAmountCents: null,
  payPeriod: null,
};

function payFactOf(office: Partial<OfficeSummary>): unknown {
  return buildSleeperModel(data({ office }), t, FIXTURE_CTX).facts[0];
}

describe('buildSleeperModel', () => {
  it('tells the number of a body from the number of its district', () => {
    const district = { ...FIXTURE_OFFICE.district, name: 'Fire District 1 District 1' };
    expect(buildSleeperModel(data({ office: { district } }), t, FIXTURE_CTX).districtName).toBe(
      'Fire District 1, District 1',
    );
  });

  it('nobody else ran', () => {
    expect(buildSleeperModel(data(), t, FIXTURE_CTX)).toEqual({
      kicker: { issueId: 'property-taxes', label: 'Property taxes' },
      statement: 'Nobody else ran.',
      second: 'The 2023 winner had no opponent.',
      office: 'County Treasurer',
      placeLine: 'Election Apr 6, 2027',
      districtName: 'Fixture Wren County',
      place: null,
      illustrationId: 'county-treasurer',
      facts: [
        {
          kind: 'figure',
          value: '$52.9K',
          aboutWord: null,
          label: 'Pays a year',
          flag: false,
          dateLine: null,
        },
        {
          kind: 'figure',
          value: '12',
          aboutWord: null,
          label: 'Days to file',
          flag: false,
          dateLine: 'closes Fri, Nov 27',
        },
      ],
      sources: ['Last election: sos.example, 2023.', 'Pay: wrencounty.example, Nov 9.'],
    });
  });

  it('says no more than that no other candidate is listed where votes went to somebody else', () => {
    const more = data({ result: { totalVotes: 3950 } });
    expect(buildSleeperModel(more, t, FIXTURE_CTX)).toMatchObject({
      statement: 'No other candidate listed.',
      second: 'That was the 2023 race.',
    });
    expect(altText(more, t, FIXTURE_CTX)).not.toMatch(/nobody|no opponent|uncontested/iu);
    const office = { ...more.office, seatsKnown: false };
    expect(buildSleeperModel({ ...more, office }, t, FIXTURE_CTX)).toMatchObject({
      statement: 'No other candidate listed.',
      second: 'That was the 2023 race.',
    });
  });

  it('says nothing of who ran where the row names nobody who stood', () => {
    const unknown = data({ result: { totalVotes: null, winnerVotes: null } });
    const model = buildSleeperModel(unknown, t, FIXTURE_CTX);
    expect(model).toMatchObject({ second: 'That was the 2023 race.' });
    expect(model.statement).not.toMatch(/nobody|candidate|no opponent|uncontested/iu);
  });

  it('won by a close margin', () => {
    const close = data({
      sleeper: 'close',
      result: { contested: true, marginVotes: 61, electionDate: '2024-11-05' },
    });
    const model = buildSleeperModel(close, t, FIXTURE_CTX);
    expect(model.statement).toBe('Won by 61 votes.');
    expect(model.second).toBe('That was the margin in 2024.');
    const one = data({ sleeper: 'close', result: { contested: true, marginVotes: 1 } });
    expect(buildSleeperModel(one, t, FIXTURE_CTX).statement).toBe('Won by 1 vote.');
    expect(
      buildSleeperModel(data({ sleeper: 'close', result: { marginVotes: 1204 } }), t, FIXTURE_CTX)
        .statement,
    ).toBe('Won by 1,204 votes.');
  });

  it('a race whose number of seats is not known was decided, not won', () => {
    const close = data({ sleeper: 'close', result: { contested: true, marginVotes: 61 } });
    const office = { ...close.office, seatsKnown: false };
    expect(buildSleeperModel({ ...close, office }, t, FIXTURE_CTX).statement).toBe(
      'Decided by 61 votes.',
    );
    const alone = data({ sleeper: 'uncontested', result: { electionDate: '2023-11-07' } });
    expect(buildSleeperModel({ ...alone, office }, t, FIXTURE_CTX).second).toBe(
      'The 2023 race was uncontested.',
    );
  });

  it('a pay known only as its legal minimum stays not known on a poster', () => {
    const base = data({ sleeper: 'close', result: { contested: true, marginVotes: 61 } });
    const model = buildSleeperModel(
      { ...base, office: runAgainstPayAtLeast.office },
      t,
      FIXTURE_CTX,
    );
    expect(model.facts[0]).toMatchObject({ kind: 'phrase', phrase: 'not known yet', label: 'Pay' });
    expect(model.sources.join(' ')).not.toContain('Pay law');
  });

  it('a close item with no margin says only what is known', () => {
    const contested = data({ sleeper: 'close', result: { contested: true, marginVotes: null } });
    expect(buildSleeperModel(contested, t, FIXTURE_CTX).statement).toBe('The results are in.');
    const uncontested = data({ sleeper: 'close', result: { contested: false, marginVotes: null } });
    expect(buildSleeperModel(uncontested, t, FIXTURE_CTX).statement).toBe('Nobody else ran.');
  });

  it('the pay fact per pay kind', () => {
    expect(
      payFactOf({ payKind: 'none', payAnnualCents: null, payAmountCents: null, payPeriod: null }),
    ).toEqual({
      kind: 'figure',
      value: '$0',
      aboutWord: null,
      label: 'Pay',
      flag: false,
      dateLine: null,
    });
    expect(payFactOf({})).toMatchObject({ value: '$52.9K', label: 'Pays a year' });
    expect(
      payFactOf({ payAnnualCents: null, payAmountCents: 150_000, payPeriod: 'month' }),
    ).toMatchObject({ kind: 'figure', value: '$1,500', aboutWord: null, label: 'Pays a month' });
    expect(
      payFactOf({ payAnnualCents: null, payAmountCents: 7500, payPeriod: 'meeting' }),
    ).toMatchObject({ kind: 'figure', value: '$75', label: 'Pays per meeting' });
    expect(
      payFactOf({ payAnnualCents: null, payAmountCents: 900_000, payPeriod: 'year' }),
    ).toMatchObject({ kind: 'figure', value: '$9,000', label: 'Pays a year' });
    expect(payFactOf(UNPAID_UNKNOWN)).toEqual({
      kind: 'phrase',
      phrase: 'not known yet',
      label: 'Pay',
      dateLine: null,
    });
    expect(
      payFactOf({ fieldMeta: { ...FIXTURE_OFFICE.fieldMeta, payAnnualCents: LOW_PAY_PROOF } }),
    ).toMatchObject({ value: '$52.9K', aboutWord: 'about', label: 'Pays a year' });
    expect(payFactOf({ payAnnualCents: 125_000_000 })).toMatchObject({
      value: '$1.3M',
      label: 'Pays a year',
    });
  });

  it('days to file flags at seven days or fewer', () => {
    const soon = data({
      office: {
        filingDeadline: { date: '2026-11-20', time: null, timezone: 'America/Los_Angeles' },
      },
    });
    expect(buildSleeperModel(soon, t, FIXTURE_CTX).facts[1]).toEqual({
      kind: 'figure',
      value: '5',
      aboutWord: null,
      label: 'Days to file',
      flag: true,
      dateLine: 'closes Fri, Nov 20',
    });
  });

  it('the source lines', () => {
    expect(
      buildSleeperModel(data({ result: { sourceUrl: null } }), t, FIXTURE_CTX).sources,
    ).toEqual(['Last election: 2023.', 'Pay: wrencounty.example, Nov 9.']);
    // With pay unknown, line 2 is the filing line.
    expect(buildSleeperModel(data({ office: UNPAID_UNKNOWN }), t, FIXTURE_CTX).sources).toEqual([
      'Last election: sos.example, 2023.',
      'Filing: wrencounty.example, Nov 9.',
    ]);
    // With neither, there is no line 2.
    expect(
      buildSleeperModel(
        data({ office: { ...UNPAID_UNKNOWN, filingDeadline: null, fieldMeta: {} } }),
        t,
        FIXTURE_CTX,
      ).sources,
    ).toEqual(['Last election: sos.example, 2023.']);
  });

  it('the publisher is shortened so the year is never cut', () => {
    const long = data({
      result: { sourceUrl: 'https://elections.fixture-county-board-of-canvassers.test/x' },
    });
    const [line] = buildSleeperModel(long, t, FIXTURE_CTX).sources;
    expect(line).toBe('Last election: fixture-county-b…, 2023.');
    expect(Array.from(line ?? '')).toHaveLength(39);
  });

  it('a district is placed in its state, and an outline that fails the outline rule is not', () => {
    const seat = { officeTypeId: 'state-house', state: 'KS' };
    const placeOf = (outline: OfficeSummary['outline']) =>
      buildSleeperModel(data({ office: { ...seat, outline } }), t, FIXTURE_CTX).place;
    expect(placeOf({ ...FIXTURE_AREA, svg: 'M0 0C1 1 2 2 3 3Z' })).toBeNull();
    expect(placeOf(FIXTURE_AREA)).toMatchObject({ kind: 'area', state: 'KS' });
  });
});

describe('sleeper win alt text', () => {
  it('the five sentences', () => {
    expect(altTextSentences(data(), t, FIXTURE_CTX)).toEqual([
      'County Treasurer, Fixture Wren County, ZZ.',
      'Nobody else ran.',
      'The 2023 winner had no opponent.',
      'Pays $52,900 a year.',
      'Filing closes in 12 days, on Friday, November 27, 2026.',
    ]);
    const close = data({ sleeper: 'close', result: { contested: true, marginVotes: 61 } });
    expect(altText(close, t, FIXTURE_CTX)).toBe(
      'County Treasurer, Fixture Wren County, ZZ. Won by 61 votes. That was the margin in 2023. ' +
        'Pays $52,900 a year. Filing closes in 12 days, on Friday, November 27, 2026.',
    );
  });
});
