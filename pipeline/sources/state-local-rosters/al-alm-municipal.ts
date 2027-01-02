// Alabama League of Municipalities public directory reader.
//
// Reads the municipal directory index and per-municipality public roster pages
// from the Alabama League of Municipalities:
// - Index: https://alm.imiscloud.com/ALALM/ALALM/About/ALM-Municipal-Directory.aspx
// - Roster: https://alm.imiscloud.com/ALALM/ALALM/About/ORGpublicProfileRoster.aspx?ID=<id>
//
// Streams all HTML responses strictly in memory (`transientStream: true`) with an opt-in
// per-run anonymous session cookie (`anonymousSession: true`) so ASP.NET ShowAll pagination
// returns all 456 Alabama municipalities instead of falling back to the 20 towns on page one.
// Keeps only Mayor and Councilmember rows, stops immediately before the stale "Legislators"
// section, skips excluded entries (Huntsville, Test Company, Fredonia, Kilpatrick), fails closed
// when fewer than 400 municipality IDs are returned, and enforces council seat caps (default 5
// under Ala. Code § 11-43-2, with verified larger-city caps).
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  selectRotatingSlice,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['al-alm-municipal'] as const;

export const AL_ALM_DIRECTORY_URL =
  'https://alm.imiscloud.com/ALALM/ALALM/About/ALM-Municipal-Directory.aspx';
export const AL_ALM_ROSTER_URL =
  'https://alm.imiscloud.com/ALALM/ALALM/About/ORGpublicProfileRoster.aspx';

/** Default statutory council seat cap for Alabama cities and towns under 12,000 (Ala. Code § 11-43-2). */
export const AL_DEFAULT_COUNCIL_CAP = 5;

/** Minimum municipality roster IDs required from ShowAll pagination before fetching profiles. */
export const AL_MIN_ROSTER_IDS = 400;

/** Default nightly rotating slice of Alabama municipality profiles. */
export const DEFAULT_AL_ALM_MAX_PROFILES = 80;

export const AL_ALM_MUNICIPAL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AL',
  name: 'Alabama League of Municipalities Public Directory',
  publisher: 'Alabama League of Municipalities',
  url: AL_ALM_DIRECTORY_URL,
  hosts: ['alm.imiscloud.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Streams the Alabama League of Municipalities index (via ShowAll postback) and per-municipality roster pages strictly in memory, keeping only elected Mayor and Councilmember rows while stopping before the Legislators section, skipping Huntsville, and holding over-capacity councils.',
};

/** Municipalities and test/unincorporated entries excluded from ALM directory parsing. */
const SKIPPED_MUNICIPALITIES: ReadonlySet<string> = new Set([
  'huntsville',
  'test company',
  'fredonia',
  'kilpatrick',
]);

/** Known Alabama municipalities with statutory or charter council sizes larger than 5. */
const LARGER_COUNCIL_CAPS: Readonly<Record<string, number>> = Object.freeze({
  alabaster: 7,
  auburn: 8,
  bessemer: 7,
  birmingham: 9,
  dothan: 6,
  florence: 6,
  gadsden: 7,
  homewood: 11,
  hoover: 7,
  madison: 7,
  mobile: 7,
  montgomery: 9,
  prattville: 7,
  selma: 8,
  tuscaloosa: 7,
});

const MAX_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|resigned|deceased|former)\b/iu;

const NON_ELECTED_TITLE_RE =
  /\b(?:clerk|treasurer|attorney|lawyer|counsel|administrator|manager|chief|police|fire\s+chief|superintendent|director|engineer|planner|inspector|judge|magistrate|recorder|secretary|finance|revenue|public\s+works|utilities|water\s+board|economic\s+development|librarian|coordinator|assistant|staff|senator|representative|legislator)\b/iu;

const SEAT_RE = /\b((?:District|Ward|Place|Position|Seat|Post)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeMunicipalityName(raw: string): string {
  return words(raw)
    .replace(/^(?:City|Town)\s+of\s+/iu, '')
    .replace(/,\s*(?:AL|Alabama)$/iu, '')
    .trim();
}

function councilCapFor(municipality: string): number {
  return LARGER_COUNCIL_CAPS[municipality.toLowerCase()] ?? AL_DEFAULT_COUNCIL_CAP;
}

export type AlmDirectoryEntry = {
  readonly id: string;
  readonly name: string | null;
};

/** Extracts unique municipality roster entries (numeric ID + list-row town name) from ALM HTML. */
export function extractAlmDirectoryEntries(html: string): readonly AlmDirectoryEntry[] {
  const $ = load(html);
  const byId = new Map<string, string | null>();
  for (const el of $('a[href*="ORGpublicProfileRoster.aspx"]').toArray()) {
    const href = $(el).attr('href') ?? '';
    const match = /\bID=(\d+)/iu.exec(href);
    const id = match?.[1];
    if (id === undefined || id === '') continue;
    const text = normalizeMunicipalityName($(el).text());
    const existing = byId.get(id);
    if (existing === undefined || (existing === null && text !== '')) {
      byId.set(id, text !== '' ? text : null);
    }
  }
  for (const match of html.matchAll(/ORGpublicProfileRoster\.aspx\?[^"'<>]*\bID=(\d+)/giu)) {
    const id = match[1];
    if (id !== undefined && id !== '' && !byId.has(id)) {
      byId.set(id, null);
    }
  }
  return [...byId.entries()]
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([id, name]) => ({ id, name }));
}

/** True when an ALM response redirected to or rendered an account sign-in gate. */
export function isAlmSignInPage(html: string): boolean {
  if (extractAlmRosterIds(html).length > 0) return false;
  return /<input\b[^>]*type=["']?password["']?/iu.test(html);
}

/** Extracts ASP.NET hidden fields, all form fields (including selects), and the ShowAll target. */
export function parseAlmIndexForm(html: string): {
  readonly hiddenFields: Readonly<Record<string, string>>;
  readonly formFields: Readonly<Record<string, string>>;
  readonly showAllTarget: string | null;
  readonly rosterIds: readonly string[];
  readonly entries: readonly AlmDirectoryEntry[];
} {
  const $ = load(html);
  const hiddenFields: Record<string, string> = {};
  const formFields: Record<string, string> = {};

  for (const el of $('input[name]').toArray()) {
    const name = $(el).attr('name');
    if (!name) continue;
    const type = ($(el).attr('type') ?? 'text').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'image' || type === 'reset') continue;
    if ((type === 'checkbox' || type === 'radio') && $(el).attr('checked') === undefined) {
      continue;
    }
    const value = $(el).attr('value') ?? '';
    formFields[name] = value;
    if (type === 'hidden') {
      hiddenFields[name] = value;
    }
  }

  for (const el of $('select[name]').toArray()) {
    const name = $(el).attr('name');
    if (!name) continue;
    const selected = $(el).find('option[selected]').first();
    // A list box with nothing chosen is not sent by a browser. Sending its first option would
    // filter the directory down to one town.
    const listBox = $(el).attr('multiple') !== undefined || Number($(el).attr('size') ?? '1') > 1;
    if (selected.length === 0 && listBox) continue;
    const chosen = selected.length > 0 ? selected : $(el).find('option').first();
    formFields[name] = chosen.attr('value') ?? words(chosen.text());
  }

  for (const el of $('textarea[name]').toArray()) {
    const name = $(el).attr('name');
    if (!name) continue;
    formFields[name] = $(el).text();
  }

  let showAllTarget: string | null = null;
  for (const el of $(
    'a[href*="__doPostBack"], input[name*="ShowAll"], a[id*="ShowAll"]',
  ).toArray()) {
    const href = $(el).attr('href') ?? '';
    const text = words($(el).text()).toLowerCase();
    const id = ($(el).attr('id') ?? '').toLowerCase();
    const name = $(el).attr('name') ?? '';
    if (
      /show\s*all/iu.test(text) ||
      id.includes('showall') ||
      href.toLowerCase().includes('showall') ||
      name.toLowerCase().includes('showall')
    ) {
      const m = /__doPostBack\('([^']+)'/u.exec(href);
      if (m !== null) {
        showAllTarget = m[1] ?? null;
        break;
      }
      if (name !== '') {
        showAllTarget = name;
        break;
      }
    }
  }

  const entries = extractAlmDirectoryEntries(html);
  return {
    hiddenFields,
    formFields,
    showAllTarget,
    rosterIds: entries.map((entry) => entry.id),
    entries,
  };
}

/** Extracts unique numeric municipality roster IDs from an ALM directory HTML page. */
export function extractAlmRosterIds(html: string): readonly string[] {
  const ids = new Set<string>();
  for (const match of html.matchAll(/ORGpublicProfileRoster\.aspx\?[^"'<>]*\bID=(\d+)/giu)) {
    const id = match[1];
    if (id !== undefined && id !== '') ids.add(id);
  }
  return [...ids].sort((a, b) => Number(a) - Number(b));
}

function normalizeCountyCandidate(raw: string): string | null {
  const candidate = words(raw.replace(/\s+County$/iu, ''));
  if (
    candidate === '' ||
    candidate.length > 30 ||
    /\d/u.test(candidate) ||
    !/^[A-Z][A-Za-z.\s'-]+$/u.test(candidate)
  ) {
    return null;
  }
  return candidate;
}

function extractAlmCounty($: CheerioAPI): string | null {
  // Prefer explicit field under the "County" label (iMIS panel fields, definition lists, or tables).
  for (const el of $('label, dt, th, .PanelFieldLeft, span, div').toArray()) {
    const labelText = words($(el).text());
    if (!/^County\s*:?$/iu.test(labelText)) continue;
    const nextText = words($(el).next().text());
    const fromNext = normalizeCountyCandidate(nextText);
    if (fromNext !== null) return fromNext;
  }

  const countyMatch =
    /\bCounty\s*:\s*([A-Z][A-Za-z.\s'-]{1,30}?)(?:\s+County)?(?:\s*\||$|\n)/u.exec(words($.text()));
  if (countyMatch !== null) {
    return normalizeCountyCandidate(countyMatch[1] ?? '');
  }
  return null;
}

function classifyAlmTitle(rawTitle: string): {
  readonly kind: 'mayor' | 'council';
  readonly role: string | null;
  readonly seat: string | null;
} | null {
  const title = words(rawTitle);
  if (title === '' || NON_ELECTED_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch !== null ? words(seatMatch[1] ?? '') : null;

  if (/\bMayor\s+Pro\s+Tem\b/iu.test(title)) {
    return { kind: 'council', role: 'Mayor Pro Tem', seat };
  }
  if (/\bMayor\b/iu.test(title) && !/\b(?:Vice|Deputy|Acting|Assistant)\b/iu.test(title)) {
    return { kind: 'mayor', role: null, seat: null };
  }
  if (/\bCouncil\s*President(?:\s+Pro\s+Tem)?\b/iu.test(title)) {
    const role = /\bPro\s+Tem\b/iu.test(title) ? 'Council President Pro Tem' : 'Council President';
    return { kind: 'council', role, seat };
  }
  if (
    /\b(?:Council\s*Member|Councilman|Councilwoman|Councilperson|Councilor|Alderman|Alderwoman)\b/iu.test(
      title,
    )
  ) {
    return { kind: 'council', role: null, seat };
  }
  return null;
}

/**
 * Parses one ALM municipality roster page (`ORGpublicProfileRoster.aspx?ID=<id>`).
 * Stops strictly before any "Legislators" section, keeps only Mayor and Councilmember rows,
 * skips Huntsville, and enforces mayor (<= 1) and council seat caps.
 */
export function parseAlmProfileRosterHtml(
  html: string,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    /** Municipality name from the directory index row; preferred over the roster page heading. */
    readonly municipalityName?: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;

  // Truncate HTML strictly before any stale Legislators heading/section.
  const legIndex = html.search(
    /<(?:h[1-6]|div|span|th|td|caption|p|strong|b)[^>]*>\s*(?:State\s+)?Legislators\b/iu,
  );
  const activeHtml = legIndex >= 0 ? html.slice(0, legIndex) : html;
  const $ = load(activeHtml);

  const fromList =
    opts.municipalityName !== undefined ? normalizeMunicipalityName(opts.municipalityName) : '';
  const rawHeading =
    fromList !== ''
      ? fromList
      : words(
          $('h1, h2, .OrgName, [id*="OrgName"], [id*="CityName"], [id*="Municipality"]')
            .first()
            .text(),
        ) || words($('title').first().text().split('|')[0] ?? '');
  const municipality = normalizeMunicipalityName(rawHeading);
  if (municipality === '') return null;

  if (SKIPPED_MUNICIPALITIES.has(municipality.toLowerCase())) {
    return { rows: [], unread: [] };
  }

  const county = extractAlmCounty($);

  const mayors = new Map<string, { readonly name: string; readonly row: DirectoryRow }>();
  const council = new Map<string, { readonly name: string; readonly row: DirectoryRow }>();
  const unread: string[] = [];

  const rows = $('table tr').toArray();
  for (const tr of rows) {
    const rowEl = $(tr);
    const rowText = words(rowEl.text());
    if (/^(?:State\s+)?Legislators\b/iu.test(rowText)) break;

    const cells = rowEl
      .find('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length < 2) continue;

    // ALM tables typically print Title/Position in col 0 and Name in col 1 (or Name in col 0 and Title in col 1).
    let rawTitle = cells[0] ?? '';
    let rawName = cells[1] ?? '';
    let classified = classifyAlmTitle(rawTitle);
    if (classified === null) {
      classified = classifyAlmTitle(cells[1] ?? '');
      if (classified !== null) {
        rawTitle = cells[1] ?? '';
        rawName = cells[0] ?? '';
      }
    }
    if (classified === null) continue;

    // Strip honorific prefixes like "Hon." or "Mayor " from the name cell.
    const cleanNameText = words(
      rawName.replace(
        /^(?:Hon\.?|Honorable|Mayor|Councilmember|Council\s+Member|Dr\.?|Mr\.?|Ms\.?|Mrs\.?)\s+/iu,
        '',
      ),
    );
    if (cleanNameText === '' || BLOCKED_NAME_RE.test(cleanNameText)) {
      unread.push(`AL ${municipality}: skipped placeholder ${rawTitle}`);
      continue;
    }

    const holder = holderName(cleanNameText);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanNameText, holder)
    ) {
      unread.push(`AL ${municipality}: unparsed ${rawTitle} name`);
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const row = directoryRow({
      directory: AL_ALM_MUNICIPAL.key,
      unit: {
        state: 'AL',
        name: municipality,
        kind: 'municipality',
        county,
      },
      officeTitle: classified.kind === 'mayor' ? 'Mayor' : 'Council Member',
      bodyName: classified.kind === 'mayor' ? null : 'City Council',
      seat: classified.seat,
      holder,
      role: classified.role,
      selection: 'elected',
      sourceUrl: opts.sourceUrl,
      quote: words(`${municipality} | ${rawTitle} | ${holder.full}`),
      readOn: opts.readOn,
    });

    if (classified.kind === 'mayor') {
      if (!mayors.has(personId)) mayors.set(personId, { name: holder.full, row });
    } else if (!council.has(personId)) {
      council.set(personId, { name: holder.full, row });
    }
  }

  const out: DirectoryRow[] = [];

  if (mayors.size === 1) {
    for (const m of mayors.values()) out.push(m.row);
  } else if (mayors.size > 1) {
    unread.push(`AL ${municipality}: held multiple mayors (${String(mayors.size)})`);
  }

  const cap = councilCapFor(municipality);
  if (council.size > 0 && council.size <= cap) {
    const sortedCouncil = [...council.values()].sort((a, b) => byteOrder(a.name, b.name));
    for (const c of sortedCouncil) out.push(c.row);
  } else if (council.size > cap) {
    unread.push(
      `AL ${municipality}: held oversized council (${String(council.size)} > ${String(cap)})`,
    );
  }

  return { rows: out, unread };
}

type StreamHtmlOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly html: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamHtml(
  ctx: RunContext,
  url: string,
  formBody?: string,
): Promise<StreamHtmlOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'AL',
      maxBytes: MAX_BYTES,
      transientStream: true,
      anonymousSession: true,
      ...(formBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(formBody, 'utf8'),
          }
        : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, html: Buffer.concat(chunks).toString('utf8') };
}

export type AlAlmMergeRow =
  | Pick<DirectoryRow, 'sourceUrl' | 'unit'>
  | { readonly source_url: string; readonly unit_name: string };

function alAlmRowKey(row: AlAlmMergeRow): string {
  const url = 'sourceUrl' in row ? row.sourceUrl : row.source_url;
  const idMatch = /\bID=(\d+)/iu.exec(url);
  if (idMatch?.[1] !== undefined) return `id:${idMatch[1]}`;
  const unitName = 'unit' in row ? row.unit.name : row.unit_name;
  return `unit:${words(unitName).toLowerCase()}`;
}

/**
 * Merges freshly fetched Alabama League of Municipalities slice rows into previously stored rows:
 * replaces only municipalities updated in `freshRows` and preserves all stored rows for unvisited
 * municipalities so rotating slices never drop officeholders.
 */
export function mergeAlAlmRows<T extends AlAlmMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedKeys?: ReadonlySet<string>,
): T[] {
  const replaced = new Set<string>(replacedKeys ?? []);
  for (const row of freshRows) {
    replaced.add(alAlmRowKey(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replaced.has(alAlmRowKey(row))) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

export type AlAlmOptions = {
  /** Optional cap on profile fetches for incremental or test runs. */
  readonly maxProfiles?: number;
  /** When true, selects a deterministic daily rotating slice of `maxProfiles` (default 80). */
  readonly rotateByDay?: boolean;
  /** Optional previously stored rows to merge with tonight's slice so unvisited towns stay intact. */
  readonly priorRows?: readonly DirectoryRow[];
  /** Minimum municipality IDs required before reading profiles (defaults to AL_MIN_ROSTER_IDS = 400). */
  readonly minRosterIds?: number;
};

/**
 * Streams the Alabama League of Municipalities index (posting ShowAll with its per-run anonymous
 * session cookie and all form/select fields) and reads each municipality roster page strictly in
 * memory. Fails closed if fewer than `AL_MIN_ROSTER_IDS` (400) municipality IDs come back.
 */
export async function readAlAlmMunicipal(
  ctx: RunContext,
  options: AlAlmOptions = {},
): Promise<DirectoryRead> {
  const directory = AL_ALM_MUNICIPAL.key;

  const indexRes = await streamHtml(ctx, AL_ALM_DIRECTORY_URL);
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  let documents = 1;
  const parsedIndex = parseAlmIndexForm(indexRes.html);
  let entries = parsedIndex.entries;

  if (parsedIndex.showAllTarget !== null && parsedIndex.hiddenFields['__VIEWSTATE']) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(parsedIndex.formFields)) {
      params.set(key, value);
    }
    params.set('__EVENTTARGET', parsedIndex.showAllTarget);
    params.set('__EVENTARGUMENT', '');
    const allRes = await streamHtml(ctx, AL_ALM_DIRECTORY_URL, params.toString());
    if (allRes.kind === 'refused') return readFailure(directory, allRes);
    if (allRes.kind === 'deferred') return { kind: 'deferred', directory };
    if (allRes.kind === 'ok') {
      documents += 1;
      if (isAlmSignInPage(allRes.html)) {
        ctx.log.warn('al_alm.session_signin_redirect', { directory });
        return { kind: 'format', directory, url: AL_ALM_DIRECTORY_URL };
      }
      const expanded = extractAlmDirectoryEntries(allRes.html);
      if (expanded.length > 0) entries = expanded;
    }
  }

  const minRosterIds = options.minRosterIds ?? AL_MIN_ROSTER_IDS;
  if (entries.length < minRosterIds) {
    ctx.log.warn('al_alm.roster_ids_below_threshold', {
      found: entries.length,
      minimum: minRosterIds,
    });
    return { kind: 'format', directory, url: AL_ALM_DIRECTORY_URL };
  }

  const activeEntries = entries.filter(
    (entry) => entry.name === null || !SKIPPED_MUNICIPALITIES.has(entry.name.toLowerCase()),
  );
  const targetEntries =
    options.rotateByDay === true
      ? selectRotatingSlice(
          activeEntries,
          options.maxProfiles ?? DEFAULT_AL_ALM_MAX_PROFILES,
          ctx.today,
        )
      : options.maxProfiles !== undefined
        ? activeEntries.slice(0, options.maxProfiles)
        : activeEntries;
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const entry of targetEntries) {
    const profileUrl = `${AL_ALM_ROSTER_URL}?ID=${entry.id}`;
    const res = await streamHtml(ctx, profileUrl);
    if (res.kind === 'refused') {
      refused.push(profileUrl);
      break;
    }
    if (res.kind === 'deferred') break;
    if (res.kind === 'fetch_error') {
      failed.push(profileUrl);
      continue;
    }
    documents += 1;

    const parsed = parseAlmProfileRosterHtml(res.html, {
      sourceUrl: profileUrl,
      readOn: ctx.today,
      ...(entry.name !== null ? { municipalityName: entry.name } : {}),
    });
    if (parsed === null) {
      failed.push(profileUrl);
      continue;
    }
    rawRows.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  const mergedRows =
    options.priorRows !== undefined && options.priorRows.length > 0
      ? mergeAlAlmRows(options.priorRows, rawRows)
      : rawRows;
  const cleaned = cleanRows(mergedRows);
  if (cleaned.rows.length === 0) {
    return refused.length > 0
      ? { kind: 'refused', directory, url: refused[0] ?? AL_ALM_DIRECTORY_URL, status: 403 }
      : { kind: 'format', directory, url: AL_ALM_DIRECTORY_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
