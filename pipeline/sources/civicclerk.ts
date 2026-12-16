// CivicClerk meeting records (https://<tenant>.api.civicclerk.com/v1/): a tenant's events and, for
// a meeting, each agenda item's recorded motions with the members' names under yes, no and
// abstain. Every request goes through the pipeline's fetcher as `api` class (D-331); no key or
// account is used. Events are paged by the reply's `@odata.nextLink`, followed only on the
// tenant's own API host.
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { digitsId } from './legistar-model.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';

export const SOURCE_IDS = ['civicclerk-votes'] as const;

/**
 * Client slug to tenant name, one entry per tenant the `civicclerk-votes` source entry names. The
 * local stage and intake find a tenant here by its slug.
 */
export const CIVICCLERK_TENANTS: Readonly<Record<string, string>> = Object.freeze({
  'civicclerk-stjoseph': 'stjosephmo',
  'civicclerk-pendercounty': 'penderconc',
});

/** Events are read at most this many pages a call (CivicClerk serves 15 events a page). */
export const CIVICCLERK_MAX_PAGES = 100;

const TENANT = /^[a-z0-9-]{1,63}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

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

/** The date part of an instant the source writes, never converted. */
function datePart(value: string | null | undefined): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(value?.trim() ?? '');
  return match?.[1] ?? null;
}

function asWritten(value: string | null | undefined): string | null {
  return value === null || value === undefined || value.trim() === '' ? null : value;
}

function httpsUrl(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  return text.startsWith('https://') ? text : null;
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
  const seen = new Set<string>();
  const events: CivicclerkEvent[] = [];
  for (let page = 0; url !== null && page < CIVICCLERK_MAX_PAGES && !seen.has(url); page += 1) {
    seen.add(url);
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
  const meeting = z.object({ id: IdSchema, items: z.array(z.unknown()) }).safeParse(json);
  if (!meeting.success) {
    throw new LocalSourceError(civicclerkHost(tenant), 200, 'invalid_shape');
  }
  const eventId = digitsId('civicclerk', meeting.data.id);
  const sourceUrl = civicclerkUrl(tenant, `Meetings/${meeting.data.id}`);
  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const texts: LocalMatterText[] = [];
  const pending = [...meeting.data.items];
  // Depth-first in the reply's order, children after their parent.
  while (pending.length > 0) {
    const item = agendaItem(pending.shift());
    if (item === null) {
      continue;
    }
    pending.unshift(...item.children);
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
