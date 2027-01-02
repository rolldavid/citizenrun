import { ApiError } from '@citizenrun/shared';
import type { ConversationLookup, ErrorCode, UserSummary } from '@citizenrun/shared';

import { newDmPath } from '@/lib/chat-paths';
import type { ShareTarget } from '@/lib/share-handoff';
import type { Href, UserEntry } from '@/lib/view-models/common.types';

import type { ConversationPage } from '../data/use-conversations';
import type { RecipientSearch } from '../data/use-recipient-search';

import { userEntryFor } from './inbox.build';
import type { GroupNameError } from './new-chat.types';

// The pure rules of New chat: whom one can choose, where a choice leads, and the name of a group.

export const PICKER_DEBOUNCE_MS = 300; // PC6B-22
export const PICKER_MIN_CODE_POINTS = 2;
export const PICKER_QUERY_MAX = 200; // E-EXP-04 q: 1..200 characters
export const RECENT_MAX = 10; // the newest 10 active conversations
/** As GROUP_NAME_MAX and INVITEES_PER_REQUEST, which stay out of what every page loads. */
export const NAME_MAX = 80;
export const INVITED_MAX = 50;

/** As FIRST_CONTACTS_PER_DAY, and the days an account is new, which stay out of it too. */
export const NEW_PEOPLE_A_DAY = { newAccount: 5, established: 50 } as const;
const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1_000;

/** How many people somebody may write to for the first time in a day. `madeAt`: when they made their account. */
export function newPeopleADay(madeAt: string, now: number): number {
  const isNew = now - Date.parse(madeAt) < NEW_FOR_MS;
  return NEW_PEOPLE_A_DAY[isNew ? 'newAccount' : 'established'];
}

/** The other members of the newest active conversations of the loaded inbox pages, each once. */
export function recentRecipients(
  inboxPages: readonly ConversationPage[] | undefined,
  viewerId: string,
): UserEntry[] {
  if (inboxPages === undefined) return [];
  const active = inboxPages
    .flatMap((page) => page.items)
    .filter((conversation) => conversation.state === 'active')
    .slice(0, RECENT_MAX);
  const seen = new Set<string>([viewerId]);
  const entries: UserEntry[] = [];
  for (const conversation of active) {
    const other = conversation.other;
    if (seen.has(other.id)) continue;
    seen.add(other.id);
    entries.push(userEntryFor(other));
  }
  return entries;
}

/** The search's accounts without the viewer, who cannot message themself. */
export function pickerResults(users: readonly UserSummary[], viewerId: string): UserEntry[] {
  return users.filter((user) => user.id !== viewerId).map(userEntryFor);
}

/** The text the picker searches with: trimmed, one leading '@' dropped; null below two code points. */
export function normalizePickerQuery(text: string): string | null {
  const trimmed = text.trim();
  const bare = (trimmed.startsWith('@') ? trimmed.slice(1) : trimmed).trim();
  if (Array.from(bare).length < PICKER_MIN_CODE_POINTS) return null;
  return bare.slice(0, PICKER_QUERY_MAX);
}

/** The picker's status; a failed search reads idle, because its error reaches the screen as a toast. */
export function pickerStatus(
  query: string | null,
  search: RecipientSearch['status'],
  resultCount: number,
): 'idle' | 'loading' | 'ready' | 'empty' {
  if (query === null) return 'idle';
  switch (search) {
    case 'loading':
      return 'loading';
    case 'error':
    case 'idle':
      return 'idle';
    case 'ready':
      return resultCount === 0 ? 'empty' : 'ready';
  }
}

export type PickOutcome =
  { kind: 'open'; href: Href; target: ShareTarget } | { kind: 'refuse'; code: ErrorCode };

/** Where a pick leads, by E-MSG-13's answer: always to the person who was picked, or to a refusal. */
export function pickOutcome(lookup: ConversationLookup, userId: string): PickOutcome {
  const { conversation, startMode } = lookup;
  const open = { kind: 'open', href: newDmPath(userId), target: { userId } } as const;
  if (conversation !== null) return open;
  switch (startMode) {
    case 'not_allowed':
      return { kind: 'refuse', code: 'messages_not_allowed' };
    case 'active':
    case 'request':
      return open;
    case null:
      return { kind: 'refuse', code: 'not_found' };
  }
}

/** A name as the server keeps it. */
export function nameOf(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/**
 * Why a name cannot stand, as far as the app can tell: it is empty, or too long. The server knows
 * the rest, and its answer is read by `refusedName`.
 */
export function nameErrorOf(raw: string): GroupNameError | null {
  const name = nameOf(raw);
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) return 'required';
  return Array.from(name).length > NAME_MAX ? 'too_long' : null;
}

/** What the server had against the name; null where it was something else. */
export function refusedName(error: unknown): GroupNameError | null {
  const code = error instanceof ApiError ? error.fields['name'] : undefined;
  if (code === undefined || code === 'required' || code === 'too_long') return code ?? null;
  // A link is the one thing a name may not hold that has no code of its own.
  return code === 'not_allowed' ? 'links_not_allowed' : 'invalid_format';
}

/** The people an invitation may not reach. The server names them by their place in the request. */
export function refusedPeople(error: unknown, inviteeIds: readonly string[]): string[] {
  if (!(error instanceof ApiError) || error.code !== 'invite_not_allowed') return [];
  return Object.keys(error.fields).flatMap((field) => {
    const id = inviteeIds[Number(/^inviteeIds\.(\d+)$/.exec(field)?.[1])];
    return id === undefined ? [] : [id];
  });
}
