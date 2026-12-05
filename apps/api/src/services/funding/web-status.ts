import { fundingShown } from '@citizenrun/shared/record';
import type { Deps } from '../../deps.ts';
import { resolveRecordContext } from '../records/context.ts';
import { committeeWithPage } from './committee.ts';

// What the web shells read of Funding (E-RWEB-01 to E-RWEB-04).

/** True while Funding shows: `funding_on` on and the federal money scope loaded. */
export async function fundingVisible(deps: Deps, now: Date): Promise<boolean> {
  return fundingShown(await resolveRecordContext(deps, now), 'federal');
}

/** The name a committee's page shows, or null when that page does not exist (E-FND-03's gates). */
export async function committeePageName(
  deps: Deps,
  now: Date,
  fecId: string,
): Promise<string | null> {
  if (!(await fundingVisible(deps, now))) {
    return null;
  }
  const entity = await committeeWithPage(deps.db, fecId);
  return entity === null ? null : (entity.displayName ?? entity.nameAsFiled);
}
