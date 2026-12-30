import type { JSX } from 'react';
import type { GestureResponderEvent, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { isModifiedPress } from '@/ui/modified-press';

import type { LandingWay } from '../view-models/landing.types';

import { Near } from './near';

/**
 * A way into Explore: a link, so a browser can open it in a new tab. A plain press goes the page's own
 * way there.
 */
export function WayIn({
  way,
  onNear,
  style,
  ...look
}: {
  way: LandingWay;
  /** A press on it is near. */
  onNear: () => void;
  style?: ViewStyle;
  label: string;
  size: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
  testID: string;
}): JSX.Element {
  const press = (event: GestureResponderEvent): void => {
    if (isModifiedPress(event)) return;
    event.preventDefault();
    way.onPress();
  };
  return (
    <Near onNear={onNear} {...(style === undefined ? {} : { style })}>
      <Button variant="onHero" href={way.href} onPressEvent={press} {...look} />
    </Near>
  );
}
