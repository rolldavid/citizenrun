import { useRef } from 'react';
import type { RefCallback } from 'react';
import type { ViewInstance } from 'react-native';

import type { KeyGroupKey } from './key-group';

/** The step an arrow key takes through the options: on to the next, or back to the one before. */
function stepOf(key: string): 1 | -1 | null {
  switch (key) {
    case 'ArrowDown':
    case 'ArrowRight':
      return 1;
    case 'ArrowUp':
    case 'ArrowLeft':
      return -1;
    default:
      return null;
  }
}

export type RadioKeys = {
  /** The one option in the Tab order: the chosen one, or the first while nothing is chosen. */
  stop: number;
  onKeyDown: (event: KeyGroupKey) => void;
  /** Takes the press target of the option at `index`. */
  refOf: (index: number) => RefCallback<ViewInstance>;
};

/**
 * The keys of a group of options that is one stop in the Tab order: the arrow keys move the choice
 * and the focus with it, round from each end to the other.
 */
export function useRadioKeys(
  values: readonly string[],
  value: string | null,
  onChange: (value: string) => void,
): RadioKeys {
  const targets = useRef<(ViewInstance | null)[]>([]);
  const stop = Math.max(value === null ? -1 : values.indexOf(value), 0);
  return {
    stop,
    onKeyDown: (event) => {
      const step = stepOf(event.key);
      if (step === null || values.length === 0) {
        return;
      }
      event.preventDefault();
      const index = (stop + step + values.length) % values.length;
      const next = values[index];
      if (next === undefined) {
        return;
      }
      if (next !== value) {
        onChange(next);
      }
      targets.current[index]?.focus();
    },
    refOf: (index) => (target) => {
      targets.current[index] = target;
    },
  };
}
