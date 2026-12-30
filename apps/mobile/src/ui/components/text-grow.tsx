import { useMemo } from 'react';
import type { JSX, ReactNode } from 'react';

import { TextGrowContext } from './text';

/** Only the web reads it; a phone breaks its lines by the two props beside the style. */
const EVEN_LINES = { textWrap: 'balance' } as const;
const EVEN_BREAKS = { lineBreakStrategyIOS: 'push-out', textBreakStrategy: 'balanced' } as const;

/**
 * Draws the C-Text under it `by` times as large, over the size the reader chose: words that grow with
 * the window. With `even` their lines come out about as long as each other, and no word is left alone
 * on the last.
 */
export function TextGrow({
  by = 1,
  even = false,
  children,
}: {
  by?: number;
  even?: boolean;
  children: ReactNode;
}): JSX.Element {
  const value = useMemo(
    () => (even ? { by, style: EVEN_LINES, props: EVEN_BREAKS } : { by }),
    [by, even],
  );
  return <TextGrowContext.Provider value={value}>{children}</TextGrowContext.Provider>;
}
