import { useState } from 'react';

import type { ExploreFilters } from './explore.types';

/**
 * Counts what the grid has shown since the screen opened: a new number for each new choice of
 * filters, order or issue, for each ZIP code answered or cleared, and for each list a person had begun anew. The grid starts from its top
 * with each. The number says nothing of the choice, so a ZIP code is in no key of it.
 */
export function useGridRun(
  filters: ExploreFilters,
  issueId: string | null,
  zipStatus: string,
  rebuilds: number,
): number {
  const choice = JSON.stringify([filters, issueId, rebuilds]);
  const [seen, setSeen] = useState({ choice, zipStatus, run: 0 });
  if (choice === seen.choice && zipStatus === seen.zipStatus) return seen.run;
  // While a ZIP code is looked up the grid stays as it is.
  const started =
    choice !== seen.choice || (zipStatus !== seen.zipStatus && zipStatus !== 'looking');
  const run = started ? seen.run + 1 : seen.run;
  setSeen({ choice, zipStatus, run });
  return run;
}
