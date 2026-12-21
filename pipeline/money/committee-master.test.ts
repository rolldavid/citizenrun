import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { passRows } from './bundle-testing.ts';
import { committeeMaster, selectGivingRows } from './committee-master.ts';
import { gate04 } from './gates.ts';
import { CmRowSchema } from './types.ts';
import type { CmRow } from './types.ts';
import { receipt } from './windows.fixtures.ts';

const giver = 'C99999101';
const spec = { committeeId: giver, recipient: 'C99999201', cycle: 2024, cents: 100_000 };
const direct = receipt({ ...spec, channel: 'direct' });
const raw = BMoneyReceiptSchema.parse({
  ...direct,
  built_from: 'raw_filing',
  filer_status: 'reconciled',
});
const earmark = receipt({ ...spec, channel: 'earmarked_through' });

function masters(...periods: [number, string][]): Map<string, CmRow> {
  return new Map(
    periods.map(([cycle, designation]) => [
      `${String(cycle)}|${giver}`,
      CmRowSchema.parse({
        cycle,
        committeeId: giver,
        name: 'FIXTURE COMMITTEE',
        designation,
        type: 'N',
        filingFrequency: 'Q',
        orgType: null,
        connectedOrgName: null,
        candidateId: null,
      }),
    ]),
  );
}

describe('joint fundraisers across reporting periods', () => {
  it('screens reconciled raw direct rows across all loaded periods without relabelling or changing other filers', () => {
    const cm = masters([2026, 'J'], [2024, 'J'], [2020, 'J']);
    const claims = [2020, 2024, 2026].flatMap((cycle) =>
      ['C99999201', 'C99999202'].map((recipient) =>
        BMoneyReceiptSchema.parse({
          ...receipt({ ...spec, cycle, recipient, channel: 'direct' }),
          built_from: 'raw_filing',
          filer_status: 'reconciled',
        }),
      ),
    );
    const ordinary = BMoneyReceiptSchema.parse({
      ...receipt({ ...spec, committeeId: 'C99999102', channel: 'direct' }),
      built_from: 'raw_filing',
      filer_status: 'reconciled',
    });
    cm.set(
      '2026|C99999102',
      CmRowSchema.parse({
        ...cm.get('2026|' + giver),
        committeeId: 'C99999102',
        designation: 'U',
      }),
    );
    const giving = selectGivingRows(
      [...claims, ordinary, earmark],
      [],
      cm,
      committeeMaster(cm, 2026),
    );
    expect(giving.rows).toEqual([ordinary, earmark]);
    expect(giving.dropped).toEqual({ direct_jfc_raw: 6, direct_jfc_bulk: 0 });
  });

  it('withholds an older direct claim when the entity is now J, retaining the actual transfer and earmark', () => {
    const cm = masters([2024, 'U'], [2026, 'J']);
    const masterOf = committeeMaster(cm, 2026);
    const transfer = BMoneyReceiptSchema.parse({
      ...direct,
      channel: 'jfc_transfer',
      built_from: 'bulk_oth',
      source_key: 'zz|transfer',
    });
    const fixture = passRows();
    const published = {
      ...fixture,
      donor_entities: fixture.donor_entities.map((entity) =>
        entity.source_key === direct.entity_key
          ? { ...entity, fec_designation: masterOf(giver)?.designation ?? null }
          : entity,
      ),
    };
    expect(gate04({ ...published, money_receipts: [direct] }).passed).toBe(false);
    const giving = selectGivingRows([earmark], [direct, transfer], cm, masterOf);
    expect(giving.rows).toEqual([earmark, transfer]);
    expect(giving.dropped).toEqual({ direct_jfc_raw: 0, direct_jfc_bulk: 1 });
    expect(gate04({ ...published, money_receipts: giving.rows }).passed).toBe(true);
  });

  it('also excludes a raw direct row from a J period after a switch away from J', () => {
    const cm = masters([2026, 'U'], [2024, 'J']);
    const giving = selectGivingRows([raw, earmark], [], cm, committeeMaster(cm, 2026));
    expect(giving.rows).toEqual([earmark]);
    expect(giving.dropped).toEqual({ direct_jfc_raw: 1, direct_jfc_bulk: 0 });
  });

  it('uses the newest master only in the absence of the current one, without excluding every historical J', () => {
    const cm = masters([2028, 'J'], [2026, 'U'], [2024, 'U'], [2022, 'J']);
    const masterOf = committeeMaster(cm, 2026);
    expect(masterOf(giver)?.cycle).toBe(2026);
    expect(masterOf('C99999999')).toBeNull();
    expect(selectGivingRows([raw], [], cm, masterOf).rows).toEqual([raw]);
    expect(selectGivingRows([raw], [], cm, committeeMaster(cm, 2030)).rows).toEqual([]);
  });

  it('keeps independently proven via_jfc rows and leaves unsupported provenance visible to gate 04', () => {
    const cm = masters([2024, 'U'], [2026, 'J']);
    const via = BMoneyReceiptSchema.parse({
      ...direct,
      channel: 'via_jfc',
      built_from: 'bulk_oth',
      source_key: 'zz|via',
      via_committee_id: 'C99999102',
      via_committee_name: 'FIXTURE FUND',
      jfc_own_cents: 50_000,
    });
    const giving = selectGivingRows([], [via], cm, committeeMaster(cm, 2026));
    expect(giving.rows).toEqual([via]);
    const bad = selectGivingRows(
      [{ ...earmark, earmark_text: false }],
      [{ ...via, jfc_own_cents: null }],
      cm,
      committeeMaster(cm, 2026),
    );
    expect(bad.rows).toHaveLength(2);
    for (const row of bad.rows)
      expect(gate04({ ...passRows(), money_receipts: [row] }).passed).toBe(false);
  });
});
