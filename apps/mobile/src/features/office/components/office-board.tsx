import type { JSX } from 'react';

import { FactGrid } from './office-facts';
import type { Fact } from './present-office';

/** How many of the board's seats are up, how many make a majority and how its members split, as tiles. */
export function OfficeBoard({ rows }: { rows: readonly Fact[] }): JSX.Element {
  return <FactGrid rows={rows} />;
}
