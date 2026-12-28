import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useHoverOrFocusWithin } from '@/ui/components/carousel-pager';
import { isElement, pageOf } from '@/ui/components/focus-rest';
import { isKeyboardFocus } from '@/ui/focus';
import { space } from '@/ui/tokens';

import { openShare } from '../view-models/share-store';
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

/** Tells `tell` of the focus a keyboard brings and takes away again. A press says nothing. */
function useKeyboardFocus(
  host: RefObject<ViewInstance | null>,
  tell: (focused: boolean) => void,
): (focused: boolean) => void {
  const told = useRef(false);
  return (focused) => {
    const page = pageOf(host.current);
    const keys = focused && isKeyboardFocus(page === null ? null : page.activeElement);
    if (keys === told.current) return;
    told.current = keys;
    tell(keys);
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
  const onFocusChange = useKeyboardFocus(host, within.onFocusChange);
  const icon = (
    <View
      style={[own ? null : PLACE, within.visible || stands ? SHOWN : HIDDEN]}
      testID={`${testID}-place`}
    >
      <ShareButton
        target={target}
        name={name}
        variant="framed"
        size="sm"
        onFocusChange={onFocusChange}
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
        onFocusChange,
        icon: own ? icon : null,
      })}
      {own ? null : icon}
    </View>
  );
}
