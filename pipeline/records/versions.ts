// Which text a roll call was on, and which text is labelled (PIPE-version-match rules 1 to 7).
// Pure: no clock, network or bucket; `today` is an input.
import { createHash } from 'node:crypto';
import { tagDocument } from '@citizenrun/ai';
import { parseMeasureKey, textVersionCode } from '@citizenrun/shared/record';
import type { CongressMeasureType, RollCallKind, TextBasis } from '@citizenrun/shared/record';
import type { BillTextVersion } from '../sources/govinfo.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import type { ClientSnapshot } from './local-client.ts';
import { LOCAL_TEXT_CAP } from './local-constants.ts';
import { localItemIdOf, localMatterIdOf, localVersionKey } from './rows.ts';
import type {
  BodyTier,
  ClassifiedRollCall,
  DatedVersion,
  TextToLabel,
  TextToLabelInput,
  TextUnit,
  VersionMapRow,
  VersionRow,
} from './types.ts';

export type PassageSubtype = 'passage' | 'concurrence' | 'conference_report' | 'veto_override';

/** Read from the motion text as written, the first that matches; otherwise an ordinary passage. */
export const PASSAGE_SUBTYPE_PATTERNS: readonly {
  readonly subtype: Exclude<PassageSubtype, 'passage'>;
  readonly pattern: RegExp;
}[] = [
  { subtype: 'concurrence', pattern: /concur(?!rent)/iu },
  { subtype: 'conference_report', pattern: /conference report/iu },
  { subtype: 'veto_override', pattern: /veto|objections of the president/iu },
];

export function passageSubtype(question: string): PassageSubtype {
  return (
    PASSAGE_SUBTYPE_PATTERNS.find(({ pattern }) => pattern.test(question))?.subtype ?? 'passage'
  );
}

type Chamber = 'house' | 'senate';

const ENGROSSED: Readonly<Record<Chamber, string>> = { house: 'eh', senate: 'es' };
const ENGROSSED_AMENDMENT: Readonly<Record<Chamber, string>> = { house: 'eah', senate: 'eas' };
const ENROLLED = 'enr';

function dayOf(date: string): string {
  return date.slice(0, 10);
}

/**
 * Dated on or after the vote. An undated enrolled text counts as after every roll call of its
 * measure, because enrollment follows final passage; any other undated version never does.
 */
function onOrAfter(version: BillTextVersion, day: string): boolean {
  if (version.date === null) {
    return version.code === ENROLLED;
  }
  return dayOf(version.date) >= day;
}

/** Dated on or before the vote; an undated version never is. */
function onOrBefore(version: BillTextVersion, day: string): boolean {
  return version.date !== null && dayOf(version.date) <= day;
}

/** The first version of `code` dated on or after the vote, undated last. */
function firstOnOrAfter(
  versions: readonly BillTextVersion[],
  code: string,
  day: string,
): BillTextVersion | null {
  const found = versions
    .map((version, i) => ({ version, i }))
    .filter(({ version }) => version.code === code && onOrAfter(version, day));
  found.sort((a, b) => {
    const x = a.version.date === null ? '￿' : dayOf(a.version.date);
    const y = b.version.date === null ? '￿' : dayOf(b.version.date);
    return x < y ? -1 : x > y ? 1 : a.i - b.i;
  });
  return found[0]?.version ?? null;
}

/** The latest version dated on or before the vote, of `code` when given, else of any code. */
function latestOnOrBefore(
  versions: readonly BillTextVersion[],
  code: string | null,
  day: string,
): BillTextVersion | null {
  let best: BillTextVersion | null = null;
  for (const version of versions) {
    if ((code !== null && version.code !== code) || !onOrBefore(version, day)) continue;
    if (best === null || dayOf(version.date ?? '') > dayOf(best.date ?? '')) {
      best = version;
    }
  }
  return best;
}

/** Rule 1, with rule 4's `no_version` when no version of the right code can be tied. */
export function tieCongressVersion(p: {
  congress: number;
  type: CongressMeasureType;
  rollCallChamber: Chamber;
  kind: RollCallKind;
  question: string;
  date: string;
  versions: readonly BillTextVersion[];
}): { readonly code: string } | { readonly none: 'no_version' } {
  const day = dayOf(p.date);
  const origin: Chamber = p.type.startsWith('h') ? 'house' : 'senate';
  let version: BillTextVersion | null = null;
  if (p.kind === 'passage') {
    if (passageSubtype(p.question) !== 'passage') {
      version = firstOnOrAfter(p.versions, ENROLLED, day);
    } else if (p.rollCallChamber === origin) {
      version = firstOnOrAfter(p.versions, ENGROSSED[origin], day);
    } else {
      version =
        firstOnOrAfter(p.versions, ENGROSSED_AMENDMENT[p.rollCallChamber], day) ??
        latestOnOrBefore(p.versions, ENGROSSED[origin], day);
    }
  } else if (p.kind === 'fast_track' || p.kind === 'killing') {
    version = latestOnOrBefore(p.versions, null, day);
  }
  return version === null ? { none: 'no_version' } : { code: version.code };
}

const DATED = /^\d{4}-\d{2}-\d{2}/;

/**
 * Rule 4 for a state: tied when the bill has a version row with a date. The code is that of the
 * text labelled: `textSha256` is the SHA-256 of the dump's text or, for a bill with no text and an
 * abstract, of the abstract; with neither the code is `title`.
 */
export function tieStateVersion(p: {
  billVersions: readonly DumpRow[];
  textSha256: string | null;
  hasAbstract: boolean;
}): { readonly code: string } | { readonly none: 'no_version' } {
  if (!p.billVersions.some((row) => DATED.test(row['date'] ?? ''))) {
    return { none: 'no_version' };
  }
  if (p.textSha256 !== null) {
    return { code: textVersionCode(p.textSha256) };
  }
  if (p.hasAbstract) {
    throw new RangeError("a bill with an abstract is tied by the abstract's SHA-256");
  }
  return { code: 'title' };
}

/** The most estimated tokens a label request may have (PIPE-version-match). */
export const LABEL_TOKEN_LIMIT = 55_000; // PIPE-version-match
/** The most code points of a state text that is labelled. */
export const STATE_TEXT_CAP = 20_000; // D-414

/** Characters per estimated token. */
const CHARS_PER_TOKEN = 2.5;

export type LabelPart = {
  readonly text: string;
  readonly heading: string | null;
  readonly quoteSource: 'text' | 'abstract' | 'summary' | 'title';
};
export type LabelText = {
  readonly basis: TextBasis;
  readonly parts: readonly LabelPart[];
  readonly codeMixed: boolean;
};

function estimate(fixedBlockChars: number, text: string): number {
  return Math.ceil((fixedBlockChars + text.length) / CHARS_PER_TOKEN);
}

/** The text cut at the last line break that keeps the request under the limit. */
function cutToLimit(text: string, fixedBlockChars: number): string {
  if (estimate(fixedBlockChars, text) <= LABEL_TOKEN_LIMIT) {
    return text;
  }
  const max = Math.floor(LABEL_TOKEN_LIMIT * CHARS_PER_TOKEN) - fixedBlockChars;
  if (max <= 0) {
    throw new RangeError('the fixed block alone passes the token limit');
  }
  const head = text.slice(0, max + 1);
  const newline = head.lastIndexOf('\n');
  if (newline > 0) {
    return text.slice(0, newline);
  }
  // A single line longer than the limit: cut at a code point boundary.
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

const TEXT_DIVISION = /^\s*DIVISION ([A-Z]{1,3})\s*[—–-]/u;
const TEXT_TITLE = /^\s*TITLE ([IVXLCDM]+)\s*[—–-]/u;
const SUMMARY_DIVISION = /\bdivision ([a-z]{1,3})\b\s*[—–-]/giu;
const SUMMARY_TITLE = /\btitle ([ivxlcdm]+)\b\s*[—–-]/giu;
const RESCISSION = /\b(?:rescission|rescinded)\b/iu;

/** Splits text at every match of `heading` (a global pattern); the text before the first is kept. */
function splitSummary(
  summary: string,
  heading: RegExp,
): { heading: string | null; text: string }[] {
  const starts = [...summary.matchAll(heading)].map((match) => match.index);
  if (starts.length === 0) {
    return [];
  }
  const parts: { heading: string | null; text: string }[] = [];
  const preamble = summary.slice(0, starts[0]).trim();
  if (preamble !== '') {
    parts.push({ heading: null, text: preamble });
  }
  starts.forEach((start, i) => {
    const text = summary.slice(start, starts[i + 1] ?? summary.length).trim();
    const firstLine = text.split('\n', 1)[0] ?? text;
    parts.push({ heading: firstLine, text });
  });
  return parts;
}

/** Splits text at its `TITLE` lines; the lines before the first title are a part of their own. */
function splitTitles(text: string): { heading: string | null; text: string }[] {
  const parts: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }];
  for (const line of text.split('\n')) {
    if (TEXT_TITLE.test(line)) {
      parts.push({ heading: line.trim(), lines: [line] });
    } else {
      parts.at(-1)?.lines.push(line);
    }
  }
  return parts
    .map((part) => ({ heading: part.heading, text: part.lines.join('\n') }))
    .filter((part) => part.heading !== null || part.text.trim() !== '');
}

function distinct(values: Iterable<string>): number {
  return new Set(values).size;
}

/**
 * Rule 6, the code half of clean or mixed (PC12B-41): two or more distinct division headings or
 * title headings in the summary or the text, or the word "rescission" or "rescinded".
 */
export function codeHalfMixed(summaryText: string | null, text: string | null): boolean {
  if (text !== null) {
    const lines = text.split('\n');
    const headings = (pattern: RegExp) =>
      distinct(lines.flatMap((line) => pattern.exec(line)?.[1] ?? []));
    if (headings(TEXT_DIVISION) >= 2 || headings(TEXT_TITLE) >= 2 || RESCISSION.test(text)) {
      return true;
    }
  }
  if (summaryText !== null) {
    const headings = (pattern: RegExp) =>
      distinct([...summaryText.matchAll(pattern)].map((match) => (match[1] ?? '').toLowerCase()));
    if (
      headings(SUMMARY_DIVISION) >= 2 ||
      headings(SUMMARY_TITLE) >= 2 ||
      RESCISSION.test(summaryText)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Rule 5 for Congress: the voted text whole when the request stays under the limit; otherwise a
 * larger bill (`capped`, always mixed), split by its divisions, else its summary's division
 * headings, else its title headings, else the text alone, each part cut under the limit.
 */
export function congressLabelText(
  t: {
    text: string;
    divisions: readonly { heading: string; text: string }[];
    titleHeadings: number;
    summaryText: string | null;
    title: string;
  },
  fixedBlockChars: number,
): LabelText {
  if (estimate(fixedBlockChars, t.text) <= LABEL_TOKEN_LIMIT) {
    return {
      basis: 'whole',
      parts: [{ text: t.text, heading: null, quoteSource: 'text' }],
      codeMixed: codeHalfMixed(t.summaryText, t.text),
    };
  }
  let parts: LabelPart[];
  const summaryParts = t.summaryText === null ? [] : splitSummary(t.summaryText, SUMMARY_DIVISION);
  if (t.divisions.length >= 2) {
    parts = t.divisions.map((division) => ({
      text: division.text,
      heading: division.heading,
      quoteSource: 'text',
    }));
  } else if (summaryParts.filter((part) => part.heading !== null).length >= 2) {
    parts = summaryParts.map((part) => ({ ...part, quoteSource: 'summary' }));
  } else if (t.titleHeadings >= 2) {
    parts = splitTitles(t.text).map((part) => ({ ...part, quoteSource: 'text' }));
  } else {
    parts = [{ text: t.text, heading: null, quoteSource: 'text' }];
  }
  return {
    basis: 'capped',
    parts: parts.map((part) => ({ ...part, text: cutToLimit(part.text, fixedBlockChars) })),
    codeMixed: true,
  };
}

function nonEmpty(value: string | null): value is string {
  return value !== null && value.trim() !== '';
}

/**
 * Rule 5 for a state: the abstract; else the text, cut to its first 20,000 code points (`capped`,
 * partial); else the title (`title`).
 */
export function stateLabelText(t: {
  abstract: string | null;
  rawText: string | null;
  title: string;
}): LabelText {
  const codeMixed = codeHalfMixed(t.abstract, t.rawText);
  if (nonEmpty(t.abstract)) {
    return {
      basis: 'abstract',
      parts: [{ text: t.abstract, heading: null, quoteSource: 'abstract' }],
      codeMixed,
    };
  }
  if (nonEmpty(t.rawText)) {
    const points = Array.from(t.rawText);
    const capped = points.length > STATE_TEXT_CAP;
    return {
      basis: capped ? 'capped' : 'whole',
      parts: [
        {
          text: capped ? points.slice(0, STATE_TEXT_CAP).join('') : t.rawText,
          heading: null,
          quoteSource: 'text',
        },
      ],
      codeMixed,
    };
  }
  return {
    basis: 'title',
    parts: [{ text: t.title, heading: null, quoteSource: 'title' }],
    codeMixed,
  };
}

// --- Rules 2, 3 and 7, and rule 5's units ---

/** Rule 2: a roll call this many days old or less with no version of the right code awaits its text. */
export const AWAITING_TEXT_DAYS = 30;

/** Rule 3: words of a version note that mark the text the vote passed, not a later text. */
export const PASSED_TEXT_NOTE_WORDS = [
  'enrolled',
  'chaptered',
  'passed legislature',
  'session law',
] as const;

/** True when the note, without regard to case, holds one of the passed-text words; never for null. */
export function isPassedTextNote(note: string | null): boolean {
  if (note === null) return false;
  const lower = note.toLowerCase();
  return PASSED_TEXT_NOTE_WORDS.some((word) => lower.includes(word));
}

/**
 * The date of the latest version whose text differs from a text voted on: the latest date among
 * the versions whose note is not a passed-text note; null when every version has one.
 */
export function textChangedOn(dated: readonly DatedVersion[]): string | null {
  let latest: string | null = null;
  for (const version of dated) {
    if (isPassedTextNote(version.note)) continue;
    if (latest === null || version.date > latest) latest = version.date;
  }
  return latest;
}

function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function mapRow(
  rollCall: ClassifiedRollCall,
  version: VersionRow | null,
  reason: VersionMapRow['reason'],
): VersionMapRow {
  return {
    roll_call_key: rollCall.source_key,
    measure_key: rollCall.measure_key,
    version_key: version?.source_key ?? null,
    text_basis: version?.text_basis ?? null,
    text_sha256: version?.text_sha256 ?? null,
    division_text_sha256: version?.division_text_sha256 ?? [],
    full_text_sha256: version?.full_text_sha256 ?? null,
    raw_sha256: version?.raw_sha256 ?? null,
    reason,
  };
}

/** The kinds rule 1 ties to a version. */
const TIED_KINDS: ReadonlySet<RollCallKind> = new Set(['passage', 'fast_track', 'killing']);

/**
 * Rules 1 to 4 and 7: one version-map row per roll call. Congress ties the version the action
 * produced (rule 1); with none of the right code, a roll call 30 days old or less on `today` is
 * `awaiting_text` (rule 2), an older one `no_version` (rule 4). A state ties every roll call on a
 * bill with dated versions to the bill's one version, with `text_changed` for a vote dated before
 * the latest version that is not a passed-text version (rule 3); with no dated versions,
 * `no_version`. The text fields are the tied version row's, filled by the stage once the text is
 * read.
 */
export function tieVersions(
  tier: BodyTier,
  rollCalls: readonly ClassifiedRollCall[],
  versions: readonly VersionRow[],
  today: string,
): VersionMapRow[] {
  if (tier === 'local') {
    throw new RangeError('a local body is tied by tieLocalVersions');
  }
  const byMeasure = new Map<string, VersionRow[]>();
  for (const version of versions) {
    const list = byMeasure.get(version.measure_key) ?? [];
    list.push(version);
    byMeasure.set(version.measure_key, list);
  }
  return rollCalls.map((rollCall) => {
    if (rollCall.measure_key === null) {
      return mapRow(rollCall, null, 'no_version');
    }
    const own = byMeasure.get(rollCall.measure_key) ?? [];
    if (tier === 'state') {
      const version = own[0] ?? null;
      if (version === null || version.dated_versions.length === 0) {
        return mapRow(rollCall, null, 'no_version');
      }
      const changed = textChangedOn(version.dated_versions);
      return mapRow(
        rollCall,
        version,
        changed !== null && rollCall.vote_date < changed ? 'text_changed' : null,
      );
    }
    const measure = parseMeasureKey(rollCall.measure_key);
    let tied: VersionRow | null = null;
    if (measure?.source === 'congress') {
      const tie = tieCongressVersion({
        congress: measure.congress,
        type: measure.type,
        rollCallChamber: rollCall.body_key === 'us-senate' ? 'senate' : 'house',
        kind: rollCall.kind,
        question: rollCall.question,
        date: rollCall.vote_date,
        versions: own.map((row) => ({ code: row.version_code, date: row.version_date, label: '' })),
      });
      tied = 'code' in tie ? (own.find((row) => row.version_code === tie.code) ?? null) : null;
    }
    if (tied !== null) {
      return mapRow(rollCall, tied, null);
    }
    const fresh =
      TIED_KINDS.has(rollCall.kind) && daysFrom(rollCall.vote_date, today) <= AWAITING_TEXT_DAYS;
    return mapRow(rollCall, null, fresh ? 'awaiting_text' : 'no_version');
  });
}

const QUOTE_MAX = 600;

function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * A verbatim span around the signal. The version row's text(600) counts UTF-16 units
 * and forbids C0 controls and DEL. Stop at those boundaries instead of joining words
 * across them or rewriting the source that the unit hash covers.
 */
function quoteAt(line: string, signal: number): string | null {
  const printable = (index: number) => {
    const code = line.charCodeAt(index);
    return code > 0x1f && code !== 0x7f;
  };
  let start = signal;
  let end = signal;
  while (start > 0 && signal - start < QUOTE_MAX && printable(start - 1)) start -= 1;
  while (end < line.length && end - signal < QUOTE_MAX && printable(end)) end += 1;
  if (end - start > QUOTE_MAX) {
    // Keep context on both sides of a late match, without cutting a surrogate pair.
    start = Math.max(start, Math.min(signal - QUOTE_MAX / 2, end - QUOTE_MAX));
    end = start + QUOTE_MAX;
  }
  const first = line.charCodeAt(start);
  const last = line.charCodeAt(end - 1);
  if (first >= 0xdc00 && first <= 0xdfff) start += 1;
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return line.slice(start, end).trim() || null;
}

/** The first matching line, keeping the actual marker even on a long dump line. */
function firstMixedLine(text: string | null, summary: boolean): string | null {
  if (text === null) return null;
  const division = summary ? /\bdivision [a-z]{1,3}\b\s*[—–-]/iu : TEXT_DIVISION;
  const title = summary ? /\btitle [ivxlcdm]+\b\s*[—–-]/iu : TEXT_TITLE;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const match = RESCISSION.exec(line) ?? division.exec(line) ?? title.exec(line);
    if (match) return quoteAt(line, match.index);
  }
  return null;
}

/** Rule 6's quote: the first matching line of the text, else of the summary or abstract. */
function codeHalfQuote(summary: string | null, text: string | null): string | null {
  return firstMixedLine(text, false) ?? firstMixedLine(summary, true);
}

/** The text split at its `DIVISION` lines, as the bill text converter gives its divisions. */
function textDivisions(text: string): { heading: string; text: string }[] {
  const divisions: { heading: string; lines: string[] }[] = [];
  for (const line of text.split('\n')) {
    if (TEXT_DIVISION.test(line)) {
      divisions.push({ heading: line.trim(), lines: [line] });
    } else {
      divisions.at(-1)?.lines.push(line);
    }
  }
  return divisions.map((d) => ({ heading: d.heading, text: d.lines.join('\n') }));
}

function units(parts: readonly LabelPart[]): TextUnit[] {
  return parts.map((part) => ({
    text: part.text,
    sha256: sha256Text(part.text),
    division: part.heading,
  }));
}

/**
 * Rule 5 and rule 6: the text sent to the label call. Congress: the voted text whole under 55,000
 * estimated tokens, else a larger bill split by its divisions, the CRS summary's division headings,
 * its title headings or not at all, each unit cut under the limit (`capped`, mixed). States: the
 * abstract, else the text cut to 20,000 code points (`whole` or `capped`), else the title with no
 * unit. Text is NFC; each unit's hash is of its UTF-8 text.
 */
export function textToLabel(input: TextToLabelInput): TextToLabel {
  if (input.tier === 'congress') {
    const text = input.text.normalize('NFC');
    const summary = input.crsSummary === null ? null : input.crsSummary.normalize('NFC');
    const titleHeadings = new Set(
      text.split('\n').flatMap((line) => TEXT_TITLE.exec(line)?.[1] ?? []),
    ).size;
    const label = congressLabelText(
      { text, divisions: textDivisions(text), titleHeadings, summaryText: summary, title: '' },
      input.labelBlockChars,
    );
    const quote =
      codeHalfQuote(summary, text) ??
      (label.basis === 'capped'
        ? quoteAt(label.parts.find((p) => p.heading !== null)?.heading ?? '', 0)
        : null);
    return {
      basis: label.basis,
      units: units(label.parts),
      codeHalf: { mixed: label.codeMixed, quote: label.codeMixed ? quote : null },
      unitsFromSummary: label.parts.some((part) => part.quoteSource === 'summary'),
    };
  }
  if (input.tier === 'local') {
    const label = localLabelText(input.text === null ? null : input.text.normalize('NFC'));
    const kept = label.parts[0]?.text ?? null;
    return {
      basis: label.basis,
      units: label.basis === 'title' ? [] : units(label.parts),
      codeHalf: {
        mixed: label.codeMixed,
        quote: label.codeMixed ? codeHalfQuote(null, kept) : null,
      },
      unitsFromSummary: false,
    };
  }
  const abstract = input.abstract === null ? null : input.abstract.normalize('NFC');
  const rawText = input.rawText === null ? null : input.rawText.normalize('NFC');
  const label = stateLabelText({ abstract, rawText, title: input.title.normalize('NFC') });
  return {
    basis: label.basis,
    units: label.basis === 'title' ? [] : units(label.parts),
    codeHalf: {
      mixed: label.codeMixed,
      quote: label.codeMixed ? codeHalfQuote(abstract, rawText) : null,
    },
    unitsFromSummary: false,
  };
}

// --- Local bodies (PIPE-version-match rule 5, "Local (16)") ---

/**
 * Rule 5 for a local matter: its text at the action, cut to its first 20,000 code points
 * (`whole`, or `capped` when cut); with no text, `title` and no part (no version is tied).
 */
export function localLabelText(text: string | null): LabelText {
  if (!nonEmpty(text)) {
    return { basis: 'title', parts: [], codeMixed: false };
  }
  const points = Array.from(text);
  const capped = points.length > LOCAL_TEXT_CAP;
  const kept = capped ? points.slice(0, LOCAL_TEXT_CAP).join('') : text;
  return {
    basis: capped ? 'capped' : 'whole',
    parts: [{ text: kept, heading: null, quoteSource: 'text' }],
    codeMixed: codeHalfMixed(null, kept),
  };
}

function codePointCount(text: string): number {
  return Array.from(text).length;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The version tie of a local body's roll calls (PIPE-version-match rule 5, "Local (16)"): a roll
 * call on a selected measure is tied to its matter's text at the item's version (the snapshot's
 * `source_matters` row of the matter and that version, its text in `texts` by its SHA-256). The
 * version code is `t` and 12 hex characters of the full text's hash; the tag document is the
 * whole title and the kept text (`tagDocument`), whose hash and length are the version row's
 * `text_sha256` and `text_chars`. With no text, or on a measure that is not selected, the roll call
 * is `no_version`. Pure: the stage loads `texts` from the text cache and writes the documents.
 */
export function tieLocalVersions(input: {
  rollCalls: readonly ClassifiedRollCall[];
  selection: readonly SelectionRowLike[];
  snapshot: ClientSnapshot;
  titles: ReadonlyMap<string, string>;
  texts: ReadonlyMap<string, string>;
}): {
  versions: VersionRow[];
  versionMap: VersionMapRow[];
  tagDocuments: { sha256: string; text: string }[];
} {
  const selected = new Set(
    input.selection.filter((row) => row.selected).map((row) => row.measure_key),
  );
  const items = new Map(input.snapshot.items.map((item) => [item.item_id, item]));
  const matters = new Map<string, ClientSnapshot['matters'][number]>();
  for (const row of input.snapshot.matters) {
    matters.set(`${row.matter_id}\u0000${row.version ?? ''}`, row);
  }
  const versions = new Map<string, VersionRow>();
  const documents = new Map<string, string>();
  const versionMap = input.rollCalls.map((rollCall): VersionMapRow => {
    const measureKey = rollCall.measure_key;
    const itemId = localItemIdOf(rollCall.source_key);
    const matterId = measureKey === null ? null : localMatterIdOf(measureKey);
    const item = itemId === null ? undefined : items.get(itemId);
    if (
      measureKey === null ||
      matterId === null ||
      item === undefined ||
      !selected.has(measureKey)
    ) {
      return mapRow(rollCall, null, 'no_version');
    }
    const matter = matters.get(`${matterId}\u0000${item.matter_version ?? ''}`);
    const fullSha = matter?.full_text_sha256 ?? null;
    const fullText = fullSha === null ? undefined : input.texts.get(fullSha);
    if (matter === undefined || fullSha === null || fullText === undefined) {
      return mapRow(rollCall, null, 'no_version');
    }
    const label = textToLabel({
      tier: 'local',
      title: input.titles.get(measureKey) ?? '',
      text: fullText,
    });
    const kept = label.units[0]?.text;
    if (kept === undefined || label.basis === 'title') {
      return mapRow(rollCall, null, 'no_version');
    }
    const code = textVersionCode(fullSha);
    const versionKey = localVersionKey(measureKey, code);
    let version = versions.get(versionKey);
    if (version === undefined) {
      const document = tagDocument({ title: input.titles.get(measureKey) ?? '', text: kept });
      const documentSha = sha256Text(document);
      documents.set(documentSha, document);
      version = {
        source_key: versionKey,
        measure_key: measureKey,
        version_code: code,
        version_date: null,
        dated_versions: [],
        source_url: matter.source_url,
        raw_sha256: null,
        full_text_sha256: fullSha,
        full_text_chars: matter.full_text_chars ?? codePointCount(fullText),
        text_basis: label.basis,
        text_sha256: documentSha,
        text_chars: codePointCount(document),
        division_text_sha256: [],
        units_from_summary: false,
        code_half: null,
      };
      versions.set(versionKey, version);
    }
    return mapRow(rollCall, version, null);
  });
  return {
    versions: [...versions.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    versionMap: versionMap.sort((a, b) => byteOrder(a.roll_call_key, b.roll_call_key)),
    tagDocuments: [...documents.entries()]
      .map(([sha256, text]) => ({ sha256, text }))
      .sort((a, b) => byteOrder(a.sha256, b.sha256)),
  };
}

type SelectionRowLike = { readonly measure_key: string; readonly selected: boolean };
