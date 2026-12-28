import { SLIDE_BOX_BLEED, SlideBoxDrawing } from '@citizenrun/cards/slide';
import type { SlideItemLayout } from '@citizenrun/cards/slide';
import { useEffect, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { AccessibilityActionEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { focusRingStyle } from '@/ui/focus';
import { useFade, useSpringScale } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { size } from '@/ui/tokens';

import type { BoxPlace } from './box-geometry';
import { byKeyboard } from './by-keyboard';
import type { LiveBox } from './live-box';
import { TRUE_WIDTHS } from './slide-picture';
import { useDrawn } from './use-drawn';

/** How much of the bin a box takes when it is in it. */
const IN_BIN = 0.7;

const PLACED: ViewStyle = { position: 'absolute', left: 0, top: 0 };
// The selection frame shows where the focus is; the ring stands in for it once the frame is gone.
const NO_RING: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/** How small a sticker is as it lands. */
const POP_FROM = 0.4;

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
  // As large as what it goes into.
  const small = (size.studioBin * IN_BIN) / Math.max(width, height);
  return useDrawn(() => {
    'worklet';
    const held = live.id.get() === id;
    const sink = held ? live.sink.get() : 0;
    const atX = held ? live.x.get() : x;
    const atY = held ? live.y.get() : y;
    // Let go, it settles from the lift it had; over the bin it goes small into it.
    const lift = live.last.get() === id ? live.lift.get() : 1;
    const drawn = (held ? live.scale.get() / scale : 1) * lift;
    return {
      transform: [
        { translateX: atX + (live.binX.get() - atX) * sink - left - width / 2 },
        { translateY: atY + (live.binY.get() - atY) * sink - top - height / 2 },
        { rotate: `${String(held ? live.turn.get() : turn)}deg` },
        { scale: drawn * (1 - sink) + Math.min(drawn, small) * sink },
      ],
    };
  }, [live, id, x, y, turn, scale, width, height, left, top, small]);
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
  box: SlideItemLayout;
  place: BoxPlace;
  live: LiveBox;
  /** Points to a unit of the canvas. */
  unit: number;
  /** The canvas's corner on the stage. */
  origin: { x: number; y: number };
  /**
   * 'in' for a box that was put back, 'out' for one that was removed (MO-box-remove), 'pop' for a
   * sticker that was just put on the slide.
   */
  appears: 'in' | 'out' | 'pop' | null;
}): JSX.Element {
  const points = unit * box.scale;
  const width = (box.width + 2 * SLIDE_BOX_BLEED) * points;
  const height = (box.height + 2 * SLIDE_BOX_BLEED) * points;
  const at = usePlace(live, place, box.scale, { width, height }, origin);
  const [settled, setSettled] = useState(false);
  const shown = appears === null || (appears !== 'out') === settled;
  const fade = useFade(shown);
  const pop = useSpringScale(appears === 'pop' && settled ? 'pop' : null, POP_FROM);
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
        <Animated.View style={appears === 'pop' ? pop : null}>
          <SlideBoxDrawing box={box} unit={points} />
        </Animated.View>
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
  fingers,
  focusTurn,
  takenRef,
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
  /** A finger has the slide: nothing is drawn round a box, though the focus came back to it. */
  fingers: boolean;
  /** Takes the focus each time this changes: after typing and after a drag it comes back to the box. */
  focusTurn: number;
  /** The last of these turns that a box of the slide has taken. */
  takenRef: RefObject<number>;
  label: string;
  roleLabel: string;
  hint: string;
  actions: readonly { name: string; label: string }[];
  /** `keys`: the focus came from the keyboard. */
  onFocus: (keys: boolean) => void;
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
    if (focusTurn <= takenRef.current) return;
    takenRef.current = focusTurn;
    if (view !== null && 'setAttribute' in view) view.focus();
  }, [focusTurn, takenRef]);
  // The web says what kind of button it is; React Native's types leave the attribute out.
  const described = { 'aria-roledescription': roleLabel };
  return (
    <Animated.View style={[PLACED, { width, height }, at]}>
      <View
        ref={host}
        style={[
          { width, height },
          focused && !selected && !fingers
            ? focusRingStyle(theme, size.studioFrameRadius)
            : NO_RING,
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
        onFocus={(event) => {
          setFocused(true);
          onFocus(byKeyboard(event.target));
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
