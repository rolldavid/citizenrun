import { Link } from 'expo-router';
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import { Pressable as NativePressable, View } from 'react-native';
import type {
  AccessibilityActionEvent,
  GestureResponderEvent,
  Insets,
  KeyDownEvent,
  ViewInstance,
  ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';

import { noteOpener } from '@/lib/opener';
import { assertRouterPath } from '@/lib/router-path';
import { focusRingStyle, isKeyboardFocus } from '@/ui/focus';
import { playHaptic } from '@/ui/haptic';
import type { HapticName } from '@/ui/haptic';
import { usePressMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { gesture, radius, rule, size } from '@/ui/tokens';

/** The free room over and under a drawing, up to the next target. A side left out has enough. */
export type TargetRoom = { top?: number; bottom?: number };

/** The two corners a control has square, at its start or at its end. */
export type SquareCorners =
  | { borderTopLeftRadius: 0; borderBottomLeftRadius: 0 }
  | { borderTopRightRadius: 0; borderBottomRightRadius: 0 };

export type PressableProps = {
  /** Called with nothing: a caller's own function is never handed the press event. */
  onPress?: () => void;
  /**
   * Called with the press event, before `onPress`. With `href`, a handler that calls
   * `event.preventDefault()` keeps the link from being followed.
   */
  onPressEvent?: (event: GestureResponderEvent) => void;
  /** Called with nothing, as `onPress` is. */
  onLongPress?: () => void;
  /** An in-app path, or with `external` an outside https:// URL: renders a link, an anchor on the web. */
  href?: string;
  /** Default false. True: `href` opens outside the app, on the web in a new tab. */
  external?: boolean;
  disabled?: boolean;
  /** Default 'move' (MO-press): the content scales, and nothing moves, whatever the name says. */
  feedback?: 'move' | 'fill' | 'moveAndFill' | 'none';
  /** Default 'control' (scale.press); 'icon' takes scale.pressIcon, for an icon button. */
  pressScale?: 'control' | 'icon';
  /** Default 'none'; 'fill' paints hoverBg under a pointer. */
  hover?: 'fill' | 'none';
  /** Look only. True: as tall as the box it stands in, beside a taller neighbour. Default false. */
  stretch?: boolean;
  /** Look only. True: never wider than its box, so one long word in it breaks. Default false. */
  within?: boolean;
  /** The visible size, from which the hit slop up to the smallest target is worked out. */
  drawn?: { width: number; height: number };
  /**
   * With `drawn`: how far the target may reach above and below the drawing before it meets the next
   * target. What one side has no room for is taken on the other. Without it both sides reach alike.
   */
  room?: TargetRoom;
  /** Played on press. */
  haptic?: HapticName;
  /** Default radius.control: the corner radius of the control's box; the focus ring and the fills follow it. */
  radius?: number;
  /**
   * Look only. The square corners at the side where another control goes on in the same outline: the
   * fills and the focus ring end there in a straight line, and a fill stays whole while the content
   * scales.
   */
  joins?: SquareCorners;
  /**
   * Look only. How far the fills and the focus ring reach past the content at its left and right,
   * for a row whose words stand on the edge of a column: the content stays where it is.
   */
  outset?: number;
  /** The control touches the window's edge, which would cut a ring round it: the ring is drawn inside its box. */
  ringInside?: boolean;
  /** The active item of a navigation list (C-TabBar, C-Rail). */
  current?: boolean;
  /**
   * Default true. False takes the control out of the Tab order: it still answers presses and takes
   * focus from code, as one option of a group that is a single Tab stop does.
   */
  focusable?: boolean;
  /**
   * What an iPhone's screen reader does with a double tap. Only for a control in a box that lets every
   * touch through: without it the reader touches the middle of the control, and what lies under it.
   */
  onAccessibilityTap?: () => void;
  /** Called with true when the control gains focus and false when it loses it. */
  onFocusChange?: (focused: boolean) => void;
  role:
    | 'button'
    | 'link'
    | 'checkbox'
    | 'radio'
    | 'switch'
    | 'tab'
    | 'menuitem'
    | 'option'
    | 'combobox';
  /** The accessible name. */
  label: string;
  hint?: string;
  state?: { selected?: boolean; checked?: boolean; expanded?: boolean; busy?: boolean };
  testID: string;
  /** Reaches the press target itself, so a caller can move focus to it. */
  ref?: Ref<ViewInstance>;
  /**
   * What the control looks like where that is a picture: it lies under the target and never in it,
   * it scales with a press, and no screen reader meets it. Words drawn in a picture are then no part
   * of the control's text, which its name has to hold.
   */
  picture?: ReactNode;
  children?:
    | ReactNode
    | ((s: {
        pressed: boolean;
        hovered: boolean;
        /** True for a focus the keyboard gave, which is the one the ring shows for. */
        focused: boolean;
        /** Pressed under reduced motion: the control shows its pressed fill instead of scaling (PC6A-21). */
        swapsFill: boolean;
      }) => ReactNode);
};

/** An interaction state forced from outside: a hover, a press or a focus no prop can express. */
export type InteractionPreviewState = { pressed?: boolean; hovered?: boolean; focused?: boolean };

const PreviewContext = createContext<InteractionPreviewState>({});

/** Shows every C-Pressable under it in a forced state. Only the gallery and tests render it. */
export function InteractionPreview(props: {
  state: InteractionPreviewState;
  children: ReactNode;
}): JSX.Element {
  return <PreviewContext.Provider value={props.state}>{props.children}</PreviewContext.Provider>;
}

/** The interaction state forced on the tree it is called in; none outside a preview. */
export function useInteractionPreview(): InteractionPreviewState {
  return useContext(PreviewContext);
}

const GradientSurfaceContext = createContext(false);

/**
 * Tells every C-Pressable under it that it stands on a gradient surface, where the focus ring is
 * drawn in focusRingOnHero. Only C-GradientSurface renders it.
 */
export function OnGradientSurface(props: { children: ReactNode }): JSX.Element {
  return (
    <GradientSurfaceContext.Provider value={true}>{props.children}</GradientSurfaceContext.Provider>
  );
}

/** True where the caller is drawn on a gradient surface. */
export function useOnGradientSurface(): boolean {
  return useContext(GradientSurfaceContext);
}

/**
 * The hit slop that brings a drawing smaller than the smallest target up to it, on each axis. It
 * never reaches past the room it is given, so two targets one over the other do not overlap.
 */
export function hitSlopFor(
  drawn: { width: number; height: number } | undefined,
  room: TargetRoom = {},
): Insets | undefined {
  if (drawn === undefined) {
    return undefined;
  }
  const { top: over = Infinity, bottom: under = Infinity } = room;
  const missing = Math.max(0, size.target - drawn.height);
  const top = Math.min(over, Math.max(missing / 2, missing - under));
  const bottom = Math.min(under, missing - top);
  const horizontal = Math.max(0, (size.target - drawn.width) / 2);
  return { top, bottom, left: horizontal, right: horizontal };
}

/**
 * The hit slop as a clear box inside the target, under the content, that reaches past the drawing
 * by the same insets. The web has no hit slop, and a phone ends one at the bounds of the control's
 * parent; a box that belongs to the target is pressed wherever it shows. Undefined when the drawing
 * meets the target.
 */
function reachFor(slop: Insets | undefined): ViewStyle | undefined {
  const { top = 0, bottom = 0, left = 0, right = 0 } = slop ?? {};
  if (top <= 0 && bottom <= 0 && left <= 0 && right <= 0) {
    return undefined;
  }
  return { position: 'absolute', top: -top, bottom: -bottom, left: -left, right: -right };
}

/** True for a press target that can be clicked from code: the web's has the method, a phone's has not. */
function canClick(target: unknown): target is { click: () => void } {
  return (
    typeof target === 'object' &&
    target !== null &&
    'click' in target &&
    typeof target.click === 'function'
  );
}

/** True for a press target whose attributes can be set from code: the web's element is one, a phone's view is not. */
function takesAttributes(target: unknown): target is {
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
} {
  return (
    typeof target === 'object' &&
    target !== null &&
    'setAttribute' in target &&
    typeof target.setAttribute === 'function' &&
    'removeAttribute' in target &&
    typeof target.removeAttribute === 'function'
  );
}

const EXTERNAL_TARGET = '_blank';
const EXTERNAL_REL = 'noopener noreferrer nofollow';
/**
 * The anchor attributes of an outside link, as the web's press target reads them. The router hands
 * `target` and `rel` to its child as plain props, which that target does not read.
 */
const EXTERNAL_ANCHOR = { hrefAttrs: { target: EXTERNAL_TARGET, rel: EXTERNAL_REL } };

/**
 * What marks the active item of a navigation list: the web reads `aria-current`, and a phone, which
 * has no such attribute, reads the selected state. Never `aria-selected`, which a link may not carry.
 */
const CURRENT_ITEM = { 'aria-current': 'page', accessibilityState: { selected: true } } as const;

/**
 * What takes a control out of the Tab order and leaves it pressable. The web's press target gives
 * itself a tab index of its own, so the index is given as well as the phone's prop.
 */
const NOT_A_TAB_STOP = { focusable: false, tabIndex: -1 } as const;

/**
 * How a selected state that `aria-selected` may not carry is said. ARIA allows that attribute on a
 * tab and an option only. A toggle button is pressed or not on the web, and every other role says
 * nothing there; a phone, which has no pressed state, reads the selected state for all of them.
 */
function toggledState(
  role: PressableProps['role'],
  selected: boolean,
): { accessibilityState: { selected: boolean }; 'aria-pressed'?: boolean } {
  return {
    accessibilityState: { selected },
    ...(role === 'button' ? { 'aria-pressed': selected } : {}),
  };
}

const STRETCH: ViewStyle = { flexGrow: 1 };
const WITHIN: ViewStyle = { maxWidth: '100%' };
/** The target's place over its picture, and the ring's over the target. */
const OVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
/** A control whose ring stands inside it draws that itself, and the browser none of its own. */
const NO_OUTLINE: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/**
 * C-Pressable: the one press target. Pressed runs MO-press on its content (a scale, never a move),
 * paints pressedBg, or both; a pointer paints hoverBg where asked; focus draws the ring. A control
 * that waits (`state.busy`) is inactive: it says it is disabled and busy, takes no press and follows
 * no link, and keeps its place in the Tab order and the focus it was pressed with (D-971). The
 * press event goes to `onPressEvent` alone, and a link whose handler prevents the event's default
 * is not followed; `onPress` and `onLongPress` are called with nothing, so a function a caller
 * handed over is never given an event it did not ask for. A C-Pressable never holds another.
 */
export function Pressable({
  onPress,
  onPressEvent,
  onLongPress,
  href,
  external = false,
  disabled = false,
  feedback = 'move',
  pressScale = 'control',
  hover = 'none',
  stretch = false,
  within = false,
  drawn,
  room,
  haptic,
  radius: corner = radius.control,
  joins,
  outset = 0,
  ringInside = false,
  current = false,
  focusable = true,
  onAccessibilityTap,
  onFocusChange,
  role,
  label,
  hint,
  state,
  testID,
  ref,
  picture,
  children,
}: PressableProps): JSX.Element {
  const theme = useTheme();
  const preview = useContext(PreviewContext);
  const onGradient = useOnGradientSurface();
  const motion = usePressMotion(pressScale, preview.pressed === true);
  const [isHovered, setHovered] = useState(false);
  const [isFocused, setFocused] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  const host = useRef<ViewInstance | null>(null);
  const busy = state?.busy === true;

  // The press target serves the control's own handle and the caller's.
  const attach = useCallback(
    (target: ViewInstance | null): void => {
      host.current = target;
      if (typeof ref === 'function') {
        ref(target);
      } else if (ref !== undefined && ref !== null) {
        ref.current = target;
      }
    },
    [ref],
  );

  // The web's press target writes `aria-disabled` for a disabled control only, and with it takes
  // the control out of the Tab order and, on a button, out of reach of the focus. A control that
  // waits keeps both, so the attribute alone is written on its element here. A disabled control's
  // attribute is the press target's own; a phone has no attributes and reads the state it is given.
  useLayoutEffect(() => {
    const target: unknown = host.current;
    if (disabled || !takesAttributes(target)) {
      return;
    }
    if (busy) {
      target.setAttribute('aria-disabled', 'true');
    } else {
      target.removeAttribute('aria-disabled');
    }
  }, [busy, disabled]);

  const pressed = motion.isPressed;
  const hovered = isHovered || preview.hovered === true;
  const focused = isFocused || preview.focused === true;
  // What the content marks for a focus is for the keyboard, as the ring is: a press leaves the focus
  // on a control, and its words would stay marked after it.
  const marked = (isFocused && byKeyboard) || preview.focused === true;
  const fills = feedback === 'fill' || feedback === 'moveAndFill';
  const moves = feedback === 'move' || feedback === 'moveAndFill';

  // The haptic, then the handler that asked for the event, with the event itself: the router's
  // link reads the same event after it, and follows nothing once the handler has prevented its
  // default. The plain handler is called with nothing.
  const press = (event: GestureResponderEvent): void => {
    if (busy) {
      return;
    }
    if (haptic !== undefined) {
      playHaptic(haptic);
    }
    // The router's own link asks for its route after this.
    if (href !== undefined) {
      noteOpener();
    }
    onPressEvent?.(event);
    onPress?.();
  };
  // The press target hands a long press its event too: it stays here.
  const longPress =
    busy || onLongPress === undefined
      ? undefined
      : (): void => {
          onLongPress();
        };

  // Android removes the default click action when a group leaves this option out of Tab order.
  const activation =
    !focusable && !disabled && !busy && (onPress !== undefined || onPressEvent !== undefined)
      ? {
          accessibilityActions: [{ name: 'activate' }],
          onAccessibilityAction: (event: AccessibilityActionEvent): void => {
            if (event.nativeEvent.actionName !== 'activate') return;
            press(event as unknown as GestureResponderEvent); // an action is the press of a screen reader: it carries no touch, and the types name none for it
          },
        }
      : {};

  // A button, and a link with an address, are pressed from the keyboard by the platform itself. For
  // every other role the web presses on Enter alone, so Space clicks the target where it can be
  // clicked from code. A link with no address is no anchor, and the web leaves its Enter to the
  // browser, which follows nothing: Enter clicks it, and Space, as on any link, does not.
  const onKeyDown = (event: KeyDownEvent): void => {
    const { key, repeat } = event.nativeEvent;
    if (disabled || busy || role === 'button' || repeat === true) {
      return;
    }
    const pressesOn = role === 'link' ? (href === undefined ? 'Enter' : null) : ' ';
    if (key !== pressesOn) {
      return;
    }
    const target: unknown = event.currentTarget;
    if (canClick(target)) {
      event.preventDefault();
      target.click();
    }
  };

  const fill =
    pressed && fills
      ? theme.color.pressedBg
      : hovered && hover === 'fill'
        ? theme.color.hoverBg
        : null;
  const corners = { borderRadius: corner, ...joins };
  // Content that scales carries the fill with it, so the fill stays inside the control's outline. In an
  // outline it shares with another control the fill keeps still.
  const painted: ViewStyle | undefined =
    fill === null ? undefined : { backgroundColor: fill, ...corners };
  const filled = joins === undefined ? painted : undefined;
  // The room the box takes at its sides is given back to the content inside it.
  const inset: ViewStyle | undefined = outset === 0 ? undefined : { paddingHorizontal: outset };
  // On a gradient surface the ring is drawn in the color that shows there.
  const ringColor = onGradient ? theme.color.focusRingOnHero : theme.color.focusRing;
  const ring: ViewStyle = ringInside
    ? NO_OUTLINE
    : { ...focusRingStyle(theme, corner), outlineColor: ringColor };
  // One plain object: the router's link refuses a child whose style is a list.
  const style: ViewStyle = {
    ...corners,
    ...(stretch || picture !== undefined ? STRETCH : {}),
    ...(within ? WITHIN : {}),
    ...(disabled ? {} : { cursor: 'pointer' }),
    ...(outset === 0 ? {} : { marginHorizontal: -outset }),
    ...(moves ? {} : inset),
    ...(moves && filled ? {} : painted),
    ...(focused ? ring : {}),
  };

  const content =
    typeof children === 'function'
      ? children({ pressed, hovered, focused: marked, swapsFill: motion.swapsFill })
      : children;
  const slop = hitSlopFor(drawn, room);
  const reach = reachFor(slop);
  // A phone lets `aria-selected` win over the selected state, so the current item never sends it.
  const selected = current ? undefined : state?.selected;
  const takesSelected = role === 'tab' || role === 'option';

  const target = (
    <NativePressable
      ref={attach}
      {...(external ? EXTERNAL_ANCHOR : {})}
      {...(current ? CURRENT_ITEM : {})}
      {...(focusable ? {} : NOT_A_TAB_STOP)}
      {...activation}
      onAccessibilityTap={onAccessibilityTap}
      {...(selected === undefined || takesSelected ? {} : toggledState(role, selected))}
      role={role}
      aria-label={label === '' ? undefined : label}
      accessibilityHint={hint}
      aria-selected={takesSelected ? selected : undefined}
      aria-checked={state?.checked}
      aria-expanded={state?.expanded}
      aria-busy={state?.busy}
      // A phone hears a waiting control as disabled too. Its press target lets `disabled` win
      // over the state, so the prop is given only where the control is disabled outright.
      aria-disabled={disabled || busy}
      disabled={disabled ? true : undefined}
      testID={testID}
      hitSlop={slop}
      style={style}
      onPress={press}
      onLongPress={longPress}
      delayLongPress={gesture.longPressMs}
      onPressIn={motion.handlers.onPressIn}
      onPressOut={motion.handlers.onPressOut}
      onHoverIn={() => {
        setHovered(true);
      }}
      onHoverOut={() => {
        setHovered(false);
      }}
      onFocus={(event) => {
        setFocused(true);
        setByKeyboard(isKeyboardFocus(event.target));
        onFocusChange?.(true);
      }}
      onBlur={() => {
        setFocused(false);
        onFocusChange?.(false);
      }}
      onKeyDown={onKeyDown}
    >
      {reach === undefined ? null : <View style={reach} />}
      {moves ? (
        <Animated.View style={[stretch ? STRETCH : null, motion.style, inset, filled]}>
          {content}
        </Animated.View>
      ) : (
        content
      )}
      {/* Over the content: an outline inside the box would lie under whatever ground that has. */}
      {ringInside && marked ? (
        <View
          style={[OVER, { borderWidth: rule.focus, borderColor: ringColor, borderRadius: corner }]}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        />
      ) : null}
    </NativePressable>
  );

  // A disabled link is not wrapped, and neither is one that waits, so nothing can follow it.
  const placed = (control: JSX.Element): JSX.Element =>
    picture === undefined ? (
      control
    ) : (
      <View style={stretch ? STRETCH : null}>
        <Animated.View
          style={[stretch ? STRETCH : null, moves ? motion.style : null]}
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          {picture}
        </Animated.View>
        <View style={OVER}>{control}</View>
      </View>
    );
  if (href === undefined || disabled || busy) {
    return placed(target);
  }
  assertRouterPath(href); // the router's generated route types cannot name a path that arrives as a prop
  return placed(
    <Link href={href} asChild {...(external ? { target: EXTERNAL_TARGET, rel: EXTERNAL_REL } : {})}>
      {target}
    </Link>,
  );
}
