// Readers the state results parsers share: a stored body as text, a fetched page's bytes, an
// archive's entries, and the per-contest accumulator every parser sums into.
import { Readable } from 'node:stream';
import type { RunContext } from '../../lib/runner.ts';
import { listZip, openZipEntry, toTempFile } from '../../lib/zip.ts';
import { choiceRole } from './aggregate.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, ResultsState } from './types.ts';

/** Strips one or more leading UTF-8 byte order marks (`U+FEFF`) from decoded text, XML, or JSON. */
export function stripBom(text: string): string {
  return text.replace(/^\uFEFF+/u, '');
}

/** UTF-8 when the bytes are valid UTF-8, else Latin-1 (older exports); a leading byte order mark is dropped. */
export function decodeText(raw: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    text = new TextDecoder('latin1').decode(raw);
  }
  return stripBom(text);
}

/**
 * Decodes a string or byte payload, strips any leading UTF-8 BOM, and parses it as JSON.
 * Throws `ResultsFormatError` when the payload is not valid JSON.
 */
export function parseJsonPayload(source: string, raw: string | Uint8Array): unknown {
  const text = typeof raw === 'string' ? stripBom(raw) : decodeText(raw);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ResultsFormatError(source, 'the payload is not valid JSON');
  }
}

/**
 * Decodes a string or byte payload, strips any leading UTF-8 BOM, and validates that it begins
 * with an XML tag (`<`). Accepts BOM-prefixed XML declarations (`\uFEFF<?xml ...?>`).
 */
export function prepareXmlPayload(source: string, raw: string | Uint8Array): string {
  const text = (typeof raw === 'string' ? stripBom(raw) : decodeText(raw)).trimStart();
  if (text === '' || !text.startsWith('<')) {
    throw new ResultsFormatError(source, 'the payload is not valid XML');
  }
  return text;
}

/** Strict default flag values accepted as explicitly certified/official by results feeds. */
export const CERTIFIED_FLAG_VALUES = ['T', 'true', 'Yes', 'Official', 'Certified'] as const;

/**
 * Returns true only when `value` is an explicit certified/official marker (never guesses from
 * missing, empty, or unofficial flags). When `accepted` is supplied, matches those exact trimmed
 * tokens only (for example `['T']` for Indiana ENR `Certified === 'T'`).
 */
export function isStrictCertifiedFlag(
  value: unknown,
  accepted: readonly string[] = CERTIFIED_FLAG_VALUES,
): boolean {
  if (typeof value === 'boolean') {
    return value && accepted.includes('true');
  }
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed === '') return false;
  return accepted.includes(trimmed);
}

/**
 * Enforces that a results payload carries an explicit certified flag (and matching election date
 * when supplied). Throws `ResultsFormatError` on any uncertified, missing, or mismatched payload.
 */
export function assertCertifiedElection(
  source: string,
  input: {
    readonly flag: unknown;
    readonly accepted?: readonly string[] | undefined;
    readonly expectedDate?: string | undefined;
    readonly actualDate?: string | null | undefined;
    readonly label?: string | undefined;
  },
): void {
  const field = input.label ?? 'certification flag';
  if (!isStrictCertifiedFlag(input.flag, input.accepted)) {
    throw new ResultsFormatError(
      source,
      `election payload rejected: ${field} is not explicitly certified`,
    );
  }
  if (
    input.expectedDate !== undefined &&
    input.actualDate !== undefined &&
    input.actualDate !== input.expectedDate
  ) {
    throw new ResultsFormatError(
      source,
      `election payload date ${input.actualDate ?? 'missing'} does not match expected ${input.expectedDate}`,
    );
  }
}

function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** One page or listing through the fetch layer (`adapter` class), its bytes read back from the cache. Null on a 404. */
export async function fetchPage(
  ctx: RunContext,
  source: { readonly id: ResultsSourceId; readonly state: ResultsState },
  url: string,
  options?: { readonly headers?: Readonly<Record<string, string>> | undefined },
): Promise<{ readonly bytes: Uint8Array; readonly finalUrl: string } | null> {
  const host = hostOfUrl(url);
  const result = await ctx.fetcher.fetch({
    url,
    class: 'adapter',
    state: source.state,
    ...(options?.headers === undefined ? {} : { headers: options.headers }),
  });
  switch (result.kind) {
    case 'ok': {
      const bytes = await ctx.bucket.getBytes(result.cacheKey);
      if (bytes === null) {
        throw new ResultsFetchError(source.id, 'not_cached', host);
      }
      return { bytes, finalUrl: result.finalUrl };
    }
    case 'error':
      if (result.status === 404) return null;
      throw new ResultsFetchError(source.id, result.reason, host);
    case 'disallowed':
      throw new ResultsFetchError(source.id, result.reason, host);
    case 'challenge':
      throw new ResultsFetchError(source.id, 'challenge', host);
    case 'not_modified':
      throw new ResultsFetchError(source.id, 'not_modified', host);
  }
}

async function bufferOf(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * The entries of a zip held in memory, read by name: `names` lists them, `read` returns one entry's
 * bytes. A body that is not a readable archive (a truncated download) is a ResultsFormatError.
 */
export async function withZip<T>(
  source: string,
  raw: Uint8Array,
  use: (zip: { names: readonly string[]; read(name: string): Promise<Buffer> }) => Promise<T>,
): Promise<T> {
  const file = await toTempFile(Readable.from([Buffer.from(raw)]), '.zip');
  try {
    let names: readonly string[];
    try {
      names = (await listZip(file.path)).map((entry) => entry.name);
    } catch {
      throw new ResultsFormatError(source, 'the export is not a readable zip archive');
    }
    return await use({
      names,
      async read(name) {
        try {
          return await bufferOf(await openZipEntry(file.path, name));
        } catch {
          throw new ResultsFormatError(source, 'an entry of the export cannot be read');
        }
      },
    });
  } finally {
    await file.remove();
  }
}

/** A cell's text with control characters (a NUL in an empty party cell) read as spaces, trimmed. */
export function cleanCell(value: string | undefined): string {
  let out = '';
  for (const char of value ?? '') {
    const code = char.charCodeAt(0);
    out += code < 0x20 || code === 0x7f ? ' ' : char;
  }
  return out.trim();
}

// --- Shared Canvass Contest Title Cleaner (OH, IL, OR, Dane WI, Otsego NY) -----------------------

/**
 * Matches county-clerk certificate lines/clauses that frequently carry the clerk's personal name.
 * Stripped before titles are stored or logged so clerk names never leak into contest titles or logs.
 */
const CLERK_CERTIFICATE_LINE_RE =
  /\b(?:do\s+hereby\s+certify|hereby\s+certif(?:y|ies)|certificate\s+of\s+(?:canvass|election|results|abstract|(?:the\s+)?(?:county\s+)?(?:clerk(?:-?recorder)?|registrar\s+of\s+voters))|certification\s+of\s+(?:the\s+)?(?:canvass|election(?:\s+results?)?|votes?\s+cast|(?:county\s+)?(?:clerk(?:-?recorder)?|registrar\s+of\s+voters))|witness\s+my\s+hand|in\s+witness\s+whereof|in\s+testimony\s+whereof|hereunto\s+set\s+my\s+hand|affixed\s+(?:my\s+)?(?:official\s+)?seal|given\s+under\s+my\s+hand|subscribed\s+and\s+sworn|official\s+seal\s+of\s+my\s+office|duly\s+elected\s+and\s+qualified|canvassing\s+board\s+certif|certified\s+true\s+and\s+correct|full,?\s+true,?\s+and\s+correct|true\s+and\s+correct\s+(?:statement|abstract|return|canvass)|in\s+pursuance\s+of|pursuant\s+to\s+(?:the\s+)?(?:provisions?\s+of\s+)?(?:[a-z]+\s+)?elections?\s+code|elections?\s+code\s+(?:section|sec\.?|§)\s*\d+|i\s+did\s+canvass|canvass\s+the\s+returns|returns\s+of\s+the\s+votes?\s+cast|to\s+which\s+this\s+certificate\s+is\s+attached|attached\s+hereto|shows\s+the\s+whole\s+number\s+of\s+votes|whole\s+number\s+of\s+votes\s+cast|(?:dated|signed)\s+this\s+\d{1,2}(?:st|nd|rd|th)?\s+day\s+of)\b|^\s*I,\s+[^,]{2,80},\s*(?:the\s+)?(?:duly\s+elected\s+)?(?:county|city|town|village|election)\s+(?:clerk(?:-?recorder)?|registrar\s+of\s+voters)\b|^\s*that\s+the\s+(?:foregoing|statement|attached|above)\b|^\s*(?:county|election)\s+clerk\s*:\s*\S+|\bstate\s+of\s+california\b.*\bcounty\s+of\s+[a-z]|\bcounty\s+of\s+[a-z .'-]+,?\s+state\s+of\s+california\b/iu;

/**
 * True when text is a certificate-page sentence, jurat, or statutory canvass attestation
 * (never a ballot contest heading).
 */
export function isCanvassCertificateSentence(line: string): boolean {
  const cleaned = cleanCell(line).replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return false;
  return CLERK_CERTIFICATE_LINE_RE.test(cleaned);
}

const EMBEDDED_CLERK_CERTIFICATE_RE =
  /(?:state\s+of\s+[a-z]+\s+(?:county\s+of\s+[a-z .'-]+\s+)?)?(?:I,\s+[^,]{2,80},\s*(?:the\s+)?(?:duly\s+elected\s+)?(?:county|city|town|village|election)\s+clerk\b[^.]*(?:\.\s*)?|do\s+hereby\s+certify\b[^.]*(?:\.\s*)?|witness\s+my\s+hand\b[^.]*(?:\.\s*)?|in\s+testimony\s+whereof\b[^.]*(?:\.\s*)?|subscribed\s+and\s+sworn\b[^.]*(?:\.\s*)?|certificate\s+of\s+(?:canvass|election|results|abstract|county\s+clerk)\b[^.]*(?:\.\s*)?|(?:county|election)\s+clerk\s*:\s*[^|;\n]+(?:[|;]\s*)?)/giu;

const LEADING_PERCENT_SUM_RE =
  /^(?:[\d,]+\s+(?:of|\/)\s+[\d,]+\s*(?:=\s*\d{1,3}(?:\.\d+)?%|\(\s*\d{1,3}(?:\.\d+)?%\s*\)|\d{1,3}(?:\.\d+)?%)\s*[-–—:|]?\s*)+/iu;

const LEADING_UNRESOLVED_WRITEIN_RE =
  /^(?:unresolved\s+write[- ]?in(?:\s+votes?)?(?:\s*[:–—-]?\s*[\d,]+(?:\s+\d{1,3}(?:\.\d+)?%)?)?\s*[-–—:|]?\s*)+/iu;

const LEADING_STATS_NOISE_RE =
  /^(?:(?:registered\s+voters|ballots?\s+cast|voter\s+turnout|turnout|precincts?\s+(?:reporting|reported|counted)|number\s+of\s+precincts|times\s+(?:cast|counted|blanked)|total\s+(?:ballots?|voters|registered))\s*(?::\s*|\s+)(?:[\d,]+\s*(?:(?:of|\/)\s*[\d,]+\s*)?(?:=?\s*\d{1,3}(?:\.\d+)?%|\(\s*\d{1,3}(?:\.\d+)?%\s*\))?)\s*[-–—:|]?\s*)+/iu;

const LEADING_REPORT_BANNER_RE =
  /^(?:(?:official\s+(?:canvass|results?|abstract|summary|final(?:\s+results?)?|election\s+results?)|certified\s+(?:official\s+)?(?:canvass|results?|abstract|summary|final)|final\s+official(?:\s+results?)?|summary\s+results\s+report|cumulative\s+results\s+report|election\s+summary(?:\s+report)?|statement\s+of\s+votes\s+cast|abstract\s+of\s+votes(?:\s+cast)?|page\s+\d+(?:\s+of\s+\d+)?|run\s+(?:time|date)\s*:?\s*[\d/: -]+(?:am|pm)?|printed\s+(?:on\s+)?:?\s*[\d/: -]+(?:am|pm)?)\s*[-–—:|]?\s*)+/iu;

const TRAILING_STATS_NOISE_RE =
  /(?:\s*[-–—:|]?\s*(?:(?:registered\s+voters|ballots?\s+cast|voter\s+turnout|turnout|precincts?\s+(?:reporting|reported|counted)|number\s+of\s+precincts)\s*(?::\s*|\s+)[\d,]+(?:\s*(?:of|\/)\s*[\d,]+)?(?:\s*=?\s*\d{1,3}(?:\.\d+)?%)?|[\d,]+\s+(?:of|\/)\s+[\d,]+\s*=\s*\d{1,3}(?:\.\d+)?%|page\s+\d+(?:\s+of\s+\d+)?))+$/iu;

const PURE_NOISE_LINE_RE =
  /^(?:[\d,]+\s+(?:of|\/)\s+[\d,]+\s*(?:=\s*\d{1,3}(?:\.\d+)?%|\(\s*\d{1,3}(?:\.\d+)?%\s*\)|\d{1,3}(?:\.\d+)?%)?|unresolved\s+write[- ]?in(?:\s+votes?)?(?:\s*[:–—-]?\s*[\d,.\s%]*)?|(?:registered\s+voters|ballots?\s+cast|voter\s+turnout|turnout|precincts?\s+(?:reporting|reported|counted)|number\s+of\s+precincts|times\s+(?:cast|counted|blanked))\b.*|page\s+\d+(?:\s+of\s+\d+)?|official\s+(?:canvass|results?|abstract|summary|final(?:\s+results?)?)|certified\s+(?:official\s+)?(?:canvass|results?|abstract|summary)|summary\s+results\s+report|cumulative\s+results\s+report|statement\s+of\s+votes\s+cast)$/iu;

/**
 * True when a canvass text line is page furniture, percent-sum/turnout statistics, an unresolved
 * write-in line, or clerk certificate text that must never be folded into a contest title or log.
 */
export function isCanvassTitleNoiseLine(line: string): boolean {
  const cleaned = cleanCell(line).replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return true;
  if (CLERK_CERTIFICATE_LINE_RE.test(cleaned)) return true;
  return PURE_NOISE_LINE_RE.test(cleaned);
}

/**
 * Shared contest-title cleaner for county canvass papers (OH, IL, OR, Dane WI, Otsego NY):
 * strips leading/trailing report headers, percent sums (`5530 of 24471 = 22.60%`), turnout and
 * precinct statistics, `Unresolved write-in votes` prefixes, and county-clerk certificate clauses
 * (so clerk names never leak into stored titles or logs). Returns an empty string only when the
 * entire input is certificate text or report noise; never empties a genuine contest title.
 */
export function cleanCanvassContestTitle(rawTitle: string): string {
  const normalized = cleanCell(rawTitle).replace(/\s+/gu, ' ').trim();
  if (normalized === '') return '';

  // Remove clerk certificate clauses first so no clerk name can survive under any fallback path.
  let text = normalized.replace(EMBEDDED_CLERK_CERTIFICATE_RE, ' ').replace(/\s+/gu, ' ').trim();
  if (text === '' || CLERK_CERTIFICATE_LINE_RE.test(text)) {
    return '';
  }

  for (let i = 0; i < 4; i += 1) {
    const next = text
      .replace(LEADING_PERCENT_SUM_RE, '')
      .replace(LEADING_UNRESOLVED_WRITEIN_RE, '')
      .replace(LEADING_STATS_NOISE_RE, '')
      .replace(LEADING_REPORT_BANNER_RE, '')
      .replace(TRAILING_STATS_NOISE_RE, '')
      .replace(/^[-–—:|,\s]+|[-–—:|,\s]+$/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    if (next === text) break;
    text = next;
  }

  if (text === '' || PURE_NOISE_LINE_RE.test(text)) {
    return '';
  }
  return text;
}

/**
 * The whole number a vote or seat cell holds; an empty cell is null. A precinct row may carry a
 * negative adjustment (North Carolina's one-stop write-in corrections); a contest's sums may not.
 */
export function countCell(source: string, value: string | undefined): number | null {
  const text = cleanCell(value);
  if (text === '') return null;
  if (!/^-?\d{1,12}$/u.test(text)) {
    throw new ResultsFormatError(source, 'a count cell is not a whole number');
  }
  return Number(text);
}

const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
});

const NUMBER_WORD_ALT = Object.keys(NUMBER_WORDS).join('|');
const SEAT_VERB = '(?:vote\\s+for|elect|choose|select|pick)';
const SEAT_MODIFIER =
  '(?:up\\s+to\\s+|not\\s+more\\s+than\\s+|no\\s+more\\s+than\\s+|at\\s+most\\s+)?';
const VERB_DIGITS = new RegExp(`\\b${SEAT_VERB}\\s+${SEAT_MODIFIER}(\\d{1,3})\\b`, 'iu');
const VERB_WORD = new RegExp(`\\b${SEAT_VERB}\\s+${SEAT_MODIFIER}(${NUMBER_WORD_ALT})\\b`, 'iu');
const TITLE_SEATS_DIGITS = /\b(\d{1,2})\s+(?:seats?|to\s+be\s+elected)\b/iu;
const TITLE_SEATS_WORD = new RegExp(
  `\\b(${NUMBER_WORD_ALT})\\s+(?:seats?|to\\s+be\\s+elected)\\b`,
  'iu',
);
const TRAILING_PAREN_COUNT = /\(\s*(\d{1,2})\s*\)\s*$/u;
const NON_SEAT_PAREN_PREFIX =
  /\b(?:district|dist\.?|ward|precinct|pct\.?|seat|position|pos\.?|division|div\.?|zone|group|place|circuit|area|subdistrict|region|class|tier|no\.?|num\.?|number)\s*$/iu;

function positiveInt(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Extracts a positive seat count from a vote-for instruction field: digits first, then English
 * number words (`Vote for 3`, `Vote for Two`, `Elect up to three`, or a bare `2`/`two`).
 * Rejects term-length text such as `2 Year Term`.
 */
export function parseVoteForInstruction(text: string | null | undefined): number | null {
  const cleaned = cleanCell(text ?? undefined).replace(/\s+/gu, ' ');
  if (cleaned === '') return null;
  const digitVerb = VERB_DIGITS.exec(cleaned);
  if (digitVerb !== null) return positiveInt(digitVerb[1]);
  if (/^\d{1,3}$/u.test(cleaned)) return positiveInt(cleaned);
  const wordVerb = VERB_WORD.exec(cleaned);
  if (wordVerb !== null) return NUMBER_WORDS[(wordVerb[1] ?? '').toLowerCase()] ?? null;
  const bareWord = NUMBER_WORDS[cleaned.toLowerCase()];
  if (bareWord !== undefined) return bareWord;
  return null;
}

/**
 * Extracts a positive seat count embedded in a contest title: explicit vote-for/elect clauses
 * (digits then number words), `<N> seats` / `<N> to be elected`, or a trailing parenthesized count
 * such as `Center Jt Unif Sch Dist Gov Bd Mbr (3)`. Never mistakes a district/ward number or year
 * for a seat count.
 */
export function parseSeatCountFromTitle(title: string | null | undefined): number | null {
  const cleaned = cleanCell(title ?? undefined).replace(/\s+/gu, ' ');
  if (cleaned === '') return null;
  const digitVerb = VERB_DIGITS.exec(cleaned);
  if (digitVerb !== null) return positiveInt(digitVerb[1]);
  const wordVerb = VERB_WORD.exec(cleaned);
  if (wordVerb !== null) return NUMBER_WORDS[(wordVerb[1] ?? '').toLowerCase()] ?? null;
  const seatsDigits = TITLE_SEATS_DIGITS.exec(cleaned);
  if (seatsDigits !== null) {
    const n = positiveInt(seatsDigits[1]);
    if (n !== null && n <= 50) return n;
  }
  const seatsWord = TITLE_SEATS_WORD.exec(cleaned);
  if (seatsWord !== null) return NUMBER_WORDS[(seatsWord[1] ?? '').toLowerCase()] ?? null;
  const paren = TRAILING_PAREN_COUNT.exec(cleaned);
  if (paren !== null) {
    const prefix = cleaned.slice(0, paren.index).trim();
    const n = positiveInt(paren[1]);
    if (n !== null && n <= 20 && !NON_SEAT_PAREN_PREFIX.test(prefix)) {
      return n;
    }
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** One contest's rows summed: candidates by name, aggregated write-in lines, the places it occurs in, its vote-for counts. */
export class ContestAccumulator {
  readonly places = new Set<string>();
  readonly magnitudes = new Set<number>();
  readonly candidates = new Map<
    string,
    { votes: number; parties: Set<string>; writeIn: boolean; isWinner?: boolean }
  >();
  writeInTotal = 0;
  readonly contestName: string;
  readonly fields: {
    readonly districtText: string | null;
    readonly partyText: string | null;
    readonly electionLabel: string | null;
    readonly unitCode?: string | null | undefined;
  };

  constructor(contestName: string, fields: ContestAccumulator['fields']) {
    this.contestName = contestName;
    this.fields = fields;
  }

  /** Adds one row: `choice` as written, `namedWriteIn` the person's name when the export marks the choice a named write-in. */
  add(row: {
    readonly choice: string;
    readonly namedWriteIn: string | null;
    readonly partyText: string | null;
    readonly votes: number;
    readonly place: string | null;
    readonly magnitude: number | null;
    readonly isWinner?: boolean | undefined;
  }): void {
    if (row.place !== null && row.place !== '') this.places.add(row.place);
    // A vote-for count of 0 (a referendum) is no seat count.
    if (row.magnitude !== null && row.magnitude > 0) this.magnitudes.add(row.magnitude);
    const choice = cleanCell(row.choice);
    if (choice === '') return;
    if (row.namedWriteIn === null) {
      const role = choiceRole(choice);
      if (role === 'non_vote') return;
      if (role === 'aggregate_writein') {
        this.writeInTotal += row.votes;
        return;
      }
    }
    const name = cleanCell(row.namedWriteIn ?? choice);
    const party = cleanCell(row.partyText ?? undefined);
    if (name === '') return;
    const known: { votes: number; parties: Set<string>; writeIn: boolean; isWinner?: boolean } =
      this.candidates.get(name) ?? {
        votes: 0,
        parties: new Set<string>(),
        writeIn: true,
      };
    known.votes += row.votes;
    known.writeIn = known.writeIn && row.namedWriteIn !== null;
    if (row.isWinner !== undefined) {
      known.isWinner = known.isWinner === true || row.isWinner;
    }
    if (party !== '') known.parties.add(party);
    this.candidates.set(name, known);
  }

  /** The names of the contest's candidates that are not write-ins, sorted: two parts with the same names are one contest. */
  signature(): string {
    return [...this.candidates]
      .filter(([, value]) => !value.writeIn)
      .map(([name]) => name)
      .sort(byteOrder)
      .join('\n');
  }

  /** Adds another part of the same contest (its rows in another county). */
  absorb(other: ContestAccumulator): void {
    for (const place of other.places) this.places.add(place);
    for (const magnitude of other.magnitudes) this.magnitudes.add(magnitude);
    this.writeInTotal += other.writeInTotal;
    for (const [name, value] of other.candidates) {
      const known: { votes: number; parties: Set<string>; writeIn: boolean; isWinner?: boolean } =
        this.candidates.get(name) ?? {
          votes: 0,
          parties: new Set<string>(),
          writeIn: true,
        };
      known.votes += value.votes;
      known.writeIn = known.writeIn && value.writeIn;
      if (value.isWinner !== undefined) {
        known.isWinner = known.isWinner === true || value.isWinner;
      }
      for (const party of value.parties) known.parties.add(party);
      this.candidates.set(name, known);
    }
  }

  /** The tally; `jurisdictionText` is the one place the rows name, else null. Several vote-for counts are a format error. */
  tally(source: string, jurisdictionOverride?: string | null): ContestTally {
    if (this.magnitudes.size > 1) {
      throw new ResultsFormatError(source, 'a contest carries several vote-for counts');
    }
    const [magnitude] = this.magnitudes;
    if (this.writeInTotal < 0 || [...this.candidates.values()].some((c) => c.votes < 0)) {
      throw new ResultsFormatError(source, 'a contest sums to a negative count');
    }
    const [place] = this.places;
    return {
      contestName: this.contestName,
      jurisdictionText:
        jurisdictionOverride !== undefined
          ? jurisdictionOverride
          : this.places.size === 1 && place !== undefined
            ? place
            : null,
      districtText: this.fields.districtText,
      partyText: this.fields.partyText,
      electionLabel: this.fields.electionLabel,
      magnitude: magnitude ?? null,
      ...(this.fields.unitCode !== undefined ? { unitCode: this.fields.unitCode } : {}),
      candidates: [...this.candidates]
        .map(([name, value]) => {
          const [only] = value.parties;
          return {
            name,
            partyText: value.parties.size === 1 && only !== undefined ? only : null,
            votes: value.votes,
            writeIn: value.writeIn,
            ...(value.isWinner !== undefined ? { isWinner: value.isWinner } : {}),
          };
        })
        .sort((a, b) => byteOrder(a.name, b.name)),
      writeInTotal: this.writeInTotal,
    };
  }
}

/** Tallies in contest-name order, then jurisdiction, for a deterministic cache. */
export function sortTallies(tallies: readonly ContestTally[]): readonly ContestTally[] {
  return [...tallies].sort(
    (a, b) =>
      byteOrder(a.contestName, b.contestName) ||
      byteOrder(a.jurisdictionText ?? '', b.jurisdictionText ?? '') ||
      byteOrder(a.districtText ?? '', b.districtText ?? '') ||
      byteOrder(a.unitCode ?? '', b.unitCode ?? ''),
  );
}
