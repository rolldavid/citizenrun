import { createContext, useContext, useLayoutEffect } from 'react';

/** Counts one more view over the shell; what it gives back counts it out. */
export type CoverShell = () => () => void;

const coversNothing: CoverShell = () => () => undefined;

export const CoverShellContext = createContext<CoverShell>(coversNothing);

/**
 * While `on`, a view of a screen stands over the whole window: the shell draws its bars under its
 * content and holds them out of the keyboard's reach. Outside a shell there is nothing to cover.
 */
export function useCoverShell(on: boolean): void {
  const cover = useContext(CoverShellContext);
  useLayoutEffect(() => (on ? cover() : undefined), [cover, on]);
}
