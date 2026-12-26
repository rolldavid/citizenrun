// Missouri Coroners' & Medical Examiners' Association (MCMEA) county coroner roster reader.
// Reads `https://www.mcmea.org/members` and extracts ONLY rows whose title is strictly `Coroner`
// (excluding deputies, investigators, and appointed medical examiners). Discards all private
// phone numbers, emails, and addresses at parse, includes SHA-256/ETag/Last-Modified change
// detection, and retains last-good rows on failure or sudden drop.
import { createHash } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import { load } from 'cheerio';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, failureOf, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-mcmea-coroners'] as const;

export const MO_MCMEA_MEMBERS_URL = 'https://www.mcmea.org/members';

export const MO_MCMEA_CORONERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MO',
  name: "Missouri Coroners' & Medical Examiners' Association — County Coroner Roster",
  publisher: "Missouri Coroners' & Medical Examiners' Association",
  url: MO_MCMEA_MEMBERS_URL,
  hosts: ['www.mcmea.org', 'mcmea.org'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: MO_MCMEA_MEMBERS_URL,
    sentence: null,
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Reads county, first name, last name, and title from the MCMEA member directory. Accepts strictly exact Coroner rows in counties with an elected coroner (RSMo 58.020), rejecting deputy coroners, appointed medical examiners, and all contact details.',
};

const MAX_HTML_BYTES = 2_000_000;

/**
 * Missouri counties with an appointed Medical Examiner instead of an elected Coroner
 * (matching the exclusion pattern in `data/templates/mo/counties.yaml`).
 */
export const MO_MEDICAL_EXAMINER_COUNTIES: ReadonlySet<string> = new Set([
  'Boone County',
  'Buchanan County',
  'Callaway County',
  'Camden County',
  'Cape Girardeau County',
  'Cass County',
  'Christian County',
  'Clay County',
  'Cole County',
  'Franklin County',
  'Greene County',
  'Jackson County',
  'Jasper County',
  'Jefferson County',
  'Platte County',
  'St. Charles County',
  'St. Francois County',
  'St. Louis County',
  'Taney County',
]);

/** Exact modeled title resolver matching `data/templates/mo/counties.yaml` (`coroner`). */
export function moMcmeaCoronerTitle(unitName: string, role: string): string | null {
  if (role !== 'Coroner' || !unitName.endsWith(' County')) return null;
  if (MO_MEDICAL_EXAMINER_COUNTIES.has(unitName)) return null;
  return `${unitName} Coroner`;
}

function normalizeMoCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .replace(/^Saint\s+/iu, 'St. ')
    .replace(/^St\s+/iu, 'St. ')
    .replace(/^Sainte\s+/iu, 'Ste. ')
    .replace(/^Ste\s+/iu, 'Ste. ')
    .trim();
  if (!/^[A-Z][A-Za-z.' -]{1,30}$/u.test(cleaned)) return null;
  if (/\b(?:city|district|region|state|missouri)\b/iu.test(cleaned)) return null;
  const titled = titleCasePlace(cleaned)
    .replace(/^St\s+/u, 'St. ')
    .replace(/^Ste\s+/u, 'Ste. ');
  if (titled === 'De Kalb' || titled === 'Dekalb') return 'DeKalb County';
  if (titled === 'Mc Donald' || titled === 'Mcdonald') return 'McDonald County';
  return `${titled} County`;
}

export type MoMcmeaParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly contentHash: string;
  readonly totalTableRows: number;
  readonly skippedNonCoroner: number;
  readonly skippedMedicalExaminerCounty: number;
  readonly unread: readonly string[];
  readonly alarm: string | null;
};

/**
 * Parses the MCMEA members HTML table (`district | county | first name | last name | title`,
 * ignoring any phone/email/address columns). Strictly keeps ONLY rows whose title is exact
 * `Coroner` in counties with an elected coroner, and drops any county with conflicting coroners.
 */
export function parseMoMcmeaMembersHtml(
  html: string,
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly priorCount?: number;
  },
): MoMcmeaParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || html.trim() === '') {
    return {
      rows: [],
      contentHash: createHash('sha256').update('[]').digest('hex'),
      totalTableRows: 0,
      skippedNonCoroner: 0,
      skippedMedicalExaminerCounty: 0,
      unread: [],
      alarm: 'empty_input',
    };
  }

  const $ = load(html);
  let totalTableRows = 0;
  let skippedNonCoroner = 0;
  let skippedMedicalExaminerCounty = 0;
  const unread: string[] = [];
  const byCounty = new Map<
    string,
    { readonly holder: NonNullable<ReturnType<typeof parseRosterPerson>>; readonly full: string }[]
  >();

  for (const table of $('table').toArray()) {
    const headerCells = $(table)
      .find('thead th, tr:first-child th, tr:first-child td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const countyIdx = headerCells.findIndex((h) => /\bcounty\b/u.test(h));
    const titleIdx = headerCells.findIndex((h) => /\b(?:title|position|role)\b/u.test(h));
    const firstIdx = headerCells.findIndex((h) => /\bfirst\b/u.test(h));
    const lastIdx = headerCells.findIndex((h) => /\blast\b/u.test(h));
    const nameIdx =
      firstIdx === -1 && lastIdx === -1 ? headerCells.findIndex((h) => /\bname\b/u.test(h)) : -1;
    if (countyIdx === -1 || titleIdx === -1) continue;
    if (nameIdx === -1 && (firstIdx === -1 || lastIdx === -1)) continue;

    const dataRows =
      $(table).find('tbody tr').length > 0
        ? $(table).find('tbody tr').toArray()
        : $(table).find('tr').slice(1).toArray();

    for (const tr of dataRows) {
      const cells = $(tr)
        .children('td')
        .toArray()
        .map((td) => words($(td).text()));
      if (cells.length === 0) continue;
      totalTableRows += 1;

      const rawCounty = cells[countyIdx] ?? '';
      const rawTitle = cells[titleIdx] ?? '';
      // Strictly keep ONLY exact "Coroner" rows; reject Deputy Coroner, Medical Examiner, etc.
      if (!/^Coroner$/iu.test(rawTitle)) {
        skippedNonCoroner += 1;
        continue;
      }

      const county = normalizeMoCounty(rawCounty);
      if (county === null) {
        unread.push(`bad_county:${rawCounty}`);
        continue;
      }
      if (MO_MEDICAL_EXAMINER_COUNTIES.has(county)) {
        skippedMedicalExaminerCounty += 1;
        continue;
      }

      const rawName =
        nameIdx !== -1
          ? (cells[nameIdx] ?? '')
          : words(`${cells[firstIdx] ?? ''} ${cells[lastIdx] ?? ''}`);
      if (
        rawName === '' ||
        /\b(?:vacant|vacancy|unfilled|open|tbd|none|deputy|assistant|interim|acting)\b/iu.test(
          rawName,
        )
      ) {
        unread.push(`${county}|excluded:${rawName}`);
        continue;
      }
      const holder = parseRosterPerson(rawName);
      if (holder === null) {
        unread.push(`${county}|unreadable:${rawName}`);
        continue;
      }

      const existing = byCounty.get(county) ?? [];
      if (!existing.some((e) => e.full.toLowerCase() === holder.full.toLowerCase())) {
        existing.push({ holder, full: holder.full });
        byCounty.set(county, existing);
      }
    }
  }

  const rows: DirectoryRow[] = [];
  const hashPairs: [string, string][] = [];
  for (const [county, entries] of [...byCounty.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    // Refuse ambiguous counties that list two different people as Coroner.
    if (entries.length !== 1) {
      unread.push(`${county}|ambiguous_coroners:${String(entries.length)}`);
      continue;
    }
    const entry = entries[0];
    if (entry === undefined) continue;
    hashPairs.push([county, entry.full]);
    rows.push(
      directoryRow({
        directory: MO_MCMEA_CORONERS.key,
        unit: { state: 'MO', kind: 'county', name: county, county: null },
        officeTitle: 'Coroner',
        holder: entry.holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${county} | Coroner | ${entry.full}`,
        readOn: source.readOn,
      }),
    );
  }

  const contentHash = createHash('sha256').update(JSON.stringify(hashPairs)).digest('hex');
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

  return {
    rows,
    contentHash,
    totalTableRows,
    skippedNonCoroner,
    skippedMedicalExaminerCounty,
    unread,
    alarm,
  };
}

export type MoMcmeaChangeSignal = {
  readonly contentHash: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly changed: boolean;
};

/**
 * Fetches `https://www.mcmea.org/members`, parses elected county coroners, strips any private
 * phone/email fields, and preserves last-good rows if the fetch fails or returns empty.
 */
export async function readMoMcmeaCoroners(
  ctx: RunContext,
  opts?: {
    readonly priorHash?: string | null;
    readonly priorCount?: number;
    readonly previousRows?: readonly DirectoryRow[];
  },
): Promise<{
  readonly read: DirectoryRead;
  readonly change: MoMcmeaChangeSignal | null;
  readonly retainedPrevious: boolean;
  readonly alarm: string | null;
}> {
  const directory = MO_MCMEA_CORONERS.key;
  const previous = opts?.previousRows ?? [];
  const fetched = await ctx.fetcher.fetch({
    url: MO_MCMEA_MEMBERS_URL,
    state: 'MO',
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
  });

  if (fetched.kind === 'not_modified' && previous.length > 0) {
    return {
      read: {
        kind: 'ok',
        directory,
        rows: previous,
        counts: countsOf(previous, 0, 0, 0),
        refused: [],
        failed: [],
        unreadLines: [],
      },
      change: {
        contentHash: opts?.priorHash ?? '',
        etag: null,
        lastModified: null,
        changed: false,
      },
      retainedPrevious: true,
      alarm: null,
    };
  }

  const rawBytes = fetched.kind === 'ok' ? await ctx.bucket.getBytes(fetched.cacheKey) : null;
  if (fetched.kind !== 'ok' || rawBytes === null) {
    const failedRead = readFailure(
      directory,
      fetched.kind === 'ok' || fetched.kind === 'not_modified'
        ? { kind: 'fetch_error', url: MO_MCMEA_MEMBERS_URL }
        : failureOf(MO_MCMEA_MEMBERS_URL, fetched),
    );
    if (previous.length > 0) {
      return {
        read: {
          kind: 'ok',
          directory,
          rows: previous,
          counts: countsOf(previous, 0, 0, 0),
          refused: [],
          failed: [MO_MCMEA_MEMBERS_URL],
          unreadLines: [],
        },
        change: null,
        retainedPrevious: true,
        alarm: `retained_last_good:${failedRead.kind}`,
      };
    }
    return {
      read: failedRead,
      change: null,
      retainedPrevious: false,
      alarm: `fetch_failed:${failedRead.kind}`,
    };
  }

  const html = decodeHtml(rawBytes, fetched.contentType);
  const parsed = parseMoMcmeaMembersHtml(html, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    ...(opts?.priorCount !== undefined ? { priorCount: opts.priorCount } : {}),
  });

  const change: MoMcmeaChangeSignal = {
    contentHash: parsed.contentHash,
    etag: fetched.etag,
    lastModified: fetched.lastModified,
    changed: opts?.priorHash !== parsed.contentHash,
  };

  const { rows, droppedContact } = cleanRows(parsed.rows);
  const tooSmall =
    rows.length === 0 || (previous.length > 0 && rows.length < Math.ceil(previous.length * 0.8));

  if (tooSmall) {
    if (previous.length > 0) {
      return {
        read: {
          kind: 'ok',
          directory,
          rows: previous,
          counts: countsOf(previous, 1, droppedContact, parsed.unread.length),
          refused: [],
          failed: [MO_MCMEA_MEMBERS_URL],
          unreadLines: [...parsed.unread],
        },
        change,
        retainedPrevious: true,
        alarm: parsed.alarm ?? `retained_last_good:count_${String(rows.length)}`,
      };
    }
    return {
      read: { kind: 'format', directory, url: MO_MCMEA_MEMBERS_URL },
      change,
      retainedPrevious: false,
      alarm: parsed.alarm ?? 'zero_rows_parsed',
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
    retainedPrevious: false,
    alarm: null,
  };
}
