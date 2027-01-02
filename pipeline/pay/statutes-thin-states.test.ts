// Tests for expanded statutory pay schedules across TN, LA, IN, AK, AL, NY, and UT.
import { describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { loadStatutePayFile } from './data-files.ts';
import { citedParts } from './schema.ts';
import type { StatuteMark, StatutePart, StatutePayRow } from './schema.ts';

const CHECKED = '2027-01-02T00:00:00.000Z';
const NOW = new Date(CHECKED);

async function loadGrounded(state: string): Promise<StatutePayRow[]> {
  const file = await loadStatutePayFile(state);
  if (!file) throw new Error(`Missing statute pay file for ${state}`);
  return file.entries.map((entry) => {
    const grounded: Partial<Record<StatutePart, StatuteMark>> = {};
    for (const [part] of citedParts(entry)) {
      grounded[part] = { grounded: true, reason: 'grounded', checked_at: CHECKED };
    }
    return { ...entry, state: file.state, grounded };
  });
}

function resolveOffice(
  state: string,
  statute: readonly StatutePayRow[],
  officeTypeId: string,
  templateKey: string,
  overrides: Partial<DraftOfficeForPay> = {},
) {
  const office: DraftOfficeForPay = {
    state,
    source_key: `${state.toLowerCase()}-fixture`,
    jurisdiction_key: `state:${state}`,
    jurisdiction_kind: 'state',
    special_district_function: null,
    unit_name: state,
    population: null,
    office_type_id: officeTypeId,
    template_key: templateKey,
    title: 'Fixture Office',
    placeholder: false,
    ...overrides,
  };
  return officePay({
    office,
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: NOW,
  });
}

describe('expanded thin-state statutory pay schedules', () => {
  it('resolves TN T.C.A. § 8-24-102 county officer schedules across all 17 classes and DA/PD floors', async () => {
    const rows = await loadGrounded('TN');
    expect(rows).toHaveLength(57);

    // Class 1 (920,000+ e.g. Shelby County)
    const shelbyMayor = resolveOffice('TN', rows, 'county-executive', 'county-mayor', {
      jurisdiction_key: 'census:431079',
      jurisdiction_kind: 'county',
      population: 929_744,
    });
    expect(shelbyMayor.columns.pay_min_cents).toBe(21_170_600);
    expect(shelbyMayor.columns.pay_kind).toBeNull();

    const shelbySheriff = resolveOffice('TN', rows, 'sheriff', 'sheriff', {
      jurisdiction_key: 'census:431079',
      jurisdiction_kind: 'county',
      population: 929_744,
    });
    expect(shelbySheriff.columns.pay_min_cents).toBe(20_162_500);

    // Class 17 (0-11,999 e.g. Pickett County)
    const smallTrustee = resolveOffice('TN', rows, 'county-treasurer', 'trustee', {
      jurisdiction_key: 'census:431069',
      jurisdiction_kind: 'county',
      population: 5_001,
    });
    expect(smallTrustee.columns.pay_min_cents).toBe(9_119_000);

    // District Attorney General & Public Defender floors (2024 Pub. Ch. 974)
    const da = resolveOffice('TN', rows, 'district-attorney', 'district-attorney-general-20');
    expect(da.columns.pay_min_cents).toBe(20_532_800);

    const pd = resolveOffice('TN', rows, 'county-row-other', 'district-public-defender-4');
    expect(pd.columns.pay_min_cents).toBe(20_532_800);
  });

  it('resolves LA statewide executives, Legislature, judges, DA base, and clerk floor', async () => {
    const rows = await loadGrounded('LA');
    expect(rows).toHaveLength(15);

    expect(resolveOffice('LA', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      13_000_000,
    );
    expect(resolveOffice('LA', rows, 'state-senate', 'state-senate').columns.pay_annual_cents).toBe(
      1_680_000,
    );
    expect(resolveOffice('LA', rows, 'state-house', 'state-house').columns.pay_annual_cents).toBe(
      1_680_000,
    );
    expect(
      resolveOffice('LA', rows, 'trial-judge', 'district-court-19-division-b').columns
        .pay_annual_cents,
    ).toBe(17_706_400);
    expect(
      resolveOffice('LA', rows, 'trial-judge', 'district-court-14-magistrate').columns
        .pay_annual_cents,
    ).toBeNull();
    expect(
      resolveOffice('LA', rows, 'district-attorney', 'orleans-parish-district-attorney').columns
        .pay_min_cents,
    ).toBe(5_500_000);
    expect(
      resolveOffice('LA', rows, 'county-clerk', 'clerk-of-court', {
        jurisdiction_key: 'census:191001',
        jurisdiction_kind: 'county',
      }).columns.pay_min_annual_cents,
    ).toBe(1_080_000);
  });

  it('resolves IN constitutional executives, General Assembly, and appellate judges', async () => {
    const rows = await loadGrounded('IN');
    expect(rows).toHaveLength(13);

    expect(resolveOffice('IN', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      22_102_400,
    );
    expect(
      resolveOffice('IN', rows, 'statewide-executive-other', 'lieutenant-governor').columns
        .pay_annual_cents,
    ).toBe(19_450_112);
    expect(resolveOffice('IN', rows, 'state-senate', 'state-senate').columns.pay_annual_cents).toBe(
      3_303_234,
    );
    expect(
      resolveOffice('IN', rows, 'state-appellate-judge', 'court-of-appeals-judge-district-4')
        .columns,
    ).toMatchObject({
      pay_annual_cents: 21_485_200,
      pay_min_cents: 12_980_000,
    });
  });

  it('resolves AK Governor, Lt. Governor, Legislature, and Superior/District Court floors', async () => {
    const rows = await loadGrounded('AK');
    expect(rows).toHaveLength(8);

    expect(resolveOffice('AK', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      17_600_000,
    );
    expect(
      resolveOffice('AK', rows, 'statewide-executive-other', 'lieutenant-governor').columns
        .pay_annual_cents,
    ).toBe(14_000_000);
    expect(resolveOffice('AK', rows, 'state-senate', 'state-senate').columns.pay_annual_cents).toBe(
      8_400_000,
    );
    expect(
      resolveOffice('AK', rows, 'trial-judge', 'superior-court-judge-3rd').columns,
    ).toMatchObject({
      pay_min_cents: 1_273_000,
      pay_min_period: 'month',
      pay_min_annual_cents: 15_276_000,
      full_time: true,
    });
    expect(
      resolveOffice('AK', rows, 'trial-judge', 'district-court-judge-3rd').columns,
    ).toMatchObject({
      pay_min_cents: 1_079_300,
      pay_min_period: 'month',
      pay_min_annual_cents: 12_951_600,
      full_time: true,
    });
  });

  it('resolves AL judicial, AG, DA, PSC, and county sheriff statutory floors', async () => {
    const rows = await loadGrounded('AL');
    expect(rows).toHaveLength(13);

    expect(
      resolveOffice('AL', rows, 'state-appellate-judge', 'supreme-court-chief-justice').columns,
    ).toMatchObject({ pay_min_cents: 17_600_000, full_time: true });
    expect(
      resolveOffice('AL', rows, 'trial-judge', 'circuit-judge-circuit-10').columns,
    ).toMatchObject({ pay_min_cents: 14_000_000, full_time: true });
    expect(
      resolveOffice('AL', rows, 'trial-judge', 'district-judge-jefferson-birmingham', {
        jurisdiction_key: 'census:011037',
        jurisdiction_kind: 'county',
      }).columns,
    ).toMatchObject({ pay_min_cents: 13_900_000, full_time: true });
    expect(
      resolveOffice('AL', rows, 'attorney-general', 'attorney-general').columns.pay_min_cents,
    ).toBe(17_600_000);
    expect(
      resolveOffice('AL', rows, 'district-attorney', 'district-attorney-circuit-10').columns
        .pay_min_cents,
    ).toBe(14_000_000);
    expect(
      resolveOffice('AL', rows, 'sheriff', 'sheriff', {
        jurisdiction_key: 'census:011037',
        jurisdiction_kind: 'county',
      }).columns.pay_min_cents,
    ).toBe(3_500_000);
  });

  it('resolves NY executives, Legislature, judicial floors, and DA population floors', async () => {
    const rows = await loadGrounded('NY');
    expect(rows).toHaveLength(15);

    expect(resolveOffice('NY', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      25_000_000,
    );
    expect(resolveOffice('NY', rows, 'state-senate', 'state-senate').columns.pay_annual_cents).toBe(
      14_200_000,
    );
    expect(resolveOffice('NY', rows, 'state-house', 'state-house').columns.pay_annual_cents).toBe(
      14_200_000,
    );
    expect(
      resolveOffice('NY', rows, 'trial-judge', 'family-court-orange', {
        jurisdiction_key: 'census:331036',
        jurisdiction_kind: 'county',
      }).columns,
    ).toMatchObject({ pay_kind: null, pay_min_cents: 11_980_000 });
    expect(
      resolveOffice('NY', rows, 'district-attorney', 'district-attorney', {
        jurisdiction_key: 'census:331015',
        jurisdiction_kind: 'county',
        population: 954_236,
      }).columns.pay_min_cents,
    ).toBe(23_730_000);
    expect(
      resolveOffice('NY', rows, 'district-attorney', 'district-attorney', {
        jurisdiction_key: 'census:331001',
        jurisdiction_kind: 'county',
        population: 314_848,
      }).columns.pay_min_cents,
    ).toBe(11_980_000);
  });

  it('resolves UT constitutional executives and Legislature general-session floor', async () => {
    const rows = await loadGrounded('UT');
    expect(rows).toHaveLength(11);

    expect(resolveOffice('UT', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      19_795_000,
    );
    expect(
      resolveOffice('UT', rows, 'attorney-general', 'attorney-general').columns.pay_annual_cents,
    ).toBe(18_805_000);
    expect(resolveOffice('UT', rows, 'state-senate', 'state-senate').columns.pay_min_cents).toBe(
      1_354_500,
    );
    expect(resolveOffice('UT', rows, 'state-house', 'state-house').columns.pay_min_cents).toBe(
      1_354_500,
    );
  });
});
