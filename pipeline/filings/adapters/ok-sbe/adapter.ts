// The Oklahoma State Election Board's Candidate List Book (D-325, class c): the candidates who filed
// with the Secretary of the State Election Board in the April filing period, for the federal,
// statewide, judicial, district attorney and legislative offices. County, municipal, school and
// other local candidates file with county election boards and stay with the crawler (partial).
// Each page opens with an office title; district headings (`DISTRICT 2 - *Rogers, *Tulsa`), county
// headings (`ADAIR COUNTY`) and party labels follow, then one line per candidate: the filing number,
// the name as it appears on the ballot and the city of residence. Only the name is read; a name the
// book wraps continues on the next line in the name column. The filing number and the city are
// never read into a variable that leaves `parse` (D-084).
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type {
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  ParsedFiling,
} from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import {
  OK_SBE_SOURCE_ID,
  OK_SBE_STATE,
  bodyParts,
  combineOkSbeRawParts,
  fetchOkSbe,
} from './layout.ts';
import type { BodyPage, BodyPart, Cell, OkSbeDeps } from './layout.ts';
import {
  OK_SBE_INDEPENDENT,
  OK_SBE_PARTY_LABELS,
  OK_SBE_PRESENCE,
  okSbeParty,
} from './status-map.ts';

/** The candidate's name is written first name first (`JAKE A. MERRICK`, `R.O. JOE CASSITY JR.`). */
export const OK_SBE_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** Every row's jurisdiction but an associate district judge's: the state. */
const JURISDICTION = 'Oklahoma';

/**
 * Where each column's cells start, in PDF points, from the saved book's rows: the filing number at
 * the margin (72), the name from 114, the city from 252. A cell belongs to the last column whose
 * edge is at or left of it.
 */
export const OK_SBE_COLUMNS = { id: 0, name: 100, city: 250 } as const;

/** A wrapped name's next line starts in the name column, left of where any office title starts. */
const CONTINUATION_BEFORE = 150;

/** The filing number of a candidate line. */
const FILING_NUMBER = /^\d{5}$/u;

/** An office title: upper-case words, centred at the top of a page. */
const TITLE = /^[A-Z][A-Z ,.'&-]*$/u;

/** A district heading: `DISTRICT 01`, `DISTRICT 1, OFFICE 1 - Beaver, ...`, `DISTRICT 17 (unexpired) - ...`. */
const DISTRICT_HEADING = /^DISTRICT (?<n>\d{1,3})\b/u;

/** A county heading of the associate district judges: `ADAIR COUNTY`, `LeFLORE COUNTY`. */
const COUNTY_HEADING = /^[A-Za-z][A-Za-z .'-]* COUNTY$/u;

/** The cover's filing period: `Filed in the office of the State Election Board April 1-3, 2026`. */
const FILING_PERIOD =
  /Filed in the office of the State Election Board (?<month>[A-Za-z]+) (?<from>\d{1,2}) ?[-–] ?(?<to>\d{1,2}), (?<year>\d{4})/u;

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function isoOf(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * The last day of the filing period the book's cover names (the first page's rows read as one
 * text), or null when the cover does not name one.
 */
export function filingClosesOn(cover: BodyPage | undefined): string | null {
  const text = (cover?.rows ?? []).map((row) => row.map((cell) => cell.text).join(' ')).join(' ');
  const m = FILING_PERIOD.exec(text.replace(/\s+/gu, ' '));
  const month = MONTHS[(m?.groups?.['month'] ?? '').toLowerCase()];
  if (m === null || month === undefined) {
    return null;
  }
  const from = Number(m.groups?.['from']);
  const to = Number(m.groups?.['to']);
  return from <= to ? isoOf(Number(m.groups?.['year']), month, to) : null;
}

/**
 * The date of the state's elections of `kind` whose filing period closes on `closesOn` (a track of
 * the parse context): the one date they share, or null when there is none or more than one.
 */
export function electionDateOf(
  kind: ElectionKind,
  closesOn: string,
  parse: ParseContext,
): string | null {
  const closing = new Set(
    parse.tracks.filter((track) => track.closesOn === closesOn).map((track) => track.electionKey),
  );
  const dates = new Set(
    parse.elections
      .filter((election) => election.kind === kind && closing.has(election.key))
      .map((election) => election.date),
  );
  const [only] = dates;
  return dates.size === 1 && only !== undefined ? only : null;
}

function columnOf(x: number): 'id' | 'name' | 'city' {
  if (x >= OK_SBE_COLUMNS.city) {
    return 'city';
  }
  return x >= OK_SBE_COLUMNS.name ? 'name' : 'id';
}

/** The texts of a row's name-column cells, joined by a space. */
function nameText(row: readonly Cell[]): string {
  return row
    .filter((cell) => columnOf(cell.x) === 'name')
    .map((cell) => cell.text)
    .join(' ')
    .trim();
}

function isCandidateRow(row: readonly Cell[]): boolean {
  const [first] = row;
  return first !== undefined && columnOf(first.x) === 'id' && FILING_NUMBER.test(first.text);
}

/** The words of a district heading before its county list: `DISTRICT 1, OFFICE 1`. */
function headingHead(text: string): string {
  const at = text.indexOf(' - ');
  return (at === -1 ? text : text.slice(0, at)).trim();
}

type Read = { row: AllowedFilingRow; electionKind: ElectionKind; officeHint: string | null };

/** A candidate line read so far: its name may continue on the next line. */
type Pending = {
  name: string[];
  officeText: string;
  districtText: string | null;
  jurisdictionText: string;
  label: string | null;
};

/** The rows and unparsed lines of one part (the reader of the saved book's layout). */
function parsePart(
  part: BodyPart,
  parse: ParseContext,
  partyLabels: Set<string>,
): { rows: Read[]; errors: number } {
  const closesOn = filingClosesOn(part.pages[0]);
  if (closesOn === null) {
    throw new FilingFormatError('the book cover names no filing period');
  }
  const dates = {
    primary: electionDateOf('primary', closesOn, parse),
    general: electionDateOf('general', closesOn, parse),
  };
  // The cover and notice pages come before the first page that lists a candidate.
  const firstListed = part.pages.findIndex((page) => page.rows.some(isCandidateRow));
  const rows: Read[] = [];
  let errors = 0;
  let title: string | null = null;
  let heading: string | null = null;
  let label: string | null = null;
  let pending: Pending | null = null;

  const flush = (): void => {
    if (pending === null) {
      return;
    }
    const read = pending;
    pending = null;
    const name = read.name.join(' ').replace(/\s+/gu, ' ').trim();
    const kind: ElectionKind = read.label === OK_SBE_INDEPENDENT ? 'general' : 'primary';
    const electionDate = dates[kind];
    if (name === '' || electionDate === null) {
      errors += 1;
      return;
    }
    const draft: AllowedFilingRow = {
      name,
      ...nameParts(name, OK_SBE_NAME_FORMAT),
      office_text: read.officeText,
      district_text: read.districtText,
      jurisdiction_text: read.jurisdictionText,
      party: read.label === null ? null : okSbeParty(read.label),
      // The book states the filing period, not each candidate's day.
      filed_on: null,
      status: OK_SBE_PRESENCE,
      election_date: electionDate,
      source_url: part.url,
    };
    rows.push({ row: draft, electionKind: kind, officeHint: resolveOffice(draft, parse) });
  };

  if (firstListed === -1) {
    return { rows, errors };
  }
  for (const page of part.pages.slice(firstListed)) {
    page.rows.forEach((row, index) => {
      const [first] = row;
      if (first === undefined) {
        return;
      }
      const text = row.map((cell) => cell.text).join(' ');
      if (isCandidateRow(row)) {
        flush();
        if (title === null) {
          errors += 1;
          return;
        }
        if (label !== null) {
          partyLabels.add(label);
        }
        const district = DISTRICT_HEADING.exec(heading ?? '');
        const county = heading !== null && COUNTY_HEADING.test(heading);
        pending = {
          name: [nameText(row)],
          officeText: heading === null ? title : `${title} ${headingHead(heading)}`,
          districtText: district === null ? null : `District ${String(Number(district[1]))}`,
          jurisdictionText: county && heading !== null ? heading : JURISDICTION,
          label,
        };
        return;
      }
      const column = columnOf(first.x);
      if (column === 'name' && first.x < CONTINUATION_BEFORE) {
        // A wrapped name: every cell in the name column, right after its candidate line.
        if (pending === null || row.some((cell) => columnOf(cell.x) !== 'name')) {
          errors += 1;
          return;
        }
        pending.name.push(nameText(row));
        return;
      }
      flush();
      if (column === 'id') {
        if (OK_SBE_PARTY_LABELS.includes(text)) {
          label = text;
        } else {
          heading = text;
          label = null;
        }
        return;
      }
      if (index === 0 && TITLE.test(text)) {
        title = text;
        heading = null;
        label = null;
        return;
      }
      // Anything else on a listing page is a line the reader does not know.
      errors += 1;
    });
  }
  flush();
  return { rows, errors };
}

/** Pure: the combined body of the book to allow-listed rows. */
function parseOkSbe(raw: Uint8Array, parse: ParseContext): ParseResult {
  const partyLabels = new Set<string>();
  const filings = new Map<string, ParsedFiling>();
  let errors = 0;
  for (const part of bodyParts(raw)) {
    const result = parsePart(part, parse, partyLabels);
    errors += result.errors;
    for (const read of result.rows) {
      const key = filingKey({
        state: OK_SBE_STATE,
        source: OK_SBE_SOURCE_ID,
        electionDate: read.row.election_date,
        officeText: read.row.office_text,
        rawName: read.row.name,
      });
      if (filings.has(key)) {
        errors += 1;
        continue;
      }
      filings.set(key, { ...read, facts: [] });
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

/** The adapter with its own fetcher (the run's when null). */
export function createOkSbe(deps: OkSbeDeps): FilingAdapter & MultiPartSource {
  return {
    id: OK_SBE_SOURCE_ID,
    state: OK_SBE_STATE,
    class: 'fragmented',
    // The Board answers ETag and Last-Modified for the book (the archiver's sidecars record both).
    conditional: true,
    // County, municipal and school candidates file with the county election boards.
    coversLocalOffices: false,
    fetch: (ctx) => fetchOkSbe(ctx, deps),
    parse: parseOkSbe,
    combineParts: combineOkSbeRawParts,
  };
}

/** Oklahoma's Candidate List Book adapter; its fetch uses the run's fetcher. */
export const okSbe: FilingAdapter & MultiPartSource = createOkSbe({ fetcher: null });
