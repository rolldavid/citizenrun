import { useCallback, useEffect, useMemo, useRef } from 'react';

/** How long after its first landing the page keeps the section in place while blocks above it settle. */
const SETTLE_MS = 1000;

export type SectionLanding = {
  /** Tells that the page's blocks have been placed, or placed anew. */
  onPlaced: () => void;
  /** Tells that the person moves the page themselves: it is theirs from then on. */
  onTaken: () => void;
};

/**
 * Opens a page at the section its address names. `blocks` are the blocks that answer each address, the
 * first one the page has. `land` moves the page to a block and answers false while the block has no
 * place; it is told once whether to take the focus. A page without the section stays at its top.
 */
export function useSectionLanding<Section extends string, Block extends string>(
  section: Section | null,
  blocks: Readonly<Record<Section, readonly Block[]>>,
  land: (id: Block, first: boolean) => boolean,
): SectionLanding {
  const waiting = useRef<Section | null>(section);
  const landed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onTaken = useCallback((): void => {
    waiting.current = null;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const onPlaced = useCallback((): void => {
    if (waiting.current === null) return;
    if (!blocks[waiting.current].some((id) => land(id, !landed.current))) return;
    landed.current = true;
    timer.current ??= setTimeout(onTaken, SETTLE_MS);
  }, [blocks, land, onTaken]);

  // The same page asked for another time: the address of a page that is already open.
  useEffect(() => {
    waiting.current = section;
    landed.current = false;
    onPlaced();
    return onTaken;
  }, [section, onPlaced, onTaken]);

  return useMemo(() => ({ onPlaced, onTaken }), [onPlaced, onTaken]);
}
