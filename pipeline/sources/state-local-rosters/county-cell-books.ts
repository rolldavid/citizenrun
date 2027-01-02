// County handbooks whose officers can only be read cell by cell: joining all text items of a PDF
// row puts two people into one name, or pairs a name with a neighbouring title.
//
// Dispatched from `county-local-directories.ts` when `entry.shape === 'cell_book'`.
//
// One rule holds for every layout: a name is taken only together with the title printed for it,
// and any title outside the closed elected list closes the active running title. Street addresses,
// phone numbers, and email addresses are discarded immediately in memory.
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { isTermCurrentForElection } from '../../stages/local/roster-retention.ts';
import {
  cleanHolderWithNameFallback,
  finalizeDirectoryRead,
  isPdfBytes,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  isTermEndBeyondReaderFloor,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
} from './types.ts';

export type Cell = { readonly x: number; readonly y: number; readonly text: string };
export type CellRow = readonly Cell[];

/** Text items of one row become one cell while the horizontal gap between them is smaller than this. */
const CELL_GAP = 9;

export function cellRows(rows: readonly PdfLine[]): CellRow[] {
  return rows
    .map((row) => {
      const cells: { x: number; y: number; end: number; text: string }[] = [];
      for (const item of [...row].sort((a, b) => a.x - b.x)) {
        if (item.str.trim() === '') continue;
        const last = cells.at(-1);
        const gap = last === undefined ? Infinity : item.x - last.end;
        if (last !== undefined && gap < CELL_GAP) {
          last.text += (gap > 0.8 && !/\s$/u.test(last.text) ? ' ' : '') + item.str;
          last.end = item.x + item.width;
        } else {
          cells.push({ x: item.x, y: item.y, end: item.x + item.width, text: item.str });
        }
      }
      return cells
        .map((c) => ({ x: c.x, y: c.y, text: words(c.text) }))
        .filter((c) => c.text !== '');
    })
    .filter((row) => row.length > 0);
}

type Title = {
  readonly office: string;
  readonly body: string | null;
  readonly seat: string | null;
  readonly role: string | null;
  /** One holder only: a second name under the same title means the title was misread. */
  readonly single: boolean;
};

type Kind = DirectoryUnitKind;

const seatOf = (text: string): string | null => {
  const ward = /\b(ward|district|dist\.?|place|precinct)\s*#?\s*(\d{1,2}|[IVX]{1,4})\b/iu.exec(
    text,
  );
  const kindWord = ward?.[1];
  const label = ward?.[2];
  if (kindWord !== undefined && label !== undefined) {
    const firstChar = kindWord[0] ?? '';
    const word = /^d/iu.test(kindWord)
      ? 'District'
      : firstChar.toUpperCase() + kindWord.slice(1).toLowerCase();
    return `${word} ${label}`;
  }
  return /\bat[- ]large\b/iu.test(text) ? 'At Large' : null;
};

/** The closed elected title list. Null means not an elected title of this kind of place. */
export function titleOf(raw: string, kind: Kind, state: string): Title | null {
  if (/appoint|deputy|former|acting|multi|asst|assistant|co-?op/iu.test(raw)) return null;
  const seat = seatOf(raw);
  const t = words(raw)
    .replace(
      /\s*(?:–|—|-)?\s*\b(ward|district|dist\.?|place|precinct)\s*#?\s*(?:\d{1,2}|[IVX]{1,4})\b/iu,
      '',
    )
    .replace(/\s+\d{2}-\d{2}$/u, '')
    .replace(/\s*\bat[- ]large\b/iu, '')
    .replace(/[\s:;.,–—-]+$/u, '')
    .toLowerCase()
    .replace(/^(?:(?:[a-z.]+ )?(?:township|town)|village|city) (?=\S)(?!council)/u, '');
  const one = (office: string, body: string | null = null, role: string | null = null): Title => ({
    office,
    body,
    seat,
    role,
    single: true,
  });
  const many = (office: string, body: string): Title => ({
    office,
    body,
    seat,
    role: null,
    single: false,
  });
  if (kind === 'school_district') {
    return /^(?:board )?(?:members?|trustees?)$|^board of education$|^board$/u.test(t)
      ? many('Board Member', 'School Board')
      : null;
  }
  if (kind === 'township') {
    if (t === 'supervisor') return one('Supervisor');
    if (t === 'clerk') return one('Clerk');
    if (t === 'treasurer' && state === 'MI') return one('Treasurer');
    if (/^trustees?$/u.test(t)) return many('Trustee', 'Township Board');
    if (state === 'IL' && /^(?:highway|road) comm(?:issioner|\.)?$/u.test(t)) {
      return one('Highway Commissioner');
    }
    if (state === 'IL' && t === 'assessor') return one('Assessor');
    return null;
  }
  if (kind === 'town' && state === 'WI') {
    if (/^chair(?:man|person|woman)?$/u.test(t)) {
      return one('Town Board Chair', 'Town Board', 'Chair');
    }
    if (/^(?:\d )?supervisors?(?: (?:\d|i{1,3}|iv))?$/u.test(t)) {
      return many('Supervisor', 'Town Board');
    }
    if (t === 'clerk') return one('Clerk');
    if (t === 'treasurer') return one('Treasurer');
    return null;
  }
  if (t === 'mayor') return one('Mayor');
  // An incorporated town of Illinois has a president and trustees like a village.
  if (kind === 'village' || (kind === 'town' && state === 'IL')) {
    if (/^(?:trustee )?president$/u.test(t)) {
      return one('Village President', 'Village Board', 'President');
    }
    if (/^trustees?$/u.test(t)) return many('Trustee', 'Village Board');
    if (/^council$/u.test(t)) return many('Trustee', 'Village Council');
  }
  if (/^(?:city )?council(?:\s?members?)?$|^councilmembers?$/u.test(t)) {
    return many('Councilmember', 'City Council');
  }
  if (/^(?:city )?council pres(?:ident|\.)?$/u.test(t)) {
    return { ...many('Councilmember', 'City Council'), role: 'President' };
  }
  if (/^alder(?:man|men|person|persons|woman)$/u.test(t)) {
    return many('Alderperson', 'City Council');
  }
  if (/^commissioners?$/u.test(t)) {
    return many('Commissioner', kind === 'village' ? 'Village Board' : 'City Commission');
  }
  if (t === 'clerk') return one('Clerk');
  if (t === 'treasurer') return one('Treasurer');
  return null;
}

const NOT_A_PERSON =
  /\b(?:vacant|open|res|resigned|information|provided|township|town|village|city|county|district|department|school|community|municipal|memorial|acting|interim|former|retired|deceased|board|office|street|road|avenue|llc|inc|services?|consult\w*|apprais\w*|assess\w*|inspect\w*|division|police|email|phone|fax|website|meetings?|term|precinct|judges?|council|officials?|continued|cont)\b/iu;

/** A street line whose number stands in another cell. Lane, Way and Street are family names too. */
const STREET_END = /\s(?:Rd|Ave|Ln|Hwy|Blvd|Pkwy|Ct|Cir|Trl|Terr|Apt|Box)\.?$/u;

const INLINE_CONTACT_TAIL =
  /\s+(?:\S+@\S+|(?:ph(?:one)?|tel|cell|fax|email|e-mail)\s*[:.]?)\b.*$/iu;

/** Strips inline email or phone tails before passing text to `personIn`. */
function stripInlineContact(raw: string): string {
  return raw.replace(INLINE_CONTACT_TAIL, '').trim();
}

/** A printed name without its remarks, or null when the cell is not the name of one person. */
export function personIn(raw: string): string | null {
  const text = words(raw.replace(/[“”"]/gu, '"').replace(/[‘’]/gu, "'"))
    .replace(
      /\s*\((?:a\s*p\s*p\s*t|appointed|elected|exp|unexpired|chair|vice|clerk|treas|pres|sec|\d)[^)]*\)?/giu,
      '',
    )
    .replace(/\s+[–—-]\s+app(?:t|ointed)\b.*$/iu, '')
    .replace(/\s*\((?:[RDI]|)\)\s*$/u, '')
    .replace(/^\*+\s*/u, '')
    .replace(/^(?:mayor|dr\.?|lt\.?|sgt\.?)\s+/iu, '')
    .replace(/[\s,;.:–—-]+$/u, (end) =>
      /^\./u.test(end) && /\b(?:Jr|Sr)$/u.test(raw.slice(0, -end.length)) ? '.' : '',
    );
  if (
    text === '' ||
    /[\d@/&|;]|,(?!\s*(?:Jr|Sr|II|III|IV)\b)/iu.test(text) ||
    STREET_END.test(text) ||
    NOT_A_PERSON.test(text)
  ) {
    return null;
  }
  const bare = text.replace(/\s*\([^)]*\)/gu, '').replace(/\s*"[^"]*"/gu, '');
  const tokens = bare.split(' ').filter((w) => !/^(?:jr|sr|ii|iii|iv)\.?,?$/iu.test(w));
  if (tokens.length < 2 || tokens.length > 5) return null;
  return words(bare);
}

type Unit = { readonly name: string; kind: Kind };

export type Taken = {
  readonly unit: Unit;
  readonly title: Title;
  readonly name: string;
  readonly termStart: string | null;
  readonly termEnd: string | null;
};

/** Largest board of its kind that state law allows when no explicit size map is passed. */
const DEFAULT_SIZE: Partial<Record<Kind, number>> = {
  township: 6,
  town: 5,
  village: 6,
  city: 14,
  school_district: 11,
};

/**
 * The day from which a name without a printed term proves nothing: part of these seats is voted
 * before it and the paper does not say which. Townships in IL and MI run to 2028 and 2029.
 */
const NEXT_TURNOVER: Readonly<Record<string, string>> = { IL: '2027-05-01', MI: '2027-11-02' };

/** Collects names under titles and applies the layout-independent guards. */
export class Officers {
  readonly taken: Taken[] = [];
  readonly held: string[] = [];
  readonly state: string;

  constructor(state: string) {
    this.state = state;
  }

  add(
    unit: Unit | null,
    title: Title | null,
    raw: string,
    termEnd: string | null = null,
    termStart: string | null = null,
  ): boolean {
    if (unit === null || title === null) return false;
    const name = personIn(raw);
    if (name === null) return false;
    this.taken.push({ unit, title, name, termStart, termEnd });
    return true;
  }

  /** Names contradicting their title or term bounds are held body by body; the rest stay. */
  checked(
    readOn: string,
    sizes: ReadonlyMap<string, number>,
    edition: string | null = null,
    turnoverHoldOn: string | null = null,
  ): Taken[] {
    const turnover = turnoverHoldOn ?? NEXT_TURNOVER[this.state] ?? null;
    const old = turnover !== null && readOn >= turnover && (edition === null || edition < turnover);
    const groups = new Map<string, Taken[]>();
    for (const t of this.taken) {
      const key = [
        t.unit.kind,
        t.unit.name.toLowerCase(),
        t.title.office,
        t.title.single ? '' : (t.title.body ?? ''),
      ].join('|');
      const list = groups.get(key) ?? [];
      const again = list.findIndex((o) => o.name.toLowerCase() === t.name.toLowerCase());
      if (again < 0) {
        list.push(t);
      } else {
        const existing = list[again];
        // A person printed twice in one council sits there once; two different wards prove none.
        if (existing !== undefined && existing.title.seat !== t.title.seat) {
          list[again] = { ...existing, title: { ...existing.title, seat: null } };
        }
      }
      groups.set(key, list);
    }
    // One name on both the board and a single office of the same place is an ambiguity in the paper.
    const placeOf = (t: Taken): string => `${t.unit.kind}|${t.unit.name}|${t.name}`.toLowerCase();
    const single = new Set(this.taken.filter((t) => t.title.single).map(placeOf));
    const twice = new Set(
      this.taken.filter((t) => !t.title.single && single.has(placeOf(t))).map(placeOf),
    );
    const out: Taken[] = [];
    for (const [key, list] of groups) {
      const first = list[0];
      if (first === undefined) continue;
      const limit = first.title.single
        ? 1
        : (sizes.get(`${first.unit.kind}|${first.unit.name.toLowerCase()}`) ??
          (first.unit.kind === 'town' && this.state === 'IL' ? 6 : DEFAULT_SIZE[first.unit.kind]) ??
          9);
      if (list.length > limit) {
        this.held.push(`${key}: ${String(list.length)} names for ${String(limit)}`);
        continue;
      }
      for (const t of list) {
        if (twice.has(placeOf(t))) {
          this.held.push(`${key}: one name on two offices`);
        } else if (t.termStart !== null && t.termStart > readOn) {
          this.held.push(`${key}: term starts ${t.termStart}`);
        } else if (
          t.termEnd !== null &&
          (isTermEndBeyondReaderFloor(t.termEnd, readOn) ||
            !isTermCurrentForElection(t.termEnd, null, readOn))
        ) {
          this.held.push(`${key}: term ended ${t.termEnd}`);
        } else if (
          old &&
          t.termEnd === null &&
          !((this.state === 'IL' || this.state === 'MI') && t.unit.kind === 'township')
        ) {
          this.held.push(`${key}: no term printed, voted since`);
        } else {
          out.push(t);
        }
      }
    }
    return out;
  }
}

const CONTINUED = /\s*\(?\bcon(?:['’]t|t['’]?d|tinued|t)\.?\)?\.?\s*$/iu;
const CAPS = /^[A-Z][A-Z .'’()-]+$/u;

const tidyPlace = (raw: string): string =>
  words(raw.replace(CONTINUED, '').replace(/[()]/gu, ' '))
    .toLowerCase()
    .replace(/(^|[\s.'-])([a-z])/gu, (_m, a: string, b: string) => a + b.toUpperCase())
    .replace(/\b(Of|The)\b/gu, (w) => w.toLowerCase());

/** `City of X`, `X Township`, `Town of X`: the place that a line names when it names nothing else. */
export function placeHeading(raw: string): Unit | null {
  const text = words(raw)
    .replace(/\s*[–—-]\s*DISTRICTS?\s*\d.*$/iu, '')
    .replace(CONTINUED, '');
  const front =
    /^(charter township|township|town|village|city) of (?:the village of )?([A-Za-z][A-Za-z .'’-]+)$/iu.exec(
      text,
    );
  const frontKind = front?.[1];
  const frontName = front?.[2];
  if (frontKind !== undefined && frontName !== undefined) {
    const word = frontKind.toLowerCase();
    const kind: Kind = word.includes('township')
      ? 'township'
      : word === 'town'
        ? 'town'
        : word === 'village'
          ? 'village'
          : 'city';
    return { name: tidyPlace(frontName), kind };
  }
  const back = /^([A-Za-z][A-Za-z .'’-]+?)(?: charter)? township$/iu.exec(text);
  const backName = back?.[1];
  return backName === undefined ? null : { name: tidyPlace(backName), kind: 'township' };
}

/** The two columns of a page one after the other. */
const columns = (page: readonly CellRow[], split: number): CellRow[][] =>
  [
    page.map((row) => row.filter((c) => c.x < split)),
    page.map((row) => row.filter((c) => c.x >= split)),
  ].map((rows) => rows.filter((row) => row.length > 0));

/** `11/2028`, `11/ 2028`: the vote is in that month, so the term counts as over when it begins. */
const monthEnd = (raw: string): string | null => {
  const m = /\b(\d{1,2})\/\s?(20\d{2})\b/u.exec(raw);
  const month = m?.[1];
  const year = m?.[2];
  return month === undefined || year === undefined ? null : `${year}-${month.padStart(2, '0')}-01`;
};

const MONTH_NUMBERS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/** Parses an ISO, `MM/DD/YYYY`, `MM/YYYY`, or `Month D, YYYY` date into `YYYY-MM-DD`. */
function parseCalendarDate(raw: string): string | null {
  const text = words(raw);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(text);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const mdy = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(text);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const named =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:(\d{1,2})(?:st|nd|rd|th)?,?\s+)?(20\d{2})\b/iu.exec(
      text,
    );
  const monthKey = named?.[1]?.toLowerCase();
  const namedYear = named?.[3];
  if (monthKey !== undefined && namedYear !== undefined) {
    const monthNum = MONTH_NUMBERS[monthKey];
    if (monthNum !== undefined) {
      const dayNum = (named?.[2] ?? '1').padStart(2, '0');
      return `${namedYear}-${monthNum}-${dayNum}`;
    }
  }
  return monthEnd(text);
}

/** Extracts an explicit future-starting term date printed on a Cherokee SC seat or holder line. */
function parseCherokeeTermStart(raw: string): string | null {
  const explicit =
    /\b(?:term\s+(?:begins?|starts?)|takes\s+office|effective|sworn\s+in|in\s+office|begins?|starts?)\s*[:-]?\s*([A-Za-z]+\.?\s+\d{1,2},?\s+20\d{2}|[A-Za-z]+\.?\s+20\d{2}|20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2})/iu.exec(
      raw,
    );
  if (explicit?.[1] !== undefined) {
    return parseCalendarDate(explicit[1]);
  }
  const range =
    /\b(20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|[A-Za-z]+\.?\s+\d{1,2},?\s+20\d{2})\s*(?:to|[-–—])\s*(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|[A-Za-z]+\.?\s+\d{1,2},?\s+20\d{2})/iu.exec(
      raw,
    );
  if (range?.[1] !== undefined) {
    return parseCalendarDate(range[1]);
  }
  return null;
}

type Pages = readonly (readonly CellRow[])[];
const textOf = (row: CellRow): string => row.map((c) => c.text).join(' ');

/** Places the census spells another way; the schools carry the same district number on both sides. */
const CENSUS_SPELLING: Readonly<Record<string, string>> = {
  Alvin: 'Alvan',
  'PEKIN PUBLIC SCHOOLS DISTRICT 108': 'Pekin Public School District108',
  'SOUTH PEKIN GRADE SCHOOL DISTRICT 137': 'South Pekin School District 137',
  'SPRINGLAKE SCHOOL DISTRICT 606': 'Spring Lake Community School District 606',
  'WASHINGTON SCHOOL DISTRICT 50': 'District 50 Schools',
  'WASHINGTON CENTRAL SCHOOL DISTRICT 51': 'Central School District 51',
  'WASHINGTON GRADE SCHOOL DISTRICT 52': 'Washington School District 52',
};

/** Vermilion, Illinois: two columns; a title line, then the name line, then address and phone. */
export function vermilion(pages: Pages, o: Officers): void {
  let section: 'township' | 'city' | null = null;
  let unit: Unit | null = null;
  let title: Title | null = null;
  let open = false;
  for (const page of pages) {
    const top = textOf(page[0] ?? []);
    if (/County Townships$/iu.test(top)) section = 'township';
    else if (/County Cities and Villages$/iu.test(top)) section = 'city';
    else if (
      section !== null &&
      !page.some((row) =>
        row.some((c) =>
          /^(?:trustees?|supervisor|clerk|city clerk|village clerk|mayor|president|alderm[ae]n)$/iu.test(
            c.text,
          ),
        ),
      )
    ) {
      section = null;
    }
    if (section === null) continue;
    for (const [n, column] of columns(page, 300).entries()) {
      const xs = column
        .filter((r) => !/^\d+$/u.test(textOf(r)))
        .map((r) => r[0]?.x)
        .filter((x): x is number => x !== undefined);
      if (xs.length === 0) continue;
      const left = Math.min(...xs);
      if (n === 0) open = false;
      for (const row of column) {
        const firstCell = row[0];
        if (firstCell === undefined) continue;
        const text = textOf(row).replace(CONTINUED, '');
        const inset = firstCell.x - left;
        if (inset > 35 && !/\d|^(?:st|nd|rd|th)$/iu.test(text)) {
          const tidy = tidyPlace(text);
          const head =
            placeHeading(text) ??
            (section === 'city' && personIn(`${text} x`) !== null
              ? { name: CENSUS_SPELLING[tidy] ?? tidy, kind: 'city' as Kind }
              : null);
          if (head !== null && titleOf(text, 'city', 'IL') === null) {
            if (unit === null || unit.name !== head.name || unit.kind !== head.kind) {
              unit = head;
              title = null;
            }
            open = false;
            continue;
          }
        }
        const ward = /^ward (\d)$/iu.exec(text);
        if (ward?.[1] !== undefined && title !== null && !title.single) {
          title = {
            office: title.office,
            body: title.body,
            seat: `Ward ${ward[1]}`,
            role: title.role,
            single: title.single,
          };
          open = true;
          continue;
        }
        const kind: Kind =
          section === 'township'
            ? 'township'
            : /president/iu.test(text) || /^trustees?$/iu.test(text)
              ? 'village'
              : (unit?.kind ?? 'city');
        const next = titleOf(text, kind, 'IL');
        if (next !== null) {
          if (kind === 'village' && unit !== null) unit.kind = 'village';
          title = next;
          open = true;
          continue;
        }
        if (
          /assessor|commissioner|clerk|treasurer|supervisor|administrator|attorney|engineer|chief|director|superintendent|manager|properties/iu.test(
            text,
          )
        ) {
          title = null;
          continue;
        }
        if (!open || title === null || /\d|\.{3}|…/u.test(text)) continue;
        o.add(unit, title, stripInlineContact(text));
        if (title.single) title = null;
      }
    }
  }
}

/**
 * Effingham, Illinois: `Supervisor:` and below it `2029 (R) Name`, with addresses in other cells.
 * A name without an end year is an appointed/hired officer and is not taken.
 */
export function effingham(pages: Pages, o: Officers): void {
  let unit: Unit | null = null;
  let title: Title | null = null;
  let live: 'places' | 'schools' | null = null;
  for (const page of pages) {
    const top = textOf(page[0] ?? []);
    if (/^(?:TOWNSHIPS|CITIES, TOWNS AND VILLAGES)$/u.test(top)) live = 'places';
    else if (/^SCHOOL DISTRICTS$/u.test(top)) live = 'schools';
    else if (/^[A-Z][A-Z -]{5,}$/u.test(top) && placeHeading(top) === null) live = null;
    if (live === null) continue;
    for (const row of page) {
      const firstCell = row[0];
      if (firstCell === undefined) continue;
      const text = firstCell.text;
      const front = /^(City|Village|Town) of ([A-Z][A-Za-z .]+?)\s*[-–]\s*\S/u.exec(text);
      const school =
        live === 'schools'
          ? /^([A-Z][A-Za-z .]+(?:District|Unit)[A-Za-z ]*(?:#\s?\d+)?(?: School District)?)(?:\s*[-–].*)?$/u.exec(
              text,
            )
          : null;
      const head: Unit | null =
        front?.[1] !== undefined && front[2] !== undefined
          ? {
              name: front[2],
              kind:
                front[1].toLowerCase() === 'village'
                  ? 'village'
                  : front[1].toLowerCase() === 'town'
                    ? 'town'
                    : 'city',
            }
          : school?.[1] !== undefined && !/Superintendent/u.test(text)
            ? { name: words(school[1]), kind: 'school_district' }
            : CAPS.test(text)
              ? placeHeading(text)
              : null;
      if (head !== null) {
        unit = head;
        title = null;
        continue;
      }
      const named = /^\*{0,2}\s*(20\d{2})\s*(?:\(\s*[A-Z]?\s*\)\s*)?(.*)$/u.exec(text);
      if (named?.[1] !== undefined) {
        const rawRest = named[2] ?? '';
        const name = rawRest !== '' ? rawRest : (row[1]?.text ?? '');
        o.add(
          unit,
          title,
          stripInlineContact(name)
            .replace(/,? (?:– )?appt\b.*$/iu, '')
            .replace(/\s\d.*$/u, ''),
          `${named[1]}-05-31`,
        );
        continue;
      }
      if (/^[A-Z]/u.test(text) && (firstCell.x < 76 || /^Board of Education:?$/u.test(text))) {
        title = titleOf(text.replace(/\s*[–-]\s*\S*@.*$/u, ''), unit?.kind ?? 'city', 'IL');
      }
    }
  }
}

/** Tazewell, Illinois: `Title Name, street, town` in one row; the place stands in capitals above. */
export function tazewell(pages: Pages, o: Officers): void {
  let section: Kind | null = null;
  let unit: Unit | null = null;
  const multi = new Set<string>();
  const found: { unit: Unit; title: Title; name: string }[] = [];
  for (const page of pages) {
    const top = textOf(page[0] ?? []);
    if (/^TOWNSHIP OFFICIALS$/u.test(top)) section = 'township';
    else if (/^OFFICERS OF CITIES AND VILLAGES/u.test(top)) section = 'city';
    else if (/^SCHOOL BOARDS OF/u.test(top)) section = 'school_district';
    else if (
      section !== null &&
      !page.some((r) => /^(?:Trustee|Member|Clerk)\b/u.test(r[0]?.text ?? ''))
    ) {
      section = null;
    }
    if (section === null) continue;
    for (const row of page) {
      const cells = row.filter((c) => c.x < (section === 'township' ? 400 : 225));
      const firstCell = cells[0];
      if (firstCell === undefined) continue;
      const first = firstCell.text;
      const joined = cells.map((c) => c.text).join(' ');
      const cut =
        /^(Supervisor|(?:Town |City |Village )?Clerk|Highway Comm|Road Comm|Assessor|Trustee|President|Mayor|Treasurer|Alderperson|Council Member|Commissioner|Member)\b\.?\s*(.*)$/u.exec(
          joined,
        );
      if (cut?.[1] === undefined) {
        if (
          CAPS.test(first) ||
          (section === 'school_district' && /^[A-Z][A-Z .\d-]+$/u.test(first))
        ) {
          unit = {
            name:
              section === 'school_district' ? (CENSUS_SPELLING[first] ?? first) : tidyPlace(first),
            kind: section,
          };
        }
        const shared = /^Multi-? ?Twp\.? Asses\S* (.+)$/iu.exec(
          joined.replace(/^Multi- /u, 'Multi-'),
        );
        const sharedHead = shared?.[1]?.split(',')[0];
        const who = sharedHead !== undefined ? personIn(stripInlineContact(sharedHead)) : null;
        if (who !== null) multi.add(who.toLowerCase());
        continue;
      }
      if (unit === null) continue;
      if (/^(?:President|Trustee)$/u.test(cut[1]) && section === 'city') unit.kind = 'village';
      const title = titleOf(cut[1], unit.kind, 'IL');
      const rawHolder = stripInlineContact(cut[2] ?? '')
        .replace(/\s*\d.*$/u, '')
        .replace(/,(?!\s*(?:Jr|Sr|I{2,3})\b).*$/u, '');
      const name = personIn(rawHolder);
      if (title !== null && name !== null) found.push({ unit, title, name });
    }
  }
  // An assessor printed as the shared multi-township assessor does not hold a single-township seat.
  for (const f of found) {
    if (!(f.title.office === 'Assessor' && multi.has(f.name.toLowerCase()))) {
      o.add(f.unit, f.title, f.name);
    }
  }
}

/** Grundy, Illinois: title, name, and end year in three columns; `(APPOINTED)` may stand below. */
export function grundy(pages: Pages, o: Officers): void {
  let unit: Unit | null = null;
  let title: Title | null = null;
  let last: { title: Title; unit: Unit; at: number } | null = null;
  for (const page of pages) {
    for (const row of page) {
      const first = row[0];
      if (first === undefined) continue;
      const lead = first.x < 60;
      const head = lead ? null : placeHeading(first.text);
      if (head !== null) {
        unit = head;
        title = null;
        last = null;
        continue;
      }
      if (
        /\b(?:DISTRICT|DISTRICTS|SCHOOL|LIBRARY|COUNTY|OFFICIALS|SQUAD)\b/u.test(first.text) &&
        !lead
      ) {
        unit = null;
        title = null;
        continue;
      }
      const name = lead ? row[1] : row[0];
      if (lead) {
        if (/^\(?APPOINTED\)?$/u.test(first.text)) {
          if (last !== null) o.taken.splice(last.at, 1);
          last = null;
          title = null;
          continue;
        }
        title = unit === null ? null : titleOf(first.text, unit.kind, 'IL');
        last = null;
      }
      if (name === undefined || unit === null || title === null || name.x < 100) continue;
      const trailingText = textOf(row.filter((c) => c.x > name.x));
      const yearSource = trailingText !== '' ? trailingText : name.text.replace(/\([^)]*\)/gu, '');
      const year = /\b(20\d{2})\s*$/u.exec(yearSource)?.[1];
      const at = o.taken.length;
      if (
        o.add(
          unit,
          title,
          stripInlineContact(name.text.replace(/\s*(?:\(\s*\d{1,2}\/\s?\d{4}\))?\s*20\d{2}$/u, '')),
          year === undefined ? null : `${year}-05-31`,
        ) &&
        title.single
      ) {
        last = { title, unit, at };
        title = null;
      }
    }
  }
}

/** Michigan villages voted on this day; the March 2026 Oakland directory predates it. */
const VILLAGES_VOTED = '2026-11-03';

/** Cities of Oakland that elect in November of even years; all others elect in odd years. */
const EVEN_YEAR_CITIES: ReadonlySet<string> = new Set(['Clarkston', 'Keego Harbor', 'Sylvan Lake']);

/** Oakland, Michigan: two names in two cells of one row; officers behind a line of dots. */
export function oakland(pages: Pages, o: Officers): void {
  let unit: Unit | null = null;
  let board: Title | null = null;
  for (const page of pages) {
    for (const row of page) {
      const firstCell = row[0];
      if (firstCell === undefined) continue;
      const first = firstCell.text;
      const head = placeHeading(first);
      if (head !== null) {
        unit = CAPS.test(first) ? head : null;
        board = null;
        continue;
      }
      if (/^(?:DISTRICT COURT|CITIES|TOWNSHIPS|VILLAGES|SCHOOL)\b/u.test(first)) {
        board = null;
        if (!/^DISTRICT/u.test(first)) unit = null;
        continue;
      }
      if (unit === null) continue;
      if (/(?:\.\s*){4,}/u.test(first)) {
        const parts = textOf(row).split(/(?:\s*\.){3,}\s*/u);
        const leadPart = parts[0];
        const tailPart = parts.at(-1);
        const title = leadPart !== undefined ? titleOf(leadPart, unit.kind, 'MI') : null;
        // Clerks and treasurers of cities and villages are appointed here; only townships elect them.
        if (unit.kind === 'township' && parts.length > 1 && tailPart !== undefined) {
          o.add(unit, title, stripInlineContact(tailPart));
        }
        board = null;
        continue;
      }
      if (/^(?:COUNCIL|COMMISSIONERS|TRUSTEES)$/u.test(first) && row.length === 1) {
        board = titleOf(first, unit.kind, 'MI');
        continue;
      }
      if (board === null) continue;
      for (const cell of row) {
        // The mayor appoints a deputy mayor; listed with the council but holds no council seat.
        if (/,\s*Deputy Mayor$/u.test(cell.text)) continue;
        const m =
          /^(.+?),\s*(Mayor|(?:Vice )?President|(?:Mayor |President )?Pro Tem|Trustee)$/u.exec(
            cell.text,
          );
        const role = m?.[2] ?? null;
        const title: Title =
          role === 'Mayor'
            ? { office: 'Mayor', body: null, seat: null, role: null, single: true }
            : role === 'President' && unit.kind === 'village'
              ? {
                  office: 'Village President',
                  body: 'Village Board',
                  seat: null,
                  role: 'President',
                  single: true,
                }
              : { ...board, role: role === 'Trustee' ? null : role };
        // Michigan villages and even-year Oakland cities voted in Nov 2026; the paper prints no term.
        const termEnd =
          unit.kind === 'village' || (unit.kind === 'city' && EVEN_YEAR_CITIES.has(unit.name))
            ? VILLAGES_VOTED
            : null;
        o.add(unit, title, stripInlineContact(m?.[1] ?? cell.text), termEnd);
      }
    }
  }
}

/** `Name | Ward I | 11/2028 | 4yrs`: a council or school row is a name with its own term. */
function termRow(row: CellRow, unit: Unit | null, board: Title | null, o: Officers): void {
  if (board === null) return;
  const at = row.findIndex((c) => /^\d{1,2}\/\s?20\d{2}$/u.test(c.text));
  const nameCell = row[0];
  const termCell = at >= 1 ? row[at] : undefined;
  if (at < 1 || nameCell === undefined || termCell === undefined) return;
  const name = nameCell.text;
  const mayor = /^Mayor (?!Pro)/u.test(name);
  const middleCell = row[1];
  const seat = at === 2 && middleCell !== undefined ? seatOf(middleCell.text) : null;
  // School terms run to the last day of the printed month.
  const end = monthEnd(termCell.text);
  const resolvedEnd =
    unit?.kind === 'school_district'
      ? (end?.replace(/01$/u, /-06-/u.test(end) ? '30' : '31') ?? null)
      : end;
  o.add(unit, mayor ? titleOf('Mayor', 'city', 'MI') : { ...board, seat }, name, resolvedEnd);
}

/** Shiawassee, Michigan: title in front of name for townships, and dated term rows for cities/schools. */
export function shiawassee(pages: Pages, o: Officers): void {
  for (const page of pages) {
    const top = page
      .slice(0, 2)
      .map(textOf)
      .join(' ')
      .toUpperCase()
      .replace(/^U\.S\. SENATORS\s*/u, '');
    if (/^TOWNSHIP OFFICIALS/u.test(top)) {
      for (const column of columns(page, 200)) {
        let unit: Unit | null = null;
        for (const row of column) {
          const text = textOf(row);
          const head = CAPS.test(text) ? placeHeading(text) : null;
          if (head !== null) unit = head;
          // Title and name sit in the same cell so no neighbouring line can lend its title.
          const m =
            /^(Supervisor|Clerk|Treasurer|Trustee)\s+([A-Z].+?)\s*(?:\([A-Z]{1,3}\))?$/u.exec(text);
          if (m?.[1] !== undefined && m[2] !== undefined) {
            o.add(unit, titleOf(m[1], 'township', 'MI'), stripInlineContact(m[2]), '2028-11-20');
          }
        }
      }
    } else if (/^VILLAGE OFFICIALS/u.test(top)) {
      const trusteeTitle = titleOf('Trustee', 'village', 'MI');
      for (const column of columns(page, 190)) {
        let unit: Unit | null = null;
        for (const row of column) {
          const text = textOf(row);
          const head = CAPS.test(text) ? placeHeading(text) : null;
          if (head !== null) unit = head;
          const officer =
            /^(President|Clerk|Treasurer)\s+(.+?)\s*[–-]\s*(\d{1,2}\/\s?20\d{2})\b/u.exec(text);
          if (officer?.[1] !== undefined && officer[2] !== undefined && officer[3] !== undefined) {
            o.add(
              unit,
              titleOf(officer[1], 'village', 'MI'),
              stripInlineContact(officer[2]),
              monthEnd(officer[3]),
            );
          } else {
            termRow(row, unit, trusteeTitle, o);
          }
        }
      }
    } else if (/^CITY\s?(?:OFFICIALS|U\.S\.)/u.test(top)) {
      const councilTitle = titleOf('City Council', 'city', 'MI');
      let unit: Unit | null = null;
      let before: { at: number; size: number } | null = null;
      for (const row of page) {
        const firstCell = row[0];
        if (firstCell === undefined) continue;
        const head = CAPS.test(firstCell.text) ? placeHeading(firstCell.text) : null;
        if (head !== null) unit = head;
        const table = row.filter((c) => c.x > 150);
        const firstTableCell = table[0];
        const tableEnd = monthEnd(textOf(table));
        // A name wrapping across two rows pushes a word into the next row: drop both rows.
        const broken =
          table.length > 1 &&
          firstTableCell !== undefined &&
          !/\s/u.test(firstTableCell.text) &&
          firstTableCell.text !== 'Vacant' &&
          tableEnd !== null;
        if (broken && before !== null) o.taken.splice(before.at, before.size);
        const at = o.taken.length;
        if (!broken) termRow(table, unit, councilTitle, o);
        if (tableEnd !== null) before = { at, size: o.taken.length - at };
      }
    } else if (/^SCHOOL DISTRICTS/u.test(top)) {
      const boardTitle = titleOf('Board Member', 'school_district', 'MI');
      const school = (text: string): Unit | null =>
        /^[A-Z][A-Z .'-]+(?:SCHOOLS?|DISTRICT)$/u.test(text) && !/^EDUCATION/u.test(text)
          ? { name: tidyPlace(text), kind: 'school_district' }
          : null;
      const heads = page
        .flat()
        .map((c) => school(c.text))
        .filter((u): u is Unit => u !== null);
      const only =
        heads.length === 1 && !/REGIONAL/u.test(page.slice(0, 4).map(textOf).join(' '))
          ? (heads[0] ?? null)
          : null;
      for (const column of columns(page, 210)) {
        let unit: Unit | null = only;
        for (const row of column) {
          const text = textOf(row);
          unit = school(text) ?? unit;
          termRow(row, unit, boardTitle, o);
        }
      }
    }
  }
}

/** Oceana, Michigan: title and name in one row; `(elected 11/2024)` or `(exp. 11/2028)` behind. */
export function oceana(pages: Pages, o: Officers): void {
  let unit: Unit | null = null;
  let title: Title | null = null;
  for (const page of pages) {
    for (const row of page) {
      const firstCell = row[0];
      if (firstCell === undefined) continue;
      const head =
        firstCell.x > 120 && CAPS.test(firstCell.text) ? placeHeading(firstCell.text) : null;
      if (head !== null) {
        unit = head;
        title = null;
        continue;
      }
      if (unit === null) continue;
      if (firstCell.x < 80) {
        title = titleOf(firstCell.text.replace(/\/(?:Assessor|Zoning.*)$/u, ''), unit.kind, 'MI');
      }
      if (title === null) continue;
      const rest = textOf(row.filter((c) => c.x >= 120));
      for (const m of rest.matchAll(
        /([A-Z][^()]*?)\s*\((elected|appt\.?|appointed|exp\.)?\s*([\d/]+)\)/gu,
      )) {
        const rawPerson = m[1];
        const marker = m[2];
        const dateToken = m[3];
        if (rawPerson === undefined || dateToken === undefined) continue;
        // Village and city terms count only when the paper prints an expiry after the last vote.
        const end =
          marker === 'exp.'
            ? monthEnd(dateToken)
            : unit.kind === 'township'
              ? '2028-11-20'
              : '2026-11-03';
        o.add(
          unit,
          title,
          stripInlineContact(rawPerson.replace(/^.*(?:a\.m\.|p\.m\.)\s*/u, '')),
          end ?? '2026-11-03',
        );
      }
    }
  }
}

type Block = { text: string; top: number; bottom: number };

/** Two rows of one wrapped title are at most this far apart vertically. */
const TITLE_STEP = 14;

const continues = (a: string, b: string): boolean =>
  /[/]$/u.test(a) ||
  /^(?:\d Supervisor|Alderperson(?: at)? (?:Large|Ward \d)(?: \d{2}-\d{2})?|County Supervisor|Building Inspector.*|Trustee President|City Council President|President \d{2}-\d{2}|Public (?:Safety Director|Works Superintendent)|Police Department|Clerk\/ ?Deputy Treasurer|Finance Director(?: ?\/ ?Treasurer)?|Municipal Judge)$/u.test(
    `${a} ${b}`,
  );

/**
 * Jefferson and Pepin, Wisconsin: the name stands in its own column slightly above its title.
 * An entry begins with a name or a firm; the title belongs to the entry that begins just above it.
 */
export function nearest(pages: Pages, o: Officers): void {
  for (const page of pages) {
    const starts = page.flatMap((row, i) => {
      const firstCell = row[0];
      if (firstCell === undefined) return [];
      const text = firstCell.text.replace(/\s*[–—-]\s*DISTRICTS?\s*\d.*$/u, '');
      const head = CAPS.test(text) ? placeHeading(text) : null;
      return head === null ? [] : [{ unit: head, i }];
    });
    for (const [n, { unit, i }] of starts.entries()) {
      const rows = page.slice(i + 1, starts[n + 1]?.i ?? page.length);
      const blocks: Block[] = [];
      for (const row of rows) {
        const cell = row.find((c) => c.x < 60 && !/^(?:st|nd|rd|th)$/u.test(c.text));
        if (cell === undefined || /:|www\.|http|^\(/u.test(cell.text)) continue;
        const prev = blocks.at(-1);
        if (
          prev !== undefined &&
          prev.bottom - cell.y <= TITLE_STEP &&
          continues(prev.text, cell.text)
        ) {
          prev.text = `${prev.text} ${cell.text}`;
          prev.bottom = cell.y;
        } else {
          blocks.push({ text: cell.text, top: cell.y, bottom: cell.y });
        }
      }
      const entries = rows.flatMap((row) => {
        const cell = row.find((c) => c.x >= 80 && c.x < 160);
        if (cell === undefined || /^[\d(#]|@|^P\.? ?O\.? Box/iu.test(cell.text)) return [];
        const [name = '', ward = ''] = cell.text.split(/;\s*/u);
        const person = personIn(stripInlineContact(name));
        const phone = row.some((c) => c.x > 240 && /PH:|\d{3}[).\s-]+\d{3}/u.test(c.text));
        return person !== null || phone ? [{ y: cell.y, name: person, seat: seatOf(ward) }] : [];
      });
      const owner = blocks.map((b) => entries.filter((e) => e.y >= b.bottom - 3).at(-1) ?? null);
      for (const [k, b] of blocks.entries()) {
        const title = titleOf(b.text, unit.kind, 'WI');
        if (title === null) continue;
        const span = /\b\d{2}-(\d{2})\b/u.exec(b.text);
        const end = span?.[1] !== undefined ? `20${span[1]}-04-20` : null;
        const mine = owner[k];
        if (!/(?:trustees|council)$/iu.test(b.text)) {
          if (mine?.name !== null && mine?.name !== undefined) {
            o.add(unit, { ...title, seat: mine.seat ?? title.seat }, mine.name, end);
          }
          continue;
        }
        // The names of a board fill the vertical span between the officers above and below.
        const above = owner[k - 1]?.y ?? Infinity;
        const below = owner[k + 1]?.y ?? -Infinity;
        for (const e of entries) {
          if (e.name !== null && e.y < above && e.y > below) {
            o.add(unit, { ...title, seat: e.seat }, e.name, end);
          }
        }
      }
    }
  }
}

/**
 * Cherokee, South Carolina: the body heads the page; `DISTRICT 1 | NEXT ELECTION ...`, then the
 * holder name. Explicit future term-start dates (`Takes office ...`, `Term begins ...`, or a date
 * range) are attached as `termStart` so incoming officials never appear before their first day.
 */
export function cherokee(pages: Pages, o: Officers): void {
  const heads: readonly (readonly [RegExp, Unit])[] = [
    [/^TOWN OF BLACKSBURG$/u, { name: 'Blacksburg', kind: 'town' }],
    [/^GAFFNEY CITY COUNCIL$/u, { name: 'Gaffney', kind: 'city' }],
    [/^CITY OF CHESNEE$/u, { name: 'Chesnee', kind: 'city' }],
    [
      /^CHEROKEE COUNTY SCHOOL TRUSTEES$/u,
      { name: 'Cherokee County School District', kind: 'school_district' },
    ],
  ];
  for (const page of pages) {
    let unit: Unit | null = null;
    let title: Title | null = null;
    let pendingTermStart: string | null = null;
    for (const row of page) {
      const firstCell = row[0];
      if (firstCell === undefined) continue;
      const text = firstCell.text;
      const head = heads.find(([re]) => re.test(text));
      if (head !== undefined) {
        unit = head[1];
        title = null;
        pendingTermStart = null;
        continue;
      }
      if (unit === null) continue;
      const fullRow = textOf(row);
      if (/NEXT ELECTION/u.test(row[1]?.text ?? '') || /\bNEXT ELECTION\b/u.test(fullRow)) {
        const seat = /^DISTRICT\s*#?\s*(\d+)/iu.exec(text)?.[1];
        title = /^mayor$/iu.test(text)
          ? { office: 'Mayor', body: null, seat: null, role: null, single: true }
          : unit.kind === 'school_district'
            ? {
                office: 'Board Member',
                body: 'School Board',
                seat: seat === undefined ? null : `District ${seat}`,
                role: null,
                single: false,
              }
            : seat !== undefined || /^council$/iu.test(text)
              ? {
                  office: 'Councilmember',
                  body: unit.kind === 'town' ? 'Town Council' : 'City Council',
                  seat: seat === undefined ? null : `District ${seat}`,
                  role: null,
                  single: false,
                }
              : null;
        pendingTermStart = parseCherokeeTermStart(fullRow);
        continue;
      }
      if (title === null) continue;
      const rowTermStart = parseCherokeeTermStart(fullRow);
      if (
        row.length === 1 &&
        rowTermStart !== null &&
        /^(?:term|takes\s+office|effective|begins?|starts?|sworn\s+in)\b/iu.test(text)
      ) {
        pendingTermStart = rowTermStart;
        continue;
      }
      if (row.length === 1 || (row.length === 2 && rowTermStart !== null)) {
        const cleaned = stripInlineContact(text)
          .replace(/\s*\((?:term|takes\s+office|effective|begins?|starts?)[^)]*\)/giu, '')
          .replace(/\s*[-–—]\s*(?:term|takes\s+office|effective|begins?|starts?).*$/iu, '')
          .replace(/\s+Mayor$/u, '');
        o.add(unit, title, cleaned, null, rowTermStart ?? pendingTermStart);
        title = null;
        pendingTermStart = null;
      }
    }
  }
}

export const CELL_BOOKS: Readonly<Record<string, (pages: Pages, o: Officers) => void>> = {
  'il-vermilion-local-directory': vermilion,
  'il-effingham-local-directory': effingham,
  'il-tazewell-local-directory': tazewell,
  'il-grundy-local-directory': grundy,
  'mi-oakland-county-directory': oakland,
  'mi-shiawassee-directory': shiawassee,
  'mi-oceana-directory': oceana,
  'wi-jefferson-local-directory': nearest,
  'wi-pepin-local-directory': nearest,
  'sc-cherokee-local-directory': cherokee,
};

export type ParseCountyCellBookOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly seatLimits?: ReadonlyMap<string, number> | undefined;
};

export type ParsedCountyCellBook = {
  readonly rows: readonly DirectoryRow[];
  readonly held: readonly string[];
  readonly recognized: boolean;
};

/**
 * Pure parser for `shape: 'cell_book'` PDF pages. Returns `recognized: false` (0 rows) for any
 * directory outside the ten supported cell-book lists.
 */
export function parseCountyCellBookPages(
  entry: Pick<
    CountyLocalDirectoryEntry,
    'directory' | 'state' | 'county' | 'edition_date' | 'turnover_hold_on'
  >,
  pages: readonly (readonly PdfLine[])[],
  opts: ParseCountyCellBookOptions,
): ParsedCountyCellBook {
  const parse = CELL_BOOKS[entry.directory];
  if (parse === undefined) {
    return { rows: [], held: [], recognized: false };
  }
  const cellPages = pages.map((page) => cellRows(page));
  const officers = new Officers(entry.state);
  parse(cellPages, officers);
  const taken = officers.checked(
    opts.readOn,
    opts.seatLimits ?? new Map(),
    entry.edition_date,
    entry.turnover_hold_on,
  );
  const rows: DirectoryRow[] = [];
  for (const t of taken) {
    // `cleanHolderWithNameFallback` allows month/street names like April or Lane while still refusing office/page words.
    const holder = cleanHolderWithNameFallback(t.name);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const row = directoryRow({
      directory: entry.directory,
      unit: { state: entry.state, kind: t.unit.kind, county: entry.county, name: t.unit.name },
      officeTitle: t.title.office,
      bodyName: t.title.body,
      seat: t.title.seat,
      role: t.title.role,
      holder,
      termStart: t.termStart,
      termEnd: t.termEnd?.slice(0, 7) ?? null,
      asOf: entry.edition_date,
      readOn: opts.readOn,
      sourceUrl: opts.sourceUrl,
      quote: words(
        [t.unit.name, t.title.office, t.title.seat ?? '', holder.full]
          .filter((p) => p !== '')
          .join(' | '),
      ),
    });
    if (!rowCarriesContact(row) && withoutContact([row.quote]).length === 1) {
      rows.push(row);
    }
  }
  return { rows, held: officers.held, recognized: true };
}

/** Networked entry point for `shape: 'cell_book'` directories. */
export async function readCountyCellBook(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const url = entry.edition_link.direct_url;
  if (CELL_BOOKS[entry.directory] === undefined) {
    return { kind: 'format', directory: entry.directory, url };
  }
  const fetched = await streamTransient(ctx, url, entry.state, entry.max_bytes ?? undefined);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  const pages = await pdfPageLines(fetched.bytes);
  const parsed = parseCountyCellBookPages(entry, pages, {
    sourceUrl: fetched.finalUrl,
    readOn,
  });
  for (const line of parsed.held) {
    ctx.log.warn('county_cell_book_held', { directory: entry.directory, line });
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, parsed.rows, 1, []);
}
