import type { ExploreItemPage, Logger } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { isDatabaseBusy } from '../../lib/sql-state.ts';
import { degradedReadsOf } from '../usage/degraded-reads.ts';
import { officeToKeep } from './kept-office.ts';

// Explore is where most people begin, and a database that holds none of its pages in memory can need
// longer for a person's own first page than anyone waits. Then the first page is the one every visitor
// gets, read before (keep-stand-in.ts) and marked `standIn`; the page after it begins the person's own list.
// Nothing about a person is kept.

/** How long a first page is waited for when there is a stand-in for it. */
export const OPENING_PATIENCE_MS = 2_500;
/** The oldest stand-in that is given. */
export const STAND_IN_KEEP_MS = 86_400_000;
/** The offices of a stand-in: a page of the grid. */
export const STAND_IN_LIMIT = 24;

type Page = ExploreItemPage;
type StandIn = { page: Page; at: number };

// One for each deps object, so each app, and each test app, has its own.
const kept = new WeakMap<Deps, StandIn>();

/**
 * Keeps a visitor's first page for `deps`: its offices alone, because nobody asks again whether a post or a
 * candidate may still be shown when it is given.
 */
export function keepStandIn(deps: Deps, page: Page, now: Date): void {
  const items = page.items.flatMap((item) =>
    item.kind === 'office' ? [{ kind: 'office' as const, office: officeToKeep(item.office) }] : [],
  );
  if (items.length > 0) {
    kept.set(deps, { page: { ...page, items, standIn: true }, at: now.getTime() });
  }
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

/**
 * `read()`'s first page, or the stand-in when the database is too busy to give it or takes longer than
 * `patienceMs`. `restart` is the cursor of the caller's own first page, which follows a stand-in; null for a visitor, whose
 * list goes on after it. A read that is not waited for goes on, so the next one finds its pages in memory.
 */
export async function openingOrStandIn(
  deps: Deps,
  input: { now: Date; restart: string | null },
  read: () => Promise<Page>,
  patienceMs: number = OPENING_PATIENCE_MS,
): Promise<Page> {
  const { now, restart } = input;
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
  const reading = read();
  try {
    const page = await Promise.race([reading, late]);
    if (page !== null) {
      return page;
    }
    reading.catch(() => undefined);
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
