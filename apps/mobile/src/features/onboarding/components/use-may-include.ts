import type { Level } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ViewInstance, ViewStyle } from 'react-native';

import { QUIET_FOCUS } from '@/ui/components/more-rows';
import type { WebFocusProps } from '@/ui/components/more-rows';
import { focusTarget } from '@/ui/focus';

import { leadingOfEachLevel } from './leading-of-each-level';

/** The item that takes the focus from code, and what its holder needs for it. */
export type Landing<T> = {
  item: T;
  style: ViewStyle;
  props: { ref: RefObject<ViewInstance | null> } & WebFocusProps;
};

/**
 * The districts that may include a person as a list shows them: the first of each level, and the others
 * after them once asked for. The first one that arrives takes the focus, for the control has left.
 */
export function useMayInclude<T>(
  items: readonly T[],
  levelOf: (item: T) => Level,
): {
  shown: readonly T[];
  /** How many wait behind the control. */
  waiting: number;
  /** Null before the others were asked for. */
  landing: Landing<T> | null;
  onMore: (() => void) | null;
} {
  const [all, setAll] = useState(false);
  const landingRef = useRef<ViewInstance>(null);
  const { leading, others } = leadingOfEachLevel(items, levelOf);
  const first = others[0];
  useEffect(() => {
    if (all && landingRef.current !== null) focusTarget(landingRef.current);
  }, [all]);
  return {
    shown: all ? [...leading, ...others] : leading,
    waiting: all ? 0 : others.length,
    landing:
      all && first !== undefined
        ? { item: first, style: QUIET_FOCUS, props: { ref: landingRef, tabIndex: -1 } }
        : null,
    onMore:
      all || others.length === 0
        ? null
        : () => {
            setAll(true);
          },
  };
}
