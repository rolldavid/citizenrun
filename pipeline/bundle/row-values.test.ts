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
    expect(repaired('filing_tracks', { petition_opens: NO_DAY }).row).toEqual({
      petition_opens: null,
    });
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
      // Without its day a holder who left would be shown in office, and a dissolved unit as live.
      ['officeholders', { until: NO_DAY }],
      ['officeholders', { term_ended_on: NO_DAY }],
      ['jurisdictions', { ended_on: NO_DAY }],
      // Without its first day a window is shown open, without its last a later one stands for it.
      ['filing_tracks', { opens_on: NO_DAY }],
      ['filing_tracks', { closes_on: NO_DAY }],
      ['filing_tracks', { petition_due: NO_DAY }],
    ] as const) {
      expect(repaired(file, row), `${file} ${JSON.stringify(row)}`).toEqual({
        row: null,
        cuts: {},
      });
    }
  });

  it('says of a presidential contest whose tracks have a wrong day that they are not known', () => {
    for (const day of ['opens_on', 'closes_on', 'petition_due']) {
      const contest = { ballot_tracks: [{ track: 'a' }, { track: 'b', [day]: NO_DAY }] };
      expect(repaired('elector_contests', contest).row, day).toEqual({ ballot_tracks: null });
    }
    const contest = { ballot_tracks: [{ track: 'a', petition_opens: NO_DAY }] };
    expect(repaired('elector_contests', contest).row).toEqual({
      ballot_tracks: [{ track: 'a', petition_opens: null }],
    });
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

  it('never shows a former holder or a dissolved unit again by its row from before the merge', () => {
    const seat = holder('zz-board', 'fixture:one');
    const unit = jurisdiction('census:1');
    const before = rowsWith({
      jurisdictions: [unit],
      offices: [office('zz-board')],
      people: [person('fixture:one')],
      officeholders: [seat],
    });
    const ended = proof({ source_url: 'https://example.test/order' });
    for (const wrong of [
      { until: NO_DAY },
      { term_ended_on: NO_DAY, field_meta: { term_ended_on: ended } },
    ]) {
      const { rows } = holdInvalidStateRows(
        'ZZ',
        { ...before, officeholders: [{ ...seat, ...wrong }] },
        before,
      );
      expect(rows.officeholders, JSON.stringify(wrong)).toEqual([]);
    }
    const gone = { ...unit, ended_on: NO_DAY, field_meta: { ended_on: ended } };
    const { rows } = holdInvalidStateRows('ZZ', { ...before, jurisdictions: [gone] }, before);
    expect(rows.jurisdictions).toEqual([]);
    // A row from before the merge that says the holder left is as good as any.
    const left = { ...seat, until: '2025-01-31' };
    const restored = holdInvalidStateRows(
      'ZZ',
      { ...before, officeholders: [{ ...seat, until: NO_DAY }] },
      { ...before, officeholders: [left] },
    );
    expect(restored.rows.officeholders).toEqual([left]);
  });

  it('leaves no later deadline standing for one whose day does not exist', () => {
    const [first, other] = [election('zz-board', '2027-11-02'), election('zz-board', '2028-11-07')];
    const wrong = track(first.source_key, {
      source_key: `${first.source_key}|a`,
      closes_on: NO_DAY,
    });
    const later = track(first.source_key, { source_key: `${first.source_key}|b` });
    const apart = track(other.source_key);
    const input = rowsWith({
      offices: [office('zz-board')],
      elections: [first, other],
      filing_tracks: [wrong, later, apart],
    });
    const { rows } = holdInvalidStateRows('ZZ', input, input);
    expect(rows.elections).toHaveLength(2);
    expect(rows.filing_tracks).toEqual([apart]);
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
