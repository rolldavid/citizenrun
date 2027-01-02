// Missouri statutory county officer base salaries for terms beginning after August 28, 2026
// (new terms starting January 2027) under RSMo §§ 49.082, 50.334, 51.281, 52.269, 54.261, 55.091
// and the Missouri State Tax Commission 2025 Table III assessed county valuations.
//
// Notes and statutory caveats:
// - Applies to non-first-class, non-charter Missouri counties (95 counties) for officers taking
//   new terms elected in November 2026 (terms starting after August 28, 2026).
// - $2,000 of the statutory schedule depends on completing required yearly training.
// - The county salary commission may set compensation higher than the statutory base; therefore
//   these amounts are emitted as statutory base floors (`pay_min_*`) so any actual county rate wins.
import { FieldMetaRowSchema } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';

export const MO_BASE_EFFECTIVE_FROM = '2026-08-28';

export type MoCountyBaseRole =
  | 'presiding_commissioner'
  | 'county_clerk'
  | 'recorder_of_deeds'
  | 'collector_of_revenue'
  | 'treasurer'
  | 'auditor';

export type MoValuationStep = readonly [
  minValuation: number,
  maxValuation: number,
  officerBaseDollars: number,
  presidingCommissionerDollars: number,
];

/**
 * Missouri 2026 statutory 16-step assessed valuation base salary table for non-first-class /
 * non-charter counties (terms starting after August 28, 2026). Presiding commissioner includes
 * the statutory $2,000 presiding officer differential under RSMo § 49.082.
 */
export const MO_2027_VALUATION_STEPS: readonly MoValuationStep[] = Object.freeze([
  [0, 59_999_999, 36_100, 25_800],
  [60_000_000, 99_999_999, 39_100, 27_800],
  [100_000_000, 149_999_999, 42_100, 29_800],
  [150_000_000, 199_999_999, 45_100, 31_800],
  [200_000_000, 249_999_999, 48_100, 33_700],
  [250_000_000, 299_999_999, 51_100, 35_700],
  [300_000_000, 349_999_999, 54_100, 37_700],
  [350_000_000, 399_999_999, 57_100, 39_700],
  [400_000_000, 449_999_999, 60_100, 41_700],
  [450_000_000, 499_999_999, 63_100, 43_600],
  [500_000_000, 549_999_999, 66_100, 45_600],
  [550_000_000, 599_999_999, 69_100, 47_600],
  [600_000_000, 999_999_999, 72_100, 49_600],
  [1_000_000_000, 1_499_999_999, 75_100, 51_600],
  [1_500_000_000, 1_999_999_999, 78_100, 53_600],
  [2_000_000_000, Number.MAX_SAFE_INTEGER, 81_100, 55_600],
]);

/** Official 2025 Missouri State Tax Commission Table III county assessed valuations (non-first-class / non-charter). */
export const MO_2025_COUNTY_VALUATIONS: ReadonlyMap<string, number> = new Map<string, number>([
  ['adair county', 558_381_056],
  ['andrew county', 375_057_829],
  ['atchison county', 241_648_721],
  ['audrain county', 545_717_745],
  ['barry county', 706_805_135],
  ['barton county', 272_375_921],
  ['bates county', 332_419_459],
  ['benton county', 393_999_658],
  ['bollinger county', 194_763_224],
  ['butler county', 794_815_399],
  ['caldwell county', 217_898_377],
  ['carroll county', 287_187_646],
  ['carter county', 98_407_339],
  ['cedar county', 250_618_928],
  ['chariton county', 297_408_500],
  ['clark county', 152_201_999],
  ['clinton county', 429_840_578],
  ['cooper county', 341_493_701],
  ['crawford county', 399_621_699],
  ['dade county', 173_433_169],
  ['dallas county', 255_686_328],
  ['daviess county', 194_885_189],
  ['dekalb county', 252_018_235],
  ['dent county', 215_148_719],
  ['douglas county', 217_407_350],
  ['dunklin county', 346_448_027],
  ['gasconade county', 318_950_214],
  ['gentry county', 139_321_585],
  ['grundy county', 158_003_187],
  ['harrison county', 159_126_919],
  ['henry county', 567_291_431],
  ['hickory county', 172_743_182],
  ['holt county', 178_589_328],
  ['howard county', 167_160_450],
  ['howell county', 642_358_121],
  ['iron county', 237_215_015],
  ['johnson county', 909_165_579],
  ['knox county', 129_716_042],
  ['laclede county', 602_441_379],
  ['lafayette county', 626_193_017],
  ['lawrence county', 696_935_999],
  ['lewis county', 183_805_931],
  ['lincoln county', 1_313_615_839],
  ['linn county', 205_821_339],
  ['livingston county', 251_139_646],
  ['macon county', 312_181_304],
  ['madison county', 163_122_287],
  ['maries county', 191_379_680],
  ['marion county', 627_052_128],
  ['mcdonald county', 347_455_392],
  ['mercer county', 96_847_438],
  ['miller county', 612_315_183],
  ['mississippi county', 200_703_382],
  ['moniteau county', 279_578_628],
  ['monroe county', 190_647_262],
  ['montgomery county', 315_185_563],
  ['morgan county', 695_280_538],
  ['new madrid county', 527_988_434],
  ['newton county', 1_190_984_012],
  ['nodaway county', 471_099_281],
  ['oregon county', 132_723_459],
  ['osage county', 320_300_714],
  ['ozark county', 158_523_102],
  ['pemiscot county', 220_575_279],
  ['perry county', 509_537_815],
  ['pettis county', 798_637_962],
  ['phelps county', 799_277_751],
  ['pike county', 388_522_387],
  ['polk county', 496_934_873],
  ['pulaski county', 670_134_674],
  ['putnam county', 122_853_996],
  ['ralls county', 309_187_147],
  ['randolph county', 613_085_373],
  ['ray county', 475_753_390],
  ['reynolds county', 188_682_832],
  ['ripley county', 135_388_001],
  ['saline county', 537_101_720],
  ['schuyler county', 129_367_369],
  ['scotland county', 103_797_647],
  ['scott county', 651_063_456],
  ['shannon county', 110_573_432],
  ['shelby county', 165_434_443],
  ['st. clair county', 163_080_890],
  ['ste. genevieve county', 1_080_926_547],
  ['stoddard county', 650_083_990],
  ['stone county', 958_446_299],
  ['sullivan county', 116_190_186],
  ['texas county', 332_008_045],
  ['vernon county', 345_902_038],
  ['warren county', 940_515_273],
  ['washington county', 359_825_678],
  ['wayne county', 180_708_807],
  ['webster county', 658_327_124],
  ['worth county', 43_007_365],
  ['wright county', 282_575_622],
]);

const ROLE_STATUTES: Readonly<
  Record<MoCountyBaseRole, { readonly section: string; readonly url: string }>
> = {
  presiding_commissioner: {
    section: 'RSMo 49.082',
    url: 'https://revisor.mo.gov/main/OneSection.aspx?section=49.082',
  },
  recorder_of_deeds: {
    section: 'RSMo 50.334',
    url: 'https://revisor.mo.gov/main/OneSection.aspx?section=50.334',
  },
  county_clerk: {
    section: 'RSMo 51.281',
    url: 'https://revisor.mo.gov/main/OneSection.aspx?section=51.281',
  },
  collector_of_revenue: {
    section: 'RSMo 52.269',
    url: 'https://revisor.mo.gov/main/OneSection.aspx?section=52.269',
  },
  treasurer: {
    section: 'RSMo 54.261',
    url: 'https://revisor.mo.gov/main/OneSection.aspx?section=54.261',
  },
  auditor: {
    section: 'RSMo 55.091',
    url: 'https://revisor.mo.gov/main/OneSection.aspx?section=55.091',
  },
};

/** Classifies a Missouri county office eligible for the 2027 statutory base salary schedule. */
export function classifyMoCountyBaseRole(
  officeTypeId: string,
  title: string,
): MoCountyBaseRole | null {
  const lower = title.toLowerCase();
  if (/\bpresiding\s+commissioner\b/u.test(lower)) return 'presiding_commissioner';
  if (
    officeTypeId === 'county-clerk' ||
    /\bclerk\s+of\s+the\s+county\s+commission\b/u.test(lower)
  ) {
    return 'county_clerk';
  }
  if (/\brecorder\s+of\s+deeds\b/u.test(lower)) return 'recorder_of_deeds';
  if (/\bcollector\s+of\s+revenue\b/u.test(lower)) return 'collector_of_revenue';
  if (officeTypeId === 'county-treasurer' || /\bcounty\s+treasurer\b/u.test(lower)) {
    return 'treasurer';
  }
  if (officeTypeId === 'county-row-other' && /\bauditor\b/u.test(lower)) {
    return 'auditor';
  }
  return null;
}

/** Looks up the statutory 2027 annual base salary in whole dollars for a county valuation and role. */
export function moCountyBaseDollars(valuation: number, role: MoCountyBaseRole): number | null {
  if (!Number.isFinite(valuation) || valuation < 0) return null;
  const step = MO_2027_VALUATION_STEPS.find(([min, max]) => valuation >= min && valuation <= max);
  if (step === undefined) return null;
  return role === 'presiding_commissioner' ? step[3] : step[2];
}

export type MoCountyBaseResult = {
  readonly role: MoCountyBaseRole;
  readonly valuation: number;
  readonly amount_cents: number;
  readonly period: 'year';
  readonly annual_floor_cents: number;
  readonly meta: FieldMetaRow;
};

/**
 * Computes the Missouri 2027 statutory base salary (`pay_min_*`) for an eligible non-first-class /
 * non-charter county office whose new term starts after August 28, 2026.
 */
export function moCountyBasePay(
  office: {
    readonly state?: string;
    readonly jurisdiction_kind: string;
    readonly unit_name: string;
    readonly office_type_id: string;
    readonly title: string;
    readonly placeholder: boolean;
  },
  now: Date,
): MoCountyBaseResult | null {
  if (office.placeholder || office.state !== 'MO' || office.jurisdiction_kind !== 'county') {
    return null;
  }
  const today = now.toISOString().slice(0, 10);
  if (today < MO_BASE_EFFECTIVE_FROM) return null;

  const role = classifyMoCountyBaseRole(office.office_type_id, office.title);
  if (role === null) return null;

  const valuation = MO_2025_COUNTY_VALUATIONS.get(office.unit_name.trim().toLowerCase());
  if (valuation === undefined) return null;

  const dollars = moCountyBaseDollars(valuation, role);
  if (dollars === null) return null;

  const amountCents = dollars * 100;
  const statute = ROLE_STATUTES[role];
  const presidingNote =
    role === 'presiding_commissioner'
      ? ' (includes $2,000 presiding commissioner differential)'
      : '';

  return {
    role,
    valuation,
    amount_cents: amountCents,
    period: 'year',
    annual_floor_cents: amountCents,
    meta: FieldMetaRowSchema.parse({
      source_url: statute.url,
      quote: `${statute.section} base salary by law ($${dollars.toLocaleString('en-US')}/year${presidingNote}, 2025 assessed valuation $${valuation.toLocaleString('en-US')}) for terms beginning after August 28, 2026; $2,000 depends on yearly training and the county salary commission may pay more.`,
      confidence: 'medium',
      checked_at: now.toISOString(),
      rule_citation: `${statute.section} and State Tax Commission 2025 Table III`,
    }),
  };
}
