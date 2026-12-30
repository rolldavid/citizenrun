import { fontCovers, typeRoles } from '@citizenrun/shared';
import { createContext, useContext } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import { Text as NativeText } from 'react-native';
import type { TextInstance, TextStyle } from 'react-native';

import { head } from '@/platform/head';
import { useTheme } from '@/ui/theme';
import { ToneContext, toneColor } from '@/ui/tone';
import type { ResolvedTone, TextTone } from '@/ui/tone';
import { systemFallback, tabularNums, typography } from '@/ui/typography';
import type { TypeRole } from '@/ui/typography';

export type { TextTone } from '@/ui/tone';

export type TextProps = {
  role: TypeRole;
  /** Default 'primary'; 'inherit' inside another C-Text. */
  tone?: TextTone;
  /** Adds fixed-width digits: for a number that changes in place or sits in a column. */
  tabular?: boolean;
  /** Cut with an ellipsis after this many lines. */
  numberOfLines?: number;
  align?: 'start' | 'center' | 'end';
  /** Default false. True: the lines come out about as long as each other, and no word is left alone on the last. */
  even?: boolean;
  /** The heading role, at this level. */
  heading?: 1 | 2 | 3;
  /** Default false; true for source lines and long-form text. */
  selectable?: boolean;
  /** Hidden from screen readers: a decorative repeat. */
  hidden?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  /** A heading that takes focus from code, as a level 1 heading always can: a panel that opens moves focus to its heading. */
  focusTarget?: boolean;
  /** Reaches the text itself, so a caller can move focus to a heading. */
  ref?: Ref<TextInstance>;
  /** Strings, numbers and nested C-Text. */
  children: ReactNode;
};

/** What only the web reads of a heading; React Native's own types leave both out. */
type WebHeadingProps = { 'aria-level'?: 1 | 2 | 3; tabIndex?: -1 };

const TEXT_ALIGN = { start: 'left', center: 'center', end: 'right' } as const;

/** Under a C-Text, the height of its lines: what is drawn there stands in one of them. Null elsewhere. */
const TextRunContext = createContext<number | null>(null);

/**
 * True where the caller is drawn inside a C-Text. A phone sets a box that stands there on the line
 * as one block, off the baseline of the words beside it, so what belongs in the sentence is drawn
 * as text.
 */
export function useInTextRun(): boolean {
  return useContext(TextRunContext) !== null;
}

/** The largest text scale a holder lets the C-Text in it take; null where there is no holder. */
const ScaleLimitContext = createContext<number | null>(null);

/**
 * Stops the C-Text under it from growing past `max` times the size of its role, whatever the text
 * size: for text drawn inside a holder of a fixed size, which cannot grow with it.
 */
export function TextScaleLimit(props: { max: number; children: ReactNode }): JSX.Element {
  return (
    <ScaleLimitContext.Provider value={props.max}>{props.children}</ScaleLimitContext.Provider>
  );
}

const TextGrowContext = createContext(1);

/** Draws the C-Text under it `by` times as large, over the size the reader chose: words that grow with the window. */
export function TextGrow({ by, children }: { by: number; children: ReactNode }): JSX.Element {
  return <TextGrowContext.Provider value={by}>{children}</TextGrowContext.Provider>;
}

/**
 * The largest scale a text takes: the lower of its role's limit and its holder's, and undefined
 * with neither. A holder never makes text smaller than its role, and a phone reads a limit under 1
 * as none.
 */
function largestScale(ofRole: number | undefined, ofHolder: number | null): number | undefined {
  if (ofHolder === null) {
    return ofRole;
  }
  const held = Math.max(1, ofHolder);
  return ofRole === undefined ? held : Math.min(ofRole, held);
}

function times(value: number | undefined, factor: number): number | undefined {
  return value === undefined ? undefined : value * factor;
}

/** The role's style, or the system font's when the role's face cannot draw the whole string. */
function faceStyle(role: TypeRole, children: ReactNode): TextStyle {
  const drawn = typography[role].style;
  if (typeof children !== 'string' || fontCovers(typeRoles[role].face, children)) {
    return drawn;
  }
  // The system font takes the place of the family and its tracking; the role keeps its capitals.
  const fallback = systemFallback(role);
  return drawn.textTransform === undefined
    ? fallback
    : { ...fallback, textTransform: drawn.textTransform };
}

/** How tall the bundled faces draw a line, in ems: the ascent and the descent of the font files. */
const FACE_LINE = 1.26;

/**
 * The room a text needs under its last line. Where a role's line is shorter than its face draws,
 * the box of the text ends above the tails of the last line, and a phone cuts them there. The room
 * is taken back from the space after the text, so nothing around it moves. `grows` is the largest
 * the text is drawn against its style.
 */
function roomUnderLastLine(face: TextStyle, grows: number): number {
  if (face.fontSize === undefined || face.lineHeight === undefined) {
    return 0;
  }
  const short = face.fontSize * FACE_LINE - face.lineHeight;
  return short > 0 ? Math.ceil((short / 2) * grows) : 0;
}

/**
 * The height of the line a text stands in. A phone gives every line of a text the height its first
 * words ask for, so a smaller text at the start would press all the lines together and cut the
 * letters of the larger one: there it takes the height of the text around it.
 */
function lineHeightIn(run: number | null, own: number | undefined): number | undefined {
  return head.pageLines || run === null || own === undefined ? own : Math.max(run, own);
}

/** Only the web reads it; a phone breaks its lines by the two props beside the style. */
const EVEN_BREAKS = { lineBreakStrategyIOS: 'push-out', textBreakStrategy: 'balanced' } as const;
const EVEN_LINES = { textWrap: 'balance' } as const;

/** A phone cuts a text at its box, below which the tails of the last line stand (roomUnderLastLine). */
const DRAWN_WHOLE: TextStyle = { overflow: 'visible' };

/**
 * A level 1 heading takes focus from code only so a screen reader announces a new screen. It is not
 * a control, so it draws no focus ring. A style of its own replaces the browser's ring, which a
 * width alone does not.
 */
const FOCUS_TARGET: TextStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/** A level 1 heading can take focus from code, so a screen reader announces a new screen. */
function headingProps(heading: 1 | 2 | 3 | undefined, focusTarget: boolean): WebHeadingProps {
  if (heading === undefined) {
    return {};
  }
  return heading === 1 || focusTarget
    ? { 'aria-level': heading, tabIndex: -1 }
    : { 'aria-level': heading };
}

/**
 * C-Text: the only way text reaches the screen. It applies a type role, a tone, the whole-string
 * fallback and the scaling limits. A nested C-Text may change role and inherits the tone.
 */
export function Text({
  role,
  tone,
  tabular = false,
  numberOfLines,
  align,
  even = false,
  heading,
  selectable = false,
  hidden = false,
  focusTarget = false,
  accessibilityLabel,
  testID,
  ref,
  children,
}: TextProps): JSX.Element {
  const theme = useTheme();
  const parentTone = useContext(ToneContext);
  const held = useContext(ScaleLimitContext);
  const grown = useContext(TextGrowContext);
  const run = useContext(TextRunContext);
  const asked = tone ?? (parentTone === null ? 'primary' : 'inherit');
  const resolved: ResolvedTone = asked === 'inherit' ? (parentTone ?? 'primary') : asked;

  // A capped role stops growing at the largest scale the big roles take, and text in a holder of a
  // fixed size at the scale its holder sets.
  const largest = largestScale(typography[role].maxFontSizeMultiplier, held);
  const chosen = largest === undefined ? theme.textScale : Math.min(theme.textScale, largest);
  const scale = chosen * grown;
  const face = faceStyle(role, children);
  // A phone grows the text with its own text size, up to the limit of the role.
  const room = roomUnderLastLine(face, Math.max(scale, (largest ?? 1) * grown));
  const lineHeight = lineHeightIn(run, times(face.lineHeight, scale));
  const style: TextStyle = {
    ...face,
    fontSize: times(face.fontSize, scale),
    lineHeight,
    letterSpacing: times(face.letterSpacing, scale),
    color: toneColor(theme.color, resolved),
    ...(tabular ? tabularNums : {}),
    ...(align === undefined ? {} : { textAlign: TEXT_ALIGN[align] }),
    ...(heading === 1 || (heading !== undefined && focusTarget) ? FOCUS_TARGET : {}),
    ...(room === 0 ? {} : { paddingBottom: room, marginBottom: -room }),
    ...(head.pageLines ? {} : DRAWN_WHOLE),
    ...(even ? EVEN_LINES : {}),
  };

  return (
    <ToneContext.Provider value={resolved}>
      <TextRunContext.Provider value={lineHeight ?? 0}>
        <NativeText
          ref={ref}
          {...headingProps(heading, focusTarget)}
          role={heading === undefined ? undefined : 'heading'}
          style={style}
          numberOfLines={numberOfLines}
          {...(even ? EVEN_BREAKS : {})}
          selectable={selectable}
          maxFontSizeMultiplier={largest}
          aria-label={accessibilityLabel}
          aria-hidden={hidden ? true : undefined}
          accessibilityElementsHidden={hidden ? true : undefined}
          importantForAccessibility={hidden ? 'no-hide-descendants' : undefined}
          testID={testID}
        >
          {children}
        </NativeText>
      </TextRunContext.Provider>
    </ToneContext.Provider>
  );
}
