import { describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { loadPayAuthorityRules } from './authority-rules.ts';
import { loadPayLawRules, loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const CHECKED = '2027-01-02T12:00:00.000Z';

async function loadGrounded(state: string): Promise<StatutePayRow[]> {
  const file = await loadStatutePayFile(state);
  if (!file) throw new Error(`Missing statute pay file for ${state}`);
  return file.entries.map((entry) => ({
    ...entry,
    state,
    grounded: {
      ...(entry.pay !== null
        ? { pay: { grounded: true, reason: 'grounded', checked_at: CHECKED } }
        : {}),
      ...(entry.pay_max !== null
        ? { pay_max: { grounded: true, reason: 'grounded', checked_at: CHECKED } }
        : {}),
      ...(entry.pay_min !== null && entry.pay_min !== undefined
        ? { pay_min: { grounded: true, reason: 'grounded', checked_at: CHECKED } }
        : {}),
      ...(entry.full_time !== null
        ? { full_time: { grounded: true, reason: 'grounded', checked_at: CHECKED } }
        : {}),
    },
  }));
}

function evalStateOffice(
  state: string,
  rows: readonly StatutePayRow[],
  templateKey: string,
  officeTypeId: string,
  now: Date = new Date(CHECKED),
) {
  return officePay({
    office: {
      source_key: `${state.toLowerCase()}-fixture-${templateKey}`,
      jurisdiction_key: `state:${state}`,
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: state,
      population: 1_000_000,
      office_type_id: officeTypeId,
      template_key: templateKey,
      title: `${state} ${templateKey}`,
      placeholder: false,
    },
    template: [],
    county: null,
    inputs: { register: [], statute: rows },
    now,
  });
}

describe('Maine, Vermont, and Minnesota statutory pay expansions', () => {
  it('applies Maine 2 M.R.S. § 1 Governor ($125,000 effective Jan 6, 2027) and 3 M.R.S. § 2 Legislature ($22,500 biennial base)', async () => {
    const rows = await loadGrounded('ME');
    expect(rows.length).toBeGreaterThanOrEqual(5);

    // Before first Wednesday of January 2027 (2027-01-06), the $125,000 rate is not yet in force.
    const govBefore = evalStateOffice(
      'ME',
      rows,
      'governor',
      'governor',
      new Date('2027-01-02T12:00:00.000Z'),
    );
    expect(govBefore.columns.pay_annual_cents).toBeNull();

    // Effective first Wednesday of January 2027 (2027-01-06), Governor salary is $125,000.
    const gov = evalStateOffice(
      'ME',
      rows,
      'governor',
      'governor',
      new Date('2027-01-06T12:00:00.000Z'),
    );
    expect(gov.conflicts).toEqual([]);
    expect(gov.columns.pay_annual_cents).toBe(12_500_000);
    expect(gov.meta['pay_amount_cents']?.source_url).toBe(
      'https://legislature.maine.gov/statutes/2/title2sec1.html',
    );

    for (const [templateKey, officeTypeId] of [
      ['state-senate', 'state-senate'],
      ['state-house', 'state-house'],
    ] as const) {
      const res = evalStateOffice('ME', rows, templateKey, officeTypeId);
      expect(res.conflicts, templateKey).toEqual([]);
      expect(res.columns.pay_annual_cents, templateKey).toBe(2_250_000);
      expect(res.meta['pay_amount_cents']?.source_url).toBe(
        'https://legislature.maine.gov/statutes/3/title3sec2.html',
      );
    }
  });

  it('applies Vermont 32 V.S.A. §§ 1051-1052 General Assembly statutory floors without fabricating actual pay', async () => {
    const rows = await loadGrounded('VT');
    expect(rows.length).toBeGreaterThanOrEqual(4);

    for (const [templateKey, officeTypeId] of [
      ['state-senate', 'state-senate'],
      ['state-house', 'state-house'],
    ] as const) {
      const res = evalStateOffice('VT', rows, templateKey, officeTypeId);
      expect(res.conflicts, templateKey).toEqual([]);
      expect(res.columns.pay_annual_cents, templateKey).toBeNull();
      expect(res.columns.pay_min_cents, templateKey).toBe(11_800);
      expect(res.columns.pay_min_period, templateKey).toBe('day');
      expect(res.meta['pay_min_cents']?.source_url).toBe(
        'https://legislature.vermont.gov/statutes/section/32/015/01052',
      );
    }

    const speaker = evalStateOffice('VT', rows, 'speaker-of-the-house', 'state-house');
    expect(speaker.conflicts).toEqual([]);
    expect(speaker.columns.pay_annual_cents).toBeNull();
    expect(speaker.columns.pay_min_cents).toBe(1_008_000);
    expect(speaker.columns.pay_min_period).toBe('year');
    expect(speaker.meta['pay_min_cents']?.source_url).toBe(
      'https://legislature.vermont.gov/statutes/section/32/015/01051',
    );
  });

  it('applies Minnesota Minn. Stat. § 3.099 legislative salary ($51,750) and grounds Minn. Stat. § 367.05 town board authority', async () => {
    const rows = await loadGrounded('MN');
    expect(rows.length).toBeGreaterThanOrEqual(4);

    for (const [templateKey, officeTypeId] of [
      ['state-senate', 'state-senate'],
      ['state-house', 'state-house'],
    ] as const) {
      const res = evalStateOffice('MN', rows, templateKey, officeTypeId);
      expect(res.conflicts, templateKey).toEqual([]);
      expect(res.columns.pay_annual_cents, templateKey).toBe(5_175_000);
      expect(res.meta['pay_amount_cents']?.source_url).toBe(
        'https://www.revisor.mn.gov/statutes/cite/3.099',
      );
    }

    const lawRules = await loadPayLawRules();
    const mnTownRule = lawRules.entries.find((e) => e.key === 'mn-township');
    expect(mnTownRule).toMatchObject({
      state: 'MN',
      citation: 'Minn. Stat. 367.05',
      source_url: 'https://www.revisor.mn.gov/statutes/cite/367.05',
      verification: 'official_text',
    });

    const authorityRules = loadPayAuthorityRules();
    const mnTownAuth = authorityRules.find((e) => e.key === 'mn-township');
    expect(mnTownAuth?.source_url).toBe('https://www.revisor.mn.gov/statutes/cite/367.05');
  });
});
