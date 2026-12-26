// Wisconsin Court System official Clerks of Circuit Court PDF directory (`clerks.pdf`).
// Covers all 72 Wisconsin counties (including Wood, Monroe, Jackson, and Langlade).
// Streams the PDF strictly in memory (`transientStream: true`), strips courthouse street
// addresses, phones, and emails at parse, tracks ETag/Last-Modified/SHA-256 changes, and
// preserves last-good rows on fetch or format failure.
import { createHash } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['wi-courts-circuit-clerks-pdf'] as const;

export const WI_CIRCUIT_CLERKS_PDF_URL = 'https://www.wicourts.gov/contact/docs/clerks.pdf';

export const WI_CIRCUIT_CLERKS_PDF: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WI',
  name: 'Wisconsin Court System — Clerks of Circuit Court Directory (PDF)',
  publisher: 'Wisconsin Court System',
  url: WI_CIRCUIT_CLERKS_PDF_URL,
  hosts: ['www.wicourts.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.wicourts.gov/disclaimer.htm',
    sentence: null,
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Streams the 2-page official Wisconsin Court System Clerks of Circuit Court PDF strictly in memory. Extracts county and sitting Clerk of Circuit Court only, discarding all courthouse addresses, phones, and emails. Applies SHA-256 change detection and holds rows for post-turnover review when new terms begin January 4, 2027.',
};

const MAX_PDF_BYTES = 2_000_000;
const ROLE = 'Clerk of Circuit Court';
const WI_TURNOVER_DATE = '2027-01-04';

/** All 72 Wisconsin counties in canonical spelling. */
export const WI_COUNTIES: ReadonlySet<string> = new Set([
  'Adams',
  'Ashland',
  'Barron',
  'Bayfield',
  'Brown',
  'Buffalo',
  'Burnett',
  'Calumet',
  'Chippewa',
  'Clark',
  'Columbia',
  'Crawford',
  'Dane',
  'Dodge',
  'Door',
  'Douglas',
  'Dunn',
  'Eau Claire',
  'Florence',
  'Fond du Lac',
  'Forest',
  'Grant',
  'Green',
  'Green Lake',
  'Iowa',
  'Iron',
  'Jackson',
  'Jefferson',
  'Juneau',
  'Kenosha',
  'Kewaunee',
  'La Crosse',
  'Lafayette',
  'Langlade',
  'Lincoln',
  'Manitowoc',
  'Marathon',
  'Marinette',
  'Marquette',
  'Menominee',
  'Milwaukee',
  'Monroe',
  'Oconto',
  'Oneida',
  'Outagamie',
  'Ozaukee',
  'Pepin',
  'Pierce',
  'Polk',
  'Portage',
  'Price',
  'Racine',
  'Richland',
  'Rock',
  'Rusk',
  'St. Croix',
  'Sauk',
  'Sawyer',
  'Shawano',
  'Sheboygan',
  'Taylor',
  'Trempealeau',
  'Vernon',
  'Vilas',
  'Walworth',
  'Washburn',
  'Washington',
  'Waukesha',
  'Waupaca',
  'Waushara',
  'Winnebago',
  'Wood',
]);

const WI_COUNTY_BY_LOWER: ReadonlyMap<string, string> = new Map(
  [...WI_COUNTIES].flatMap((name): readonly (readonly [string, string])[] => {
    const lower = name.toLowerCase();
    const pairs: [string, string][] = [[lower, name]];
    if (lower.startsWith('st. ')) {
      pairs.push([lower.replace(/^st\.\s+/u, 'saint '), name]);
      pairs.push([lower.replace(/^st\.\s+/u, 'st '), name]);
    }
    return pairs;
  }),
);

const EXCLUDED_ROLE_RE =
  /\b(?:acting|appointed|assistant|deputy|interim|vacant|vacancy|unknown|chief\s+deputy|court\s+commissioner|courthouse|address|street|road|avenue|box)\b/iu;

const CONTACT_NOISE_RE =
  /@|\b\d{3}[-.)\s]+\d{3}[-\s]+\d{4}\b|\bWI\s+\d{5}\b|^\d{1,6}\s+[A-Z0-9]|^P\.?\s*O\.?\s*Box\b/iu;

/** Exact modeled title resolver matching `data/templates/wi/counties.yaml` (`clerk-of-circuit-court`). */
export function wiCircuitClerkPdfTitle(unitName: string, role: string): string | null {
  if (role !== ROLE || !unitName.endsWith(' County')) return null;
  const bare = unitName.slice(0, -' County'.length);
  return WI_COUNTIES.has(bare) ? `${unitName} ${ROLE}` : null;
}

export type WiCircuitPdfChangeSignal = {
  readonly contentHash: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly changed: boolean;
};

export type WiCircuitPdfParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly contentHash: string;
  readonly countiesSeen: number;
  readonly unread: readonly string[];
  readonly alarm: string | null;
};

function canonicalCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  return WI_COUNTY_BY_LOWER.get(cleaned.toLowerCase()) ?? null;
}

function normalizeClerkName(raw: string): string {
  const trimmed = words(raw)
    .replace(/^(?:Hon\.|Clerk(?:\s+of\s+Circuit\s+Court)?)\s*[:–—-]?\s*/iu, '')
    .trim();
  const lastFirst =
    /^([A-Z][A-Za-z.'’ -]+),\s+(?:(Jr\.?|Sr\.?|II|III|IV|V),\s*)?([A-Z][A-Za-z.'’ -]+)$/u.exec(
      trimmed,
    );
  if (lastFirst?.[1] && lastFirst[3]) {
    if (/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(lastFirst[3].trim())) {
      return trimmed;
    }
    return words(
      lastFirst[2]
        ? `${lastFirst[3]} ${lastFirst[1]}, ${lastFirst[2]}`
        : `${lastFirst[3]} ${lastFirst[1]}`,
    );
  }
  return trimmed;
}

function splitRowColumns(items: readonly PdfItem[]): {
  readonly county: string | null;
  readonly clerk: string | null;
  readonly rawLine: string;
} {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const rawLine = words(sorted.map((i) => i.str).join(' '));
  if (rawLine === '' || /^County\s+Clerk/iu.test(rawLine) || /^Wisconsin\s+Court/iu.test(rawLine)) {
    return { county: null, clerk: null, rawLine };
  }

  // Group horizontally separated columns by x-gap (> 14 pt) or explicit column boundaries.
  const columns: string[] = [];
  let current: PdfItem[] = [];
  let prevRight = -Infinity;
  for (const item of sorted) {
    const text = words(item.str);
    if (text === '') continue;
    const gap = item.x - prevRight;
    if (current.length > 0 && gap > 14) {
      columns.push(words(current.map((c) => c.str).join(' ')));
      current = [item];
    } else {
      current.push(item);
    }
    prevRight = item.x + Math.max(item.width, text.length * 4);
  }
  if (current.length > 0) {
    columns.push(words(current.map((c) => c.str).join(' ')));
  }

  if (columns.length >= 2) {
    const county = canonicalCounty(columns[0] ?? '');
    if (county !== null) {
      const candidate = columns[1] ?? '';
      return {
        county,
        clerk: CONTACT_NOISE_RE.test(candidate) ? null : candidate,
        rawLine,
      };
    }
  }

  // Fallback for single-item lines formatted as `<County> - <Clerk>, <Address...>` or `<County> <Clerk>`.
  for (const known of WI_COUNTIES) {
    const prefix = new RegExp(
      `^${known.replace('.', '\\.')}(?:\\s+County)?\\s*[:–—-]?\\s+(.+)$`,
      'iu',
    );
    const m = prefix.exec(rawLine);
    if (!m?.[1]) continue;
    const remainder = m[1];
    // Trim trailing street address / phone / ZIP segments.
    const beforeAddress = remainder
      .split(/\s+(?:\d{1,6}\s+[A-Z]|P\.?\s*O\.?\s*Box|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4})/u)[0]
      ?.trim();
    return {
      county: known,
      clerk: beforeAddress && !CONTACT_NOISE_RE.test(beforeAddress) ? beforeAddress : null,
      rawLine,
    };
  }

  return { county: null, clerk: null, rawLine };
}

/**
 * Parses pages of the official Wisconsin Court System `clerks.pdf` into contact-stripped
 * `DirectoryRow` entries. Computes a deterministic SHA-256 content hash over the normalized
 * `[county, clerk]` pairs for daily/weekly change detection.
 */
export function parseWiCircuitClerksPdfPages(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly priorCount?: number;
    readonly postTurnoverWinners?: ReadonlyMap<string, string>;
  },
): WiCircuitPdfParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return {
      rows: [],
      contentHash: createHash('sha256').update('[]').digest('hex'),
      countiesSeen: 0,
      unread: [],
      alarm: 'zero_rows_parsed',
    };
  }

  const pairs: [string, string][] = [];
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const postTurnover = source.readOn >= WI_TURNOVER_DATE;

  for (const page of pages) {
    for (const lineItems of groupPdfLines(page, 2.5)) {
      const { county, clerk, rawLine } = splitRowColumns(lineItems);
      if (county === null) continue;
      if (seen.has(county)) continue;
      if (clerk === null || clerk === '') {
        unread.push(`${county} | ${rawLine}`);
        continue;
      }
      const normalized = normalizeClerkName(clerk);
      pairs.push([county, normalized]);
      if (EXCLUDED_ROLE_RE.test(normalized)) {
        unread.push(`${county} | excluded: ${normalized}`);
        continue;
      }
      const holder = parseRosterPerson(normalized);
      if (holder === null) {
        unread.push(`${county} | unreadable: ${normalized}`);
        continue;
      }

      // After January 4, 2027 turnover, hold undated PDF entries unless confirmed against
      // the certified November 2026 county winner when provided.
      if (postTurnover && source.postTurnoverWinners !== undefined) {
        const expectedWinner = source.postTurnoverWinners.get(county);
        if (
          expectedWinner !== undefined &&
          expectedWinner.toLowerCase().trim() !== holder.full.toLowerCase().trim()
        ) {
          unread.push(`${county} | held_turnover_mismatch: ${holder.full}`);
          continue;
        }
      }

      seen.add(county);
      const unitName = `${titleCasePlace(county)} County`.replace(/^St\s+/u, 'St. ');
      rows.push(
        directoryRow({
          directory: WI_CIRCUIT_CLERKS_PDF.key,
          unit: { state: 'WI', kind: 'county', name: unitName, county: null },
          officeTitle: ROLE,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${unitName} | ${ROLE} | ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  pairs.sort((a, b) => byteOrder(a[0], b[0]));
  const contentHash = createHash('sha256').update(JSON.stringify(pairs)).digest('hex');
  rows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));

  let alarm: string | null = null;
  if (rows.length === 0) {
    alarm = 'zero_rows_parsed';
  } else if (
    source.priorCount !== undefined &&
    source.priorCount > 0 &&
    rows.length < Math.ceil(source.priorCount * 0.8)
  ) {
    alarm = `row_count_drop:${String(rows.length)}/${String(source.priorCount)}`;
  }

  return { rows, contentHash, countiesSeen: seen.size, unread, alarm };
}

/**
 * Evaluates whether a new read should replace previously retained rows or retain last-good rows
 * with an alarm on failure, zero-row parse, or >20% unexpected drop.
 */
export function retainWiCircuitClerksOnFailure(
  next: DirectoryRead,
  previous: readonly DirectoryRow[],
): {
  readonly read: DirectoryRead;
  readonly retainedPrevious: boolean;
  readonly alarm: string | null;
} {
  if (next.kind === 'ok' && next.rows.length > 0) {
    if (previous.length > 0 && next.rows.length < Math.ceil(previous.length * 0.8)) {
      return {
        read: {
          ...next,
          rows: previous,
          counts: countsOf(previous, next.counts.documents, 0, next.counts.unread),
        },
        retainedPrevious: true,
        alarm: `retained_last_good:count_drop_${String(next.rows.length)}_of_${String(previous.length)}`,
      };
    }
    return { read: next, retainedPrevious: false, alarm: null };
  }
  if (previous.length > 0) {
    return {
      read: {
        kind: 'ok',
        directory: WI_CIRCUIT_CLERKS_PDF.key,
        rows: previous,
        counts: countsOf(previous, 0, 0, 0),
        refused: [],
        failed: [WI_CIRCUIT_CLERKS_PDF_URL],
        unreadLines: [],
      },
      retainedPrevious: true,
      alarm: `retained_last_good:${next.kind}`,
    };
  }
  return { read: next, retainedPrevious: false, alarm: `empty_read:${next.kind}` };
}

/**
 * Streams `https://www.wicourts.gov/contact/docs/clerks.pdf` strictly in memory, parses all 72
 * Wisconsin Clerks of Circuit Court, strips contact fields, and returns change-detection metadata.
 */
export async function readWiCircuitClerksPdf(
  ctx: RunContext,
  opts?: {
    readonly priorHash?: string | null;
    readonly priorCount?: number;
    readonly postTurnoverWinners?: ReadonlyMap<string, string>;
    readonly readPages?: (url: string) => Promise<
      | {
          readonly kind: 'ok';
          readonly finalUrl: string;
          readonly pages: readonly (readonly PdfItem[])[];
          readonly etag?: string | null;
          readonly lastModified?: string | null;
        }
      | {
          readonly kind: 'error';
          readonly failure: {
            readonly kind: 'refused' | 'deferred' | 'fetch_error';
            readonly url?: string;
            readonly status?: number | null;
          };
        }
    >;
  },
): Promise<{ readonly read: DirectoryRead; readonly change: WiCircuitPdfChangeSignal | null }> {
  const directory = WI_CIRCUIT_CLERKS_PDF.key;
  const fetched = opts?.readPages
    ? await opts.readPages(WI_CIRCUIT_CLERKS_PDF_URL)
    : await streamPdfPages(ctx, {
        url: WI_CIRCUIT_CLERKS_PDF_URL,
        state: 'WI',
        maxBytes: MAX_PDF_BYTES,
      });

  if (fetched.kind !== 'ok') {
    if (fetched.failure.kind === 'deferred') {
      return { read: { kind: 'deferred', directory }, change: null };
    }
    const url = fetched.failure.url ?? WI_CIRCUIT_CLERKS_PDF_URL;
    if (fetched.failure.kind === 'refused') {
      const status = 'status' in fetched.failure ? (fetched.failure.status ?? null) : null;
      return {
        read: readFailure(directory, { kind: 'refused', url, status }),
        change: null,
      };
    }
    return {
      read: readFailure(directory, { kind: 'fetch_error', url }),
      change: null,
    };
  }

  const parsed = parseWiCircuitClerksPdfPages(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    ...(opts?.priorCount !== undefined ? { priorCount: opts.priorCount } : {}),
    ...(opts?.postTurnoverWinners !== undefined
      ? { postTurnoverWinners: opts.postTurnoverWinners }
      : {}),
  });

  const change: WiCircuitPdfChangeSignal = {
    contentHash: parsed.contentHash,
    etag: 'etag' in fetched && typeof fetched.etag === 'string' ? fetched.etag : null,
    lastModified:
      'lastModified' in fetched && typeof fetched.lastModified === 'string'
        ? fetched.lastModified
        : null,
    changed: opts?.priorHash !== parsed.contentHash,
  };

  const { rows, droppedContact } = cleanRows(parsed.rows);
  if (rows.length === 0) {
    return {
      read: { kind: 'format', directory, url: WI_CIRCUIT_CLERKS_PDF_URL },
      change,
    };
  }

  return {
    read: {
      kind: 'ok',
      directory,
      rows,
      counts: countsOf(rows, 1, droppedContact, parsed.unread.length),
      refused: [],
      failed: [],
      unreadLines: [...parsed.unread],
    },
    change,
  };
}
