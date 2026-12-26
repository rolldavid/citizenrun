import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { HISTORY_FROM, certifiedElectionKeys, historyElections } from './elections.ts';

const OFFICE = 'zz-fixture-us-representative-district-1';
const URL_A = 'https://example.test/fixture-results-a';
const URL_B = 'https://example.test/fixture-results-b';
const CHECKED = '2026-12-01T00:00:00.000Z';

function result(date: string, extra: Partial<BResult> = {}): BResult {
  const kind = extra.kind ?? 'general';
  const party = extra.party ?? null;
  return {
    source_key: `${extra.office_key ?? OFFICE}|${date}|${kind}|${party ?? ''}`,
    office_key: OFFICE,
    election_key: null,
    election_date: date,
    kind,
    party,
    turnout_class: 'midterm_general',
    total_votes: 10,
    winner_votes: 6,
    margin_votes: 2,
    contested: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    takes_office_on: null,
    takes_office_basis: null,
    candidates: null,
    certified: true,
    source_url: URL_A,
    checked_at: CHECKED,
    ...extra,
  };
}

const OFFICES = new Set([OFFICE]);

describe('historyElections', () => {
  it('gives one election per certified result from 2018, keyed as the result', () => {
    const primary = result('2018-05-08', {
      kind: 'primary',
      party: 'republican',
      turnout_class: 'primary',
    });
    const rows = historyElections({
      results: [result('2018-11-06'), primary],
      elections: [],
      officeKeys: OFFICES,
    });
    expect(rows).toEqual([
      {
        source_key: `${OFFICE}|2018-05-08|primary|republican`,
        office_key: OFFICE,
        election_date: '2018-05-08',
        kind: 'primary',
        party: 'republican',
        turnout_class: 'primary',
        deadline_conflict: null,
        elects_outright: null,
        field_meta: {
          election_date: { source_url: URL_A, quote: null, confidence: 'low', checked_at: CHECKED },
        },
      },
      expect.objectContaining({ source_key: `${OFFICE}|2018-11-06|general|`, kind: 'general' }),
    ]);
  });

  it('leaves out an uncertified result, one before 2018 and one whose office is not kept', () => {
    expect(HISTORY_FROM).toBe('2018-01-01');
    const rows = historyElections({
      results: [
        result('2018-11-06', { certified: false }),
        result('2017-11-07'),
        result('2020-11-03', { office_key: 'zz-gone', source_key: 'zz-gone|2020-11-03|general|' }),
      ],
      elections: [],
      officeKeys: OFFICES,
    });
    expect(rows).toEqual([]);
  });

  it('never replaces an election the rows hold', () => {
    const rows = historyElections({
      results: [result('2018-11-06')],
      elections: [{ source_key: `${OFFICE}|2018-11-06|general|` }],
      officeKeys: OFFICES,
    });
    expect(rows).toEqual([]);
  });

  it('a result without a source gives a row without proof; two of one key give one row', () => {
    const rows = historyElections({
      results: [
        result('2020-11-03', { source_url: URL_B }),
        result('2020-11-03', { source_url: URL_A }),
        result('2022-11-08', { source_url: null, checked_at: null }),
      ],
      elections: [],
      officeKeys: OFFICES,
    });
    expect(rows.map((row) => row.field_meta['election_date']?.source_url ?? null)).toEqual([
      URL_A,
      null,
    ]);
  });
});

describe('certifiedElectionKeys', () => {
  it('holds the keys of certified results only', () => {
    expect(
      certifiedElectionKeys([
        { source_key: 'a', certified: true },
        { source_key: 'b', certified: false },
      ]),
    ).toEqual(new Set(['a']));
  });
});
