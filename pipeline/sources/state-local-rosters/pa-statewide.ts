// DCED's nightly statewide Local Government Official Information workbook.
// No addresses, web sites, sex, phone or email columns enter the evidence.
import { IsoDateSchema, nameKey } from '@citizenrun/shared';
import type { PostBack } from '../../lib/fetch/browser.ts';
import { readBiffWorkbook, type BiffCell } from '../state-results/al.ts';
import {
  paHasNoElectedMayor,
  paVerifiedAuditorSeats,
  paVerifiedBoardSize,
} from './pa-board-sizes.ts';
import { paCouncil } from './pa-borough-council.ts';
import { PA_DCED_OFFICIALS, PA_REPORT_PAGE, officialName } from './pa.ts';
import {
  countsOf,
  directoryRow,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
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
const secondClassTownship = 'Second Class Townships',
  firstClassTownship = 'First Class Townships',
  borough = 'Boroughs',
  city = 'Cities',
  countyClass = 'Counties';

// Two townships that converted from Second Class to First Class retained their
// original DCED municipality IDs ending in 5 (Lower Macungie, Pocono).
const CONVERTED_FIRST_CLASS_IDS: ReadonlySet<string> = new Set(['390305', '450365']);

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
  /\b(vacant|vacancy|pending|unfilled|unknown|none|former|resigned|deceased|interim|acting|appointed|tbd|elect|office|audit|associates|council|supervisor|commissioner|tax|collector|treasurer|borough|township|county|secretary|auditor|keystone\s+(?:munic[ai]?p[ae]?l\s+)?collections?|pennsylvania\s+munic[ai]?p[ae]?l\s+services?|pa\.?\s+munic[ai]?p[ae]?l\s+services?|jordan\s+tax|hab[-\s]?dlt|portnoff|muniservices|collections?\s+(?:bureau|agency)|municipal\s+collections?)\b/i;

const TAX_COLLECTION_FIRM_SURNAME = /\b(?:berkheimer|bureau)\b/iu;
const FIRM_CONTEXT_WORDS =
  /\b(?:collections?|tax|agency|associates?|municipal|service|services|earned\s+income|inc\.?|llc|llp|corp\.?|company|group|firm|office)\b/iu;
const SURNAME_CAMEL_PREFIXES: ReadonlySet<string> = new Set([
  'mc',
  'mac',
  'de',
  'di',
  'da',
  'la',
  'le',
  'du',
  'st',
  'van',
  'von',
  'fitz',
  'el',
  'al',
]);

/**
 * Normalizes a raw PA DCED NAME cell before person parsing:
 * - rejects known tax-collection firms (including misspelled Keystone Municipal Collections and
 *   Pennsylvania Municipal Service);
 * - strips trailing titles appended behind a person's name (`Tax Collector`, `CPA`, `Elected`);
 * - splits two name words concatenated without a space (e.g. `AlexSample` -> `Alex Sample`,
 *   `J.Sample` -> `J. Sample`) while preserving compound surnames (`McDonald`, `DeLuca`, etc.).
 */
export function normalizePaOfficialNameCell(raw: string): string {
  let text = words(raw);
  if (text === '') return '';
  if (
    /\b(?:keystone\s+(?:munic[ai]?p[ae]?l\s+)?collections?|pennsylvania\s+munic[ai]?p[ae]?l\s+services?|pa\.?\s+munic[ai]?p[ae]?l\s+services?)\b/iu.test(
      text,
    )
  ) {
    return text;
  }
  // Strip trailing office/credential/status suffixes written behind a person's name, only when
  // preceded by a name token so standalone placeholders ("Tax Collector", "Elected") stay rejected.
  const strippedTrailing = text
    .replace(/(?:,\s*|\s+[-–—]\s*|\s+\(|\s+)(?:tax\s+collector|c\.?p\.?a\.?|elected)\)?$/iu, '')
    .trim();
  if (strippedTrailing !== '' && /[A-Za-z]{2,}/u.test(strippedTrailing)) {
    text = strippedTrailing;
  }
  // Split period-joined initial + surname (`J.Sample` -> `J. Sample`).
  text = text.replace(/\b([A-Z]\.)([A-Z][a-z]{2,})\b/gu, '$1 $2');
  // Split single concatenated FirstLast camelCase token (`AlexSample` -> `Alex Sample`) while
  // preserving compound surnames like `McDonald`, `MacArthur`, `DeLuca`, `VanHorn`.
  if (!text.includes(' ') && !text.includes(',')) {
    const joined = /^([A-Z][a-z]{1,})([A-Z][a-z]{2,})$/u.exec(text);
    if (
      joined?.[1] !== undefined &&
      joined[2] !== undefined &&
      !SURNAME_CAMEL_PREFIXES.has(joined[1].toLowerCase())
    ) {
      text = `${joined[1]} ${joined[2]}`;
    }
  }
  return text;
}

function firstMonday(year: number) {
  const first = new Date(Date.UTC(year, 0, 1));
  return String(year) + '-01-0' + String(1 + ((8 - first.getUTCDay()) % 7));
}

// The most recent even-year municipal turnover year on or before `day`.
// In an even year before the first Monday of January, the prior cycle is still
// active so the first week of January is never blanked.
export function paTurnoverYear(day: string): number {
  const year = Number(day.slice(0, 4));
  if (year % 2 === 0) {
    return day < firstMonday(year) ? year - 2 : year;
  }
  return year - 1;
}

type PaRoleSpec = {
  readonly role: string;
  readonly titles: readonly string[];
  readonly seats: number;
  readonly termYears: number;
  readonly variableSeats?: boolean;
};

export function paRoleOf(kind: string, code: string, id = ''): PaRoleSpec | null {
  if (
    kind !== secondClassTownship &&
    kind !== firstClassTownship &&
    kind !== borough &&
    kind !== city &&
    kind !== countyClass
  ) {
    return null;
  }
  if (code === '01' && (kind === borough || kind === city || kind === firstClassTownship)) {
    if (id !== '' && paHasNoElectedMayor(id)) return null;
    return { role: 'Mayor', titles: ['Mayor / Executive'], seats: 1, termYears: 4 };
  }
  // Governing body block: codes 02 through 17 (chair/president + board members).
  if (/^0[2-9]$|^1[0-7]$/.test(code)) {
    const verified = id !== '' ? paVerifiedBoardSize(id, kind) : null;
    if (kind === secondClassTownship) {
      return {
        role: 'Board of Supervisors',
        titles: code === '02' ? ['President / Chairperson'] : ['Supervisor'],
        seats: verified ?? 3,
        termYears: 6,
      };
    }
    if (kind === firstClassTownship) {
      return {
        role: 'Board of Commissioners',
        titles: code === '02' ? ['President / Chairperson'] : ['Commissioner', 'Council Member'],
        seats: verified ?? 15,
        variableSeats: verified === null,
        termYears: 4,
      };
    }
    if (kind === borough) {
      return {
        role: 'Council',
        titles: code === '02' ? ['President / Chairperson'] : ['Council Member'],
        seats: verified ?? 7,
        termYears: 4,
      };
    }
    if (kind === city) {
      return {
        role: 'Council',
        titles: code === '02' ? ['President / Chairperson'] : ['Council Member'],
        seats: verified ?? 16,
        variableSeats: verified === null,
        termYears: 4,
      };
    }
    return {
      role: 'Commissioners',
      titles: code === '02' ? ['President / Chairperson'] : ['Commissioner', 'Council Member'],
      seats: 15,
      variableSeats: true,
      termYears: 4,
    };
  }
  if (code === '20' && kind !== countyClass) {
    return { role: 'Tax Collector', titles: ['Tax Collector'], seats: 1, termYears: 4 };
  }
  if (code === '21' && (kind === city || kind === countyClass || kind === firstClassTownship)) {
    return {
      role: 'Treasurer',
      titles: ['Elected Treasurer', 'Treasurer'],
      seats: 1,
      termYears: 4,
    };
  }
  if (
    code === '22' &&
    (kind === city || kind === countyClass || kind === borough || kind === firstClassTownship)
  ) {
    return {
      role: 'Controller',
      titles: ['Controller', 'Elected Controller'],
      seats: 1,
      termYears: 4,
    };
  }
  if (
    (code === '23' || code === '24' || code === '25') &&
    (kind === borough ||
      kind === secondClassTownship ||
      kind === firstClassTownship ||
      kind === countyClass)
  ) {
    const auditorSeats =
      id !== '' && kind === secondClassTownship ? paVerifiedAuditorSeats(id) : null;
    if (auditorSeats === 0) return null;
    return {
      role: 'Auditor',
      titles: [
        code === '23'
          ? 'Chair, Auditors'
          : code === '24'
            ? 'Secretary, Auditors'
            : 'Elected Auditor',
      ],
      seats: auditorSeats ?? 3,
      termYears: kind === countyClass ? 4 : 6,
    };
  }
  if (kind === countyClass) {
    switch (code) {
      case '60':
        return { role: 'Coroner', titles: ['Coroner'], seats: 1, termYears: 4 };
      case '61':
        return { role: 'Recorder of Deeds', titles: ['Recorder of Deeds'], seats: 1, termYears: 4 };
      case '62':
        return { role: 'Prothonotary', titles: ['Prothonotary'], seats: 1, termYears: 4 };
      case '63':
        return { role: 'Clerk of Courts', titles: ['Clerk of Courts'], seats: 1, termYears: 4 };
      case '64':
        return { role: 'Register of Wills', titles: ['Register of Wills'], seats: 1, termYears: 4 };
      case '65':
        return { role: 'Sheriff', titles: ['Sheriff'], seats: 1, termYears: 4 };
      case '66':
        return { role: 'District Attorney', titles: ['District Attorney'], seats: 1, termYears: 4 };
      case '67':
      case '68':
        return { role: 'Jury Commissioner', titles: ['Jury Commissioner'], seats: 2, termYears: 4 };
      default:
        return null;
    }
  }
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

function classMetadata(kind: string): {
  readonly unitKind: DirectoryUnitKind;
  readonly suffix: RegExp;
  readonly validId: (id: string) => boolean;
} | null {
  switch (kind) {
    case secondClassTownship:
      return {
        unitKind: 'township',
        suffix: / (TWP|TOWNSHIP)$/,
        validId: (id) => id.endsWith('5'),
      };
    case firstClassTownship:
      return {
        unitKind: 'township',
        suffix: / (TWP|TOWNSHIP)$/,
        validId: (id) => id.endsWith('4') || CONVERTED_FIRST_CLASS_IDS.has(id),
      };
    case borough:
      return {
        unitKind: 'borough',
        suffix: / (BORO|BOROUGH|TOWN)$/,
        validId: (id) => id.endsWith('3'),
      };
    case city:
      return {
        unitKind: 'city',
        suffix: / (CITY|MUNICIPALITY)$/,
        validId: (id) => id.endsWith('2'),
      };
    case countyClass:
      return {
        unitKind: 'county',
        suffix: / COUNTY$/,
        validId: (id) => id.endsWith('1'),
      };
    default:
      return null;
  }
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

/** First Monday of January of the current even-year municipal term cycle. */
export function paCycleStart(day: string): string {
  return firstMonday(paTurnoverYear(day));
}

// A nightly workbook has independent last-edit dates for staggered seats.
// Evaluate each row by its own running term and own edit day rather than a
// single global cycle, without blanking the first week of January. Clerks often
// enter newly elected officers into DCED between election day and the first
// Monday of January; once read on or after the first Monday of January, accept
// rows edited strictly after election day (`asOf > paElectionDay(termStartYear)`),
// while strictly refusing edits made on or before election day. When only the
// end year is wrong (future/impossible) or blank on a row edited in the current
// cycle, keep the person and leave termEnd empty.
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
    !title ||
    !name ||
    !asOf ||
    party === undefined ||
    end === undefined
  )
    return null;
  if (kind === countyClass && county === 'PHILADELPHIA') return null;
  const meta = classMetadata(kind);
  const role = paRoleOf(kind, code, id);
  if (!meta || !role || !role.titles.includes(title)) return null;
  const base = unit.replace(meta.suffix, '');
  if (
    !base ||
    base === unit ||
    !/^\d{6}$/.test(id) ||
    !meta.validId(id) ||
    !/^[A-Z .'-]+$/.test(county) ||
    !IsoDateSchema.safeParse(day).success ||
    !IsoDateSchema.safeParse(asOf).success ||
    asOf > day ||
    !/^[A-Za-z .'-]{0,42}$/.test(party)
  )
    return null;

  const turnover = paTurnoverYear(day);
  const hasFourDigitEnd = /^20\d\d$/.test(end);
  const endYear = hasFourDigitEnd ? Number(end) : null;
  const validRunningTerm =
    endYear !== null &&
    endYear % 2 === 0 &&
    endYear > turnover &&
    endYear <= turnover + role.termYears &&
    asOf > paElectionDay(endYear - role.termYears);
  const expiredEnd = endYear !== null && (endYear <= turnover || firstMonday(endYear) <= day);
  const editedInCurrentCycle = asOf > paElectionDay(turnover);
  // Avoid seating an incoming next-cycle winner entered after the November
  // election before the January swear-in day.
  const incomingNextCycleEntry =
    endYear !== null &&
    endYear % 2 === 0 &&
    endYear - role.termYears === turnover + 2 &&
    asOf >= String(turnover + 1) + '-11-01';
  const acceptedWrongOrBlankEnd =
    !validRunningTerm &&
    !expiredEnd &&
    !incomingNextCycleEntry &&
    editedInCurrentCycle &&
    (end === '' || hasFourDigitEnd);

  if (!validRunningTerm && !acceptedWrongOrBlankEnd) return null;

  const current = editedInCurrentCycle;
  const council =
    kind === borough && role.role === 'Council' ? paCouncil(county, id, base, day) : null;
  const cleanedName = normalizePaOfficialNameCell(name);
  const person = officialName(cleanedName);
  const isTaxFirmSurname =
    person.holder !== null &&
    TAX_COLLECTION_FIRM_SURNAME.test(person.holder.full) &&
    (role.role === 'Tax Collector' || FIRM_CONTEXT_WORDS.test(name));
  if (
    !person.holder?.first ||
    !person.holder.last ||
    blank.test(person.holder.full) ||
    isTaxFirmSurname ||
    (person.role !== null && /^acting\b/iu.test(person.role))
  )
    return null;

  let effectiveTermEnd: string | null = validRunningTerm ? end : null;
  let corroborated = false;
  if (requiresCountyCorroboration(county, role.role)) {
    const pKey = nameKey(person.holder.first, person.holder.last);
    const match =
      corroboration !== undefined &&
      pKey !== null &&
      (meta.unitKind === 'borough' || meta.unitKind === 'township')
        ? corroboration.get(corroborationKey(county, base, meta.unitKind, role.role, pKey))
        : undefined;
    if (match === undefined) return null;
    if (match.termEndYear !== null && /^20\d\d$/u.test(match.termEndYear)) {
      effectiveTermEnd = match.termEndYear;
    }
    corroborated = true;
  }

  const row = directoryRow({
    directory: PA_DCED_OFFICIALS.key,
    unit: {
      state: 'PA',
      name: base,
      kind: meta.unitKind,
      county: meta.unitKind === 'county' ? null : county,
    },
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
    : { ...role, row, id, code, county, kind, current, council, corroborated };
}

// Single-person uses (including the affiliation reader) accept any row that
// passes the per-person running-term and edit-day check.
export function paEvidence(quote: string, day: string, corroboration?: PaCountyCorroborationIndex) {
  return paRosterEvidence(quote, day, corroboration);
}

type Evidence = NonNullable<ReturnType<typeof paRosterEvidence>>;
const AUDITOR_CODES: ReadonlySet<string> = new Set(['23', '24', '25']);
const GOVERNING_BODY_ROLES: ReadonlySet<string> = new Set([
  'Board of Supervisors',
  'Board of Commissioners',
  'Council',
  'Commissioners',
]);

/** Normalized person key preserving generational suffixes (Jr, Sr, II..VI) so relatives stay distinct. */
function paPersonKey(holder: DirectoryRow['holder']): string | null {
  const base = nameKey(holder?.first ?? null, holder?.last ?? null);
  if (base === null) return null;
  return holder?.suffix ? `${base}|${holder.suffix}` : base;
}

/**
 * Validates and normalizes a PA DCED office group:
 * - preserves distinct generational suffixes (`Jr.`, `Sr.`, `II`..`VI`);
 * - deduplicates a governing-body Chair (`code === '02'`) who also appears once as a regular
 *   member (`code !== '02'`), keeping the Chair row so the person counts once and retains the Chair title;
 * - rejects duplicate slot codes, duplicate non-chair members, and boards exceeding seat capacity.
 */
export function resolvePaGroup(
  group: readonly Evidence[],
  maxSeats?: number,
): readonly Evidence[] | null {
  const first = group[0];
  const cap = maxSeats ?? first?.seats ?? 0;
  if (
    !first ||
    !group.every(
      (e) =>
        e.role === first.role &&
        e.id === first.id &&
        e.row.unit.name === first.row.unit.name &&
        e.county === first.county,
    )
  ) {
    return null;
  }
  if (new Set(group.map((e) => e.code)).size !== group.length) return null;

  const isGoverningBody = GOVERNING_BODY_ROLES.has(first.role);
  const byPerson = new Map<string, Evidence[]>();
  for (const e of group) {
    const key = paPersonKey(e.row.holder);
    if (key === null) return null;
    const list = byPerson.get(key) ?? [];
    list.push(e);
    byPerson.set(key, list);
  }

  const droppedDuplicateMembers = new Set<Evidence>();
  for (const entries of byPerson.values()) {
    if (entries.length === 1) continue;
    if (isGoverningBody && entries.length === 2) {
      const chair = entries.find((e) => e.code === '02');
      const member = entries.find((e) => e.code !== '02');
      if (chair !== undefined && member !== undefined) {
        droppedDuplicateMembers.add(member);
        continue;
      }
    }
    return null;
  }

  const deduped =
    droppedDuplicateMembers.size === 0
      ? group
      : group.filter((e) => !droppedDuplicateMembers.has(e));
  if (deduped.length === 0 || deduped.length > cap) return null;

  // Township/borough/county elected auditors often have fewer than 3 filled seats, share an end
  // year, or were last edited earlier within their term. Keep valid running-term auditor rows as
  // long as slot codes are distinct and within the 3-seat cap.
  if (first.role === 'Auditor') {
    return deduped.every((e) => AUDITOR_CODES.has(e.code)) ? deduped : null;
  }
  if (first.role === 'Council' && first.council !== null) {
    const receipt = first.council;
    if (!deduped.every((e) => e.council?.unit === receipt.unit)) return null;
  }
  return deduped;
}

export function completePaGroup(group: readonly Evidence[], maxSeats?: number) {
  return resolvePaGroup(group, maxSeats) !== null;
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
    if (kind === secondClassTownship || kind === firstClassTownship || kind === borough) {
      localCounties.add(county);
    }
    const role = paRoleOf(kind, code, id);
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
    const resolved = resolvePaGroup(group.valid);
    if (resolved !== null) rows.push(...resolved.map((e) => e.row));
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
