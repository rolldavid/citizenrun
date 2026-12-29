import type { OfficeSectionAddress } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import type { OfficeBlockId } from './present-office';

/** How long after its first landing the page keeps the section in place while blocks above it settle. */
const SETTLE_MS = 1000;

/** The blocks that answer an address, the first one the page has. */
export const SECTION_BLOCKS: Readonly<Record<OfficeSectionAddress, readonly OfficeBlockId[]>> = {
  // While the last vote has no result, its ballot is what the page has of it, above older results.
  // An office won by electoral votes has its results, state by state, in how it is won.
  results: ['lastBallot', 'results', 'electoral'],
};

export type SectionLanding = {
  /** Tells that the page's blocks have been placed, or placed anew. */
  onPlaced: () => void;
  /** Tells that the person moves the page themselves: it is theirs from then on. */
  onTaken: () => void;
};

/**
 * Opens the page at the section its address names (`?section=results`). `land` moves the page to a
 * block and answers false while the block has no place; it is told once whether to take the focus. A
 * page without the section stays at its top.
 */
export function useSectionLanding(
  section: OfficeSectionAddress | null,
  land: (id: OfficeBlockId, first: boolean) => boolean,
): SectionLanding {
  const waiting = useRef<OfficeSectionAddress | null>(section);
  const landed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onTaken = useCallback((): void => {
    waiting.current = null;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const onPlaced = useCallback((): void => {
    if (waiting.current === null) return;
    if (!SECTION_BLOCKS[waiting.current].some((id) => land(id, !landed.current))) return;
    landed.current = true;
    timer.current ??= setTimeout(onTaken, SETTLE_MS);
  }, [land, onTaken]);

  // The same page asked for another time: the address of a page that is already open.
  useEffect(() => {
    waiting.current = section;
    landed.current = false;
    onPlaced();
    return onTaken;
  }, [section, onPlaced, onTaken]);

  return useMemo(() => ({ onPlaced, onTaken }), [onPlaced, onTaken]);
}
