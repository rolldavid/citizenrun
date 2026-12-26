import { useState } from 'react';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';

/**
 * True where what `open` says is open is drawn in its phone form, false for its wider one. It has
 * the form of the window it opened in until it closes: a phone that is turned on its side passes the
 * compact width, and the other form would mount the content anew and lose what was typed or chosen
 * in it.
 */
export function useKeptForm(open: boolean): boolean {
  const compact = useBreakpoint().breakpoint === 'compact';
  const [kept, setKept] = useState(compact);
  if (!open && kept !== compact) {
    setKept(compact);
  }
  return kept;
}
