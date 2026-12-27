import { useEffect, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { focusTarget } from '@/ui/focus';
import { space } from '@/ui/tokens';

import { Button } from './button';

/** What only the web reads of a holder that takes focus from code and is no stop for the Tab key. */
export type WebFocusProps = { tabIndex?: -1 };

const MORE: ViewStyle = { flexDirection: 'row', marginTop: space.x2 };
// The holder takes focus from code and is no control, so it draws no ring.
export const QUIET_FOCUS: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/** The rows a long list opens with, and how many more each time. */
export const FIRST_ROWS = 20;

/**
 * The first rows of a long list, and the next ones each time the reader asks. The first row that
 * arrives takes the focus, because the control that brought it can leave.
 */
export function useFirstRows(total: number): {
  shown: number;
  /** The place of the row that takes the focus; null before the reader has asked for more. */
  landing: number | null;
  landingRef: RefObject<ViewInstance | null>;
  onMore: (() => void) | null;
} {
  const [shown, setShown] = useState(FIRST_ROWS);
  const [landing, setLanding] = useState<number | null>(null);
  const landingRef = useRef<ViewInstance>(null);
  useEffect(() => {
    if (landing !== null && landingRef.current !== null) focusTarget(landingRef.current);
  }, [landing]);
  return {
    shown: Math.min(shown, total),
    landing,
    landingRef,
    onMore:
      shown >= total
        ? null
        : () => {
            setLanding(shown);
            setShown(shown + FIRST_ROWS);
          },
  };
}

/** The control under a list that has more rows; nothing when every row stands. */
export function MoreRows({
  label,
  accessibilityLabel,
  onMore,
  testID,
}: {
  label: string;
  /** Names the list, so that one page's controls are told apart by their names. */
  accessibilityLabel: string;
  onMore: (() => void) | null;
  testID: string;
}): JSX.Element | null {
  return onMore === null ? null : (
    <View style={MORE}>
      <Button
        variant="secondary"
        size="sm"
        label={label}
        accessibilityLabel={accessibilityLabel}
        onPress={onMore}
        testID={testID}
      />
    </View>
  );
}
