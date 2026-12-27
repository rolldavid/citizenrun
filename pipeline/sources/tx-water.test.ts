import { describe, expect, it } from 'vitest';
import {
  TX_WATER_ROWS,
  TexasWaterSchema,
  changedTxWaterDistricts,
  matchesTxWaterPresident,
  stripTxWaterContactFields,
  txWaterContactHash,
  txWaterPresidentKey,
} from './tx-water.ts';
import type { RawTexasWaterRow } from './tx-water.ts';

function row(overrides: Partial<RawTexasWaterRow> = {}): RawTexasWaterRow {
  return {
    district_number: '5432100',
    distict_name: 'FIXTURE CREEK MUD 1',
    district_type: 'Municipal Utility District',
    county: 'HARRIS',
    activity_status: 'Active',
    first_name: 'JORDAN',
    last_name: 'ALVAREZ',
    job_title: 'PRESIDENT',
    ...overrides,
  };
}

describe('Texas TCEQ water district register signal', () => {
  it('requests president signal columns in projection without any phone, email, or address fields', () => {
    const select = new URL(TX_WATER_ROWS).searchParams.get('$select') ?? '';
    expect(select).toContain('first_name');
    expect(select).toContain('last_name');
    expect(select).toContain('job_title');
    expect(select).not.toMatch(/phone|email|mail|address|addr|zip|street/iu);
  });

  it('detects president or status changes between snapshots to prioritize IWUD report reads', () => {
    const prev = [
      row({
        district_number: '10001',
        first_name: 'JORDAN',
        last_name: 'ALVAREZ',
        job_title: 'PRESIDENT',
      }),
      row({
        district_number: '10002',
        first_name: 'MORGAN',
        last_name: 'REID',
        job_title: 'PRESIDENT',
      }),
      row({ district_number: '10003', activity_status: 'Active' }),
      // Legacy 5-column snapshot row without president columns.
      {
        district_number: '10004',
        distict_name: 'LEGACY MUD 4',
        district_type: 'Municipal Utility District',
        county: 'HARRIS',
        activity_status: 'Active' as const,
      },
    ];
    const curr = [
      row({
        district_number: '10001',
        first_name: 'JORDAN',
        last_name: 'ALVAREZ',
        job_title: 'PRESIDENT',
      }),
      row({
        district_number: '10002',
        first_name: 'AVERY',
        last_name: 'BROOKS',
        job_title: 'PRESIDENT',
      }),
      row({ district_number: '10003', activity_status: 'Inactive' }),
      row({
        district_number: '10004',
        first_name: 'CASEY',
        last_name: 'LANE',
        job_title: 'PRESIDENT',
      }),
      row({
        district_number: '10005',
        first_name: 'DREW',
        last_name: 'KIM',
        job_title: 'PRESIDENT',
      }),
    ];

    const firstPrev = prev[0];
    if (firstPrev === undefined) throw new Error('expected first fixture row');
    expect(txWaterPresidentKey(firstPrev)).toBe('ALVAREZ|JORDAN|PRESIDENT');
    const hashedPrev = prev.map((entry) => stripTxWaterContactFields(entry));
    const hashedCurr = curr.map((entry) => stripTxWaterContactFields(entry));
    for (const stored of [...hashedPrev, ...hashedCurr]) {
      expect('first_name' in stored).toBe(false);
      expect('last_name' in stored).toBe(false);
      expect('job_title' in stored).toBe(false);
    }
    expect(hashedPrev[0]?.contact_signal_hash).toBe(txWaterContactHash(firstPrev));
    expect(hashedPrev[3]?.contact_signal_hash).toBeUndefined();
    const changed = changedTxWaterDistricts(hashedPrev, hashedCurr);
    expect([...changed].sort()).toEqual(['10002', '10003', '10005']);

    // Stored schema rejects any row carrying raw contact-person fields.
    const invalidSnapshot = [
      row({ district_number: '10001' }),
      ...Array.from({ length: 2200 }, (_, i) =>
        stripTxWaterContactFields(row({ district_number: String(20_000 + i) })),
      ),
      ...Array.from({ length: 700 }, (_, i) =>
        stripTxWaterContactFields(
          row({ district_number: String(90_000 + i), activity_status: 'Inactive' }),
        ),
      ),
    ];
    expect(TexasWaterSchema.safeParse(invalidSnapshot).success).toBe(false);
  });

  it('uses the register president surname only as a secondary namesake check, rejecting managers and mismatches', () => {
    const president = row({ last_name: 'Alvarez', job_title: 'PRESIDENT' });
    expect(
      matchesTxWaterPresident(president, 'Board of Directors: Jordan Alvarez, President'),
    ).toBe(true);
    expect(matchesTxWaterPresident(president, 'Board of Directors: Morgan Reid, President')).toBe(
      false,
    );

    const manager = row({ last_name: 'Alvarez', job_title: 'GENERAL MANAGER' });
    expect(matchesTxWaterPresident(manager, 'Jordan Alvarez, General Manager')).toBe(false);
  });
});
