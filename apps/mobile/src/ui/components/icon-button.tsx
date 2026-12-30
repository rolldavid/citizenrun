import { assertNever } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { HapticName } from '@/ui/haptic';
import type { IconName } from '@/ui/icons';
import { elevationStyle } from '@/ui/elevation';
import { usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';
import type { ResolvedTone } from '@/ui/tone';

import { CountBadge, countBadgeOverflows } from './count-badge';
import { pageOf } from './focus-rest';
import { Icon } from './icon';
import { Pressable } from './pressable';
import { Tooltip } from './tooltip';

export type IconButtonProps = {
  icon: IconName;
  /** Drawn in place of `icon` while `selected`: the same shape, filled. */
  selectedIcon?: IconName;
  selected?: boolean;
  /**
   * Default 'plain': no fill and no edge. 'framed': a raised surface disc with a soft edge.
   * 'primary': the brand disc on the brand shadow. 'tint': a flat tintBlue disc with an onTintBlue
   * icon. 'glass': a heroGlass disc with an onHero icon, on a gradient surface only. 'media': the
   * disc of a control that stands on a photo.
   */
  variant?: 'plain' | 'framed' | 'primary' | 'tint' | 'glass' | 'media';
  /** 'danger': the icon of an action that removes something. 'brand': a quiet icon in the color of a link. */
  tone?: 'danger' | 'brand';
  /** The full target around a standard icon (default), or the small drawing around a medium icon. */
  size?: 'md' | 'sm';
  /** The accessible name. It carries the count when there is a badge. */
  label: string;
  /** An unread count on the top-right corner. */
  badge?: number;
  /** The id of the badge, so a test can read the count. */
  badgeTestID?: string;
  disabled?: boolean;
  /** The press is being answered: the icon pulses, or is held dim under reduced motion, and presses are ignored. */
  busy?: boolean;
  onPress?: () => void;
  href?: string;
  haptic?: HapticName;
  /** The button touches the window's edge, which would cut a ring round it: the ring is drawn inside its target. */
  ringInside?: boolean;
  /** Called with true when the button gains focus and false when it loses it. */
  onFocusChange?: (focused: boolean) => void;
  testID: string;
};

/**
 * Where the badge stands on the button's top-right corner. One figure sits where the corner of the
 * icon is; a wider count keeps that left edge until it reaches the button's own edge, and from
 * there grows toward the icon. The overflow form, the widest, is raised by the room one figure
 * keeps above it, so it rests on the icon and does not cover it.
 */
function badgeCorner(small: boolean, overflows: boolean): ViewStyle {
  const inset = small ? 0 : space.x1;
  return {
    position: 'absolute',
    top: inset - (overflows ? space.x1 : 0),
    right: 0,
    minWidth: inset + size.badge,
    flexDirection: 'row',
    justifyContent: 'flex-start',
  };
}

const TONE: Readonly<Record<NonNullable<IconButtonProps['variant']>, ResolvedTone>> = {
  plain: 'primary',
  framed: 'primary',
  primary: 'onBrand',
  tint: 'onTintBlue',
  glass: 'onHero',
  media: 'onMedia',
};

/** Keeps what it holds pulsing while a press is answered: the quiet wait of a button's label. */
export function Pulsing({ children }: { children: ReactNode }): JSX.Element {
  return <Animated.View style={usePulse(true, 'held')}>{children}</Animated.View>;
}

/**
 * C-IconButton: an action shown as an icon in a round target. A toggled button swaps its icon for
 * the selected one and never changes color. A press scales it (MO-press at the icon scale). Its
 * label is its name, and a C-Tooltip shows the same words.
 */
export function IconButton({
  icon,
  selectedIcon,
  selected = false,
  variant = 'plain',
  tone: toneName,
  size: sizeName = 'md',
  label,
  badge,
  badgeTestID,
  disabled = false,
  busy = false,
  onPress,
  href,
  haptic,
  ringInside = false,
  onFocusChange,
  testID,
}: IconButtonProps): JSX.Element {
  const theme = useTheme();
  const target = useRef<ViewInstance>(null);
  // Some browsers leave focus on the page after a pointer press. The modal needs the
  // actual opener for focus return, even when a separate view anchors its position.
  const press = (): void => {
    if ((icon === 'more' || icon === 'share') && pageOf(target.current) !== null) {
      target.current?.focus();
    }
    onPress?.();
  };
  const small = sizeName === 'sm';
  const side = small ? size.buttonSmall : size.target;
  // A badge that writes its count out stands in the target, whose name carries that count. The
  // overflow form writes a figure no name says, so it stands over the target and not in it, and
  // the target's name holds every word the target shows. The badge hides itself from a screen
  // reader in both places.
  const overflows = badge !== undefined && countBadgeOverflows(badge);
  const corner =
    badge === undefined ? null : (
      <View style={badgeCorner(small, overflows)} pointerEvents="none">
        <CountBadge
          count={badge}
          size="corner"
          {...(badgeTestID === undefined ? {} : { testID: badgeTestID })}
        />
      </View>
    );
  const tone: ResolvedTone = disabled ? 'disabled' : (toneName ?? TONE[variant]);
  const lift =
    disabled ||
    variant === 'plain' ||
    variant === 'tint' ||
    variant === 'glass' ||
    variant === 'media'
      ? null
      : elevationStyle(theme.name, variant === 'primary' ? 'brand' : 'raised');

  const drawn = (
    <Icon
      name={selected ? (selectedIcon ?? icon) : icon}
      size={small ? 'medium' : 'standard'}
      tone={tone}
    />
  );

  const fillFor = (pressed: boolean, hovered: boolean, swapsFill: boolean): string | null => {
    if (disabled) {
      // A plain button has no edge and no fill to give up: its icon alone turns.
      return variant === 'plain' ? null : theme.color.disabledBg;
    }
    switch (variant) {
      case 'primary':
        return hovered || swapsFill ? theme.color.brandHover : theme.color.brand;
      case 'framed':
        // The disc has a fill of its own, so it takes the pressed and the hover fill itself.
        return pressed
          ? theme.color.pressedBg
          : hovered
            ? theme.color.hoverBg
            : theme.color.surface;
      case 'tint':
        return pressed || swapsFill
          ? theme.color.pressedBg
          : hovered
            ? theme.color.hoverBg
            : theme.color.tintBlue;
      case 'glass':
        return theme.color.heroGlass;
      case 'media':
        return theme.color.mediaControlBg;
      case 'plain':
        // Under reduced motion a press on the plain button still shows (PC6A-21).
        return swapsFill ? theme.color.pressedBg : null;
      default:
        return assertNever(variant);
    }
  };

  return (
    // The tooltip names the icon for a pointer and a keyboard. The box inside it keeps the press
    // target, and with it the fills and the focus ring, to the drawing.
    <Tooltip text={label}>
      <View style={{ width: side, height: side }}>
        <Pressable
          ref={target}
          role={href === undefined ? 'button' : 'link'}
          label={label}
          disabled={disabled}
          testID={testID}
          radius={radius.full}
          ringInside={ringInside}
          feedback="move"
          pressScale="icon"
          hover={variant === 'plain' ? 'fill' : 'none'}
          {...(selectedIcon === undefined ? {} : { state: { selected } })}
          {...(busy ? { state: { busy } } : {})}
          {...(small ? { drawn: { width: side, height: side } } : {})}
          {...(onPress === undefined ? {} : { onPress: press })}
          {...(href === undefined ? {} : { href })}
          {...(haptic === undefined ? {} : { haptic })}
          {...(onFocusChange === undefined ? {} : { onFocusChange })}
        >
          {({ pressed, hovered, swapsFill }) => {
            const fill = fillFor(pressed, hovered, swapsFill);
            return (
              <View
                style={[
                  {
                    width: side,
                    height: side,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: radius.full,
                  },
                  // Disabled, the framed button gives up its edge for the disabled fill.
                  variant === 'framed' && !disabled
                    ? { borderWidth: rule.hairline, borderColor: theme.color.ruleSoft }
                    : null,
                  fill === null ? null : { backgroundColor: fill },
                  lift,
                ]}
              >
                {busy ? <Pulsing>{drawn}</Pulsing> : drawn}
                {overflows ? null : corner}
              </View>
            );
          }}
        </Pressable>
        {overflows ? corner : null}
      </View>
    </Tooltip>
  );
}
