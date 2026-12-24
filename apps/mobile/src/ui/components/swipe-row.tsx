import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { AccessibilityActionEvent, ViewInstance, ViewStyle } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from 'react-native-gesture-handler';
import Animated, { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { useSwipeReveal } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';
import { useTouchAction } from '@/ui/touch-action';

import { ListRow } from './list-row';
import type { ListRowProps } from './list-row';
import { Pressable } from './pressable';
import { Text } from './text';

export type SwipeRowProps = {
  row: ListRowProps;
  /** Two at most, in the order they are drawn from the left. */
  actions: readonly {
    id: string;
    label: string;
    emphasis: 'primary' | 'secondary';
    onSelect: () => void;
  }[];
  /** The ids a screen names for its action blocks, by action id (D-522). */
  partTestIDs?: Partial<Record<string, string>>;
  testID: string;
};

/** The most actions a row uncovers. */
const MAX_ACTIONS = 2;
/** How far the finger travels sideways before the row follows it, and up or down before it gives up. */
const SLOP = space.x2;
const EITHER_WAY: [number, number] = [-SLOP, SLOP];

// The root of the gesture is as high as the row, not the screen.
const ROOT: ViewStyle = { alignSelf: 'stretch' };
const FRAME: ViewStyle = { overflow: 'hidden' };
// Behind the row, at its right edge, from its top to its bottom.
const ACTIONS: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  flexDirection: 'row',
};
const BLOCK: ViewStyle = {
  flex: 1,
  width: size.swipeAction,
  alignItems: 'center',
  justifyContent: 'center',
  paddingHorizontal: space.x2,
};
// Over the open row, laid as a row so the press target inside it is as high as the row.
const COVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  flexDirection: 'row',
};

/** What a browser hands a listener: it can be refused and kept from going further. */
type PointerNews = {
  /** How many presses of a pointer made a click: 0 for one made from the keyboard. */
  detail?: number;
  /** Where the pointer was, in the window. */
  clientX?: number;
  clientY?: number;
  preventDefault: () => void;
  stopPropagation: () => void;
};

type PointerListener = (event: PointerNews) => void;

/**
 * An element that says when a browser starts a drag of its own and when it clicks: the web's is
 * one, a phone's view is not.
 */
type PointerHost = {
  addEventListener: (
    type: 'dragstart' | 'click',
    listener: PointerListener,
    capture?: boolean,
  ) => void;
  removeEventListener: (
    type: 'dragstart' | 'click',
    listener: PointerListener,
    capture?: boolean,
  ) => void;
  getBoundingClientRect: () => { left: number; right: number; top: number; bottom: number };
};

function isPointerHost(host: unknown): host is PointerHost {
  return (
    typeof host === 'object' &&
    host !== null &&
    'addEventListener' in host &&
    typeof host.addEventListener === 'function' &&
    'removeEventListener' in host &&
    typeof host.removeEventListener === 'function' &&
    'getBoundingClientRect' in host &&
    typeof host.getBoundingClientRect === 'function'
  );
}

/** True for a click whose pointer was let go off the element: one that went down on it and left. */
function letGoOutside(host: PointerHost, event: PointerNews): boolean {
  if (event.clientX === undefined || event.clientY === undefined) return false;
  const box = host.getBoundingClientRect();
  return (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  );
}

function refuseDrag(event: PointerNews): void {
  event.preventDefault();
}

/**
 * C-SwipeRow: a list row that slides left to uncover one or two actions, as flat blocks the full
 * height of the row: the first in the brand color, a second one outlined. The row follows the
 * finger and stops at the blocks; let go past half their width it settles open, and otherwise
 * closed. A swipe, however long, never runs an action: only a press on a block does, and the row
 * closes first. A press on the open row closes it and follows nothing. A drag up or down is the
 * list's, so the list still scrolls. While the row is closed its blocks take no focus and no screen
 * reader meets them; every action is also an accessibility action of the row. The row stands on
 * the surface that holds it. A mouse slides the row as a finger does: a browser would drag the
 * row's link as a thing of its own and take the pointer, and would send the release that ends a
 * slide to the link as a click, so the row refuses that drag and keeps that click from the link.
 * The row holds a pointer that went down on it, so it also keeps from the link the click of a
 * mouse let go somewhere else: leaving the row is still how a press is taken back.
 */
export function SwipeRow({ row, actions, partTestIDs, testID }: SwipeRowProps): JSX.Element {
  if (__DEV__ && actions.length > MAX_ACTIONS) {
    throw new Error('A swipe row uncovers two actions at most.');
  }
  const theme = useTheme();
  const { t } = useTranslation('common');
  const openWidth = actions.length * size.swipeAction;
  const { offset, style, settle } = useSwipeReveal(openWidth);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [frameWidth, setFrameWidth] = useState(0);
  // Where the row stood when the finger began to move it, less how far the finger had gone by then.
  const start = useSharedValue(0);
  // The finger that is down has moved the row: its release is no press.
  const dragged = useRef(false);
  const held = useRef<ViewInstance>(null);

  useEffect(() => {
    const host: unknown = held.current;
    if (!isPointerHost(host)) return undefined;
    // The release of a mouse that moved the row is a click on what it went down on, and so is the
    // release of one that left the row: no press. A click made from the keyboard is neither.
    const keepFromLink = (event: PointerNews): void => {
      const slid = dragged.current;
      dragged.current = false;
      if (event.detail === 0) return;
      if (!slid && !letGoOutside(host, event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    host.addEventListener('dragstart', refuseDrag);
    // Before the link hears of it.
    host.addEventListener('click', keepFromLink, true);
    return () => {
      host.removeEventListener('dragstart', refuseDrag);
      host.removeEventListener('click', keepFromLink, true);
    };
  }, []);

  const fingerDown = useCallback((): void => {
    dragged.current = false;
  }, []);
  const dragStarted = useCallback((): void => {
    dragged.current = true;
    setDragging(true);
  }, []);
  const dragEnded = useCallback((opens: boolean): void => {
    setDragging(false);
    setOpen(opens);
  }, []);
  const close = useCallback((): void => {
    setOpen(false);
    scheduleOnUI(settle, false);
  }, [settle]);

  const pan = usePanGesture(
    useTouchAction('pan-y', {
      // Sideways only: a drag up or down fails here and scrolls the list.
      activeOffsetX: EITHER_WAY,
      failOffsetY: EITHER_WAY,
      enabled: actions.length > 0,
      onBegin: () => {
        'worklet';
        scheduleOnRN(fingerDown);
      },
      onActivate: (event) => {
        'worklet';
        // The row starts from where it stands, with no jump over the slop the finger has crossed.
        start.set(offset.get() - event.translationX);
        scheduleOnRN(dragStarted);
      },
      onUpdate: (event) => {
        'worklet';
        // It stops at the blocks: a longer swipe uncovers nothing more and runs nothing.
        offset.set(Math.min(Math.max(start.get() + event.translationX, -openWidth), 0));
      },
      onDeactivate: () => {
        'worklet';
        const opens = offset.get() < -openWidth / 2;
        settle(opens);
        scheduleOnRN(dragEnded, opens);
      },
    }),
  );

  const floating = row.form === 'floating';
  return (
    <GestureHandlerRootView style={ROOT} testID={testID}>
      <View
        style={FRAME}
        onLayout={(event) => {
          setFrameWidth(event.nativeEvent.layout.width);
        }}
      >
        <View
          style={ACTIONS}
          testID={`${testID}-actions`}
          aria-hidden={!open}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        >
          {actions.map((action) => {
            const primary = action.emphasis === 'primary';
            return (
              <Pressable
                key={action.id}
                role="button"
                label={action.label}
                feedback="none"
                radius={radius.none}
                focusable={open}
                testID={partTestIDs?.[action.id] ?? `${testID}-${action.id}`}
                onPress={() => {
                  close();
                  action.onSelect();
                }}
              >
                {({ hovered, pressed }) => (
                  <View
                    style={[
                      BLOCK,
                      primary
                        ? {
                            backgroundColor:
                              hovered || pressed ? theme.color.brandHover : theme.color.brand,
                          }
                        : {
                            backgroundColor: pressed
                              ? theme.color.pressedBg
                              : hovered
                                ? theme.color.hoverBg
                                : theme.color.surface,
                            borderWidth: rule.hairline,
                            borderColor: theme.color.ruleSoft,
                          },
                    ]}
                  >
                    <Text role="label" tone={primary ? 'onBrand' : 'primary'} align="center">
                      {action.label}
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
        {/* The page under the row still scrolls up and down in a browser. */}
        <GestureDetector gesture={pan} touchAction="pan-y">
          <Animated.View
            collapsable={false}
            style={[floating ? null : { backgroundColor: theme.color.surface }, style]}
            testID={`${testID}-row`}
          >
            {/* What a swipe does, for a person who does not swipe. */}
            <View
              ref={held}
              accessibilityActions={actions.map((action) => ({
                name: action.id,
                label: action.label,
              }))}
              onAccessibilityAction={(event: AccessibilityActionEvent): void => {
                actions.find((action) => action.id === event.nativeEvent.actionName)?.onSelect();
              }}
            >
              <ListRow {...row} />
            </View>
            {open || dragging ? (
              <View style={COVER}>
                <Pressable
                  role="button"
                  label={t('ui.close')}
                  feedback="none"
                  radius={radius.none}
                  // A pointer closes the row here; the keyboard never opened it.
                  focusable={false}
                  testID={`${testID}-cover`}
                  onPress={() => {
                    // The release of a finger that moved the row is no press.
                    if (dragged.current) {
                      dragged.current = false;
                      return;
                    }
                    close();
                  }}
                >
                  <View style={{ width: frameWidth }} />
                </Pressable>
              </View>
            ) : null}
          </Animated.View>
        </GestureDetector>
      </View>
    </GestureHandlerRootView>
  );
}
