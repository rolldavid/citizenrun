// Wild Apricot public member directory helper and county officer readers:
// 1. Illinois Association of County Clerks and Recorders (`iaccr.net`, formId 6938363):
//    Covers all 102 Illinois counties. Enforces the 11 two-row clerk/recorder county guard
//    (DuPage, Kane, Kankakee, LaSalle, Macon, Rock Island, Sangamon, St. Clair, Vermilion,
//    Whiteside, Will) where no title distinguishes the clerk from the elected recorder—never
//    blindly takes the first row; only seats a clerk when confirmed by a known winner or when
//    the elected recorder is eliminated by name, and filters out city election commissions.
// 2. Kansas County & District Attorneys Association (`kcdaa.org`, formId 1450807):
//    Covers listed Kansas county and district attorneys, excluding secretaries and assistants.
//
// Reads ONLY unit/county and person name from Wild Apricot's `JsonStructure`; phone, email, and
// address columns are discarded at parse, every row passes `cleanRows`, and last-good rows are
// preserved on fetch or format failure with SHA-256 change detection.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey, parseName } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['il-iaccr-clerks', 'ks-kcdaa-attorneys'] as const;

export const IL_IACCR_PAGE_URL = 'https://iaccr.net/Illinois-Clerks-&-Recorders';
export const IL_IACCR_POST_URL = 'https://iaccr.net/Sys/MemberDirectory/LoadMembers';
export const IL_IACCR_FORM_ID = '6938363';

export const KS_KCDAA_PAGE_URL = 'https://www.kcdaa.org/memberdirectory';
export const KS_KCDAA_POST_URL = 'https://www.kcdaa.org/Sys/MemberDirectory/LoadMembers';
export const KS_KCDAA_FORM_ID = '1450807';

const MAX_DIR_BYTES = 5_000_000;

/**
 * Eleven Illinois counties whose IACCR member list prints two untitled rows—both the County Clerk
 * and the separately elected Recorder of Deeds. The recorder frequently appears first.
 */
export const IL_DUAL_CLERK_RECORDER_COUNTIES: ReadonlySet<string> = new Set([
  'DuPage County',
  'Kane County',
  'Kankakee County',
  'LaSalle County',
  'Macon County',
  'Rock Island County',
  'Sangamon County',
  'St. Clair County',
  'Vermilion County',
  'Whiteside County',
  'Will County',
]);

export const IL_IACCR_CLERKS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'Illinois Association of County Clerks and Recorders Directory',
  publisher: 'Illinois Association of County Clerks and Recorders',
  url: IL_IACCR_PAGE_URL,
  hosts: ['iaccr.net', 'www.iaccr.net'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Reads county name and clerk name only from the public Wild Apricot member directory endpoint (formId 6938363). Holds the 11 counties with separate elected recorders unless disambiguated by a confirmed winner or recorder name, excludes city election commissions, and discards all contact fields.',
};

export const KS_KCDAA_ATTORNEYS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'KS',
  name: 'Kansas County and District Attorneys Association Member Directory',
  publisher: 'Kansas County and District Attorneys Association',
  url: KS_KCDAA_PAGE_URL,
  hosts: ['www.kcdaa.org', 'kcdaa.org'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Reads county name and attorney name only from the public Wild Apricot member directory endpoint (formId 1450807). Filters out secretaries and assistants and discards all contact columns.',
};

export const WILD_APRICOT_COUNTY_SOURCES: readonly DirectorySource[] = [
  IL_IACCR_CLERKS,
  KS_KCDAA_ATTORNEYS,
] as const;

export type WildApricotRawRow = {
  readonly col1: string;
  readonly col2: string;
  readonly col3: string | null;
};

const HTML_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
});

function decodeEntities(raw: string): string {
  return raw
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/giu, (m) => HTML_ENTITIES[m.toLowerCase()] ?? m)
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/\\'/gu, "'");
}

function extractFirstWildApricotValue(segment: string): string {
  const m = /v:'((?:\\'|[^'])*)'/u.exec(segment);
  if (m?.[1] === undefined) return '';
  return words(decodeEntities(m[1]));
}

function extractAllWildApricotValues(segment: string): string[] {
  const out: string[] = [];
  const re = /v:'((?:\\'|[^'])*)'/gu;
  for (let m = re.exec(segment); m !== null; m = re.exec(segment)) {
    const val = words(decodeEntities(m[1] ?? ''));
    if (val !== '') out.push(val);
  }
  return out;
}

/**
 * Parses a Wild Apricot `LoadMembers` response: strips any leading `while(1);` JSON hijack guard,
 * reads `JsonStructure`, and extracts ONLY the non-contact display columns (`c1`, `c2`, and any
 * non-contact role text from `c3`). Phones, emails, and street addresses are never returned.
 */
export function parseWildApricotLoadMembers(rawBody: string): {
  readonly rows: readonly WildApricotRawRow[];
  readonly contentHash: string;
} | null {
  const stripped = rawBody
    .replace(/^\uFEFF/u, '')
    .replace(/^while\(1\);\s*/u, '')
    .trim();
  if (stripped === '') return null;

  let payload: unknown;
  try {
    payload = JSON.parse(stripped) as unknown;
  } catch {
    return null;
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const structure = (payload as Record<string, unknown>)['JsonStructure'];
  if (typeof structure !== 'string' || structure.trim() === '') return null;

  const rows: WildApricotRawRow[] = [];
  const rowRe = /\{c1:\[(.*?)\],c2:\[(.*?)\](?:,c3:\[(.*?)\])?/gu;
  for (let m = rowRe.exec(structure); m !== null; m = rowRe.exec(structure)) {
    const col1 = extractFirstWildApricotValue(m[1] ?? '');
    const col2 = extractFirstWildApricotValue(m[2] ?? '');
    const c3Values = extractAllWildApricotValues(m[3] ?? '').filter((v) => !looksPersonal(v));
    const col3 = c3Values.length > 0 ? c3Values.join(' | ') : null;
    if (col1 === '' && col2 === '') continue;
    // Drop any cell that itself carries contact data so PII never propagates downstream.
    if (looksPersonal(col1) || looksPersonal(col2)) continue;
    rows.push({ col1, col2, col3 });
  }

  const contentHash = createHash('sha256')
    .update(JSON.stringify(rows.map((r) => [r.col1, r.col2])))
    .digest('hex');

  return { rows, contentHash };
}

function normalizeIlCountyUnit(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '') return null;
  // Filter out the 7 Illinois city election commissions (e.g., Chicago, Bloomington, Danville,
  // East St. Louis, Galesburg, Peoria, Rockford Election Commissions).
  if (
    /\b(?:election\s+commission|board\s+of\s+election|city\s+of|municipality)\b/iu.test(cleaned)
  ) {
    return null;
  }
  const base = cleaned.replace(/\s+county$/iu, '').trim();
  if (!/^[A-Za-z][A-Za-z.' -]{1,30}$/u.test(base)) return null;
  // Normalize canonical Illinois county casing (e.g. DuPage, DeKalb, DeWitt, LaSalle, McHenry, St. Clair).
  const canonicalOverrides: Readonly<Record<string, string>> = {
    dupage: 'DuPage',
    'du page': 'DuPage',
    dekalb: 'DeKalb',
    'de kalb': 'DeKalb',
    dewitt: 'DeWitt',
    'de witt': 'DeWitt',
    lasalle: 'LaSalle',
    'la salle': 'LaSalle',
    mcdonough: 'McDonough',
    mchenry: 'McHenry',
    mclean: 'McLean',
    'st clair': 'St. Clair',
    'st. clair': 'St. Clair',
    'saint clair': 'St. Clair',
    'jo daviess': 'Jo Daviess',
    'rock island': 'Rock Island',
  };
  const override = canonicalOverrides[base.toLowerCase()];
  const name = override ?? titleCasePlace(base);
  return `${name} County`;
}

function personKey(fullName: string): string | null {
  const parsed = parseName(fullName, 'auto');
  return nameKey(parsed.first, parsed.last);
}

export type IlIaccrDisambiguation = {
  /** Known November 2026 County Clerk winners keyed by canonical `"<Name> County"`. */
  readonly clerkWinnersByCounty?: Readonly<Record<string, string>>;
  /** Known sitting Recorders of Deeds keyed by canonical `"<Name> County"`. */
  readonly recordersByCounty?: Readonly<Record<string, string>>;
};

export type CountyDirectoryReadWithMeta = DirectoryRead & {
  readonly contentHash?: string | null;
  readonly changed?: boolean;
  readonly preservedLastGood?: boolean;
  readonly heldCounties?: readonly string[];
};

/**
 * Parses Illinois IACCR Wild Apricot `LoadMembers` JSON into sitting County Clerk rows.
 * Enforces the 11-county dual clerk/recorder rule: when a county appears with two rows (or is
 * one of the 11 separate-recorder counties), never defaults to the first row; emits a clerk ONLY
 * when matched to a confirmed clerk winner or uniquely remaining after eliminating the known
 * recorder.
 */
export function parseIlIaccrClerks(
  rawBody: string,
  readOn: string,
  disambiguation: IlIaccrDisambiguation = {},
): CountyDirectoryReadWithMeta {
  const parsed = parseWildApricotLoadMembers(rawBody);
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory: IL_IACCR_CLERKS.key, url: IL_IACCR_POST_URL };
  }

  const byCounty = new Map<string, string[]>();
  const unreadLines: string[] = [];

  for (const row of parsed.rows) {
    const county = normalizeIlCountyUnit(row.col1);
    if (county === null) continue;
    const rawName = words(row.col2);
    if (rawName === '') continue;
    const list = byCounty.get(county) ?? [];
    if (!list.includes(rawName)) list.push(rawName);
    byCounty.set(county, list);
  }

  const rawOut: DirectoryRow[] = [];
  const heldCounties: string[] = [];

  for (const [county, names] of byCounty.entries()) {
    const isDualCounty = IL_DUAL_CLERK_RECORDER_COUNTIES.has(county) || names.length > 1;
    let chosenName: string | null = null;

    if (!isDualCounty) {
      chosenName = names[0] ?? null;
    } else {
      const winnerName = disambiguation.clerkWinnersByCounty?.[county];
      const recorderName = disambiguation.recordersByCounty?.[county];
      const winnerKey = winnerName ? personKey(winnerName) : null;
      const recorderKey = recorderName ? personKey(recorderName) : null;

      if (winnerKey !== null) {
        chosenName = names.find((n) => personKey(n) === winnerKey) ?? null;
      }
      if (chosenName === null && recorderKey !== null && names.length === 2) {
        const remaining = names.filter((n) => personKey(n) !== recorderKey);
        if (remaining.length === 1) {
          chosenName = remaining[0] ?? null;
        }
      }
      if (chosenName === null) {
        heldCounties.push(county);
        unreadLines.push(`${county}: held pending clerk/recorder disambiguation`);
        continue;
      }
    }

    if (chosenName === null) continue;
    const holder = parseRosterPerson(chosenName);
    if (holder === null) {
      unreadLines.push(`${county}: unreadable name`);
      continue;
    }

    rawOut.push(
      directoryRow({
        directory: IL_IACCR_CLERKS.key,
        unit: { state: 'IL', name: county, kind: 'county', county: null },
        officeTitle: 'County Clerk',
        holder,
        selection: 'elected',
        sourceUrl: IL_IACCR_PAGE_URL,
        quote: `${county} | County Clerk | ${holder.full}`,
        readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawOut);
  const sorted = [...cleaned.rows].sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  if (sorted.length === 0) {
    return { kind: 'format', directory: IL_IACCR_CLERKS.key, url: IL_IACCR_POST_URL };
  }

  return {
    kind: 'ok',
    directory: IL_IACCR_CLERKS.key,
    rows: sorted,
    counts: countsOf(sorted, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
    contentHash: parsed.contentHash,
    heldCounties: heldCounties.sort(byteOrder),
  };
}

const NON_ATTORNEY_STAFF_RE =
  /\b(?:secretary|assistant|deputy|paralegal|intern|investigator|administrator|staff|clerk)\b/iu;

function normalizeKsCountyUnit(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '') return null;
  if (/\b(?:district\s+attorney|judicial\s+district)\b/iu.test(cleaned)) {
    const m = /^([A-Za-z][A-Za-z.' -]{1,30}?)\s+County\b/iu.exec(cleaned);
    if (m?.[1]) return `${titleCasePlace(m[1])} County`;
  }
  const base = cleaned.replace(/\s+county$/iu, '').trim();
  if (!/^[A-Za-z][A-Za-z.' -]{1,30}$/u.test(base)) return null;
  return `${titleCasePlace(base)} County`;
}

/**
 * Parses Kansas KCDAA Wild Apricot `LoadMembers` JSON into County Attorney rows.
 * Excludes secretaries, assistants, and staff rows; optionally prefers a confirmed election winner
 * when multiple rows appear for one county.
 */
export function parseKsKcdaaAttorneys(
  rawBody: string,
  readOn: string,
  winnersByCounty: Readonly<Record<string, string>> = {},
): CountyDirectoryReadWithMeta {
  const parsed = parseWildApricotLoadMembers(rawBody);
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory: KS_KCDAA_ATTORNEYS.key, url: KS_KCDAA_POST_URL };
  }

  const byCounty = new Map<string, string[]>();
  const unreadLines: string[] = [];

  for (const row of parsed.rows) {
    if (
      NON_ATTORNEY_STAFF_RE.test(row.col1) ||
      NON_ATTORNEY_STAFF_RE.test(row.col2) ||
      (row.col3 !== null && NON_ATTORNEY_STAFF_RE.test(row.col3))
    ) {
      continue;
    }
    const county = normalizeKsCountyUnit(row.col1);
    if (county === null) continue;
    const rawName = words(row.col2);
    if (rawName === '') continue;
    const list = byCounty.get(county) ?? [];
    if (!list.includes(rawName)) list.push(rawName);
    byCounty.set(county, list);
  }

  const rawOut: DirectoryRow[] = [];
  const heldCounties: string[] = [];

  for (const [county, names] of byCounty.entries()) {
    let chosen: string | null = null;
    if (names.length === 1) {
      chosen = names[0] ?? null;
    } else {
      const winner = winnersByCounty[county];
      const winnerKey = winner ? personKey(winner) : null;
      if (winnerKey !== null) {
        chosen = names.find((n) => personKey(n) === winnerKey) ?? null;
      }
      if (chosen === null) {
        heldCounties.push(county);
        unreadLines.push(`${county}: multiple attorneys listed without winner match`);
        continue;
      }
    }
    if (chosen === null) continue;
    const holder = parseRosterPerson(chosen);
    if (holder === null) {
      unreadLines.push(`${county}: unreadable name`);
      continue;
    }
    rawOut.push(
      directoryRow({
        directory: KS_KCDAA_ATTORNEYS.key,
        unit: { state: 'KS', name: county, kind: 'county', county: null },
        officeTitle: 'County Attorney',
        holder,
        selection: 'elected',
        sourceUrl: KS_KCDAA_PAGE_URL,
        quote: `${county} | County Attorney | ${holder.full}`,
        readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawOut);
  const sorted = [...cleaned.rows].sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  if (sorted.length === 0) {
    return { kind: 'format', directory: KS_KCDAA_ATTORNEYS.key, url: KS_KCDAA_POST_URL };
  }

  return {
    kind: 'ok',
    directory: KS_KCDAA_ATTORNEYS.key,
    rows: sorted,
    counts: countsOf(sorted, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
    contentHash: parsed.contentHash,
    heldCounties: heldCounties.sort(byteOrder),
  };
}

async function postWildApricotDirectory(
  ctx: RunContext,
  opts: { readonly postUrl: string; readonly formId: string; readonly state: string },
): Promise<
  | { readonly kind: 'ok'; readonly body: string }
  | { readonly kind: 'error'; readonly read: DirectoryRead }
> {
  const res = await ctx.fetcher.fetch({
    url: opts.postUrl,
    class: 'adapter',
    method: 'POST',
    body: new TextEncoder().encode(`formId=${encodeURIComponent(opts.formId)}`),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    maxBytes: MAX_DIR_BYTES,
    state: opts.state,
  });
  if (res.kind !== 'ok') {
    const directory = opts.state === 'IL' ? IL_IACCR_CLERKS.key : KS_KCDAA_ATTORNEYS.key;
    if (res.kind === 'not_modified') {
      return { kind: 'error', read: { kind: 'fetch_error', directory, url: opts.postUrl } };
    }
    return { kind: 'error', read: readFailure(directory, failureOf(opts.postUrl, res)) };
  }
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) {
    const directory = opts.state === 'IL' ? IL_IACCR_CLERKS.key : KS_KCDAA_ATTORNEYS.key;
    return { kind: 'error', read: { kind: 'fetch_error', directory, url: opts.postUrl } };
  }
  return { kind: 'ok', body: Buffer.from(bytes).toString('utf8') };
}

function preserveLastGood(
  directory: string,
  previousRows: readonly DirectoryRow[] | undefined,
  previousHash: string | null | undefined,
  failure: DirectoryRead,
): CountyDirectoryReadWithMeta {
  if (previousRows !== undefined && previousRows.length > 0) {
    return {
      kind: 'ok',
      directory,
      rows: previousRows,
      counts: countsOf(previousRows, 0, 0, 1),
      refused: [],
      failed: [failure.kind],
      unreadLines: [`preserved last-good rows after ${failure.kind}`],
      contentHash: previousHash ?? null,
      changed: false,
      preservedLastGood: true,
    };
  }
  return failure;
}

/** Fetches IL IACCR County Clerks via Wild Apricot POST, with change detection and last-good preservation. */
export async function readIlIaccrClerks(
  ctx: RunContext,
  opts: {
    readonly disambiguation?: IlIaccrDisambiguation;
    readonly previousRows?: readonly DirectoryRow[];
    readonly previousHash?: string | null;
  } = {},
): Promise<CountyDirectoryReadWithMeta> {
  const fetched = await postWildApricotDirectory(ctx, {
    postUrl: IL_IACCR_POST_URL,
    formId: IL_IACCR_FORM_ID,
    state: 'IL',
  });
  if (fetched.kind !== 'ok') {
    return preserveLastGood(
      IL_IACCR_CLERKS.key,
      opts.previousRows,
      opts.previousHash,
      fetched.read,
    );
  }
  const parsed = parseIlIaccrClerks(fetched.body, ctx.today, opts.disambiguation);
  if (parsed.kind !== 'ok') {
    return preserveLastGood(IL_IACCR_CLERKS.key, opts.previousRows, opts.previousHash, parsed);
  }
  return {
    ...parsed,
    changed:
      opts.previousHash === undefined ||
      opts.previousHash === null ||
      opts.previousHash !== parsed.contentHash,
    preservedLastGood: false,
  };
}

/** Fetches KS KCDAA County Attorneys via Wild Apricot POST, with change detection and last-good preservation. */
export async function readKsKcdaaAttorneys(
  ctx: RunContext,
  opts: {
    readonly winnersByCounty?: Readonly<Record<string, string>>;
    readonly previousRows?: readonly DirectoryRow[];
    readonly previousHash?: string | null;
  } = {},
): Promise<CountyDirectoryReadWithMeta> {
  const fetched = await postWildApricotDirectory(ctx, {
    postUrl: KS_KCDAA_POST_URL,
    formId: KS_KCDAA_FORM_ID,
    state: 'KS',
  });
  if (fetched.kind !== 'ok') {
    return preserveLastGood(
      KS_KCDAA_ATTORNEYS.key,
      opts.previousRows,
      opts.previousHash,
      fetched.read,
    );
  }
  const parsed = parseKsKcdaaAttorneys(fetched.body, ctx.today, opts.winnersByCounty);
  if (parsed.kind !== 'ok') {
    return preserveLastGood(KS_KCDAA_ATTORNEYS.key, opts.previousRows, opts.previousHash, parsed);
  }
  return {
    ...parsed,
    changed:
      opts.previousHash === undefined ||
      opts.previousHash === null ||
      opts.previousHash !== parsed.contentHash,
    preservedLastGood: false,
  };
}
