// New Jersey Election Law Enforcement Commission (ELEC) finance register cycle reader.
//
// Reads public candidate-entity CSV extracts from ELEC's public search portal
// (`www.njelecefilesearch.com/api/VWEntity/DownloadDataCSV`) across a four-year regular election
// window, dropping all personal candidate names at parse and retaining only office, location,
// election year, and election type. Derives election cycles and term-end dates for:
//   - All 71 New Jersey statutory county officers (21 clerks, 21 surrogates, 21 sheriffs,
//     5 county executives, 3 registers of deeds), inferring a five-year office with no contest in
//     the four-year window from the preceding year (e.g. 2022 -> 2027).
//   - Directly elected New Jersey mayors (regular GENERAL and MUNICIPAL - MAY contests), holding
//     multi-county ambiguous townships and places with multiple contest years in the window, and
//     honoring the City of Salem's three-year mayoral term.
import { Readable } from 'node:stream';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../../stages/shared/office-ref.ts';
import {
  NJ_ENTITY_CSV_URL,
  NJ_FILE_HOST,
  NJ_MAX_BYTES,
  NJ_SEARCH_PAGE,
  NJ_STATE_CODE,
  NJ_URL_MAX_BYTES,
  columnsOf,
  readNjCsv,
} from '../states/nj-elec.ts';
import type { Columns, CsvCounts } from '../states/nj-elec.ts';

/** Bucket key storing the zero-PII NJ ELEC cycle register for Stage 4 and local roster reads. */
export const NJ_ELEC_CYCLES_STATE_KEY = 'pipeline-state/local-cycles/nj-elec.json';

const ENTITY_COLUMNS = ['OFFICE', 'LOCATION', 'ELECTIONYEAR', 'ELECTIONTYPE'] as const;

export const NJ_COUNTIES = [
  'Atlantic',
  'Bergen',
  'Burlington',
  'Camden',
  'Cape May',
  'Cumberland',
  'Essex',
  'Gloucester',
  'Hudson',
  'Hunterdon',
  'Mercer',
  'Middlesex',
  'Monmouth',
  'Morris',
  'Ocean',
  'Passaic',
  'Salem',
  'Somerset',
  'Sussex',
  'Union',
  'Warren',
] as const;

const NJ_COUNTY_SET: ReadonlyMap<string, string> = new Map(
  NJ_COUNTIES.map((county) => [county.toLowerCase(), county]),
);

const NJ_EXECUTIVE_COUNTIES: readonly string[] = [
  'Atlantic',
  'Bergen',
  'Essex',
  'Hudson',
  'Mercer',
];
const NJ_REGISTRAR_COUNTIES: readonly string[] = ['Essex', 'Hudson', 'Passaic'];

export type NjCountyOfficeKind = 'clerk' | 'surrogate' | 'sheriff' | 'executive' | 'registrar';

export type NjCountyOfficerSpec = {
  readonly kind: NjCountyOfficeKind;
  readonly elecOffice: string;
  readonly officeTypeId: string;
  readonly templateKeyPrefix: string;
  readonly termYears: number;
  readonly counties: readonly string[];
};

/** The five elected NJ county officer types (71 total offices across 21 counties). */
export const NJ_COUNTY_OFFICER_SPECS: readonly NjCountyOfficerSpec[] = [
  {
    kind: 'clerk',
    elecOffice: 'COUNTY CLERK',
    officeTypeId: 'county-clerk',
    templateKeyPrefix: 'county-clerk',
    termYears: 5,
    counties: NJ_COUNTIES,
  },
  {
    kind: 'surrogate',
    elecOffice: 'COUNTY SURROGATE',
    officeTypeId: 'county-row-other',
    templateKeyPrefix: 'county-surrogate',
    termYears: 5,
    counties: NJ_COUNTIES,
  },
  {
    kind: 'sheriff',
    elecOffice: 'COUNTY SHERIFF',
    officeTypeId: 'sheriff',
    templateKeyPrefix: 'county-sheriff',
    termYears: 3,
    counties: NJ_COUNTIES,
  },
  {
    kind: 'executive',
    elecOffice: 'COUNTY EXECUTIVE',
    officeTypeId: 'county-executive',
    templateKeyPrefix: 'county-executive-',
    termYears: 4,
    counties: NJ_EXECUTIVE_COUNTIES,
  },
  {
    kind: 'registrar',
    elecOffice: 'COUNTY REGISTRAR OF DEEDS',
    officeTypeId: 'county-row-other',
    templateKeyPrefix: 'county-registrar-of-deeds-',
    termYears: 5,
    counties: NJ_REGISTRAR_COUNTIES,
  },
];

const COUNTY_SPEC_BY_ELEC: ReadonlyMap<string, NjCountyOfficerSpec> = new Map(
  NJ_COUNTY_OFFICER_SPECS.map((spec) => [spec.elecOffice, spec]),
);

/**
 * Twelve NJ township names shared across multiple counties. Because ELEC entity rows omit the
 * county column, these locations must always be held rather than assigned to any single county.
 */
export const NJ_AMBIGUOUS_TOWNSHIP_NAMES: ReadonlySet<string> = new Set([
  'fairfield township',
  'franklin township',
  'greenwich township',
  'hamilton township',
  'hopewell township',
  'lawrence township',
  'mansfield township',
  'monroe township',
  'ocean township',
  'springfield township',
  'union township',
  'washington township',
]);

/** Municipalities whose mayor serves a three-year statutory/charter term rather than four years. */
export const NJ_THREE_YEAR_MAYOR_CITIES: ReadonlySet<string> = new Set(['salem city']);

/**
 * New Jersey boroughs where the governing body selects the mayor from among council members
 * rather than voters electing a separate mayor directly.
 */
export const NJ_COUNCIL_SELECTED_MAYOR_BOROUGHS: ReadonlySet<string> = new Set([
  'allenhurst borough',
  'audubon borough',
  'avon-by-the-sea borough',
  'beach haven borough',
  'cape may point borough',
  'collingswood borough',
  'deal borough',
  'fair lawn borough',
  'haddonfield borough',
  'harvey cedars borough',
  'keansburg borough',
  'lodi borough',
  'longport borough',
  'medford lakes borough',
  'monmouth beach borough',
  'mount ephraim borough',
  'mountain lakes borough',
  'ringwood borough',
  'tavistock borough',
  'teterboro borough',
  'west cape may borough',
  'west wildwood borough',
]);

export type NjRegularElectionType = 'GENERAL' | 'MUNICIPAL - MAY';

/** Minimal zero-PII record extracted from an NJ ELEC entity CSV row. */
export type NjElecEntityRecord = {
  readonly office: string;
  readonly location: string;
  readonly year: number;
  readonly electionType: string;
};

export const NjElecCountyCycleEntrySchema = z.strictObject({
  county: z.string().min(1).max(80),
  kind: z.enum(['clerk', 'surrogate', 'sheriff', 'executive', 'registrar']),
  elec_office: z.string().min(1).max(80),
  term_years: z.int().min(1).max(15),
  status: z.enum(['dated', 'held']),
  last_election_year: z.int().min(1900).max(2200).nullable(),
  next_election_year: z.int().min(1900).max(2200).nullable(),
  contest_years: z.array(z.int().min(1900).max(2200)),
  inferred_from_absent_window: z.boolean(),
  hold_reason: z.enum(['multiple_contest_years', 'no_contest_in_window']).nullable(),
});
export type NjElecCountyCycleEntry = z.infer<typeof NjElecCountyCycleEntrySchema>;

export const NjElecMayorCycleEntrySchema = z.strictObject({
  location: z.string().min(1).max(160),
  exact_key: z.string().min(1).max(160),
  stem_key: z.string().min(1).max(160),
  term_years: z.int().min(1).max(15),
  status: z.enum(['dated', 'held']),
  election_type: z.enum(['GENERAL', 'MUNICIPAL - MAY']).nullable(),
  last_election_year: z.int().min(1900).max(2200).nullable(),
  next_election_year: z.int().min(1900).max(2200).nullable(),
  contest_years: z.array(z.int().min(1900).max(2200)),
  hold_reason: z
    .enum(['ambiguous_multi_county', 'multiple_contest_years', 'multiple_election_types'])
    .nullable(),
});
export type NjElecMayorCycleEntry = z.infer<typeof NjElecMayorCycleEntrySchema>;

export const NjElecCouncilCycleEntrySchema = z.strictObject({
  location: z.string().min(1).max(160),
  exact_key: z.string().min(1).max(160),
  stem_key: z.string().min(1).max(160),
  term_years: z.int().min(1).max(15),
  status: z.enum(['dated', 'held']),
  election_type: z.enum(['GENERAL', 'MUNICIPAL - MAY']).nullable(),
  last_election_year: z.int().min(1900).max(2200).nullable(),
  next_election_year: z.int().min(1900).max(2200).nullable(),
  contest_years: z.array(z.int().min(1900).max(2200)),
  hold_reason: z
    .enum([
      'ambiguous_multi_county',
      'multiple_classes',
      'multiple_election_types',
      'too_few_filers',
    ])
    .nullable(),
});
export type NjElecCouncilCycleEntry = z.infer<typeof NjElecCouncilCycleEntrySchema>;

export const NjElecCycleRegisterSchema = z.strictObject({
  schema_version: z.literal(1),
  window_years: z.array(z.int().min(2000).max(2200)).min(4).max(10),
  read_on: IsoDateSchema,
  checked_at: IsoInstantSchema,
  county_officers: z.array(NjElecCountyCycleEntrySchema),
  mayors: z.array(NjElecMayorCycleEntrySchema),
  councils: z.array(NjElecCouncilCycleEntrySchema).optional().default([]),
});
export type NjElecCycleRegister = z.infer<typeof NjElecCycleRegisterSchema>;

export type NjMayorTermResolution =
  | {
      readonly kind: 'dated';
      readonly termEnd: string;
      readonly electionYear: number;
      readonly electionType: NjRegularElectionType;
      readonly nextElectionYear: number;
      readonly matchesDca: boolean;
      readonly location: string;
    }
  | {
      readonly kind: 'unknown';
      readonly reason:
        | 'not_in_register'
        | 'ambiguous_multi_county'
        | 'multiple_contest_years'
        | 'multiple_election_types'
        | 'ambiguous_match';
    };

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Returns the four consecutive regular election years ending with the most recently completed
 * November general election relative to `today` (e.g. `[2023, 2024, 2025, 2026]` on
 * `2026-12-26` and `2027-01-01`).
 */
export function njElecCycleWindow(today: string): readonly [number, number, number, number] {
  const year = Number(today.slice(0, 4));
  const lastCompleted = today >= novemberElectionDay(year) ? year : year - 1;
  return [lastCompleted - 3, lastCompleted - 2, lastCompleted - 1, lastCompleted];
}

/**
 * Parses an ELEC county location string into canonical `<County> County` form.
 * Strictly requires the word `county` so municipal namesakes never match a county office.
 */
export function normalizeNjCountyLocation(location: string): string | null {
  const cleaned = oneSpace(location);
  const match = /^([A-Za-z][A-Za-z ]+?)\s+county$/iu.exec(cleaned);
  if (match?.[1] === undefined) return null;
  const canonical = NJ_COUNTY_SET.get(match[1].toLowerCase());
  return canonical === undefined ? null : `${canonical} County`;
}

/**
 * Normalizes a municipality name while preserving its municipal kind word (borough, city, town,
 * township, village) and never stripping the word `county`.
 */
export function normalizeNjMunicipalityExact(name: string): string {
  const withoutParens = name.replace(/\s*\([^)]*\)\s*/gu, ' ');
  const cleaned = withoutParens
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return cleaned;
}

/**
 * Normalizes a municipality name to its place stem by removing only trailing municipal-kind words
 * (`borough`, `township`, `town`, `city`, `village`) and leading `city of`. Explicitly returns
 * empty string whenever the word `county` is present so county names are never conflated with
 * municipal names.
 */
export function normalizeNjMunicipalityStem(name: string): string {
  const exact = normalizeNjMunicipalityExact(name);
  if (exact === '' || /\bcounty\b/u.test(exact)) return '';
  const withoutPrefix = exact.replace(/^city of\s+/u, '');
  const withoutSuffix = withoutPrefix.replace(
    /(?:\s+(?:borough|township|town|city|village))+$/u,
    '',
  );
  return withoutSuffix.trim();
}

/** True when a municipality name is one of the 12 multi-county ambiguous NJ townships. */
export function isAmbiguousNjTownship(name: string): boolean {
  const exact = normalizeNjMunicipalityExact(name);
  return NJ_AMBIGUOUS_TOWNSHIP_NAMES.has(exact);
}

/** Statutory/charter term length for a New Jersey mayor (3 years in Salem City, else default 4). */
export function njMayorTermYears(municipalityName: string, defaultTermYears = 4): number {
  const exact = normalizeNjMunicipalityExact(municipalityName);
  const normalized = exact === 'salem city city' ? 'salem city' : exact;
  return NJ_THREE_YEAR_MAYOR_CITIES.has(normalized) ? 3 : defaultTermYears;
}

/**
 * Parses an NJ ELEC entity CSV string into zero-PII records containing only office, location,
 * election year, and election type. Malformed rows whose column width differs from the header
 * are skipped and counted.
 */
export async function parseNjElecEntityCsv(
  csvText: string,
): Promise<{ readonly records: readonly NjElecEntityRecord[]; readonly malformed: number } | null> {
  const records: NjElecEntityRecord[] = [];
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  let cols: Columns | null = null;
  const missing = await readNjCsv(
    Readable.from([Buffer.from(csvText, 'utf8')]),
    counts,
    (header) => {
      cols = columnsOf(header, ENTITY_COLUMNS);
      return cols.missing;
    },
    (record) => {
      if (cols === null) return;
      const office = oneSpace(record[cols.at('OFFICE')] ?? '').toUpperCase();
      const location = oneSpace(record[cols.at('LOCATION')] ?? '').toUpperCase();
      const year = Number((record[cols.at('ELECTIONYEAR')] ?? '').trim());
      const electionType = oneSpace(record[cols.at('ELECTIONTYPE')] ?? '').toUpperCase();
      if (office === '' || location === '' || !Number.isInteger(year) || electionType === '') {
        return;
      }
      records.push({ office, location, year, electionType });
    },
  );
  if (missing !== null) return null;
  return { records, malformed: counts.malformed + counts.csvErrors };
}

/**
 * Derives election cycles for all 71 NJ county officers, directly elected mayors, and single-class
 * four-year municipal councils (`MUNICIPAL OFFICE`) from ELEC entity records over `windowYears`.
 */
export function deriveNjElecCycles(input: {
  readonly records: readonly NjElecEntityRecord[];
  readonly windowYears: readonly number[];
  readonly readOn: string;
  readonly checkedAt: string;
}): NjElecCycleRegister {
  const windowSet = new Set<number>(input.windowYears);
  const windowStart = Math.min(...input.windowYears);

  // 1. Collect county officer GENERAL election years inside the window.
  const countyYears = new Map<string, Set<number>>();
  // 2. Collect mayor regular election years & types inside the window.
  const mayorObs = new Map<
    string,
    {
      readonly rawLocation: string;
      readonly years: Set<number>;
      readonly types: Set<NjRegularElectionType>;
    }
  >();
  // 3. Collect municipal council (`MUNICIPAL OFFICE`) filer counts by (electionType, year).
  const councilObs = new Map<
    string,
    {
      readonly rawLocation: string;
      readonly counts: Map<string, { type: NjRegularElectionType; year: number; count: number }>;
    }
  >();

  for (const record of input.records) {
    if (!windowSet.has(record.year)) continue;

    const countySpec = COUNTY_SPEC_BY_ELEC.get(record.office);
    if (countySpec !== undefined && record.electionType === 'GENERAL') {
      const county = normalizeNjCountyLocation(record.location);
      if (county !== null) {
        const key = `${county}|${countySpec.kind}`;
        const set = countyYears.get(key) ?? new Set<number>();
        set.add(record.year);
        countyYears.set(key, set);
      }
      continue;
    }

    if (
      record.office === 'MAYOR' &&
      (record.electionType === 'GENERAL' || record.electionType === 'MUNICIPAL - MAY')
    ) {
      const exactKey = normalizeNjMunicipalityExact(record.location);
      if (exactKey === '' || /\bcounty\b/u.test(exactKey)) continue;
      const existing = mayorObs.get(exactKey) ?? {
        rawLocation: record.location,
        years: new Set<number>(),
        types: new Set<NjRegularElectionType>(),
      };
      existing.years.add(record.year);
      existing.types.add(record.electionType);
      mayorObs.set(exactKey, existing);
      continue;
    }

    if (
      record.office === 'MUNICIPAL OFFICE' &&
      (record.electionType === 'GENERAL' || record.electionType === 'MUNICIPAL - MAY')
    ) {
      const exactKey = normalizeNjMunicipalityExact(record.location);
      if (exactKey === '' || /\bcounty\b/u.test(exactKey)) continue;
      const existing = councilObs.get(exactKey) ?? {
        rawLocation: record.location,
        counts: new Map<string, { type: NjRegularElectionType; year: number; count: number }>(),
      };
      const pairKey = `${record.electionType}|${String(record.year)}`;
      const bucket = existing.counts.get(pairKey) ?? {
        type: record.electionType,
        year: record.year,
        count: 0,
      };
      bucket.count += 1;
      existing.counts.set(pairKey, bucket);
      councilObs.set(exactKey, existing);
    }
  }

  // Evaluate all 71 statutory NJ county officers.
  const countyOfficers: NjElecCountyCycleEntry[] = [];
  for (const spec of NJ_COUNTY_OFFICER_SPECS) {
    for (const shortCounty of spec.counties) {
      const county = `${shortCounty} County`;
      const years = [...(countyYears.get(`${county}|${spec.kind}`) ?? [])].sort((a, b) => a - b);
      if (years.length === 0) {
        if (spec.termYears === 5) {
          const inferredLast = windowStart - 1;
          countyOfficers.push({
            county,
            kind: spec.kind,
            elec_office: spec.elecOffice,
            term_years: spec.termYears,
            status: 'dated',
            last_election_year: inferredLast,
            next_election_year: inferredLast + spec.termYears,
            contest_years: [],
            inferred_from_absent_window: true,
            hold_reason: null,
          });
        } else {
          countyOfficers.push({
            county,
            kind: spec.kind,
            elec_office: spec.elecOffice,
            term_years: spec.termYears,
            status: 'held',
            last_election_year: null,
            next_election_year: null,
            contest_years: [],
            inferred_from_absent_window: false,
            hold_reason: 'no_contest_in_window',
          });
        }
        continue;
      }

      const newest = years[years.length - 1] ?? 0;
      const consistentWithTerm = years.every((y) => (newest - y) % spec.termYears === 0);
      if (consistentWithTerm) {
        countyOfficers.push({
          county,
          kind: spec.kind,
          elec_office: spec.elecOffice,
          term_years: spec.termYears,
          status: 'dated',
          last_election_year: newest,
          next_election_year: newest + spec.termYears,
          contest_years: years,
          inferred_from_absent_window: false,
          hold_reason: null,
        });
      } else {
        countyOfficers.push({
          county,
          kind: spec.kind,
          elec_office: spec.elecOffice,
          term_years: spec.termYears,
          status: 'held',
          last_election_year: null,
          next_election_year: null,
          contest_years: years,
          inferred_from_absent_window: false,
          hold_reason: 'multiple_contest_years',
        });
      }
    }
  }
  countyOfficers.sort((a, b) => byteOrder(a.county, b.county) || byteOrder(a.kind, b.kind));

  // Evaluate mayors across all observed NJ municipalities.
  const mayors: NjElecMayorCycleEntry[] = [];
  for (const [exactKey, obs] of mayorObs.entries()) {
    const stemKey = normalizeNjMunicipalityStem(obs.rawLocation);
    if (stemKey === '') continue;
    const years = [...obs.years].sort((a, b) => a - b);
    const types = [...obs.types];
    const termYears = njMayorTermYears(obs.rawLocation);

    if (NJ_AMBIGUOUS_TOWNSHIP_NAMES.has(exactKey)) {
      mayors.push({
        location: obs.rawLocation,
        exact_key: exactKey,
        stem_key: stemKey,
        term_years: termYears,
        status: 'held',
        election_type: null,
        last_election_year: null,
        next_election_year: null,
        contest_years: years,
        hold_reason: 'ambiguous_multi_county',
      });
      continue;
    }
    if (years.length !== 1) {
      mayors.push({
        location: obs.rawLocation,
        exact_key: exactKey,
        stem_key: stemKey,
        term_years: termYears,
        status: 'held',
        election_type: null,
        last_election_year: null,
        next_election_year: null,
        contest_years: years,
        hold_reason: 'multiple_contest_years',
      });
      continue;
    }
    if (types.length !== 1 || types[0] === undefined) {
      mayors.push({
        location: obs.rawLocation,
        exact_key: exactKey,
        stem_key: stemKey,
        term_years: termYears,
        status: 'held',
        election_type: null,
        last_election_year: null,
        next_election_year: null,
        contest_years: years,
        hold_reason: 'multiple_election_types',
      });
      continue;
    }
    const lastYear = years[0] ?? 0;
    mayors.push({
      location: obs.rawLocation,
      exact_key: exactKey,
      stem_key: stemKey,
      term_years: termYears,
      status: 'dated',
      election_type: types[0],
      last_election_year: lastYear,
      next_election_year: lastYear + termYears,
      contest_years: years,
      hold_reason: null,
    });
  }
  mayors.sort((a, b) => byteOrder(a.exact_key, b.exact_key));

  // Evaluate municipal councils (`MUNICIPAL OFFICE`): date ONLY single-class four-year whole-board
  // councils after dropping stray minor unexpired-term classes and comparing May vs November.
  const councils: NjElecCouncilCycleEntry[] = [];
  for (const [exactKey, obs] of councilObs.entries()) {
    const stemKey = normalizeNjMunicipalityStem(obs.rawLocation);
    if (stemKey === '') continue;
    const allBuckets = [...obs.counts.values()];
    const allYears = [...new Set(allBuckets.map((b) => b.year))].sort((a, b) => a - b);
    if (NJ_AMBIGUOUS_TOWNSHIP_NAMES.has(exactKey)) {
      councils.push({
        location: obs.rawLocation,
        exact_key: exactKey,
        stem_key: stemKey,
        term_years: 4,
        status: 'held',
        election_type: null,
        last_election_year: null,
        next_election_year: null,
        contest_years: allYears,
        hold_reason: 'ambiguous_multi_county',
      });
      continue;
    }
    const maxCount = Math.max(...allBuckets.map((b) => b.count));
    // Drop stray off-year unexpired-term classes with tiny filer counts (<=2 filers and <=25% of
    // the main class when the main class has >=4 filers) so Trenton/Clifton whole-board councils
    // are not misread as two-class boards.
    const majorBuckets = allBuckets.filter(
      (b) => !(maxCount >= 4 && b.count <= 2 && b.count * 4 <= maxCount),
    );
    const remainingTypes = [...new Set(majorBuckets.map((b) => b.type))];
    const remainingYears = [...new Set(majorBuckets.map((b) => b.year))].sort((a, b) => a - b);
    if (remainingTypes.length !== 1 || remainingTypes[0] === undefined) {
      councils.push({
        location: obs.rawLocation,
        exact_key: exactKey,
        stem_key: stemKey,
        term_years: 4,
        status: 'held',
        election_type: null,
        last_election_year: null,
        next_election_year: null,
        contest_years: remainingYears,
        hold_reason: 'multiple_election_types',
      });
      continue;
    }
    const classes = new Set(remainingYears.map((y) => y % 4));
    if (classes.size !== 1) {
      councils.push({
        location: obs.rawLocation,
        exact_key: exactKey,
        stem_key: stemKey,
        term_years: 4,
        status: 'held',
        election_type: null,
        last_election_year: null,
        next_election_year: null,
        contest_years: remainingYears,
        hold_reason: 'multiple_classes',
      });
      continue;
    }
    const lastYear = remainingYears[remainingYears.length - 1] ?? 0;
    const lastYearCount = majorBuckets
      .filter((b) => b.year === lastYear)
      .reduce((sum, b) => sum + b.count, 0);
    if (lastYearCount < 2) {
      councils.push({
        location: obs.rawLocation,
        exact_key: exactKey,
        stem_key: stemKey,
        term_years: 4,
        status: 'held',
        election_type: null,
        last_election_year: null,
        next_election_year: null,
        contest_years: remainingYears,
        hold_reason: 'too_few_filers',
      });
      continue;
    }
    councils.push({
      location: obs.rawLocation,
      exact_key: exactKey,
      stem_key: stemKey,
      term_years: 4,
      status: 'dated',
      election_type: remainingTypes[0],
      last_election_year: lastYear,
      next_election_year: lastYear + 4,
      contest_years: remainingYears,
      hold_reason: null,
    });
  }
  councils.sort((a, b) => byteOrder(a.exact_key, b.exact_key));

  return {
    schema_version: 1,
    window_years: [...input.windowYears],
    read_on: input.readOn,
    checked_at: input.checkedAt,
    county_officers: countyOfficers,
    mayors,
    councils,
  };
}

function findNjElecEntry<T extends { readonly exact_key: string; readonly stem_key: string }>(
  municipality: string,
  entries: readonly T[],
):
  | { readonly entry: T }
  | { readonly reason: 'not_in_register' | 'ambiguous_multi_county' | 'ambiguous_match' } {
  const exact = normalizeNjMunicipalityExact(municipality);
  if (exact === '' || /\bcounty\b/u.test(exact)) {
    return { reason: 'not_in_register' };
  }
  if (NJ_AMBIGUOUS_TOWNSHIP_NAMES.has(exact)) {
    return { reason: 'ambiguous_multi_county' };
  }
  const exactMatches = entries.filter(
    (entry) => entry.exact_key === exact || `${entry.exact_key} city` === exact,
  );
  if (exactMatches.length === 1 && exactMatches[0] !== undefined) {
    return { entry: exactMatches[0] };
  }
  if (exactMatches.length > 1) {
    return { reason: 'ambiguous_match' };
  }
  const stem = normalizeNjMunicipalityStem(municipality);
  if (stem === '') return { reason: 'not_in_register' };
  const stemMatches = entries.filter((entry) => entry.stem_key === stem);
  if (stemMatches.length === 1 && stemMatches[0] !== undefined) {
    // Only allow a stem fallback when the municipality kind does not collide with another NJ
    // borough/township pair (e.g. Freehold Borough vs Freehold Township).
    const found = stemMatches[0];
    const rowKind = /\b(borough|township|town|city|village)\b/u.exec(exact)?.[1] ?? null;
    const entryKind =
      /\b(borough|township|town|city|village)\b/u.exec(found.exact_key)?.[1] ?? null;
    if (rowKind === null || entryKind === null || rowKind === entryKind) {
      return { entry: found };
    }
    // Historic Essex townships listed as Town/Borough/City in ELEC (e.g. Bloomfield Town -> Bloomfield Township).
    if (
      rowKind === 'township' &&
      (entryKind === 'town' ||
        entryKind === 'borough' ||
        entryKind === 'city' ||
        entryKind === 'village')
    ) {
      return { entry: found };
    }
    return { reason: 'not_in_register' };
  }
  if (stemMatches.length > 1) {
    return { reason: 'ambiguous_match' };
  }
  return { reason: 'not_in_register' };
}

/**
 * Matches a single NJ municipality name (e.g. `Stratford Borough` or `Stratford borough`) to its
 * mayor entry in `register`. Never strips `county`; holds ambiguous multi-county townships.
 */
export function findNjElecMayorEntry(
  municipality: string,
  register: NjElecCycleRegister,
):
  | { readonly entry: NjElecMayorCycleEntry }
  | { readonly reason: 'not_in_register' | 'ambiguous_multi_county' | 'ambiguous_match' } {
  return findNjElecEntry(municipality, register.mayors);
}

/**
 * Matches a single NJ municipality name to its single-class council entry in `register`.
 */
export function findNjElecCouncilEntry(
  municipality: string,
  register: NjElecCycleRegister,
):
  | { readonly entry: NjElecCouncilCycleEntry }
  | { readonly reason: 'not_in_register' | 'ambiguous_multi_county' | 'ambiguous_match' } {
  return findNjElecEntry(municipality, register.councils);
}

/**
 * Resolves the authoritative term end for a mayor in the NJ DCA directory as of `asOf` by
 * comparing against the NJ ELEC finance register. When the register shows a single regular
 * contest in the window, the register governs; when the register is held or absent, returns
 * `unknown` so the seat is never ended on the state directory's printed date alone.
 */
export function resolveNjMayorTermFromRegister(input: {
  readonly municipality: string;
  readonly dcaTermEnd: string;
  readonly asOf: string;
  readonly register: NjElecCycleRegister;
  readonly termYears?: number;
}): NjMayorTermResolution {
  const found = findNjElecMayorEntry(input.municipality, input.register);
  if ('reason' in found) {
    return { kind: 'unknown', reason: found.reason };
  }
  const { entry } = found;
  if (
    entry.status !== 'dated' ||
    entry.last_election_year === null ||
    entry.election_type === null
  ) {
    return {
      kind: 'unknown',
      reason: entry.hold_reason ?? 'multiple_contest_years',
    };
  }
  const termYears = input.termYears ?? entry.term_years;
  const electionYear = entry.last_election_year;
  let termEnd: string;
  if (entry.election_type === 'MUNICIPAL - MAY') {
    // Regular May municipal elections seat mayors on July 1 of the election year (N.J.S.A. 40:45-17).
    const electionMarker = `${String(electionYear)}-05-01`;
    termEnd =
      input.asOf < electionMarker
        ? `${String(electionYear)}-06-30`
        : `${String(electionYear + termYears)}-06-30`;
  } else {
    // Regular November general elections seat mayors on January 1 of the following year (N.J.S.A. 40A:9-156).
    const electionMarker = `${String(electionYear)}-11-01`;
    termEnd =
      input.asOf < electionMarker
        ? `${String(electionYear)}-12-31`
        : `${String(electionYear + termYears)}-12-31`;
  }
  return {
    kind: 'dated',
    termEnd,
    electionYear,
    electionType: entry.election_type,
    nextElectionYear: electionYear + termYears,
    matchesDca: termEnd === input.dcaTermEnd,
    location: entry.location,
  };
}

function countyKindOfRef(ref: OfficeRefRow): NjCountyOfficeKind | null {
  if (ref.jurisdiction_kind !== 'county') return null;
  const key = ref.template_key ?? '';
  if (key === 'county-clerk' || ref.office_type_id === 'county-clerk') return 'clerk';
  if (key === 'county-sheriff' || ref.office_type_id === 'sheriff') return 'sheriff';
  if (key === 'county-surrogate') return 'surrogate';
  if (key.startsWith('county-executive-') || ref.office_type_id === 'county-executive') {
    return 'executive';
  }
  if (key.startsWith('county-registrar-of-deeds-')) return 'registrar';
  return null;
}

/**
 * Converts a stored NJ ELEC cycle register into Stage 4 `DerivedCycleRow` entries keyed by
 * office slug for NJ county officers (matching exact county unit + template key so Surrogate and
 * Registrar of Deeds never collide) and NJ mayors (matching unique municipal units without
 * dropping `county` and holding multi-county townships).
 */
export function njElecDerivedCycles(input: {
  readonly refs: readonly OfficeRefRow[];
  readonly units: readonly Pick<BJurisdiction, 'source_key' | 'name' | 'kind' | 'state'>[];
  readonly register: NjElecCycleRegister;
  readonly checkedAt?: string;
}): ReadonlyMap<string, DerivedCycleRow> {
  const checkedAt = input.checkedAt ?? input.register.checked_at;
  const cycles = new Map<string, DerivedCycleRow>();
  const unitByKey = new Map(
    input.units.filter((u) => u.state === NJ_STATE_CODE).map((u) => [u.source_key, u]),
  );

  // Index dated county officer entries by `<County Name>|<kind>`.
  const countyByKey = new Map<string, NjElecCountyCycleEntry>();
  for (const entry of input.register.county_officers) {
    if (entry.status === 'dated' && entry.last_election_year !== null) {
      countyByKey.set(`${entry.county.toLowerCase()}|${entry.kind}`, entry);
    }
  }

  // Index municipal units to guard against any multi-unit stem collisions in partial or full runs.
  const municipalUnits = [...unitByKey.values()].filter(
    (u) => u.kind === 'city' || u.kind === 'township',
  );
  const unitsByExact = new Map<string, number>();
  const unitsByStem = new Map<string, number>();
  for (const unit of municipalUnits) {
    const exact = normalizeNjMunicipalityExact(unit.name);
    if (exact !== '') unitsByExact.set(exact, (unitsByExact.get(exact) ?? 0) + 1);
    const stem = normalizeNjMunicipalityStem(unit.name);
    if (stem !== '') unitsByStem.set(stem, (unitsByStem.get(stem) ?? 0) + 1);
  }

  for (const ref of input.refs) {
    if (ref.schedule === null) continue;
    const unit = unitByKey.get(ref.jurisdiction_key);
    if (unit === undefined) continue;

    // 1. County officers (all 71 statutory seats).
    const countyKind = countyKindOfRef(ref);
    if (countyKind !== null) {
      const canonicalCounty = normalizeNjCountyLocation(unit.name);
      if (canonicalCounty === null) continue;
      const entry = countyByKey.get(`${canonicalCounty.toLowerCase()}|${countyKind}`);
      if (entry === undefined || entry.last_election_year === null) continue;
      const quote = entry.inferred_from_absent_window
        ? `NJ ELEC entity register (${String(input.register.window_years[0])}-${String(input.register.window_years[3])}): ${canonicalCounty} ${entry.elec_office}, five-year cycle last elected ${String(entry.last_election_year)}`
        : `NJ ELEC entity register: ${canonicalCounty} ${entry.elec_office} (GENERAL, ${String(entry.last_election_year)})`;
      cycles.set(ref.slug, {
        first: entry.last_election_year,
        every: entry.term_years,
        citation: {
          citation: `NJ ELEC entity register, read ${input.register.read_on}`,
          sourceUrl: NJ_SEARCH_PAGE,
          quote,
          validFrom: input.register.read_on,
          validTo: null,
        },
        result_key: null,
        checked_at: checkedAt,
        basis: 'page',
      });
      continue;
    }

    // 2. Directly elected municipal mayors.
    if (ref.office_type_id === 'mayor' && (unit.kind === 'city' || unit.kind === 'township')) {
      const exact = normalizeNjMunicipalityExact(unit.name);
      if (
        exact === '' ||
        /\bcounty\b/u.test(exact) ||
        NJ_AMBIGUOUS_TOWNSHIP_NAMES.has(exact) ||
        NJ_COUNCIL_SELECTED_MAYOR_BOROUGHS.has(exact) ||
        (unitsByExact.get(exact) ?? 0) > 1
      ) {
        continue;
      }
      const found = findNjElecMayorEntry(unit.name, input.register);
      if ('reason' in found) continue;
      const { entry } = found;
      if (
        entry.status !== 'dated' ||
        entry.last_election_year === null ||
        entry.election_type === null
      ) {
        continue;
      }
      // If matching via stem fallback, ensure the stem is unique across municipal units.
      if (
        entry.exact_key !== exact &&
        `${entry.exact_key} city` !== exact &&
        (unitsByStem.get(entry.stem_key) ?? 0) > 1
      ) {
        continue;
      }
      const termYears = njMayorTermYears(unit.name, ref.term_years ?? entry.term_years);
      cycles.set(ref.slug, {
        first: entry.last_election_year,
        every: termYears,
        citation: {
          citation: `NJ ELEC entity register, read ${input.register.read_on}`,
          sourceUrl: NJ_SEARCH_PAGE,
          quote: `NJ ELEC entity register: ${entry.location} MAYOR (${entry.election_type}, ${String(entry.last_election_year)})`,
          validFrom: input.register.read_on,
          validTo: null,
        },
        result_key: null,
        checked_at: checkedAt,
        basis: 'page',
      });
      continue;
    }

    // 3. Single-class whole-board four-year municipal councils (`MUNICIPAL OFFICE`).
    if (
      ref.office_type_id === 'city-council' &&
      (unit.kind === 'city' || unit.kind === 'township') &&
      ref.elected_in_part !== true &&
      ref.stagger.length === 0
    ) {
      const exact = normalizeNjMunicipalityExact(unit.name);
      if (
        exact === '' ||
        /\bcounty\b/u.test(exact) ||
        NJ_AMBIGUOUS_TOWNSHIP_NAMES.has(exact) ||
        (unitsByExact.get(exact) ?? 0) > 1
      ) {
        continue;
      }
      const found = findNjElecCouncilEntry(unit.name, input.register);
      if ('reason' in found) continue;
      const { entry } = found;
      if (
        entry.status !== 'dated' ||
        entry.last_election_year === null ||
        entry.election_type === null
      ) {
        continue;
      }
      // Compare May vs November against the office's schedule so a May council never dates a
      // November schedule or vice versa.
      const scheduleMatchesType =
        (entry.election_type === 'MUNICIPAL - MAY' && ref.schedule === 'nj_muni_nonpartisan') ||
        (entry.election_type === 'GENERAL' &&
          (ref.schedule === 'nj_muni_general' || ref.schedule === 'nj_muni_nonpartisan_november'));
      if (!scheduleMatchesType) continue;
      if (
        entry.exact_key !== exact &&
        `${entry.exact_key} city` !== exact &&
        (unitsByStem.get(entry.stem_key) ?? 0) > 1
      ) {
        continue;
      }
      cycles.set(ref.slug, {
        first: entry.last_election_year,
        every: entry.term_years,
        citation: {
          citation: `NJ ELEC entity register, read ${input.register.read_on}`,
          sourceUrl: NJ_SEARCH_PAGE,
          quote: `NJ ELEC entity register: ${entry.location} MUNICIPAL OFFICE (${entry.election_type}, ${String(entry.last_election_year)})`,
          validFrom: input.register.read_on,
          validTo: null,
        },
        result_key: null,
        checked_at: checkedAt,
        basis: 'page',
      });
    }
  }

  return cycles;
}

async function streamText(
  ctx: RunContext,
  request: { readonly url: string; readonly form?: string },
  maxBytes: number,
): Promise<string | null> {
  const chunks: Buffer[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: request.url,
      class: 'dataset',
      state: NJ_STATE_CODE,
      transientStream: true,
      maxBytes,
      ...(request.form === undefined
        ? {}
        : {
            method: 'POST' as const,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new TextEncoder().encode(request.form),
          }),
    },
    async (body) => {
      for await (const chunk of body as AsyncIterable<Buffer>) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed' || result.status !== 200 || result.aborted) {
    return null;
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchYearEntityCsv(ctx: RunContext, year: number): Promise<string | null> {
  const raw = await streamText(
    ctx,
    { url: NJ_ENTITY_CSV_URL, form: `ElectionYears=${String(year)}` },
    NJ_URL_MAX_BYTES,
  );
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'string') return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== NJ_FILE_HOST) return null;
  return streamText(ctx, { url: url.toString() }, NJ_MAX_BYTES);
}

/**
 * Fetches all four yearly NJ ELEC entity CSVs in the active regular election window strictly in
 * memory and derives the county-officer and mayor cycle register. Returns null if any year's
 * download fails or its schema changes so callers can fall back without dropping seats.
 */
export async function readNjElecCycles(
  ctx: RunContext,
  today: string = ctx.today,
): Promise<NjElecCycleRegister | null> {
  const windowYears = njElecCycleWindow(today);
  const allRecords: NjElecEntityRecord[] = [];
  for (const year of windowYears) {
    const csv = await fetchYearEntityCsv(ctx, year);
    if (csv === null) return null;
    const parsed = await parseNjElecEntityCsv(csv);
    if (parsed === null || parsed.records.length === 0) return null;
    allRecords.push(...parsed.records);
  }
  return deriveNjElecCycles({
    records: allRecords,
    windowYears,
    readOn: today,
    checkedAt: ctx.now.toISOString(),
  });
}

/** Reads the last stored NJ ELEC cycle register from bucket; null when absent or unreadable. */
export async function readStoredNjElecCycles(
  ctx: Pick<RunContext, 'bucket'> & Partial<Pick<RunContext, 'log'>>,
): Promise<NjElecCycleRegister | null> {
  try {
    return await ctx.bucket.getJson(NJ_ELEC_CYCLES_STATE_KEY, NjElecCycleRegisterSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log?.warn('nj_elec.stored_cycles_unreadable', {});
      return null;
    }
    throw error;
  }
}

/** Persists the zero-PII NJ ELEC cycle register to bucket for Stage 4 and local roster reuse. */
export async function writeStoredNjElecCycles(
  ctx: Pick<RunContext, 'bucket'>,
  register: NjElecCycleRegister,
): Promise<void> {
  await ctx.bucket.putJson(NJ_ELEC_CYCLES_STATE_KEY, register, NjElecCycleRegisterSchema);
}
