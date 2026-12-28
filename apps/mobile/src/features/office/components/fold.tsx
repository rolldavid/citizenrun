import type { TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { space } from '@/ui/tokens';

const CONTROL: ViewStyle = { alignItems: 'flex-start', marginTop: space.x3 };

/** A list is folded only where that hides more than this: one or two more rows are shown at once. */
const NOT_WORTH_HIDING = 2;

export type Fold = {
  /** How many rows stand now. */
  shown: number;
  /** Null where every row stands from the start. */
  control: { open: boolean; onPress: () => void } | null;
};

/** The first rows of a long list, and the control that shows the rest and folds it again. */
export function useFold(total: number, first: number): Fold {
  const [open, setOpen] = useState(false);
  if (total <= first + NOT_WORTH_HIDING) {
    return { shown: total, control: null };
  }
  return {
    shown: open ? total : first,
    control: {
      open,
      onPress: () => {
        setOpen(!open);
      },
    },
  };
}

/** The control under a folded list; nothing where every row stands. */
export function FoldControl({
  fold: { control },
  total,
  t,
  testID,
}: {
  fold: Fold;
  /** The number of rows, as the control prints it. */
  total: string;
  t: TFunction;
  testID: string;
}): JSX.Element | null {
  return control === null ? null : (
    <View style={CONTROL}>
      <Button
        variant="secondary"
        size="sm"
        label={
          control.open ? t('office:fold.fewer') : t('office:running.showAll', { count: total })
        }
        onPress={control.onPress}
        testID={testID}
      />
    </View>
  );
}
