// Nevada Commission on Ethics signed acknowledgments of statutory ethical standards
// (`nvcoe.advancedgrc.com`, NRS 281A.500: newly elected general-election officers file by
// January 15 of the following year; appointed officers file within 30 days of taking office).
//
// Always sorts by `publishedDate` descending (sorting by `filedDate` returns unsorted records),
// retains only `officerName`, `officeTitleText`, `publicEntityText`, `filedDate`, and
// `publishedDate`, seats names only on elected improvement (GID), television, swimming pool, and
// sanitation district boards (NRS ch. 318), holds post-election filings before 2027-01-04
// (NRS 318.095), and flags remaining local-board filings as change signals.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nv-ethics-acknowledgments'] as const;

export const NV_ETHICS_API_BASE =
  'https://nvcoe.advancedgrc.com/resolve-api/api/public/nvcoe/search';

export const NV_ETHICS_DEFAULT_URL = `${NV_ETHICS_API_BASE}?page=0&size=50&entityName=Filing&sort=publishedDate&sortDir=desc`;

/** First Monday in January 2027: NRS 318.095 term start for newly elected GID trustees. */
export const NV_ETHICS_2026_TERM_START = '2027-01-04';
/** Filings on or after the day after the Nov 3, 2026 general election may reflect incoming winners. */
export const NV_ETHICS_2026_POST_ELECTION_START = '2026-11-04';
/** Earliest current-term filing date seated from this register. */
export const NV_ETHICS_MIN_FILED_DATE = '2025-01-01';

export const NV_ETHICS_DISTRICT_QUERIES: readonly string[] = [
  'improvement',
  'GID',
  'television',
  'swimming',
  'sanitation',
];

export const NV_ETHICS_ACKNOWLEDGMENTS: DirectorySource = {
  key: 'nv-ethics-acknowledgments',
  state: 'NV',
  name: 'Nevada Commission on Ethics Signed Acknowledgments Feed',
  publisher: 'Nevada Commission on Ethics',
  url: NV_ETHICS_DEFAULT_URL,
  hosts: ['nvcoe.advancedgrc.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'asOf'],
  notes:
    'Public Nevada Commission on Ethics acknowledgment search feed (NRS 281A.500), queried sorted by publishedDate desc in pages of at most 50. Retains only officerName, officeTitleText, publicEntityText, filedDate, and publishedDate; seats elected improvement, television, swimming pool, and sanitation district trustees (holding post-election filings before 2027-01-04) and emits change signals for other local bodies.',
};

const MAX_BYTES = 2_000_000;
const PAGE_SIZE = 50;
const MAX_PAGES_PER_QUERY = 4;
const IsoDateSchema = z.iso.date();

const FilingItemSchema = z.looseObject({
  officerName: z.string().nullable().optional(),
  officeTitleText: z.string().nullable().optional(),
  publicEntityText: z.string().nullable().optional(),
  filedDate: z.string().nullable().optional(),
  publishedDate: z.string().nullable().optional(),
});

const SearchResponseSchema = z.looseObject({
  content: z.array(FilingItemSchema).optional(),
  items: z.array(FilingItemSchema).optional(),
  results: z.array(FilingItemSchema).optional(),
  totalElements: z.number().int().nonnegative().optional(),
  totalPages: z.number().int().nonnegative().optional(),
});

export type NvEthicsFiling = {
  readonly officerName: string;
  readonly officeTitleText: string;
  readonly publicEntityText: string;
  readonly filedDate: string;
  readonly publishedDate: string | null;
};

export type NvEthicsChangeSignal = {
  readonly officerName: string;
  readonly officeTitleText: string;
  readonly publicEntityText: string;
  readonly filedDate: string;
  readonly reason: 'change_alarm' | 'held_until_term_start' | 'ambiguous_entity';
};

/** Builds a Nevada Ethics Commission search URL always sorted by `publishedDate` descending. */
export function nvEthicsSearchUrl(page: number, query?: string): string {
  const safePage = Math.max(0, Math.trunc(page));
  const params = new URLSearchParams({
    page: String(safePage),
    size: String(PAGE_SIZE),
    entityName: 'Filing',
    sort: 'publishedDate',
    sortDir: 'desc',
  });
  if (query !== undefined && query.trim() !== '') {
    params.set('q', query.trim());
  }
  return `${NV_ETHICS_API_BASE}?${params.toString()}`;
}

function isoDatePrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim());
  if (!match?.[1]) return null;
  return IsoDateSchema.safeParse(match[1]).success ? match[1] : null;
}

// Staff, executive, and appointed roles that also sign ethics acknowledgments and must NOT be seated.
const NON_BOARD_STAFF_RE =
  /\b(?:general\s+manager|executive\s+director|managing\s+director|director\s+of\b|assistant\s+director|deputy\s+director|district\s+manager|city\s+manager|county\s+manager|town\s+manager|superintendent|administrator|general\s+counsel|district\s+attorney|city\s+attorney|attorney|counsel|engineer|chief|fire\s+chief|police\s+chief|inspector|coordinator|planner|clerk\b|comptroller|controller|finance\s+director|human\s+resources|staff|employee|appointed|interim|acting)\b/iu;

// Board member titles eligible for seating on elected NRS 318 districts.
const ELECTED_BOARD_TITLE_RE =
  /\b(?:trustee|board\s+of\s+trustees|board\s+member|governing\s+board|board\s+chair(?:man|woman|person)?|chair(?:man|woman|person)?|vice[\s-]?chair(?:man|woman|person)?|board\s+president|president|board\s+secretary|secretary(?:\/treasurer)?|treasurer|director)\b/iu;

// Appointed district types that must never be seated.
const APPOINTED_ENTITY_RE =
  /\b(?:library|conservancy|irrigation|housing\s+authority|redevelopment|regional\s+transportation|planning\s+commission|advisory\s+committee|airport\s+authority|convention\s+and\s+visitors)\b/iu;

// Ambiguous free-text entity strings explicitly held per review rules.
const AMBIGUOUS_ENTITY_RE =
  /^(?:ivid|hospital\s+board|district\s+hospital|zephyr(?:\s+gid|\s+general\s+improvement\s+district)?|gid|general\s+improvement\s+district|television\s+district|sanitation\s+district|swimming\s+pool\s+district)$/iu;

// Canonical expansions for known unambiguous Nevada special-district abbreviations/aliases.
const CANONICAL_DISTRICT_ALIASES: Readonly<Record<string, string>> = {
  ivgid: 'Incline Village General Improvement District',
  'incline village gid': 'Incline Village General Improvement District',
  'carson valley swim center': 'East Fork Swimming Pool District',
  'cave rock gid': 'Cave Rock Estates General Improvement District',
  'cave rock estates gid': 'Cave Rock Estates General Improvement District',
  'sierra estates gid': 'Sierra Estates General Improvement District',
  'oliver park gid': 'Oliver Park General Improvement District',
  'topaz ranch gid': 'Topaz Ranch Estates General Improvement District',
  'topaz ranch estates gid': 'Topaz Ranch Estates General Improvement District',
  'indian hills gid': 'Indian Hills General Improvement District',
  'kings river gid': 'Kings River General Improvement District',
  'logan creek estates gid': 'Logan Creek Estates General Improvement District',
  'gardnerville ranchos gid': 'Gardnerville Ranchos General Improvement District',
  'grand view terrace gid': 'Grand View Terrace General Improvement District',
  'round hill gid': 'Round Hill General Improvement District',
  'palomino valley gid': 'Palomino Valley General Improvement District',
  'lander county gid 1': 'Lander County General Improvement District 1',
  'zephyr cove gid': 'Zephyr Cove General Improvement District',
  'zephyr heights gid': 'Zephyr Heights General Improvement District',
  'zephyr knolls gid': 'Zephyr Knolls General Improvement District',
  'elk point sanitation': 'Elk Point Sanitation District',
  'minden-gardnerville sanitation': 'Minden-Gardnerville Sanitation District',
  'elko television': 'Elko Television District',
  'verdi television': 'Verdi Television District',
  'fernley swimming pool': 'Fernley Swimming Pool District',
  'mason valley swimming pool': 'Mason Valley Swimming Pool District',
};

/** True when `officeTitleText` names an elected board seat rather than staff or an appointed officer. */
export function isNvEthicsBoardTitle(officeTitleText: string): boolean {
  const norm = words(officeTitleText);
  if (norm === '' || NON_BOARD_STAFF_RE.test(norm)) return false;
  return ELECTED_BOARD_TITLE_RE.test(norm);
}

/**
 * Classifies a `publicEntityText` string:
 * - `'seat'` with canonical district name for elected NRS 318 improvement, television, swimming
 *   pool, and sanitation districts;
 * - `'ambiguous'` for ambiguous free-text strings (`IVID`, bare `Zephyr`, bare `Hospital board`);
 * - `'alarm'` for other local boards (cities, counties, schools, fire, hospital, water, towns);
 * - `'ignore'` for appointed/non-elected bodies (library, conservancy, irrigation, housing).
 */
export function classifyNvEthicsEntity(
  rawEntity: string,
):
  | { readonly action: 'seat'; readonly canonicalName: string }
  | { readonly action: 'ambiguous' }
  | { readonly action: 'alarm' }
  | { readonly action: 'ignore' } {
  const cleaned = words(rawEntity);
  if (cleaned === '') return { action: 'ignore' };
  const lower = cleaned.toLowerCase().replace(/\s+/gu, ' ');

  if (AMBIGUOUS_ENTITY_RE.test(lower)) {
    return { action: 'ambiguous' };
  }
  if (APPOINTED_ENTITY_RE.test(lower)) {
    return { action: 'ignore' };
  }

  // Exact alias match for known NRS 318 improvement, television, swimming, and sanitation districts.
  const alias = CANONICAL_DISTRICT_ALIASES[lower];
  if (alias !== undefined) {
    return { action: 'seat', canonicalName: alias };
  }

  // General pattern for elected NRS 318 districts (improvement / GID, television, swimming pool, sanitation).
  if (
    /\b(?:general\s+improvement\s+district|\bgid\b|television\s+district|swimming\s+pool\s+district|swim\s+center|sanitation\s+district)\b/iu.test(
      cleaned,
    )
  ) {
    // Reject bare Zephyr without Cove, Heights, or Knolls.
    if (/\bzephyr\b/iu.test(lower) && !/\bzephyr\s+(?:cove|heights|knolls)\b/iu.test(lower)) {
      return { action: 'ambiguous' };
    }
    const expanded = cleaned.replace(/\bgid\b/iu, 'General Improvement District');
    return { action: 'seat', canonicalName: words(expanded) };
  }

  // Other local public bodies (cities, counties, school boards, fire, hospital, water, towns) -> change alarm.
  if (
    /\b(?:city\s+of|county|school\s+(?:district|board)|fire\s+(?:protection\s+)?district|hospital|water\s+(?:district|board)|town\s+board)\b/iu.test(
      lower,
    )
  ) {
    return { action: 'alarm' };
  }

  return { action: 'ignore' };
}

function boardRoleFromTitle(officeTitleText: string): string | null {
  const norm = words(officeTitleText).toLowerCase();
  if (/\bvice[\s-]?chair/u.test(norm)) return 'Vice Chair';
  if (/\bchair/u.test(norm)) return 'Chair';
  if (/\bpresident\b/u.test(norm)) return 'President';
  if (/\bsecretary\s*\/\s*treasurer\b/u.test(norm)) return 'Secretary/Treasurer';
  if (/\bsecretary\b/u.test(norm)) return 'Secretary';
  if (/\btreasurer\b/u.test(norm)) return 'Treasurer';
  return null;
}

/** Extracts minimal `NvEthicsFiling` records from a single JSON response body. */
export function extractNvEthicsFilings(rawJson: unknown): {
  readonly filings: readonly NvEthicsFiling[];
  readonly totalPages: number;
} | null {
  const parsed = SearchResponseSchema.safeParse(rawJson);
  if (!parsed.success) return null;
  const list = parsed.data.content ?? parsed.data.items ?? parsed.data.results;
  if (list === undefined) return null;

  const filings: NvEthicsFiling[] = [];
  for (const item of list) {
    const officerName = words(item.officerName ?? '');
    const officeTitleText = words(item.officeTitleText ?? '');
    const publicEntityText = words(item.publicEntityText ?? '');
    const filedDate = isoDatePrefix(item.filedDate);
    const publishedDate = isoDatePrefix(item.publishedDate);
    if (officerName === '' || officeTitleText === '' || publicEntityText === '' || !filedDate) {
      continue;
    }
    filings.push({
      officerName,
      officeTitleText,
      publicEntityText,
      filedDate,
      publishedDate,
    });
  }
  return { filings, totalPages: parsed.data.totalPages ?? 1 };
}

export type NvEthicsParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly changeSignals: readonly NvEthicsChangeSignal[];
  readonly newestPublishedDate: string | null;
  readonly unread: readonly string[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses extracted Nevada Ethics Commission filings into:
 * - `rows`: seated trustees on elected improvement, television, swimming pool, and sanitation
 *   districts (holding post-Nov-2026 filings until `2027-01-04` per NRS 318.095);
 * - `changeSignals`: flagged changes for other local boards, held incoming winners, and ambiguous
 *   free-text entity names;
 * - `newestPublishedDate`: newest `publishedDate` seen across all filings for cadence/silence monitoring.
 */
export function parseNvEthicsFilings(
  filings: readonly NvEthicsFiling[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): NvEthicsParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const rows: DirectoryRow[] = [];
  const changeSignals: NvEthicsChangeSignal[] = [];
  const unread: string[] = [];
  const seenSeated = new Set<string>();
  const seenSignals = new Set<string>();
  let newestPublishedDate: string | null = null;

  for (const filing of filings) {
    if (
      filing.publishedDate !== null &&
      (newestPublishedDate === null || filing.publishedDate > newestPublishedDate)
    ) {
      newestPublishedDate = filing.publishedDate;
    }
    if (filing.filedDate < NV_ETHICS_MIN_FILED_DATE) continue;
    if (!isNvEthicsBoardTitle(filing.officeTitleText)) continue;

    const entity = classifyNvEthicsEntity(filing.publicEntityText);
    if (entity.action === 'ignore') continue;

    if (entity.action === 'ambiguous') {
      const sigKey = `ambiguous|${filing.publicEntityText.toLowerCase()}|${filing.officerName.toLowerCase()}`;
      if (!seenSignals.has(sigKey)) {
        seenSignals.add(sigKey);
        changeSignals.push({
          officerName: filing.officerName,
          officeTitleText: filing.officeTitleText,
          publicEntityText: filing.publicEntityText,
          filedDate: filing.filedDate,
          reason: 'ambiguous_entity',
        });
      }
      continue;
    }

    if (entity.action === 'alarm') {
      const sigKey = `alarm|${filing.publicEntityText.toLowerCase()}|${filing.officerName.toLowerCase()}`;
      if (!seenSignals.has(sigKey)) {
        seenSignals.add(sigKey);
        changeSignals.push({
          officerName: filing.officerName,
          officeTitleText: filing.officeTitleText,
          publicEntityText: filing.publicEntityText,
          filedDate: filing.filedDate,
          reason: 'change_alarm',
        });
      }
      continue;
    }

    // Post-election winner filings (filed after Nov 3, 2026) do not take office until 2027-01-04 (NRS 318.095).
    if (
      filing.filedDate >= NV_ETHICS_2026_POST_ELECTION_START &&
      source.readOn < NV_ETHICS_2026_TERM_START
    ) {
      const sigKey = `held|${entity.canonicalName.toLowerCase()}|${filing.officerName.toLowerCase()}`;
      if (!seenSignals.has(sigKey)) {
        seenSignals.add(sigKey);
        changeSignals.push({
          officerName: filing.officerName,
          officeTitleText: filing.officeTitleText,
          publicEntityText: entity.canonicalName,
          filedDate: filing.filedDate,
          reason: 'held_until_term_start',
        });
      }
      continue;
    }

    const holder = holderName(filing.officerName);
    if (holder === null || hasUnsafeComma(filing.officerName, holder)) {
      unread.push(`${entity.canonicalName} | ${filing.officeTitleText} | ${filing.officerName}`);
      continue;
    }

    const dedupeKey = `${entity.canonicalName.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seenSeated.has(dedupeKey)) continue;
    seenSeated.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: NV_ETHICS_ACKNOWLEDGMENTS.key,
        unit: {
          state: 'NV',
          name: entity.canonicalName,
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'Board of Trustees',
        bodyName: 'Board of Trustees',
        holder,
        role: boardRoleFromTitle(filing.officeTitleText),
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `${entity.canonicalName} | ${filing.officeTitleText} | ${holder.full} | filed ${filing.filedDate}`,
        ),
        readOn: source.readOn,
        asOf: filing.filedDate,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );

  return {
    rows: cleanRows(rows).rows,
    changeSignals,
    newestPublishedDate,
    unread: withoutContact(unread),
  };
}

/**
 * Checks the January handover filing window alarm: between 2027-01-05 and 2027-01-20, raises an
 * alarm if no new acknowledgment has been published on or after 2027-01-05.
 */
export function nvEthicsJanQuietAlarm(newestPublishedDate: string | null, today: string): boolean {
  if (!IsoDateSchema.safeParse(today).success) return false;
  if (today < '2027-01-05' || today > '2027-01-20') return false;
  return newestPublishedDate === null || newestPublishedDate < '2027-01-05';
}

/** Reads the Nevada Ethics Commission acknowledgment feed across the default stream and district keyword searches. */
export async function readNvEthicsAcknowledgments(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NV_ETHICS_ACKNOWLEDGMENTS.key;
  const allFilings: NvEthicsFiling[] = [];
  let pagesRead = 0;

  const queries: readonly (string | undefined)[] = [undefined, ...NV_ETHICS_DISTRICT_QUERIES];
  for (const query of queries) {
    for (let page = 0; page < MAX_PAGES_PER_QUERY; page += 1) {
      const url = nvEthicsSearchUrl(page, query);
      const res = await fetchBody(ctx, url, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'NV',
      });
      if (res.kind !== 'ok') {
        if (pagesRead === 0) return readFailure(directory, res);
        break;
      }
      let json: unknown;
      try {
        json = JSON.parse(new TextDecoder('utf-8').decode(res.bytes));
      } catch {
        if (pagesRead === 0) return { kind: 'format', directory, url: res.finalUrl };
        break;
      }
      const extracted = extractNvEthicsFilings(json);
      if (extracted === null) {
        if (pagesRead === 0) return { kind: 'format', directory, url: res.finalUrl };
        break;
      }
      pagesRead += 1;
      allFilings.push(...extracted.filings);
      if (extracted.filings.length < PAGE_SIZE || page + 1 >= extracted.totalPages) {
        break;
      }
    }
  }

  const parsed = parseNvEthicsFilings(allFilings, {
    sourceUrl: NV_ETHICS_DEFAULT_URL,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory, url: NV_ETHICS_DEFAULT_URL };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
