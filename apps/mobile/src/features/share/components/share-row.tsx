import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { openShare } from '@/lib/shares-open';
import { useHoverOrFocusWithin } from '@/ui/components/carousel-pager';
import { isElement, pageOf } from '@/ui/components/focus-rest';
import { isKeyboardFocus } from '@/ui/focus';
import { space } from '@/ui/tokens';

import type { ShareTarget } from '../view-models/share-sheet.types';

import { ShareButton } from './share-button';

const PLACE: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  right: space.x2,
  justifyContent: 'center',
};
const SHOWN: ViewStyle = { opacity: 1, pointerEvents: 'auto' };
const HIDDEN: ViewStyle = { opacity: 0, pointerEvents: 'none' };

export type ShareRowProps = {
  target: ShareTarget;
  /** What the row says, for the control's name: "Share Dana Okafor". */
  name: string;
  testID: string;
  /** The row puts the icon in a place of its own. Left out, it stands over the row's end, in the middle. */
  own?: boolean;
  /** The row. Its press target takes both, so the icon stands while the keyboard is on the row too, and never for a press. */
  children: (row: {
    onLongPress: () => void;
    onFocusChange: (focused: boolean) => void;
    /** The icon, for a row with a place of its own for it. */
    icon: ReactNode;
  }) => ReactNode;
};

/**
 * Whether the share icon of a row has to stand in view on a phone: a screen reader there passes over
 * what cannot be seen. A page reads a hidden button out as it is.
 */
function useStandsForReader(host: RefObject<ViewInstance | null>): boolean {
  const [stands, setStands] = useState(false);
  useEffect(() => {
    const inPage: unknown = host.current;
    if (isElement(inPage)) return undefined;
    let current = true;
    const heard = AccessibilityInfo.addEventListener('screenReaderChanged', setStands);
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (current) setStands(on);
    });
    return () => {
      current = false;
      heard.remove();
    };
  }, [host]);
  return stands;
}

/**
 * Tells `tell` of the focus a keyboard brings and takes away again. A press on the row says nothing.
 * One on the icon, which then stands in view, keeps it there: the press moves the focus before it is
 * over, and an icon that went with it would leave the press on nothing.
 */
function useCountedFocus(
  host: RefObject<ViewInstance | null>,
  tell: (focused: boolean) => void,
): {
  onRow: (focused: boolean) => void;
  onIcon: (focused: boolean) => void;
  onIconDown: () => void;
} {
  const told = useRef(false);
  const pressing = useRef(false);
  const say = (counts: boolean): void => {
    if (counts === told.current) return;
    told.current = counts;
    tell(counts);
  };
  const byKeys = (): boolean => {
    const page = pageOf(host.current);
    return isKeyboardFocus(page === null ? null : page.activeElement);
  };
  return {
    onRow: (focused) => {
      say(focused && byKeys());
    },
    onIcon: (focused) => {
      say(focused && (pressing.current || byKeys()));
      if (!focused) pressing.current = false;
    },
    onIconDown: () => {
      pressing.current = true;
    },
  };
}

/**
 * A row whose thing can be shared: under a pointer, and with the keyboard's focus on it, the share
 * icon stands at its end; a long press opens the window on a phone; and a screen reader meets a
 * button that names what it shares.
 */
export function ShareRow({
  target,
  name,
  testID,
  own = false,
  children,
}: ShareRowProps): JSX.Element {
  const within = useHoverOrFocusWithin(`${target.type}|${target.key}`);
  const host = useRef<ViewInstance | null>(null);
  const stands = useStandsForReader(host);
  const focus = useCountedFocus(host, within.onFocusChange);
  const icon = (
    <View
      style={[own ? null : PLACE, within.visible || stands ? SHOWN : HIDDEN]}
      onPointerDown={focus.onIconDown}
      testID={`${testID}-place`}
    >
      <ShareButton
        target={target}
        name={name}
        variant="framed"
        size="sm"
        onFocusChange={focus.onIcon}
        testID={testID}
      />
    </View>
  );
  return (
    <View ref={host} {...within.rootProps}>
      {children({
        onLongPress: () => {
          openShare(target);
        },
        onFocusChange: focus.onRow,
        icon: own ? icon : null,
      })}
      {own ? null : icon}
    </View>
  );
}
