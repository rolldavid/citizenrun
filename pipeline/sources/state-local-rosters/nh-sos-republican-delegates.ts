// New Hampshire Secretary of State 2026 State Primary Winners List for Delegate to the
// Republican State Convention (`winners-republican-delegates-with-write-ins-2026.pdf`, owner-save
// item `nh-sos-candidate-lists` / `nh-2026-primary-winners-republican-delegates.pdf`).
//
// Under RSA 653:6 and RSA 662:6, voters in each state representative district elect delegates to
// each state party convention at the state primary for a two-year term (RSA 667:21).
//
// PRIVACY / PII GUARD: The source PDF prints each winner's domicile town, home street/mailing
// address, and city/state/ZIP in middle columns (`x` in [190, 640)). This reader streams
// transiently (`transientStream: true`) when reading over HTTP, reads strictly in memory when
// loading the owner-saved PDF, drops every PDF item in the domicile/address/city-state-zip band
// BEFORE assembling row text, omits unresolved `/ TIE` rows, and verifies zero contact leakage
// via `looksPersonal`, `rowCarriesContact`, and `cleanRows`.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['nh-sos-republican-delegates'] as const;

export const NH_SOS_REP_DELEGATES_URL =
  'https://mm.nh.gov/files/uploads/sos/docs/winners-republican-delegates-with-write-ins-2026.pdf';
export const NH_SOS_REP_DELEGATES_OWNER_SAVE_ID = 'nh-sos-candidate-lists';
export const NH_SOS_REP_DELEGATES_FILE = 'nh-2026-primary-winners-republican-delegates.pdf';
export const NH_SOS_REP_DELEGATES_TERM_START = '2026-09-08';
export const NH_SOS_REP_DELEGATES_TERM_END = '2028-09-12';

const MAX_PDF_BYTES = 10_000_000;
const NAME_COLUMN_MAX_X = 190;
const STATUS_COLUMN_MIN_X = 640;
const ROW_Y_TOLERANCE = 3;

const IsoDateSchema = z.iso.date();

export const NH_SOS_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NH',
  name: 'New Hampshire Secretary of State 2026 Republican State Convention Delegates',
  publisher: 'New Hampshire Secretary of State',
  url: NH_SOS_REP_DELEGATES_URL,
  hosts: ['mm.nh.gov', 'www.sos.nh.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.sos.nh.gov/2026-state-primary-election-results',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'selection',
    'termStart',
    'termEnd',
  ],
  notes:
    'Certified September 8, 2026 New Hampshire State Primary winners for Delegate to the Republican State Convention across all 10 counties and state representative districts (RSA 653:6, RSA 662:6). Reads strictly in memory, strips domicile/address/city-state-ZIP columns by x-coordinate before assembling row text, omits unresolved write-in ties, and carries zero personal contact fields.',
};

const NH_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  belknap: 'Belknap',
  carroll: 'Carroll',
  cheshire: 'Cheshire',
  coos: 'Coos',
  grafton: 'Grafton',
  hillsborough: 'Hillsborough',
  merrimack: 'Merrimack',
  rockingham: 'Rockingham',
  strafford: 'Strafford',
  sullivan: 'Sullivan',
});

const NON_INCUMBENT =
  /\b(?:vacan\w*|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const SUFFIX_CANON: Readonly<Record<string, string>> = Object.freeze({
  JR: 'Jr.',
  'JR.': 'Jr.',
  SR: 'Sr.',
  'SR.': 'Sr.',
  II: 'II',
  III: 'III',
  IV: 'IV',
  V: 'V',
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Active term window for the September 8, 2026 NH Republican state convention delegate cohort. */
export function nhSosRepDelegatesPeriod(day: string): boolean {
  return (
    IsoDateSchema.safeParse(day).success &&
    day >= NH_SOS_REP_DELEGATES_TERM_START &&
    day < NH_SOS_REP_DELEGATES_TERM_END
  );
}

function titleCaseNameToken(token: string): string {
  const upper = token.toUpperCase();
  const suffix = SUFFIX_CANON[upper];
  if (suffix !== undefined) return suffix;
  if (/^[A-Z]\.$/u.test(upper)) return upper;

  // Handle hyphenated names (`SMITH-JONES`) and apostrophe prefixes (`O'BRIEN`, `D'AMATO`).
  if (token.includes('-')) {
    return token.split('-').map(titleCaseNameToken).join('-');
  }
  if (/^[A-Z]['’][A-Z]{2,}$/u.test(upper)) {
    const apos = token.indexOf("'") >= 0 ? "'" : '’';
    const [head = '', tail = ''] = upper.split(/['’]/u);
    return `${head}${apos}${tail.slice(0, 1)}${tail.slice(1).toLowerCase()}`;
  }
  if (/^MC[A-Z]{2,}$/u.test(upper)) {
    return `Mc${upper.slice(2, 3)}${upper.slice(3).toLowerCase()}`;
  }
  if (
    /^MAC(?:DONALD|DOUGALL|EACHERN|FARLANE|GREGOR|INTOSH|INTYRE|KENZIE|LEAN|LEOD|MILLAN|NEIL|PHERSON)$/u.test(
      upper,
    )
  ) {
    return `Mac${upper.slice(3, 4)}${upper.slice(4).toLowerCase()}`;
  }
  if (/^DE(?:YOUNG|LUCA|MARCO|SANTIS|VITO)$/u.test(upper)) {
    return `De${upper.slice(2, 3)}${upper.slice(3).toLowerCase()}`;
  }
  return `${upper.slice(0, 1)}${upper.slice(1).toLowerCase()}`;
}

/** Formats an ALL-CAPS NH SOS candidate name cleanly into title case without guessing missing parts. */
export function formatNhDelegateName(raw: string): string {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (cleaned === '') return '';
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  return cleaned
    .split(' ')
    .map((tok) => {
      const hasComma = tok.endsWith(',');
      const core = hasComma ? tok.slice(0, -1) : tok;
      const formatted = titleCaseNameToken(core);
      return hasComma ? `${formatted},` : formatted;
    })
    .join(' ');
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

/**
 * Extracts viewport-normalized text items from the NH delegates PDF while immediately discarding
 * every item in the domicile, mailing-address, and city/state/ZIP column band (`190 <= x < 640`).
 */
export async function extractSafeNhDelegatePages(
  bytes: Uint8Array,
): Promise<readonly (readonly PdfItem[])[]> {
  const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const pages: PdfItem[][] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const safeItems: PdfItem[] = [];
    for (const rawItem of content.items) {
      if (!('str' in rawItem) || !('transform' in rawItem)) continue;
      const text = words(rawItem.str);
      if (text === '') continue;
      const transform: readonly unknown[] = Array.isArray(rawItem.transform)
        ? rawItem.transform
        : [];
      const tx = transform[4];
      const ty = transform[5];
      if (typeof tx !== 'number' || typeof ty !== 'number') continue;
      const point: unknown[] = viewport.convertToViewportPoint(tx, ty);
      const lx = typeof point[0] === 'number' ? Math.round(point[0]) : 0;
      const tyTop = typeof point[1] === 'number' ? Math.round(point[1]) : 0;
      const isTitleRow = p === 1 && tyTop < 85;
      // Drop domicile, street/mailing address, and city/state/ZIP items before any row assembly.
      if (!isTitleRow && lx >= NAME_COLUMN_MAX_X && lx < STATUS_COLUMN_MIN_X) {
        continue;
      }
      safeItems.push({
        x: lx,
        y: tyTop,
        width: 'width' in rawItem && typeof rawItem.width === 'number' ? rawItem.width : 0,
        str: text,
      });
    }
    pages.push(safeItems);
  }
  return pages;
}

type SafePdfRow = {
  readonly y: number;
  readonly leftText: string;
  readonly rightText: string;
  readonly fullHeaderText: string;
};

function groupSafeRows(page: readonly PdfItem[], isFirstPage: boolean): readonly SafePdfRow[] {
  const sorted = [...page].sort((a, b) => a.y - b.y || a.x - b.x);
  const buckets: { y: number; items: PdfItem[] }[] = [];
  for (const item of sorted) {
    const prev = buckets[buckets.length - 1];
    if (prev !== undefined && Math.abs(item.y - prev.y) <= ROW_Y_TOLERANCE) {
      prev.items.push(item);
    } else {
      buckets.push({ y: item.y, items: [item] });
    }
  }
  return buckets.map((bucket) => {
    const ordered = [...bucket.items].sort((a, b) => a.x - b.x);
    const isTitleRow = isFirstPage && bucket.y < 85;
    // Enforce the x-coordinate PII strip even when pre-extracted PdfItem pages are passed directly.
    const leftText = words(
      ordered
        .filter((it) => it.x < NAME_COLUMN_MAX_X)
        .map((it) => it.str)
        .join(' '),
    );
    const rightText = words(
      ordered
        .filter((it) => it.x >= STATUS_COLUMN_MIN_X)
        .map((it) => it.str)
        .join(' '),
    );
    const fullHeaderText = isTitleRow ? words(ordered.map((it) => it.str).join(' ')) : '';
    return { y: bucket.y, leftText, rightText, fullHeaderText };
  });
}

type PendingDelegate = {
  readonly county: string;
  readonly district: number;
  rawName: string;
  readonly status: 'REP' | 'WRITE-IN';
  tied: boolean;
};

/**
 * Parses safe PDF pages from the 2026 New Hampshire Republican State Convention Delegates Winners
 * List. Drops all middle-column items (`190 <= x < 640`), joins wrapped candidate name lines,
 * excludes unresolved `/ TIE` rows, and verifies zero contact/address PII survives.
 */
export function parseNhRepDelegatesPages(
  pages: readonly (readonly PdfItem[])[],
  opts: {
    readonly readOn: string;
    readonly sourceUrl?: string;
    readonly savedAt?: string;
  },
): DirectoryRead {
  const directory = NH_SOS_REPUBLICAN_DELEGATES.key;
  const sourceUrl = opts.sourceUrl ?? NH_SOS_REP_DELEGATES_URL;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;

  if (!nhSosRepDelegatesPeriod(opts.readOn) || pages.length === 0) return invalid;

  const pageRows = pages.map((page, idx) => groupSafeRows(page, idx === 0));
  const headerText = (pageRows[0] ?? [])
    .slice(0, 6)
    .map((r) => r.fullHeaderText || `${r.leftText} ${r.rightText}`)
    .join(' ');
  if (
    !/DELEGATE\s+TO\s+THE\s+REPUBLICAN\s+STATE\s+CONVENTION/iu.test(headerText) ||
    !/WINNERS\s+LIST\s*[-–—]\s*STATE\s+PRIMARY\s+2026/iu.test(headerText)
  ) {
    return invalid;
  }

  let currentCounty: string | null = null;
  let currentDistrict: number | null = null;
  const entries: PendingDelegate[] = [];
  let lastEntry: PendingDelegate | null = null;
  let unread = 0;

  for (const rows of pageRows) {
    for (const row of rows) {
      const left = row.leftText;
      const right = row.rightText;

      if (left === '' && /^\/?\s*TIE$/iu.test(right)) {
        if (lastEntry !== null) {
          lastEntry.tied = true;
        }
        continue;
      }

      if (left === '') continue;
      if (
        /^Page\s+\d+/iu.test(left) ||
        /^DELEGATE\s+TO\s+THE/iu.test(left) ||
        /^WINNERS\s+LIST/iu.test(left)
      ) {
        continue;
      }

      const county = NH_COUNTIES[left.toLowerCase()];
      if (county !== undefined && right === '') {
        currentCounty = county;
        currentDistrict = null;
        lastEntry = null;
        continue;
      }

      const distMatch = /^District\s+(\d{1,2})$/iu.exec(left);
      if (distMatch?.[1] !== undefined && right === '') {
        currentDistrict = Number(distMatch[1]);
        lastEntry = null;
        continue;
      }

      if (currentCounty === null || currentDistrict === null) continue;

      // Wrapped continuation of the previous candidate's name (e.g. `SR.`, `O'BRIEN`, `LASALLE`).
      if (
        right === '' &&
        lastEntry !== null &&
        lastEntry.county === currentCounty &&
        lastEntry.district === currentDistrict &&
        /^[A-Z][A-Z'.-]{1,24}$/u.test(left)
      ) {
        lastEntry.rawName = `${lastEntry.rawName} ${left}`;
        continue;
      }

      const statusUpper = right.toUpperCase();
      if (statusUpper === 'REP' || statusUpper === 'WRITE-IN') {
        const entry: PendingDelegate = {
          county: currentCounty,
          district: currentDistrict,
          rawName: left,
          status: statusUpper,
          tied: false,
        };
        entries.push(entry);
        lastEntry = entry;
        continue;
      }

      if (/^WRITE-IN\s*\/\s*TIE$/iu.test(statusUpper) || /^REP\s*\/\s*TIE$/iu.test(statusUpper)) {
        unread += 1;
        lastEntry = null;
        continue;
      }

      unread += 1;
    }
  }

  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (entry.tied) {
      unread += 1;
      continue;
    }
    const formatted = formatNhDelegateName(entry.rawName);
    if (
      formatted === '' ||
      NON_INCUMBENT.test(formatted) ||
      looksPersonal(formatted) ||
      /\b\d{5}(?:-\d{4})?\b/u.test(formatted)
    ) {
      unread += 1;
      continue;
    }
    const holder = holderName(formatted);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(formatted, holder)
    ) {
      unread += 1;
      continue;
    }

    const districtLabel = `${entry.county} District ${String(entry.district)}`;
    const dedupeKey = `${districtLabel.toLowerCase()}|${personId(holder)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const row = directoryRow({
      directory,
      unit: {
        state: 'NH',
        kind: null,
        name: `${districtLabel} Republican Party`,
        county: `${entry.county} County`,
      },
      officeTitle: 'State Convention Delegate',
      bodyName: 'New Hampshire Republican State Convention',
      seat: districtLabel,
      holder,
      party: 'republican',
      selection: 'elected',
      termStart: NH_SOS_REP_DELEGATES_TERM_START,
      termEnd: NH_SOS_REP_DELEGATES_TERM_END,
      sourceUrl,
      quote: [
        'New Hampshire Secretary of State',
        '2026 State Primary Republican State Convention Delegates',
        districtLabel,
        holder.full,
        entry.status,
      ].join(' | '),
      readOn: opts.readOn,
      ...(opts.savedAt !== undefined ? { savedAt: opts.savedAt } : {}),
    });

    if (!rowCarriesContact(row)) {
      candidates.push(row);
    }
  }

  candidates.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.holder?.last ?? ''}|${a.holder?.first ?? ''}`,
      `${b.unit.name}|${b.holder?.last ?? ''}|${b.holder?.first ?? ''}`,
    ),
  );

  const cleaned = cleanRows(candidates);
  if (cleaned.rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function findSavedDelegatesPdf(ctx: RunContext): Promise<OwnerSaveEntry | null> {
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return null;
  return (
    index.saves.find(
      (save) =>
        save.item_id === NH_SOS_REP_DELEGATES_OWNER_SAVE_ID &&
        save.folder === 'nh' &&
        save.name.trim().toLowerCase() === NH_SOS_REP_DELEGATES_FILE &&
        save.content_type === 'application/pdf' &&
        save.bytes <= MAX_PDF_BYTES &&
        Date.parse(save.saved_at) <= Date.parse(index.generated_at),
    ) ?? null
  );
}

/**
 * Reads the New Hampshire 2026 Republican State Convention Delegates winners PDF strictly in
 * memory: checks the owner-saves bucket first (as `mm.nh.gov` may block automated HTTP requests)
 * and falls back to a transient HTTP stream (`transientStream: true`), stripping all home-address
 * columns before assembling row text.
 */
export async function readNhSosRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NH_SOS_REPUBLICAN_DELEGATES.key;
  if (!nhSosRepDelegatesPeriod(ctx.today)) {
    return { kind: 'not_found', directory, url: NH_SOS_REP_DELEGATES_URL };
  }

  const save = await findSavedDelegatesPdf(ctx);
  if (save !== null) {
    const key = bucketKeys.ownerSave(save.folder, save.save_id, 'pdf');
    const head = await ctx.bucket.head(key);
    if (head === null || head.size !== save.bytes) {
      return { kind: 'format', directory, url: NH_SOS_REP_DELEGATES_URL };
    }
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null || bytes.length !== save.bytes) {
      return { kind: 'format', directory, url: NH_SOS_REP_DELEGATES_URL };
    }
    try {
      const pages = await extractSafeNhDelegatePages(bytes);
      return parseNhRepDelegatesPages(pages, {
        readOn: save.saved_at.slice(0, 10),
        savedAt: save.saved_at,
        sourceUrl: NH_SOS_REP_DELEGATES_URL,
      });
    } catch {
      return { kind: 'format', directory, url: NH_SOS_REP_DELEGATES_URL };
    }
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  const streamed = await ctx.fetcher.stream(
    {
      url: NH_SOS_REP_DELEGATES_URL,
      state: 'NH',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_PDF_BYTES,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_PDF_BYTES) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return readFailure(directory, failureOf(NH_SOS_REP_DELEGATES_URL, streamed));
  }
  if (
    streamed.aborted ||
    streamed.status !== 200 ||
    streamed.finalUrl !== NH_SOS_REP_DELEGATES_URL
  ) {
    return { kind: 'fetch_error', directory, url: NH_SOS_REP_DELEGATES_URL };
  }
  try {
    const pages = await extractSafeNhDelegatePages(Buffer.concat(chunks));
    return parseNhRepDelegatesPages(pages, {
      readOn: ctx.today,
      sourceUrl: NH_SOS_REP_DELEGATES_URL,
    });
  } catch {
    return { kind: 'format', directory, url: NH_SOS_REP_DELEGATES_URL };
  }
}
