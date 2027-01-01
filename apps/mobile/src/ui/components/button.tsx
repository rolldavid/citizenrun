import { assertNever, typeRoles } from '@citizenrun/shared';
import { useLayoutEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { HapticName } from '@/ui/haptic';
import { widthOfHost } from '@/ui/host-height';
import type { IconName } from '@/ui/icons';
import { usePulse } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTight } from '@/ui/shells/use-tight';
import { elevationStyle } from '@/ui/elevation';
import type { ElevationStep, NamedShadow } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, wordsFrom } from '@/ui/tokens';
import type { ThemeColors } from '@/ui/tokens';
import type { ResolvedTone } from '@/ui/tone';

import { useLargerText } from './crowded-beside';
import { GoogleMark } from './google-mark';
import { Icon } from './icon';
import { MeasureRuns, wordsOf } from './measure-runs';
import { Pressable } from './pressable';
import type { PressableProps } from './pressable';
import { Text } from './text';

type ButtonBase = {
  /** The standard height (default), the large one (form actions, sticky footers) or the small one. */
  size?: 'md' | 'lg' | 'sm';
  label: string;
  /**
   * 'chevronRight' only on a button that opens another screen ("See the filing steps"), 'external'
   * only on one that leaves the app or asks before it does.
   */
  trailingIcon?: 'chevronRight' | 'external';
  /** A mark in its own colors before the label, in the icon's place: Google's, on its way in. */
  mark?: 'google';
  /** Draws the check before the label; used with 'primary' for Running and Following. */
  done?: boolean;
  onPress?: () => void;
  /** As the press target's: with `href`, a handler that prevents the default goes its own way. */
  onPressEvent?: PressableProps['onPressEvent'];
  href?: string;
  /** Default false. True: `href` is an outside https:// URL, on the web opened in a new tab. */
  external?: boolean;
  /** The label must then say why ("Filing closed"). */
  disabled?: boolean;
  busy?: boolean;
  fullWidth?: boolean;
  /** Used on a tight layout, where the label would wrap ("Run" for "Run for this office"). */
  shortLabel?: string;
  /** The accessible name when it differs from the label ("Run for this office", "Follow Dana Okafor"). */
  accessibilityLabel?: string;
  /** The hint ("Press to stop following"). */
  accessibilityHint?: string;
  /** Sets the selected state: Run while running, Follow while following. */
  selected?: boolean;
  haptic?: HapticName;
  /**
   * With `size="sm"`, whose target reaches past what is drawn: the free room over and under the button,
   * up to the next target.
   */
  room?: PressableProps['room'];
  /** Reaches the press target, so a screen can start the focus on its action. */
  ref?: PressableProps['ref'];
  testID: string;
};

export type ButtonVariant =
  | 'run'
  | 'primary'
  | 'secondary'
  | 'quiet'
  | 'destructive'
  /** The one button on a gradient surface. */
  | 'onHero';

export type ButtonProps = ButtonBase &
  (
    | { variant: 'run'; icon?: never }
    | {
        variant: Exclude<ButtonVariant, 'run'>;
        /** Before the label; never on 'run'. */
        icon?: IconName;
      }
  );

type Look = {
  /** The fill of the button's own box; null leaves it clear. */
  fill: string | null;
  /** The box's fill under a pointer; null where it keeps its fill, or where C-Pressable paints the hover. */
  hoverFill: string | null;
  /** The box's fill while pressed; null where it keeps its fill, or where C-Pressable paints the press. */
  pressedFill: string | null;
  /** The box's fill while pressed under reduced motion, where nothing scales; null keeps `pressedFill`. */
  swap: string | null;
  outline: string | null;
  tone: ResolvedTone;
  /** The shadow the button stands on; none while disabled. */
  lift: ElevationStep | NamedShadow;
  feedback: NonNullable<PressableProps['feedback']>;
  hover: NonNullable<PressableProps['hover']>;
};

function lookOf(variant: ButtonVariant, color: ThemeColors): Look {
  switch (variant) {
    case 'run':
      return {
        fill: color.accent,
        hoverFill: color.accentHover,
        pressedFill: null,
        swap: color.accentHover,
        outline: null,
        tone: 'onAccent',
        lift: 'run',
        feedback: 'move',
        hover: 'none',
      };
    case 'primary':
      return {
        fill: color.brand,
        hoverFill: color.brandHover,
        pressedFill: null,
        swap: color.brandHover,
        outline: null,
        tone: 'onBrand',
        lift: 'brand',
        feedback: 'move',
        hover: 'none',
      };
    case 'secondary':
    case 'destructive':
      return {
        fill: color.surface,
        hoverFill: color.hoverBg,
        pressedFill: color.pressedBg,
        swap: null,
        outline: color.ruleSoft,
        tone: variant === 'destructive' ? 'danger' : 'primary',
        lift: 'raised',
        feedback: 'move',
        hover: 'none',
      };
    case 'quiet':
      return {
        fill: null,
        hoverFill: null,
        pressedFill: null,
        swap: null,
        outline: null,
        tone: 'brand',
        lift: 'flat',
        feedback: 'fill',
        hover: 'fill',
      };
    case 'onHero':
      return {
        fill: color.onHero,
        hoverFill: null,
        pressedFill: null,
        swap: null,
        outline: null,
        tone: 'heroInk',
        lift: 'flat',
        feedback: 'move',
        hover: 'none',
      };
    default:
      return assertNever(variant);
  }
}

/**
 * How far a quiet button's words stand inside its own box: its side room and its border. A button
 * under a column of words moves out by this, so its words stand on their edge.
 */
export const QUIET_INSET = space.x2 + rule.hairline;
/** Round a quiet button that stands at either edge of a column of words. */
export const QUIET_EDGE: ViewStyle = { marginHorizontal: -QUIET_INSET };

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x2,
};
const PULSING_ROW: ViewStyle = { ...ROW, flexShrink: 1 };
// A small button is as high as its label's line makes it. Its icon is taller than that line, so in
// the row the icon takes the line's height and no more, and a button is as high with its icon as
// without: the check of a done state never makes a row taller.
const SMALL_ICON: ViewStyle = {
  marginVertical: Math.min(0, (typeRoles.label.lineHeight - size.icon.medium) / 2),
};

/**
 * The icon and label of a waiting button, on the loading pulse (PC6A-04). Under reduced motion
 * they are held at the pulse's low point, so a wait still looks unlike rest.
 */
function PulsingRow({ children }: { children: ReactNode }): JSX.Element {
  const pulse = usePulse(true, 'held');
  return <Animated.View style={[PULSING_ROW, pulse]}>{children}</Animated.View>;
}

/** How a label stands in a full-width button: whole, with less side room, or also without its icon. */
export type ButtonFit = 'whole' | 'snug' | 'bare';

/** What a full-width button measures of itself: its width, and its words set on one line. */
export type ButtonMeasure = {
  /** The button's width. */
  room: number;
  /** The long label on one line. */
  label: number;
  /** Each word of the label shown, on its own. */
  words: readonly number[];
};

/** The widths a button keeps beside its words, at a side room. */
function besideWords(side: number, icons: number): number {
  return 2 * side + 2 * rule.hairline + icons * (size.icon.medium + space.x2);
}

/**
 * Whether a full-width button shows its short label: on a tight layout, and wherever the long one
 * would not stand on one line in the button's width.
 */
export function showsShortLabel(
  measure: Pick<ButtonMeasure, 'room' | 'label'> | null,
  tight: boolean,
  side: number,
  icons: number,
): boolean {
  if (tight) return true;
  return measure !== null && measure.label + besideWords(side, icons) > measure.room;
}

/**
 * How a label fits a full-width button that is too narrow for one of its words: a label wraps only
 * between words and is never cut, so the button first takes the small side room, then leaves out
 * its leading icon (the check of a done state, which its fill already says).
 */
export function buttonFit(
  measure: Pick<ButtonMeasure, 'room' | 'words'> | null,
  side: number,
  icons: number,
  leading: boolean,
): ButtonFit {
  if (measure === null || measure.words.length === 0) return 'whole';
  const widest = Math.max(...measure.words);
  if (widest + besideWords(side, icons) <= measure.room) return 'whole';
  if (widest + besideWords(space.x2, icons) <= measure.room) return 'snug';
  return leading ? 'bare' : 'snug';
}

/**
 * C-Button: a labelled action. 'run' is the only accent fill and stands on its own red shadow,
 * 'primary' is the brand fill on the brand shadow, 'secondary' and 'destructive' are raised surface
 * buttons with a soft edge, 'quiet' has no fill, and 'onHero' is the white button of a gradient
 * surface. The label may wrap to two lines, and in larger text to as many as it needs, and grows the
 * button; an icon never does, at any size.
 * While busy the label pulses, or is held dim under reduced motion, and presses are ignored; the
 * button keeps its fill and its width. A disabled button has no shadow.
 */
export function Button({
  variant,
  size: sizeName = 'md',
  label,
  icon,
  mark,
  trailingIcon,
  done = false,
  onPress,
  onPressEvent,
  href,
  external = false,
  disabled = false,
  busy = false,
  fullWidth = false,
  shortLabel,
  accessibilityLabel,
  accessibilityHint,
  selected,
  haptic,
  room: targetRoom,
  ref,
  testID,
}: ButtonProps): JSX.Element {
  const theme = useTheme();
  const tight = useTight();
  const { width } = useBreakpoint();
  // No phone is so narrow: a browser that enlarges its page says so by its window alone.
  const larger = useLargerText() || width < wordsFrom.wholeLabels;
  const look = lookOf(variant, theme.color);
  const small = sizeName === 'sm';
  const corner = small ? radius.full : radius.control;
  const minHeight = sizeName === 'lg' ? size.buttonLarge : small ? size.buttonSmall : size.button;
  const lift = disabled ? null : elevationStyle(theme.name, look.lift);
  const tone: ResolvedTone = disabled ? 'disabled' : look.tone;
  const side = variant === 'quiet' ? space.x2 : small ? space.x3 : space.x4;
  // A full-width button measures what it holds, so a label never breaks inside a word.
  const [room, setRoom] = useState<number | null>(null);
  const box = useRef<ViewInstance>(null);
  // Before the first paint where the platform can tell, so the label does not change once it is seen.
  useLayoutEffect(() => {
    if (fullWidth) setRoom((known) => known ?? widthOfHost(box.current));
  }, [fullWidth]);
  const [labelWidth, setLabelWidth] = useState<number | null>(null);
  const [wordWidths, setWordWidths] = useState<Readonly<Partial<Record<string, number>>>>({});
  const iconsOf = (withLeading: boolean): number =>
    (withLeading ? 1 : 0) + (mark === undefined ? 0 : 1) + (trailingIcon === undefined ? 0 : 1);
  const baseLeading: IconName | undefined = done ? 'check' : icon;
  const short =
    shortLabel !== undefined &&
    showsShortLabel(
      fullWidth && room !== null && labelWidth !== null ? { room, label: labelWidth } : null,
      tight,
      side,
      iconsOf(baseLeading !== undefined),
    );
  // The accessible name stays the long label, or the name the caller gives.
  const words = short ? shortLabel : label;
  const shownWords = wordsOf(words);
  const measuredWords = shownWords.flatMap((word) => {
    const width = wordWidths[word];
    return width === undefined ? [] : [width];
  });
  const fit: ButtonFit =
    fullWidth && room !== null && measuredWords.length === shownWords.length
      ? buttonFit(
          { room, words: measuredWords },
          side,
          iconsOf(baseLeading !== undefined),
          baseLeading !== undefined,
        )
      : 'whole';
  const leading: IconName | undefined = fit === 'bare' ? undefined : baseLeading;
  const allWords = [...new Set([...wordsOf(label), ...wordsOf(shortLabel ?? '')])];

  const iconOf = (name: IconName): JSX.Element => {
    const drawn = <Icon name={name} size="medium" tone={tone} />;
    return small ? <View style={SMALL_ICON}>{drawn}</View> : drawn;
  };
  const parts = (
    <>
      {mark === undefined ? null : <GoogleMark size={size.icon.medium} />}
      {leading === undefined ? null : iconOf(leading)}
      {/* Lets a long label wrap beside an icon. */}
      <View style={{ flexShrink: 1 }}>
        <Text
          role={small ? 'label' : 'bodyStrong'}
          tone={tone}
          align="center"
          {...(larger ? {} : { numberOfLines: 2 })}
        >
          {words}
        </Text>
      </View>
      {trailingIcon === undefined ? null : iconOf(trailingIcon)}
    </>
  );

  const fillFor = (pressed: boolean, hovered: boolean, swapsFill: boolean): string | null => {
    if (disabled) {
      return variant === 'quiet' ? null : theme.color.disabledBg;
    }
    if (swapsFill && look.swap !== null) return look.swap;
    if (pressed && look.pressedFill !== null) return look.pressedFill;
    if (hovered && look.hoverFill !== null) return look.hoverFill;
    return look.fill;
  };

  return (
    // Never wider than the room it stands in: in a row that wraps, a long label takes a second line.
    <View
      ref={box}
      style={{ alignSelf: fullWidth ? 'stretch' : 'flex-start', maxWidth: '100%' }}
      {...(fullWidth
        ? {
            onLayout: (event: LayoutChangeEvent) => {
              setRoom(event.nativeEvent.layout.width);
            },
          }
        : {})}
    >
      {/* Measured once the button has a width of its own to measure against. */}
      {fullWidth && room !== null ? (
        <MeasureRuns
          role={small ? 'label' : 'bodyStrong'}
          runs={[label, ...allWords]}
          onRun={(index, width) => {
            if (index === 0) {
              setLabelWidth(width);
              return;
            }
            const word = allWords[index - 1];
            if (word === undefined) return;
            setWordWidths((known) => (known[word] === width ? known : { ...known, [word]: width }));
          }}
        />
      ) : null}
      <Pressable
        role={href === undefined ? 'button' : 'link'}
        label={accessibilityLabel ?? label}
        {...(accessibilityHint === undefined ? {} : { hint: accessibilityHint })}
        disabled={disabled}
        state={selected === undefined ? { busy } : { busy, selected }}
        testID={testID}
        {...(ref === undefined ? {} : { ref })}
        radius={corner}
        feedback={look.feedback}
        hover={look.hover}
        {...(small ? { drawn: { width: size.target, height: size.buttonSmall } } : {})}
        {...(small && targetRoom !== undefined ? { room: targetRoom } : {})}
        {...(busy || onPress === undefined ? {} : { onPress })}
        {...(busy || onPressEvent === undefined ? {} : { onPressEvent })}
        {...(busy || href === undefined ? {} : { href })}
        {...(external ? { external: true } : {})}
        {...(busy || haptic === undefined ? {} : { haptic })}
      >
        {({ pressed, hovered, swapsFill }) => {
          const fill = fillFor(pressed, hovered, swapsFill);
          return (
            <View
              style={[
                ROW,
                {
                  minHeight,
                  paddingHorizontal: fit === 'whole' ? side : space.x2,
                  paddingVertical: space.x2,
                  borderRadius: corner,
                  // Every variant keeps the outline's width, clear where it has none, so a button
                  // does not change size with its state.
                  borderWidth: rule.hairline,
                  borderColor: disabled || look.outline === null ? 'transparent' : look.outline,
                },
                fill === null ? null : { backgroundColor: fill },
                lift,
              ]}
            >
              {busy ? <PulsingRow>{parts}</PulsingRow> : parts}
            </View>
          );
        }}
      </Pressable>
    </View>
  );
}
