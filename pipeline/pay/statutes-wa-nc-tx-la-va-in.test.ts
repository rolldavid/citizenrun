// The statute pay files of Washington, North Carolina, Texas, Louisiana, Virginia and Indiana
// (PIPE-pay, D-942): each parses, each entry states the figures its statute does, a maximum is never
// pay (D-317), and on the Washington pilot fixture a fire district office takes the RCW 52.14.010
// maximum and no pay.
import { join } from 'node:path';
import { waRules } from '@citizenrun/rules/states/wa';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseYaml } from '../lib/yaml.ts';
import { defaultTemplatesDir, readTemplateFile } from '../templates/load.ts';
import { StateTemplateSchema } from '../templates/schema.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { dataDir } from '../lib/paths.ts';
import { loadPilotUnits, runPilotExpansion } from '../stages/pilots/harness.ts';
import { officePay, statuteApplies } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { loadStatutePayFiles, payDir } from './data-files.ts';
import type { StatutePayEntry, StatutePayFile } from './data-files.ts';
import { STATUTE_PARTS, StatutePayRowSchema } from './schema.ts';
import type { StatuteMark, StatutePart, StatutePayRow } from './schema.ts';

const STATES = ['WA', 'NC', 'TX', 'LA', 'VA', 'IN'] as const;

type Expected = {
  readonly office_types: readonly string[];
  readonly pay: {
    readonly kind: string;
    readonly amount_cents: number;
    readonly period: string;
  } | null;
  readonly pay_max: {
    readonly amount_cents: number;
    readonly period: string;
    readonly annual_cap_cents: number | null;
  } | null;
  readonly pay_min?: {
    readonly amount_cents: number;
    readonly period: string;
    readonly annual_floor_cents: number | null;
  } | null;
  readonly full_time?: boolean;
  readonly citation: string;
};

const NONE = { kind: 'none', amount_cents: 0, period: 'year' } as const;

/** Every entry the record lists as written, with the figures its statute states. */
const EXPECTED: Readonly<Record<(typeof STATES)[number], Readonly<Record<string, Expected>>>> = {
  WA: {
    'water-sewer-commissioner-service-day': {
      office_types: ['water-district-board'],
      pay: { kind: 'stipend', amount_cents: 16_100, period: 'day' },
      pay_max: null,
      citation:
        'RCW 57.12.010 and WSR 23-23-158. Official service day or part, 2024–28. Written waiver and joint service limits apply. Annual limit $15,456. Excludes any separate compensation for clerical services.',
    },
    'fire-commissioner-service-day': {
      office_types: ['fire-district-board'],
      pay: { kind: 'stipend', amount_cents: 16_100, period: 'day' },
      pay_max: null,
      citation:
        'RCW 52.14.010 and WSR 23-23-158. Official service day or part, 2024–28. Written waiver and joint service limits apply. Elected commissioners only. Ex officio service is unpaid. Annual limits vary with the operating budget.',
    },
    'superior-court-judge': {
      office_types: ['trial-judge'],
      pay: { kind: 'salary', amount_cents: 24_463_100, period: 'year' },
      pay_max: null,
      citation: 'RCW 43.03.012(3)(d)',
    },
    'school-director-compensation-maximum': {
      office_types: ['school-board'],
      pay: null,
      pay_max: { amount_cents: 5000, period: 'day', annual_cap_cents: 480000 },
      citation: 'RCW 28A.343.400',
    },
    'fire-commissioner-compensation-maximum': {
      office_types: ['fire-district-board'],
      pay: null,
      pay_max: { amount_cents: 16100, period: 'day', annual_cap_cents: null },
      citation: 'RCW 52.14.010(2)(a) and (4); WSR 23-23-158',
    },
    'water-sewer-commissioner-compensation-maximum': {
      office_types: ['water-district-board'],
      pay: null,
      pay_max: { amount_cents: 16100, period: 'day', annual_cap_cents: 1545600 },
      citation: 'RCW 57.12.010; WSR 23-23-158',
    },
    'hospital-commissioner-compensation-maximum': {
      office_types: ['hospital-district-board'],
      pay: null,
      pay_max: { amount_cents: 16100, period: 'day', annual_cap_cents: 1545600 },
      citation: 'RCW 70.44.050; WSR 23-23-158',
    },
    'cemetery-commissioner-compensation-maximum': {
      office_types: ['special-district-other'],
      pay: null,
      pay_max: { amount_cents: 16100, period: 'day', annual_cap_cents: 1545600 },
      citation: 'RCW 68.52.220; WSR 23-23-158',
    },
    'park-recreation-commissioner-unpaid': {
      office_types: ['special-district-other'],
      pay: NONE,
      pay_max: null,
      citation: 'RCW 36.69.110',
    },
    'conservation-supervisor-unpaid': {
      office_types: ['soil-water-conservation-board'],
      pay: NONE,
      pay_max: null,
      citation: 'RCW 89.08.200',
    },
  },
  NC: {
    'clerk-of-superior-court': {
      office_types: ['county-row-other'],
      pay: { kind: 'salary', amount_cents: 15444700, period: 'year' },
      pay_max: null,
      full_time: true,
      citation:
        'N.C. S.L. 2026-41 § 41.7, G.S. 7A-101(a), clerk of superior court annual base from July 1, 2026. Excludes longevity pay.',
    },
    'nc-district-attorneys-full-time': {
      office_types: ['district-attorney'],
      pay: null,
      pay_max: null,
      full_time: true,
      citation: 'N.C.G.S. § 7A-61',
    },
    'district-court-judge': {
      office_types: ['trial-judge'],
      pay: { kind: 'salary', amount_cents: 16749900, period: 'year' },
      pay_max: null,
      citation:
        'N.C. S.L. 2026-41 § 41.6(a), ordinary district court judge annual base from July 1, 2026. Excludes chief judges and longevity pay.',
    },
    'superior-court-judge': {
      office_types: ['trial-judge'],
      pay: { kind: 'salary', amount_cents: 17419900, period: 'year' },
      pay_max: null,
      citation:
        'N.C. S.L. 2026-41 § 41.6(a), ordinary superior court judge annual base from July 1, 2026. Excludes senior regular resident judges and longevity pay.',
    },
    'soil-water-supervisor-per-diem': {
      office_types: ['soil-water-conservation-board'],
      pay: null,
      pay_max: { amount_cents: 1500, period: 'day', annual_cap_cents: null },
      citation: 'G.S. 139-7; G.S. 138-5(a)(1)',
    },
    'nc-governor-statutory-floor': {
      office_types: ['governor'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 20307300, period: 'year', annual_floor_cents: 20307300 },
      citation: 'N.C.G.S. § 147-11(a)',
    },
    'nc-state-senate': {
      office_types: ['state-senate'],
      pay: { kind: 'salary', amount_cents: 1395100, period: 'year' },
      pay_max: null,
      citation: 'N.C.G.S. § 120-3(b)',
    },
    'nc-state-house': {
      office_types: ['state-house'],
      pay: { kind: 'salary', amount_cents: 1395100, period: 'year' },
      pay_max: null,
      citation: 'N.C.G.S. § 120-3(b)',
    },
  },
  TX: {
    'district-attorney-1-97': {
      office_types: ['district-attorney'],
      pay: { kind: 'salary', amount_cents: 17_500_000, period: 'year' },
      pay_max: null,
      citation:
        'Texas Legislative Budget Board, Financing the Judiciary in Texas, fig. 34, 2026–27 biennium, district attorney state base only (Tex. Gov. Code §§ 46.002(1), 46.003). Excludes service adjustments, longevity and county supplements.',
    },
    'district-attorney-100-506-and-kleberg-kenedy': {
      office_types: ['district-attorney'],
      pay: { kind: 'salary', amount_cents: 17_500_000, period: 'year' },
      pay_max: null,
      citation:
        'Texas Legislative Budget Board, Financing the Judiciary in Texas, fig. 34, 2026–27 biennium, district attorney state base only (Tex. Gov. Code §§ 46.002(1), 46.003). Excludes service adjustments, longevity and county supplements.',
    },
    'appeals-1-14-state-base': {
      office_types: ['state-appellate-judge'],
      pay: { kind: 'salary', amount_cents: 19_250_000, period: 'year' },
      pay_max: null,
      citation:
        'Texas Office of Court Administration, Judicial Salaries, p. 2, state base only (Tex. Gov. Code § 659.012(a)(2))',
    },
    'appeals-15-state-base': {
      office_types: ['state-appellate-judge'],
      pay: { kind: 'salary', amount_cents: 20_500_000, period: 'year' },
      pay_max: null,
      citation:
        'Texas Office of Court Administration, Judicial Salaries, p. 3, state base only (Tex. Gov. Code § 659.012(a)(3))',
    },
    'highest-courts-state-base': {
      office_types: ['state-appellate-judge'],
      pay: { kind: 'salary', amount_cents: 21_000_000, period: 'year' },
      pay_max: null,
      citation:
        'Texas Office of Court Administration, Judicial Salaries, p. 4, state base only (Tex. Gov. Code § 659.012(a)(4))',
    },
    'district-judge-state-base': {
      office_types: ['trial-judge'],
      pay: { kind: 'salary', amount_cents: 17_500_000, period: 'year' },
      pay_max: null,
      citation:
        'Texas Office of Court Administration, Judicial Salaries, p. 1, state base only (Tex. Gov. Code § 659.012(a)(1))',
    },
    'water-district-director-fees-annual-limit': {
      office_types: ['water-district-board'],
      pay: null,
      pay_max: { amount_cents: 720000, period: 'year', annual_cap_cents: 720000 },
      citation: 'Tex. Water Code sec. 49.060(a-1)',
    },
    'school-trustee-unpaid': {
      office_types: ['school-board'],
      pay: NONE,
      pay_max: null,
      citation: 'Tex. Educ. Code sec. 11.061(d)',
    },
    'tx-hospital-district-directors-unpaid': {
      office_types: ['hospital-district-board'],
      pay: NONE,
      pay_max: null,
      citation: 'Tex. Health & Safety Code § 286.050(a)',
    },
  },
  LA: {
    'school-board-member-compensation-maximum': {
      office_types: ['school-board'],
      pay: null,
      pay_max: { amount_cents: 80000, period: 'month', annual_cap_cents: null },
      citation: 'La. R.S. 17:56(A)(1)',
    },
    'police-jury-member-compensation-maximum': {
      office_types: ['county-commission'],
      pay: null,
      pay_max: { amount_cents: 160000, period: 'month', annual_cap_cents: null },
      citation: 'La. R.S. 33:1233(A)(2)(b)(ii)',
    },
    'la-governor': {
      office_types: ['governor'],
      pay: { kind: 'salary', amount_cents: 13_000_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 36:10(A)',
    },
    'la-lieutenant-governor': {
      office_types: ['statewide-executive-other'],
      pay: { kind: 'salary', amount_cents: 11_500_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 36:10(B)',
    },
    'la-secretary-of-state': {
      office_types: ['secretary-of-state'],
      pay: { kind: 'salary', amount_cents: 11_500_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 36:10(B)',
    },
    'la-attorney-general': {
      office_types: ['attorney-general'],
      pay: { kind: 'salary', amount_cents: 11_500_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 36:10(B)',
    },
    'la-treasurer': {
      office_types: ['state-treasurer'],
      pay: { kind: 'salary', amount_cents: 11_500_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 36:10(B)',
    },
    'la-commissioner-of-insurance': {
      office_types: ['insurance-commissioner'],
      pay: { kind: 'salary', amount_cents: 11_500_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 36:10(B)',
    },
    'la-public-service-commission': {
      office_types: ['utility-commission'],
      pay: { kind: 'salary', amount_cents: 4_500_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 45:1162',
    },
    'la-state-senate': {
      office_types: ['state-senate'],
      pay: { kind: 'salary', amount_cents: 1_680_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 24:31.1(A)',
    },
    'la-state-house': {
      office_types: ['state-house'],
      pay: { kind: 'salary', amount_cents: 1_680_000, period: 'year' },
      pay_max: null,
      citation: 'La. R.S. 24:31.1(A)',
    },
    'la-supreme-court-justice': {
      office_types: ['state-appellate-judge'],
      pay: { kind: 'salary', amount_cents: 19_706_000, period: 'year' },
      pay_max: null,
      citation:
        '2026 La. Acts No. 910 (HB 983) and R.S. 13:102 (FY 2026-27 Associate Justice rate $197,060; Chief Justice receives up to 5% differential)',
    },
    'la-district-court-judge': {
      office_types: ['trial-judge'],
      pay: { kind: 'salary', amount_cents: 17_706_400, period: 'year' },
      pay_max: null,
      citation:
        '2026 La. Acts No. 910 (HB 983) and R.S. 13:691 (FY 2026-27 uniform state district judge salary $177,064)',
    },
    'la-district-attorney-state-base': {
      office_types: ['district-attorney'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 5_500_000, period: 'year', annual_floor_cents: 5_500_000 },
      citation: 'La. R.S. 16:10(A)(2)',
    },
    'la-clerk-of-court-statutory-minimum': {
      office_types: ['county-clerk'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 90_000, period: 'month', annual_floor_cents: 1_080_000 },
      citation: 'La. R.S. 13:782(D)',
    },
  },
  VA: {
    'soil-water-director-unpaid': {
      office_types: ['soil-water-conservation-board'],
      pay: NONE,
      pay_max: null,
      citation: 'Code of Virginia sec. 10.1-531',
    },
    'va-county-commonwealths-attorney-full-time': {
      office_types: ['district-attorney'],
      pay: null,
      pay_max: null,
      full_time: true,
      citation: 'Va. Code § 15.2-1628(A)',
    },
    'va-city-commonwealths-attorney-full-time': {
      office_types: ['district-attorney'],
      pay: null,
      pay_max: null,
      full_time: true,
      citation: 'Va. Code § 15.2-1630',
    },
    'va-state-senate': {
      office_types: ['state-senate'],
      pay: { kind: 'salary', amount_cents: 1_800_000, period: 'year' },
      pay_max: null,
      citation: 'Va. Code § 30-19.11; 2026 Va. Acts Spec. Sess. I, ch. 1 (HB 30), Item 1 B.1',
    },
    'va-house-of-delegates': {
      office_types: ['state-house'],
      pay: { kind: 'salary', amount_cents: 1_764_000, period: 'year' },
      pay_max: null,
      citation: 'Va. Code § 30-19.11; 2026 Va. Acts Spec. Sess. I, ch. 1 (HB 30), Item 1 B.1',
    },
    'va-sheriff-floor-pop-under-70k': {
      office_types: ['sheriff'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 11_712_800, period: 'year', annual_floor_cents: 11_712_800 },
      citation:
        'Va. Code § 15.2-1609.2; 2026 Va. Acts Spec. Sess. I, ch. 1 (HB 30), Item 60 A.1 (pop. 0-69,999 FY2027 floor $117,128)',
    },
    'va-sheriff-floor-pop-70k-99k': {
      office_types: ['sheriff'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 13_014_300, period: 'year', annual_floor_cents: 13_014_300 },
      citation:
        'Va. Code § 15.2-1609.2; 2026 Va. Acts Spec. Sess. I, ch. 1 (HB 30), Item 60 A.1 (pop. 70,000-99,999 FY2027 floor $130,143)',
    },
    'va-sheriff-floor-pop-100k-174k': {
      office_types: ['sheriff'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 14_460_000, period: 'year', annual_floor_cents: 14_460_000 },
      citation:
        'Va. Code § 15.2-1609.2; 2026 Va. Acts Spec. Sess. I, ch. 1 (HB 30), Item 60 A.1 (pop. 100,000-174,999 FY2027 floor $144,600)',
    },
    'va-sheriff-floor-pop-175k-249k': {
      office_types: ['sheriff'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 15_220_900, period: 'year', annual_floor_cents: 15_220_900 },
      citation:
        'Va. Code § 15.2-1609.2; 2026 Va. Acts Spec. Sess. I, ch. 1 (HB 30), Item 60 A.1 (pop. 175,000-249,999 FY2027 floor $152,209)',
    },
    'va-sheriff-floor-pop-250k-plus': {
      office_types: ['sheriff'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 17_096_400, period: 'year', annual_floor_cents: 17_096_400 },
      citation:
        'Va. Code § 15.2-1609.2; 2026 Va. Acts Spec. Sess. I, ch. 1 (HB 30), Item 60 A.1 (pop. 250,000+ FY2027 floor $170,964)',
    },
  },
  IN: {
    'in-prosecuting-attorney-floor': {
      office_types: ['district-attorney'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 11010800, period: 'year', annual_floor_cents: 11010800 },
      citation:
        'Chief Justice of Indiana letter to State Budget Agency (March 5, 2024), IC 33-39-6-5, prosecuting attorney statutory floor (60% part-time minimum)',
    },
    'in-trial-judge-statutory-base-floor': {
      office_types: ['trial-judge'],
      pay: null,
      pay_max: null,
      pay_min: { amount_cents: 11050000, period: 'year', annual_floor_cents: 11050000 },
      citation: 'IC 33-38-5-6(a)',
    },
    'in-governor': {
      office_types: ['governor'],
      pay: { kind: 'salary', amount_cents: 22_102_400, period: 'year' },
      pay_max: null,
      citation:
        'IC 4-2-1-1(a) (Governor annual salary equals 100% of a Supreme Court Justice beginning January 13, 2025) and Chief Justice letter to State Budget Agency (March 5, 2024)',
    },
    'in-lieutenant-governor': {
      office_types: ['statewide-executive-other'],
      pay: { kind: 'salary', amount_cents: 19_450_112, period: 'year' },
      pay_max: null,
      citation:
        'IC 4-2-1-1.5(a)(1) (Lieutenant Governor: 88% of Supreme Court justice salary $221,024)',
    },
    'in-attorney-general': {
      office_types: ['attorney-general'],
      pay: { kind: 'salary', amount_cents: 18_344_992, period: 'year' },
      pay_max: null,
      citation:
        'IC 4-2-1-1.5(a)(2) (Attorney General: 83% of Supreme Court justice salary $221,024)',
    },
    'in-state-comptroller': {
      office_types: ['statewide-executive-other'],
      pay: { kind: 'salary', amount_cents: 14_587_584, period: 'year' },
      pay_max: null,
      citation:
        'IC 4-2-1-1.5(a)(3) (State Comptroller: 66% of Supreme Court justice salary $221,024)',
    },
    'in-treasurer-of-state': {
      office_types: ['state-treasurer'],
      pay: { kind: 'salary', amount_cents: 14_587_584, period: 'year' },
      pay_max: null,
      citation:
        'IC 4-2-1-1.5(a)(4) (Treasurer of State: 66% of Supreme Court justice salary $221,024)',
    },
    'in-secretary-of-state': {
      office_types: ['secretary-of-state'],
      pay: { kind: 'salary', amount_cents: 14_587_584, period: 'year' },
      pay_max: null,
      citation:
        'IC 4-2-1-1.5(a)(5) (Secretary of State: 66% of Supreme Court justice salary $221,024)',
    },
    'in-state-senate': {
      office_types: ['state-senate'],
      pay: { kind: 'salary', amount_cents: 3_303_234, period: 'year' },
      pay_max: null,
      citation:
        'IC 2-3-1-1(a), (c) (18% of FY2025 trial judge salary $183,513; frozen for FY2026 and FY2027 by P.L. 213-2025, SEC. 35)',
    },
    'in-state-house': {
      office_types: ['state-house'],
      pay: { kind: 'salary', amount_cents: 3_303_234, period: 'year' },
      pay_max: null,
      citation:
        'IC 2-3-1-1(a), (c) (18% of FY2025 trial judge salary $183,513; frozen for FY2026 and FY2027 by P.L. 213-2025, SEC. 35)',
    },
    'in-supreme-court-justice': {
      office_types: ['state-appellate-judge'],
      pay: { kind: 'salary', amount_cents: 22_102_400, period: 'year' },
      pay_max: null,
      pay_min: { amount_cents: 13_360_000, period: 'year', annual_floor_cents: 13_360_000 },
      citation:
        'IC 33-38-5-8(a), as adjusted under IC 33-38-5-8.1; Chief Justice of Indiana letter to State Budget Agency (March 5, 2024)',
    },
    'in-court-of-appeals-judge': {
      office_types: ['state-appellate-judge'],
      pay: { kind: 'salary', amount_cents: 21_485_200, period: 'year' },
      pay_max: null,
      pay_min: { amount_cents: 12_980_000, period: 'year', annual_floor_cents: 12_980_000 },
      citation:
        'IC 33-38-5-8(b), as adjusted under IC 33-38-5-8.1; Chief Justice of Indiana letter to State Budget Agency (March 5, 2024)',
    },
    'in-tax-court-judge': {
      office_types: ['state-appellate-judge'],
      pay: { kind: 'salary', amount_cents: 21_485_200, period: 'year' },
      pay_max: null,
      citation:
        'IC 33-26-2-5 and IC 33-38-5-8(b), as adjusted under IC 33-38-5-8.1; Chief Justice of Indiana letter to State Budget Agency (March 5, 2024)',
    },
  },
};

/** The official statute hosts each state's quotes come from. */
const HOSTS: Readonly<Record<(typeof STATES)[number], readonly string[]>> = {
  WA: ['app.leg.wa.gov', 'lawfilesext.leg.wa.gov'],
  NC: ['www.ncleg.gov'],
  TX: ['tcss.legis.texas.gov', 'www.txcourts.gov', 'www.lbb.texas.gov'],
  LA: ['legis.la.gov'],
  VA: ['law.lis.virginia.gov', 'budget.lis.virginia.gov'],
  IN: ['iga.in.gov', 'www.in.gov'],
};

function citedNodes(entry: StatutePayEntry): { source_url: string; quote: string }[] {
  return [
    entry.pay,
    entry.pay_max,
    entry.pay_min ?? null,
    entry.service_basis ?? null,
    entry.benefits?.health ?? null,
    entry.benefits?.retirement ?? null,
    entry.full_time,
    entry.hours_per_week,
  ].filter((node) => node !== null);
}

async function files(): Promise<Map<string, StatutePayFile>> {
  return loadStatutePayFiles(join(payDir(), 'statutes'), dataDir());
}

describe('the statute pay files of WA, NC, TX, LA, VA and IN', () => {
  it('each file parses and names its state', async () => {
    const loaded = await files();
    for (const state of STATES) {
      const file = loaded.get(state);
      expect(file, state).toBeDefined();
      expect(file?.state).toBe(state);
    }
  });

  it('each entry states the office types, amounts and periods of its statute', async () => {
    const loaded = await files();
    for (const state of STATES) {
      const entries = loaded.get(state)?.entries ?? [];
      const expected = EXPECTED[state];
      expect(entries.map((entry) => entry.key).sort(), state).toEqual(Object.keys(expected).sort());
      for (const entry of entries) {
        const want = expected[entry.key];
        expect(want, `${state} ${entry.key}`).toBeDefined();
        if (want === undefined) continue;
        expect(entry.office_types, entry.key).toEqual(want.office_types);
        expect(
          entry.pay === null
            ? null
            : {
                kind: entry.pay.kind,
                amount_cents: entry.pay.amount_cents,
                period: entry.pay.period,
              },
          entry.key,
        ).toEqual(want.pay);
        expect(
          entry.pay_max === null
            ? null
            : {
                amount_cents: entry.pay_max.amount_cents,
                period: entry.pay_max.period,
                annual_cap_cents: entry.pay_max.annual_cap_cents,
              },
          entry.key,
        ).toEqual(want.pay_max);
        expect(
          entry.pay_min === null || entry.pay_min === undefined
            ? null
            : {
                amount_cents: entry.pay_min.amount_cents,
                period: entry.pay_min.period,
                annual_floor_cents: entry.pay_min.annual_floor_cents,
              },
          entry.key,
        ).toEqual(want.pay_min ?? null);
        expect(
          (entry.pay ?? entry.pay_max ?? entry.pay_min ?? entry.full_time)?.citation,
          entry.key,
        ).toBe(want.citation);
        // These entries cover rates, caps, floors, and statutory full-time service only.
        expect(entry.benefits, entry.key).toBeNull();
        expect(entry.full_time?.value ?? null, entry.key).toBe(want.full_time ?? null);
        expect(entry.hours_per_week, entry.key).toBeNull();
      }
    }
  });

  it('a rate and a ceiling are never asserted for the same full set of criteria', async () => {
    const loaded = await files();
    for (const state of STATES) {
      const paid = new Set<string>();
      const capped = new Set<string>();
      for (const entry of loaded.get(state)?.entries ?? []) {
        for (const type of entry.office_types) {
          if (entry.pay !== null) paid.add(`${type}|${JSON.stringify(entry.applies_to)}`);
          if (entry.pay_max !== null) capped.add(`${type}|${JSON.stringify(entry.applies_to)}`);
        }
      }
      expect(
        [...paid].filter((key) => capped.has(key)),
        state,
      ).toEqual([]);
    }
  });

  it('every quote is cited to its state statute host and names no one', async () => {
    const loaded = await files();
    for (const state of STATES) {
      for (const entry of loaded.get(state)?.entries ?? []) {
        for (const node of citedNodes(entry)) {
          const url = new URL(node.source_url);
          expect(url.protocol, entry.key).toBe('https:');
          expect(HOSTS[state], entry.key).toContain(url.hostname);
          expect(node.quote, entry.key).not.toMatch(/\S+@\S+\.\S+/);
        }
      }
    }
  });

  it('keeps NC judicial pay on reviewed templates for FY27 and out of annual filing fee inputs', async () => {
    const path = join(defaultTemplatesDir(), 'nc.yaml');
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(path), path));
    const file = (await files()).get('NC');
    if (!file) throw new Error('missing NC schedules');
    const statute = groundedRows(file, '2026-12-01T00:00:00.000Z');
    const office: DraftOfficeForPay = {
      source_key: 'fixture',
      jurisdiction_key: 'state:NC',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'North Carolina',
      population: null,
      office_type_id: 'trial-judge',
      title: 'Judge',
      placeholder: false,
    };
    const rate = (draft: DraftOfficeForPay, date = '2026-12-01', rows = statute) =>
      officePay({
        office: draft,
        template: [],
        county: null,
        inputs: { register: [], statute: rows },
        now: new Date(date),
      });
    let district = 0;
    let superior = 0;
    for (const entry of template.statewide) {
      const amount = rate({ ...office, template_key: entry.key, office_type_id: entry.office_type })
        .columns.pay_annual_cents;
      const seatCount = entry.seats.district_count?.value ?? entry.seats.count?.value ?? 0;
      const isOrdinarySuperior =
        entry.key.startsWith('superior-court-district-') &&
        (seatCount > 1 || entry.district === null);
      if (isOrdinarySuperior) {
        expect(amount, entry.key).toBe(17_419_900);
        superior++;
      } else if (entry.key.startsWith('district-court-district-')) {
        expect(seatCount).toBeGreaterThan(1);
        expect(amount, entry.key).toBe(16_749_900);
        district++;
      } else expect(amount, entry.key).toBeNull();
    }
    expect({ district, superior }).toEqual({ district: 47, superior: 57 });
    const clerk = {
      ...office,
      jurisdiction_key: 'county:37001',
      jurisdiction_kind: 'county',
      office_type_id: 'county-row-other',
      template_key: 'clerk-of-superior-court',
    };
    const county = template.government_types.find((e) => e.kind === 'county');
    expect(county?.offices.find((e) => e.key === clerk.template_key)?.office_type).toBe(
      clerk.office_type_id,
    );
    for (const [draft, cents] of [
      [clerk, 15_444_700],
      [{ ...office, template_key: 'district-court-district-1' }, 16_749_900],
      [{ ...office, template_key: 'superior-court-district-1' }, 17_419_900],
    ] as const) {
      const joined = rate(draft, '2026-07-01');
      const proof = joined.meta['pay_annual_cents'];
      expect(joined.columns.pay_annual_cents).toBe(cents);
      expect(rate(draft, '2027-06-30').columns.pay_annual_cents).toBe(cents);
      expect(rate(draft, '2026-06-30').columns.pay_annual_cents).toBeNull();
      expect(rate(draft, '2027-07-01').columns.pay_annual_cents).toBeNull();
      expect(
        rate(
          draft,
          '2026-12-01',
          statute.map((row) => ({ ...row, grounded: {} })),
        ).columns.pay_annual_cents,
      ).toBeNull();
      expect(cachedPayInForce(proof, '2027-07-01', cents, draft.office_type_id)).toBe(false);
      expect(payForRules(cents, proof?.source_url)).toBeNull();
    }
    for (const other of [
      { ...clerk, jurisdiction_kind: 'city' },
      { ...clerk, template_key: 'clerk' },
      { ...clerk, placeholder: true },
      { ...clerk, office_type_id: 'trial-judge' },
      { ...office, template_key: 'district-court-district-10' },
      { ...office, template_key: 'superior-court-district-1-chief' },
    ])
      expect(rate(other).columns.pay_annual_cents).toBeNull();
    // The Council of State uses section 41.4 and the HTML citation.
    const governor = template.statewide.find((e) => e.key === 'governor')?.pay;
    if (!governor || !('amount_cents' in governor)) throw new Error('missing NC governor salary');
    expect(payForRules(governor.amount_cents, governor.source_url)).toBe(governor.amount_cents);

    // G.S. 147-11(a) governor codified floor and G.S. 120-3(b) General Assembly member salary.
    const govFloor = rate({ ...office, template_key: 'governor', office_type_id: 'governor' });
    expect(govFloor.columns.pay_annual_cents).toBeNull();
    expect(govFloor.columns.pay_min_annual_cents).toBe(20_307_300);
    expect(govFloor.meta['pay_min_cents']?.source_url).toBe(
      'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_147/GS_147-11.html',
    );
    for (const chamber of ['state-senate', 'state-house'] as const) {
      const member = rate({ ...office, template_key: chamber, office_type_id: chamber });
      expect(member.columns.pay_annual_cents, chamber).toBe(1_395_100);
      expect(member.meta['pay_annual_cents']?.source_url).toBe(
        'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_120/GS_120-3.html',
      );
    }
  });

  it('limits the Texas state prosecutor base to § 46.002(1) during the 2026–27 biennium', async () => {
    const path = join(defaultTemplatesDir(), 'tx', 'counties.yaml');
    const { statewide } = z
      .object({ statewide: StateTemplateSchema.shape.statewide })
      .parse(parseYaml(await readTemplateFile(path), path));
    const file = (await files()).get('TX');
    if (!file) throw new Error('missing Texas schedules');
    const statute = groundedRows(file, '2026-12-20T00:00:00.000Z');
    const draft: DraftOfficeForPay = {
      source_key: 'fixture',
      jurisdiction_key: 'state:TX',
      jurisdiction_kind: 'state',
      office_type_id: 'district-attorney',
      title: 'District attorney',
      special_district_function: null,
      unit_name: 'Texas',
      population: null,
      placeholder: false,
    };
    const rate = (template_key: string, date = '2026-12-20', rows = statute) =>
      officePay({
        office: { ...draft, template_key },
        template: [],
        county: null,
        inputs: { register: [], statute: rows },
        now: new Date(date),
      });
    const numberedAndJoint = statewide.filter((e) => e.office_type === 'district-attorney');
    expect(numberedAndJoint).toHaveLength(82);
    const unpaidByThisSchedule = [];
    for (const { key } of numberedAndJoint) {
      const joined = rate(key);
      const amount = joined.columns.pay_annual_cents;
      if (amount === null) {
        unpaidByThisSchedule.push(key);
        continue;
      }
      expect(amount, key).toBe(17_500_000);
      const proof = joined.meta['pay_annual_cents'];
      expect(proof?.quote).toContain('State prosecutors (1)');
      expect(proof?.rule_citation).toContain('state base only');
      expect(payForRules(amount, proof?.source_url)).toBeNull();
      expect(cachedPayInForce(proof, '2027-09-01', amount)).toBe(false);
    }
    expect(unpaidByThisSchedule.sort()).toEqual([
      'district-attorney-293',
      'district-attorney-harris-county',
    ]);
    for (const key of [
      'district-attorney-1',
      'district-attorney-506',
      'district-attorney-kleberg-kenedy',
    ]) {
      expect(rate(key, '2025-09-01').columns.pay_annual_cents).toBe(17_500_000);
      expect(rate(key, '2027-08-31').columns.pay_annual_cents).toBe(17_500_000);
      expect(rate(key, '2025-08-31').columns.pay_annual_cents).toBeNull();
      expect(rate(key, '2027-09-01').columns.pay_annual_cents).toBeNull();
      expect(
        rate(
          key,
          '2026-12-20',
          statute.map((row) => ({ ...row, grounded: {} })),
        ).columns.pay_annual_cents,
      ).toBeNull();
    }
    for (const other of [
      'district-attorney-3',
      'district-attorney-1-extra',
      'criminal-district-attorney-1',
      'district-judge-1',
    ])
      expect(rate(other).columns.pay_annual_cents).toBeNull();
  });

  it('requires a verified in-period schedule and a matching state and office template', async () => {
    const file = (await files()).get('TX');
    if (file === undefined) throw new Error('missing Texas schedules');
    const [row] = groundedRows(file, '2026-12-01T00:00:00.000Z').filter(
      (r) => r.key === 'district-judge-state-base',
    );
    if (row === undefined) throw new Error('missing district judge schedule');
    const base: DraftOfficeForPay = {
      source_key: 'fixture',
      jurisdiction_key: 'state:TX',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Texas',
      population: null,
      office_type_id: 'trial-judge',
      title: 'District Judge, 1st Judicial District',
      placeholder: false,
    };
    const judge = { ...base, template_key: 'district-judge-1' };
    const rate = (office: DraftOfficeForPay, date: string, schedule: StatutePayRow = row) =>
      officePay({
        office,
        template: [],
        county: null,
        inputs: { register: [], statute: [schedule] },
        now: new Date(date),
      }).columns.pay_annual_cents;
    expect(rate(judge, '2025-09-01')).toBe(17_500_000);
    expect(rate(judge, '2027-08-31')).toBe(17_500_000);
    expect(rate(judge, '2025-08-31')).toBeNull();
    expect(rate(judge, '2027-09-01')).toBeNull();
    expect(rate(judge, '2026-12-01', { ...row, grounded: {} })).toBeNull();
    for (const other of [
      base,
      { ...judge, placeholder: true },
      { ...judge, jurisdiction_key: 'state:OK' },
      { ...judge, jurisdiction_kind: 'county' },
      { ...judge, office_type_id: 'state-appellate-judge' },
      { ...judge, template_key: 'district-judge-1-extra' },
      { ...judge, template_key: 'multicounty-court-at-law-judge-1' },
    ])
      expect(rate(other, '2026-12-01')).toBeNull();
  });

  it('limits Washington judicial salaries to verified superior court places and the published period', async () => {
    const file = (await files()).get('WA');
    if (file === undefined) throw new Error('missing Washington schedules');
    const statute = groundedRows(file, '2026-12-01T00:00:00.000Z');
    function rate(template_key: string, date: string) {
      return officePay({
        office: {
          source_key: 'fixture',
          jurisdiction_key: 'state:WA',
          jurisdiction_kind: 'state',
          special_district_function: null,
          unit_name: 'Washington',
          population: null,
          office_type_id: 'trial-judge',
          template_key,
          title: 'Judge',
          placeholder: false,
        },
        template: [],
        county: null,
        inputs: { register: [], statute },
        now: new Date(date),
      }).columns.pay_annual_cents;
    }
    expect(rate('superior-court-spokane', '2026-06-30')).toBeNull();
    expect(rate('superior-court-spokane', '2026-07-01')).toBe(24_463_100);
    expect(rate('superior-court-benton-franklin', '2027-06-30')).toBe(24_463_100);
    expect(rate('superior-court-spokane', '2027-07-01')).toBeNull();
    expect(rate('district-court-judge', '2026-12-20')).toBeNull();
    expect(rate('municipal-court-judge', '2026-12-20')).toBeNull();
  });

  it('the Texas water district limit leaves out units named as authorities', async () => {
    const entry = (await files())
      .get('TX')
      ?.entries.find((row) => row.key === 'water-district-director-fees-annual-limit');
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    const office = (unit_name: string): DraftOfficeForPay => ({
      source_key: 'fixture',
      jurisdiction_key: 'census:000001',
      jurisdiction_kind: 'special_district',
      special_district_function: null,
      unit_name,
      population: null,
      office_type_id: 'water-district-board',
      title: 'Fixture Director',
      placeholder: false,
    });
    expect(
      statuteApplies(entry.applies_to, office('Fixture County Municipal Utility District 1')),
    ).toBe(true);
    expect(statuteApplies(entry.applies_to, office('Fixture River Authority'))).toBe(false);
  });
});

/** The file's entries as the pay stage writes them when every quote grounded. */
function groundedRows(file: StatutePayFile, checkedAt: string): StatutePayRow[] {
  return file.entries.map((entry) => {
    const parts: Partial<Record<StatutePart, unknown>> = {
      pay: entry.pay,
      pay_max: entry.pay_max,
      pay_min: entry.pay_min ?? null,
      service_basis: entry.service_basis ?? null,
      'benefits.health': entry.benefits?.health ?? null,
      'benefits.retirement': entry.benefits?.retirement ?? null,
      full_time: entry.full_time,
      hours_per_week: entry.hours_per_week,
    };
    const grounded: Partial<Record<StatutePart, StatuteMark>> = {};
    for (const part of STATUTE_PARTS) {
      if (parts[part] !== null) {
        grounded[part] = { grounded: true, checked_at: checkedAt, reason: 'grounded' };
      }
    }
    return StatutePayRowSchema.parse({ ...entry, state: file.state, grounded });
  });
}

describe('the Washington statute pay file on the pilot fixture', () => {
  it('without a template key a fire district gets the RCW 52.14.010 maximum only', async () => {
    const file = (await files()).get('WA');
    expect(file).toBeDefined();
    if (file === undefined) return;
    const now = new Date('2026-11-16T12:00:00.000Z');
    const units = await loadPilotUnits(
      join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wa'),
    );
    const run = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'wa.yaml'),
      rules: waRules,
      units,
      today: '2026-11-16',
      now,
    });
    const jurisdictions = new Map(units.jurisdictions.map((row) => [row.source_key, row]));
    const listing = new Map(units.listing.map((row) => [row.pid6, row]));
    const inputs = { register: [], statute: groundedRows(file, now.toISOString()) };

    const fire = run.expand.offices.filter(
      (office) => office.office_type_id === 'fire-district-board' && !office.placeholder,
    );
    expect(fire.length).toBeGreaterThan(0);
    for (const office of fire) {
      const unit = jurisdictions.get(office.jurisdiction_key);
      expect(unit, office.source_key).toBeDefined();
      if (unit === undefined) continue;
      const draft: DraftOfficeForPay = {
        source_key: office.source_key,
        jurisdiction_key: office.jurisdiction_key,
        jurisdiction_kind: unit.kind,
        special_district_function:
          listing.get(office.jurisdiction_key.slice('census:'.length))?.function_name ?? null,
        unit_name: unit.name,
        population: unit.population,
        office_type_id: office.office_type_id,
        title: office.title,
        placeholder: office.placeholder,
      };
      const joined = officePay({ office: draft, template: [], county: null, inputs, now });
      expect(joined.columns, office.source_key).toEqual({
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_annual_cents: null,
        pay_max_cents: 16100,
        pay_max_period: 'day',
        pay_max_annual_cents: null,
        benefits: null,
        full_time: null,
        hours_per_week: null,
      });
      expect(joined.meta['pay_max_cents']?.source_url, office.source_key).toBe(
        'https://lawfilesext.leg.wa.gov/law/WSR/2023/24/23-23-158.htm',
      );
      expect(joined.conflicts, office.source_key).toEqual([]);
    }
  }, 120_000);
});
