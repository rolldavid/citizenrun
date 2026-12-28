import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Text as NativeText, View } from 'react-native';
import type { KeyDownEvent, TextInstance, TextStyle, ViewInstance, ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { focusRingStyle, focusTarget } from '@/ui/focus';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { FieldProofSheet } from './field-proof-sheet';
import type { FieldProofProps } from './field-proof-sheet';
import { Icon } from './icon';
import { useLineTarget } from './line-target';
import { Link } from './link';
import { Pressable, useInteractionPreview } from './pressable';
import { SourceLink } from './source-link';
import { Tag } from './tag';
import { Text } from './text';

type PartKey = 'last_result' | 'votes_to_win' | 'money' | 'record' | 'ballot';

export type WinPathProps = {
  /** The block's head: "What it takes to win". */
  title: string;
  /** The headline's sentences, each with the footing of the part it comes from; [] draws nothing. */
  headline: readonly { text: string; proof: FieldProofProps | null }[];
  /** The parts in order. A part that is switched off is not passed. */
  parts: readonly {
    key: PartKey;
    /** The eyebrow, in sentence case: "Last time", "To win", "Money". */
    label: string;
    /** What the part says at a glance; null when nobody knows it. */
    summary: string | null;
    /** The rest of what it says, one sentence each. */
    details: readonly string[];
    /** The outside pages the part rests on. */
    links: readonly { label: string; url: string; host: string }[];
    /** Set with a null summary: the unknown tag's words, and the page where we look. */
    unknown: { text: string; whereWeLook: { label: string; url: string } | null } | null;
    /** One caption under the sentence: that it was worked out, is disputed, or is past its target. */
    mark: { kind: 'derived' | 'disputed' | 'stale'; text: string } | null;
    /** The footing of the part's value; its source line opens the proof sheet. */
    proof: FieldProofProps | null;
    open: boolean;
    onToggle: () => void;
  }[];
  /** Kept for the pages that bind it. An outside link opens itself. */
  onOpenLink: (url: string) => void;
  /** A part's id where a page names one of its own; a part without one takes `<testID>-<key>`. */
  partTestIDs?: Partial<Record<PartKey, string>>;
  testID: string;
};

type Part = WinPathProps['parts'][number];

const HEAD: ViewStyle = { paddingBottom: space.x2 };
const CARD: ViewStyle = { borderRadius: radius.card, padding: space.cardPadding };
const HEADLINE: ViewStyle = { marginBottom: space.x4 };
// Space separates the parts: no rule stands between two of them.
const PARTS: ViewStyle = { gap: space.x3 };
// The row's fill under a pointer and a finger reaches past its words, which keep the card's edge.
const OUTSET: ViewStyle = { marginHorizontal: -space.x2 };
const ROW: ViewStyle = {
  minHeight: size.target,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  paddingHorizontal: space.x2,
  paddingVertical: space.x1,
};
// A part with nothing to open keeps the rhythm of the rows that open.
const STILL: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingVertical: space.x1,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const DETAILS: ViewStyle = { marginTop: space.x2, gap: space.x2 };
// One detail: a block of the page's ground, as a meter's input is.
const BLOCK: ViewStyle = { borderRadius: radius.control, padding: space.x3 };
const LINKS: ViewStyle = { paddingHorizontal: space.x3, gap: space.x2 };
// The site's name under the link is part of its target: a press on it falls through.
const LINK_ROOM = { top: space.x1 };

/** How far under the baseline the underline of a sentence sits: no token holds it. */
const UNDERLINE_OFFSET = '0.18em';

/** What only the web reads of an underline: its weight, its distance, and that it wraps with the words. */
type WebRunStyle = {
  textDecorationThickness: number;
  textUnderlineOffset: string;
  whiteSpace: 'normal';
};

/** True for a host that takes attributes: the web's text has the method, a phone's has not. */
function takesAttributes(
  target: unknown,
): target is { setAttribute: (name: string, value: string) => void } {
  return (
    typeof target === 'object' &&
    target !== null &&
    'setAttribute' in target &&
    typeof target.setAttribute === 'function'
  );
}

/**
 * Writes the button role on the text itself. The web draws a text that is given the role as a
 * button element, a box of its own that does not wrap with its paragraph; with the role written
 * here the sentence stays text in its line.
 */
function sayButton(target: TextInstance | null): void {
  if (takesAttributes(target)) {
    target.setAttribute('role', 'button');
  }
}

type SourcedSentenceProps = { text: string; onPress: () => void; testID: string };

/**
 * A sentence of the headline that opens its source: text in the paragraph's line, a button to a
 * screen reader and to the keyboard. It is underlined under a pointer and on keyboard focus, and
 * drawn as the sentences beside it otherwise.
 */
function SourcedSentence({ text, onPress, testID }: SourcedSentenceProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const preview = useInteractionPreview();
  const [isHovered, setHovered] = useState(false);
  const [isFocused, setFocused] = useState(false);
  const focused = isFocused || preview.focused === true;
  const underlined = isHovered || preview.hovered === true || focused;
  const underline: TextStyle & WebRunStyle = {
    textDecorationLine: 'underline',
    textDecorationStyle: 'solid',
    textDecorationColor: theme.color.text,
    textDecorationThickness: rule.underline,
    textUnderlineOffset: UNDERLINE_OFFSET,
    whiteSpace: 'normal',
  };
  // The web's text takes focus, reports a pointer and hears keys; a phone's text reads none of these.
  const keyboardAndPointer = {
    tabIndex: 0,
    onMouseEnter: (): void => {
      setHovered(true);
    },
    onMouseLeave: (): void => {
      setHovered(false);
    },
    onFocus: (): void => {
      setFocused(true);
    },
    onBlur: (): void => {
      setFocused(false);
    },
    // A text is no button element, so Enter and Space press it here.
    onKeyDown: (event: KeyDownEvent): void => {
      const { key, repeat } = event.nativeEvent;
      if (repeat === true || (key !== 'Enter' && key !== ' ')) {
        return;
      }
      event.preventDefault();
      onPress();
    },
  };
  return (
    <NativeText
      ref={sayButton}
      accessibilityHint={t('proof.hint')}
      testID={testID}
      style={[underlined ? underline : null, focused ? focusRingStyle(theme, radius.small) : null]}
      onPress={onPress}
      {...keyboardAndPointer}
    >
      <Text role="body">{text}</Text>
    </NativeText>
  );
}

/** The label, then what the part says, then the caption that marks it. */
function PartWords({ part }: { part: Part }): JSX.Element {
  return (
    <>
      <Text role="eyebrow" tone="secondary">
        {part.label}
      </Text>
      {/* Each stands in a box of its own: a space keeps the page's text reading as the name does. */}
      <WordSpace />
      <View style={UNDER}>
        <Text role="body">{part.summary}</Text>
      </View>
      {part.mark === null ? null : <WordSpace />}
      {part.mark === null ? null : (
        <View style={UNDER}>
          <Text role="caption" tone="secondary">
            {part.mark.text}
          </Text>
        </View>
      )}
    </>
  );
}

type PartRowProps = { part: Part; id: string; onOpenProof: (proof: FieldProofProps) => void };

/**
 * One part: its label and its one sentence, and under them, when the part is open, the rest of
 * what it says, the pages it rests on and its source line. A part nobody knows shows the unknown
 * tag where its sentence would stand, and the page where we look.
 */
function PartRow({ part, id, onOpenProof }: PartRowProps): JSX.Element {
  const linkTarget = useLineTarget('body');
  const theme = useTheme();
  const { t } = useTranslation('common');
  const row = useRef<ViewInstance>(null);
  const firstDetail = useRef<ViewInstance>(null);
  const wasOpen = useRef(part.open);
  // Opening the part moves focus to its first detail, so what appeared is read next.
  useEffect(() => {
    if (part.open && !wasOpen.current && firstDetail.current !== null) {
      focusTarget(firstDetail.current);
    }
    wasOpen.current = part.open;
  }, [part.open]);

  if (part.summary === null) {
    const where = part.unknown?.whereWeLook ?? null;
    return (
      <View style={STILL} testID={id}>
        <Text role="eyebrow" tone="secondary">
          {part.label}
        </Text>
        <View style={UNDER}>
          <Tag variant="unknown" {...(part.unknown === null ? {} : { label: part.unknown.text })} />
        </View>
        {where === null ? null : (
          <View style={UNDER}>
            <Text role="meta" tone="secondary">
              {t('win.whereWeLook')}{' '}
              <Link href={where.url} external={true} testID={`${id}-where`}>
                {where.label}
              </Link>
            </Text>
          </View>
        )}
      </View>
    );
  }

  const { proof } = part;
  const opens = part.details.length > 0 || part.links.length > 0 || proof !== null;
  if (!opens) {
    return (
      <View style={STILL} testID={id}>
        <PartWords part={part} />
      </View>
    );
  }

  const named = t('ui.factRow.label', { label: part.label, value: part.summary });
  // The sentence ends with its own full stop, so the caption that marks it follows after a space.
  const said = part.mark === null ? named : `${named} ${part.mark.text}`;
  const source = proof?.sources[0];
  const toggle = (): void => {
    // Closing a part from its own row leaves focus on that row.
    if (part.open && row.current !== null) {
      focusTarget(row.current);
    }
    part.onToggle();
  };
  return (
    <View>
      <View style={OUTSET}>
        <Pressable
          ref={row}
          role="button"
          label={said}
          state={{ expanded: part.open }}
          feedback="fill"
          hover="fill"
          radius={radius.control}
          testID={id}
          onPress={toggle}
        >
          <View style={ROW}>
            <View style={WORDS}>
              <PartWords part={part} />
            </View>
            {/* The chevron swaps in one frame: a cut, with reduced motion or without. */}
            <Icon name={part.open ? 'chevronDown' : 'chevronRight'} size="medium" />
          </View>
        </Pressable>
      </View>
      {part.open ? (
        <View style={DETAILS}>
          {part.details.map((sentence, index) => (
            <View
              // A part may say one thing of two holders in the same words.
              key={`${String(index)}:${sentence}`}
              {...(index === 0 ? { ref: firstDetail, tabIndex: -1 as const } : {})}
              style={[BLOCK, { backgroundColor: theme.color.bg }]}
            >
              <Text role="body">{sentence}</Text>
            </View>
          ))}
          {part.links.length === 0 ? null : (
            <View style={LINKS}>
              {part.links.map((link, index) => (
                <View key={link.url}>
                  <Link
                    href={link.url}
                    external={true}
                    drawn={linkTarget}
                    room={LINK_ROOM}
                    testID={`${id}-link-${String(index + 1)}`}
                  >
                    {link.label}
                  </Link>
                  <View pointerEvents="none">
                    <Text role="meta" tone="secondary" selectable={true}>
                      {link.host}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
          {proof === null || source === undefined ? null : (
            <SourceLink
              confidence={proof.confidenceLevel ?? null}
              text={t('source.lineChecked', { domain: source.publisher, checked: source.checked })}
              onPress={() => {
                onOpenProof(proof);
              }}
              testID={`${id}-source`}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

/**
 * C-WinPath: what it takes to win an office, as one group card under its head (D-943, D-948). The
 * headline leads as one short paragraph, each sentence one tap from its source; then the parts,
 * each a label, one sentence and a chevron. An open part shows the rest of what it says on blocks
 * of the page's ground, as a meter's inputs are, then the pages it rests on and its source line.
 * A part nobody knows says so with the unknown tag and names where we look. It is a reading aid
 * and never a score: no figure is enlarged, nothing is tinted, and space alone separates the parts.
 */
export function WinPath({
  title,
  headline,
  parts,
  partTestIDs,
  testID,
}: WinPathProps): JSX.Element {
  const theme = useTheme();
  const [shown, setShown] = useState<FieldProofProps | null>(null);
  // The sheet closes itself first, then tells the page that bound the proof.
  const sheetProof = useMemo<FieldProofProps | null>(
    () =>
      shown === null
        ? null
        : {
            ...shown,
            onClose: () => {
              setShown(null);
              shown.onClose();
            },
          },
    [shown],
  );
  return (
    <View testID={testID}>
      <View style={HEAD}>
        <Text role="eyebrow" tone="brand" heading={2}>
          {title}
        </Text>
      </View>
      <View
        style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
      >
        {headline.length === 0 ? null : (
          <View style={HEADLINE}>
            <Text role="body">
              {headline.map((sentence, index) => {
                const { proof } = sentence;
                return (
                  // The headline may say one thing twice; its place tells the two apart.
                  <Fragment key={`${String(index)}:${sentence.text}`}>
                    {index === 0 ? null : ' '}
                    {proof === null ? (
                      sentence.text
                    ) : (
                      <SourcedSentence
                        text={sentence.text}
                        onPress={() => {
                          setShown(proof);
                        }}
                        testID={`${testID}-headline-${String(index + 1)}`}
                      />
                    )}
                  </Fragment>
                );
              })}
            </Text>
          </View>
        )}
        <View style={PARTS}>
          {parts.map((part) => (
            <PartRow
              key={part.key}
              part={part}
              id={partTestIDs?.[part.key] ?? `${testID}-${part.key}`}
              onOpenProof={setShown}
            />
          ))}
        </View>
      </View>
      <FieldProofSheet proof={sheetProof} testID={`${testID}-proof`} />
    </View>
  );
}
