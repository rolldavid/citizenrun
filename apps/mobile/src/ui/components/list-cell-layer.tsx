import { createContext, useContext, useEffect, useState } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, StyleProp, ViewInstance, ViewStyle } from 'react-native';

import { z } from '@/ui/tokens';

/** Asks the cell to stand above its neighbours, or says it need not any more. */
type Raise = (raised: boolean) => void;

const CellRaiseContext = createContext<Raise | null>(null);

// Each cell of a list is a layer of its own, and a later cell is drawn over what an earlier one
// draws outside its box. While something a cell holds shows a bubble under its control, the cell
// stands above its neighbours.
const RAISED: ViewStyle = { zIndex: z.popover };

/** What the list library hands the view of a cell: its place, and the callbacks it measures by. */
export type ListCellLayerProps = {
  ref?: Ref<ViewInstance>;
  style?: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
  /** The item's place in the list; the cell does not use it. */
  index?: number;
  children?: ReactNode;
};

/**
 * The view of one cell of C-List: the library's own view, which what the cell holds can raise
 * above the cells beside it (`useRaiseListCell`).
 */
export function ListCellLayer({ ref, style, onLayout, children }: ListCellLayerProps): JSX.Element {
  // How many of the things the cell holds ask for it now.
  const [asks, setAsks] = useState(0);
  // One function for the life of the cell: what asks does so once, whatever the cell renders.
  const [raise] = useState<Raise>(() => (raised: boolean): void => {
    setAsks((count) => Math.max(0, count + (raised ? 1 : -1)));
  });
  return (
    <CellRaiseContext.Provider value={raise}>
      <View
        {...(ref === undefined ? {} : { ref })}
        {...(onLayout === undefined ? {} : { onLayout })}
        style={asks > 0 ? [style, RAISED] : style}
      >
        {children}
      </View>
    </CellRaiseContext.Provider>
  );
}

/**
 * Keeps the list cell this is drawn in above its neighbours while `raised` is true: what a
 * tooltip needs for a bubble that hangs under its control, over the next cell. Outside a list it
 * does nothing.
 */
export function useRaiseListCell(raised: boolean): void {
  const raise = useContext(CellRaiseContext);
  useEffect(() => {
    if (raise === null || !raised) {
      return undefined;
    }
    raise(true);
    return () => {
      raise(false);
    };
  }, [raise, raised]);
}
