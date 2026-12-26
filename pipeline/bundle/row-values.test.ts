import { campaignLinkSourceKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import { holdInvalidStateRows } from './row-hold.ts';
import type { RowCuts } from './row-repair.ts';
import { withRealValues } from './row-values.ts';
import {
  FIXTURE_CHECKED,
  election,
  holder,
  jurisdiction,
  office,
  person,
  proof,
  track,
} from './testing/rows.ts';

const NO_DAY = '2027-02-31';

function repaired(file: string, row: object): { row: unknown; cuts: Record<string, number> } {
  const cuts: RowCuts = new Map();
  return { row: withRealValues(file, row, cuts), cuts: Object.fromEntries(cuts) };
}

describe('withRealValues', () => {
  it('returns the same row when nothing is wrong', () => {
    const row = holder('zz-board', 'fixture:one', { since: '2024-02-29' });
    expect(withRealValues('officeholders', row, new Map())).toBe(row);
  });

  it('clears an optional day that does not exist, its proof and what it dates', () => {
    const row = holder('zz-board', 'fixture:one', {
      since: NO_DAY,
      term_end: '2028-12-31',
      cash_on_hand_cents: 100,
      cash_as_of: '2027-06-31',
      cash_source_url: 'https://example.test/cash',
      field_meta: { since: proof(), term_end: proof() },
    });
    expect(repaired('officeholders', row)).toEqual({
      row: {
        ...row,
        since: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: { term_end: proof() },
      },
      cuts: { 'officeholders day that does not exist': 2 },
    });
    expect(
      repaired('results', { takes_office_on: NO_DAY, takes_office_basis: 'cited_term_start' }).row,
    ).toEqual({ takes_office_on: null, takes_office_basis: null });
    expect(repaired('filing_tracks', { closes_on: NO_DAY, closes_time: '17:00' }).row).toEqual({
      closes_on: null,
      closes_time: null,
    });
    expect(repaired('elector_contests', { ballot_tracks: [{ petition_due: NO_DAY }] }).row).toEqual(
      { ballot_tracks: [{ petition_due: null }] },
    );
    expect(repaired('filings', { raw: { filed_on: NO_DAY } }).row).toEqual({
      raw: { filed_on: null },
    });
  });

  it('leaves out a row that needs the day', () => {
    for (const [file, row] of [
      ['elections', { election_date: NO_DAY }],
      ['results', { election_date: '2027-13-01' }],
      ['elector_contests', { election_date: '0000-01-01' }],
      ['district_registrations', { as_of: NO_DAY }],
      ['finance_report_deadlines', { due_on: NO_DAY }],
      ['filings', { raw: { election_date: NO_DAY } }],
      ['office_pay_years', { checked_at: '2027-02-31T00:00:00.000Z' }],
      ['office_pay_years', { checked_at: '2027-02-01T25:00:00.000Z' }],
      // Without its day a holder who left would be shown in office.
      ['officeholders', { until: NO_DAY }],
    ] as const) {
      expect(repaired(file, row), `${file} ${JSON.stringify(row)}`).toEqual({
        row: null,
        cuts: {},
      });
    }
  });

  it('writes the scheme of every address in lower case, and leaves other text alone', () => {
    const row = jurisdiction('census:1', {
      name: 'HTTPS://Fixture',
      website: 'HTTPS://Example.test/Path',
      field_meta: { website: proof({ source_url: 'Https://example.test/A', quote: 'HTTPS://Q' }) },
    });
    expect(repaired('jurisdictions', row)).toEqual({
      row: {
        ...row,
        website: 'https://Example.test/Path',
        field_meta: {
          website: proof({ source_url: 'https://example.test/A', quote: 'HTTPS://Q' }),
        },
      },
      cuts: {},
    });
  });

  it("makes a campaign link's key from its address again", () => {
    const url = 'https://example.test/give';
    const link = {
      source_key: campaignLinkSourceKey('fixture:one', 'donate', 'HTTPS://example.test/give'),
      subject_key: 'fixture:one',
      kind: 'donate',
      url: 'HTTPS://example.test/give',
      checked_at: FIXTURE_CHECKED,
    };
    expect(repaired('campaign_links', link).row).toMatchObject({
      url,
      source_key: campaignLinkSourceKey('fixture:one', 'donate', url),
    });
  });
});

describe('the days of a state in the writer', () => {
  function rowsWith(extra: Partial<AssembledRows>): AssembledRows {
    return { ...emptyRows(), ...extra };
  }

  it('leaves out an election whose day does not exist, with its tracks, and counts it', () => {
    const [bad, good] = [election('zz-board', NO_DAY), election('zz-board', '2027-11-02')];
    const input = rowsWith({
      offices: [office('zz-board')],
      elections: [bad, good],
      filing_tracks: [track(bad.source_key), track(good.source_key)],
    });
    const { rows, heldRows, cuts } = holdInvalidStateRows('ZZ', input, input);
    expect(rows.elections.map((row) => row.source_key)).toEqual([good.source_key]);
    expect(rows.filing_tracks.map((row) => row.election_key)).toEqual([good.source_key]);
    expect(heldRows.map((row) => [row.file, row.rule])).toEqual([['elections', 'no_such_day']]);
    expect(Object.fromEntries(cuts)).toEqual({ 'elections row whose day does not exist': 1 });
  });

  it('keeps a holder whose first day does not exist, without the day', () => {
    const input = rowsWith({
      offices: [office('zz-board')],
      people: [person('fixture:one')],
      officeholders: [holder('zz-board', 'fixture:one', { since: NO_DAY })],
    });
    const { rows, heldRows } = holdInvalidStateRows('ZZ', input, input);
    expect(rows.officeholders).toMatchObject([{ person_key: 'fixture:one', since: null }]);
    expect(heldRows).toEqual([]);
  });
});
