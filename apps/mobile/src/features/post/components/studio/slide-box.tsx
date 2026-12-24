import { SLIDE_BOX_BLEED, SlideBoxDrawing } from '@citizenrun/cards/slide';
import type { SlideBoxLayout } from '@citizenrun/cards/slide';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { AccessibilityActionEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { focusRingStyle } from '@/ui/focus';
import { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { size } from '@/ui/tokens';

import type { BoxPlace } from './box-geometry';
import type { LiveBox } from './live-box';
import { TRUE_WIDTHS } from './slide-picture';
import { useDrawn } from './use-drawn';

const PLACED: ViewStyle = { position: 'absolute', left: 0, top: 0 };
// The selection frame shows where the focus is; the ring stands in for it once the frame is gone.
const NO_RING: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/** Where a box is drawn: at its place, or where the hand that holds it has it. */
function usePlace(
  live: LiveBox,
  place: BoxPlace,
  scale: number,
  drawn: { width: number; height: number },
  origin: { x: number; y: number },
): ReturnType<typeof useDrawn> {
  const { id, x, y, turn } = place;
  const { width, height } = drawn;
  const { x: left, y: top } = origin;
  return useDrawn(() => {
    'worklet';
    const held = live.id.get() === id;
    return {
      transform: [
        { translateX: (held ? live.x.get() : x) - left - width / 2 },
        { translateY: (held ? live.y.get() : y) - top - height / 2 },
        { rotate: `${String(held ? live.turn.get() : turn)}deg` },
        { scale: held ? live.scale.get() / scale : 1 },
      ],
    };
  }, [live, id, x, y, turn, scale, width, height, left, top]);
}

/** One box of the slide in view, drawn by itself so that a hand can move it without a new layout. */
export function SlideBoxView({
  box,
  place,
  live,
  unit,
  origin,
  appears,
}: {
  box: SlideBoxLayout;
  place: BoxPlace;
  live: LiveBox;
  /** Points to a unit of the canvas. */
  unit: number;
  /** The canvas's corner on the stage. */
  origin: { x: number; y: number };
  /** 'in' for a box that was put back, 'out' for one that was removed (MO-box-remove). */
  appears: 'in' | 'out' | null;
}): JSX.Element {
  const points = unit * box.scale;
  const width = (box.width + 2 * SLIDE_BOX_BLEED) * points;
  const height = (box.height + 2 * SLIDE_BOX_BLEED) * points;
  const at = usePlace(live, place, box.scale, { width, height }, origin);
  const [settled, setSettled] = useState(false);
  const shown = appears === null || (appears === 'in') === settled;
  const fade = useFade(shown);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setSettled(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <Animated.View style={[PLACED, TRUE_WIDTHS, { width, height }, at]} pointerEvents="none">
      <Animated.View style={fade}>
        <SlideBoxDrawing box={box} unit={points} />
      </Animated.View>
    </Animated.View>
  );
}

/** What a key press on a focused box asks for; it answers false for a key it leaves alone. */
export type BoxKey = (key: string, large: boolean) => boolean;

/**
 * The stop of a box for the keyboard and for a screen reader: it lies over the box, draws nothing
 * but a focus ring where the box is not selected, and takes no press: the stage does.
 */
export function SlideBoxStop({
  place,
  live,
  scale,
  selected,
  focusTurn,
  label,
  roleLabel,
  hint,
  actions,
  onFocus,
  onKey,
  onAction,
  testID,
}: {
  place: BoxPlace;
  live: LiveBox;
  scale: number;
  selected: boolean;
  /** Takes the focus each time this changes: after typing and after a drag it comes back to the box. */
  focusTurn: number;
  label: string;
  roleLabel: string;
  hint: string;
  actions: readonly { name: string; label: string }[];
  onFocus: () => void;
  onKey: BoxKey;
  onAction: (name: string) => void;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const host = useRef<ViewInstance>(null);
  const [focused, setFocused] = useState(false);
  const width = Math.max(place.width, size.target);
  const height = Math.max(place.height, size.target);
  const at = usePlace(live, place, scale, { width, height }, { x: 0, y: 0 });
  useEffect(() => {
    // On the web alone: a phone's view has no attributes, and no focus of the keyboard's to give.
    const view = host.current;
    if (focusTurn > 0 && view !== null && 'setAttribute' in view) view.focus();
  }, [focusTurn]);
  // The web says what kind of button it is; React Native's types leave the attribute out.
  const described = { 'aria-roledescription': roleLabel };
  return (
    <Animated.View style={[PLACED, { width, height, cursor: 'pointer' }, at]}>
      <View
        ref={host}
        style={[
          { width, height },
          focused && !selected ? focusRingStyle(theme, size.studioFrameRadius) : NO_RING,
        ]}
        focusable={true}
        tabIndex={0}
        accessible={true}
        role="button"
        {...described}
        aria-label={label}
        aria-pressed={selected}
        accessibilityState={{ selected }}
        accessibilityHint={hint}
        accessibilityActions={actions}
        onAccessibilityAction={(event: AccessibilityActionEvent): void => {
          onAction(event.nativeEvent.actionName);
        }}
        onFocus={() => {
          setFocused(true);
          onFocus();
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onKeyDown={(event) => {
          const { key, altKey, ctrlKey, metaKey, shiftKey } = event.nativeEvent;
          if (altKey || ctrlKey || metaKey) return;
          if (!onKey(key, shiftKey)) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        testID={testID}
      />
    </Animated.View>
  );
}
