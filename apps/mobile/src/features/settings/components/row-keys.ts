import type { ViewInstance } from 'react-native';

import { menuRowAfterKey } from '@/ui/components/key-group';
import { focusTarget } from '@/ui/focus';

/** The rows of the settings list by their place, for the arrow keys that move through them. */
export type RowKeys = {
  place: (at: number, row: ViewInstance | null) => void;
  focus: (at: number, on: boolean) => void;
  /** Moves the focus where `key` leads from the focused row. False when it leads nowhere. */
  move: (key: string) => boolean;
};

export function newRowKeys(): RowKeys {
  const rows: (ViewInstance | null)[] = [];
  let focused: number | null = null;
  return {
    place: (at, row) => {
      rows[at] = row;
    },
    focus: (at, on) => {
      if (on) {
        focused = at;
      } else if (focused === at) {
        focused = null;
      }
    },
    move: (key) => {
      const next = focused === null ? null : menuRowAfterKey(key, focused, rows.length);
      const row = next === null ? null : (rows[next] ?? null);
      if (row === null) {
        return false;
      }
      focusTarget(row);
      return true;
    },
  };
}
