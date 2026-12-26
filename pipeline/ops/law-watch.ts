// Automated statute-cliff and section-hash watcher for template YAML quotes and rule metadata.
// Zero-network quote-date scanning flags upcoming statutory deadlines for human review without
// ever auto-blanking a rule; section-hash diffing catches statutory amendments even when a
// quoted substring remains verbatim in the amended section.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Calendar date in ISO `YYYY-MM-DD` form. */
export type IsoDate = string;

/** Default forward lookahead window (calendar days) for quote-date cliff alerts. */
export const DEFAULT_LOOKAHEAD_DAYS = 90;

/** Canonical temporal cliff cue phrases scanned in statutory quotes and notes. */
export const QUOTE_DATE_CUES = [
  'until',
  'through',
  'prior to',
  'beginning',
  'effective',
  'expires',
  'sunset',
  'on and after',
  'starting',
] as const;

export type QuoteDateCue = (typeof QUOTE_DATE_CUES)[number] | 'valid_to' | 'valid_from';

export type DatePrecision = 'day' | 'month';

/** One statutory quote or rule-metadata item to inspect for upcoming date cliffs. */
export type QuoteScanEntry = {
  readonly state: string;
  readonly path: string;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly sourceFile?: string;
  readonly validFrom?: IsoDate | null;
  readonly validTo?: IsoDate | null;
};

/** Rule-engine citation shape accepted by `extractQuotesFromRuleCitations`. */
export type RuleCitationMetadata = {
  readonly id?: string;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly validFrom?: IsoDate | null;
  readonly validTo?: IsoDate | null;
};

export type ScanQuoteDatesOptions = {
  /** Reference calendar date (`YYYY-MM-DD`) used to evaluate the lookahead horizon. */
  readonly today: IsoDate;
  /** Number of calendar days ahead of `today` to flag (default 90). */
  readonly horizonDays?: number;
  /** Optional number of calendar days before `today` to include recently elapsed cliffs (default 0). */
  readonly lookbackDays?: number;
};

/** Structured alert emitted for an upcoming statutory date cliff. Rules are never auto-blanked. */
export type QuoteDateAlert = {
  readonly kind: 'quote_date_cliff';
  readonly status: 'under_review';
  readonly autoBlanked: false;
  readonly state: string;
  readonly path: string;
  readonly sourceFile: string | null;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly triggerPhrase: QuoteDateCue;
  readonly matchedDate: IsoDate;
  readonly datePrecision: DatePrecision;
  readonly rawDateText: string;
  readonly daysUntil: number;
  readonly snippet: string;
};

/** Extracted legislative amendment metadata from statutory section text. */
export type AmendingActMetadata = {
  readonly bills: readonly string[];
  readonly chapters: readonly string[];
  readonly effectiveDates: readonly IsoDate[];
  readonly rawNotes: readonly string[];
  readonly latestYear: number | null;
};

/** Normalized text, SHA-256 digest, and amending-act metadata for one statute section. */
export type HashedStatuteSection = {
  readonly normalizedText: string;
  readonly sha256: string;
  readonly amendingActs: AmendingActMetadata;
};

/** Previously recorded baseline for one cited statutory section. */
export type StatuteSectionBaseline = {
  readonly sectionKey?: string;
  readonly state: string;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly sha256: string;
  readonly amendingActs?: AmendingActMetadata;
  readonly citedQuotes?: readonly string[];
  readonly checkedAt?: string;
};

/** Newly fetched raw statutory section text to compare against a baseline. */
export type StatuteSectionSnapshot = {
  readonly sectionKey?: string;
  readonly state: string;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly rawText: string;
  readonly fetchedAt: string;
};

/** Structured alert emitted whenever a cited statute section's normalized hash changes. */
export type StatuteSectionChangeAlert = {
  readonly kind: 'section_changed';
  readonly status: 'under_review';
  readonly autoBlanked: false;
  readonly sectionKey: string;
  readonly state: string;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly previousSha256: string;
  readonly currentSha256: string;
  readonly quotesStillPresent: boolean;
  readonly quoteUnchangedButSectionChanged: boolean;
  readonly missingQuotes: readonly string[];
  readonly previousAmendingActs: AmendingActMetadata | null;
  readonly currentAmendingActs: AmendingActMetadata;
  readonly newBills: readonly string[];
  readonly newChapters: readonly string[];
  readonly detectedEffectiveDates: readonly IsoDate[];
  readonly fetchedAt: string;
};

export type DiffStatuteSectionHashesResult = {
  readonly alerts: readonly StatuteSectionChangeAlert[];
  readonly updatedBaselines: readonly StatuteSectionBaseline[];
  readonly counts: {
    readonly checked: number;
    readonly changed: number;
    readonly unchanged: number;
    readonly untracked: number;
    readonly quoteUnchangedButSectionChanged: number;
  };
};

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

const MONTH_MAP: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const MONTH_PATTERN =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\\.?|Feb\\.?|Mar\\.?|Apr\\.?|Jun\\.?|Jul\\.?|Aug\\.?|Sept?\\.?|Oct\\.?|Nov\\.?|Dec\\.?)';

const DATE_EXTRACTOR_RE = new RegExp(
  [
    // ISO YYYY-MM-DD
    '(?<iso>\\b(?:19|20|21)\\d{2}-\\d{2}-\\d{2}\\b)',
    // US numeric MM/DD/YYYY
    '(?<us>\\b\\d{1,2}/\\d{1,2}/(?:19|20|21)\\d{2}\\b)',
    // Month Day, Year (e.g. January 1, 2027 or Jan. 1st, 2027)
    `(?<mdy>\\b${MONTH_PATTERN}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(?:19|20|21)\\d{2}\\b)`,
    // Day Month Year (e.g. 1 January 2027)
    `(?<dmy>\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:day\\s+of\\s+)?${MONTH_PATTERN},?\\s+(?:19|20|21)\\d{2}\\b)`,
    // Month Year (e.g. July 2027 or December, 2026)
    `(?<my>\\b${MONTH_PATTERN},?\\s+(?:19|20|21)\\d{2}\\b)`,
  ].join('|'),
  'giu',
);

type CuePattern = {
  readonly canonical: Exclude<QuoteDateCue, 'valid_to' | 'valid_from'>;
  readonly pattern: RegExp;
  readonly side: 'before' | 'both';
  readonly monthBoundary: 'start' | 'end';
};

const CUE_PATTERNS: readonly CuePattern[] = [
  {
    canonical: 'on and after',
    pattern: /\bon\s+(?:and|or)\s+after\b/giu,
    side: 'before',
    monthBoundary: 'start',
  },
  {
    canonical: 'prior to',
    pattern: /\bprior\s+to\b/giu,
    side: 'before',
    monthBoundary: 'end',
  },
  {
    canonical: 'until',
    pattern: /\buntil\b/giu,
    side: 'before',
    monthBoundary: 'end',
  },
  {
    canonical: 'through',
    pattern: /\bthrough\b/giu,
    side: 'before',
    monthBoundary: 'end',
  },
  {
    canonical: 'beginning',
    pattern: /\b(?:beginning|commencing)\b/giu,
    side: 'before',
    monthBoundary: 'start',
  },
  {
    canonical: 'starting',
    pattern: /\bstarting\b/giu,
    side: 'before',
    monthBoundary: 'start',
  },
  {
    canonical: 'effective',
    pattern: /\b(?:effective|operative)\b/giu,
    side: 'both',
    monthBoundary: 'start',
  },
  {
    canonical: 'expires',
    pattern: /\b(?:expires?|expiring|expiration|terminates?|inoperative|repealed)\b/giu,
    side: 'both',
    monthBoundary: 'end',
  },
  {
    canonical: 'sunset',
    pattern: /\bsunsets?(?:ting)?\b/giu,
    side: 'both',
    monthBoundary: 'end',
  },
];

const MAX_CUE_BEFORE_CHARS = 70;
const MAX_CUE_AFTER_CHARS = 40;
const SNIPPET_RADIUS = 60;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function formatIsoDate(year: number, month: number, day: number): IsoDate | null {
  if (year < 1900 || year > 2199 || month < 1 || month > 12) {
    return null;
  }
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseIsoDayNumber(date: IsoDate): number | null {
  const match = ISO_DATE_RE.exec(date.trim());
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (formatIsoDate(year, month, day) === null) {
    return null;
  }
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

function monthNumber(token: string): number | null {
  const key = token.toLowerCase().replace(/\.$/, '');
  return MONTH_MAP[key] ?? null;
}

type ParsedDateMatch = {
  readonly isoDate: IsoDate;
  readonly precision: DatePrecision;
  readonly rawText: string;
  readonly start: number;
  readonly end: number;
};

function resolveDateMatch(
  match: RegExpExecArray,
  monthBoundary: 'start' | 'end',
): ParsedDateMatch | null {
  const rawText = match[0];
  const groups = match.groups ?? {};
  const start = match.index;
  const end = start + rawText.length;

  if (groups['iso'] !== undefined) {
    const parts = ISO_DATE_RE.exec(rawText);
    if (parts === null) return null;
    const isoDate = formatIsoDate(Number(parts[1]), Number(parts[2]), Number(parts[3]));
    return isoDate === null ? null : { isoDate, precision: 'day', rawText, start, end };
  }

  if (groups['us'] !== undefined) {
    const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(rawText);
    if (parts === null) return null;
    const isoDate = formatIsoDate(Number(parts[3]), Number(parts[1]), Number(parts[2]));
    return isoDate === null ? null : { isoDate, precision: 'day', rawText, start, end };
  }

  if (groups['mdy'] !== undefined) {
    const parts = /^([A-Za-z.]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(rawText);
    if (parts === null) return null;
    const month = monthNumber(parts[1] ?? '');
    if (month === null) return null;
    const isoDate = formatIsoDate(Number(parts[3]), month, Number(parts[2]));
    return isoDate === null ? null : { isoDate, precision: 'day', rawText, start, end };
  }

  if (groups['dmy'] !== undefined) {
    const parts = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:day\s+of\s+)?([A-Za-z.]+),?\s+(\d{4})$/i.exec(
      rawText,
    );
    if (parts === null) return null;
    const month = monthNumber(parts[2] ?? '');
    if (month === null) return null;
    const isoDate = formatIsoDate(Number(parts[3]), month, Number(parts[1]));
    return isoDate === null ? null : { isoDate, precision: 'day', rawText, start, end };
  }

  if (groups['my'] !== undefined) {
    const parts = /^([A-Za-z.]+),?\s+(\d{4})$/i.exec(rawText);
    if (parts === null) return null;
    const month = monthNumber(parts[1] ?? '');
    if (month === null) return null;
    const year = Number(parts[2]);
    const day = monthBoundary === 'end' ? daysInMonth(year, month) : 1;
    const isoDate = formatIsoDate(year, month, day);
    return isoDate === null ? null : { isoDate, precision: 'month', rawText, start, end };
  }

  return null;
}

/** True when the gap between cue and date crosses a full sentence boundary (ignoring common abbr.). */
function crossesSentenceBoundary(between: string): boolean {
  if (/[;!?]/.test(between)) {
    return true;
  }
  const scrubbed = between.replace(
    /\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|Sec|Art|Ch|No|Subd|Subsec|Stats|Cal|Rev|Gen|Code)\./giu,
    'ABBR',
  );
  return /\.\s+[A-Z]/.test(scrubbed);
}

type FoundCue = {
  readonly canonical: Exclude<QuoteDateCue, 'valid_to' | 'valid_from'>;
  readonly monthBoundary: 'start' | 'end';
  readonly distance: number;
};

function findNearestCue(text: string, dateStart: number, dateEnd: number): FoundCue | null {
  const beforeWindowStart = Math.max(0, dateStart - MAX_CUE_BEFORE_CHARS);
  const beforeSlice = text.slice(beforeWindowStart, dateStart);
  const afterWindowEnd = Math.min(text.length, dateEnd + MAX_CUE_AFTER_CHARS);
  const afterSlice = text.slice(dateEnd, afterWindowEnd);

  let best: FoundCue | null = null;

  for (const cue of CUE_PATTERNS) {
    // Check cues preceding the date
    const beforeRe = new RegExp(cue.pattern.source, cue.pattern.flags);
    for (const match of beforeSlice.matchAll(beforeRe)) {
      const matchEnd = match.index + match[0].length;
      const between = beforeSlice.slice(matchEnd);
      if (crossesSentenceBoundary(between)) {
        continue;
      }
      const distance = between.length;
      if (best === null || distance < best.distance) {
        best = { canonical: cue.canonical, monthBoundary: cue.monthBoundary, distance };
      }
    }

    // Check cues immediately following the date (e.g. "January 1, 2027 sunset")
    if (cue.side === 'both') {
      const afterRe = new RegExp(cue.pattern.source, cue.pattern.flags);
      for (const match of afterSlice.matchAll(afterRe)) {
        const between = afterSlice.slice(0, match.index);
        if (crossesSentenceBoundary(between)) {
          continue;
        }
        // Slight preference for preceding cues when tied
        const distance = between.length + 5;
        if (best === null || distance < best.distance) {
          best = { canonical: cue.canonical, monthBoundary: cue.monthBoundary, distance };
        }
      }
    }
  }

  return best;
}

function buildSnippet(text: string, start: number, end: number): string {
  const sliceStart = Math.max(0, start - SNIPPET_RADIUS);
  const sliceEnd = Math.min(text.length, end + SNIPPET_RADIUS);
  const prefix = sliceStart > 0 ? '...' : '';
  const suffix = sliceEnd < text.length ? '...' : '';
  return `${prefix}${text.slice(sliceStart, sliceEnd).replace(/\s+/gu, ' ').trim()}${suffix}`;
}

function compareAlerts(a: QuoteDateAlert, b: QuoteDateAlert): number {
  return (
    a.daysUntil - b.daysUntil ||
    byteOrder(a.matchedDate, b.matchedDate) ||
    byteOrder(a.state, b.state) ||
    byteOrder(a.path, b.path) ||
    byteOrder(a.citation, b.citation) ||
    byteOrder(a.triggerPhrase, b.triggerPhrase)
  );
}

/**
 * Zero-network daily quote-date cliff scanner.
 * Scans statutory quotes and rule validity bounds for dates near temporal cliff cues within the
 * configured lookahead window. Emits structured `under_review` alerts sorted by soonest date and
 * never auto-blanks any rule.
 */
export function scanQuoteDates(
  entries: Iterable<QuoteScanEntry>,
  options: ScanQuoteDatesOptions,
): readonly QuoteDateAlert[] {
  const todayDay = parseIsoDayNumber(options.today);
  if (todayDay === null) {
    throw new RangeError(`Invalid today ISO date: ${options.today}`);
  }
  const horizonDays = options.horizonDays ?? DEFAULT_LOOKAHEAD_DAYS;
  const lookbackDays = options.lookbackDays ?? 0;
  if (!Number.isFinite(horizonDays) || horizonDays < 0) {
    throw new RangeError(`horizonDays must be a non-negative finite number`);
  }
  if (!Number.isFinite(lookbackDays) || lookbackDays < 0) {
    throw new RangeError(`lookbackDays must be a non-negative finite number`);
  }

  const alerts: QuoteDateAlert[] = [];
  const seen = new Set<string>();

  const pushAlert = (alert: QuoteDateAlert): void => {
    const key = [
      alert.state,
      alert.path,
      alert.citation,
      alert.matchedDate,
      alert.triggerPhrase,
    ].join('|');
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    alerts.push(alert);
  };

  for (const entry of entries) {
    const state = entry.state.trim().toUpperCase();
    const sourceFile = entry.sourceFile ?? null;

    // 1. Check explicit rule metadata validity boundaries (`validTo`, `validFrom`)
    const metadataChecks: readonly {
      readonly date: IsoDate | null | undefined;
      readonly cue: 'valid_to' | 'valid_from';
    }[] = [
      { date: entry.validTo, cue: 'valid_to' },
      { date: entry.validFrom, cue: 'valid_from' },
    ];
    for (const check of metadataChecks) {
      if (check.date === null || check.date === undefined || check.date.trim() === '') {
        continue;
      }
      const targetDay = parseIsoDayNumber(check.date);
      if (targetDay === null) {
        continue;
      }
      const daysUntil = targetDay - todayDay;
      if (daysUntil >= -lookbackDays && daysUntil <= horizonDays) {
        pushAlert({
          kind: 'quote_date_cliff',
          status: 'under_review',
          autoBlanked: false,
          state,
          path: entry.path,
          sourceFile,
          citation: entry.citation,
          sourceUrl: entry.sourceUrl,
          triggerPhrase: check.cue,
          matchedDate: check.date.trim(),
          datePrecision: 'day',
          rawDateText: check.date.trim(),
          daysUntil,
          snippet: entry.quote.replace(/\s+/gu, ' ').trim().slice(0, 180),
        });
      }
    }

    // 2. Scan quote text for dates near temporal cliff cues
    const quoteText = entry.quote;
    if (quoteText.trim() === '') {
      continue;
    }

    const dateRe = new RegExp(DATE_EXTRACTOR_RE.source, DATE_EXTRACTOR_RE.flags);
    let match: RegExpExecArray | null = dateRe.exec(quoteText);
    while (match !== null) {
      const cue = findNearestCue(quoteText, match.index, match.index + match[0].length);
      if (cue !== null) {
        const resolved = resolveDateMatch(match, cue.monthBoundary);
        if (resolved !== null) {
          const targetDay = parseIsoDayNumber(resolved.isoDate);
          if (targetDay !== null) {
            const daysUntil = targetDay - todayDay;
            if (daysUntil >= -lookbackDays && daysUntil <= horizonDays) {
              pushAlert({
                kind: 'quote_date_cliff',
                status: 'under_review',
                autoBlanked: false,
                state,
                path: entry.path,
                sourceFile,
                citation: entry.citation,
                sourceUrl: entry.sourceUrl,
                triggerPhrase: cue.canonical,
                matchedDate: resolved.isoDate,
                datePrecision: resolved.precision,
                rawDateText: resolved.rawText,
                daysUntil,
                snippet: buildSnippet(quoteText, resolved.start, resolved.end),
              });
            }
          }
        }
      }
      match = dateRe.exec(quoteText);
    }
  }

  return alerts.sort(compareAlerts);
}

function readOptionalIsoDate(
  record: Record<string, unknown>,
  keys: readonly string[],
): IsoDate | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && parseIsoDayNumber(val) !== null) {
      return val.trim();
    }
  }
  return null;
}

function walkYamlDocument(
  value: unknown,
  path: readonly string[],
  meta: { readonly state: string; readonly sourceFile?: string },
  out: QuoteScanEntry[],
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      walkYamlDocument(item, [...path, String(index)], meta, out);
    });
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  const record = value as Record<string, unknown>;
  const quote = typeof record['quote'] === 'string' ? record['quote'] : null;
  const citation = typeof record['citation'] === 'string' ? record['citation'] : null;
  const sourceUrl =
    typeof record['source_url'] === 'string'
      ? record['source_url']
      : typeof record['sourceUrl'] === 'string'
        ? record['sourceUrl']
        : null;
  const validFrom = readOptionalIsoDate(record, ['valid_from', 'validFrom']);
  const validTo = readOptionalIsoDate(record, ['valid_to', 'validTo']);

  if (
    (quote !== null && citation !== null) ||
    (validTo !== null && citation !== null) ||
    (validFrom !== null && citation !== null)
  ) {
    out.push({
      state: meta.state,
      path: path.join('.'),
      citation,
      sourceUrl: sourceUrl ?? '',
      quote: quote ?? '',
      ...(meta.sourceFile !== undefined ? { sourceFile: meta.sourceFile } : {}),
      validFrom,
      validTo,
    });
  }

  for (const [key, child] of Object.entries(record)) {
    walkYamlDocument(child, [...path, key], meta, out);
  }
}

/** Extracts every cited quote and rule validity metadata node from a parsed YAML template object. */
export function extractQuotesFromYamlDocument(
  doc: unknown,
  meta: { readonly state?: string; readonly sourceFile?: string } = {},
): readonly QuoteScanEntry[] {
  const detectedState =
    meta.state ??
    (typeof doc === 'object' &&
    doc !== null &&
    typeof (doc as Record<string, unknown>)['state'] === 'string'
      ? String((doc as Record<string, unknown>)['state'])
      : 'US');
  const out: QuoteScanEntry[] = [];
  walkYamlDocument(
    doc,
    [],
    {
      state: detectedState.toUpperCase(),
      ...(meta.sourceFile !== undefined ? { sourceFile: meta.sourceFile } : {}),
    },
    out,
  );
  return out;
}

/** Parses a template YAML string and runs `scanQuoteDates` on its cited quotes. */
export function scanTemplateYamlString(
  yamlText: string,
  meta: { readonly state?: string; readonly sourceFile?: string },
  options: ScanQuoteDatesOptions,
): readonly QuoteDateAlert[] {
  const parsed: unknown = parse(yamlText);
  const entries = extractQuotesFromYamlDocument(parsed, meta);
  return scanQuoteDates(entries, options);
}

/** Converts rule-engine `Citation` metadata items into entries for `scanQuoteDates`. */
export function extractQuotesFromRuleCitations(
  state: string,
  citations: readonly RuleCitationMetadata[],
): readonly QuoteScanEntry[] {
  return citations.map((item, index) => ({
    state: state.toUpperCase(),
    path: item.id ?? `rule_citations.${String(index)}`,
    citation: item.citation,
    sourceUrl: item.sourceUrl,
    quote: item.quote,
    validFrom: item.validFrom ?? null,
    validTo: item.validTo ?? null,
  }));
}

/**
 * Zero-network scan of a local templates directory (`<st>.yaml` and `<st>/*.yaml` layouts).
 * Returns all upcoming cliff alerts sorted by soonest date.
 */
export async function scanTemplatesDirectory(
  dir: string,
  options: ScanQuoteDatesOptions,
): Promise<readonly QuoteDateAlert[]> {
  const entries: QuoteScanEntry[] = [];
  const dirents = await readdir(dir, { withFileTypes: true });
  const sorted = [...dirents].sort((a, b) => byteOrder(a.name, b.name));

  for (const dirent of sorted) {
    if (dirent.isFile() && /^[a-z]{2}\.yaml$/.test(dirent.name)) {
      const filePath = join(dir, dirent.name);
      const text = await readFile(filePath, 'utf8');
      const state = dirent.name.slice(0, 2).toUpperCase();
      entries.push(
        ...extractQuotesFromYamlDocument(parse(text), { state, sourceFile: dirent.name }),
      );
    } else if (dirent.isDirectory() && /^[a-z]{2}$/.test(dirent.name)) {
      const state = dirent.name.toUpperCase();
      const subDir = join(dir, dirent.name);
      const subFiles = (await readdir(subDir))
        .filter((name) => name.endsWith('.yaml'))
        .sort(byteOrder);
      for (const fileName of subFiles) {
        const text = await readFile(join(subDir, fileName), 'utf8');
        entries.push(
          ...extractQuotesFromYamlDocument(parse(text), {
            state,
            sourceFile: `${dirent.name}/${fileName}`,
          }),
        );
      }
    }
  }

  return scanQuoteDates(entries, options);
}

const HTML_ENTITY_MAP: Readonly<Record<string, string>> = Object.freeze({
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  sect: '§',
  para: '¶',
  mdash: '-',
  ndash: '-',
  ldquo: '"',
  rdquo: '"',
  lsquo: "'",
  rsquo: "'",
});

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/giu, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    return HTML_ENTITY_MAP[lower] ?? full;
  });
}

/**
 * Normalizes fetched statutory section text (HTML or plain text) into a canonical comparison form.
 * Strips markup and typographic noise while preserving every statutory word, section reference,
 * and legislative history / amending-act footer.
 */
export function normalizeStatuteText(raw: string): string {
  const withoutScripts = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, ' ');
  const withoutTags = withoutScripts
    .replace(/<\/?(?:p|div|li|br|tr|td|th|section|article|h[1-6])\b[^>]*>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ');
  const decoded = decodeHtmlEntities(withoutTags);
  return decoded
    .replace(/[\u00a0\u2007\u202f]/gu, ' ')
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .replace(/[–—]/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim();
}

const AMENDING_NOTE_RE =
  /(?:Amended|Added|Repealed|Enacted|Reenacted|Revised|Stats\.|Laws\s+(?:of\s+)?\d{4}|Acts\s+(?:of\s+)?\d{4}|P\.?L\.?\s*\d{2,3}-\d+|Pub\.\s*L\.\s*\d{2,3}-\d+)[^.\n]{0,220}(?:\.[^.\n]{0,120})?/giu;
const BILL_RE =
  /\b(?:(?:SB|AB|HB|SF|HF|LD|LB|SR|HR|SJR|HJR|SCA|ACA|S\.B\.|A\.B\.|H\.B\.|H\.R\.|S\.)\s*\d{1,5}|(?:P\.?L\.?|Pub\.\s*L\.)\s*\d{2,3}-\d{1,4})\b/gu;
const CHAPTER_RE =
  /\b(?:Stats\.\s*\d{4},\s*Ch\.\s*\d+(?:,\s*Sec\.\s*[\d.]+)?|Laws\s+(?:of\s+)?\d{4},?\s*(?:c\.|ch\.|chap\.)\s*\d+|Acts\s+(?:of\s+)?\d{4},?\s*(?:No\.|Act|Ch\.)\s*\d+|SL\s+\d{4}-\d+)\b/giu;
const EFFECTIVE_NOTE_RE =
  /\b(?:Effective|Operative)\s+(?:as\s+of\s+)?((?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sept?\.?|Oct\.?|Nov\.?|Dec\.?)\s+\d{1,2},?\s+(?:19|20|21)\d{2}|(?:19|20|21)\d{2}-\d{2}-\d{2})\b/giu;

/** Extracts structured legislative amendment metadata (bills, chapters, effective dates, years). */
export function extractAmendingActMetadata(normalizedText: string): AmendingActMetadata {
  const rawNotes: string[] = [];
  const bills = new Set<string>();
  const chapters = new Set<string>();
  const effectiveDates = new Set<IsoDate>();
  let latestYear: number | null = null;

  for (const match of normalizedText.matchAll(AMENDING_NOTE_RE)) {
    const note = match[0].replace(/\s+/gu, ' ').trim();
    if (note !== '' && !rawNotes.includes(note)) {
      rawNotes.push(note);
    }
    for (const yearMatch of note.matchAll(/\b((?:19|20|21)\d{2})\b/gu)) {
      const year = Number(yearMatch[1]);
      if (latestYear === null || year > latestYear) {
        latestYear = year;
      }
    }
  }

  for (const match of normalizedText.matchAll(BILL_RE)) {
    bills.add(match[0].replace(/\s+/gu, ' ').trim());
  }

  for (const match of normalizedText.matchAll(CHAPTER_RE)) {
    chapters.add(match[0].replace(/\s+/gu, ' ').trim());
  }

  for (const match of normalizedText.matchAll(EFFECTIVE_NOTE_RE)) {
    const rawDate = match[1] ?? '';
    const dateRe = new RegExp(DATE_EXTRACTOR_RE.source, DATE_EXTRACTOR_RE.flags);
    const parsedMatch = dateRe.exec(rawDate);
    if (parsedMatch !== null) {
      const resolved = resolveDateMatch(parsedMatch, 'start');
      if (resolved !== null) {
        effectiveDates.add(resolved.isoDate);
      }
    }
  }

  return {
    bills: [...bills].sort(byteOrder),
    chapters: [...chapters].sort(byteOrder),
    effectiveDates: [...effectiveDates].sort(byteOrder),
    rawNotes: rawNotes.slice(0, 10),
    latestYear,
  };
}

/** Normalizes statutory section text, computes its SHA-256 digest, and extracts amending acts. */
export function hashStatuteSection(rawText: string): HashedStatuteSection {
  const normalizedText = normalizeStatuteText(rawText);
  const sha256 = createHash('sha256').update(normalizedText, 'utf8').digest('hex');
  const amendingActs = extractAmendingActMetadata(normalizedText);
  return { normalizedText, sha256, amendingActs };
}

/** Deterministic key linking a statute baseline to a newly fetched snapshot. */
export function statuteSectionKey(ref: {
  readonly sectionKey?: string;
  readonly state: string;
  readonly citation: string;
  readonly sourceUrl: string;
}): string {
  if (ref.sectionKey !== undefined && ref.sectionKey.trim() !== '') {
    return ref.sectionKey.trim();
  }
  return `${ref.state.trim().toUpperCase()}|${ref.citation.trim()}|${ref.sourceUrl.trim()}`;
}

function quoteMatchesNormalized(quote: string, normalizedSection: string): boolean {
  const normQuote = normalizeStatuteText(quote);
  if (normQuote === '') {
    return true;
  }
  return normalizedSection.toLowerCase().includes(normQuote.toLowerCase());
}

/**
 * Compares newly fetched statutory section snapshots against stored SHA-256 baselines.
 * Emits a `section_changed` alert whenever the normalized section hash changes—even when every
 * previously cited quote substring still matches verbatim in the updated section text.
 */
export function diffStatuteSectionHashes(
  baselines: readonly StatuteSectionBaseline[],
  snapshots: readonly StatuteSectionSnapshot[],
): DiffStatuteSectionHashesResult {
  const baselineByKey = new Map<string, StatuteSectionBaseline>();
  for (const base of baselines) {
    baselineByKey.set(statuteSectionKey(base), base);
  }

  const alerts: StatuteSectionChangeAlert[] = [];
  const updatedBaselines: StatuteSectionBaseline[] = [];
  let checked = 0;
  let changed = 0;
  let unchanged = 0;
  let untracked = 0;
  let quoteUnchangedButSectionChanged = 0;

  for (const snapshot of snapshots) {
    const key = statuteSectionKey(snapshot);
    const hashed = hashStatuteSection(snapshot.rawText);
    const baseline = baselineByKey.get(key);

    updatedBaselines.push({
      sectionKey: key,
      state: snapshot.state.trim().toUpperCase(),
      citation: snapshot.citation,
      sourceUrl: snapshot.sourceUrl,
      sha256: hashed.sha256,
      amendingActs: hashed.amendingActs,
      ...(baseline?.citedQuotes !== undefined ? { citedQuotes: baseline.citedQuotes } : {}),
      checkedAt: snapshot.fetchedAt,
    });

    if (baseline === undefined) {
      untracked += 1;
      continue;
    }

    checked += 1;
    if (hashed.sha256 === baseline.sha256) {
      unchanged += 1;
      continue;
    }

    changed += 1;
    const citedQuotes = baseline.citedQuotes ?? [];
    const missingQuotes = citedQuotes.filter(
      (quote) => !quoteMatchesNormalized(quote, hashed.normalizedText),
    );
    const quotesStillPresent = missingQuotes.length === 0;
    const silentAmendment = citedQuotes.length > 0 && quotesStillPresent;
    if (silentAmendment) {
      quoteUnchangedButSectionChanged += 1;
    }

    const prevBills = new Set(baseline.amendingActs?.bills ?? []);
    const prevChapters = new Set(baseline.amendingActs?.chapters ?? []);
    const newBills = hashed.amendingActs.bills.filter((bill) => !prevBills.has(bill));
    const newChapters = hashed.amendingActs.chapters.filter((ch) => !prevChapters.has(ch));

    alerts.push({
      kind: 'section_changed',
      status: 'under_review',
      autoBlanked: false,
      sectionKey: key,
      state: snapshot.state.trim().toUpperCase(),
      citation: snapshot.citation,
      sourceUrl: snapshot.sourceUrl,
      previousSha256: baseline.sha256,
      currentSha256: hashed.sha256,
      quotesStillPresent,
      quoteUnchangedButSectionChanged: silentAmendment,
      missingQuotes,
      previousAmendingActs: baseline.amendingActs ?? null,
      currentAmendingActs: hashed.amendingActs,
      newBills,
      newChapters,
      detectedEffectiveDates: hashed.amendingActs.effectiveDates,
      fetchedAt: snapshot.fetchedAt,
    });
  }

  alerts.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.citation, b.citation) ||
      byteOrder(a.sourceUrl, b.sourceUrl),
  );

  return {
    alerts,
    updatedBaselines,
    counts: {
      checked,
      changed,
      unchanged,
      untracked,
      quoteUnchangedButSectionChanged,
    },
  };
}

/** Alerts collapsed by law line (`state`, `citation`, `matchedDate`, `triggerPhrase`, `sourceUrl`). */
export type LawWatchGroup = {
  readonly state: string;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly matchedDate: IsoDate;
  readonly triggerPhrase: QuoteDateCue;
  readonly daysUntil: number;
  readonly count: number;
  readonly paths: readonly string[];
  readonly snippet: string;
};

/**
 * Groups quote-date cliff alerts by distinct law line and target date so a single statutory
 * deadline cited by dozens of template entries prints once with its affected count.
 */
export function groupQuoteDateAlerts(alerts: readonly QuoteDateAlert[]): readonly LawWatchGroup[] {
  const byLine = new Map<
    string,
    {
      readonly state: string;
      readonly citation: string;
      readonly sourceUrl: string;
      readonly matchedDate: IsoDate;
      readonly triggerPhrase: QuoteDateCue;
      readonly daysUntil: number;
      readonly paths: string[];
      readonly snippet: string;
    }
  >();
  for (const alert of alerts) {
    const key = [
      alert.state,
      alert.citation,
      alert.sourceUrl,
      alert.matchedDate,
      alert.triggerPhrase,
    ].join('|');
    const existing = byLine.get(key);
    if (existing !== undefined) {
      existing.paths.push(alert.path);
    } else {
      byLine.set(key, {
        state: alert.state,
        citation: alert.citation,
        sourceUrl: alert.sourceUrl,
        matchedDate: alert.matchedDate,
        triggerPhrase: alert.triggerPhrase,
        daysUntil: alert.daysUntil,
        paths: [alert.path],
        snippet: alert.snippet,
      });
    }
  }
  return [...byLine.values()]
    .map((group) => ({
      ...group,
      count: group.paths.length,
      paths: [...group.paths].sort(byteOrder),
    }))
    .sort(
      (a, b) =>
        a.daysUntil - b.daysUntil ||
        byteOrder(a.matchedDate, b.matchedDate) ||
        byteOrder(a.state, b.state) ||
        byteOrder(a.citation, b.citation) ||
        byteOrder(a.triggerPhrase, b.triggerPhrase),
    );
}

/** Formats grouped law-watch alerts as concise one-line summaries for CI logs. */
export function formatLawWatchGroups(groups: readonly LawWatchGroup[]): readonly string[] {
  return groups.map(
    (group) =>
      `${group.state} ${group.matchedDate} (in ${String(group.daysUntil)}d, ${group.triggerPhrase}, x${String(group.count)}) ${group.citation}`,
  );
}
