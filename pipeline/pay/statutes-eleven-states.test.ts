// Tests for the 11 expanded statutory pay states: MN, NH, NJ, SC, VT, CA, DC, HI, ME, MD, and WY.
import { describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { loadStatutePayFile, loadStatutePayFiles } from './data-files.ts';
import { citedParts } from './schema.ts';
import type { StatuteMark, StatutePart, StatutePayRow } from './schema.ts';

const CHECKED = '2027-01-02T12:00:00.000Z';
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
  now: Date = NOW,
) {
  const office: DraftOfficeForPay = {
    state,
    source_key: `${state.toLowerCase()}-fixture-${templateKey}`,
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
    now,
  });
}

describe('expanded eleven-state statutory pay schedules', () => {
  it('ensures every state statute pay file nationwide has at least 8 entries', async () => {
    const files = await loadStatutePayFiles();
    for (const [state, file] of files) {
      expect(file.entries.length, state).toBeGreaterThanOrEqual(8);
    }
  });

  it('resolves MN constitutional officers and judicial tiers (Minn. Stat. § 15A.082)', async () => {
    const rows = await loadGrounded('MN');
    expect(rows.length).toBeGreaterThanOrEqual(13);

    expect(resolveOffice('MN', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      20_000_000,
    );
    expect(
      resolveOffice('MN', rows, 'attorney-general', 'attorney-general').columns.pay_annual_cents,
    ).toBe(19_000_000);
    expect(
      resolveOffice('MN', rows, 'state-appellate-judge', 'chief-justice-of-the-supreme-court')
        .columns.pay_annual_cents,
    ).toBe(23_642_900);
    expect(
      resolveOffice('MN', rows, 'trial-judge', 'district-court-judge-4').columns.pay_annual_cents,
    ).toBe(19_011_700);
  });

  it('resolves NH Supreme, Superior, and Circuit Court salaries (RSA 491-A:1)', async () => {
    const rows = await loadGrounded('NH');
    expect(rows.length).toBeGreaterThanOrEqual(10);

    expect(
      resolveOffice('NH', rows, 'state-appellate-judge', 'supreme-court-chief-justice').columns
        .pay_annual_cents,
    ).toBe(20_815_700);
    expect(
      resolveOffice('NH', rows, 'trial-judge', 'superior-court-associate-justice').columns
        .pay_annual_cents,
    ).toBe(18_935_000);
    expect(
      resolveOffice('NH', rows, 'trial-judge', 'circuit-court-district-judge').columns
        .pay_annual_cents,
    ).toBe(18_935_000);
  });

  it('resolves NJ Lt. Governor, judicial tiers, county prosecutor, and unpaid school boards', async () => {
    const rows = await loadGrounded('NJ');
    expect(rows.length).toBeGreaterThanOrEqual(11);

    expect(
      resolveOffice('NJ', rows, 'statewide-executive-other', 'lieutenant-governor').columns
        .pay_annual_cents,
    ).toBe(21_000_000);
    expect(
      resolveOffice('NJ', rows, 'state-appellate-judge', 'supreme-court-chief-justice').columns
        .pay_min_cents,
    ).toBe(23_419_195);
    expect(
      resolveOffice('NJ', rows, 'district-attorney', 'county-prosecutor', {
        jurisdiction_key: 'census:109037',
        jurisdiction_kind: 'county',
      }).columns.pay_annual_cents,
    ).toBe(21_241_483);
    expect(
      resolveOffice('NJ', rows, 'school-board', 'board-of-education-april', {
        jurisdiction_key: 'census:109999',
        jurisdiction_kind: 'school_district',
      }).columns,
    ).toMatchObject({ pay_kind: 'none', pay_annual_cents: 0 });
  });

  it('resolves SC statewide constitutional officers and FY2026-27 judicial appropriations', async () => {
    const rows = await loadGrounded('SC');
    expect(rows.length).toBeGreaterThanOrEqual(16);

    expect(resolveOffice('SC', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      10_607_800,
    );
    expect(
      resolveOffice('SC', rows, 'attorney-general', 'attorney-general').columns.pay_annual_cents,
    ).toBe(20_800_000);
    expect(
      resolveOffice('SC', rows, 'state-appellate-judge', 'supreme-court-chief-justice').columns
        .pay_annual_cents,
    ).toBe(24_528_600);
    expect(
      resolveOffice('SC', rows, 'trial-judge', 'circuit-court-judge').columns.pay_annual_cents,
    ).toBe(22_192_500);
  });

  it('resolves VT constitutional officers, assistant judge per diem, and county sheriffs', async () => {
    const rows = await loadGrounded('VT');
    expect(rows.length).toBeGreaterThanOrEqual(13);

    expect(resolveOffice('VT', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      24_352_000,
    );
    expect(
      resolveOffice('VT', rows, 'attorney-general', 'attorney-general').columns.pay_annual_cents,
    ).toBe(18_489_400);
    expect(
      resolveOffice('VT', rows, 'trial-judge', 'assistant-judges', {
        jurisdiction_key: 'census:500001',
        jurisdiction_kind: 'county',
      }).columns,
    ).toMatchObject({ pay_min_cents: 24_582, pay_min_period: 'day' });
    expect(
      resolveOffice('VT', rows, 'sheriff', 'sheriff', {
        jurisdiction_key: 'census:500004',
        jurisdiction_kind: 'county',
        unit_name: 'Chittenden County',
      }).columns.pay_annual_cents,
    ).toBe(12_053_900);
    expect(
      resolveOffice('VT', rows, 'sheriff', 'sheriff', {
        jurisdiction_key: 'census:500001',
        jurisdiction_kind: 'county',
        unit_name: 'Addison County',
      }).columns.pay_annual_cents,
    ).toBe(11_390_200);
  });

  it('resolves CA constitutional officers, Legislature, and Supreme/Appellate judges', async () => {
    const rows = await loadGrounded('CA');
    expect(rows.length).toBeGreaterThanOrEqual(18);

    expect(resolveOffice('CA', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      24_592_900,
    );
    expect(resolveOffice('CA', rows, 'state-senate', 'state-senate').columns.pay_annual_cents).toBe(
      13_469_400,
    );
    expect(resolveOffice('CA', rows, 'state-house', 'state-house').columns.pay_annual_cents).toBe(
      13_469_400,
    );
    expect(
      resolveOffice('CA', rows, 'state-appellate-judge', 'supreme-court').columns.pay_annual_cents,
    ).toBe(29_872_100);
    expect(
      resolveOffice('CA', rows, 'state-appellate-judge', 'court-of-appeal-district-2').columns
        .pay_annual_cents,
    ).toBe(28_005_200);
  });

  it('resolves DC Mayor/Chair/AG (eff. Jan 2, 2027), Council floors, and Ward/President SBOE floors', async () => {
    const rows = await loadGrounded('DC');
    expect(rows.length).toBeGreaterThanOrEqual(9);

    expect(
      resolveOffice('DC', rows, 'state-senate', 'council-at-large').columns.pay_min_cents,
    ).toBe(11_500_000);
    expect(resolveOffice('DC', rows, 'state-senate', 'council-ward-3').columns.pay_min_cents).toBe(
      11_500_000,
    );
    expect(
      resolveOffice('DC', rows, 'state-education-board', 'state-board-of-education-ward-4', {
        jurisdiction_key: 'census:110001',
        jurisdiction_kind: 'city',
      }).columns.pay_min_cents,
    ).toBe(2_000_000);
    expect(
      resolveOffice('DC', rows, 'state-education-board', 'state-board-of-education-president')
        .columns.pay_min_cents,
    ).toBe(2_100_000);
    expect(resolveOffice('DC', rows, 'mayor', 'dc-mayor').columns.pay_annual_cents).toBe(
      28_800_000,
    );
    expect(
      resolveOffice('DC', rows, 'state-senate', 'council-chair').columns.pay_annual_cents,
    ).toBe(27_800_000);
    expect(
      resolveOffice('DC', rows, 'attorney-general', 'attorney-general').columns.pay_annual_cents,
    ).toBe(27_800_000);
  });

  it('resolves HI Legislature (eff. Jan 1, 2027) and Supreme/ICA/Circuit/District judicial tiers', async () => {
    const rows = await loadGrounded('HI');
    expect(rows.length).toBeGreaterThanOrEqual(11);

    expect(resolveOffice('HI', rows, 'state-senate', 'state-senate').columns.pay_annual_cents).toBe(
      9_789_600,
    );
    expect(resolveOffice('HI', rows, 'state-house', 'state-house').columns.pay_annual_cents).toBe(
      9_789_600,
    );
    expect(
      resolveOffice('HI', rows, 'state-appellate-judge', 'supreme-court-associate-justice').columns
        .pay_annual_cents,
    ).toBe(29_001_600);
    expect(
      resolveOffice('HI', rows, 'trial-judge', 'circuit-court-judge').columns.pay_annual_cents,
    ).toBe(26_746_800);
    expect(
      resolveOffice('HI', rows, 'trial-judge', 'district-court-judge').columns.pay_annual_cents,
    ).toBe(24_841_200);
  });

  it('resolves ME judicial statutory floors, full-time DAs, and unpaid county budget committees', async () => {
    const rows = await loadGrounded('ME');
    expect(rows.length).toBeGreaterThanOrEqual(12);

    expect(
      resolveOffice('ME', rows, 'state-appellate-judge', 'supreme-judicial-court-chief-justice')
        .columns.pay_min_cents,
    ).toBe(11_100_000);
    expect(
      resolveOffice('ME', rows, 'trial-judge', 'superior-court-associate-justice').columns
        .pay_min_cents,
    ).toBe(9_000_000);
    expect(
      resolveOffice('ME', rows, 'district-attorney', 'district-attorney-prosecutorial-district-2', {
        jurisdiction_key: 'census:230005',
        jurisdiction_kind: 'county',
      }).columns.full_time,
    ).toBe(true);
    expect(
      resolveOffice('ME', rows, 'county-row-other', 'knox-budget-committee-district-1', {
        jurisdiction_key: 'census:230013',
        jurisdiction_kind: 'county',
        unit_name: 'Knox County',
      }).columns,
    ).toMatchObject({ pay_kind: 'none', pay_annual_cents: 0 });
  });

  it('resolves MD Governor, Lt. Governor, Comptroller, Attorney General, and General Assembly (2027)', async () => {
    const rows = await loadGrounded('MD');
    expect(rows.length).toBeGreaterThanOrEqual(12);

    expect(resolveOffice('MD', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      19_500_000,
    );
    expect(
      resolveOffice('MD', rows, 'state-treasurer', 'comptroller').columns.pay_annual_cents,
    ).toBe(17_500_000);
    expect(
      resolveOffice('MD', rows, 'attorney-general', 'attorney-general').columns.pay_annual_cents,
    ).toBe(17_500_000);
    expect(resolveOffice('MD', rows, 'state-senate', 'state-senate').columns.pay_annual_cents).toBe(
      5_762_700,
    );
    expect(resolveOffice('MD', rows, 'state-house', 'state-house').columns.pay_annual_cents).toBe(
      5_762_700,
    );
  });

  it('resolves WY statewide executives (W.S. 9-3-101), Legislature daily pay, and unpaid school boards', async () => {
    const rows = await loadGrounded('WY');
    expect(rows.length).toBeGreaterThanOrEqual(15);

    expect(resolveOffice('WY', rows, 'governor', 'governor').columns.pay_annual_cents).toBe(
      14_000_000,
    );
    expect(
      resolveOffice('WY', rows, 'secretary-of-state', 'secretary-of-state').columns
        .pay_annual_cents,
    ).toBe(12_500_000);
    expect(
      resolveOffice('WY', rows, 'state-education-board', 'superintendent-of-public-instruction')
        .columns.pay_annual_cents,
    ).toBe(12_500_000);
    expect(resolveOffice('WY', rows, 'state-senate', 'state-senate').columns).toMatchObject({
      pay_min_cents: 15_000,
      pay_min_period: 'day',
    });
    expect(
      resolveOffice('WY', rows, 'school-board', 'school-board', {
        jurisdiction_key: 'census:560001',
        jurisdiction_kind: 'school_district',
      }).columns,
    ).toMatchObject({ pay_kind: 'none', pay_annual_cents: 0 });
  });
});
