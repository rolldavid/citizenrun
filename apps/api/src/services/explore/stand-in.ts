import type { ExploreItemPage, Logger } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { isDatabaseBusy } from '../../lib/sql-state.ts';
import { degradedReadsOf } from '../usage/degraded-reads.ts';
import { officeToKeep } from './kept-office.ts';

// Explore is where most people begin, and a database that holds none of its pages in memory can need
// longer for a person's own first page than anyone waits. Then the first page is the one every visitor
// gets, read before (keep-stand-in.ts) and marked `standIn`; the page after it begins the person's own list.
// The person's own page that came too late is kept in memory for that person alone, for a minute, so one that
// always takes longer is seen all the same. Nothing about a person is in a stand-in.

/** How long a first page is waited for when there is a stand-in for it. */
export const OPENING_PATIENCE_MS = 2_500;
/** The oldest stand-in that is given. */
export const STAND_IN_KEEP_MS = 86_400_000;
/** The offices of a stand-in: a page of the grid. */
export const STAND_IN_LIMIT = 24;

/** How long an own page that came too late is kept for the person it is of. */
export const LATE_KEEP_MS = 60_000;
/** The most people one process keeps such a page for; past it the oldest goes. */
const LATE_MAX = 500;

type Page = ExploreItemPage;
/** Whose first page it is, and a digest of what is the person's own in it as it is now. */
type Own = { who: string; order: () => Promise<string> };
/** A read of a person's own page, and the digest of when it began. */
type OwnRead = { order: Promise<string>; page: Promise<Page> };
type StandIn = { page: Page; at: number };

// One for each deps object, so each app, and each test app, has its own.
const kept = new WeakMap<Deps, StandIn>();

/**
 * Keeps a visitor's first page for `deps`: its offices alone, because nobody asks again whether a post or a
 * candidate may still be shown when it is given.
 */
export function keepStandIn(deps: Deps, page: Page, now: Date): void {
  const { items } = officesToKeep(page);
  if (items.length > 0) {
    kept.set(deps, { page: { ...page, items, standIn: true }, at: now.getTime() });
  }
}

/** The page as it may be given again: its offices alone, each without what may be taken down meanwhile. */
function officesToKeep(page: Page): Page {
  const items = page.items.flatMap((item) =>
    item.kind === 'office' ? [{ ...item, office: officeToKeep(item.office) }] : [],
  );
  return { ...page, items };
}

function given(
  deps: Deps & { logger: Pick<Logger, 'warn'> },
  standIn: StandIn,
  now: Date,
  errorClass: string,
): void {
  const ageMs = now.getTime() - standIn.at;
  deps.logger.warn('read.last_good', { read: 'explore.opening', ageMs, errorClass });
  degradedReadsOf(deps).note('last_good', now);
}

const lateReads = new WeakMap<Deps, Map<string, OwnRead>>();

function lateReadsOf(deps: Deps): Map<string, OwnRead> {
  const known = lateReads.get(deps) ?? new Map<string, OwnRead>();
  lateReads.set(deps, known);
  return known;
}

/** Keeps the read of `who` until a minute after it is there; one that fails is let go. */
function keepLate(deps: Deps, who: string, read: OwnRead): void {
  const reads = lateReadsOf(deps);
  if (reads.get(who) === read) {
    return;
  }
  reads.set(who, read);
  const [oldest] = reads.keys();
  if (reads.size > LATE_MAX && oldest !== undefined) {
    reads.delete(oldest);
  }
  const letGo = (): void => {
    if (reads.get(who) === read) {
      reads.delete(who);
    }
  };
  read.page.then(() => {
    setTimeout(letGo, LATE_KEEP_MS).unref();
  }, letGo);
}

/**
 * The person's own page: the one still being read or just read for them where it is of the order they have
 * now, else a new read. What was read before is given as a stand-in is, its offices alone and without their
 * holders: a holder, a candidate or a post may have been taken down after it. `begun` learns of the read, so
 * that it can be kept.
 */
async function ownPage(
  deps: Deps,
  own: Own,
  read: () => Promise<Page>,
  begun: (reading: OwnRead) => void,
): Promise<Page> {
  const before = lateReadsOf(deps).get(own.who);
  if (before !== undefined && (await before.order) === (await own.order())) {
    begun(before);
    return officesToKeep(await before.page);
  }
  const order = own.order();
  // The order is known before the page is read: a change in between makes it too old, never too new.
  const reading = { order, page: order.then(read) };
  begun(reading);
  return reading.page;
}

/**
 * `read()`'s first page, or the stand-in when the database is too busy to give it or takes longer than
 * `patienceMs`. `restart` is the cursor of the caller's own first page, which follows a stand-in; null for a
 * visitor, whose list goes on after it. A read that is not waited for goes on: the next one finds its pages in
 * memory, and with `own` the page itself.
 */
export async function openingOrStandIn(
  deps: Deps,
  input: { now: Date; restart: string | null; own?: Own | null },
  read: () => Promise<Page>,
  patienceMs: number = OPENING_PATIENCE_MS,
): Promise<Page> {
  const { now, restart, own = null } = input;
  const standIn = kept.get(deps);
  if (standIn === undefined || now.getTime() - standIn.at > STAND_IN_KEEP_MS) {
    return read();
  }
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
    }, patienceMs);
  });
  const begun: { reading: OwnRead | null } = { reading: null };
  const reading =
    own === null
      ? read()
      : ownPage(deps, own, read, (ownRead) => {
          begun.reading = ownRead;
        });
  try {
    const page = await Promise.race([reading, late]);
    if (page !== null) {
      if (own !== null) {
        lateReadsOf(deps).delete(own.who);
      }
      return page;
    }
    reading.catch(() => undefined);
    if (own !== null && begun.reading !== null) {
      keepLate(deps, own.who, begun.reading);
    }
    given(deps, standIn, now, 'late');
  } catch (error) {
    if (!isDatabaseBusy(error)) {
      throw error;
    }
    given(deps, standIn, now, errorClassOf(error));
  } finally {
    clearTimeout(timer);
  }
  return restart === null ? standIn.page : { ...standIn.page, nextCursor: restart };
}
