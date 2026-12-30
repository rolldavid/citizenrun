// Kentucky unopposed Soil Conservation District supervisors from the Kentucky Registry of
// Election Finance (KREF) public candidate search export (`ExportSearch`).
//
// Statutory & data rules (KRS 262.240):
// - Three staggered seats of each seven-member county conservation district board are elected in
//   midterm years (2022, 2026, 2030) and four in presidential years (2024, 2028), with four-year
//   terms commencing on the first Monday in January (`2027-01-04` for the 2026-11-03 election).
// - KREF lists registered candidates (NOT winners). Discover exact `SOIL CONSERVATION OFFICER`
//   office texts dynamically from `GetOfficeByDate_Type`, read ONLY candidate name, office sought,
//   location/county, and election date/type (strictly dropping all money and contact columns),
//   and exclude Logan County (which contains two conservation districts).
// - A county's KREF candidates are seated as elected without a vote ONLY when:
//   (a) the county has no more than the cohort's open seats (`<= 3` for `(3)`, `<= 4` for `(4)`), AND
//   (b) the county's election result sheet prints NO contested soil conservation race for that election.
//   When candidates exceed seats or a contested race exists on the county sheet, KREF seats nobody.
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { conservationCohortSeats, isActiveConservationTerm } from './ky-conservation.ts';
import { kyCounties } from './ky.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ky-kref-conservation'] as const;

const KREF_BASE = 'https://secure.kentucky.gov/kref/publicsearch';
export const KY_KREF_EXPORT_SEARCH_URL = `${KREF_BASE}/ExportSearch`;
export const KY_KREF_OFFICES_URL = `${KREF_BASE}/GetOfficeByDate_Type`;

export const KY_KREF_CONSERVATION: DirectorySource = {
  key: 'ky-kref-conservation',
  state: 'KY',
  name: 'Kentucky Registry of Election Finance Unopposed Soil Conservation Supervisors',
  publisher: 'Kentucky Registry of Election Finance',
  url: KY_KREF_EXPORT_SEARCH_URL,
  hosts: ['secure.kentucky.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'termStart', 'termEnd', 'selection'],
  notes:
    'Reads KREF public candidate ExportSearch for SOIL CONSERVATION OFFICER (3)/(4), keeping only candidate name, office, county, and election columns and dropping all money/contact columns. Seats candidates as elected without a vote only when candidate count <= open seats and no county soil contest exists (Logan County excluded).',
};

const MAX_BYTES = 10_000_000;
const IsoDateSchema = z.iso.date();

const KY_COUNTY_LOOKUP: ReadonlyMap<string, string> = new Map(
  kyCounties.map((c) => [c.toLowerCase(), c === 'Larue' ? 'LaRue' : c]),
);

const SOIL_OFFICE_RE = /^SOIL\s+CONSERVATION\s+OFFICER(?:\s*\((\d)\))?$/iu;

function firstMondayOfJanuary(year: number): string {
  const jan1Dow = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const dayOfMonth = 1 + ((8 - jan1Dow) % 7);
  return `${String(year)}-01-${String(dayOfMonth).padStart(2, '0')}`;
}

/** Formats an ISO date (`2026-11-03`) as KREF's `MM/DD/YYYY 00:00:00` query parameter. */
export function kyKrefSearchDate(isoDate: string): string {
  const [y = '', m = '', d = ''] = isoDate.split('-');
  return `${m}/${d}/${y} 00:00:00`;
}

/** Builds the KREF public candidate `ExportSearch` CSV URL for one soil conservation office text. */
export function kyKrefSoilExportUrl(
  electionDate: string,
  officeSought: string,
  electionType = 'GENERAL',
): string {
  const params = new URLSearchParams({
    ElectionDate: kyKrefSearchDate(electionDate),
    ExemptionStatus: 'All',
    ElectionType: electionType,
    OfficeSought: officeSought,
  });
  return `${KY_KREF_EXPORT_SEARCH_URL}?${params.toString()}`;
}

/** Builds the KREF office-text discovery URL for `electionDate` and `electionType`. */
export function kyKrefOfficesUrl(electionDate: string, electionType = 'GENERAL'): string {
  const params = new URLSearchParams({
    electionDate: kyKrefSearchDate(electionDate),
    electionType,
  });
  return `${KY_KREF_OFFICES_URL}?${params.toString()}`;
}

/** Filters KREF office-list values to `SOIL CONSERVATION OFFICER` office texts. */
export function selectKySoilOfficeTexts(offices: readonly string[]): readonly string[] {
  return offices.map((o) => words(o)).filter((o) => SOIL_OFFICE_RE.test(o));
}

export type KyKrefSoilCandidate = {
  readonly name: string;
  readonly county: string;
  readonly officeSought: string;
  readonly seatsUp: number;
  readonly electionDate: string;
};

/** Normalizes a KREF location string to a single-district Kentucky county name (excluding Logan). */
export function normalizeKySoilCounty(rawLocation: string): string | null {
  const clean = words(rawLocation)
    .replace(/\s+(?:soil\s+(?:and\s+water\s+)?)?conservation\s+district$/iu, '')
    .replace(/\s+county$/iu, '')
    .trim();
  if (clean === '') return null;
  const canonical = KY_COUNTY_LOOKUP.get(clean.toLowerCase());
  if (canonical === undefined || canonical === 'Logan') return null;
  return canonical;
}

function parseKrefIsoDate(raw: string): string | null {
  const cleaned = words(raw);
  if (/^\d{4}-\d{2}-\d{2}/u.test(cleaned)) return cleaned.slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(cleaned);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/**
 * Parses a KREF `ExportSearch` CSV for `SOIL CONSERVATION OFFICER (3)` / `(4)` candidates.
 * Reads ONLY candidate name, office sought, location/county, and election date/type — strictly
 * ignores and drops all money, contribution, expenditure, and address columns.
 */
export function parseKyKrefSoilCsv(
  csvText: string,
  expectedElectionDate: string,
): readonly KyKrefSoilCandidate[] {
  const records = parse<Record<string, string | undefined>>(csvText, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    bom: true,
  });

  const out: KyKrefSoilCandidate[] = [];
  const seen = new Set<string>();

  for (const rec of records) {
    // Normalize header keys case-insensitively while reading ONLY the 4 allowed identity fields.
    const byLower = new Map<string, string>();
    for (const [k, v] of Object.entries(rec)) {
      if (v !== undefined) byLower.set(k.trim().toLowerCase(), v.trim());
    }

    const officeSought = words(byLower.get('office sought') ?? byLower.get('office') ?? '');
    const officeMatch = SOIL_OFFICE_RE.exec(officeSought);
    if (officeMatch === null) continue;

    const electionType = words(byLower.get('election type') ?? 'GENERAL').toUpperCase();
    if (electionType !== '' && electionType !== 'GENERAL') continue;

    const rowDate = parseKrefIsoDate(byLower.get('election date') ?? expectedElectionDate);
    if (rowDate !== expectedElectionDate) continue;

    const county = normalizeKySoilCounty(
      byLower.get('location') ?? byLower.get('county') ?? byLower.get('district') ?? '',
    );
    if (county === null) continue;

    const first = words(byLower.get('candidate first name') ?? byLower.get('first name') ?? '');
    const last = words(byLower.get('candidate last name') ?? byLower.get('last name') ?? '');
    const combined =
      first !== '' && last !== ''
        ? `${first} ${last}`
        : words(byLower.get('candidate name') ?? byLower.get('name') ?? '');
    if (combined === '' || looksPersonal(combined)) continue;

    const parsed = holderName(combined);
    if (parsed === null || !parsed.first || !parsed.last || hasUnsafeComma(combined, parsed)) {
      continue;
    }
    const key = `${county.toLowerCase()}|${nameKey(parsed.first, parsed.last) ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const endYear = String(Number(expectedElectionDate.slice(0, 4)) + 4);
    const seatsUp =
      officeMatch[1] !== undefined ? Number(officeMatch[1]) : conservationCohortSeats(endYear);

    out.push({
      name: parsed.full,
      county,
      officeSought,
      seatsUp,
      electionDate: expectedElectionDate,
    });
  }

  return out;
}

export type KyUnopposedSoilResolution = {
  readonly rows: readonly DirectoryRow[];
  readonly contestedSkippedCounties: readonly string[];
  readonly overCapacitySkippedCounties: readonly string[];
};

/**
 * Resolves unopposed Kentucky soil conservation board winners from KREF candidate rows:
 * - Groups candidates by county;
 * - Skips any county present in `contestedCounties` (those with a soil contest on the county sheet);
 * - Skips any county where candidate count exceeds open seats (`seatsUp`);
 * - Emits `DirectoryRow` records marked `"elected without a vote"` with statutory term start
 *   (first Monday in January following the election, e.g. `2027-01-04`) and four-year `termEnd`.
 */
export function resolveKyUnopposedSoilSupervisors(input: {
  readonly candidates: readonly KyKrefSoilCandidate[];
  readonly contestedCounties: ReadonlySet<string>;
  readonly sourceUrl: string;
  readonly readOn: string;
}): KyUnopposedSoilResolution {
  const contestedLower = new Set(
    [...input.contestedCounties].map((c) =>
      c
        .replace(/\s+county$/iu, '')
        .trim()
        .toLowerCase(),
    ),
  );
  const byCounty = new Map<string, KyKrefSoilCandidate[]>();
  for (const cand of input.candidates) {
    const list = byCounty.get(cand.county) ?? [];
    list.push(cand);
    byCounty.set(cand.county, list);
  }

  const rows: DirectoryRow[] = [];
  const contestedSkippedCounties: string[] = [];
  const overCapacitySkippedCounties: string[] = [];

  for (const [county, list] of [...byCounty.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (contestedLower.has(county.toLowerCase())) {
      contestedSkippedCounties.push(county);
      continue;
    }
    const seatsUp = list[0]?.seatsUp ?? 3;
    const electionDate = list[0]?.electionDate ?? '';
    if (
      list.length === 0 ||
      list.length > seatsUp ||
      !IsoDateSchema.safeParse(electionDate).success
    ) {
      overCapacitySkippedCounties.push(county);
      continue;
    }

    const electionYear = Number(electionDate.slice(0, 4));
    const termStart = firstMondayOfJanuary(electionYear + 1);
    const termEnd = String(electionYear + 4);
    const unitName = `${county} County Conservation District`;

    for (const cand of list) {
      const holder = holderName(cand.name);
      if (holder === null) continue;
      rows.push(
        directoryRow({
          directory: KY_KREF_CONSERVATION.key,
          unit: {
            state: 'KY',
            name: unitName,
            kind: 'special_district',
            county,
          },
          officeTitle: 'Supervisor',
          holder,
          termStart,
          termEnd,
          selection: 'elected',
          sourceUrl: input.sourceUrl,
          quote: `${unitName} | ${cand.name} | ${cand.officeSought} | elected without a vote (${electionDate}, term from ${termStart})`,
          readOn: input.readOn,
        }),
      );
    }
  }

  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    contestedSkippedCounties,
    overCapacitySkippedCounties,
  };
}

/**
 * Reads unopposed Kentucky soil conservation board members from KREF for the latest completed
 * even-year general election (default `2026-11-03`). Discovers office texts dynamically first,
 * falling back to `SOIL CONSERVATION OFFICER (3)` / `(4)` if the office list is unavailable.
 */
export async function readKyKrefConservation(
  ctx: RunContext,
  options?: {
    readonly electionDate?: string;
    readonly contestedCounties?: ReadonlySet<string>;
  },
): Promise<DirectoryRead> {
  const directory = KY_KREF_CONSERVATION.key;
  const electionDate = options?.electionDate ?? '2026-11-03';
  const contestedCounties = options?.contestedCounties ?? new Set<string>();
  const electionYear = Number(electionDate.slice(0, 4));
  const expectedTermEnd = String(electionYear + 4);

  // Discover active office texts from KREF first (office text labels change between cycles).
  let officeTexts: readonly string[] = [];
  const officesRes = await fetchBody(ctx, kyKrefOfficesUrl(electionDate), {
    class: 'adapter',
    maxBytes: 1_000_000,
    state: 'KY',
  });
  let docs = 0;
  if (officesRes.kind === 'ok') {
    docs += 1;
    try {
      const parsed = JSON.parse(new TextDecoder('utf-8').decode(officesRes.bytes)) as unknown;
      if (Array.isArray(parsed)) {
        const rawStrings = (parsed as readonly unknown[])
          .map((item): string => {
            if (typeof item === 'string') return item;
            if (typeof item === 'object' && item !== null) {
              const maybeText = (item as { readonly Text?: unknown }).Text;
              if (typeof maybeText === 'string') return maybeText;
            }
            return '';
          })
          .filter((s) => s !== '');
        officeTexts = selectKySoilOfficeTexts(rawStrings);
      }
    } catch {
      // Fall back to default office texts below.
    }
  } else if (officesRes.kind === 'deferred') {
    return readFailure(directory, officesRes);
  }

  if (officeTexts.length === 0) {
    officeTexts = [
      `SOIL CONSERVATION OFFICER (${String(conservationCohortSeats(expectedTermEnd))})`,
    ];
  }

  const allCandidates: KyKrefSoilCandidate[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let lastUrl = KY_KREF_EXPORT_SEARCH_URL;

  for (const officeText of officeTexts) {
    const url = kyKrefSoilExportUrl(electionDate, officeText);
    const res = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'KY',
    });
    if (res.kind !== 'ok') {
      if (res.kind === 'deferred') return readFailure(directory, res);
      if (res.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    docs += 1;
    lastUrl = res.finalUrl;
    allCandidates.push(
      ...parseKyKrefSoilCsv(new TextDecoder('utf-8').decode(res.bytes), electionDate),
    );
  }

  const resolved = resolveKyUnopposedSoilSupervisors({
    candidates: allCandidates,
    contestedCounties,
    sourceUrl: lastUrl,
    readOn: ctx.today,
  });

  // Only emit rows whose term is active on `ctx.today` (or upcoming 2027-01-04 term seated from Nov 2026).
  const activeRows = resolved.rows.filter(
    (r) =>
      r.termEnd === null ||
      isActiveConservationTerm(r.termEnd, ctx.today) ||
      (r.termStart !== null && ctx.today >= electionDate && ctx.today <= r.termStart),
  );

  return {
    kind: 'ok',
    directory,
    rows: activeRows,
    counts: countsOf(
      activeRows,
      docs,
      0,
      resolved.contestedSkippedCounties.length + resolved.overCapacitySkippedCounties.length,
    ),
    refused,
    failed,
    unreadLines: withoutContact([
      ...resolved.contestedSkippedCounties.map((c) => `${c} | contested_on_county_sheet`),
      ...resolved.overCapacitySkippedCounties.map((c) => `${c} | candidates_exceed_seats`),
    ]),
  };
}
