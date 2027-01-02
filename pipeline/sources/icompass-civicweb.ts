// iCompass CivicWeb portal parser (`/Portal/MeetingTypeList.aspx` and `/portal/members.aspx?id=N`).
//
// Safety rules:
// - Never request `/portal/members.aspx` without a numeric `id` (triggers a sign-in gate).
// - Verify the meeting-type title names the governing body (council, commission, board of
//   supervisors/trustees) and NOT an advisory/zoning appeals board (even when `id=10`).
// - Enforce a 60-day liveness check on the portal's most recent meeting date so dead/abandoned
//   portals are held rather than publishing stale rosters.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import {
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  loadDiscoveredMeetingPortals,
  loadDiscoveredMeetingPortalsSync,
  type DiscoveredMeetingPortal,
} from '../lib/exa-discovered.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  selectRotatingSlice,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow, DirectoryUnit } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['icompass-civicweb'] as const;
export const ICOMPASS_CIVICWEB_KEY = 'icompass-civicweb';
export const CIVICWEB_MAX_STALE_DAYS = 60;
/** Safe per-state nightly slice cap so CivicWeb roster reads stay well within job budgets. */
export const DEFAULT_CIVICWEB_MAX_PORTALS = 12;
const DEFAULT_CIVICWEB_MAX_BODIES_PER_PORTAL = 3;
const MAX_CIVICWEB_HTML_BYTES = 5_000_000;

const IsoDateSchema = z.iso.date();

const GOVERNING_TYPE_RE =
  /\b(?:(?:city|town|village|borough|township|county|common|municipal|district)\s+(?:council|commission|board|legislature)|board\s+of\s+(?:supervisors|commissioners|trustees|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|education|directors)|select\s?board|fiscal\s+court|police\s+jury)\b/iu;

const EXCLUDED_TYPE_RE =
  /\b(?:zoning|planning|appeals?|adjustment|historic(?:al)?|preservation|parks?|recreation|library|housing|advisory|arts?|ethics|youth|senior|tourism|economic|redevelopment|airport|cemetery|design\s+review|civil\s+service|pension|retirement|water\s+authority|housing\s+authority)\b/iu;

const SIGN_IN_RE =
  /\b(?:sign\s+in|log\s+in|forgot\s+your\s+password|enter\s+your\s+credentials)\b/iu;

const STAFF_TITLE_RE =
  /\b(?:clerk|manager|administrator|attorney|counsel|solicitor|assistant|staff|recording\s+secretary|coordinator|engineer|planner|chief|superintendent|director\s+of|liaison|student|youth|non[- ]?voting|ex[- ]?officio)\b/iu;

const SEAT_RE =
  /\b((?:District|Ward|Seat|Position|Precinct|Zone|Area|Division)\s*(?:#|No\.?\s*)?[0-9A-Za-z]+|At[- ]Large)\b/iu;

export type CivicWebMeetingTypeEntry = {
  readonly id: number;
  readonly title: string;
  readonly membersUrl: string;
  readonly isGoverningBody: boolean;
  readonly lastMeetingDate: string | null;
};

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
});

function parseDateInText(text: string): string | null {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }

  const named =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/i.exec(
      text,
    );
  if (named?.[1] !== undefined && named[2] !== undefined && named[3] !== undefined) {
    const month = MONTHS[named[1].slice(0, 3).toLowerCase()];
    if (month !== undefined) {
      return `${named[3]}-${month}-${String(Number(named[2])).padStart(2, '0')}`;
    }
  }

  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(text);
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    return `${slash[3]}-${String(Number(slash[1])).padStart(2, '0')}-${String(Number(slash[2])).padStart(2, '0')}`;
  }
  return null;
}

/** True when `lastMeetingDate` is within `maxStaleDays` (default 60) of `readOn`. */
export function isCivicWebPortalActive(
  lastMeetingDate: string | null,
  readOn: string,
  maxStaleDays = CIVICWEB_MAX_STALE_DAYS,
): boolean {
  if (lastMeetingDate === null) return false;
  if (
    !IsoDateSchema.safeParse(lastMeetingDate).success ||
    !IsoDateSchema.safeParse(readOn).success
  ) {
    return false;
  }
  const lastMs = Date.parse(`${lastMeetingDate}T00:00:00Z`);
  const readMs = Date.parse(`${readOn}T00:00:00Z`);
  if (!Number.isFinite(lastMs) || !Number.isFinite(readMs)) return false;
  const diffDays = (readMs - lastMs) / 86_400_000;
  return diffDays <= maxStaleDays;
}

/**
 * Parses an iCompass CivicWeb `/Portal/MeetingTypeList.aspx` HTML page and extracts meeting types
 * that expose a valid numeric `members.aspx?id=<N>` link. Filters out advisory/zoning boards
 * even when they occupy `id=10`.
 */
export function parseCivicWebMeetingTypeList(
  html: string,
  portalBaseUrl: string,
): readonly CivicWebMeetingTypeEntry[] {
  const $ = load(html);
  const out: CivicWebMeetingTypeEntry[] = [];
  const seenIds = new Set<number>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const idMatch = /members\.aspx\?(?:[^#]*&)?id=(\d+)/i.exec(href);
    if (idMatch === null) return;
    const id = Number(idMatch[1]);
    if (!Number.isSafeInteger(id) || id <= 0 || seenIds.has(id)) return;

    const container = $(el).closest('tr, li, .meeting-type-item, .panel, div');
    const heading =
      words(
        container.find('h1, h2, h3, h4, .meeting-type-name, .title, td:first-child').first().text(),
      ) ||
      words($(el).attr('title') ?? '') ||
      words($(el).text());
    const containerText = words(container.text());
    const title = heading !== '' ? heading : `Body ${String(id)}`;

    let membersUrl: string;
    try {
      const resolved = new URL(href, portalBaseUrl);
      resolved.protocol = 'https:';
      membersUrl = resolved.href;
    } catch {
      return;
    }

    const isGoverningBody = !EXCLUDED_TYPE_RE.test(title) && GOVERNING_TYPE_RE.test(title);
    const lastMeetingDate = parseDateInText(containerText);

    seenIds.add(id);
    out.push({
      id,
      title,
      membersUrl,
      isGoverningBody,
      lastMeetingDate,
    });
  });

  return out;
}

export type CivicWebMembersParseResult = {
  readonly kind: 'ok' | 'sign_in_required' | 'stale_portal' | 'excluded_board';
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

/**
 * Parses an iCompass CivicWeb `/portal/members.aspx?id=<N>` HTML page into `DirectoryRow` records.
 * Stops immediately on sign-in pages, non-governing boards, or stale portals whose last meeting
 * is older than 60 days.
 */
export function parseCivicWebMembersHtml(
  html: string,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly unit: DirectoryUnit;
    readonly bodyTitle: string;
    readonly lastMeetingDate: string | null;
    readonly maxStaleDays?: number;
  },
): CivicWebMembersParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    throw new Error(`Invalid readOn date: ${opts.readOn}`);
  }
  if (!/[?&]id=\d+/i.test(opts.sourceUrl)) {
    return { kind: 'sign_in_required', rows: [], droppedContact: 0 };
  }
  if (EXCLUDED_TYPE_RE.test(opts.bodyTitle) || !GOVERNING_TYPE_RE.test(opts.bodyTitle)) {
    return { kind: 'excluded_board', rows: [], droppedContact: 0 };
  }
  if (!isCivicWebPortalActive(opts.lastMeetingDate, opts.readOn, opts.maxStaleDays)) {
    return { kind: 'stale_portal', rows: [], droppedContact: 0 };
  }

  const $ = load(html);
  const pageText = words($('body').text());
  if (SIGN_IN_RE.test(pageText) && $('input[type="password"]').length > 0) {
    return { kind: 'sign_in_required', rows: [], droppedContact: 0 };
  }

  $(
    'script, style, noscript, a[href^="mailto:"], a[href^="tel:"], .email, .phone, .address',
  ).remove();

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const candidates = $(
    '.member-card, .member-item, .list-group-item, table tbody tr, .member-row',
  ).toArray();

  for (const node of candidates) {
    const $node = $(node);
    const nameText =
      words($node.find('.member-name, .name, h3, h4, td:first-child').first().text()) || '';
    const titleText =
      words($node.find('.member-title, .title, .role, td:nth-child(2)').first().text()) || '';
    if (nameText === '' || looksPersonal(nameText)) continue;
    if (titleText !== '' && STAFF_TITLE_RE.test(titleText)) continue;

    const cleanName = nameText
      .replace(
        /^(?:Hon\.?|Honorable|Mayor|Council(?:member|or|lor)|Commissioner|Trustee|Supervisor)\s+/iu,
        '',
      )
      .trim();
    const holder = holderName(cleanName);
    if (holder === null || holder.first === null || holder.last === null) continue;

    const safeTitle = titleText !== '' && !looksPersonal(titleText) ? titleText : null;
    const seat = safeTitle !== null ? (SEAT_RE.exec(safeTitle)?.[1] ?? null) : null;
    const isMayor = safeTitle !== null && /^mayor$/i.test(safeTitle);

    const dedupeKey = `${holder.full.toLowerCase()}|${(seat ?? '').toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rawRows.push(
      directoryRow({
        directory: ICOMPASS_CIVICWEB_KEY,
        unit: opts.unit,
        officeTitle: isMayor ? 'Mayor' : null,
        bodyName: isMayor ? null : words(opts.bodyTitle),
        seat,
        holder,
        role: isMayor ? null : safeTitle,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: [holder.full, safeTitle, opts.bodyTitle].filter(Boolean).join(' | '),
        readOn: opts.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    kind: 'ok',
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

export type DiscoveredCivicWebHost = {
  readonly host: string;
  readonly state: string | null;
  readonly origin: string;
  readonly meetingTypeListUrl: string;
  readonly meetingsServiceUrl: string;
  readonly seedUrls: readonly string[];
};

/** Confirmed non-U.S. (Canadian) CivicWeb hosts excluded from U.S. civic sweeps. */
const EXCLUDED_NON_US_CIVICWEB_HOSTS: ReadonlySet<string> = new Set([
  'plympton-wyoming.civicweb.net',
  'warwicktownship.civicweb.net',
  'warwick-on.civicweb.net',
  'cornwall-on.civicweb.net',
  'chester-ns.civicweb.net',
]);

function extractDiscoveredCivicWebHosts(
  entries: readonly DiscoveredMeetingPortal[],
  excludedHosts?: ReadonlySet<string>,
): readonly DiscoveredCivicWebHost[] {
  const byHost = new Map<string, { state: string | null; seedUrls: Set<string> }>();
  for (const entry of entries) {
    if (entry.platform !== 'civicweb') continue;
    if (!isOfficialDiscoveredEntry(entry)) continue;
    const host = entry.host.toLowerCase();
    if (
      !host.endsWith('.civicweb.net') ||
      host.endsWith('.ca') ||
      EXCLUDED_NON_US_CIVICWEB_HOSTS.has(host) ||
      excludedHosts?.has(host) === true ||
      isForbiddenDiscoveredHost(host)
    ) {
      continue;
    }
    let rec = byHost.get(host);
    if (rec === undefined) {
      rec = { state: entry.state, seedUrls: new Set<string>() };
      byHost.set(host, rec);
    }
    rec.seedUrls.add(entry.url);
  }
  return [...byHost.entries()]
    .map(([host, rec]): DiscoveredCivicWebHost => {
      const origin = `https://${host}`;
      return {
        host,
        state: rec.state,
        origin,
        meetingTypeListUrl: `${origin}/Portal/MeetingTypeList.aspx`,
        meetingsServiceUrl: `${origin}/Services/MeetingsService.svc/meetings`,
        seedUrls: [...rec.seedUrls].sort(),
      };
    })
    .sort((a, b) => a.host.localeCompare(b.host));
}

/**
 * Loads verified U.S. CivicWeb portal hosts from `data/discovered/exa-vendor-mirrors-and-portals.json`
 * (excluding non-U.S./Canadian, non-official, and forbidden hosts), normalized to their
 * `/Portal/MeetingTypeList.aspx` and `/Services/MeetingsService.svc/meetings` endpoints.
 */
export function loadDiscoveredCivicWebHostsSync(
  opts: { readonly dir?: string; readonly excludedHosts?: ReadonlySet<string> } = {},
): readonly DiscoveredCivicWebHost[] {
  return extractDiscoveredCivicWebHosts(
    loadDiscoveredMeetingPortalsSync(opts.dir),
    opts.excludedHosts,
  );
}

/** Async variant of `loadDiscoveredCivicWebHostsSync`. */
export async function loadDiscoveredCivicWebHosts(
  opts: { readonly dir?: string; readonly excludedHosts?: ReadonlySet<string> } = {},
): Promise<readonly DiscoveredCivicWebHost[]> {
  return extractDiscoveredCivicWebHosts(
    await loadDiscoveredMeetingPortals(opts.dir),
    opts.excludedHosts,
  );
}

const US_STATE_FULL_COMPACT: Readonly<Record<string, string>> = Object.freeze({
  AL: 'alabama',
  AK: 'alaska',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'districtofcolumbia',
  FL: 'florida',
  GA: 'georgia',
  HI: 'hawaii',
  ID: 'idaho',
  IL: 'illinois',
  IN: 'indiana',
  IA: 'iowa',
  KS: 'kansas',
  KY: 'kentucky',
  LA: 'louisiana',
  ME: 'maine',
  MD: 'maryland',
  MA: 'massachusetts',
  MI: 'michigan',
  MN: 'minnesota',
  MS: 'mississippi',
  MO: 'missouri',
  MT: 'montana',
  NE: 'nebraska',
  NV: 'nevada',
  NH: 'newhampshire',
  NJ: 'newjersey',
  NM: 'newmexico',
  NY: 'newyork',
  NC: 'northcarolina',
  ND: 'northdakota',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  RI: 'rhodeisland',
  SC: 'southcarolina',
  SD: 'southdakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VA: 'virginia',
  WA: 'washington',
  WV: 'westvirginia',
  WI: 'wisconsin',
  WY: 'wyoming',
});

export type CivicWebStateUnit = {
  readonly source_key: string;
  readonly state: string;
  readonly name: string;
  readonly kind: DirectoryUnit['kind'];
  readonly website?: string | null;
};

export type MatchedCivicWebHost = {
  readonly portal: DiscoveredCivicWebHost;
  readonly unit: CivicWebStateUnit;
};

function civicWebSubdomain(host: string): string | null {
  const lower = host.trim().toLowerCase();
  if (!lower.endsWith('.civicweb.net')) return null;
  const sub = lower.slice(0, -'.civicweb.net'.length);
  return sub !== '' && !sub.includes('.') ? sub : null;
}

function normalizedWebsiteHost(website: string | null | undefined): string | null {
  if (website === null || website === undefined || website.trim() === '') return null;
  try {
    return new URL(website).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
}

function compactPlaceBase(name: string): string {
  return name
    .toLowerCase()
    .replace(
      /\b(?:charter\s+township|civil\s+township|city\s+and\s+borough|census\s+area|township|village|borough|county|parish|municipality|city|town|of|the)\b/gu,
      ' ',
    )
    .replace(/[^a-z0-9]+/gu, '');
}

function unitCivicWebTokens(unit: CivicWebStateUnit): {
  readonly stateQualified: readonly string[];
  readonly plain: readonly string[];
  readonly baseLen: number;
} {
  const st = unit.state.toLowerCase();
  const stFull = US_STATE_FULL_COMPACT[unit.state.toUpperCase()] ?? '';
  const base = compactPlaceBase(unit.name);
  if (base.length < 4) {
    return { stateQualified: [], plain: [], baseLen: base.length };
  }

  const stateQualified = new Set<string>();
  const plain = new Set<string>();
  const addStateForms = (prefix: string) => {
    stateQualified.add(`${prefix}${st}`);
    stateQualified.add(`${prefix}-${st}`);
    if (stFull !== '') {
      stateQualified.add(`${prefix}${stFull}`);
      stateQualified.add(`${prefix}-${stFull}`);
    }
  };

  if (unit.kind === 'county') {
    plain.add(`${base}county`);
    addStateForms(`${base}county`);
    addStateForms(`co${base}`);
    addStateForms(`${base}co`);
    if (base.length >= 5) {
      addStateForms(base);
    }
  } else if (unit.kind === 'township') {
    plain.add(`${base}township`);
    plain.add(`${base}twp`);
    plain.add(`townshipof${base}`);
    addStateForms(`${base}township`);
    addStateForms(`${base}twp`);
    addStateForms(`townshipof${base}`);
  } else if (unit.kind === 'city') {
    plain.add(base);
    plain.add(`cityof${base}`);
    plain.add(`townof${base}`);
    plain.add(`villageof${base}`);
    plain.add(`boroughof${base}`);
    plain.add(`${base}city`);
    plain.add(`${base}gov`);
    addStateForms(base);
    addStateForms(`cityof${base}`);
    addStateForms(`ci${base}`);
    addStateForms(`townof${base}`);
    addStateForms(`villageof${base}`);
    addStateForms(`boroughof${base}`);
    addStateForms(`${base}city`);
  }

  return {
    stateQualified: [...stateQualified],
    plain: [...plain],
    baseLen: base.length,
  };
}

/**
 * Unambiguously matches discovered U.S. CivicWeb hosts to Census-PID units in `state`.
 * Accepts only 1-to-1 matches:
 * 1. Exact official website host match (`unit.website` points directly to the CivicWeb host),
 * 2. State-qualified subdomain token match (embedding `state` or its full name, e.g. `coventryri`,
 *    `bellairetx`, `newtonkansas`), requiring base length >= 5 when the discovered entry carried a
 *    different state tag, or
 * 3. Plain kind-consistent subdomain token match strictly when `portal.state === state`.
 * Ambiguous multi-unit names and cross-state conflicts are always rejected.
 */
export function matchDiscoveredCivicWebHostsToUnits(
  state: string,
  units: readonly CivicWebStateUnit[],
  discoveredHosts: readonly DiscoveredCivicWebHost[],
): readonly MatchedCivicWebHost[] {
  const upperState = state.trim().toUpperCase();
  const byWebsiteHost = new Map<string, CivicWebStateUnit[]>();
  const byStateQualified = new Map<string, { unit: CivicWebStateUnit; baseLen: number }[]>();
  const byPlain = new Map<string, CivicWebStateUnit[]>();

  for (const unit of units) {
    if (unit.state !== upperState) continue;
    if (!/^census:\d{6}$/u.test(unit.source_key)) continue;

    const webHost = normalizedWebsiteHost(unit.website);
    if (webHost !== null && webHost.endsWith('.civicweb.net')) {
      const list = byWebsiteHost.get(webHost) ?? [];
      list.push(unit);
      byWebsiteHost.set(webHost, list);
    }

    const tokens = unitCivicWebTokens(unit);
    for (const token of tokens.stateQualified) {
      const list = byStateQualified.get(token) ?? [];
      list.push({ unit, baseLen: tokens.baseLen });
      byStateQualified.set(token, list);
    }
    for (const token of tokens.plain) {
      const list = byPlain.get(token) ?? [];
      list.push(unit);
      byPlain.set(token, list);
    }
  }

  const matched: MatchedCivicWebHost[] = [];
  const usedUnits = new Set<string>();
  const usedHosts = new Set<string>();

  for (const portal of discoveredHosts) {
    if (usedHosts.has(portal.host)) continue;
    const sub = civicWebSubdomain(portal.host);
    if (sub === null) continue;
    const subCompact = sub.replace(/[^a-z0-9-]+/gu, '');

    let unit: CivicWebStateUnit | null = null;

    // 1. Direct website host match.
    const webCandidates = byWebsiteHost.get(portal.host);
    if (webCandidates !== undefined && webCandidates.length === 1) {
      unit = webCandidates[0] ?? null;
    }

    // 2. State-qualified subdomain match. When the discovered portal carried a different state
    // tag, require an explicit cross-state marker (full state name, hyphenated postal suffix, or
    // explicit municipal/county kind word) so bare place names like "calistoga" never match "GA".
    if (unit === null) {
      const sqCandidates = byStateQualified.get(subCompact);
      if (sqCandidates !== undefined && sqCandidates.length === 1) {
        const candidate = sqCandidates[0];
        const stLower = upperState.toLowerCase();
        const stFull = US_STATE_FULL_COMPACT[upperState] ?? '';
        const explicitCrossStateMarker =
          (stFull !== '' && subCompact.endsWith(stFull)) ||
          subCompact.endsWith(`-${stLower}`) ||
          /(?:^cityof|^townof|^villageof|^boroughof|county|city|township|twp)/u.test(subCompact);
        if (candidate !== undefined && (portal.state === upperState || explicitCrossStateMarker)) {
          unit = candidate.unit;
        }
      }
    }

    // 3. Plain subdomain match strictly within the same state.
    if (unit === null && portal.state === upperState) {
      const plainCandidates = byPlain.get(subCompact);
      if (plainCandidates !== undefined && plainCandidates.length === 1) {
        unit = plainCandidates[0] ?? null;
      }
    }

    if (unit === null || usedUnits.has(unit.source_key)) continue;
    usedUnits.add(unit.source_key);
    usedHosts.add(portal.host);
    matched.push({ portal, unit });
  }

  return matched.sort((a, b) => a.portal.host.localeCompare(b.portal.host));
}

async function fetchCivicWebHtml(
  ctx: RunContext,
  url: string,
  state: string,
): Promise<
  | { readonly kind: 'ok'; readonly html: string }
  | { readonly kind: 'refused'; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'failed' }
> {
  const result = await ctx.fetcher.fetch({
    url,
    class: 'adapter',
    state,
    maxBytes: MAX_CIVICWEB_HTML_BYTES,
    headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
  });
  if (result.kind === 'ok') {
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    if (bytes === null) return { kind: 'failed' };
    return { kind: 'ok', html: Buffer.from(bytes).toString('utf8') };
  }
  if (result.kind === 'challenge') {
    return { kind: 'refused', status: result.status };
  }
  if (result.kind === 'error' && (result.status === 403 || result.status === 429)) {
    return { kind: 'refused', status: result.status };
  }
  if (result.kind === 'disallowed') {
    if (
      result.reason === 'daily_cap' ||
      result.reason === 'host_cap' ||
      result.reason === 'retry_later'
    ) {
      return { kind: 'deferred' };
    }
    return { kind: 'refused', status: null };
  }
  return { kind: 'failed' };
}

/**
 * Reads governing-body rosters from a single matched CivicWeb portal:
 * fetches `/Portal/MeetingTypeList.aspx`, filters to active governing bodies (within 60 days),
 * follows valid numeric `members.aspx?id=<N>` links on the same host, strips all personal contact
 * data, and returns a `DirectoryRead`.
 */
export async function readCivicWebPortalRoster(
  ctx: RunContext,
  portal: DiscoveredCivicWebHost,
  unit: DirectoryUnit,
  options: { readonly maxBodies?: number } = {},
): Promise<DirectoryRead> {
  const listRes = await fetchCivicWebHtml(ctx, portal.meetingTypeListUrl, unit.state);
  if (listRes.kind === 'deferred') {
    return { kind: 'deferred', directory: ICOMPASS_CIVICWEB_KEY, url: portal.meetingTypeListUrl };
  }
  if (listRes.kind === 'refused') {
    return {
      kind: 'refused',
      directory: ICOMPASS_CIVICWEB_KEY,
      url: portal.meetingTypeListUrl,
      status: listRes.status,
    };
  }
  if (listRes.kind !== 'ok') {
    return {
      kind: 'fetch_error',
      directory: ICOMPASS_CIVICWEB_KEY,
      url: portal.meetingTypeListUrl,
    };
  }

  const maxBodies = Math.max(1, options.maxBodies ?? DEFAULT_CIVICWEB_MAX_BODIES_PER_PORTAL);
  const meetingTypes = parseCivicWebMeetingTypeList(listRes.html, portal.origin).filter((entry) => {
    if (!entry.isGoverningBody) return false;
    if (!isCivicWebPortalActive(entry.lastMeetingDate, ctx.today)) return false;
    try {
      return new URL(entry.membersUrl).hostname.toLowerCase() === portal.host;
    } catch {
      return false;
    }
  });

  const rawRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;
  let droppedContact = 0;

  for (const body of meetingTypes.slice(0, maxBodies)) {
    const pageRes = await fetchCivicWebHtml(ctx, body.membersUrl, unit.state);
    if (pageRes.kind === 'deferred') break;
    if (pageRes.kind === 'refused') {
      refused.push(body.membersUrl);
      break;
    }
    if (pageRes.kind !== 'ok') {
      failed.push(body.membersUrl);
      continue;
    }
    documents += 1;
    const parsed = parseCivicWebMembersHtml(pageRes.html, {
      sourceUrl: body.membersUrl,
      readOn: ctx.today,
      unit,
      bodyTitle: body.title,
      lastMeetingDate: body.lastMeetingDate,
    });
    droppedContact += parsed.droppedContact;
    if (parsed.kind === 'sign_in_required') {
      refused.push(body.membersUrl);
      continue;
    }
    if (parsed.kind === 'ok') {
      rawRows.push(...parsed.rows);
    }
  }

  if (rawRows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory: ICOMPASS_CIVICWEB_KEY,
        url: refused[0] ?? portal.meetingTypeListUrl,
        status: null,
      };
    }
    return {
      kind: 'ok',
      directory: ICOMPASS_CIVICWEB_KEY,
      rows: [],
      counts: countsOf([], documents, droppedContact, 0),
      refused,
      failed,
      unreadLines: [],
    };
  }

  const cleaned = cleanRows(rawRows);
  return {
    kind: 'ok',
    directory: ICOMPASS_CIVICWEB_KEY,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact + cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}

/**
 * Reads sitting governing-body rosters across a bounded nightly rotating slice of unambiguously
 * matched U.S. CivicWeb portals for `state` (`data/discovered/exa-vendor-mirrors-and-portals.json`).
 * Drops all personal contact data and merges results into a single `DirectoryRead`.
 */
export async function readCivicWebStateRosters(
  ctx: RunContext,
  state: string,
  units: readonly CivicWebStateUnit[],
  options: {
    readonly discoveredHosts?: readonly DiscoveredCivicWebHost[];
    readonly maxPortals?: number;
    readonly maxBodiesPerPortal?: number;
  } = {},
): Promise<DirectoryRead | null> {
  const discoveredHosts = options.discoveredHosts ?? (await loadDiscoveredCivicWebHosts());
  const matched = matchDiscoveredCivicWebHostsToUnits(state, units, discoveredHosts);
  if (matched.length === 0) return null;

  const maxPortals = options.maxPortals ?? DEFAULT_CIVICWEB_MAX_PORTALS;
  const slice = selectRotatingSlice(matched, maxPortals, ctx.today);
  if (slice.length === 0) return null;

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const { portal, unit } of slice) {
    const read = await readCivicWebPortalRoster(
      ctx,
      portal,
      { state: unit.state, kind: unit.kind, name: unit.name, county: null },
      {
        ...(options.maxBodiesPerPortal !== undefined
          ? { maxBodies: options.maxBodiesPerPortal }
          : {}),
      },
    );
    if (read.kind === 'deferred') break;
    if (read.kind === 'ok') {
      allRows.push(...read.rows);
      documents += read.counts.documents;
      droppedContact += read.counts.droppedContact;
      refused.push(...read.refused);
      failed.push(...read.failed);
    } else if (read.kind === 'refused') {
      refused.push(read.url);
    } else if (read.kind === 'fetch_error' || read.kind === 'format') {
      failed.push(read.url);
    }
  }

  if (allRows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory: ICOMPASS_CIVICWEB_KEY,
        url: refused[0] ?? '',
        status: null,
      };
    }
    return null;
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory: ICOMPASS_CIVICWEB_KEY,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact + cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
