import { storage } from '@/platform/storage';
import type { ReminderKind, ReminderSeen, RemindersSeen } from '@/platform/storage';

// When the app reminds somebody of a passkey for their chats, and of an email for their account: one
// quiet card above the list of chats, at once, then a day, a week and a month after it was closed last,
// and every month from then on. Never two of them within a day. What was closed is known to this device
// alone.

export type { ReminderKind, ReminderSeen } from '@/platform/storage';

const DAY_MS = 86_400_000;
/** How long after it was closed for the first, second and each later time it stands again. */
const RESTS_DAYS = [1, 7, 30] as const;
/** The one for the chats comes first. */
const ORDER = ['chats', 'email'] as const satisfies readonly ReminderKind[];

type Seen = Partial<Record<ReminderKind, ReminderSeen>>;
type Shown = RemindersSeen['shown'];

/** Whether that moment is less than a day away. The time a page shows may be a little behind the clock. */
function isWithinDay(now: Date, at: string): boolean {
  return Math.abs(now.getTime() - Date.parse(at)) < DAY_MS;
}

function hasRested(now: Date, { count, lastAt }: ReminderSeen): boolean {
  const days = RESTS_DAYS[Math.min(count, RESTS_DAYS.length) - 1] ?? 0;
  const age = now.getTime() - Date.parse(lastAt);
  // One that is still to come is of a clock that was wrong.
  return age < 0 || age >= days * DAY_MS;
}

/**
 * The reminder to show now, if any. `due` are those that this person still needs, `since` the moment from
 * which each may stand. One that was shown and not closed stays for its day, and no other comes in it.
 */
export function nextReminder({
  now,
  due,
  seen,
  since,
  shown,
}: {
  now: Date;
  due: readonly ReminderKind[];
  seen: Seen;
  since: Partial<Record<ReminderKind, string>>;
  shown?: Shown;
}): ReminderKind | null {
  if (ORDER.some((kind) => seen[kind] !== undefined && isWithinDay(now, seen[kind].lastAt))) {
    return null;
  }
  const isReady = (kind: ReminderKind): boolean => {
    const [from, closed] = [since[kind], seen[kind]];
    if (!due.includes(kind)) return false;
    if (from !== undefined && Date.parse(from) > now.getTime()) return false;
    return closed === undefined || hasRested(now, closed);
  };
  if (shown !== undefined && isWithinDay(now, shown.at)) {
    return isReady(shown.kind) ? shown.kind : null;
  }
  return ORDER.find(isReady) ?? null;
}

/** What this device knows of the reminders of that person. */
export function remindersOf(person: string): { seen: Seen; shown?: Shown } {
  const held = storage.get('reminders.seen');
  if (held?.person !== person) return { seen: {} };
  const { chats, email, shown } = held;
  return {
    seen: { ...(chats === undefined ? {} : { chats }), ...(email === undefined ? {} : { email }) },
    ...(shown === undefined ? {} : { shown }),
  };
}

/** It stands on the screen. Said more than once in its day, the first time counts. */
export function noteReminderShown(person: string, kind: ReminderKind, now: Date): void {
  const { seen, shown } = remindersOf(person);
  if (shown?.kind === kind && isWithinDay(now, shown.at)) return;
  storage.set('reminders.seen', { person, ...seen, shown: { kind, at: now.toISOString() } });
}

/** It was closed, or its button was pressed. */
export function noteReminder(person: string, kind: ReminderKind, now: Date): void {
  const { seen } = remindersOf(person);
  const count = (seen[kind]?.count ?? 0) + 1;
  storage.set('reminders.seen', { person, ...seen, [kind]: { count, lastAt: now.toISOString() } });
}
