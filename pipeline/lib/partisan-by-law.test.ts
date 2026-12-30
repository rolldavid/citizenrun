import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { dataDir } from './paths.ts';
import {
  PARTISAN_BY_LAW_FILE,
  PartisanByLawFileSchema,
  applyPartisanByLawToOffices,
  indexPartisanByLaw,
  loadPartisanByLaw,
  loadPartisanByLawSync,
  resolvePartisanByLaw,
} from './partisan-by-law.ts';
import { readTemplateFile } from '../templates/load.ts';
import { StateTemplateSchema } from '../templates/schema.ts';
import { parseYaml } from './yaml.ts';

const INTERNAL_ID_RE =
  /\b(?:DN|BD|CR|ESA)-\d+\b|\bF(?:0[1-9]|[1-3]\d|4[0-6])\b|\b(?:Wave|Batch)\s+\d+\b|\bPR\s+\d+\b/u;

describe('data/partisan-by-law.yaml', () => {
  it('loads and validates with zero schema errors and zero internal IDs', async () => {
    const file = await loadPartisanByLaw();
    expect(PartisanByLawFileSchema.safeParse(file).success).toBe(true);
    expect(file.rules.length).toBeGreaterThan(1000);
    expect(file.overrides.length).toBeGreaterThanOrEqual(20);

    // Non-verbatim entries must keep quote: null (never fabricate verbatim quotes).
    for (const rule of file.rules) {
      expect(rule.quote).toBeNull();
    }
    for (const ov of file.overrides) {
      expect(ov.quote).toBeNull();
      expect(ov.note).not.toBeNull();
    }

    const rawText = readFileSync(join(dataDir(), PARTISAN_BY_LAW_FILE), 'utf8');
    expect(rawText).not.toMatch(INTERNAL_ID_RE);
  });

  it('applies verified statutory marks to unmarked offices while leaving local-choice offices null', () => {
    const file = loadPartisanByLawSync();
    const makeOffice = (
      slug: string,
      jurisdictionKey: string,
      officeTypeId: string,
      partisan: boolean | null,
    ): BOffice => ({
      source_key: slug,
      slug,
      jurisdiction_key: jurisdictionKey,
      district_key: jurisdictionKey,
      office_type_id: officeTypeId,
      title: slug,
      placeholder: false,
      seats: 3,
      body_size: 3,
      seats_up_next: null,
      vacant_seats_up_next: null,
      term_years: 4,
      term_limit_terms: null,
      partisan,
      party_selection: null,
      electorate: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
      pay_change_note: null,
      pay_max_cents: null,
      pay_max_period: null,
      pay_max_annual_cents: null,
      benefits: null,
      hours_per_week: null,
      full_time: null,
      meeting_times: null,
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: null,
      field_meta: {},
    });

    const jurisdictions: Pick<BJurisdiction, 'source_key' | 'name' | 'kind'>[] = [
      { source_key: 'j:az-fire', name: 'Sample Fire District', kind: 'special_district' },
      { source_key: 'j:il-city', name: 'Sample City', kind: 'city' },
    ];

    const azApplied = applyPartisanByLawToOffices({
      offices: [makeOffice('az-sample-fire-board', 'j:az-fire', 'fire-district-board', null)],
      jurisdictions,
      state: 'AZ',
      today: '2026-12-30',
      checkedAt: '2026-12-30T12:00:00.000Z',
      file,
    });
    expect(azApplied.filled).toBe(1);
    expect(azApplied.offices[0]?.partisan).toBe(false);
    expect(azApplied.offices[0]?.field_meta['partisan']?.quote).toBeNull();

    // Local-choice cities stay null until a local charter/ballot confirms partisanship.
    const ilApplied = applyPartisanByLawToOffices({
      offices: [makeOffice('il-sample-city-council', 'j:il-city', 'city-council', null)],
      jurisdictions,
      state: 'IL',
      today: '2026-12-30',
      checkedAt: '2026-12-30T12:00:00.000Z',
      file,
    });
    expect(ilApplied.filled).toBe(0);
    expect(ilApplied.offices[0]?.partisan).toBeNull();
  });
});

describe('six-state partisan mark rules and effective-year transitions', () => {
  const index = indexPartisanByLaw(loadPartisanByLawSync());

  it('Oregon counties: Columbia, Yamhill, Deschutes, Umatilla no; Marion, Malheur yes; uncertain counties null', () => {
    for (const county of [
      'Columbia County',
      'Yamhill County',
      'Deschutes County',
      'Umatilla County',
      'Union County',
    ]) {
      const r = resolvePartisanByLaw(index, {
        state: 'OR',
        officeType: 'county-commission',
        level: 'county',
        jurisdictionName: county,
        asOfDate: '2026-12-30',
        templatePartisan: null,
      });
      expect(r.partisan, county).toBe(false);
    }
    for (const county of ['Marion County', 'Malheur County']) {
      const r = resolvePartisanByLaw(index, {
        state: 'OR',
        officeType: 'county-commission',
        level: 'county',
        jurisdictionName: county,
        asOfDate: '2026-12-30',
        templatePartisan: null,
      });
      expect(r.partisan, county).toBe(true);
    }
    for (const county of ['Baker County', 'Crook County', 'Lane County', 'Multnomah County']) {
      const r = resolvePartisanByLaw(index, {
        state: 'OR',
        officeType: 'county-commission',
        level: 'county',
        jurisdictionName: county,
        asOfDate: '2026-12-30',
        templatePartisan: null,
      });
      expect(r.partisan, county).toBeNull();
    }
  });

  it('Washington charter counties match verified charter table and keep Clallam council pending', () => {
    const check = (county: string, officeType: string) =>
      resolvePartisanByLaw(index, {
        state: 'WA',
        officeType,
        level: 'county',
        jurisdictionName: county,
        asOfDate: '2026-12-30',
        templatePartisan: null,
      }).partisan;

    // King and Clark: all no
    expect(check('King County', 'county-commission')).toBe(false);
    expect(check('King County', 'district-attorney')).toBe(false);
    expect(check('Clark County', 'county-commission')).toBe(false);
    expect(check('Clark County', 'district-attorney')).toBe(false);

    // Whatcom: prosecutor yes, rest no
    expect(check('Whatcom County', 'district-attorney')).toBe(true);
    expect(check('Whatcom County', 'county-commission')).toBe(false);
    expect(check('Whatcom County', 'sheriff')).toBe(false);

    // Snohomish: council, executive, prosecutor yes; rest no
    expect(check('Snohomish County', 'county-commission')).toBe(true);
    expect(check('Snohomish County', 'county-executive')).toBe(true);
    expect(check('Snohomish County', 'district-attorney')).toBe(true);
    expect(check('Snohomish County', 'sheriff')).toBe(false);
    expect(check('Snohomish County', 'county-assessor')).toBe(false);

    // Pierce: council, executive yes; prosecutor and rest no
    expect(check('Pierce County', 'county-commission')).toBe(true);
    expect(check('Pierce County', 'county-executive')).toBe(true);
    expect(check('Pierce County', 'district-attorney')).toBe(false);
    expect(check('Pierce County', 'sheriff')).toBe(false);

    // San Juan: prosecutor yes; rest no
    expect(check('San Juan County', 'district-attorney')).toBe(true);
    expect(check('San Juan County', 'county-commission')).toBe(false);

    // Clallam: non-council no; council pending verification (null)
    expect(check('Clallam County', 'district-attorney')).toBe(false);
    expect(check('Clallam County', 'sheriff')).toBe(false);
    expect(check('Clallam County', 'county-commission')).toBeNull();
  });

  it('Pitkin County, Colorado: board, sheriff, clerk, assessor are choice; coroner/surveyor/treasurer excluded from elected template', async () => {
    for (const officeType of ['county-commission', 'sheriff', 'county-clerk', 'county-assessor']) {
      const r = resolvePartisanByLaw(index, {
        state: 'CO',
        officeType,
        level: 'county',
        jurisdictionName: 'Pitkin County',
        asOfDate: '2026-12-30',
        templatePartisan: true,
      });
      expect(r.mark, officeType).toBe('choice');
      expect(r.isChoice, officeType).toBe(true);
    }

    const coYaml = await readTemplateFile(join(dataDir(), 'templates', 'co'));
    const coTemplate = StateTemplateSchema.parse(parseYaml(coYaml, 'co'));
    const countyGt = coTemplate.government_types.find((g) => g.kind === 'county');
    expect(countyGt).toBeDefined();
    for (const appointedKey of ['county-coroner', 'county-surveyor', 'county-treasurer']) {
      const entry = countyGt?.offices.find((o) => o.key === appointedKey);
      expect(entry, appointedKey).toBeDefined();
      const pat = entry?.applies_to?.name_pattern ?? null;
      expect(pat, appointedKey).toBeTruthy();
      if (pat !== null) {
        expect(new RegExp(pat, 'u').test('Pitkin County')).toBe(false);
        expect(new RegExp(pat, 'u').test('Boulder County')).toBe(true);
      }
    }
  });

  it('Indiana: retention courts nonpartisan, circuit judges partisan, school boards choice from Nov 2026', () => {
    for (const key of [
      'supreme-court-justice',
      'tax-court-judge',
      'lake-superior-court-civil-1',
      'marion-superior-court',
      'st-joseph-superior-court',
    ]) {
      const r = resolvePartisanByLaw(index, {
        state: 'IN',
        officeType: key.includes('superior') ? 'trial-judge' : 'state-appellate-judge',
        templateKey: key,
        asOfDate: '2026-12-30',
        templatePartisan: null,
      });
      expect(r.partisan, key).toBe(false);
    }

    // Circuit courts in the same counties remain partisan.
    for (const key of ['lake-circuit-court', 'marion-circuit-court', 'st-joseph-circuit-court']) {
      const r = resolvePartisanByLaw(index, {
        state: 'IN',
        officeType: 'trial-judge',
        templateKey: key,
        asOfDate: '2026-12-30',
        templatePartisan: true,
      });
      expect(r.partisan, key).toBe(true);
    }

    // School boards: no before 2026-11-03, choice on/after 2026-11-03.
    const before = resolvePartisanByLaw(index, {
      state: 'IN',
      officeType: 'school-board',
      level: 'school_district',
      asOfDate: '2024-11-05',
      templatePartisan: true,
    });
    expect(before.mark).toBe('no');
    expect(before.partisan).toBe(false);

    const after = resolvePartisanByLaw(index, {
      state: 'IN',
      officeType: 'school-board',
      level: 'school_district',
      asOfDate: '2026-11-03',
      templatePartisan: true,
    });
    expect(after.mark).toBe('choice');
    expect(after.isChoice).toBe(true);
  });

  it('Georgia: probate judges & chief magistrates no from 2028 (2024 partisan preserved); 5 counties no from 2028 except sheriff', () => {
    for (const key of ['probate-judge', 'chief-magistrate', 'probate-judge-bibb']) {
      const in2024 = resolvePartisanByLaw(index, {
        state: 'GA',
        officeType: 'trial-judge',
        templateKey: key,
        asOfDate: '2024-11-05',
        templatePartisan: false,
      });
      expect(in2024.partisan, `${key} 2024`).toBe(true);

      const in2028 = resolvePartisanByLaw(index, {
        state: 'GA',
        officeType: 'trial-judge',
        templateKey: key,
        asOfDate: '2028-01-01',
        templatePartisan: false,
      });
      expect(in2028.partisan, `${key} 2028`).toBe(false);
    }

    // Five counties HB 369: nonpartisan from 2028-01-01, sheriff stays partisan.
    expect(
      resolvePartisanByLaw(index, {
        state: 'GA',
        officeType: 'county-commission',
        jurisdictionName: 'Fulton County',
        asOfDate: '2026-12-30',
        templatePartisan: true,
      }).partisan,
    ).toBe(true);
    expect(
      resolvePartisanByLaw(index, {
        state: 'GA',
        officeType: 'county-commission',
        jurisdictionName: 'Fulton County',
        asOfDate: '2028-01-01',
        templatePartisan: true,
      }).partisan,
    ).toBe(false);
    expect(
      resolvePartisanByLaw(index, {
        state: 'GA',
        officeType: 'sheriff',
        jurisdictionName: 'Fulton County',
        asOfDate: '2028-01-01',
        templatePartisan: true,
      }).partisan,
    ).toBe(true);
  });

  it('North Carolina: 12 towns + Albemarle yes from 2028; Gaston yes since 2026; Pitt yes; Currituck & Moore held open', () => {
    for (const town of [
      'Aberdeen town',
      'Albemarle city',
      'Cameron town',
      'Carthage town',
      'Foxfire village',
      'Kannapolis city',
      'Pinebluff town',
      'Pinehurst village',
      'Robbins town',
      'Southern Pines town',
      'Taylortown town',
      'Vass town',
      'Whispering Pines village',
    ]) {
      expect(
        resolvePartisanByLaw(index, {
          state: 'NC',
          officeType: 'city-council',
          jurisdictionName: town,
          asOfDate: '2026-12-30',
          templatePartisan: null,
        }).partisan,
        `${town} 2026`,
      ).toBe(false);
      expect(
        resolvePartisanByLaw(index, {
          state: 'NC',
          officeType: 'city-council',
          jurisdictionName: town,
          asOfDate: '2028-01-01',
          templatePartisan: null,
        }).partisan,
        `${town} 2028`,
      ).toBe(true);
    }

    // Gaston school board: yes since 2026-11-03.
    expect(
      resolvePartisanByLaw(index, {
        state: 'NC',
        officeType: 'school-board',
        jurisdictionName: 'Gaston County Schools',
        asOfDate: '2024-11-05',
        templatePartisan: null,
      }).partisan,
    ).toBe(false);
    expect(
      resolvePartisanByLaw(index, {
        state: 'NC',
        officeType: 'school-board',
        jurisdictionName: 'Gaston County Schools',
        asOfDate: '2026-11-03',
        templatePartisan: null,
      }).partisan,
    ).toBe(true);

    // Pitt school board: yes.
    expect(
      resolvePartisanByLaw(index, {
        state: 'NC',
        officeType: 'school-board',
        jurisdictionName: 'Pitt County Schools',
        asOfDate: '2026-12-30',
        templatePartisan: null,
      }).partisan,
    ).toBe(true);

    // Currituck & Moore school boards: held open (no override matches!).
    for (const held of ['Currituck County Schools', 'Moore County Schools']) {
      const r = resolvePartisanByLaw(index, {
        state: 'NC',
        officeType: 'school-board',
        jurisdictionName: held,
        asOfDate: '2028-01-01',
        templatePartisan: null,
      });
      expect(r.overrideId, held).toBeNull();
    }
  });
});
