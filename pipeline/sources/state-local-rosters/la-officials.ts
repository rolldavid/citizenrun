// Louisiana Secretary of State local elected officials from the Voter Portal Office export
// (`voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=...`). Covers parish
// executives, parish council members and police jurors, school board members, municipal
// council members and aldermen, municipal chiefs of police / marshals, and judicial district
// attorneys. Parish sheriffs, clerks of court, assessors, coroners, and party executive
// committees are handled by `la-parishes.ts`; municipal mayors (`300_0`) are excluded here.
//
// Each CSV is streamed in memory (`transientStream: true`) and never written to the cache
// bucket. Contact and demographic columns (`Address`, `City`, `State`, `Zip`, `Phone`, `Race`,
// `Gender`) are discarded at parse time, expired or undated rows are skipped, and every
// emitted row passes `cleanRows`.
import { deriveLaElectionFromTermEnd } from '@citizenrun/rules/states/la';
import type { LaMunicipalElection } from '@citizenrun/rules/states/la';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

const EXPORT_BASE = 'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=';

export type LaOfficeCategory =
  | 'parish_executive'
  | 'parish_council_at_large'
  | 'parish_body'
  | 'school_board'
  | 'municipal_council_at_large'
  | 'municipal_council'
  | 'municipal_police'
  | 'district_attorney';

export type LaOfficeEndpoint = {
  readonly officeId: string;
  readonly category: LaOfficeCategory;
  readonly label: string;
  readonly url: string;
  /** True when one distinct `(unit, seat)` normally holds a single sitting official. */
  readonly singleSeatPerLabel: boolean;
};

export const LA_OFFICE_ENDPOINTS: readonly LaOfficeEndpoint[] = [
  {
    officeId: '243_0',
    category: 'parish_executive',
    label: 'Parish President / Mayor-President',
    url: `${EXPORT_BASE}243_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '244_0',
    category: 'parish_council_at_large',
    label: 'Parish Council Member at Large',
    url: `${EXPORT_BASE}244_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '245_0',
    category: 'parish_body',
    label: 'Police Juror / Parish Council Member',
    url: `${EXPORT_BASE}245_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '255_0',
    category: 'school_board',
    label: 'School Board Member',
    url: `${EXPORT_BASE}255_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '308_0',
    category: 'municipal_council_at_large',
    label: 'Alderman / City Council at Large',
    url: `${EXPORT_BASE}308_0`,
    singleSeatPerLabel: false,
  },
  {
    officeId: '310_0',
    category: 'municipal_council',
    label: 'Alderman / City Council Member',
    url: `${EXPORT_BASE}310_0`,
    singleSeatPerLabel: false,
  },
  {
    officeId: '305_0',
    category: 'municipal_police',
    label: 'Chief of Police / Marshal',
    url: `${EXPORT_BASE}305_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '215_1',
    category: 'district_attorney',
    label: 'District Attorney',
    url: `${EXPORT_BASE}215_1`,
    singleSeatPerLabel: true,
  },
];

export const LA_LOCAL_OFFICIALS: DirectorySource = {
  key: 'la-sos-local-officials',
  state: 'LA',
  name: 'Louisiana Secretary of State Elected Officials (Parish, School Board, Municipal & District)',
  publisher: 'Louisiana Secretary of State',
  url: 'https://voterportal.sos.la.gov/ElectedOfficials',
  hosts: ['voterportal.sos.la.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://voterportal.sos.la.gov/Disclaimer',
    sentence:
      'The Voter Portal disclaimer states no restriction on reuse of public officeholder data.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termEnd'],
  notes:
    'Sitting Louisiana parish executives, parish council members and police jurors, school board members, municipal council members and aldermen, chiefs of police and district attorneys exported by office from voterportal.sos.la.gov; streamed in memory with all contact and demographic columns discarded at parse.',
};

const EXPECTED_HEADER = [
  'OfficeTitle',
  'OfficeTitleDescription',
  'FirstName',
  'LastName',
  'Suffix',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Party',
  'Race',
  'Gender',
  'ExpDate',
  'Parish',
] as const;

const LA_PARISHES =
  'Acadia|Allen|Ascension|Assumption|Avoyelles|Beauregard|Bienville|Bossier|Caddo|Calcasieu|Caldwell|Cameron|Catahoula|Claiborne|Concordia|De Soto|East Baton Rouge|East Carroll|East Feliciana|Evangeline|Franklin|Grant|Iberia|Iberville|Jackson|Jefferson|Jefferson Davis|Lafayette|Lafourche|LaSalle|Lincoln|Livingston|Madison|Morehouse|Natchitoches|Orleans|Ouachita|Plaquemines|Pointe Coupee|Rapides|Red River|Richland|Sabine|St. Bernard|St. Charles|St. Helena|St. James|St. John the Baptist|St. Landry|St. Martin|St. Mary|St. Tammany|Tangipahoa|Tensas|Terrebonne|Union|Vermilion|Vernon|Washington|Webster|West Baton Rouge|West Carroll|West Feliciana|Winn'.split(
    '|',
  );

function normalizeParishKey(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\bsaint\s+/gu, 'st ')
    .replace(/\bst\.?\s+/gu, 'st ');
}

const PARISH_CANONICAL = new Map<string, string>(
  LA_PARISHES.map((name) => [normalizeParishKey(name), name]),
);

/** Resolves one Louisiana parish name from the export's uppercase `Parish` column. */
export function canonicalLaParish(raw: string): string | null {
  const key = normalizeParishKey(raw);
  if (key === 'desoto') return 'De Soto';
  if (key === 'la salle') return 'LaSalle';
  return PARISH_CANONICAL.get(key) ?? null;
}

export type LaDerivedUnitSchedule = {
  readonly unitName: string;
  readonly officeKind: 'parish_body' | 'municipal_council' | 'mayor';
  readonly election: LaMunicipalElection | null;
  readonly status: 'register_date' | 'held_expired' | 'held_mixed';
};

/**
 * Derives next election year and season per `(unit, officeKind)` from parsed LA Voter Portal
 * official rows using `termEnd` (`ExpDate`), holding expired 2026 terms and mixed-end councils
 * rather than assuming unverified 2030 dates.
 */
export function deriveLaOfficialsNextElections(
  rows: readonly DirectoryRow[],
  minElectionYear: number = 2027,
): readonly LaDerivedUnitSchedule[] {
  const grouped = new Map<
    string,
    {
      readonly unitName: string;
      readonly officeKind: LaDerivedUnitSchedule['officeKind'];
      readonly elections: Set<string>;
      readonly rawCount: number;
    }
  >();

  for (const row of rows) {
    let officeKind: LaDerivedUnitSchedule['officeKind'] | null = null;
    if (row.bodyName === 'Police Jury' || row.bodyName === 'Parish Council') {
      officeKind = 'parish_body';
    } else if (
      row.bodyName === 'City Council' ||
      row.bodyName === 'Board of Aldermen' ||
      row.bodyName === 'Town Council' ||
      row.bodyName === 'Village Council'
    ) {
      officeKind = 'municipal_council';
    } else if (/^Mayor$/iu.test(row.officeTitle ?? '')) {
      officeKind = 'mayor';
    }
    if (officeKind === null || row.termEnd === null) continue;

    const key = `${row.unit.name}|${officeKind}`;
    const bucket = grouped.get(key) ?? {
      unitName: row.unit.name,
      officeKind,
      elections: new Set<string>(),
      rawCount: 0,
    };
    const derived = deriveLaElectionFromTermEnd(row.termEnd, minElectionYear);
    if (derived !== null) {
      bucket.elections.add(`${String(derived.year)}|${derived.season}`);
    }
    grouped.set(key, { ...bucket, rawCount: bucket.rawCount + 1 });
  }

  const out: LaDerivedUnitSchedule[] = [];
  for (const bucket of grouped.values()) {
    if (bucket.elections.size === 0) {
      out.push({
        unitName: bucket.unitName,
        officeKind: bucket.officeKind,
        election: null,
        status: 'held_expired',
      });
    } else if (bucket.elections.size > 1) {
      out.push({
        unitName: bucket.unitName,
        officeKind: bucket.officeKind,
        election: null,
        status: 'held_mixed',
      });
    } else {
      const [only] = bucket.elections;
      const [yr, season] = (only ?? '').split('|');
      out.push({
        unitName: bucket.unitName,
        officeKind: bucket.officeKind,
        election: { year: Number(yr), season: season === 'spring' ? 'spring' : 'fall' },
        status: 'register_date',
      });
    }
  }
  return out;
}

/** Parses `MM/DD/YYYY` into ISO `YYYY-MM-DD`, or null when blank or invalid. */
export function parseLaExpDate(raw: string): string | null {
  const cleaned = words(raw);
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(cleaned);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) return null;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const NON_INCUMBENT_NAME =
  /\b(?:vacant|vacancy|vacancies|tbd|pending|unknown|interim|acting|pro\s+tem|deceased|resigned|retired|none|unfilled|open\s+seat)\b/iu;

const SUFFIX_PATTERN = /^(?:|Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu;

function stripLeadingFirstNameQuotes(first: string): string {
  if (/^['‘]([\p{L}'’.-]+)['’]$/u.test(first)) return first.slice(1, -1);
  if (/^["“]([\p{L}'’.-]+)["”]$/u.test(first)) return first.slice(1, -1);
  return first.replace(/^(?:['‘]([^'’]+)['’]|["“]([^"”]+)["”])(?=$|\s)/u, '$1$2');
}

function parseLaHolder(firstRaw: string, lastRaw: string, suffixRaw: string): HolderName | null {
  const first = words(firstRaw);
  const last = words(lastRaw);
  const suffix = words(suffixRaw);
  if (first === '' || last === '' || !SUFFIX_PATTERN.test(suffix)) return null;
  // Strip outer quotes wrapping the first name (`'Pat'` -> `Pat`) in the displayed full name,
  // while leaving any middle nickname (`Casey 'Bud' Guidry`) intact.
  const displayFirst = stripLeadingFirstNameQuotes(first);
  const full = [displayFirst, last, suffix].filter(Boolean).join(' ');
  if (NON_INCUMBENT_NAME.test(full)) return null;
  // Handle Louisiana SOS nickname conventions for the shared name parser:
  // 1) A first name written in quotes (`'Chris'` -> `Chris`) is already unquoted in `displayFirst`.
  // 2) Single-word middle nicknames (`'Bud'`) convert to double quotes for `parseName`.
  // 3) Multi-word middle nicknames (`'Big Daddy'`) are stripped for parsing only.
  const firstForParse = displayFirst
    .replace(/ ['‘]([\p{L}.-]+)['’](?= |$)/gu, ' "$1"')
    .replace(/ ['‘][^'’]+['’](?= |$)/gu, '');
  const normalized = words([firstForParse, last, suffix].filter(Boolean).join(' '));
  const parsed = holderName(normalized);
  if (!parsed || parsed.first === null || parsed.last === null) return null;
  return { ...parsed, full };
}

function normalizeParty(raw: string): string | null {
  const value = words(raw);
  if (value === '') return null;
  const lower = value.toLowerCase();
  if (lower === 'democrat' || lower === 'democratic') return 'Democrat';
  if (lower === 'republican') return 'Republican';
  if (lower === 'independent') return 'Independent';
  if (lower === 'no party' || lower === 'other' || lower === 'libertarian' || lower === 'green') {
    return value;
  }
  return null;
}

type MunicipalityParsed = {
  readonly kind: Extract<DirectoryUnitKind, 'city' | 'town' | 'village'>;
  readonly name: string;
  readonly seat: string | null;
};

/**
 * Extracts municipality kind, name, and optional seat/ward/district label from an LA SOS
 * `OfficeTitleDescription` such as `"Ward 1, Division A, City of Crowley"` or `"Town of Iota"`.
 */
export function parseLaMunicipalityDesc(rawDesc: string): MunicipalityParsed | null {
  const desc = words(rawDesc);
  if (desc === '') return null;
  const match = /\b(City|Town|Village)\s+of\s+([^,]+)$/iu.exec(desc);
  if (!match) return null;
  const kindWord = (match[1] ?? '').toLowerCase();
  const kind: MunicipalityParsed['kind'] =
    kindWord === 'city' ? 'city' : kindWord === 'town' ? 'town' : 'village';
  const name = words(match[2] ?? '');
  if (name === '') return null;
  const prefix = words(desc.slice(0, match.index).replace(/,\s*$/u, ''));
  return { kind, name, seat: prefix === '' ? null : normalizeSeatLabel(prefix) };
}

function normalizeSeatLabel(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\bDist\.\s*/giu, 'District ')
    .replace(/\bDiv\.\s*/giu, 'Division ')
    .replace(/^Metro\s+District\s+/iu, 'District ');
  return cleaned === '' ? null : cleaned;
}

const CITY_SCHOOL_BOARDS: readonly { readonly suffix: RegExp; readonly unitName: string }[] = [
  { suffix: /,\s*Zachary\s+Comm\.?$/iu, unitName: 'Zachary Community School District' },
  { suffix: /,\s*Central\s+Comm\.?$/iu, unitName: 'Central Community School District' },
  { suffix: /,\s*City\s+of\s+Baker$/iu, unitName: 'City of Baker School System' },
  { suffix: /,\s*City\s+of\s+Monroe$/iu, unitName: 'Monroe City School Board' },
  { suffix: /,\s*City\s+of\s+Bogalusa$/iu, unitName: 'Bogalusa City School Board' },
];

type MappedRecord = {
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  /** Deduplication key for single-seat offices to drop incoming-elect rows when an incumbent sits. */
  readonly seatDedupKey: string | null;
};

function firstParishCounty(parishRaw: string): string | null {
  const first = words(parishRaw.split(/[&,]/u)[0] ?? '');
  return canonicalLaParish(first);
}

function mapRecord(
  endpoint: LaOfficeEndpoint,
  officeTitleRaw: string,
  descRaw: string,
  parishRaw: string,
): MappedRecord | null {
  const title = words(officeTitleRaw);
  const desc = words(descRaw);
  if (title === '') return null;

  switch (endpoint.category) {
    case 'parish_executive': {
      // Plain Mayor rows (e.g. New Orleans) belong to the municipal mayors export (`300_0`).
      if (/^Mayor$/iu.test(title)) return null;
      const parish = canonicalLaParish(parishRaw);
      if (parish === null) return null;
      if (parish === 'East Baton Rouge' && /^Mayor-President$/iu.test(title)) {
        return {
          unit: { state: 'LA', name: 'Baton Rouge', kind: 'city', county: 'East Baton Rouge' },
          officeTitle: 'Mayor-President',
          bodyName: null,
          seat: null,
          seatDedupKey: 'exec|East Baton Rouge',
        };
      }
      if (parish === 'Lafayette' && /^Mayor-President$/iu.test(title)) {
        return {
          unit: { state: 'LA', name: 'Lafayette', kind: 'city', county: 'Lafayette' },
          officeTitle: 'Mayor-President',
          bodyName: null,
          seat: null,
          seatDedupKey: 'exec|Lafayette',
        };
      }
      if (!/^Parish President$/iu.test(title)) return null;
      return {
        unit: { state: 'LA', name: `${parish} Parish`, kind: 'county', county: null },
        officeTitle: 'Parish President',
        bodyName: null,
        seat: null,
        seatDedupKey: `exec|${parish}`,
      };
    }

    case 'parish_council_at_large': {
      const parish = canonicalLaParish(parishRaw);
      if (parish === null) return null;
      const seat = normalizeSeatLabel(desc) ?? 'At Large';
      const isOrleans = parish === 'Orleans';
      return {
        unit: isOrleans
          ? { state: 'LA', name: 'New Orleans', kind: 'city', county: 'Orleans' }
          : { state: 'LA', name: `${parish} Parish`, kind: 'county', county: null },
        officeTitle: 'Council Member at Large',
        bodyName: isOrleans ? 'City Council' : 'Parish Council',
        seat,
        seatDedupKey: `parish_al|${parish}|${seat.toLowerCase()}`,
      };
    }

    case 'parish_body': {
      const parish = canonicalLaParish(parishRaw);
      if (parish === null) return null;
      const seat = normalizeSeatLabel(desc);
      if (parish === 'East Baton Rouge' && /^Metro\s+District\s+\d+$/iu.test(desc)) {
        return {
          unit: { state: 'LA', name: 'Baton Rouge', kind: 'city', county: 'East Baton Rouge' },
          officeTitle: 'Metropolitan Council Member',
          bodyName: 'Metropolitan Council',
          seat,
          seatDedupKey: `parish_body|East Baton Rouge|${(seat ?? '').toLowerCase()}`,
        };
      }
      if (parish === 'Orleans') {
        return {
          unit: { state: 'LA', name: 'New Orleans', kind: 'city', county: 'Orleans' },
          officeTitle: 'Council Member',
          bodyName: 'City Council',
          seat,
          seatDedupKey: `parish_body|Orleans|${(seat ?? '').toLowerCase()}`,
        };
      }
      const isPoliceJury = /^Police Juror$/iu.test(title);
      return {
        unit: { state: 'LA', name: `${parish} Parish`, kind: 'county', county: null },
        officeTitle: isPoliceJury ? 'Police Juror' : 'Parish Council Member',
        bodyName: isPoliceJury ? 'Police Jury' : 'Parish Council',
        seat,
        seatDedupKey: `parish_body|${parish}|${(seat ?? '').toLowerCase()}`,
      };
    }

    case 'school_board': {
      const parish = canonicalLaParish(parishRaw);
      if (parish === null) return null;
      let unitName = `${parish} Parish School Board`;
      let seatPart = desc;
      for (const special of CITY_SCHOOL_BOARDS) {
        if (special.suffix.test(desc)) {
          unitName = special.unitName;
          seatPart = words(desc.replace(special.suffix, ''));
          break;
        }
      }
      const seat = normalizeSeatLabel(seatPart);
      return {
        unit: { state: 'LA', name: unitName, kind: 'school_district', county: parish },
        officeTitle: 'School Board Member',
        bodyName: 'School Board',
        seat,
        seatDedupKey: `school|${unitName}|${(seat ?? '').toLowerCase()}`,
      };
    }

    case 'municipal_council_at_large': {
      const muni = parseLaMunicipalityDesc(desc);
      if (muni === null) return null;
      const isAlderman = /alder/iu.test(title);
      const seat = muni.seat ?? 'At Large';
      return {
        unit: {
          state: 'LA',
          name: muni.name,
          kind: muni.kind,
          county: firstParishCounty(parishRaw),
        },
        officeTitle: isAlderman ? 'Alderman at Large' : 'Council Member at Large',
        bodyName: isAlderman ? 'Board of Aldermen' : 'City Council',
        seat,
        seatDedupKey: null,
      };
    }

    case 'municipal_council': {
      const muni = parseLaMunicipalityDesc(desc);
      if (muni === null) return null;
      const isAlderman = /alder/iu.test(title);
      const isSelectman = /selectm/iu.test(title);
      const isTrustee = /trustee/iu.test(title);
      const officeTitle = isAlderman
        ? 'Alderman'
        : isSelectman
          ? 'Selectman'
          : isTrustee
            ? 'Trustee'
            : 'Council Member';
      const bodyName = isAlderman
        ? 'Board of Aldermen'
        : isSelectman
          ? 'Board of Selectmen'
          : isTrustee
            ? 'Board of Trustees'
            : 'City Council';
      return {
        unit: {
          state: 'LA',
          name: muni.name,
          kind: muni.kind,
          county: firstParishCounty(parishRaw),
        },
        officeTitle,
        bodyName,
        seat: muni.seat,
        seatDedupKey: null,
      };
    }

    case 'municipal_police': {
      if (!/^(?:Chief of Police|Marshal)$/iu.test(title)) return null;
      const muni = parseLaMunicipalityDesc(desc);
      if (muni === null) return null;
      const county = firstParishCounty(parishRaw);
      const canonicalTitle = /^Marshal$/iu.test(title) ? 'Marshal' : 'Chief of Police';
      return {
        unit: { state: 'LA', name: muni.name, kind: muni.kind, county },
        officeTitle: canonicalTitle,
        bodyName: null,
        seat: muni.seat,
        seatDedupKey: `police|${muni.kind}|${muni.name.toLowerCase()}|${(county ?? '').toLowerCase()}`,
      };
    }

    case 'district_attorney': {
      if (!/^District Attorney$/iu.test(title) || desc === '') return null;
      const rawParishes = parishRaw
        .split(',')
        .map((p) => canonicalLaParish(p))
        .filter((p): p is string => p !== null);
      if (rawParishes.length === 0) return null;
      const singleParish = rawParishes.length === 1 ? (rawParishes[0] ?? null) : null;
      return {
        unit:
          singleParish !== null
            ? { state: 'LA', name: `${singleParish} Parish`, kind: 'county', county: null }
            : { state: 'LA', name: desc, kind: 'special_district', county: null },
        officeTitle: 'District Attorney',
        bodyName: null,
        seat: singleParish !== null ? null : desc,
        seatDedupKey: `da|${desc.toLowerCase()}`,
      };
    }
  }
}

type CandidateRow = {
  readonly row: DirectoryRow;
  readonly termEnd: string;
  readonly seatDedupKey: string | null;
};

const LA_TERM_END_HOLD_DAYS = 60;

function laHoldFloor(today: string): string {
  const ms = Date.parse(`${today}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return today;
  return new Date(ms - LA_TERM_END_HOLD_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Parses one Louisiana Secretary of State Office Export CSV into sitting-incumbent
 * `DirectoryRow` records, keeping terms ended within 60 days so the placer can apply the shared
 * turnover hold. Returns `null` when the CSV header does not match the expected schema.
 */
export function parseLaOfficeCsv(
  endpoint: LaOfficeEndpoint,
  csv: string,
  today: string,
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null {
  let records: string[][];
  try {
    records = parse(csv, {
      bom: true,
      rtrim: true,
      skip_empty_lines: true,
      max_record_size: 4096,
    });
  } catch {
    return null;
  }

  const headerRow = records.shift();
  if (
    !headerRow ||
    headerRow.length !== EXPECTED_HEADER.length ||
    EXPECTED_HEADER.some((col, i) => words(headerRow[i] ?? '') !== col)
  ) {
    return null;
  }

  const holdFloor = laHoldFloor(today);
  const candidates: CandidateRow[] = [];
  let unread = 0;

  for (const cells of records) {
    // Only read non-PII columns: 0=OfficeTitle, 1=OfficeTitleDescription, 2=FirstName,
    // 3=LastName, 4=Suffix, 10=Party, 13=ExpDate, 14=Parish.
    // Columns 5..9 (Address, City, State, Zip, Phone) and 11..12 (Race, Gender) are never read.
    const officeTitleRaw = words(cells[0] ?? '');
    const descRaw = words(cells[1] ?? '');
    const firstRaw = words(cells[2] ?? '');
    const lastRaw = words(cells[3] ?? '');
    const suffixRaw = words(cells[4] ?? '');
    const partyRaw = words(cells[10] ?? '');
    const expRaw = words(cells[13] ?? '');
    const parishRaw = words(cells[14] ?? '');

    const termEnd = parseLaExpDate(expRaw);
    if (termEnd === null || termEnd < holdFloor) {
      unread += 1;
      continue;
    }

    const holder = parseLaHolder(firstRaw, lastRaw, suffixRaw);
    if (holder === null) {
      unread += 1;
      continue;
    }

    const mapped = mapRecord(endpoint, officeTitleRaw, descRaw, parishRaw);
    if (mapped === null) {
      unread += 1;
      continue;
    }

    const quoteParts = [officeTitleRaw, descRaw, holder.full, partyRaw, expRaw, parishRaw].filter(
      Boolean,
    );

    const row = directoryRow({
      directory: LA_LOCAL_OFFICIALS.key,
      unit: mapped.unit,
      officeTitle: mapped.officeTitle,
      bodyName: mapped.bodyName,
      seat: mapped.seat,
      holder,
      party: normalizeParty(partyRaw),
      termEnd,
      sourceUrl: endpoint.url,
      quote: quoteParts.join(' … '),
      readOn: today,
    });

    candidates.push({ row, termEnd, seatDedupKey: mapped.seatDedupKey });
  }

  // For single-seat offices, the SOS export occasionally lists both the sitting incumbent
  // (earlier non-expired `ExpDate`) and an already-certified incoming winner (later `ExpDate`).
  // Keep only the sitting incumbent with the earliest non-expired `termEnd`, and drop
  // ambiguous ties where two different people share the exact same `termEnd`.
  const resolved: DirectoryRow[] = [];
  if (endpoint.singleSeatPerLabel) {
    const groups = new Map<string, CandidateRow[]>();
    for (const candidate of candidates) {
      if (candidate.seatDedupKey === null) {
        resolved.push(candidate.row);
        continue;
      }
      const list = groups.get(candidate.seatDedupKey) ?? [];
      list.push(candidate);
      groups.set(candidate.seatDedupKey, list);
    }
    for (const list of groups.values()) {
      // Use a recently ended row only when the seat has no current row; otherwise a current
      // incumbent or incoming winner always wins (earliest non-expired termEnd first).
      const current = list.filter((item) => item.termEnd >= today);
      const pool = current.length > 0 ? current : list;
      pool.sort((a, b) =>
        current.length > 0
          ? a.termEnd.localeCompare(b.termEnd)
          : b.termEnd.localeCompare(a.termEnd),
      );
      const chosen = pool[0];
      if (!chosen) continue;
      const sameChosen = pool.filter((item) => item.termEnd === chosen.termEnd);
      if (sameChosen.length === 1) {
        resolved.push(chosen.row);
      } else {
        unread += sameChosen.length;
      }
      unread += list.length - sameChosen.length;
    }
  } else {
    for (const candidate of candidates) {
      resolved.push(candidate.row);
    }
  }

  const cleaned = cleanRows(resolved);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

async function streamLaCsv(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly csv: string }
  | { readonly kind: 'failure'; readonly outcome: DirectoryRead }
> {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'LA',
      maxBytes: 1_000_000,
      followRedirect: () => false,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') {
    return {
      kind: 'failure',
      outcome: readFailure(LA_LOCAL_OFFICIALS.key, failureOf(url, response)),
    };
  }
  if (response.aborted || response.status !== 200 || response.finalUrl !== url) {
    return {
      kind: 'failure',
      outcome: { kind: 'fetch_error', directory: LA_LOCAL_OFFICIALS.key, url },
    };
  }
  return { kind: 'ok', csv: Buffer.concat(chunks).toString('utf8') };
}

/** Fetches and parses all Louisiana local elected official CSV exports in memory. */
export async function readLaLocalOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = LA_LOCAL_OFFICIALS.key;
  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;

  for (const endpoint of LA_OFFICE_ENDPOINTS) {
    const fetched = await streamLaCsv(ctx, endpoint.url);
    if (fetched.kind !== 'ok') {
      if (fetched.outcome.kind === 'deferred') {
        if (documents === 0) return fetched.outcome;
        failed.push(endpoint.url);
        continue;
      }
      if (fetched.outcome.kind === 'refused') {
        refused.push(endpoint.url);
      } else {
        failed.push(endpoint.url);
      }
      continue;
    }

    const parsed = parseLaOfficeCsv(endpoint, fetched.csv, ctx.today);
    if (parsed === null) {
      if (documents === 0 && LA_OFFICE_ENDPOINTS.length === 1) {
        return { kind: 'format', directory, url: endpoint.url };
      }
      failed.push(endpoint.url);
      continue;
    }

    documents += 1;
    rows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
    unread += parsed.unread;
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? LA_LOCAL_OFFICIALS.url,
        status: null,
      };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? LA_LOCAL_OFFICIALS.url };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
