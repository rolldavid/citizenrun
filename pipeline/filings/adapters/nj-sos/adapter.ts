// The New Jersey Division of Elections adapter (D-325, class c): the official candidate lists for
// state and federal offices, read from each PDF's text layer (D-285). County and municipal
// candidates file with the clerks and stay with the crawler (partial). Each list gives a candidate's
// name, residence address, designation and county slogans; the address lines and the slogans are
// skipped and never read into a variable that leaves `parse` (D-084), and the contact lists with
// emails beside the official lists are never requested.
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot, readRawBody, recordRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawPart,
  RawSnapshot,
} from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import {
  NJ_SOS_SOURCE_ID,
  NJ_SOS_STATE,
  PART_MARKER,
  combineNjParts,
  isNjTitleLine,
  listNjParts,
  njIndexUrl,
  njSosFetchError,
  njTextLayer,
  njTitleLine,
  parseNjTitle,
} from './parts.ts';
import type { NjSosDeps } from './parts.ts';
import { NJ_SOS_PRESENCE, njRowParty } from './status-map.ts';

/** The candidate's name is written first name first, in capitals (`CORY BOOKER`, `FRANK PALLONE JR.`). */
export const NJ_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** Every row's jurisdiction: the lists name state and federal offices only. */
const JURISDICTION = 'New Jersey';

const BOM = String.fromCharCode(0xfeff);

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Page furniture: the dated page line, the column header. The title line is furniture too. */
function isFurniture(line: string): boolean {
  return (
    /^\d{2}\/\d{2}\/\d{4} Page \d+ of \d+\s*(?:Official List)?$/u.test(line) ||
    line === 'Official List' ||
    line === 'SloganCountyPartyName Address' ||
    isNjTitleLine(line)
  );
}

/** The list's office heading: `Candidates for US Senate`, `Candidates for House of Representatives`. */
const OFFICE_HEADING = /^Candidates for (?<office>\S.*)$/u;

/** A district heading: `First Congressional District: ...`, `Twenty-First Legislative District: ...`. */
const DISTRICT_HEADING =
  /^(?<ord>[A-Za-z]+(?:[- ][A-Za-z]+)?|\d{1,2}(?:st|nd|rd|th)) (?:Congressional|Legislative) District\b/u;

/** The end of a district heading, after its counties. */
const COUNTIES_END = /\bCount(?:y|ies)$/u;
/** At most this many lines continue a wrapped district heading. */
const HEADING_LINES = 2;

const TOTALS_START = /^Candidate Totals for Party$/u;
const TOTAL = /^Total Candidates (?<n>\d+)$/u;

/** A name token: capitals with `.`, `,`, `'` or `-` inside (`JR.`, `O'TOOLE`, `H.`). */
const NAME_TOKEN = String.raw`[\p{Lu}][\p{Lu}.,'’-]*`;
/** The start of an address: a number or a post office box. */
const ADDRESS_START = String.raw`(?:\d|P\.? ?O\.? ?BOX\b|PO BOX\b|BOX \d)`;

/**
 * A candidate line: the name (two or more capital tokens), ` *` for an incumbent, then the first
 * line of the address, which is matched only to find where the name ends.
 */
const CANDIDATE = new RegExp(
  `^(?<name>${NAME_TOKEN}(?: ${NAME_TOKEN})+?)(?<inc> \\*)?(?: (?<rest>${ADDRESS_START}.*))?$`,
  'u',
);
/** The rest of a wrapped name on its own line, with the incumbent mark and the address's start when they follow. */
const NAME_WRAP = new RegExp(
  `^(?<tail>${NAME_TOKEN}(?: ${NAME_TOKEN})*?)(?: \\*)?(?: (?<rest>${ADDRESS_START}.*))?$`,
  'u',
);
/** A line that starts an address. */
const ADDRESS_LINE = new RegExp(`^${ADDRESS_START}`, 'u');
/** A name that is an address word, never a candidate's (`P.O. BOX`). */
const ADDRESS_NAME = /^(?:P\.? ?O\.?|PO|BOX)\b/u;
/** The last line of an address: `<place>, <state>` with the ZIP code, or without it when it wraps. */
const CITY = /, [A-Z]{2}(?: \d{5}(?:-\d{4})?)?$/u;
const ZIP = /^\d{5}(?:-\d{4})?$/u;
/** At most this many lines from a candidate line to its address's last line. */
const ADDRESS_LINES = 4;

/** A ticket line's two names (`<governor> AND <lieutenant governor>`), in a gubernatorial list. */
const TICKET = /^(?<first>.+?) AND (?<second>.+)$/u;

const ORDINALS: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  thirtieth: 30,
  fortieth: 40,
};
const TENS: Readonly<Record<string, number>> = { twenty: 20, thirty: 30, forty: 40 };

/** The district number of a heading's ordinal (`First`, `Twenty-First`, `21st`); null when it is none. */
export function ordinalNumber(word: string): number | null {
  const lower = word.toLowerCase();
  const digits = /^(\d{1,2})(?:st|nd|rd|th)$/u.exec(lower);
  if (digits !== null) {
    return Number(digits[1]);
  }
  const single = ORDINALS[lower];
  if (single !== undefined) {
    return single;
  }
  const [tens, unit] = lower.split(/[- ]/u);
  const t = TENS[tens ?? ''];
  const u = ORDINALS[unit ?? ''];
  return t !== undefined && u !== undefined && u < 10 ? t + u : null;
}

/** One part of the combined body: its header's URL and the part's text lines. */
type BodyPart = { readonly url: string; readonly lines: readonly string[] };

/** The parts of a combined body; FilingFormatError when it is a page or has no `#PART` first line. */
function bodyParts(raw: Uint8Array): BodyPart[] {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  const lines = text.split('\n').map((line) => line.replace(/\r$/u, ''));
  if (!(lines[0] ?? '').startsWith(`${PART_MARKER}\t`)) {
    throw new FilingFormatError('the body has no part header');
  }
  const parts: { url: string; lines: string[] }[] = [];
  for (const line of lines) {
    if (line.startsWith(`${PART_MARKER}\t`)) {
      const url = line.split('\t')[1]?.trim() ?? '';
      if (url === '') {
        throw new FilingFormatError('a part header has no URL');
      }
      parts.push({ url, lines: [] });
      continue;
    }
    const current = parts[parts.length - 1];
    const textLine = line.startsWith(` ${PART_MARKER}`) ? line.slice(1) : line;
    if (current !== undefined && textLine.trim() !== '') {
      current.lines.push(textLine.replace(/\s+/gu, ' ').trim());
    }
  }
  return parts;
}

type Read = { row: AllowedFilingRow; electionKind: ElectionKind; officeHint: string | null };

/** Where a candidate's address ends: the index of its last line (the ZIP line when the ZIP wraps), or null. */
function addressEnd(lines: readonly string[], from: number): number | null {
  for (let j = from; j < Math.min(lines.length, from + ADDRESS_LINES); j += 1) {
    const line = lines[j] ?? '';
    if (j > from && (isFurniture(line) || OFFICE_HEADING.test(line) || TOTALS_START.test(line))) {
      return null;
    }
    if (CITY.test(line)) {
      return ZIP.test(lines[j + 1] ?? '') ? j + 1 : j;
    }
  }
  return null;
}

/**
 * The candidate whose block starts at line i: its name and incumbent mark, and the index of its
 * address's last line; null when the line does not start a candidate block. The address text is
 * never returned.
 */
function candidateAt(
  lines: readonly string[],
  i: number,
): { readonly name: string; readonly end: number } | null {
  const line = lines[i] ?? '';
  const m = CANDIDATE.exec(line);
  const name = m?.groups?.['name'];
  const rest = m?.groups?.['rest'];
  // A place line whose ZIP follows (`TESTVILLE, ZZ 00000`) is an address's end, not a name.
  if (
    m === null ||
    name === undefined ||
    ADDRESS_NAME.test(name) ||
    (rest !== undefined && ZIP.test(rest))
  ) {
    return null;
  }
  if (rest !== undefined) {
    // With the address on the candidate line, the line itself may be the address's last line.
    const end = addressEnd(lines, i);
    return end === null ? null : { name, end };
  }
  if (ADDRESS_LINE.test(lines[i + 1] ?? '')) {
    const end = addressEnd(lines, i + 1);
    return end === null ? null : { name, end };
  }
  // A long name wraps at its hyphen onto the next line (`JANE FIXTURE-`, `SMITH`), the
  // address after it. Only a hyphen marks a wrap: a county slogan line before a candidate line is
  // never joined to the name.
  const wrapped = name.endsWith('-') ? NAME_WRAP.exec(lines[i + 1] ?? '') : null;
  const tail = wrapped?.groups?.['tail'];
  if (wrapped === null || tail === undefined) {
    return null;
  }
  const joined = `${name}${tail}`;
  if (wrapped.groups?.['rest'] !== undefined) {
    const end = addressEnd(lines, i + 1);
    return end === null ? null : { name: joined, end };
  }
  if (!ADDRESS_LINE.test(lines[i + 2] ?? '')) {
    return null;
  }
  const end = addressEnd(lines, i + 2);
  return end === null ? null : { name: joined, end };
}

/** The rows and unparsed lines of one part (the reader of the saved lists' layout). */
function parsePart(
  part: BodyPart,
  parse: ParseContext,
  partyLabels: Set<string>,
): { rows: Read[]; errors: number } {
  const election = parseNjTitle(part.lines.join('\n'));
  const lines = part.lines;
  const rows: Read[] = [];
  let errors = 0;
  let office: string | null = null;
  let district: number | null = null;
  // seek: after a heading, before a candidate; slogans: the county slogan column after a designation
  // (its wrapped lines carry no marker, so none is read); totals: the totals section.
  let mode = 'seek' as 'seek' | 'heading' | 'slogans' | 'totals';
  // The mode a wrapped district heading returns to, and its lines read so far.
  let resume: 'seek' | 'slogans' = 'seek';
  let headingLines = 0;
  let candidateLines = 0;
  let total: number | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isFurniture(line)) {
      continue;
    }
    const heading = OFFICE_HEADING.exec(line);
    if (heading !== null) {
      const next = (heading.groups?.['office'] ?? '').trim();
      // The heading repeats on every page; only a new office starts a new block.
      if (next !== office) {
        office = next;
        district = null;
        mode = 'seek';
      }
      continue;
    }
    if (TOTALS_START.test(line)) {
      mode = 'totals';
      continue;
    }
    if (mode === 'totals') {
      const t = TOTAL.exec(line);
      if (t !== null) {
        total = Number(t.groups?.['n']);
      }
      continue;
    }
    const districtHeading = DISTRICT_HEADING.exec(line);
    if (districtHeading !== null) {
      const next = ordinalNumber(districtHeading.groups?.['ord'] ?? '');
      if (next === null) {
        errors += 1;
      }
      // The heading repeats at the top of a page that continues the district's last candidate's
      // county slogans; a new district starts a new block.
      resume = next === district && next !== null && mode === 'slogans' ? 'slogans' : 'seek';
      district = next;
      // A heading that lists more counties than one line holds wraps; it ends with `Counties` or `County`.
      mode = COUNTIES_END.test(line) ? resume : 'heading';
      headingLines = 0;
      continue;
    }
    const candidate = candidateAt(lines, i);
    if (candidate === null) {
      if (mode === 'heading') {
        headingLines += 1;
        if (COUNTIES_END.test(line) || headingLines >= HEADING_LINES) {
          mode = resume;
        }
        continue;
      }
      if (mode === 'seek') {
        errors += 1;
      }
      continue;
    }
    candidateLines += 1;
    // The designation: the first line after the address that is not page furniture.
    let d = candidate.end + 1;
    while (d < lines.length && isFurniture(lines[d] ?? '')) {
      d += 1;
    }
    const designation = lines[d] ?? '';
    i = d;
    mode = 'slogans';
    if (
      designation === '' ||
      OFFICE_HEADING.test(designation) ||
      TOTALS_START.test(designation) ||
      office === null ||
      election === null
    ) {
      errors += 1;
      continue;
    }
    partyLabels.add(designation);
    const party = njRowParty(designation, election.kind);
    const ticket = /governor/iu.test(office) ? TICKET.exec(candidate.name) : null;
    const entries: { name: string; office: string }[] =
      ticket === null
        ? [
            {
              name: candidate.name,
              office: district === null ? office : `${office} District ${String(district)}`,
            },
          ]
        : [
            { name: (ticket.groups?.['first'] ?? '').trim(), office: 'Governor' },
            { name: (ticket.groups?.['second'] ?? '').trim(), office: 'Lieutenant Governor' },
          ];
    for (const entry of entries) {
      const draft: AllowedFilingRow = {
        name: entry.name,
        ...nameParts(entry.name, NJ_SOS_NAME_FORMAT),
        office_text: entry.office,
        district_text: district === null ? null : `District ${String(district)}`,
        jurisdiction_text: JURISDICTION,
        party,
        // The list states no filing date.
        filed_on: null,
        status: NJ_SOS_PRESENCE,
        election_date: election.electionDate,
        source_url: part.url,
      };
      rows.push({
        row: draft,
        electionKind: election.kind,
        officeHint: resolveOffice(draft, parse),
      });
    }
  }
  // The part's own count of its candidates: a candidate line not read is an unparsed line.
  if (total !== null && total !== candidateLines) {
    errors += Math.abs(total - candidateLines);
  }
  return { rows, errors };
}

/** Pure: the combined text body of the official lists to allow-listed rows. */
function parseNjSos(raw: Uint8Array, parse: ParseContext): ParseResult {
  const partyLabels = new Set<string>();
  const filings = new Map<string, ParsedFiling>();
  let errors = 0;
  for (const part of bodyParts(raw)) {
    const result = parsePart(part, parse, partyLabels);
    errors += result.errors;
    for (const read of result.rows) {
      const key = filingKey({
        state: NJ_SOS_STATE,
        source: NJ_SOS_SOURCE_ID,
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

/**
 * The parts as archived bodies, each the UTF-8 text-layer lines of one list, combined with
 * `combineNjParts`. A part's election date is its text's title line's; a part whose text names
 * none, and a body that is still a PDF (the archiver's copy), are refused with FilingFormatError
 * (`pdf_needs_text_layer`): no row is read from a PDF that has not passed through `njTextLayer`.
 */
export function combineNjRawParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const texts = parts.map((part) => {
    if (Buffer.from(part.body.subarray(0, 4)).toString('latin1') === '%PDF') {
      throw new FilingFormatError('pdf_needs_text_layer');
    }
    const text = new TextDecoder('utf-8').decode(part.body);
    const title = parseNjTitle(text);
    if (title === null) {
      throw new FilingFormatError('a part names no election');
    }
    return { url: part.url, label: part.label ?? '', electionDate: title.electionDate, text };
  });
  return new Uint8Array(Buffer.from(combineNjParts(texts), 'utf8'));
}

/** `raw/filings/NJ/<YYYY-MM-DD>/nj-sos/<HHMMSS>Z.pdf` for the UTC time of `at`. */
function partKey(at: Date): string {
  const iso = at.toISOString();
  return bucketKeys.rawFilings(
    NJ_SOS_STATE,
    iso.slice(0, 10),
    NJ_SOS_SOURCE_ID,
    iso.slice(11, 19).replaceAll(':', ''),
    'pdf',
  );
}

/**
 * The adapter's fetch: the year page through `fetcher.fetch` (it holds no personal data), then each
 * part PDF downloaded straight into raw/filings/ (never through the fetch cache), its text layer read
 * from the stored bytes and its election from its title, the parts combined into one text body with
 * `parts`. A recorded part that answers 404 is dropped and logged `part_gone` with its URL only
 * (`partUrl`). Merges the parts' labels, each carrying its list's title (so its election date), into
 * the source's parts.json.
 */
export async function fetchNjSos(
  ctx: AdapterContext,
  deps: NjSosDeps & { readonly clock: () => Date },
): Promise<RawSnapshot> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const listed = await listNjParts(ctx, deps);
  const texts: {
    url: string;
    label: string;
    electionDate: string;
    text: string;
    seenAt: string;
  }[] = [];
  // Each part's key carries its request's start time, at least a second after the last and after the
  // run's start, whose second names the combined body's sidecar.
  let last = ctx.run.now.getTime();
  for (const part of listed) {
    const started = new Date(Math.max(deps.clock().getTime(), last + 1000));
    last = started.getTime();
    const bodyKey = partKey(started);
    const result = await fetcher.download(
      {
        url: part.url,
        class: 'adapter',
        state: NJ_SOS_STATE,
        purpose: `snapshot:${NJ_SOS_SOURCE_ID}`,
      },
      bodyKey,
    );
    if (result.kind === 'error' && result.status === 404) {
      ctx.run.log.warn('part_gone', { partUrl: part.url });
      continue;
    }
    if (result.kind !== 'ok') {
      throw njSosFetchError(result.kind);
    }
    await recordRawSnapshot(ctx.run.bucket, {
      bodyKey,
      url: part.url,
      fetchedAt: started.toISOString(),
      status: result.status,
      etag: result.etag,
      lastModified: result.lastModified,
      sha256: result.sha256,
      bytes: result.bytes,
    });
    const text = await njTextLayer(await readRawBody(ctx.run.bucket, bodyKey));
    const title = njTitleLine(text);
    const election = parseNjTitle(text);
    if (title === null || election === null) {
      throw new FilingFormatError('a part names no election');
    }
    // A recorded label already carries the title; a linked part's label gains it.
    const label = parseNjTitle(part.label) === null ? `${part.label}; ${title}` : part.label;
    texts.push({
      url: part.url,
      label,
      electionDate: election.electionDate,
      text,
      seenAt: started.toISOString(),
    });
  }
  if (texts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no official list could be read');
  }
  const body = new Uint8Array(Buffer.from(combineNjParts(texts), 'utf8'));
  await mergeParts(
    ctx.run.bucket,
    NJ_SOS_SOURCE_ID,
    texts.map((part) => ({ url: part.url, label: part.label, seenAt: part.seenAt })),
  );
  return putRawSnapshot(ctx.run.bucket, {
    state: NJ_SOS_STATE,
    source: NJ_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: njIndexUrl(Number(ctx.run.today.slice(0, 4))),
    status: 200,
    parts: texts.map((part) => part.url),
  });
}

/** The adapter with its own fetcher (the run's when null) and clock. */
export function createNjSos(
  deps: NjSosDeps & { readonly clock?: () => Date },
): FilingAdapter & MultiPartSource {
  const fetchDeps = { fetcher: deps.fetcher, clock: deps.clock ?? (() => new Date()) };
  return {
    id: NJ_SOS_SOURCE_ID,
    state: NJ_SOS_STATE,
    class: 'fragmented',
    // Several files, and the survey recorded no validators for them (D-083's hourly cadence is for one file).
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchNjSos(ctx, fetchDeps),
    parse: parseNjSos,
    combineParts: combineNjRawParts,
  };
}

/** The New Jersey adapter; its fetch uses the run's fetcher. */
export const njSos: FilingAdapter & MultiPartSource = createNjSos({ fetcher: null });
