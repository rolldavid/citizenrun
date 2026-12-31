import { useRecyclingState } from '@shopify/flash-list';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { IconButton } from './icon-button';
import { useListSideRoom } from './list-side-room';

/** The room a pager button takes beside the box: the button and the gap between it and the box. */
const PAGER_ROOM = size.buttonSmall + space.x2;
// What a list keeps beside the box: that room, and how far a button's press target reaches past
// its drawn edge.
const LIST_ROOM = PAGER_ROOM + (size.target - size.buttonSmall) / 2;
// A strip the height of the box, from its edge outward, so a pointer that goes from the box to the
// button never leaves the carousel on the way.
const PAGER: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  width: PAGER_ROOM,
  justifyContent: 'center',
};
const PAGER_PREVIOUS: ViewStyle = { left: -PAGER_ROOM, alignItems: 'flex-start' };
const PAGER_NEXT: ViewStyle = { right: -PAGER_ROOM, alignItems: 'flex-end' };
const INSIDE_PREVIOUS: ViewStyle = { left: size.mediaControlInset, alignItems: 'flex-start' };
const INSIDE_NEXT: ViewStyle = { right: size.mediaControlInset, alignItems: 'flex-end' };
// Shown and hidden by a cut. A hidden button takes no pointer.
const SHOWN: ViewStyle = { opacity: 1, pointerEvents: 'auto' };
const HIDDEN: ViewStyle = { opacity: 0, pointerEvents: 'none' };

export type HoverOrFocusWithin = {
  /** True under a pointer, and while focus is on a part that reports it. */
  visible: boolean;
  /** For the root of what is hovered. */
  rootProps: { onPointerOver: () => void; onPointerLeave: () => void };
  /** For each part inside that takes focus: true when it gains it, false when it loses it. */
  onFocusChange: (focused: boolean) => void;
};

/**
 * Whether what a carousel shows on hover is shown (DS-focus "Hidden until hover"): while a pointer
 * is over its root, and while focus is on a part inside it. It depends on pointer and focus events
 * alone, never on where it runs. `resetKey` is the item the carousel shows: in a recycled cell
 * another item starts with no focus counted (D-178).
 */
export function useHoverOrFocusWithin(resetKey?: string): HoverOrFocusWithin {
  const [hovered, setHovered] = useState(false);
  // How many parts have the focus. Nothing a list lays out depends on it.
  const [focusedCount, setFocusedCount] = useRecyclingState(0, [resetKey]);
  return {
    visible: hovered || focusedCount > 0,
    rootProps: {
      // Not the enter: React tells of none where what lies under a still pointer was drawn anew.
      onPointerOver: () => {
        setHovered(true);
      },
      onPointerLeave: () => {
        setHovered(false);
      },
    },
    onFocusChange: (focused) => {
      // A part that was counted before the cell took another item may still say it lost the focus.
      setFocusedCount((count) => Math.max(0, count + (focused ? 1 : -1)), true);
    },
  };
}

export type CarouselPagerButtonsProps = {
  /** The page in view. */
  index: number;
  count: number;
  /** Called with the page a button asks for: the one before or the one after. */
  onMove: (index: number) => void;
  visible: boolean;
  /** 'outside' (default): beside the box. 'inside': on its edges, always shown, and only where there is a page to go to. */
  place?: 'outside' | 'inside';
  /** True when focus comes to either button, false when it has left both. */
  onFocusChange?: (focused: boolean) => void;
  testID: string;
};

type ButtonFocus = { previous: boolean; next: boolean };

/** Tells the holder when focus has come to the buttons or left them, once for each change. */
function tellOf(
  focus: RefObject<ButtonFocus>,
  told: RefObject<boolean>,
  tell: RefObject<((focused: boolean) => void) | undefined>,
): void {
  const within = focus.current.previous || focus.current.next;
  if (within !== told.current) {
    told.current = within;
    tell.current?.(within);
  }
}

/**
 * The two pager buttons of a carousel (PC6A-18): outside the box's left and right edges, at its
 * middle, never over what the box holds. Shown and hidden by a cut; while hidden they stay in the
 * Tab order, so tabbing onto one shows both. Each is off at its end, and a button turned off while
 * it has the focus is no longer counted as holding it. They stand in the box they page, which the
 * caller draws them in; with one page there are none.
 */
export function CarouselPagerButtons({
  index,
  count,
  onMove,
  visible,
  place = 'outside',
  onFocusChange,
  testID,
}: CarouselPagerButtonsProps): JSX.Element | null {
  const { t } = useTranslation('common');
  const focus = useRef<ButtonFocus>({ previous: false, next: false });
  const told = useRef(false);
  const tell = useRef(onFocusChange);
  useEffect(() => {
    tell.current = onFocusChange;
  });

  // In a list the buttons stand past the edges of the scroller, which would cut them: the list
  // keeps their room.
  const inside = place === 'inside';
  useListSideRoom(count > 1 && !inside ? LIST_ROOM : 0);

  const atStart = index <= 0;
  const atEnd = index >= count - 1;
  // A button turned off loses the focus without a word. Before the frame is drawn, so the buttons
  // go in the frame the page arrives in.
  useLayoutEffect(() => {
    if (atStart) focus.current.previous = false;
    if (atEnd) focus.current.next = false;
    tellOf(focus, told, tell);
  }, [atStart, atEnd]);
  // Buttons that go while one has the focus hold it no longer.
  useEffect(
    () => () => {
      focus.current = { previous: false, next: false };
      tellOf(focus, told, tell);
    },
    [],
  );

  if (count <= 1) {
    return null;
  }
  const shown = visible || inside ? SHOWN : HIDDEN;
  const variant = inside ? 'media' : 'framed';
  return (
    <>
      <View
        style={[
          PAGER,
          inside ? INSIDE_PREVIOUS : PAGER_PREVIOUS,
          inside && atStart ? HIDDEN : shown,
        ]}
      >
        <IconButton
          icon="back"
          variant={variant}
          size="sm"
          label={t('ui.carousel.previous')}
          disabled={atStart}
          onPress={() => {
            onMove(index - 1);
          }}
          onFocusChange={(focused) => {
            focus.current.previous = focused;
            tellOf(focus, told, tell);
          }}
          testID={`${testID}-previous`}
        />
      </View>
      <View style={[PAGER, inside ? INSIDE_NEXT : PAGER_NEXT, inside && atEnd ? HIDDEN : shown]}>
        <IconButton
          icon="chevronRight"
          variant={variant}
          size="sm"
          label={t('ui.carousel.next')}
          disabled={atEnd}
          onPress={() => {
            onMove(index + 1);
          }}
          onFocusChange={(focused) => {
            focus.current.next = focused;
            tellOf(focus, told, tell);
          }}
          testID={`${testID}-next`}
        />
      </View>
    </>
  );
}
