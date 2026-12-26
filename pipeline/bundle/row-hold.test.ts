import { BOfficeSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import {
  ROW_HOLD_MAX_COUNT,
  ROW_HOLD_MAX_RATIO,
  exceedsRowHoldThreshold,
  filterValidBundleRows,
  holdInvalidStateRows,
  withoutOffices,
} from './row-hold.ts';
import {
  election,
  holder,
  jurisdiction,
  office,
  payYear,
  person,
  power,
  track,
} from './testing/rows.ts';

function rowsWith(extra: Partial<AssembledRows>): AssembledRows {
  return { ...emptyRows(), ...extra };
}

describe('row-level holdback', () => {
  it('restores the valid pre-merge row when a merged office violates its schema', () => {
    const pre = office('zz-board', {
      placeholder: false,
      seats: 1,
      seats_known: false,
    });
    const broken = { ...pre, seats: 3 };
    const result = holdInvalidStateRows(
      'ZZ',
      rowsWith({ offices: [broken, office('zz-other')] }),
      rowsWith({ offices: [pre, office('zz-other')] }),
    );
    expect(result.exceededFiles).toEqual([]);
    expect(result.heldRows).toHaveLength(1);
    expect(result.heldRows[0]).toMatchObject({
      file: 'offices',
      state: 'ZZ',
      source_key: 'zz-board',
    });
    expect(result.rows.offices).toHaveLength(2);
    expect(result.rows.offices.find((o) => o.source_key === 'zz-board')?.seats).toBe(1);
    expect(BOfficeSchema.safeParse(result.rows.offices[0]).success).toBe(true);
  });

  it('omits an unrecoverable invalid office and cascades its dependent elections and tracks', () => {
    const broken = { ...office('zz-broken'), seats: 0 };
    const good = office('zz-good');
    const badElection = election('zz-broken', '2026-11-03');
    const goodElection = election('zz-good', '2026-11-03');
    const badTrack = track(badElection.source_key);
    const goodTrack = track(goodElection.source_key);
    const input = rowsWith({
      jurisdictions: [jurisdiction('census:990001')],
      offices: [broken, good],
      elections: [badElection, goodElection],
      filing_tracks: [badTrack, goodTrack],
    });
    const result = holdInvalidStateRows('ZZ', input, input);
    expect(result.exceededFiles).toEqual([]);
    expect(result.heldRows).toHaveLength(1);
    expect(result.rows.offices.map((o) => o.source_key)).toEqual(['zz-good']);
    expect(result.rows.elections.map((e) => e.source_key)).toEqual([goodElection.source_key]);
    expect(result.rows.filing_tracks.map((t) => t.source_key)).toEqual([goodTrack.source_key]);
  });

  it('flags exceededFiles only when held rows exceed both 20 rows and 0.5%', () => {
    expect(ROW_HOLD_MAX_COUNT).toBe(20);
    expect(ROW_HOLD_MAX_RATIO).toBe(0.005);
    expect(exceedsRowHoldThreshold(20, 100)).toBe(false);
    expect(exceedsRowHoldThreshold(21, 5000)).toBe(false);
    expect(exceedsRowHoldThreshold(21, 4000)).toBe(true);

    const badOffices = Array.from({ length: 21 }, (_, i) => ({
      ...office(`zz-bad-${String(i)}`),
      seats: 0,
    }));
    const goodOffices = Array.from({ length: 100 }, (_, i) => office(`zz-good-${String(i)}`));
    const input = rowsWith({ offices: [...badOffices, ...goodOffices] });
    const result = holdInvalidStateRows('ZZ', input, input);
    expect(result.heldRows).toHaveLength(21);
    expect(result.exceededFiles).toEqual(['offices']);
  });

  it('restores a valid row from the last accepted edition when pre-merge is also invalid, while refusing expired holders', () => {
    const broken = { ...office('zz-city-council'), seats: 0 };
    const acceptedOffice = office('zz-city-council', { seats: 5 });
    const expiredHolder = holder('zz-city-council', 'person:old', {
      term_end: '2026-11-30',
    });
    const brokenHolder = { ...expiredHolder, person_key: '' };

    const result = holdInvalidStateRows(
      'ZZ',
      rowsWith({ offices: [broken], officeholders: [brokenHolder] }),
      rowsWith({ offices: [broken], officeholders: [brokenHolder] }),
      [],
      {
        acceptedRows: rowsWith({ offices: [acceptedOffice], officeholders: [expiredHolder] }),
        today: '2026-12-26',
      },
    );
    // Accepted office is restored so the loader never retires an existing office.
    expect(result.rows.offices).toHaveLength(1);
    expect(result.rows.offices[0]?.seats).toBe(5);
    // Expired accepted holder is NOT brought back.
    expect(result.rows.officeholders).toEqual([]);
    expect(result.heldRows.map((h) => h.file)).toEqual(['offices', 'officeholders']);
  });

  it('holds back a single invalid row in filterValidBundleRows and keeps accepted fallback when clean', () => {
    const bad = { ...office('zz-bad'), seats: 0 };
    const good = office('zz-good');
    const acceptedBad = office('zz-bad', { seats: 3 });

    const withAccepted = filterValidBundleRows('offices', [bad, good], BOfficeSchema, {
      state: 'ZZ',
      accepted: [acceptedBad],
    });
    expect(withAccepted.heldRows).toHaveLength(1);
    expect(withAccepted.heldRows[0]?.source_key).toBe('zz-bad');
    expect(withAccepted.rows.map((o) => [o.source_key, o.seats])).toEqual([
      ['zz-bad', 3],
      ['zz-good', 1],
    ]);

    const withoutAccepted = filterValidBundleRows('offices', [bad, good], BOfficeSchema, {
      state: 'ZZ',
    });
    expect(withoutAccepted.heldRows).toHaveLength(1);
    expect(withoutAccepted.rows.map((o) => o.source_key)).toEqual(['zz-good']);
  });

  it('leaves an office out with every row that depends on it and keeps its people', () => {
    const rowsOf = (slug: string) => {
      const vote = election(slug, '2026-11-03');
      return {
        offices: [office(slug)],
        office_powers: [power(slug, 'budget')],
        office_pay_years: [payYear(slug)],
        elections: [vote],
        filing_tracks: [track(vote.source_key)],
        officeholders: [holder(slug, 'bioguide:Z000001')],
      };
    };
    const [out, kept] = [rowsOf('zz-out'), rowsOf('zz-kept')];
    const people = [person('bioguide:Z000001')];
    const all = rowsWith({
      people,
      offices: [...out.offices, ...kept.offices],
      office_powers: [...out.office_powers, ...kept.office_powers],
      office_pay_years: [...out.office_pay_years, ...kept.office_pay_years],
      elections: [...out.elections, ...kept.elections],
      filing_tracks: [...out.filing_tracks, ...kept.filing_tracks],
      officeholders: [...out.officeholders, ...kept.officeholders],
    });
    expect(withoutOffices(all, new Set(['zz-out']))).toEqual(rowsWith({ people, ...kept }));
    expect(all.offices).toHaveLength(2);
  });
});
