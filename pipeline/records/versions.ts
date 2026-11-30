// Which text a roll call was on, and which text is labelled (PIPE-version-match rules 1, 4, 5 and
// 6). Pure: no clock, network or bucket.
import { textVersionCode } from '@citizenrun/shared/record';
import type { CongressMeasureType, RollCallKind, TextBasis } from '@citizenrun/shared/record';
import type { BillTextVersion } from '../sources/govinfo.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';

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
