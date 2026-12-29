import type { PendingAction } from '@/lib/pending-action';

/** Why a visitor stands at sign-in: the private place they asked for, or the chat they want to join. */
export type SignInReason =
  | 'campaigns'
  | 'chats'
  | 'activity'
  | 'profile'
  | 'settings'
  /** The address of a discussion, of which nothing is known here. */
  | 'discussion'
  /** A press on Discuss: the row of the kept press names the office or the person. */
  | 'discuss';

const PLACES = [
  ['/chats/discussion', 'discussion'],
  ['/campaigns', 'campaigns'],
  ['/chats', 'chats'],
  ['/activity', 'activity'],
  ['/profile', 'profile'],
  ['/settings', 'settings'],
] as const satisfies readonly (readonly [string, SignInReason])[];

/**
 * Worked out from the address and the kept press alone. Nothing is asked of the server, so a
 * conversation that exists and one that does not are told the same.
 */
export function signInReasonOf(
  next: string | null,
  kept: PendingAction['kind'] | null,
): SignInReason | null {
  if (kept === 'discuss_office' || kept === 'discuss_person') return 'discuss';
  // Another press has its own row, which says what waits.
  if (kept !== null || next === null) return null;
  const page = next.split(/[?#]/, 1)[0] ?? '';
  const place = PLACES.find(([path]) => page === path || page.startsWith(`${path}/`));
  return place?.[1] ?? null;
}
