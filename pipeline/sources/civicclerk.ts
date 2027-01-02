// CivicClerk meeting records (https://<tenant>.api.civicclerk.com/v1/): a tenant's events and, for
// a meeting, each agenda item's recorded motions with the members' names under yes, no and
// abstain. Every request goes through the pipeline's fetcher as `api` class (D-331); no key or
// account is used. Events are paged by the reply's `@odata.nextLink`, followed only on the
// tenant's own API host.
//
// Multi-tenant registry is loaded from `data/civicclerk-tenants.json` (482 verified PID-mapped
// tenants across 46 states), preserving the legacy `civicclerk-stjoseph` and
// `civicclerk-pendercounty` aliases. Also provides three polite-paced OData extractors
// (1 req/2s/host, stop-on-challenge/403/429, zero PII):
// - `extractCivicClerkSittingRoster`: sitting voting members from votes + roll-call attendance
// - `detectCivicClerkTurnoverEvents`: resignation, vacancy, appointment, oath & cancelled-election watch
// - `extractCivicClerkUpcomingMeetings`: upcoming scheduled meetings (`startDateTime >= today`)
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import {
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  loadDiscoveredMeetingPortals,
  loadDiscoveredMeetingPortalsSync,
  type DiscoveredMeetingPortal,
} from '../lib/exa-discovered.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { digitsId } from './legistar-model.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';
import {
  cleanRows,
  directoryRow,
  hasUnsafeComma,
  holderName,
  words,
} from './state-local-rosters/types.ts';
import type {
  DirectoryRow,
  DirectoryUnit,
  DirectoryUnitKind,
} from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['civicclerk-votes'] as const;

const TENANT = /^[a-z0-9-]{1,63}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Minimum polite delay between requests to the same CivicClerk tenant host (1 req / 2s / host). */
export const CIVICCLERK_MIN_DELAY_MS = 2_000;

/** Events are read at most this many pages a call (CivicClerk serves 15 events a page). */
export const CIVICCLERK_MAX_PAGES = 100;

export const CivicClerkUnitKindSchema = z.enum(['municipal', 'county', 'township']);
export type CivicClerkUnitKind = z.infer<typeof CivicClerkUnitKindSchema>;

export const CivicClerkTenantSchema = z.strictObject({
  slug: z.string().regex(TENANT),
  jurisdiction: z.string().min(1).max(160),
  state: z.string().regex(/^[A-Z]{2}$/),
  unitKind: CivicClerkUnitKindSchema,
  primaryBody: z.string().min(1).max(160),
  censusPid6: z.string().regex(/^\d{6}$/),
});
export type CivicClerkTenant = z.infer<typeof CivicClerkTenantSchema>;

export const CivicClerkTenantsFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  tenants: z.array(CivicClerkTenantSchema).min(1),
});

const LEGACY_TENANT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'civicclerk-stjoseph': 'stjosephmo',
  'civicclerk-pendercounty': 'penderconc',
});

let cachedTenants: readonly CivicClerkTenant[] | null = null;

/** Loads and validates `data/civicclerk-tenants.json` synchronously (cached per process). */
export function loadCivicClerkTenantsSync(): readonly CivicClerkTenant[] {
  if (cachedTenants !== null) {
    return cachedTenants;
  }
  const raw = readFileSync(join(dataDir(), 'civicclerk-tenants.json'), 'utf8');
  const parsed = CivicClerkTenantsFileSchema.parse(JSON.parse(raw));
  cachedTenants = Object.freeze(parsed.tenants);
  return cachedTenants;
}

/** Loads and validates `data/civicclerk-tenants.json` asynchronously. */
export async function loadCivicClerkTenants(): Promise<readonly CivicClerkTenant[]> {
  if (cachedTenants !== null) {
    return cachedTenants;
  }
  const raw = await readFile(join(dataDir(), 'civicclerk-tenants.json'), 'utf8');
  const parsed = CivicClerkTenantsFileSchema.parse(JSON.parse(raw));
  cachedTenants = Object.freeze(parsed.tenants);
  return cachedTenants;
}

/** Looks up a verified CivicClerk tenant record by its subdomain slug, or null if unknown. */
export function civicClerkTenantBySlug(slug: string): CivicClerkTenant | null {
  const normalized = slug.trim().toLowerCase();
  return loadCivicClerkTenantsSync().find((t) => t.slug === normalized) ?? null;
}

export type DiscoveredCivicClerkPortal = {
  readonly slug: string;
  readonly state: string | null;
  readonly host: string;
  readonly portalUrl: string;
  readonly apiUrl: string;
};

const CIVICCLERK_NON_PROD_SLUG_RE = /^(?:demo|test|staging|sandbox|dev|qa|train|www|api|portal)$/u;

function extractDiscoveredCivicClerkPortals(
  entries: readonly DiscoveredMeetingPortal[],
  existingSlugs: ReadonlySet<string>,
): readonly DiscoveredCivicClerkPortal[] {
  const bySlug = new Map<string, DiscoveredCivicClerkPortal>();
  for (const entry of entries) {
    if (entry.platform !== 'civicclerk') continue;
    if (!isOfficialDiscoveredEntry(entry)) continue;
    const host = entry.host.toLowerCase();
    if (!host.endsWith('.portal.civicclerk.com')) continue;
    if (isForbiddenDiscoveredHost(host, { allowCivicClerk: true })) continue;
    const rawSlug = (entry.slug ?? host.slice(0, -'.portal.civicclerk.com'.length)).toLowerCase();
    if (
      !TENANT.test(rawSlug) ||
      CIVICCLERK_NON_PROD_SLUG_RE.test(rawSlug) ||
      existingSlugs.has(rawSlug) ||
      bySlug.has(rawSlug)
    ) {
      continue;
    }
    bySlug.set(rawSlug, {
      slug: rawSlug,
      state: entry.state,
      host,
      portalUrl: `https://${host}/`,
      apiUrl: `https://${rawSlug}.api.civicclerk.com/v1/`,
    });
  }
  return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

let cachedDiscoveredPortals: readonly DiscoveredCivicClerkPortal[] | null = null;

/**
 * Loads net-new verified CivicClerk portal slugs from `data/discovered/exa-vendor-mirrors-and-portals.json`
 * (deduplicated against `data/civicclerk-tenants.json`, strictly non-forbidden, sorted by slug).
 */
export function loadDiscoveredCivicClerkPortalsSync(
  dir?: string,
): readonly DiscoveredCivicClerkPortal[] {
  if (dir === undefined && cachedDiscoveredPortals !== null) {
    return cachedDiscoveredPortals;
  }
  const existing = new Set(loadCivicClerkTenantsSync().map((t) => t.slug));
  const portals = extractDiscoveredCivicClerkPortals(
    loadDiscoveredMeetingPortalsSync(dir),
    existing,
  );
  if (dir === undefined) {
    cachedDiscoveredPortals = Object.freeze(portals);
    return cachedDiscoveredPortals;
  }
  return portals;
}

/** Async variant of `loadDiscoveredCivicClerkPortalsSync`. */
export async function loadDiscoveredCivicClerkPortals(
  dir?: string,
): Promise<readonly DiscoveredCivicClerkPortal[]> {
  if (dir === undefined && cachedDiscoveredPortals !== null) {
    return cachedDiscoveredPortals;
  }
  const [tenants, entries] = await Promise.all([
    loadCivicClerkTenants(),
    loadDiscoveredMeetingPortals(dir),
  ]);
  const existing = new Set(tenants.map((t) => t.slug));
  const portals = extractDiscoveredCivicClerkPortals(entries, existing);
  if (dir === undefined) {
    cachedDiscoveredPortals = Object.freeze(portals);
    return cachedDiscoveredPortals;
  }
  return portals;
}

function buildCivicClerkTenantsMap(): Readonly<Record<string, string>> {
  const map: Record<string, string> = { ...LEGACY_TENANT_ALIASES };
  for (const tenant of loadCivicClerkTenantsSync()) {
    map[`civicclerk-${tenant.slug}`] = tenant.slug;
  }
  for (const portal of loadDiscoveredCivicClerkPortalsSync()) {
    const key = `civicclerk-${portal.slug}`;
    if (!(key in map)) {
      map[key] = portal.slug;
    }
  }
  return Object.freeze(map);
}

/**
 * Client slug to tenant name, built from `data/civicclerk-tenants.json` while preserving the
 * original `civicclerk-stjoseph` and `civicclerk-pendercounty` slugs. The local stage and intake
 * find a tenant here by its slug.
 */
export const CIVICCLERK_TENANTS: Readonly<Record<string, string>> = buildCivicClerkTenantsMap();

/** A tenant name or date the reader refuses before any request. */
export class CivicclerkRequestError extends Error {
  override readonly name = 'CivicclerkRequestError';
}

/** The tenant's API host, `<tenant>.api.civicclerk.com`. */
export function civicclerkHost(tenant: string): string {
  if (!TENANT.test(tenant)) {
    throw new CivicclerkRequestError('a CivicClerk tenant is lower-case letters, digits and -');
  }
  return `${tenant}.api.civicclerk.com`;
}

/** `https://<tenant>.api.civicclerk.com/v1/<path>?<query>`. */
export function civicclerkUrl(
  tenant: string,
  path: string,
  query: Readonly<Record<string, string>> = {},
): string {
  return apiUrl(`https://${civicclerkHost(tenant)}/v1/${path}`, query);
}

function calendarDate(value: string, what: string): string {
  if (!DATE.test(value)) {
    throw new CivicclerkRequestError(`${what} is a YYYY-MM-DD date`);
  }
  return value;
}

function shiftIsoDays(isoDate: string, deltaDays: number): string {
  const valid = calendarDate(isoDate, 'date');
  const [y, m, d] = valid.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/** The date part of an instant the source writes, never converted. */
function datePart(value: string | null | undefined): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(value?.trim() ?? '');
  return match?.[1] ?? null;
}

/** Local HH:MM time part of a CivicClerk `startDateTime` string, if present. */
function timePart(value: string | null | undefined): string | null {
  const match = /T(\d{2}:\d{2})/.exec(value?.trim() ?? '');
  return match?.[1] ?? null;
}

function asWritten(value: string | null | undefined): string | null {
  return value === null || value === undefined || value.trim() === '' ? null : value;
}

function httpsUrl(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  return text.startsWith('https://') ? text : null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when an error signals a host refusal/challenge/rate-limit that must stop further calls. */
export function isCivicClerkStopError(err: unknown): err is LocalSourceError {
  return (
    err instanceof LocalSourceError &&
    (err.reason === 'challenge' ||
      err.reason === 'disallowed' ||
      err.status === 403 ||
      err.status === 429)
  );
}

export type CivicClerkPacerOptions = {
  /** Minimum delay between consecutive requests to one host (defaults to 2000ms). */
  readonly minDelayMs?: number;
  /** Optional sleep function for deterministic testing. */
  readonly sleep?: (ms: number) => Promise<void>;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function makeHostPacer(options?: CivicClerkPacerOptions): () => Promise<void> {
  const delayMs = options?.minDelayMs ?? CIVICCLERK_MIN_DELAY_MS;
  const sleep = options?.sleep ?? defaultSleep;
  let called = false;
  return async () => {
    if (called && delayMs > 0) {
      await sleep(delayMs);
    }
    called = true;
  };
}

const IdSchema = z
  .union([z.number().int().nonnegative(), z.string().regex(/^[0-9]{1,15}$/)])
  .transform((value) => String(value));

const EventRowSchema = z.object({
  id: IdSchema,
  agendaId: IdSchema.nullish(),
  startDateTime: z.string(),
  categoryName: z.string().nullish(),
  eventUrl: z.string().nullish(),
});

const UpcomingEventRowSchema = EventRowSchema.extend({
  eventName: z.string().nullish(),
  eventStatus: z.union([z.string(), z.number()]).nullish(),
  isCancelled: z.boolean().nullish(),
  isCanceled: z.boolean().nullish(),
});

const EventsPageSchema = z.object({
  value: z.array(z.unknown()),
  '@odata.nextLink': z.string().nullish(),
});

/** One event of a tenant: its meeting (agenda) id when it has one, date and body name. */
export type CivicclerkEvent = {
  readonly id: string;
  /** The meeting's agenda id; null when the event has no agenda (`agendaId` 0). */
  readonly agendaId: string | null;
  /** The date part of `startDateTime`, never converted. */
  readonly date: string;
  readonly bodyName: string | null;
  readonly url: string | null;
};

/** One page of `Events`: its events and the next page's link, kept only on the tenant's host. */
export function parseCivicclerkEvents(
  json: unknown,
  tenant: string,
): { events: CivicclerkEvent[]; next: string | null } {
  const page = EventsPageSchema.safeParse(json);
  if (!page.success) {
    throw new LocalSourceError(civicclerkHost(tenant), 200, 'invalid_shape');
  }
  const events: CivicclerkEvent[] = [];
  for (const raw of page.data.value) {
    const row = EventRowSchema.safeParse(raw);
    if (!row.success) {
      continue;
    }
    const date = datePart(row.data.startDateTime);
    if (date === null) {
      continue;
    }
    const agendaId = row.data.agendaId ?? null;
    events.push({
      id: row.data.id,
      agendaId: agendaId === null || agendaId === '0' ? null : agendaId,
      date,
      bodyName: asWritten(row.data.categoryName),
      url: httpsUrl(row.data.eventUrl),
    });
  }
  return { events, next: nextLink(page.data['@odata.nextLink'] ?? null, tenant) };
}

/** A next link is followed only when it is https on the tenant's own API host. */
function nextLink(link: string | null, tenant: string): string | null {
  if (link === null) {
    return null;
  }
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && url.host === civicclerkHost(tenant) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The tenant's events dated on or after `from` (and before `before` when set), by `startDateTime`.
 * The server's filter is checked again on every row.
 */
export async function civicclerkEvents(
  ctx: RunContext,
  tenant: string,
  q: { from: string; before: string | null },
  pacerOptions?: CivicClerkPacerOptions,
): Promise<CivicclerkEvent[]> {
  const from = calendarDate(q.from, 'from');
  const before = q.before === null ? null : calendarDate(q.before, 'before');
  const filter = [`startDateTime ge ${from}T00:00:00Z`];
  if (before !== null) {
    filter.push(`startDateTime lt ${before}T00:00:00Z`);
  }
  let url: string | null = civicclerkUrl(tenant, 'Events', {
    $filter: filter.join(' and '),
    $orderby: 'startDateTime',
  });
  const pace = pacerOptions !== undefined ? makeHostPacer(pacerOptions) : null;
  const seen = new Set<string>();
  const events: CivicclerkEvent[] = [];
  for (let page = 0; url !== null && page < CIVICCLERK_MAX_PAGES && !seen.has(url); page += 1) {
    seen.add(url);
    if (pace !== null) {
      await pace();
    }
    const parsed = parseCivicclerkEvents(await fetchLocalJson(ctx, url), tenant);
    events.push(...parsed.events);
    url = parsed.next;
  }
  return events.filter((event) => event.date >= from && (before === null || event.date < before));
}

const NamesSchema = z
  .array(z.unknown())
  .nullish()
  .transform((list) =>
    (list ?? []).flatMap((name) =>
      typeof name === 'string' && name.trim() !== '' ? [name.trim()] : [],
    ),
  );

const VoteEntrySchema = z.object({
  motionName: z.string().nullish(),
  passFail: z.union([z.number(), z.string()]).nullish(),
  yesVotes: NamesSchema,
  noVotes: NamesSchema,
  abstainVotes: NamesSchema,
});

type AgendaItem = {
  readonly id: string;
  readonly number: string | null;
  readonly outline: string | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly votes: z.output<typeof VoteEntrySchema>[];
  readonly children: unknown[];
};

const AgendaItemSchema = z.object({
  id: IdSchema,
  agendaObjectItemNumber: z.string().nullish(),
  agendaObjectItemOutlineNumber: z.string().nullish(),
  agendaObjectItemName: z.string().nullish(),
  agendaObjectItemDescription: z.string().nullish(),
  minutesItemVotes: z.array(z.unknown()).nullish(),
  childItems: z.array(z.unknown()).nullish(),
});

function agendaItem(raw: unknown): AgendaItem | null {
  const row = AgendaItemSchema.safeParse(raw);
  if (!row.success) {
    return null;
  }
  const votes: z.output<typeof VoteEntrySchema>[] = [];
  for (const entry of row.data.minutesItemVotes ?? []) {
    const vote = VoteEntrySchema.safeParse(entry);
    if (vote.success) {
      votes.push(vote.data);
    }
  }
  return {
    id: row.data.id,
    number: asWritten(row.data.agendaObjectItemNumber),
    outline: asWritten(row.data.agendaObjectItemOutlineNumber),
    title: asWritten(row.data.agendaObjectItemName),
    description: row.data.agendaObjectItemDescription?.trim() || null,
    votes,
    children: row.data.childItems ?? [],
  };
}

function flattenAgendaItems(
  json: unknown,
  tenant: string,
): {
  readonly meetingId: string;
  readonly items: readonly AgendaItem[];
} {
  const meeting = z.object({ id: IdSchema, items: z.array(z.unknown()) }).safeParse(json);
  if (!meeting.success) {
    throw new LocalSourceError(civicclerkHost(tenant), 200, 'invalid_shape');
  }
  const flat: AgendaItem[] = [];
  const pending = [...meeting.data.items];
  while (pending.length > 0) {
    const item = agendaItem(pending.shift());
    if (item === null) {
      continue;
    }
    flat.push(item);
    pending.unshift(...item.children);
  }
  return { meetingId: meeting.data.id, items: flat };
}

/**
 * `passFail`: the text `Pass` or `Fail` (any case), or the number 1 the API writes for a passed
 * motion; anything else (0 on an item with no motion) is unknown.
 */
function passFlag(value: number | string | null | undefined): boolean | null {
  if (typeof value === 'number') {
    return value === 1 ? true : null;
  }
  const text = value?.trim().toLowerCase() ?? '';
  if (text === 'pass') {
    return true;
  }
  return text === 'fail' ? false : null;
}

function resultText(value: number | string | null | undefined): string | null {
  if (typeof value === 'number') {
    return value === 0 ? null : String(value);
  }
  return asWritten(value);
}

/**
 * One meeting (`Meetings/<agendaId>`): each recorded motion of an agenda item (`minutesItemVotes`,
 * child items included) is one item, keyed by the agenda item's id and the motion's place among
 * the item's motions (a motion carries no id of its own); its members are the names under
 * `yesVotes`, `noVotes` and `abstainVotes` with the values `Yes`, `No` and `Abstain`. An agenda
 * item with no recorded motion (a voice vote) gives nothing. `texts` holds each voted agenda
 * item's published description, or null.
 */
export function parseCivicclerkMeeting(
  json: unknown,
  tenant: string,
  eventDate: string,
): { items: LocalItem[]; votes: LocalVoteRow[]; texts: LocalMatterText[] } {
  const date = calendarDate(eventDate, 'eventDate');
  const { meetingId, items: flatItems } = flattenAgendaItems(json, tenant);
  const eventId = digitsId('civicclerk', meetingId);
  const sourceUrl = civicclerkUrl(tenant, `Meetings/${meetingId}`);
  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const texts: LocalMatterText[] = [];
  for (const item of flatItems) {
    if (item.votes.length === 0) {
      continue;
    }
    const matterId = digitsId('civicclerk', item.id);
    texts.push({ matterId, version: null, text: item.description, sourceUrl });
    item.votes.forEach((vote, index) => {
      const itemId = digitsId('civicclerk', `${item.id}:${String(index)}`);
      items.push({
        itemId,
        eventId,
        eventDate: date,
        bodyId: null,
        actionName: vote.motionName?.trim() || null,
        passed: passFlag(vote.passFail),
        resultText: resultText(vote.passFail),
        matterId,
        matterFile: item.number,
        matterTitle: item.title,
        matterVersion: null,
        agendaNumber: item.outline,
        eventUrl: null,
        lastModified: null,
      });
      for (const [names, value] of [
        [vote.yesVotes, 'Yes'],
        [vote.noVotes, 'No'],
        [vote.abstainVotes, 'Abstain'],
      ] as const) {
        for (const personName of names) {
          votes.push({ itemId, personId: null, personName, value });
        }
      }
    });
  }
  return { items, votes, texts };
}

/** One meeting of `tenant` by its agenda id, dated `eventDate` (the event's date). */
export async function civicclerkMeeting(
  ctx: RunContext,
  tenant: string,
  agendaId: string,
  eventDate: string,
): Promise<{ items: LocalItem[]; votes: LocalVoteRow[]; texts: LocalMatterText[] }> {
  if (!/^[0-9]{1,15}$/.test(agendaId)) {
    throw new CivicclerkRequestError('a CivicClerk agenda id is digits');
  }
  calendarDate(eventDate, 'eventDate');
  const json = await fetchLocalJson(ctx, civicclerkUrl(tenant, `Meetings/${agendaId}`));
  return parseCivicclerkMeeting(json, tenant, eventDate);
}

// ---------------------------------------------------------------------------
// Extractor 1: Sitting Roster Corroboration / Extraction from Votes + Roll Call
// ---------------------------------------------------------------------------

const ROLE_PREFIX_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/^Mayor\s+Pro\s+Tem(?:pore)?\.?\s+/iu, 'Mayor Pro Tem'],
  [/^Vice\s+Mayor\.?\s+/iu, 'Vice Mayor'],
  [/^Deputy\s+Mayor\.?\s+/iu, 'Deputy Mayor'],
  [/^Mayor\.?\s+/iu, 'Mayor'],
  [/^Council\s+President\.?\s+/iu, 'Council President'],
  [/^Vice\s+Chair(?:man|woman|person)?\.?\s+/iu, 'Vice Chair'],
  [/^Chair(?:man|woman|person)?\.?\s+/iu, 'Chair'],
  [/^President\.?\s+/iu, 'President'],
  [
    /^(?:Council\s*member|Council\s+Member|Councilwoman|Councilman|Councilor|Alderman|Alderwoman|Alderperson|Commissioner|Supervisor|Trustee|Selectman|Selectwoman|Selectperson|Board\s+Member)\.?\s+/iu,
    '',
  ],
  [/^(?:Hon\.|Honorable|Dr\.)\s+/iu, ''],
];

const STAFF_OR_NON_MEMBER_RE =
  /\b(?:city\s+clerk|town\s+clerk|village\s+clerk|county\s+clerk|deputy\s+clerk|clerk|city\s+attorney|town\s+attorney|county\s+attorney|attorney|solicitor|city\s+manager|town\s+manager|village\s+manager|county\s+manager|manager|administrator|director|engineer|staff|secretary|police\s+chief|fire\s+chief|vacant|vacancy|unfilled|absent|excused|guest|public|none|quorum)\b/iu;

const ROLL_CALL_ITEM_RE = /\b(?:roll\s+call|call\s+to\s+order|attendance)\b/iu;
const PRESENT_LINE_RE =
  /(?:members?\s+)?present\s*[:\-–]\s*([^\n]+?)(?=(?:\b(?:absent|excused|staff|also\s+present|others?\s+present|remote|quorum)\s*[:\-–]|$))/giu;

function cleanMemberEntry(raw: string): {
  readonly name: string;
  readonly role: string | null;
} | null {
  let cleaned = words(raw)
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/^[-–—•*:\s]+|[-–—•*;,.\s]+$/gu, '');
  cleaned = words(cleaned);
  if (cleaned === '' || looksPersonal(cleaned) || STAFF_OR_NON_MEMBER_RE.test(cleaned)) {
    return null;
  }

  let role: string | null = null;
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [pattern, detectedRole] of ROLE_PREFIX_PATTERNS) {
      if (pattern.test(cleaned)) {
        if (role === null && detectedRole !== '') {
          role = detectedRole;
        }
        cleaned = words(cleaned.replace(pattern, ''));
      }
    }
  }

  if (cleaned === '' || STAFF_OR_NON_MEMBER_RE.test(cleaned)) {
    return null;
  }
  const parsed = holderName(cleaned);
  if (
    parsed === null ||
    parsed.first === null ||
    parsed.last === null ||
    hasUnsafeComma(cleaned, parsed)
  ) {
    return null;
  }
  return { name: parsed.full, role };
}

function extractRollCallMembers(
  item: AgendaItem,
): readonly { name: string; role: string | null }[] {
  const heading = `${item.title ?? ''} ${item.description ?? ''}`;
  if (!ROLL_CALL_ITEM_RE.test(heading)) {
    return [];
  }
  const text = `${item.title ?? ''}\n${item.description ?? ''}`.replace(/<[^>]+>/gu, ' ');
  const out: { name: string; role: string | null }[] = [];
  for (const match of text.matchAll(PRESENT_LINE_RE)) {
    const segment = match[1] ?? '';
    const pieces = segment
      .split(/[;,]|\band\b/iu)
      .map((part) => part.trim())
      .filter((part) => part !== '');
    for (const piece of pieces) {
      const cleaned = cleanMemberEntry(piece);
      if (cleaned !== null) {
        out.push(cleaned);
      }
    }
  }
  return out;
}

function toDirectoryUnitKind(kind: CivicClerkUnitKind, jurisdiction: string): DirectoryUnitKind {
  if (kind === 'county') return 'county';
  if (kind === 'township') return 'township';
  const low = jurisdiction.toLowerCase();
  if (low.startsWith('town of ') || low.endsWith(' town')) return 'town';
  if (low.startsWith('village of ') || low.endsWith(' village')) return 'village';
  if (low.startsWith('borough of ') || low.endsWith(' borough')) return 'borough';
  return 'city';
}

function defaultOfficeTitle(tenant: CivicClerkTenant, role: string | null): string {
  if (role === 'Mayor') return 'Mayor';
  if (role === 'Council President') return 'Council President';
  const body = tenant.primaryBody.toLowerCase();
  if (tenant.unitKind === 'county') {
    if (body.includes('supervisor')) return 'Supervisor';
    if (body.includes('commission')) return 'County Commissioner';
    return 'County Board Member';
  }
  if (tenant.unitKind === 'township') {
    if (body.includes('commission')) return 'Township Commissioner';
    if (body.includes('council')) return 'Township Council Member';
    return 'Township Trustee';
  }
  if (body.includes('alder')) return 'Alderman';
  if (body.includes('commission')) return 'City Commissioner';
  if (body.includes('trustee')) return 'Trustee';
  return 'Council Member';
}

function stripJurisdictionPrefix(jurisdiction: string): string {
  return jurisdiction
    .replace(/^(?:City|Town|Village|Borough|Township|Charter Township|County)\s+of\s+/iu, '')
    .trim();
}

function bodyMatchesPrimary(eventBody: string | null, primaryBody: string): boolean {
  if (eventBody === null) return false;
  const a = words(eventBody).toLowerCase();
  const b = words(primaryBody).toLowerCase();
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const tokens = b
    .split(/\s+/u)
    .filter(
      (tok) =>
        tok.length >= 4 && !/^(?:regular|special|meeting|board|city|town|county)$/u.test(tok),
    );
  return tokens.length > 0 && tokens.every((tok) => a.includes(tok));
}

export type CivicClerkMeetingSnapshot = {
  readonly agendaId: string;
  readonly eventDate: string;
  readonly json: unknown;
};

export type CivicClerkRosterExtractResult = {
  readonly rows: readonly DirectoryRow[];
  readonly meetingsRead: number;
  readonly meetings: readonly CivicClerkMeetingSnapshot[];
  readonly droppedContact: number;
  readonly stopped: boolean;
  readonly stopReason: string | null;
  readonly stopStatus: number | null;
};

/**
 * Pure extractor: builds sitting `DirectoryRow[]` from one or more CivicClerk meeting JSON replies
 * (combining `minutesItemVotes` members and explicit roll-call attendance lines).
 */
export function extractCivicClerkRosterFromMeetings(input: {
  readonly tenant: CivicClerkTenant;
  readonly meetings: readonly CivicClerkMeetingSnapshot[];
  readonly readOn: string;
  readonly directory?: string;
  readonly unitOverride?: DirectoryUnit;
}): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  calendarDate(input.readOn, 'readOn');
  const directory = input.directory ?? 'civicclerk-rosters';
  const unit: DirectoryUnit = input.unitOverride ?? {
    state: input.tenant.state,
    name: stripJurisdictionPrefix(input.tenant.jurisdiction),
    kind: toDirectoryUnitKind(input.tenant.unitKind, input.tenant.jurisdiction),
    county: null,
  };

  type SeenMember = {
    readonly full: string;
    role: string | null;
    latestDate: string;
    sourceUrl: string;
    voteCount: number;
    viaRollCall: boolean;
  };

  const members = new Map<string, SeenMember>();

  const recordMember = (
    raw: { readonly name: string; readonly role: string | null },
    eventDate: string,
    sourceUrl: string,
    viaRollCall: boolean,
  ) => {
    const key = raw.name.toLowerCase();
    const existing = members.get(key);
    if (existing === undefined) {
      members.set(key, {
        full: raw.name,
        role: raw.role,
        latestDate: eventDate,
        sourceUrl,
        voteCount: viaRollCall ? 0 : 1,
        viaRollCall,
      });
    } else {
      if (!viaRollCall) existing.voteCount += 1;
      if (viaRollCall) existing.viaRollCall = true;
      if (existing.role === null && raw.role !== null) existing.role = raw.role;
      if (eventDate > existing.latestDate) {
        existing.latestDate = eventDate;
        existing.sourceUrl = sourceUrl;
      }
    }
  };

  for (const snapshot of input.meetings) {
    const { meetingId, items } = flattenAgendaItems(snapshot.json, input.tenant.slug);
    const sourceUrl = civicclerkUrl(input.tenant.slug, `Meetings/${meetingId}`);
    for (const item of items) {
      for (const vote of item.votes) {
        for (const rawName of [...vote.yesVotes, ...vote.noVotes, ...vote.abstainVotes]) {
          const cleaned = cleanMemberEntry(rawName);
          if (cleaned !== null) {
            recordMember(cleaned, snapshot.eventDate, sourceUrl, false);
          }
        }
      }
      for (const member of extractRollCallMembers(item)) {
        recordMember(member, snapshot.eventDate, sourceUrl, true);
      }
    }
  }

  const candidates: DirectoryRow[] = [];
  for (const member of [...members.values()].sort((a, b) => byteOrder(a.full, b.full))) {
    const holder = holderName(member.full);
    if (holder === null) continue;
    const officeTitle = defaultOfficeTitle(input.tenant, member.role);
    const evidence =
      member.voteCount > 0
        ? `${String(member.voteCount)} recorded vote(s) through ${member.latestDate}`
        : `roll call attendance on ${member.latestDate}`;
    candidates.push(
      directoryRow({
        directory,
        unit,
        officeTitle,
        bodyName: input.tenant.primaryBody,
        seat: null,
        holder,
        role: member.role,
        selection: 'elected',
        sourceUrl: member.sourceUrl,
        quote: words(
          `${input.tenant.jurisdiction} ${input.tenant.primaryBody} | ${holder.full} | ${evidence}`,
        ),
        readOn: input.readOn,
        asOf: member.latestDate,
      }),
    );
  }

  return cleanRows(candidates);
}

/**
 * Fetches the last 6 months (default 180 days) of a CivicClerk tenant's primary-body meetings
 * with polite pacing (`1 req/2s/host`) and stop-on-challenge/403/429, extracting distinct voting
 * and roll-call members as `DirectoryRow[]` for `s09-local`.
 */
export async function extractCivicClerkSittingRoster(
  ctx: RunContext,
  tenant: CivicClerkTenant,
  options?: CivicClerkPacerOptions & {
    readonly lookbackDays?: number;
    readonly maxMeetings?: number;
    readonly directory?: string;
    readonly unitOverride?: DirectoryUnit;
  },
): Promise<CivicClerkRosterExtractResult> {
  const lookbackDays = options?.lookbackDays ?? 180;
  const maxMeetings = options?.maxMeetings ?? 12;
  const from = shiftIsoDays(ctx.today, -Math.abs(lookbackDays));
  const before = shiftIsoDays(ctx.today, 1);
  const pace = makeHostPacer(options);

  let events: CivicclerkEvent[];
  try {
    events = await civicclerkEvents(ctx, tenant.slug, { from, before }, options);
  } catch (err) {
    if (isCivicClerkStopError(err)) {
      return {
        rows: [],
        meetingsRead: 0,
        meetings: [],
        droppedContact: 0,
        stopped: true,
        stopReason: err.reason,
        stopStatus: err.status,
      };
    }
    throw err;
  }

  const withAgenda = events.filter(
    (e): e is CivicclerkEvent & { readonly agendaId: string } => e.agendaId !== null,
  );
  const primaryOnly = withAgenda.filter((e) => bodyMatchesPrimary(e.bodyName, tenant.primaryBody));
  const chosen = (primaryOnly.length > 0 ? primaryOnly : withAgenda)
    .sort((a, b) => byteOrder(b.date, a.date) || byteOrder(b.agendaId, a.agendaId))
    .slice(0, maxMeetings);

  const meetings: CivicClerkMeetingSnapshot[] = [];
  let stopped = false;
  let stopReason: string | null = null;
  let stopStatus: number | null = null;

  for (const event of chosen) {
    await pace();
    try {
      const json = await fetchLocalJson(
        ctx,
        civicclerkUrl(tenant.slug, `Meetings/${event.agendaId}`),
      );
      meetings.push({ agendaId: event.agendaId, eventDate: event.date, json });
    } catch (err) {
      if (isCivicClerkStopError(err)) {
        stopped = true;
        stopReason = err.reason;
        stopStatus = err.status;
        break;
      }
      throw err;
    }
  }

  const { rows, droppedContact } = extractCivicClerkRosterFromMeetings({
    tenant,
    meetings,
    readOn: ctx.today,
    ...(options?.directory !== undefined ? { directory: options.directory } : {}),
    ...(options?.unitOverride !== undefined ? { unitOverride: options.unitOverride } : {}),
  });

  return {
    rows,
    meetingsRead: meetings.length,
    meetings,
    droppedContact,
    stopped,
    stopReason,
    stopStatus,
  };
}

// ---------------------------------------------------------------------------
// Extractor 2: Live Vacancy / Resignation / Appointment / Oath / Cancelled-Election Watch
// ---------------------------------------------------------------------------

export type CivicClerkTurnoverKind =
  'resignation' | 'vacancy' | 'appointment' | 'oath_of_office' | 'cancelled_election';

export type CivicClerkTurnoverEvent = {
  readonly tenant: string;
  readonly state: string;
  readonly jurisdiction: string;
  readonly agendaId: string;
  readonly meetingDate: string;
  readonly itemId: string;
  readonly kind: CivicClerkTurnoverKind;
  readonly title: string;
  readonly matchedPhrase: string;
  readonly sourceUrl: string;
};

export type CivicClerkTurnoverWatchResult = {
  readonly events: readonly CivicClerkTurnoverEvent[];
  readonly meetingsRead: number;
  readonly stopped: boolean;
  readonly stopReason: string | null;
  readonly stopStatus: number | null;
};

const OFFICE_CONTEXT_RE =
  /\b(?:mayor|city\s+council|town\s+council|village\s+board|borough\s+council|council\s*(?:member|seat|district|ward|post|position)?|alder(?:man|woman|person)|board\s+of\s+(?:commissioners|supervisors|trustees|selectmen|aldermen)|county\s+(?:commissioner|supervisor|board|treasurer|clerk|assessor|auditor|sheriff|recorder|coroner|surveyor|judge)|township\s+(?:trustee|commissioner|supervisor|clerk|treasurer)|trustee|supervisor|commissioner|constable|municipal\s+judge|district\s+\d+|ward\s+\d+|seat\s+\d+|post\s+\d+|place\s+\d+|unexpired\s+term|elected\s+office|special\s+election)\b/iu;

const TURNOVER_RULES: readonly {
  readonly kind: CivicClerkTurnoverKind;
  readonly pattern: RegExp;
  readonly requiresOfficeContext: boolean;
}[] = [
  {
    kind: 'cancelled_election',
    pattern:
      /\b(?:cancel(?:l?ed|lation\s+of)?\s+(?:the\s+)?(?:general\s+|special\s+|municipal\s+)?election|election\s+cancel(?:l?ed|lation)|certificate\s+of\s+unopposed|declare\s+unopposed\s+candidate|no\s+election\s+shall\s+be\s+held)\b/iu,
    requiresOfficeContext: false,
  },
  {
    kind: 'resignation',
    pattern:
      /\b(?:resign(?:ed|ation|ing)?|letter\s+of\s+resignation|step(?:ped|ping)\s+down|relinquish(?:ed|ing)?\s+office)\b/iu,
    requiresOfficeContext: true,
  },
  {
    kind: 'vacancy',
    pattern:
      /\b(?:declar(?:e|ing|ation\s+of)\s+(?:a\s+)?vacanc(?:y|ies)|fill(?:ing)?\s+(?:a\s+|the\s+)?vacanc(?:y|ies)|vacan(?:t|cy)\s+(?:seat|position|office|district|ward|post|council|board|commission)|unexpired\s+term|recalled\s+from\s+office)\b/iu,
    requiresOfficeContext: true,
  },
  {
    kind: 'oath_of_office',
    pattern:
      /\b(?:oath\s+of\s+office|swearing[- ]in|sworn\s+into\s+office|administer(?:ing)?\s+(?:the\s+)?oath)\b/iu,
    requiresOfficeContext: true,
  },
  {
    kind: 'appointment',
    pattern:
      /\b(?:appoint(?:ment|ing)?\s+(?:to\s+fill|of\s+successor|to\s+(?:the\s+)?(?:city\s+council|town\s+council|board\s+of\s+(?:commissioners|supervisors|trustees)|seat|district|ward|post))|interviews?\s+(?:for|to\s+fill)\s+(?:the\s+)?vacan(?:t|cy)|nominat(?:e|ion)\s+to\s+fill)\b/iu,
    requiresOfficeContext: true,
  },
];

function sanitizeTurnoverTitle(raw: string): string {
  const cleaned = words(raw.replace(/<[^>]+>/gu, ' ')).slice(0, 240);
  if (looksPersonal(cleaned)) {
    return '[redacted-personal-data]';
  }
  return cleaned;
}

/**
 * Pure detector: scans one CivicClerk meeting's agenda items (titles & descriptions, including
 * nested `childItems`) for resignation, vacancy, appointment, oath of office, and cancelled
 * election signals.
 */
export function detectCivicClerkTurnoverInMeeting(input: {
  readonly tenant: CivicClerkTenant;
  readonly eventDate: string;
  readonly json: unknown;
}): readonly CivicClerkTurnoverEvent[] {
  const date = calendarDate(input.eventDate, 'eventDate');
  const { meetingId, items } = flattenAgendaItems(input.json, input.tenant.slug);
  const sourceUrl = civicclerkUrl(input.tenant.slug, `Meetings/${meetingId}`);
  const found: CivicClerkTurnoverEvent[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const rawTitle = item.title ?? '';
    const rawDesc = item.description ?? '';
    const combined = words(`${rawTitle} ${rawDesc}`.replace(/<[^>]+>/gu, ' '));
    if (combined === '') continue;

    const hasOfficeContext = OFFICE_CONTEXT_RE.test(combined);
    for (const rule of TURNOVER_RULES) {
      if (rule.requiresOfficeContext && !hasOfficeContext) continue;
      const match = rule.pattern.exec(combined);
      if (match === null) continue;
      const key = `${item.id}:${rule.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const displayTitle = sanitizeTurnoverTitle(rawTitle || rawDesc);
      const phrase = looksPersonal(match[0]) ? rule.kind : words(match[0]);
      found.push({
        tenant: input.tenant.slug,
        state: input.tenant.state,
        jurisdiction: input.tenant.jurisdiction,
        agendaId: meetingId,
        meetingDate: date,
        itemId: item.id,
        kind: rule.kind,
        title: displayTitle,
        matchedPhrase: phrase,
        sourceUrl,
      });
    }
  }

  return found.sort(
    (a, b) =>
      byteOrder(a.meetingDate, b.meetingDate) ||
      byteOrder(a.itemId, b.itemId) ||
      byteOrder(a.kind, b.kind),
  );
}

export type CivicClerkPassedAppointment = {
  readonly tenant: string;
  readonly state: string;
  readonly jurisdiction: string;
  readonly eventId: string;
  readonly agendaId: string;
  readonly itemId: string;
  readonly matterNumber: string | null;
  readonly title: string;
  readonly approvalDate: string;
  /** Oath date is NEVER inferred from a legislative approval motion; stays null until independently proved. */
  readonly oathDate: null;
  readonly yesVoteCount: number;
  readonly noVoteCount: number;
  readonly abstainVoteCount: number;
  readonly voters: readonly string[];
  readonly sourceUrl: string;
};

const ELECTED_SEAT_APPOINTMENT_RE =
  /\b(?:mayor|city\s+council|town\s+council|village\s+board|borough\s+council|council(?:or|member|man|woman|person)?|alder(?:man|woman|person)|select(?:man|woman|person|board)|board\s+of\s+(?:commissioners|supervisors|trustees|selectmen|aldermen)|ward\s+\d+|district\s+\d+|seat\s+\d+|school\s+(?:board|committee))\b/iu;

const NON_ELECTED_COMMITTEE_RE =
  /\b(?:advisory\s+committee|planning\s+board|zoning\s+board|conservation\s+commission|historic\s+preservation|arts\s+commission|parks?\s+(?:and\s+recreation\s+)?commission|library\s+advisory|cable\s+committee|parking\s+committee|shellfish|harbor\s+commission|recreation\s+committee)\b/iu;

const APPOINTMENT_ACTION_RE =
  /\b(?:appoint(?:ment|ing|ed)?|fill(?:ing)?\s+(?:the\s+|a\s+)?vacanc(?:y|ies)|confirmation\s+of\s+appointment|order\s+\d{4}\.\d+)\b/iu;

/**
 * Extracts passed governing-body appointment actions from a CivicClerk meeting JSON reply:
 * - traverses nested `childItems` (ignoring parent appointment containers with empty `minutesItemVotes`);
 * - requires an explicitly passed recorded vote (`passed === true` with at least one Yes vote);
 * - rejects title-only items, failed motions, and unrelated advisory/committee appointments;
 * - keeps `approvalDate` strictly distinct from `oathDate` (`null`, never inferred from a motion);
 * - records `voters` separately so motion movers/seconders/voters are never confused with the appointee.
 */
export function extractCivicClerkPassedAppointments(input: {
  readonly tenant: CivicClerkTenant;
  readonly eventId: string;
  readonly eventDate: string;
  readonly json: unknown;
}): readonly CivicClerkPassedAppointment[] {
  const date = calendarDate(input.eventDate, 'eventDate');
  const { meetingId, items } = flattenAgendaItems(input.json, input.tenant.slug);
  const sourceUrl = civicclerkUrl(input.tenant.slug, `Meetings/${meetingId}`);
  const out: CivicClerkPassedAppointment[] = [];

  for (const item of items) {
    if (item.votes.length === 0) continue;
    const rawTitle = item.title ?? '';
    const rawDesc = item.description ?? '';
    const combined = words(`${rawTitle} ${rawDesc}`.replace(/<[^>]+>/gu, ' '));
    if (combined === '') continue;
    if (!APPOINTMENT_ACTION_RE.test(combined)) continue;
    if (!ELECTED_SEAT_APPOINTMENT_RE.test(combined)) continue;
    if (
      NON_ELECTED_COMMITTEE_RE.test(combined) &&
      !/\b(?:council(?:or|member)?|ward\s+\d+|mayor|select(?:board|man|woman|person))\b/iu.test(
        combined,
      )
    ) {
      continue;
    }

    item.votes.forEach((vote, index) => {
      const passed = passFlag(vote.passFail);
      if (passed !== true || vote.yesVotes.length === 0) return;
      const voters = [...new Set([...vote.yesVotes, ...vote.noVotes, ...vote.abstainVotes])].filter(
        (name) => !looksPersonal(name),
      );
      out.push({
        tenant: input.tenant.slug,
        state: input.tenant.state,
        jurisdiction: input.tenant.jurisdiction,
        eventId: input.eventId,
        agendaId: meetingId,
        itemId: `${item.id}:${String(index)}`,
        matterNumber: item.number,
        title: sanitizeTurnoverTitle(rawTitle || rawDesc),
        approvalDate: date,
        oathDate: null,
        yesVoteCount: vote.yesVotes.length,
        noVoteCount: vote.noVotes.length,
        abstainVoteCount: vote.abstainVotes.length,
        voters,
        sourceUrl,
      });
    });
  }

  return out.sort(
    (a, b) =>
      byteOrder(a.approvalDate, b.approvalDate) ||
      byteOrder(a.agendaId, b.agendaId) ||
      byteOrder(a.itemId, b.itemId),
  );
}

/**
 * Pure detector: scans already-fetched CivicClerk meeting snapshots for resignation, vacancy,
 * appointment, oath of office, and cancelled election signals without issuing extra HTTP requests.
 */
export function detectCivicClerkTurnoverFromMeetings(input: {
  readonly tenant: CivicClerkTenant;
  readonly meetings: readonly CivicClerkMeetingSnapshot[];
}): readonly CivicClerkTurnoverEvent[] {
  const detected: CivicClerkTurnoverEvent[] = [];
  for (const snapshot of input.meetings) {
    detected.push(
      ...detectCivicClerkTurnoverInMeeting({
        tenant: input.tenant,
        eventDate: snapshot.eventDate,
        json: snapshot.json,
      }),
    );
  }
  return detected.sort(
    (a, b) =>
      byteOrder(a.meetingDate, b.meetingDate) ||
      byteOrder(a.agendaId, b.agendaId) ||
      byteOrder(a.itemId, b.itemId) ||
      byteOrder(a.kind, b.kind),
  );
}

/**
 * Live turnover watch: scans recent CivicClerk `Events` and `Meetings/<agendaId>` items for
 * resignations, vacancies, appointments, oaths of office, and cancelled elections with polite
 * pacing (`1 req/2s/host`) and stop-on-challenge/403/429. Reuses `prefetchedMeetings` when
 * provided to avoid double-fetching a tenant's meetings.
 */
export async function detectCivicClerkTurnoverEvents(
  ctx: RunContext,
  tenant: CivicClerkTenant,
  options?: CivicClerkPacerOptions & {
    readonly lookbackDays?: number;
    readonly maxMeetings?: number;
    readonly prefetchedMeetings?: readonly CivicClerkMeetingSnapshot[];
  },
): Promise<CivicClerkTurnoverWatchResult> {
  const maxMeetings = options?.maxMeetings ?? 10;
  if (options?.prefetchedMeetings !== undefined) {
    const selected = [...options.prefetchedMeetings]
      .sort((a, b) => byteOrder(b.eventDate, a.eventDate) || byteOrder(b.agendaId, a.agendaId))
      .slice(0, maxMeetings);
    return {
      events: detectCivicClerkTurnoverFromMeetings({ tenant, meetings: selected }),
      meetingsRead: selected.length,
      stopped: false,
      stopReason: null,
      stopStatus: null,
    };
  }
  const lookbackDays = options?.lookbackDays ?? 60;
  const from = shiftIsoDays(ctx.today, -Math.abs(lookbackDays));
  const before = shiftIsoDays(ctx.today, 30);
  const pace = makeHostPacer(options);

  let events: CivicclerkEvent[];
  try {
    events = await civicclerkEvents(ctx, tenant.slug, { from, before }, options);
  } catch (err) {
    if (isCivicClerkStopError(err)) {
      return {
        events: [],
        meetingsRead: 0,
        stopped: true,
        stopReason: err.reason,
        stopStatus: err.status,
      };
    }
    throw err;
  }

  const chosen = events
    .filter((e): e is CivicclerkEvent & { readonly agendaId: string } => e.agendaId !== null)
    .sort((a, b) => byteOrder(b.date, a.date) || byteOrder(b.agendaId, a.agendaId))
    .slice(0, maxMeetings);

  const detected: CivicClerkTurnoverEvent[] = [];
  let meetingsRead = 0;
  let stopped = false;
  let stopReason: string | null = null;
  let stopStatus: number | null = null;

  for (const event of chosen) {
    await pace();
    try {
      const json = await fetchLocalJson(
        ctx,
        civicclerkUrl(tenant.slug, `Meetings/${event.agendaId}`),
      );
      meetingsRead += 1;
      detected.push(
        ...detectCivicClerkTurnoverInMeeting({
          tenant,
          eventDate: event.date,
          json,
        }),
      );
    } catch (err) {
      if (isCivicClerkStopError(err)) {
        stopped = true;
        stopReason = err.reason;
        stopStatus = err.status;
        break;
      }
      throw err;
    }
  }

  return {
    events: detected.sort(
      (a, b) =>
        byteOrder(a.meetingDate, b.meetingDate) ||
        byteOrder(a.agendaId, b.agendaId) ||
        byteOrder(a.itemId, b.itemId) ||
        byteOrder(a.kind, b.kind),
    ),
    meetingsRead,
    stopped,
    stopReason,
    stopStatus,
  };
}

// ---------------------------------------------------------------------------
// Extractor 3: Upcoming Meeting Schedules (`startDateTime >= today`)
// ---------------------------------------------------------------------------

export type CivicClerkUpcomingMeeting = {
  readonly tenant: string;
  readonly state: string;
  readonly jurisdiction: string;
  readonly eventId: string;
  readonly agendaId: string | null;
  readonly date: string;
  readonly time: string | null;
  readonly bodyName: string | null;
  readonly title: string | null;
  readonly url: string | null;
  readonly cancelled: boolean;
};

export type CivicClerkUpcomingResult = {
  readonly meetings: readonly CivicClerkUpcomingMeeting[];
  readonly stopped: boolean;
  readonly stopReason: string | null;
  readonly stopStatus: number | null;
};

const CANCELLED_TITLE_RE = /\b(?:cancell?ed|postponed\s+indefinitely)\b/iu;

/** Pure parser for one page of upcoming CivicClerk `Events`. */
export function parseCivicclerkUpcomingEvents(
  json: unknown,
  tenant: CivicClerkTenant,
): { readonly meetings: readonly CivicClerkUpcomingMeeting[]; readonly next: string | null } {
  const page = EventsPageSchema.safeParse(json);
  if (!page.success) {
    throw new LocalSourceError(civicclerkHost(tenant.slug), 200, 'invalid_shape');
  }
  const meetings: CivicClerkUpcomingMeeting[] = [];
  for (const raw of page.data.value) {
    const row = UpcomingEventRowSchema.safeParse(raw);
    if (!row.success) continue;
    const date = datePart(row.data.startDateTime);
    if (date === null) continue;
    const agendaId = row.data.agendaId ?? null;
    const rawTitle = asWritten(row.data.eventName);
    const title = rawTitle !== null && !looksPersonal(rawTitle) ? words(rawTitle) : null;
    const bodyRaw = asWritten(row.data.categoryName);
    const bodyName = bodyRaw !== null && !looksPersonal(bodyRaw) ? words(bodyRaw) : null;
    const statusStr = typeof row.data.eventStatus === 'string' ? row.data.eventStatus : '';
    const cancelled =
      row.data.isCancelled === true ||
      row.data.isCanceled === true ||
      CANCELLED_TITLE_RE.test(statusStr) ||
      (title !== null && CANCELLED_TITLE_RE.test(title));
    meetings.push({
      tenant: tenant.slug,
      state: tenant.state,
      jurisdiction: tenant.jurisdiction,
      eventId: row.data.id,
      agendaId: agendaId === null || agendaId === '0' ? null : agendaId,
      date,
      time: timePart(row.data.startDateTime),
      bodyName,
      title,
      url: httpsUrl(row.data.eventUrl),
      cancelled,
    });
  }
  return { meetings, next: nextLink(page.data['@odata.nextLink'] ?? null, tenant.slug) };
}

/**
 * Extracts upcoming scheduled meetings (`startDateTime >= today`) for a CivicClerk tenant with
 * polite pacing (`1 req/2s/host`) and stop-on-challenge/403/429.
 */
export async function extractCivicClerkUpcomingMeetings(
  ctx: RunContext,
  tenant: CivicClerkTenant,
  options?: CivicClerkPacerOptions & {
    readonly from?: string;
    readonly horizonDays?: number;
    readonly includeCancelled?: boolean;
  },
): Promise<CivicClerkUpcomingResult> {
  const from = calendarDate(options?.from ?? ctx.today, 'from');
  const horizonDays = options?.horizonDays ?? 90;
  const before = shiftIsoDays(from, Math.max(1, horizonDays));
  const includeCancelled = options?.includeCancelled === true;
  const pace = makeHostPacer(options);

  let url: string | null = civicclerkUrl(tenant.slug, 'Events', {
    $filter: `startDateTime ge ${from}T00:00:00Z and startDateTime lt ${before}T00:00:00Z`,
    $orderby: 'startDateTime',
  });
  const seen = new Set<string>();
  const collected: CivicClerkUpcomingMeeting[] = [];
  let stopped = false;
  let stopReason: string | null = null;
  let stopStatus: number | null = null;

  for (let page = 0; url !== null && page < CIVICCLERK_MAX_PAGES && !seen.has(url); page += 1) {
    seen.add(url);
    await pace();
    try {
      const parsed = parseCivicclerkUpcomingEvents(await fetchLocalJson(ctx, url), tenant);
      collected.push(...parsed.meetings);
      url = parsed.next;
    } catch (err) {
      if (isCivicClerkStopError(err)) {
        stopped = true;
        stopReason = err.reason;
        stopStatus = err.status;
        break;
      }
      throw err;
    }
  }

  const filtered = collected
    .filter(
      (meeting) =>
        meeting.date >= from && meeting.date < before && (includeCancelled || !meeting.cancelled),
    )
    .sort((a, b) => byteOrder(a.date, b.date) || byteOrder(a.eventId, b.eventId));

  return {
    meetings: filtered,
    stopped,
    stopReason,
    stopStatus,
  };
}
