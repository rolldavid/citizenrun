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
import { cleanRows, directoryRow, holderName, words } from './state-local-rosters/types.ts';
import type { DirectoryRow, DirectoryUnit } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['icompass-civicweb'] as const;
export const ICOMPASS_CIVICWEB_KEY = 'icompass-civicweb';
export const CIVICWEB_MAX_STALE_DAYS = 60;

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
