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
import { nameKey } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import {
  LA_FOUR_YEAR_TERM_END_MAX,
  normalizeLaCourtSeatLabel,
  normalizeLaJusticeSeatLabel,
  stripLaSeatCountNote,
} from '../../lib/la-seat-label.ts';
import { indexRawFilings, snapshotsOfDay } from '../../filings/raw-snapshot.ts';
import type { RunContext } from '../../lib/runner.ts';
import { laResults } from '../state-results/la.ts';
import { exportsByDate, listReadableExports, readDateTallies } from '../state-results/store.ts';
import type { ContestTally } from '../state-results/types.ts';
import { ordinal } from './al-ops-attorneys.ts';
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

/** Directory key shared with `la-mayors.ts` so autumn mayor winners route to the mayors directory. */
export const LA_MUNICIPAL_MAYORS_KEY = 'la-sos-municipal-mayors' as const;

/** Directory key shared with `la-ldaa-attorneys.ts` so autumn district attorney winners route to the LDAA directory. */
export const LA_LDAA_ATTORNEYS_KEY = 'la-ldaa-attorneys' as const;

export type LaOfficeCategory =
  | 'parish_executive'
  | 'parish_council_at_large'
  | 'parish_body'
  | 'school_board'
  | 'municipal_council_at_large'
  | 'municipal_council'
  | 'municipal_police'
  | 'district_attorney'
  | 'justice_of_peace'
  | 'constable'
  | 'city_judge'
  | 'city_marshal'
  | 'city_court_clerk'
  | 'parish_court_judge'
  | 'port_commission';

/** Four-year Louisiana local categories whose suspect term ends later than 2031-01-15 are held. */
const FOUR_YEAR_LOCAL_CATEGORIES: ReadonlySet<LaOfficeCategory> = new Set([
  'parish_executive',
  'parish_council_at_large',
  'parish_body',
  'school_board',
  'municipal_council_at_large',
  'municipal_council',
  'municipal_police',
]);

export type LaOfficeEndpoint = {
  readonly officeId: string;
  readonly category: LaOfficeCategory;
  readonly label: string;
  readonly url: string;
  /** True when one distinct `(unit, seat)` normally holds a single sitting official. */
  readonly singleSeatPerLabel: boolean;
  /** True when co-sitting incumbents sharing the same `(unit, seat, termEnd)` are kept together while distinct-termEnd incoming duplicates are dropped. */
  readonly preserveSameTermCoSitters?: boolean;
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
  {
    officeId: '265_0',
    category: 'justice_of_peace',
    label: 'Justice of the Peace',
    url: `${EXPORT_BASE}265_0`,
    singleSeatPerLabel: true,
    preserveSameTermCoSitters: true,
  },
  {
    officeId: '267_0',
    category: 'constable',
    label: 'Constable',
    url: `${EXPORT_BASE}267_0`,
    singleSeatPerLabel: true,
    preserveSameTermCoSitters: true,
  },
  {
    officeId: '250_0',
    category: 'city_judge',
    label: 'City Judge',
    url: `${EXPORT_BASE}250_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '252_0',
    category: 'city_marshal',
    label: 'City Marshal / City Constable',
    url: `${EXPORT_BASE}252_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '253_0',
    category: 'city_court_clerk',
    label: 'Clerk of City Court',
    url: `${EXPORT_BASE}253_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '220_0',
    category: 'parish_court_judge',
    label: 'Parish / Juvenile / Family / Municipal Court Judge',
    url: `${EXPORT_BASE}220_0`,
    singleSeatPerLabel: true,
  },
  {
    officeId: '260_0',
    category: 'port_commission',
    label: 'Greater Lafourche Port Commission',
    url: `${EXPORT_BASE}260_0`,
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

function stripSeatCountNote(raw: string): string {
  return words(
    raw
      .replace(/\(\s*\d{1,2}\s+to\s+be\s+elected\s*\)/giu, '')
      .replace(/\(\s*(?:vote\s+for|elect)\s+\d{1,2}\s*\)/giu, ''),
  );
}

/**
 * Extracts municipality kind, name, and optional seat/ward/district label from an LA SOS
 * `OfficeTitleDescription` such as `"Ward 1, Division A, City of Crowley"` or `"Town of Iota"`.
 */
export function parseLaMunicipalityDesc(rawDesc: string): MunicipalityParsed | null {
  const desc = stripLaSeatCountNote(rawDesc);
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

/** Parish unit target: maps Louisiana's four consolidated city-parishes to their Census city units. */
function parishOrConsolidatedUnit(parish: string): DirectoryUnit {
  if (parish === 'East Baton Rouge') {
    return { state: 'LA', name: 'Baton Rouge', kind: 'city', county: 'East Baton Rouge' };
  }
  if (parish === 'Lafayette') {
    return { state: 'LA', name: 'Lafayette', kind: 'city', county: 'Lafayette' };
  }
  if (parish === 'Terrebonne') {
    return { state: 'LA', name: 'Houma', kind: 'city', county: 'Terrebonne' };
  }
  if (parish === 'Orleans') {
    return { state: 'LA', name: 'New Orleans', kind: 'city', county: 'Orleans' };
  }
  return { state: 'LA', name: `${parish} Parish`, kind: 'county', county: null };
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
      const isPoliceJury = /^Police Juror(?:\(s\)|s)?$/iu.test(title);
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
      if (/\bcity\s+court\b/iu.test(desc)) return null;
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

    case 'justice_of_peace': {
      if (!/^Justice(?:\(s\)|s)?\s+of\s+the\s+Peace$/iu.test(title)) return null;
      const parish = canonicalLaParish(parishRaw);
      if (parish === null) return null;
      const seat = normalizeLaJusticeSeatLabel(desc);
      if (seat === null && !/parish[- ]?wide/iu.test(desc)) return null;
      return {
        unit: parishOrConsolidatedUnit(parish),
        officeTitle: 'Justice of the Peace',
        bodyName: null,
        seat,
        seatDedupKey: `jp|${parish}|${(seat ?? 'parishwide').toLowerCase()}`,
      };
    }

    case 'constable': {
      if (!/^Constable(?:\(s\)|s)?$/iu.test(title)) return null;
      const parish = canonicalLaParish(parishRaw);
      if (parish === null) return null;
      const seat = normalizeLaJusticeSeatLabel(desc);
      if (seat === null && !/parish[- ]?wide/iu.test(desc)) return null;
      return {
        unit: parishOrConsolidatedUnit(parish),
        officeTitle: 'Constable',
        bodyName: null,
        seat,
        seatDedupKey: `constable|${parish}|${(seat ?? 'parishwide').toLowerCase()}`,
      };
    }

    case 'city_judge': {
      if (!/^City\s+Judge(?:,\s*City\s+Court)?$/iu.test(title)) return null;
      const muni =
        parseLaMunicipalityDesc(desc) ??
        (/\bBaton\s+Rouge$/iu.test(desc)
          ? { kind: 'city' as const, name: 'Baton Rouge', seat: null }
          : null);
      if (muni === null) return null;
      const seat = normalizeLaCourtSeatLabel(desc);
      return {
        unit: {
          state: 'LA',
          name: muni.name,
          kind: muni.kind,
          county: firstParishCounty(parishRaw),
        },
        officeTitle: 'City Judge',
        bodyName: null,
        seat,
        seatDedupKey: `city_judge|${muni.name.toLowerCase()}|${(seat ?? 'at_large').toLowerCase()}`,
      };
    }

    case 'city_marshal': {
      if (!/^(?:City\s+Marshal|City\s+Constable)$/iu.test(title)) return null;
      const muni = parseLaMunicipalityDesc(desc);
      if (muni === null) return null;
      const canonicalTitle = /^City\s+Constable$/iu.test(title) ? 'City Constable' : 'City Marshal';
      return {
        unit: {
          state: 'LA',
          name: muni.name,
          kind: muni.kind,
          county: firstParishCounty(parishRaw),
        },
        officeTitle: canonicalTitle,
        bodyName: null,
        seat: null,
        seatDedupKey: `city_marshal|${canonicalTitle.toLowerCase()}|${muni.name.toLowerCase()}`,
      };
    }

    case 'city_court_clerk': {
      if (!/^Clerk(?:\s+of\s+City\s+Court)?$/iu.test(title)) return null;
      const muni = parseLaMunicipalityDesc(desc);
      if (muni === null) return null;
      const seat = normalizeLaJusticeSeatLabel(desc);
      return {
        unit: {
          state: 'LA',
          name: muni.name,
          kind: muni.kind,
          county: firstParishCounty(parishRaw),
        },
        officeTitle: 'Clerk of City Court',
        bodyName: null,
        seat,
        seatDedupKey: `city_court_clerk|${muni.name.toLowerCase()}|${(seat ?? 'at_large').toLowerCase()}`,
      };
    }

    case 'parish_court_judge': {
      if (!/^Judge(?:,\s*Family\s+Court)?$/iu.test(title)) return null;
      const parish = canonicalLaParish(parishRaw);
      if (parish === null) return null;
      const unit = parishOrConsolidatedUnit(parish);
      if (/^Judge,\s*Family\s+Court$/iu.test(title)) {
        const seat = normalizeLaCourtSeatLabel(desc);
        return {
          unit,
          officeTitle: 'Family Court Judge',
          bodyName: null,
          seat,
          seatDedupKey: `family_court|${parish}|${(seat ?? 'at_large').toLowerCase()}`,
        };
      }
      if (/^Juvenile\s+Court\b/iu.test(desc)) {
        const seat = normalizeLaCourtSeatLabel(desc);
        return {
          unit,
          officeTitle: 'Juvenile Court Judge',
          bodyName: null,
          seat,
          seatDedupKey: `juvenile_court|${parish}|${(seat ?? 'at_large').toLowerCase()}`,
        };
      }
      if (/^Municipal\s+and\s+Traffic\s+Court\b/iu.test(desc)) {
        const seat = normalizeLaCourtSeatLabel(desc);
        return {
          unit,
          officeTitle: 'Municipal and Traffic Court Judge',
          bodyName: null,
          seat,
          seatDedupKey: `muni_traffic_court|${parish}|${(seat ?? 'at_large').toLowerCase()}`,
        };
      }
      if (/^(?:1st|2nd)\s+City\s+Court\b/iu.test(desc)) {
        const court = /^(1st|2nd)\s+City\s+Court/iu.exec(desc)?.[1] ?? '';
        const seat = normalizeLaCourtSeatLabel(desc);
        return {
          unit,
          officeTitle: `${court} City Court Judge`,
          bodyName: null,
          seat,
          seatDedupKey: `orleans_city_court|${court.toLowerCase()}|${(seat ?? 'at_large').toLowerCase()}`,
        };
      }
      if (/^(?:(?:1st|2nd)\s+)?Parish\s+Court\b/iu.test(desc)) {
        const prefix = /^(1st|2nd)\s+Parish\s+Court/iu.exec(desc)?.[1];
        const seat = normalizeLaCourtSeatLabel(desc);
        const officeTitle = prefix ? `${prefix} Parish Court Judge` : 'Parish Court Judge';
        return {
          unit,
          officeTitle,
          bodyName: null,
          seat,
          seatDedupKey: `parish_court|${parish}|${officeTitle.toLowerCase()}|${(seat ?? 'at_large').toLowerCase()}`,
        };
      }
      return null;
    }

    case 'port_commission': {
      if (!/^Member$/iu.test(title) || !/^Greater\s+Lafourche\s+Port\s+Commission\b/iu.test(desc)) {
        return null;
      }
      const seat = normalizeLaCourtSeatLabel(desc);
      return {
        unit: {
          state: 'LA',
          name: 'Greater Lafourche Port Commission',
          kind: 'special_district',
          county: 'Lafourche',
        },
        officeTitle: 'Port Commissioner',
        bodyName: 'Greater Lafourche Port Commission',
        seat,
        seatDedupKey: `port|greater_lafourche|${(seat ?? 'at_large').toLowerCase()}`,
      };
    }
  }
}

type CandidateRow = {
  readonly row: DirectoryRow;
  readonly termEnd: string | null;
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
 * turnover hold and holding suspect four-year term ends later than 2031-01-15. Returns `null`
 * when the CSV header does not match the expected schema.
 */
export function parseLaOfficeCsv(
  endpoint: LaOfficeEndpoint,
  csv: string,
  today: string,
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
  readonly heldTermEnd: number;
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
  const checkFourYearMax = FOUR_YEAR_LOCAL_CATEGORIES.has(endpoint.category);
  const candidates: CandidateRow[] = [];
  let unread = 0;
  let heldTermEnd = 0;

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

    const parsedTermEnd = parseLaExpDate(expRaw);
    if (expRaw !== '' && parsedTermEnd === null) {
      unread += 1;
      continue;
    }
    if (parsedTermEnd !== null && parsedTermEnd < holdFloor) {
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

    // Hold suspect four-year term ends later than 2031-01-15: keep the person without the date.
    const termEndHeld =
      checkFourYearMax && parsedTermEnd !== null && parsedTermEnd > LA_FOUR_YEAR_TERM_END_MAX;
    if (termEndHeld) {
      heldTermEnd += 1;
    }
    const termEnd = termEndHeld ? null : parsedTermEnd;

    const quoteParts = [
      officeTitleRaw,
      descRaw,
      holder.full,
      partyRaw,
      termEndHeld ? '' : expRaw,
      parishRaw,
    ].filter(Boolean);

    const row = directoryRow({
      directory: LA_LOCAL_OFFICIALS.key,
      unit: mapped.unit,
      officeTitle: mapped.officeTitle,
      bodyName: mapped.bodyName,
      seat: mapped.seat,
      holder,
      party: normalizeParty(partyRaw),
      termEnd,
      selection: parsedTermEnd === null ? 'appointed' : null,
      sourceUrl: endpoint.url,
      quote: quoteParts.join(' … '),
      readOn: today,
    });

    candidates.push({ row, termEnd: parsedTermEnd, seatDedupKey: mapped.seatDedupKey });
  }

  // For single-seat offices (and JP/constable exports where sitting + incoming rows can share a
  // ward/district), keep the earliest current termEnd while dropping incoming-elect duplicates.
  // When `preserveSameTermCoSitters` is true (e.g. 2-seat JP/constable wards), preserve distinct
  // people sharing the same earliest termEnd; otherwise drop ambiguous same-termEnd ties.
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
      const currentDated = list.filter((item) => item.termEnd !== null && item.termEnd >= today);
      const undated = list.filter((item) => item.termEnd === null);
      const expired = list.filter((item) => item.termEnd !== null && item.termEnd < today);
      let pool: CandidateRow[];
      if (currentDated.length > 0) {
        currentDated.sort((a, b) => (a.termEnd ?? '').localeCompare(b.termEnd ?? ''));
        const earliest = currentDated[0]?.termEnd ?? null;
        pool = currentDated.filter((item) => item.termEnd === earliest);
      } else if (undated.length > 0) {
        pool = undated;
      } else {
        expired.sort((a, b) => (b.termEnd ?? '').localeCompare(a.termEnd ?? ''));
        const latest = expired[0]?.termEnd ?? null;
        pool = expired.filter((item) => item.termEnd === latest);
      }
      const seenNames = new Set<string>();
      for (const item of pool) {
        const personKey = item.row.holder?.full.toLowerCase() ?? '';
        if (personKey !== '' && seenNames.has(personKey)) {
          unread += 1;
          continue;
        }
        seenNames.add(personKey);
        resolved.push(item.row);
      }
      unread += list.length - pool.length;
    }
  } else {
    for (const candidate of candidates) {
      resolved.push(candidate.row);
    }
  }

  const cleaned = cleanRows(resolved);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread, heldTermEnd };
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

  const autumnWinners = await loadLaAutumnWinners(ctx);
  const mergedRows = mergeLaAutumnWinners(rows, autumnWinners, ctx.today);

  return {
    kind: 'ok',
    directory,
    rows: mergedRows,
    counts: countsOf(mergedRows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}

// --- Certified Autumn Winners Overlay (R.S. 18:511(B) Unopposed & Certified Ballots) -------------

type AutumnOfficeMapped = {
  readonly directory: string;
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly termStart: string;
  readonly termEnd: string;
};

/** Second Monday of January for `year` as `YYYY-MM-DD`. */
function secondMondayOfJanuary(year: number): string {
  const jan1Dow = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const firstMonday = 1 + ((1 - jan1Dow + 7) % 7);
  const secondMonday = firstMonday + 7;
  return `${String(year)}-01-${String(secondMonday).padStart(2, '0')}`;
}

/** Previous calendar day of an ISO `YYYY-MM-DD` date. */
function previousIsoDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) - 1));
  return dt.toISOString().slice(0, 10);
}

/**
 * Statutory six-year term dates for Louisiana District Attorneys elected in `electionYear`
 * (La. Const. art. V, § 26; R.S. 16:1): begins the second Monday in January following the
 * election and ends the day before the second Monday in January six years later.
 */
export function laDistrictAttorneyTermDates(electionYear: number): {
  readonly termStart: string;
  readonly termEnd: string;
} {
  const termStart = secondMondayOfJanuary(electionYear + 1);
  const nextStart = secondMondayOfJanuary(electionYear + 7);
  return { termStart, termEnd: previousIsoDay(nextStart) };
}

/**
 * Extracts unanimous `termEnd` dates per normalized unit name (`unit.name.toLowerCase()`) from
 * parsed LA SOS register rows. A unit whose register rows disagree on `termEnd` or carry no
 * dated rows is omitted (never guessed).
 */
export function collectRegisterUnitTermEnds(
  rows: readonly DirectoryRow[],
): ReadonlyMap<string, string> {
  const datesByUnit = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.termEnd === null) continue;
    const key = row.unit.name.trim().toLowerCase();
    const set = datesByUnit.get(key) ?? new Set<string>();
    set.add(row.termEnd);
    datesByUnit.set(key, set);
  }
  const out = new Map<string, string>();
  for (const [key, set] of datesByUnit.entries()) {
    if (set.size === 1) {
      const only = [...set][0];
      if (only !== undefined) out.set(key, only);
    }
  }
  return out;
}

/**
 * Streams the specified LA SOS Elected Officials office CSV exports in memory (`transientStream`)
 * and returns each matching unit's unanimous register `ExpDate` (`YYYY-MM-DD`). All contact and
 * demographic columns are discarded in memory by `parseLaOfficeCsv`. Returns an empty map if
 * fetching fails so callers can degrade without guessing.
 */
export async function fetchLaRegisterUnitTermEnds(
  ctx: RunContext,
  officeIds: readonly string[],
  filter?: (row: DirectoryRow) => boolean,
): Promise<ReadonlyMap<string, string>> {
  const fetcher = ctx.fetcher as Partial<RunContext['fetcher']> | undefined;
  if (typeof fetcher?.stream !== 'function') return new Map();
  const rows: DirectoryRow[] = [];
  for (const officeId of officeIds) {
    const endpoint = LA_OFFICE_ENDPOINTS.find((e) => e.officeId === officeId);
    if (endpoint === undefined) continue;
    try {
      const fetched = await streamLaCsv(ctx, endpoint.url);
      if (fetched.kind !== 'ok') continue;
      // Include recently expired rows (pass baseline day '2020-01-01') so boards whose terms
      // ended on 31 December still yield their true register end date after 1 January.
      const parsed = parseLaOfficeCsv(endpoint, fetched.csv, '2020-01-01');
      if (parsed === null) continue;
      for (const row of parsed.rows) {
        if (filter === undefined || filter(row)) rows.push(row);
      }
    } catch {
      // Non-fatal: skip unreachable register endpoint cleanly.
    }
  }
  return collectRegisterUnitTermEnds(rows);
}

function laAutumnTermDates(
  officeTitle: string,
  electionYear: number,
  springCycle = false,
): { readonly termStart: string; readonly termEnd: string } {
  const startYear = electionYear + 1;
  if (/^District Attorney$/iu.test(officeTitle)) {
    return laDistrictAttorneyTermDates(electionYear);
  }
  if (
    /^(?:Justice of the Peace|Constable|City Judge|City Marshal|Clerk of City Court)$/iu.test(
      officeTitle,
    )
  ) {
    return {
      termStart: `${String(startYear)}-01-01`,
      termEnd: `${String(startYear + 5)}-12-31`,
    };
  }
  if (springCycle) {
    return {
      termStart: `${String(startYear)}-07-01`,
      termEnd: `${String(startYear + 4)}-06-30`,
    };
  }
  return {
    termStart: `${String(startYear)}-01-01`,
    termEnd: `${String(startYear + 3)}-12-31`,
  };
}

const AUTUMN_JUSTICE_OF_PEACE_RE = /^Justice(?:\(s\)|s)?\s+of\s+the\s+Peace$/iu;
const AUTUMN_CONSTABLE_RE = /^Constable(?:\(s\)|s)?$/iu;
const AUTUMN_MUNICIPAL_LEGISLATIVE_RE =
  /^(?:(?:City|Town|Village|Municipal)\s+)?(?:Council\s*Member(?:\(s\)|s)?|Council(?:man|men|woman|women)|Alder(?:man|men|woman|women)(?:\(s\))?|Select(?:man|men)(?:\(s\))?|Trustee(?:\(s\)|s)?)(?:\s+at[- ]Large)?$/iu;
const AUTUMN_PARISH_LEGISLATIVE_RE =
  /^(?:Police\s+Juror(?:\(s\)|s)?|(?:(?:Parish|Metro(?:politan)?)\s+)?(?:Council\s*Member(?:\(s\)|s)?|Council(?:man|men|woman|women))(?:\s+at[- ]Large)?)$/iu;

function mapAutumnOffice(
  officeTitleRaw: string,
  descRaw: string,
  parishRaw: string,
  electionYear: number,
): AutumnOfficeMapped | null {
  const title = stripSeatCountNote(officeTitleRaw);
  const desc = stripSeatCountNote(descRaw);
  if (title === '') return null;

  // Municipal Mayor -> uses `la-sos-municipal-mayors` directory key so unsized/single-directory rules align.
  if (/^Mayor$/iu.test(title)) {
    const muni = parseLaMunicipalityDesc(desc);
    if (muni === null) return null;
    const dates = laAutumnTermDates('Mayor', electionYear);
    const countyParish = firstParishCounty(parishRaw);
    return {
      directory: LA_MUNICIPAL_MAYORS_KEY,
      unit: {
        state: 'LA',
        name: muni.name,
        kind: muni.kind,
        county: countyParish !== null ? `${countyParish} Parish` : null,
      },
      officeTitle: 'Mayor',
      bodyName: null,
      seat: null,
      ...dates,
    };
  }

  // District Attorneys -> route under `la-ldaa-attorneys` where canonical judicial-district title
  // rules live, using the statutory second-Monday-of-January six-year term (La. Const. art. V, § 26).
  if (/^District Attorney$/iu.test(title)) {
    const dates = laDistrictAttorneyTermDates(electionYear);
    const isOrleans =
      /\borleans\b/iu.test(desc) ||
      (parishRaw !== '' &&
        parishRaw
          .split(',')
          .map((p) => canonicalLaParish(p))
          .filter((p): p is string => p !== null)
          .every((p) => p === 'Orleans') &&
        /\borleans\b/iu.test(parishRaw));
    if (isOrleans) {
      return {
        directory: LA_LDAA_ATTORNEYS_KEY,
        unit: { state: 'LA', name: 'Orleans Parish', kind: 'county', county: null },
        officeTitle: 'Orleans Parish District Attorney',
        bodyName: null,
        seat: null,
        ...dates,
      };
    }
    const distMatch = /\b(\d{1,2})(?:st|nd|rd|th)?\s+judicial\s+district\b/iu.exec(desc);
    if (distMatch === null || !distMatch[1]) return null;
    const distNum = Number(distMatch[1]);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > 50) return null;
    const unitName = `${ordinal(distNum)} Judicial District`;
    return {
      directory: LA_LDAA_ATTORNEYS_KEY,
      unit: { state: 'LA', name: unitName, kind: 'special_district', county: null },
      officeTitle: `District Attorney, ${unitName}`,
      bodyName: null,
      seat: null,
      ...dates,
    };
  }

  // Parish row officers (Sheriff, Clerk of Court, Assessor, Coroner) when filled in autumn elections.
  if (/^(?:Sheriff|Clerk of Court|Assessor|Coroner)$/iu.test(title)) {
    const parish = canonicalLaParish(parishRaw);
    if (parish === null) return null;
    const canonicalTitle = /^Clerk of Court$/iu.test(title)
      ? 'Clerk of Court'
      : title.charAt(0).toUpperCase() + title.slice(1).toLowerCase();
    const dates = laAutumnTermDates(canonicalTitle, electionYear);
    return {
      directory: LA_LOCAL_OFFICIALS.key,
      unit: { state: 'LA', name: `${parish} Parish`, kind: 'county', county: null },
      officeTitle: canonicalTitle,
      bodyName: null,
      seat: null,
      ...dates,
    };
  }

  // Match only explicitly allowlisted local office titles; never default unknown titles
  // (such as judges, court marshals, or state legislators) to municipal or parish councils.
  const isMunicipalDesc = /\b(?:City|Town|Village)\s+of\b/iu.test(desc);
  const isAtLarge = /at[- ]large/iu.test(title);
  let categoryOrder: readonly LaOfficeCategory[];
  if (/school\s+b(?:oar)?d/iu.test(title)) {
    categoryOrder = ['school_board'];
  } else if (AUTUMN_JUSTICE_OF_PEACE_RE.test(title)) {
    categoryOrder = ['justice_of_peace'];
  } else if (AUTUMN_CONSTABLE_RE.test(title)) {
    categoryOrder = ['constable'];
  } else if (/^(?:Chief of Police|Marshal)$/iu.test(title)) {
    categoryOrder = ['municipal_police'];
  } else if (/^(?:District Attorney)$/iu.test(title)) {
    categoryOrder = ['district_attorney'];
  } else if (/^(?:Parish President|Mayor-President)$/iu.test(title)) {
    categoryOrder = ['parish_executive'];
  } else if (isMunicipalDesc && AUTUMN_MUNICIPAL_LEGISLATIVE_RE.test(title)) {
    categoryOrder = [isAtLarge ? 'municipal_council_at_large' : 'municipal_council'];
  } else if (!isMunicipalDesc && AUTUMN_PARISH_LEGISLATIVE_RE.test(title)) {
    categoryOrder = [isAtLarge ? 'parish_council_at_large' : 'parish_body'];
  } else {
    return null;
  }

  for (const cat of categoryOrder) {
    const endpoint = LA_OFFICE_ENDPOINTS.find((e) => e.category === cat);
    if (endpoint === undefined) continue;
    const mapped = mapRecord(endpoint, title, desc, parishRaw);
    if (mapped === null) continue;
    const dates = laAutumnTermDates(mapped.officeTitle, electionYear);
    return {
      directory: LA_LOCAL_OFFICIALS.key,
      unit: mapped.unit,
      officeTitle: mapped.officeTitle,
      bodyName: mapped.bodyName,
      seat: mapped.seat,
      ...dates,
    };
  }
  return null;
}

/**
 * Parses a Louisiana Secretary of State Candidate Inquiry CSV export (`StatewideCandidate/Export`
 * or `ParishCandidate/Export`), keeping only `Outcome = Unopposed` rows declared elected by law
 * (La. R.S. 18:511(B)). Drops all address, phone, email, and demographic columns in memory.
 */
export function parseLaCandidateWinnersCsv(
  csv: string,
  electionDate: string,
  sourceUrl: string,
  today: string,
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(electionDate)) return null;
  let records: string[][];
  try {
    records = parse(csv, {
      bom: true,
      rtrim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 4096,
    });
  } catch {
    return null;
  }
  const headerRow = records.shift();
  if (!headerRow || headerRow.length === 0) return null;
  const colIndex = new Map<string, number>();
  headerRow.forEach((cell, i) => {
    colIndex.set(words(cell).toLowerCase(), i);
  });

  const officeIdx = colIndex.get('officetitle') ?? colIndex.get('office') ?? -1;
  const descIdx = colIndex.get('officetitledescription') ?? colIndex.get('description') ?? -1;
  const candidateIdx = colIndex.get('candidatename') ?? colIndex.get('name') ?? -1;
  const firstIdx = colIndex.get('firstname') ?? colIndex.get('ballotfirstname') ?? -1;
  const lastIdx = colIndex.get('lastname') ?? colIndex.get('ballotlastname') ?? -1;
  const suffixIdx = colIndex.get('suffix') ?? colIndex.get('ballotsuffix') ?? -1;
  const partyIdx = colIndex.get('party') ?? -1;
  const outcomeIdx = colIndex.get('outcome') ?? -1;
  const parishIdx = colIndex.get('parish') ?? colIndex.get('parishname') ?? -1;

  if (
    officeIdx === -1 ||
    outcomeIdx === -1 ||
    (candidateIdx === -1 && (firstIdx === -1 || lastIdx === -1))
  ) {
    return null;
  }

  const electionYear = Number(electionDate.slice(0, 4));
  const out: DirectoryRow[] = [];
  let unread = 0;

  for (const cells of records) {
    // Only allow-listed non-PII columns are read; Address/City/State/Zip/Phone/Email/Race/Gender
    // are never accessed.
    const outcome = words(cells[outcomeIdx] ?? '');
    if (!/^unopposed$/iu.test(outcome)) continue;

    const officeRaw = words(cells[officeIdx] ?? '');
    const descRaw = descIdx >= 0 ? words(cells[descIdx] ?? '') : '';
    const parishRaw = parishIdx >= 0 ? words(cells[parishIdx] ?? '') : '';
    const partyRaw = partyIdx >= 0 ? words(cells[partyIdx] ?? '') : '';

    const holder =
      firstIdx >= 0 && lastIdx >= 0
        ? parseLaHolder(
            cells[firstIdx] ?? '',
            cells[lastIdx] ?? '',
            suffixIdx >= 0 ? (cells[suffixIdx] ?? '') : '',
          )
        : holderName(words(cells[candidateIdx] ?? ''));
    if (holder === null || !holder.first || !holder.last) {
      unread += 1;
      continue;
    }

    const mapped = mapAutumnOffice(officeRaw, descRaw, parishRaw, electionYear);
    if (mapped === null) {
      unread += 1;
      continue;
    }

    const quoteParts = [
      officeRaw,
      descRaw,
      holder.full,
      partyRaw,
      'Unopposed',
      electionDate,
    ].filter(Boolean);
    out.push(
      directoryRow({
        directory: mapped.directory,
        unit: mapped.unit,
        officeTitle: mapped.officeTitle,
        bodyName: mapped.bodyName,
        seat: mapped.seat,
        holder,
        party: normalizeParty(partyRaw),
        termStart: mapped.termStart,
        termEnd: mapped.termEnd,
        selection: 'elected',
        sourceUrl,
        quote: quoteParts.join(' … '),
        readOn: today,
        asOf: electionDate,
      }),
    );
  }

  const cleaned = cleanRows(out);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/**
 * Converts certified Louisiana autumn `ContestTally` rows (`la-results` workbook) into
 * `DirectoryRow` records with statutory January 1 / January 11 start dates.
 * - For open-primary dates (November), requires a strict majority (`votes * 2 > totalVotes`) for
 *   single-seat contests (La. R.S. 18:511(A)), or top-N strict-majority leaders for multi-seat
 *   contests; ties or non-majority pluralities await the December runoff.
 * - For December general runoff dates, seats the top-N plurality winners (rejecting ties at the
 *   last winning seat).
 */
export function laCertifiedResultsToOfficialRows(
  tallies: readonly ContestTally[],
  electionDate: string,
  sourceUrl: string,
  today: string,
): DirectoryRow[] {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(electionDate)) return [];
  const electionYear = Number(electionDate.slice(0, 4));
  const month = electionDate.slice(5, 7);
  const isOpenPrimary = month === '10' || month === '11';

  const out: DirectoryRow[] = [];
  for (const tally of tallies) {
    // Skip partisan closed-primary party contests (these nominate for the general, not elect).
    if (tally.partyText !== null) continue;
    const ranked = [...tally.candidates]
      .filter((c) => !c.writeIn && c.votes > 0)
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    if (ranked.length === 0) continue;

    const totalVotes = ranked.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
    if (totalVotes <= 0) continue;

    const seats = tally.magnitude !== null && tally.magnitude >= 1 ? tally.magnitude : 1;
    if (ranked.length > seats && ranked[seats - 1]?.votes === ranked[seats]?.votes) {
      // Tie at the cutoff seat: never guess a winner.
      continue;
    }

    const winners = ranked.slice(0, seats);
    if (isOpenPrimary) {
      const threshold = totalVotes / Math.max(1, seats);
      if (!winners.every((w) => w.votes * 2 > threshold)) {
        // Advanced to runoff; no outright winner yet.
        continue;
      }
    }

    const desc = stripSeatCountNote(tally.districtText ?? tally.jurisdictionText ?? '');
    const parish = tally.jurisdictionText ?? '';
    const mapped = mapAutumnOffice(tally.contestName, desc, parish, electionYear);
    if (mapped === null) continue;

    for (const winner of winners) {
      const holder = holderName(winner.name);
      if (holder === null || !holder.first || !holder.last) continue;
      const party = winner.partyText ? normalizeParty(winner.partyText) : null;
      const quoteParts = [
        tally.contestName,
        desc,
        holder.full,
        winner.partyText ?? '',
        `${String(winner.votes)} votes`,
        electionDate,
      ].filter(Boolean);
      out.push(
        directoryRow({
          directory: mapped.directory,
          unit: mapped.unit,
          officeTitle: mapped.officeTitle,
          bodyName: mapped.bodyName,
          seat: mapped.seat,
          holder,
          party,
          termStart: mapped.termStart,
          termEnd: mapped.termEnd,
          selection: 'elected',
          sourceUrl,
          quote: quoteParts.join(' … '),
          readOn: today,
          asOf: electionDate,
        }),
      );
    }
  }

  return cleanRows(out).rows;
}

function laSeatKey(row: DirectoryRow): string {
  const countyKey =
    row.directory === LA_MUNICIPAL_MAYORS_KEY ? '' : (row.unit.county ?? '').toLowerCase();
  return [
    row.directory,
    row.unit.kind ?? '',
    row.unit.name.toLowerCase(),
    countyKey,
    (row.officeTitle ?? '').toLowerCase(),
    (row.seat ?? '').toLowerCase(),
  ].join('|');
}

function laWinnerNameKey(row: DirectoryRow): string {
  const holder = row.holder;
  if (!holder) return '';
  if (holder.first && holder.last) {
    const key = nameKey(holder.first, holder.last);
    if (key !== null) return key;
  }
  return holder.full.toLowerCase().replace(/\s+/gu, ' ').trim();
}

function laAutumnCycleStart(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(month)) return today;
  const cycleYear = month >= 10 ? year : year - 1;
  return `${String(cycleYear)}-10-01`;
}

function isLaAutumnDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return false;
  const month = date.slice(5, 7);
  return month === '10' || month === '11' || month === '12';
}

function extractElectionDateFromCell(raw: string): string | null {
  const trimmed = words(raw);
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/u.exec(trimmed)?.[1];
  if (iso !== undefined) return iso;
  const slash = /\b(\d{1,2}\/\d{1,2}\/\d{4})\b/u.exec(trimmed)?.[1];
  return slash !== undefined ? parseLaExpDate(slash) : null;
}

function parseLaCandidateSnapshotByDate(
  csv: string,
  sourceUrl: string,
  today: string,
  cycleStart: string,
  skipDates: ReadonlySet<string>,
): ReadonlyMap<string, readonly DirectoryRow[]> {
  const result = new Map<string, readonly DirectoryRow[]>();
  let records: string[][];
  try {
    records = parse(csv, {
      bom: true,
      rtrim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 4096,
    });
  } catch {
    return result;
  }
  const headerRow = records.shift();
  if (!headerRow || headerRow.length === 0) return result;
  const colIndex = new Map<string, number>();
  headerRow.forEach((cell, i) => {
    colIndex.set(words(cell).toLowerCase(), i);
  });
  const electionIdx = colIndex.get('election') ?? -1;
  const partLabelIdx = colIndex.get('partlabel') ?? -1;
  if (electionIdx === -1 && partLabelIdx === -1) return result;

  const byDate = new Map<string, string[][]>();
  for (const cells of records) {
    const rawElection =
      (electionIdx >= 0 ? cells[electionIdx] : '') ||
      (partLabelIdx >= 0 ? cells[partLabelIdx] : '') ||
      '';
    const date = extractElectionDateFromCell(rawElection);
    if (date === null || !isLaAutumnDate(date) || date < cycleStart || date > today) continue;
    if (skipDates.has(date)) continue;
    const bucket = byDate.get(date) ?? [];
    bucket.push(cells);
    byDate.set(date, bucket);
  }
  if (byDate.size === 0) return result;

  const csvCell = (value: string): string =>
    /[",\r\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  const headerLine = headerRow.map(csvCell).join(',');

  for (const [date, group] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const subCsv = [headerLine, ...group.map((row) => row.map(csvCell).join(','))].join('\n');
    const parsed = parseLaCandidateWinnersCsv(subCsv, date, sourceUrl, today);
    result.set(date, parsed?.rows ?? []);
  }
  return result;
}

/**
 * Reads certified autumn Louisiana results workbooks (`la-results`) and the last archived Candidate
 * Inquiry snapshot holding each autumn election date (`la-parish`, `la-sos`) from the run bucket.
 * Filters to `targetDirectory` (e.g. `la-sos-local-officials` or `la-sos-municipal-mayors`),
 * deduplicates by seat and person name so workbook winners are never duplicated, and logs winner
 * counts per date with a warning when zero.
 */
export async function loadLaAutumnWinners(
  ctx: Omit<RunContext, 'bucket' | 'log'> & {
    readonly bucket?: RunContext['bucket'];
    readonly log?: RunContext['log'];
  },
  targetDirectory: string = LA_LOCAL_OFFICIALS.key,
): Promise<DirectoryRow[]> {
  const bucket = ctx.bucket;
  if (bucket === undefined) return [];
  const fullCtx = { ...ctx, bucket } as RunContext;
  const cycleStart = laAutumnCycleStart(ctx.today);
  const minSnapshotDay = `${cycleStart.slice(0, 4)}-01-01`;
  const winners: DirectoryRow[] = [];
  const seenWinnerKeys = new Set<string>();
  const dateCounts = new Map<string, { workbook: number; unopposed: number }>();
  const ensureDateCount = (date: string): { workbook: number; unopposed: number } => {
    let entry = dateCounts.get(date);
    if (entry === undefined) {
      entry = { workbook: 0, unopposed: 0 };
      dateCounts.set(date, entry);
    }
    return entry;
  };
  const addUnique = (
    date: string,
    sourceKind: 'workbook' | 'unopposed',
    candidates: readonly DirectoryRow[],
  ): void => {
    const counts = ensureDateCount(date);
    for (const row of candidates) {
      if (row.directory !== targetDirectory) continue;
      const personKey = laWinnerNameKey(row);
      const dedupKey = `${laSeatKey(row)}|${personKey}`;
      if (personKey !== '' && seenWinnerKeys.has(dedupKey)) continue;
      if (personKey !== '') seenWinnerKeys.add(dedupKey);
      winners.push(row);
      counts[sourceKind] += 1;
    }
  };

  // 1. Certified Louisiana results workbooks stored by `la-results` (November open primary and
  //    December general runoff).
  try {
    const stored = await listReadableExports(fullCtx, laResults);
    const autumnExports = stored.filter(
      (item) => isLaAutumnDate(item.date) && item.date >= cycleStart && item.date <= ctx.today,
    );
    for (const [date, list] of exportsByDate(autumnExports)) {
      ensureDateCount(date);
      const outcome = await readDateTallies(fullCtx, laResults, date, list.slice(-1), false);
      for (const read of outcome.read) {
        addUnique(
          date,
          'workbook',
          laCertifiedResultsToOfficialRows(read.tallies, date, read.stored.url, ctx.today),
        );
      }
    }
  } catch {
    // Non-fatal: the sitting register exports still serve the roster when results cache is absent.
  }

  // 2. Stored unopposed candidate inquiry snapshots (`la-parish` and `la-sos`): walk archived
  //    snapshots newest-first so each autumn date is read from the last saved list that held it,
  //    even after the 7-day rolling filing window drops older autumn dates from the newest list.
  for (const filingSource of ['la-parish', 'la-sos'] as const) {
    try {
      const index = await indexRawFilings(bucket, 'LA', filingSource);
      const days = [...index.keys()]
        .filter((day) => day >= minSnapshotDay && day <= ctx.today)
        .sort()
        .reverse();
      const seenDates = new Set<string>();
      const seenBodyKeys = new Set<string>();
      for (const day of days) {
        const snapshots = await snapshotsOfDay(bucket, index, day);
        for (const snapshot of snapshots) {
          if (seenBodyKeys.has(snapshot.bodyKey)) continue;
          seenBodyKeys.add(snapshot.bodyKey);
          const raw = await bucket.getBytes(snapshot.bodyKey);
          if (raw === null) continue;
          const csv = Buffer.from(raw).toString('utf8');
          const byDate = parseLaCandidateSnapshotByDate(
            csv,
            snapshot.url,
            ctx.today,
            cycleStart,
            seenDates,
          );
          for (const [date, rows] of byDate.entries()) {
            seenDates.add(date);
            addUnique(date, 'unopposed', rows);
          }
        }
      }
    } catch {
      // Non-fatal: skip unreadable filing snapshots cleanly.
    }
  }

  if (dateCounts.size === 0) {
    ctx.log?.warn('local.la_autumn_winners_empty', {
      directory: targetDirectory,
      cycleStart,
      today: ctx.today,
      dates: 0,
      total: 0,
    });
  } else {
    for (const [date, counts] of [...dateCounts.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const total = counts.workbook + counts.unopposed;
      if (total === 0) {
        ctx.log?.warn('local.la_autumn_winners_date', {
          directory: targetDirectory,
          date,
          workbook: counts.workbook,
          unopposed: counts.unopposed,
          total,
        });
      } else {
        ctx.log?.info('local.la_autumn_winners_date', {
          directory: targetDirectory,
          date,
          workbook: counts.workbook,
          unopposed: counts.unopposed,
          total,
        });
      }
    }
  }

  return winners;
}

/**
 * Merges Louisiana Secretary of State register rows with certified autumn winner rows so winners
 * take office on the day old terms end (`termStart`, e.g. January 1):
 * - Before `termStart` (`today < winner.termStart`): keeps sitting incumbents and holds incoming
 *   winners out of the active roster.
 * - On and after `termStart`: replaces ended or undated outgoing register rows with the certified
 *   autumn winner; if the register already carries a current updated row (`termEnd >= today` and
 *   strictly later than the previous term), keeps the live register row.
 * - Respects spring-cycle municipalities: if the outgoing register row ends on `06-30`, shifts
 *   a naive January 1 winner row to `07-01` so spring incumbents are not replaced early.
 * - Deduplicates winners per seat by normalized person name so winners appearing in both the
 *   certified results workbook and an unopposed candidate export are never duplicated.
 */
export function mergeLaAutumnWinners(
  registerRows: readonly DirectoryRow[],
  autumnWinners: readonly DirectoryRow[],
  today: string,
): DirectoryRow[] {
  const bySeat = new Map<string, DirectoryRow[]>();
  for (const row of registerRows) {
    const key = laSeatKey(row);
    const list = bySeat.get(key) ?? [];
    list.push(row);
    bySeat.set(key, list);
  }

  const winnersBySeat = new Map<string, DirectoryRow[]>();
  const seenWinnerBySeat = new Set<string>();
  for (const winner of autumnWinners) {
    const key = laSeatKey(winner);
    const personKey = laWinnerNameKey(winner);
    const dedupKey = `${key}|${personKey}`;
    if (personKey !== '' && seenWinnerBySeat.has(dedupKey)) continue;
    if (personKey !== '') seenWinnerBySeat.add(dedupKey);
    const list = winnersBySeat.get(key) ?? [];
    list.push(winner);
    winnersBySeat.set(key, list);
  }

  const out: DirectoryRow[] = [];
  const handled = new Set<string>();

  for (const [key, regList] of bySeat.entries()) {
    const winners = winnersBySeat.get(key);
    if (winners === undefined || winners.length === 0) {
      out.push(...regList);
      continue;
    }
    handled.add(key);

    // Check if the register already updated past handover (e.g., termEnd in 2030+ for 2026 winners).
    const hasFreshRegister = regList.some(
      (r) => r.termEnd !== null && r.termEnd >= today && r.termEnd.slice(0, 4) >= '2028',
    );
    if (hasFreshRegister) {
      out.push(...regList);
      continue;
    }

    // Spring-cycle municipal seats end June 30; do not seat winners on January 1.
    const isSpringTown = regList.some((r) => r.termEnd !== null && r.termEnd.endsWith('-06-30'));
    const regCounty = regList[0]?.unit.county ?? null;
    const activeWinners = winners
      .map((w) => {
        const withCounty =
          w.directory === LA_MUNICIPAL_MAYORS_KEY && w.unit.county === null && regCounty !== null
            ? { ...w, unit: { ...w.unit, county: regCounty } }
            : w;
        if (
          isSpringTown &&
          withCounty.termStart !== null &&
          withCounty.termStart.endsWith('-01-01')
        ) {
          const yr = withCounty.termStart.slice(0, 4);
          return {
            ...withCounty,
            termStart: `${yr}-07-01`,
            termEnd: `${String(Number(yr) + 4)}-06-30`,
          };
        }
        return withCounty;
      })
      .filter((w) => w.termStart === null || w.termStart <= today);

    if (activeWinners.length > 0) {
      out.push(...activeWinners);
    } else {
      // Handover has not arrived yet: keep the sitting register incumbents.
      out.push(...regList);
    }
  }

  // Seats present in autumn winners with no register row yet (e.g., newly elected / missing row).
  for (const [key, winners] of winnersBySeat.entries()) {
    if (handled.has(key)) continue;
    for (const winner of winners) {
      if (winner.termStart === null || winner.termStart <= today) {
        out.push(winner);
      }
    }
  }

  return cleanRows(out).rows;
}
