import { LINK_REL, parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { Link as RouterLink } from 'expo-router';
import { useCallback, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Text as NativeText, View } from 'react-native';
import type { FocusEvent, TextStyle, ViewStyle } from 'react-native';

import { assertRouterPath } from '@/lib/router-path';
import { focusRingStyle, isKeyboardFocus } from '@/ui/focus';
import { useTheme } from '@/ui/theme';
import { radius, rule } from '@/ui/tokens';

import { isElement } from './focus-rest';
import { Pressable, useInteractionPreview, useOnGradientSurface } from './pressable';
import type { PressableProps } from './pressable';
import { Text, useInTextRun } from './text';
import type { TextProps } from './text';

export type LinkProps = {
  /** An in-app path, or with `external` an outside https:// URL. */
  href: string;
  /** Default false. True: the link opens outside the app, on the web in a new tab. */
  external?: boolean;
  /** Default 'inline': underlined. 'bare': no underline, for wrapping a row or a card. */
  variant?: 'inline' | 'bare';
  /**
   * Default 'default': the underline in linkText. 'inverse': the words and the underline in onBrand,
   * for a link that stands on the brand color.
   */
  tone?: 'default' | 'inverse';
  /**
   * Default false. True on an outside link a person wrote (a caption, a comment, a bio, a profile's
   * link): the web's anchor says so in its `rel` (L-links).
   */
  userContent?: boolean;
  /** The accessible name; without it the name is the link's own text. */
  label?: string;
  /**
   * The visible size of a link that stands on a line of its own, from which its target is brought up
   * to the smallest one (C-Pressable). A link inside a line of text takes no notice of it.
   */
  drawn?: PressableProps['drawn'];
  /** With `drawn`: the free room over and under the link, up to the next target. */
  room?: PressableProps['room'];
  /**
   * The box of a row that an underlined link fills alone, at least as high as the smallest target.
   * All of it answers a press, however many lines the words take, and the underline stays on them.
   */
  row?: ViewStyle;
  /**
   * The type of a link that is a line of text of its own, with nothing else in the line. Its words are
   * drawn and underlined as in a sentence, and it has a box, so that `row`, `drawn` and `room` reach
   * it. It stands outside any C-Text, and its children are plain words.
   */
  line?: Pick<TextProps, 'role' | 'tone'>;
  /** With `line`: no underline until a pointer or the keyboard is on the link. Default false. */
  quiet?: boolean;
  /** Called with nothing before an underlined in-app link in a line of text is followed. */
  onPress?: () => void;
  testID: string;
  children: ReactNode;
};

/** True for a path inside the app: one leading slash, not followed by a second slash or a backslash. */
function isInternalPath(href: string): boolean {
  if (!href.startsWith('/')) {
    return false;
  }
  const second = href.charAt(1);
  return second !== '/' && second !== '\\';
}

/** The address the link opens, or null for one it refuses. */
function acceptedHref(href: string, external: boolean): string | null {
  if (external) {
    return parseSafeUrl(href, SOURCE_URL_MAX)?.url ?? null;
  }
  return isInternalPath(href) ? href : null;
}

/** How far under the baseline the underline of a link in a line of text sits: no token holds it. */
const UNDERLINE_OFFSET = '0.18em';

/**
 * What only the web reads of a link in a line of text: the weight of its underline, its distance
 * from the baseline, and that a space the line breaks at is not underlined. A phone draws the
 * underline of its own text engine, at the weight and the distance the font gives.
 */
type WebRunStyle = {
  textDecorationThickness: number;
  textUnderlineOffset: string;
  whiteSpace: 'normal';
};

/**
 * The anchor attributes of an outside link in a line of text, as C-Pressable sets them on its own
 * target: the router's link takes them, and the web's text reads them from `hrefAttrs`.
 */
const OUTSIDE = { target: '_blank', rel: 'noopener noreferrer nofollow' } as const;
const OUTSIDE_ANCHOR = { hrefAttrs: OUTSIDE };
/** The same for an outside link a person wrote (L-links). */
const OUTSIDE_USER = { target: '_blank', rel: LINK_REL } as const;
const OUTSIDE_USER_ANCHOR = { hrefAttrs: OUTSIDE_USER };

/** The underline of words in a line of text: a decoration of the text, which wraps with it. */
function runUnderline(
  theme: ReturnType<typeof useTheme>,
  inverse: boolean,
  thick: boolean,
): TextStyle & WebRunStyle {
  return {
    textDecorationLine: 'underline',
    textDecorationColor: inverse ? theme.color.onBrand : theme.color.linkText,
    // On the brand color the words are drawn in the color that reads there, as the underline is.
    ...(inverse ? { color: theme.color.onBrand } : {}),
    textDecorationThickness: thick ? rule.underlineHover : rule.underline,
    textUnderlineOffset: UNDERLINE_OFFSET,
    whiteSpace: 'normal',
  };
}

const AS_WIDE_AS_WORDS: ViewStyle = { alignItems: 'flex-start' };

type RunLinkProps = {
  /** An address the link has accepted. */
  href: string;
  external: boolean;
  userContent: boolean;
  inverse: boolean;
  /** The accessible name; empty where the words are the name. */
  name: string;
  onPress: (() => void) | undefined;
  testID: string;
  children: ReactNode;
};

/**
 * The underlined link inside a line of text: text in that line, an anchor on the web, with the
 * underline as its text decoration. It wraps with the sentence and holds no box.
 */
function RunLink({
  href,
  external,
  userContent,
  inverse,
  name,
  onPress,
  testID,
  children,
}: RunLinkProps): JSX.Element {
  const theme = useTheme();
  const onGradient = useOnGradientSurface();
  const preview = useInteractionPreview();
  const [isHovered, setHovered] = useState(false);
  const [isFocused, setFocused] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  // Heard on the element: the web's text hands on the events of a mouse alone, and a touch is told
  // as a mouse that enters and never leaves. A phone's text is no element and hears no pointer.
  const pointed = useCallback((text: unknown): (() => void) => {
    if (!isElement(text)) return () => undefined;
    const enter = (event: PointerEvent): void => {
      setHovered(event.pointerType !== 'touch');
    };
    const leave = (): void => {
      setHovered(false);
    };
    text.addEventListener('pointerenter', enter);
    text.addEventListener('pointerleave', leave);
    return () => {
      text.removeEventListener('pointerenter', enter);
      text.removeEventListener('pointerleave', leave);
    };
  }, []);
  const focused = isFocused || preview.focused === true;
  const thick =
    isHovered || preview.hovered === true || (isFocused && byKeyboard) || preview.focused === true;
  const style: TextStyle & WebRunStyle = {
    ...runUnderline(theme, inverse, thick),
    ...(focused ? focusRingStyle(theme, radius.small) : {}),
    ...(focused && onGradient ? { outlineColor: theme.color.focusRingOnHero } : {}),
  };
  // The web's text reports its focus; a phone's text has none and reads neither of these.
  const focusHandlers = {
    onFocus: (event: FocusEvent): void => {
      setFocused(true);
      setByKeyboard(isKeyboardFocus(event.target));
    },
    onBlur: (): void => {
      setFocused(false);
    },
  };
  const outside = userContent ? OUTSIDE_USER : OUTSIDE;
  const outsideAnchor = userContent ? OUTSIDE_USER_ANCHOR : OUTSIDE_ANCHOR;
  assertRouterPath(href); // the router's generated route types cannot name a path that arrives as a prop
  return (
    <RouterLink
      href={href}
      asChild
      {...(external ? outside : {})}
      {...(onPress === undefined
        ? {}
        : {
            onPress: () => {
              onPress();
            },
          })}
    >
      <NativeText
        {...(external ? outsideAnchor : {})}
        aria-label={name === '' ? undefined : name}
        testID={testID}
        style={style}
        ref={pointed}
        {...focusHandlers}
      >
        {children}
      </NativeText>
    </RouterLink>
  );
}

/**
 * C-Link: a link in running text, or a row that navigates; the web gets a real anchor. A refused
 * address draws the children as plain content and opens nothing. The underline is linkText, or
 * onBrand for a link that stands on the brand color, and never another color. Inside a C-Text the
 * underlined link is text in that line; anywhere else it is a box as wide as its words. An outside
 * link a person wrote carries the user-content `rel` on the web (L-links), and is always text.
 */
export function Link({
  href,
  external = false,
  variant = 'inline',
  tone = 'default',
  userContent = false,
  label,
  drawn,
  room,
  row,
  line,
  quiet = false,
  onPress,
  testID,
  children,
}: LinkProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const inRun = useInTextRun() && variant === 'inline';
  const inverse = tone === 'inverse';
  if (__DEV__ && external && userContent && variant === 'bare') {
    throw new Error('A link a person wrote is an underlined link in text, never a bare one.');
  }
  const words =
    typeof children === 'string' || typeof children === 'number' ? String(children) : null;
  // In a line of text, plain words take the type of that line.
  const content =
    words === null ? (
      children
    ) : inRun ? (
      words
    ) : (
      <Text {...(line ?? { role: 'body', ...(inverse ? { tone: 'onBrand' as const } : {}) })}>
        {words}
      </Text>
    );
  const accepted = acceptedHref(href, external);

  if (accepted === null) {
    return inRun ? (
      <NativeText testID={testID}>{content}</NativeText>
    ) : (
      <View testID={testID}>{content}</View>
    );
  }

  // Without a name of its own the anchor takes its name from its text.
  const name = label ?? words;
  const accessibleName =
    name === null ? '' : external ? t('ui.link.external', { label: name }) : name;
  const written = external && userContent;

  if (inRun || written) {
    const run = (
      <RunLink
        href={accepted}
        external={external}
        userContent={written}
        inverse={inverse}
        name={accessibleName}
        onPress={onPress}
        testID={testID}
      >
        {content}
      </RunLink>
    );
    // A link a person wrote is text wherever it stands, so its anchor is this file's own and says
    // so in its `rel`; outside a line it is as wide as its words, as every underlined link is.
    return inRun ? run : <View style={AS_WIDE_AS_WORDS}>{run}</View>;
  }

  const anchor = (
    <Pressable
      role="link"
      href={accepted}
      external={external}
      feedback="none"
      hover="none"
      radius={radius.small}
      within={line !== undefined}
      label={accessibleName}
      {...(drawn === undefined ? {} : { drawn })}
      {...(room === undefined ? {} : { room })}
      testID={testID}
    >
      {variant === 'bare'
        ? content
        : ({ hovered, focused }) => {
            const thick = hovered || focused;
            const underlined =
              line !== undefined ? (
                <Text {...line}>
                  <NativeText style={quiet && !thick ? null : runUnderline(theme, inverse, thick)}>
                    {words ?? children}
                  </NativeText>
                </Text>
              ) : (
                <View
                  style={{
                    alignSelf: 'flex-start',
                    borderBottomWidth: thick ? rule.underlineHover : rule.underline,
                    borderBottomColor: inverse ? theme.color.onBrand : theme.color.linkText,
                    // The room the thicker underline takes, so nothing moves when it thickens.
                    marginBottom: thick ? 0 : rule.underlineHover - rule.underline,
                  }}
                >
                  {content}
                </View>
              );
            return row === undefined ? underlined : <View style={row}>{underlined}</View>;
          }}
    </Pressable>
  );

  // An underlined link is as wide as its words, and so are its press target and its focus ring.
  // A bare link takes the width its container gives it: it wraps a row or a card.
  return variant === 'bare' ? anchor : <View style={AS_WIDE_AS_WORDS}>{anchor}</View>;
}
