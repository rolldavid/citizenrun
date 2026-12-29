// The shared row of the state-published directories of local officials, and the helpers every
// directory reader uses: name splitting, official links, the personal-data guard (D-084) and the
// fetch outcome. A row holds only what its directory states, with the line it came from as the
// quote; anything the directory leaves out is null (never a guess). No contact field exists in the
// type: phones, emails and street addresses are dropped at parse, and a row whose text still
// carries one is dropped whole by `cleanRows`.
import {
  SOURCE_URL_MAX,
  assertNever,
  looksPersonal,
  parseName,
  parseSafeUrl,
} from '@citizenrun/shared';
import type { Suffix } from '@citizenrun/shared';
import type { FetchClass, FetchRequest, FetchResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { isSuspiciousDomain } from '../../crawlers/domain-guard.ts';

/** The kind of local unit a directory row is about, as the directory names it. */
export type DirectoryUnitKind =
  | 'county'
  | 'city'
  | 'town'
  | 'village'
  | 'township'
  | 'borough'
  | 'municipality'
  | 'school_district'
  | 'special_district';

export type DirectoryUnit = {
  /** Postal code of the state. */
  readonly state: string;
  /** The unit's name as the directory writes it, without the kind (`Adelanto`, `Allegany`). */
  readonly name: string;
  readonly kind: DirectoryUnitKind | null;
  /** The county the unit lies in, as written; null when the directory does not say. */
  readonly county: string | null;
};

/** A person's name as written and its parts from the shared name parser. */
export type HolderName = {
  readonly full: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: Suffix | null;
  readonly nickname: string | null;
};

export type SelectionMethod = 'elected' | 'appointed';

/**
 * One office, holder or unit fact of a directory, as the directory states it. A row about a unit as
 * a whole (its form of government, its body's size) has `officeTitle` null; a row about an office
 * with no holder named has `holder` null.
 */
export type DirectoryRow = {
  /** The directory's key (`DirectorySource.key`). */
  readonly directory: string;
  readonly unit: DirectoryUnit;
  /** The office's title as written (`Board of Supervisors`, `Mayor`, `Assessor`). */
  readonly officeTitle: string | null;
  /** The governing body's name as written (`City Council`, `Board of County Commissioners`). */
  readonly bodyName: string | null;
  /** The seat, district, ward or position label as written (`District 2`, `At Large`). */
  readonly seat: string | null;
  readonly holder: HolderName | null;
  /** The holder's role on the body as written (`President`, `Vice Mayor`, `Acting`). */
  readonly role: string | null;
  /** The party letter or name the directory prints beside the holder. */
  readonly party: string | null;
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as precise as written. */
  readonly termStart: string | null;
  readonly termEnd: string | null;
  /** The length of the office's term in years, when stated. */
  readonly termYears: number | null;
  /** True when the directory says the body's terms are staggered. */
  readonly staggered: boolean | null;
  readonly selection: SelectionMethod | null;
  /** The month (1 to 12) the unit's or seat's election is held in, when stated. */
  readonly electionMonth: number | null;
  /** The years the directory lists an election for this office or seat, ascending. */
  readonly electionYears: readonly number[];
  /** How many seats the directory lists for this office or seat in each of `electionYears`. */
  readonly seatsByYear: Readonly<Record<string, number>> | null;
  /** The election method as written (`Plurality`, `Nonpartisan primary`). */
  readonly electionMethod: string | null;
  /** How the body's members are elected, as written (`AL/D`, `At large`). */
  readonly electedFrom: string | null;
  /** The form of government as written (`Council Manager`, `Code Home Rule`). */
  readonly formOfGovernment: string | null;
  /** The number of members of the body, when stated. */
  readonly bodySize: number | null;
  /** The body's regular meeting schedule as written. */
  readonly meetingSchedule: string | null;
  /** The unit's official site (https). */
  readonly unitSite: string | null;
  /** The governing body's official page (https). */
  readonly bodyPage: string | null;
  /** The office's own page (https), such as a county auditor's page. */
  readonly officePage: string | null;
  /** The page or file the row was read from (https). */
  readonly sourceUrl: string;
  /** The exact text the row's values came from. */
  readonly quote: string;
  /** The date the source was read, `YYYY-MM-DD`. */
  readonly readOn: string;
  /** Original save time of a verified hand save, retained across later replays. */
  readonly savedAt?: string;
  /** The date the directory states its contents are as of, when older than the read. */
  readonly asOf: string | null;
  /**
   * True ONLY when the official source explicitly states this seat is vacant (`holder: null`).
   * Never inferred from silence, missing cards, or unparseable text.
   */
  readonly vacant?: boolean;
};

type RowRequired = 'directory' | 'unit' | 'sourceUrl' | 'quote' | 'readOn';

/** A row with every field the caller leaves out set to null (or empty, for the year list). */
export function directoryRow(
  fields: Pick<DirectoryRow, RowRequired> & Partial<Omit<DirectoryRow, RowRequired>>,
): DirectoryRow {
  return {
    officeTitle: null,
    bodyName: null,
    seat: null,
    holder: null,
    role: null,
    party: null,
    termStart: null,
    termEnd: null,
    termYears: null,
    staggered: null,
    selection: null,
    electionMonth: null,
    electionYears: [],
    seatsByYear: null,
    electionMethod: null,
    electedFrom: null,
    formOfGovernment: null,
    bodySize: null,
    meetingSchedule: null,
    unitSite: null,
    bodyPage: null,
    officePage: null,
    asOf: null,
    ...fields,
  };
}

/** Whitespace (including no-break spaces) collapsed to single spaces, trimmed. */
export function words(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

/**
 * Returns the ISO date one calendar year before `readOn` (`YYYY-MM-DD`), clamping Feb 29 to Feb 28.
 */
export function readerTermFloorDate(readOn: string): string {
  const year = Number(readOn.slice(0, 4)) - 1;
  const month = Number(readOn.slice(5, 7));
  const day = Number(readOn.slice(8, 10));
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(day, maxDay)).padStart(2, '0')}`;
}

/**
 * True when a printed `termEnd` (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) ended strictly more than one
 * year before `readOn`. Roster readers drop only rows older than this one-year floor so stage 9
 * decides the 60-day past-term hold and turnover placement for recently ended terms.
 */
export function isTermEndBeyondReaderFloor(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return false;
  const floor = readerTermFloorDate(readOn);
  if (termEnd.length === 10) return termEnd < floor;
  if (termEnd.length === 7) return termEnd < floor.slice(0, 7);
  if (termEnd.length === 4) return termEnd < floor.slice(0, 4);
  return false;
}

const NAME_WORD =
  /^(?:[\p{Lu}][\p{L}'’.-]*|[\p{Lu}]\.|(?:de|del|della|der|di|du|da|das|dos|el|la|las|le|los|van|von|st\.?|ter|ten|y|bin|ibn|al|mac)|(?:d|l)['’][\p{Lu}][\p{L}'’.-]*|(?:al|el)-[\p{Lu}][\p{L}'’.-]*|\(?["“][\p{L}'’.-]+["”]\)?|\(?['‘][\p{L}'’.-]+['’]\)?|\([\p{L}'’.-]+\))$/u;

/**
 * True ONLY when a name/holder cell explicitly states that the seat is vacant on the official
 * page. Never matches empty strings, missing rows, or generic non-name words.
 */
export function isExplicitVacancyText(raw: string): boolean {
  const cleaned = words(raw).replace(/^[-–—:()[\]\s]+|[-–—:()[\]\s]+$/gu, '');
  if (cleaned === '') return false;
  return /^(?:vacant(?:\s+(?:seat|position|office|district|ward))?|vacancy|(?:seat|position|office)\s+(?:is\s+)?(?:currently\s+)?vacant|currently\s+vacant|unfilled(?:\s+(?:seat|position|office))?)$/iu.test(
    cleaned,
  );
}

/** Comma in a directory name is allowed only for an unambiguous generational suffix. */
export function hasUnsafeComma(name: string, holder: Pick<HolderName, 'suffix'>): boolean {
  return (
    name.includes(',') &&
    (!/^[^,]+, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/u.test(name) || holder.suffix === null)
  );
}

/**
 * A person's name as written, split by the shared name parser (first-last order: a comma in a
 * directory line separates a credential or a role, never a surname). Null when the text does not
 * read as a name: no letters, a digit, a lower-case word outside the surname particles, or more
 * than seven words.
 */
export function holderName(raw: string): HolderName | null {
  const full = words(raw).replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  if (full === '' || /\d/u.test(full) || looksPersonal(full)) return null;
  const tokens = full.split(' ');
  if (tokens.length < 2 || tokens.length > 7) return null;
  if (!tokens.every((token) => NAME_WORD.test(token.replace(/,$/u, '')))) return null;
  const parts = parseName(full, 'first_last');
  if (parts.last === null) return null;
  return { full, ...parts };
}

/**
 * An official link as written in a directory, as an https URL: a bare host gets `https://`, an
 * `http` link is read as `https` (every stored link is https). Null when it is not a safe URL or
 * looks like contact data.
 */
export function officialUrl(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  let text = words(raw).replace(/[),.;]+$/u, '');
  if (text === '' || text.includes('@') || /\s/u.test(text)) return null;
  if (/^http:\/\//iu.test(text)) text = `https://${text.slice('http://'.length)}`;
  else if (!/^https:\/\//iu.test(text)) {
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/:?#]|$)/iu.test(text)) return null;
    text = `https://${text}`;
  }
  const parsed = parseSafeUrl(text, SOURCE_URL_MAX);
  if (parsed === null || isSuspiciousDomain(parsed.url)) return null;
  return parsed.url;
}

const STRING_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'role',
  'party',
  'electionMethod',
  'electedFrom',
  'formOfGovernment',
  'meetingSchedule',
  'quote',
] as const satisfies readonly (keyof DirectoryRow)[];

/** True when any text of the row holds a phone, an email, a street address or a post office box. */
export function rowCarriesContact(row: DirectoryRow): boolean {
  if (
    STRING_FIELDS.some((field) => {
      const value = row[field];
      return value !== null && looksPersonal(value);
    })
  ) {
    return true;
  }
  if (row.holder !== null && looksPersonal(row.holder.full)) return true;
  return [row.unit.name, row.unit.county].some((v) => v !== null && looksPersonal(v));
}

/** The rows with no contact data, and how many were dropped for carrying some (D-084). */
export function cleanRows(rows: readonly DirectoryRow[]): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
} {
  const kept = rows.filter((row) => !rowCarriesContact(row));
  return { rows: kept, droppedContact: rows.length - kept.length };
}

/** The lines with no contact data in them, for a report of what could not be read. */
export function withoutContact(lines: readonly string[]): string[] {
  return lines.filter((line) => !looksPersonal(line));
}

/** How a directory's published terms were read (D-331 rule 6). */
export type DirectoryTerms = {
  readonly decision: 'allow' | 'refuse' | 'no_terms_found';
  /** The page the terms were read on; null when no terms page was found. */
  readonly url: string | null;
  /** The sentence that decided it; null when none was found. */
  readonly sentence: string | null;
  readonly readOn: string;
};

/** The DirectoryRow fields a directory states, for the sources register. */
export type DirectoryField = Exclude<
  keyof DirectoryRow,
  'directory' | 'unit' | 'sourceUrl' | 'quote' | 'readOn' | 'savedAt'
>;

/** What the sources register records for one directory. */
export type DirectorySource = {
  readonly key: string;
  readonly state: string;
  readonly name: string;
  readonly publisher: string;
  /** The page or file each read starts from. */
  readonly url: string;
  readonly hosts: readonly string[];
  readonly form: 'html' | 'pdf' | 'csv' | 'xls' | 'xlsx' | 'json';
  readonly cadence: 'daily' | 'weekly' | 'monthly' | 'on_publication';
  readonly terms: DirectoryTerms;
  readonly fields: readonly DirectoryField[];
  /** Why the directory is read the way it is, in one or two sentences. */
  readonly notes: string;
};

/** Counts every read reports. */
export type DirectoryCounts = {
  /** Pages or files read. */
  readonly documents: number;
  readonly rows: number;
  readonly holders: number;
  /** Rows dropped because they still carried contact data. */
  readonly droppedContact: number;
  /** Lines that named something the reader could not read as a holder or a fact. */
  readonly unread: number;
};

/** Old-to-new normalized name-key transition recorded when a reader turns surname-first names. */
export type PersonKeyChange = {
  readonly personId: string;
  readonly oldName: string;
  readonly newName: string;
  readonly oldNameKey: string;
  readonly newNameKey: string;
};

/** What one read of a directory came to. */
export type DirectoryRead =
  | {
      readonly kind: 'ok';
      readonly directory: string;
      readonly rows: readonly DirectoryRow[];
      readonly counts: DirectoryCounts;
      /** Pages the host refused or challenged, which need a fetch from another network, and pages that failed. */
      readonly refused: readonly string[];
      readonly failed: readonly string[];
      /** The lines that could not be read, for the coverage report (no contact data). */
      readonly unreadLines: readonly string[];
      /** Old-to-new name-key transitions so renamed people keep a single roster key and page. */
      readonly personKeyChanges?: readonly PersonKeyChange[];
    }
  /** The directory's terms forbid automated collection: no request is made (D-331 rule 6). */
  | { readonly kind: 'terms_refused'; readonly directory: string; readonly sentence: string }
  /** The host refused the first request (a challenge or a 403): it needs a fetch from another network. */
  | {
      readonly kind: 'refused';
      readonly directory: string;
      readonly url: string;
      readonly status: number | null;
    }
  /** The host's count for the day is spent; read again on the next run. */
  | { readonly kind: 'deferred'; readonly directory: string }
  | { readonly kind: 'fetch_error'; readonly directory: string; readonly url: string }
  /** The start page no longer links what the reader reads. */
  | { readonly kind: 'not_found'; readonly directory: string; readonly url: string }
  /** The file the reader fetched is not laid out as the reader reads it. */
  | { readonly kind: 'format'; readonly directory: string; readonly url: string }
  /** The reader stopped on an error it does not name; the state's other readers still run. */
  | { readonly kind: 'failed'; readonly directory: string };

export type FetchFailure =
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

/** A fetch result that is not a body, as a directory read outcome. */
export function failureOf(url: string, result: Exclude<FetchResult, { kind: 'ok' }>): FetchFailure {
  if (result.kind === 'disallowed') {
    if (result.reason === 'daily_cap' || result.reason === 'retry_later')
      return { kind: 'deferred' };
    if (result.reason === 'blocked_host' || result.reason === 'local_only') {
      return { kind: 'refused', url, status: null };
    }
    return { kind: 'fetch_error', url };
  }
  if (result.kind === 'challenge') return { kind: 'refused', url, status: result.status };
  if (result.kind === 'error' && result.status === 403)
    return { kind: 'refused', url, status: 403 };
  return { kind: 'fetch_error', url };
}

/** A body read through the fetcher (robots.txt recorded, the host's pace and daily count). */
export type FetchedBody =
  | {
      readonly kind: 'ok';
      readonly url: string;
      readonly finalUrl: string;
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
    }
  | FetchFailure;

/** Fetches `url` and reads its stored body back from the bucket. */
export async function fetchBody(
  ctx: RunContext,
  url: string,
  opts: { readonly class: FetchClass; readonly maxBytes: number; readonly state: string },
): Promise<FetchedBody> {
  const request: FetchRequest = {
    url,
    class: opts.class,
    maxBytes: opts.maxBytes,
    state: opts.state,
  };
  const result = await ctx.fetcher.fetch(request);
  if (result.kind === 'not_modified') return { kind: 'fetch_error', url };
  if (result.kind !== 'ok') return failureOf(url, result);
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return { kind: 'fetch_error', url };
  return { kind: 'ok', url, finalUrl: result.finalUrl, bytes, contentType: result.contentType };
}

/** The counts of a finished read. */
export function countsOf(
  rows: readonly DirectoryRow[],
  documents: number,
  droppedContact: number,
  unread: number,
): DirectoryCounts {
  return {
    documents,
    rows: rows.length,
    holders: rows.filter((row) => row.holder !== null).length,
    droppedContact,
    unread,
  };
}

/** The outcome of a read whose start page or file could not be had. */
export function readFailure(directory: string, failure: FetchFailure): DirectoryRead {
  switch (failure.kind) {
    case 'refused':
      return { kind: 'refused', directory, url: failure.url, status: failure.status };
    case 'deferred':
      return { kind: 'deferred', directory };
    case 'fetch_error':
      return { kind: 'fetch_error', directory, url: failure.url };
    default:
      return assertNever(failure);
  }
}
