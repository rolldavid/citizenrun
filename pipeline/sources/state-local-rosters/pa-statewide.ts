// DCED's nightly statewide Local Government Official Information workbook.
// No addresses, web sites, sex, phone or email columns enter the evidence.
import { IsoDateSchema, nameKey } from '@citizenrun/shared';
import type { PostBack } from '../../lib/fetch/browser.ts';
import { readBiffWorkbook, type BiffCell } from '../state-results/al.ts';
import { paCouncil } from './pa-borough-council.ts';
import { PA_DCED_OFFICIALS, PA_REPORT_PAGE, officialName } from './pa.ts';
import {
  countsOf,
  directoryRow,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export const PA_EXPORT: PostBack = {
  pageUrl: PA_REPORT_PAGE,
  state: 'PA',
  eventTarget: 'ctl00$ContentPlaceHolder1$lnkDownloadStatewideReport',
  controlId: 'ContentPlaceHolder1_lnkDownloadStatewideReport',
  buttonText: 'Click here to download the State-wide report',
  relativeAction: 'ReportToPdf.aspx?report=LocalOfficial_Excel&type=excel',
  maxBytes: 32_000_000,
};
const township = 'Second Class Townships',
  borough = 'Boroughs';
const fields = [
  'COUNTY_NAME',
  'MUNICIPALITY_ID',
  'MUNICIPALITY_NAME',
  'MUNICIPALITY CLASS',
  'OFFICIAL_CODE',
  'TITLE',
  'NAME',
  'POLITICAL_AFFILIATION',
  'YTE',
  'LAST UPDATED DATE',
];
const divider = ' … ';
const dayMs = 86400000;
const blank =
  /\b(vacant|vacancy|pending|unfilled|unknown|none|former|resigned|deceased|interim|acting|appointed|tbd|elect|office|audit|associates|council|supervisor|tax|collector|treasurer|borough|township|county|secretary|auditor)\b/i;

// The first Monday of January after the odd-year municipal elections. Hold
// the whole turnover week. Never manufacture a January start/end for a person.
function cycle(day: string) {
  const year = Number(day.slice(0, 4));
  return year - (year % 2);
}

function roleOf(kind: string, code: string) {
  const town = kind === township;
  if (!town && kind !== borough) return null;
  if (code === '01' && !town) return { role: 'Mayor', title: 'Mayor / Executive', seats: 1 };
  if (code === '20') return { role: 'Tax Collector', title: 'Tax Collector', seats: 1 };
  // Include the whole governing block so duplicate codes, duplicate names,
  // ward titles, or over-capacity boards are caught at the group level.
  if (/^0[2-9]$|^1\d$/.test(code))
    return {
      role: town ? 'Board of Supervisors' : 'Council',
      title: code === '02' ? 'President / Chairperson' : town ? 'Supervisor' : 'Council Member',
      seats: town ? 3 : 7,
    };
  if (code === '23' || code === '24' || code === '25')
    return {
      role: 'Auditor',
      title:
        code === '23'
          ? 'Chair, Auditors'
          : code === '24'
            ? 'Secretary, Auditors'
            : 'Elected Auditor',
      seats: 3,
    };
  return null;
}

// Two-paper corroboration scopes: Lycoming (all non-mayors; Williamsport is absent from the
// county list and 25 tax collectors are the County Treasurer) and Indiana (tax collectors).
// A DCED row in these scopes passes only when the county's own published list prints the same
// person for the same municipality and office, taking the term end year from the county list.
// https://lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/BoroughTownshipOfficials.pdf
// https://www.indianacountypa.gov/wp-content/uploads/2026-Tax-Collectors-October.pdf
export function requiresCountyCorroboration(county: string, role: string): boolean {
  return (
    (county === 'LYCOMING' && role !== 'Mayor') ||
    (county === 'INDIANA' && role === 'Tax Collector')
  );
}

export type PaCountyCorroborationRecord = {
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: 'borough' | 'township';
  readonly role: string;
  readonly personKey: string;
  readonly termEndYear: string | null;
  readonly sourceUrl: string;
};

export type PaCountyCorroborationIndex = ReadonlyMap<string, PaCountyCorroborationRecord>;

function normalizePaCorroborationUnit(name: string): string {
  return name
    .toUpperCase()
    .replace(/['’]/gu, '')
    .replace(/[.-]/gu, ' ')
    .replace(/\b(?:BORO|BOROUGH|TWP|TOWNSHIP)\b$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\bST\b/gu, 'SAINT')
    .replace(/\bMT\b/gu, 'MOUNT');
}

function normalizePaCorroborationRole(title: string | null): string | null {
  if (!title) return null;
  const t = title.trim().toLowerCase();
  if (t === 'mayor' || t === 'mayor / executive') return 'Mayor';
  if (t === 'tax collector') return 'Tax Collector';
  if (
    t === 'auditor' ||
    t === 'elected auditor' ||
    t === 'chair, auditors' ||
    t === 'secretary, auditors'
  ) {
    return 'Auditor';
  }
  if (t === 'board of supervisors' || t === 'supervisor' || t === 'president / chairperson') {
    return 'Board of Supervisors';
  }
  if (t === 'council' || t === 'council member') return 'Council';
  return null;
}

function corroborationKey(
  county: string,
  unitName: string,
  unitKind: 'borough' | 'township',
  role: string,
  personKey: string,
): string {
  return `${county.toUpperCase()}|${normalizePaCorroborationUnit(unitName)}|${unitKind}|${role}|${personKey}`;
}

export type PaCountyCorroborationRowLike = {
  readonly county: string | null;
  readonly unitName: string;
  readonly unitKind: string | null;
  readonly officeTitle: string | null;
  readonly first: string | null;
  readonly last: string | null;
  readonly termEnd: string | null;
  readonly sourceUrl: string;
};

/**
 * Builds a two-paper corroboration index from Lycoming and Indiana county directory rows so
 * matching DCED state rows can pass and adopt the county list's term end year.
 */
export function buildPaCountyCorroborationIndex(
  rows: readonly (DirectoryRow | PaCountyCorroborationRowLike)[],
): PaCountyCorroborationIndex {
  const index = new Map<string, PaCountyCorroborationRecord>();
  for (const item of rows) {
    const isDirRow = 'unit' in item;
    const countyRaw = isDirRow ? item.unit.county : item.county;
    const unitName = isDirRow ? item.unit.name : item.unitName;
    const unitKindRaw = isDirRow ? item.unit.kind : item.unitKind;
    const officeTitle = isDirRow ? item.officeTitle : item.officeTitle;
    const first = isDirRow ? (item.holder?.first ?? null) : item.first;
    const last = isDirRow ? (item.holder?.last ?? null) : item.last;
    const termEnd = isDirRow ? item.termEnd : item.termEnd;
    const sourceUrl = item.sourceUrl;

    if (!countyRaw || (unitKindRaw !== 'borough' && unitKindRaw !== 'township')) continue;
    const county = countyRaw.toUpperCase().replace(/\s+COUNTY$/u, '');
    if (county !== 'LYCOMING' && county !== 'INDIANA') continue;
    const role = normalizePaCorroborationRole(officeTitle);
    if (!role || !requiresCountyCorroboration(county, role)) continue;
    const personKey = nameKey(first, last);
    if (!personKey) continue;
    const yearMatch = termEnd ? /^(\d{4})/u.exec(termEnd) : null;
    const termEndYear = yearMatch?.[1] ?? null;
    const k = corroborationKey(county, unitName, unitKindRaw, role, personKey);
    if (!index.has(k)) {
      index.set(k, {
        county,
        unitName,
        unitKind: unitKindRaw,
        role,
        personKey,
        termEndYear,
        sourceUrl,
      });
    }
  }
  return index;
}

function firstMonday(year: number) {
  const first = new Date(Date.UTC(year, 0, 1));
  return String(year) + '-01-0' + String(1 + ((8 - first.getUTCDay()) % 7));
}

/**
 * First Tuesday after the first Monday of November in the odd-year PA municipal general election
 * preceding `evenYear` (for example `2026` -> `'2025-11-04'`).
 */
export function paElectionDay(evenYear: number): string {
  const electionYear = evenYear - 1;
  const novFirst = new Date(Date.UTC(electionYear, 10, 1));
  const dayOfMonth = 2 + ((8 - novFirst.getUTCDay()) % 7);
  return `${String(electionYear)}-11-${String(dayOfMonth).padStart(2, '0')}`;
}

// A nightly workbook has independent last-edit dates for staggered seats.
// Clerks often enter newly elected officers into DCED between election day and the first Monday of
// January; once read on or after the first Monday of January (past the turnover week), accept rows
// edited strictly after election day (`asOf > paElectionDay(year)`), while strictly refusing any
// edit made on or before election day.
export function paRosterEvidence(
  quote: string,
  day: string,
  corroboration?: PaCountyCorroborationIndex,
) {
  const parts = quote.split(divider);
  const [county, id, unit, kind, code, title, name, party, end, asOf] = parts;
  if (
    parts.length !== 10 ||
    !county ||
    !id ||
    !unit ||
    !kind ||
    !code ||
    !name ||
    !end ||
    !asOf ||
    party === undefined
  )
    return null;
  const role = roleOf(kind, code);
  const suffix = kind === township ? / (TWP|TOWNSHIP)$/ : / (BORO|BOROUGH)$/;
  const base = unit.replace(suffix, '');
  const year = cycle(day),
    remaining = Number(end) - year;
  const electionDay = paElectionDay(year);
  const current = day >= firstMonday(year) && asOf > electionDay;
  const council = role?.role === 'Council' ? paCouncil(county, id, base, day) : null;
  if (
    !role ||
    role.title !== title ||
    !base ||
    base === unit ||
    !/^\d{5}$/.test(id.slice(0, -1)) ||
    !id.endsWith(kind === township ? '5' : '3') ||
    !/^[A-Z .'-]+$/.test(county) ||
    !/^20\d\d$/.test(end) ||
    ![2, 4, ...(role.seats === 3 ? [6] : [])].includes(remaining) ||
    !IsoDateSchema.safeParse(asOf).success ||
    day < firstMonday(year) ||
    (role.role === 'Council'
      ? asOf <= paElectionDay(Number(end) - 4)
      : !current && (role.seats !== 3 || asOf <= paElectionDay(Number(end) - 6))) ||
    asOf > day ||
    !/^[A-Za-z .'-]{0,42}$/.test(party)
  )
    return null;
  const person = officialName(name);
  if (
    !person.holder?.first ||
    !person.holder.last ||
    blank.test(person.holder.full) ||
    (person.role !== null && /^acting\b/iu.test(person.role))
  )
    return null;

  const unitKind = kind === township ? 'township' : 'borough';
  let effectiveTermEnd = end;
  let corroborated = false;
  if (requiresCountyCorroboration(county, role.role)) {
    const pKey = nameKey(person.holder.first, person.holder.last);
    const match =
      corroboration !== undefined && pKey !== null
        ? corroboration.get(corroborationKey(county, base, unitKind, role.role, pKey))
        : undefined;
    if (match === undefined) return null;
    if (match.termEndYear !== null && /^20\d\d$/u.test(match.termEndYear)) {
      effectiveTermEnd = match.termEndYear;
    }
    corroborated = true;
  }

  const row = directoryRow({
    directory: PA_DCED_OFFICIALS.key,
    unit: { state: 'PA', name: base, kind: unitKind, county },
    officeTitle: title,
    holder: person.holder,
    role: person.role,
    party: party || null,
    termEnd: effectiveTermEnd,
    readOn: day,
    asOf,
    sourceUrl: PA_REPORT_PAGE,
    quote,
  });
  return rowCarriesContact(row)
    ? null
    : { ...role, row, id, code, county, current, council, corroborated };
}

// Single-person uses (including the affiliation reader) always require
// an update in the current cycle, irrespective of the rest of the board.
export function paEvidence(quote: string, day: string, corroboration?: PaCountyCorroborationIndex) {
  const evidence = paRosterEvidence(quote, day, corroboration);
  return evidence?.current ? evidence : null;
}

type Evidence = NonNullable<ReturnType<typeof paRosterEvidence>>;
const AUDITOR_CODES: ReadonlySet<string> = new Set(['23', '24', '25']);

export function completePaGroup(group: readonly Evidence[]) {
  const first = group[0];
  if (
    !first ||
    group.length > first.seats ||
    (first.role !== 'Auditor' && !group.some((e) => e.current)) ||
    !group.every(
      (e) =>
        e.role === first.role &&
        e.id === first.id &&
        e.row.unit.name === first.row.unit.name &&
        e.county === first.county,
    )
  )
    return false;
  if (new Set(group.map((e) => e.code)).size !== group.length) return false;
  const names = new Set(
    group.map((e) => nameKey(e.row.holder?.first ?? null, e.row.holder?.last ?? null)),
  );
  if (names.has(null) || names.size !== group.length) return false;
  // Township/borough elected auditors often have fewer than 3 filled seats, share an end year,
  // or were last edited earlier within their 6-year term. Keep valid running-term auditor rows
  // as long as slot codes are distinct and within the 3-seat cap.
  if (first.role === 'Auditor') {
    return group.every((e) => AUDITOR_CODES.has(e.code));
  }
  if (first.role === 'Council' && first.council !== null) {
    const receipt = first.council;
    if (!group.every((e) => e.council?.unit === receipt.unit)) return false;
  }
  return true;
}

function excelDay(value: BiffCell | undefined) {
  // The register uses the 1900 workbook date system and fractions for time.
  return typeof value === 'number' && value >= 36526 && value < 73051
    ? new Date((Math.floor(value) - 25569) * dayMs).toISOString().slice(0, 10)
    : '';
}

export function paSheet(
  table: readonly (readonly BiffCell[])[],
  day: string,
  corroboration?: PaCountyCorroborationIndex,
) {
  const header = table[0];
  if (
    !header ||
    fields.some((k) => header.indexOf(k) < 0 || header.indexOf(k) !== header.lastIndexOf(k))
  )
    return null;
  const ix = fields.map((k) => header.indexOf(k));
  const counties = new Map<string, string>();
  const municipalities = new Map<string, string>();
  const localCounties = new Set<string>();
  const groups = new Map<
    string,
    {
      readonly valid: Evidence[];
      readonly codes: Set<string>;
      duplicateCode: boolean;
      hasWardTitle: boolean;
    }
  >();
  for (const line of table.slice(1)) {
    const v = ix.map((i) => line[i]);
    const [
      county = '',
      id = '',
      unit = '',
      kind = '',
      code = '',
      title = '',
      name = '',
      party = '',
      end = '',
    ] = v.map((x) => words(String(x ?? '')));
    if (!/^\d{6}$/.test(id) || !county || !kind || !unit || !code || !title) return null;
    const prefix = id.slice(0, 2);
    if (counties.has(prefix) && counties.get(prefix) !== county) return null;
    counties.set(prefix, county);
    const identity = [county, unit, kind].join('|');
    if (municipalities.has(id) && municipalities.get(id) !== identity) return null;
    municipalities.set(id, identity);
    if (kind === township || kind === borough) localCounties.add(county);
    const role = roleOf(kind, code);
    if (!role) continue;
    const key = id + '|' + role.role;
    const group = groups.get(key) ?? {
      valid: [],
      codes: new Set<string>(),
      duplicateCode: false,
      hasWardTitle: false,
    };
    if (group.codes.has(code)) group.duplicateCode = true;
    else group.codes.add(code);
    if (role.role === 'Council' && /\b(?:ward|district)\b/i.test(title)) {
      group.hasWardTitle = true;
    }
    const evidence = paRosterEvidence(
      [county, id, unit, kind, code, title, name, party, end, excelDay(v[9])].join(divider),
      day,
      corroboration,
    );
    if (evidence !== null) group.valid.push(evidence);
    groups.set(key, group);
  }
  if (
    counties.size !== 67 ||
    localCounties.size !== 66 ||
    localCounties.has('PHILADELPHIA') ||
    new Set(counties.values()).size !== 67 ||
    !Array.from({ length: 67 }, (_, i) => String(i + 1).padStart(2, '0')).every((k) =>
      counties.has(k),
    )
  )
    return null;
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    if (group.duplicateCode || group.hasWardTitle) continue;
    if (completePaGroup(group.valid)) rows.push(...group.valid.map((e) => e.row));
  }
  return rows.length ? rows : null;
}
export function parsePaWorkbook(
  bytes: Uint8Array,
  day: string,
  corroboration?: PaCountyCorroborationIndex,
): DirectoryRead | null {
  if (bytes.length > PA_EXPORT.maxBytes) return null;
  try {
    const sheets = readBiffWorkbook(bytes),
      sheet = sheets[0];
    if (!sheet || sheets.length !== 1) return null;
    const rows = paSheet(sheet.rows, day, corroboration);
    return rows
      ? {
          kind: 'ok',
          directory: PA_DCED_OFFICIALS.key,
          rows,
          counts: countsOf(rows, 1, 0, sheet.rows.length - 1 - rows.length),
          unreadLines: [],
          refused: [],
          failed: [],
        }
      : null;
  } catch {
    return null;
  }
}
