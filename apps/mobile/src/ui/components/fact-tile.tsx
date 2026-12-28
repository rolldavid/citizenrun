import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { DisplayValue } from '@/ui/display-value';
import { elevationStyle } from '@/ui/elevation';
import type { IconName } from '@/ui/icons';
import { numeralWidth } from '@/ui/numeral-width';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space, textScale } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { TILE_GAP } from './fact-tiles';
import { FieldProofSheet } from './field-proof-sheet';
import type { FieldProofProps } from './field-proof-sheet';
import { GradientFill } from './gradient-fill';
import { Icon } from './icon';
import { keepDates } from './keep-together';
import { Pressable } from './pressable';
import { Tag } from './tag';
import { Text } from './text';

export type FactTileProps = {
  /** "Term", "Pays": drawn in capitals. */
  label: string;
  icon?: IconName | null;
  value: DisplayValue;
  /** 'body': a sentence, or more words than read at a glance. */
  valueRole: 'numeral' | 'heading' | 'body';
  /** The date or the reason, under the value. */
  line: string | null;
  /**
   * Look only. 'plain': half a row. 'wide': across both columns. 'wash': on the wash gradient with
   * no shadow, for a section's one large figure. 'split': wide, with the days-left block at its right.
   * 'lead': one of the page's first two facts: a large value, half a row at every text size.
   */
  form?: 'plain' | 'wide' | 'wash' | 'split' | 'lead';
  /** 'split' only: the count and its words ("12", "days left"), beside the date the tile states; on the last day the words alone. */
  daysLeft?: { count: string | null; words: string } | null;
  /**
   * 'about' reads as an estimate does. 'upTo' says "up to" before a figure that is the most the law
   * allows and 'atLeast' "at least" before one that is the least, on the figure's baseline and never
   * as a tag.
   */
  qualifier?: 'about' | 'upTo' | 'atLeast' | null;
  /**
   * One caption under the value, in the line's place: how the value was worked out, that its
   * sources differ, or when it was checked (D-945).
   */
  mark?: { kind: 'derived' | 'disputed' | 'stale'; text: string } | null;
  /**
   * The value's footing (D-943 item 5): the whole tile is then one target. With `onPress` the tile
   * calls it, and the screen opens the one C-FieldProofSheet it holds; without, the tile opens a
   * sheet of its own.
   */
  proof?: FieldProofProps | null;
  /** Opens the value's source: the whole tile is then one target. */
  onPress?: () => void;
  /** Required with `onPress` or `proof`. */
  testID?: string;
};

/** The padding of a tile: between two steps of the space scale. */
const TILE_PADDING = space.x3 + space.pip;

// Two tiles of a row are as tall as the taller of them.
const STRETCH: ViewStyle = { flexGrow: 1 };
const TILE: ViewStyle = { borderRadius: radius.row, padding: TILE_PADDING, minWidth: 0 };
// Half a row less the room between: two stand side by side and a third starts the next row.
const HALF: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: '40%' };
const WHOLE: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: '100%' };
const WASH_GROUND: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.row,
  overflow: 'hidden',
};
const LABEL: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const LABEL_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const VALUE: ViewStyle = { marginTop: space.x1, alignItems: 'flex-start' };
const LINE: ViewStyle = { marginTop: space.x1 };
// A tile that opens something is a target of the smallest size at least.
const TARGET: ViewStyle = { minHeight: size.target };
const SPLIT: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const SPLIT_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const DAYS: ViewStyle = {
  minWidth: size.input,
  borderRadius: radius.tile,
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
  alignItems: 'center',
};

/**
 * The days-left block: the count over its words on the coral tint, beside a deadline's date and
 * never without it.
 */
export function DaysLeftBlock({
  count,
  words,
}: {
  count: string | null;
  words: string;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[DAYS, { backgroundColor: theme.color.tintCoral }]}>
      {count === null ? null : (
        <Text role="numeralHeading" tone="onTintCoral" tabular align="center">
          {count}
        </Text>
      )}
      {count === null ? null : <WordSpace />}
      <Text role="caption" tone="onTintCoral" align="center">
        {words}
      </Text>
    </View>
  );
}

/**
 * C-FactTile: one fact as a tile: term, pay, seats up. A label in capitals with its icon, the value
 * and one line with its date or reason. The tile itself says "about" before an estimate, at full
 * contrast, and draws the unknown tag where the value is not known; it never fades a value and
 * never leaves a dash. "About", and "up to" or "at least" before a legal limit, are small words on
 * the figure's baseline. Under a value that is worked out, disputed or past its freshness target one
 * caption says so, in the line's place; a disputed tile keeps its value. Two stand in a row inside
 * `FactTiles`; at large text they stack, but for a page's two lead tiles, whose words wrap instead.
 * With `onPress` or a `proof` the tile is one target that opens the value's footing: it gives under a
 * finger as every pressable surface does, and draws no chevron, no icon and no underline to say so.
 */
export function FactTile({
  label,
  icon = null,
  value,
  valueRole,
  line,
  form = 'plain',
  daysLeft = null,
  qualifier = null,
  mark = null,
  proof = null,
  onPress,
  testID,
}: FactTileProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  const [proofOpen, setProofOpen] = useState(false);
  const pressable = onPress !== undefined || proof !== null;
  if (__DEV__ && pressable && testID === undefined) {
    throw new Error('A pressable fact tile needs a testID.');
  }
  if (__DEV__ && form === 'split' && line === null) {
    throw new Error('A days-left block never stands without its date.');
  }
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  const wash = form === 'wash';
  const lead = form === 'lead';
  const whole = (stacked && !lead) || form === 'wide' || form === 'split';
  const upTo = qualifier === 'upTo';
  const atLeast = qualifier === 'atLeast';
  const about = value.about || qualifier === 'about';
  const drawn =
    value.text === null
      ? null
      : upTo
        ? t('qualifier.upToValue', { value: value.text })
        : atLeast
          ? t('qualifier.atLeastValue', { value: value.text })
          : about
            ? t('aboutValue', { value: value.text })
            : value.text;
  // The mark stands where the line does: a tile has one caption.
  const caption = mark === null ? line : mark.text;
  // Half a row holds a sum at a lead tile's size, but not once the text is large or the sum is wider
  // than half a small phone's row: it steps down one, so its digits stay together.
  const room = (layout.mainWidth - layout.gutter * 2 - TILE_GAP) / 2 - TILE_PADDING * 2;
  const longest = Math.max(
    0,
    ...(value.text ?? '')
      .split(' ')
      .map((word) => numeralWidth(word, layout.fontScale, 'numeralTitle')),
  );
  const tight = stacked || (layout.breakpoint === 'compact' && longest > room);
  const numeral = lead && tight ? 'numeralHeading' : 'numeralTitle';
  const role = valueRole === 'numeral' || lead ? numeral : valueRole;
  // The small words before a figure: that it is an estimate, or the most or the least the law allows.
  const before = upTo
    ? t('qualifier.upTo')
    : atLeast
      ? t('qualifier.atLeast')
      : about
        ? t('about')
        : null;

  const facts = (
    <>
      <View style={LABEL}>
        {icon === null ? null : <Icon name={icon} size="small" tone="secondary" />}
        <View style={LABEL_WORDS}>
          <Text role="eyebrow" tone="secondary">
            {label}
          </Text>
        </View>
      </View>
      <WordSpace />
      <View style={VALUE}>
        {drawn === null ? (
          <Tag variant="unknown" />
        ) : before === null ? (
          <Text role={role}>{drawn}</Text>
        ) : (
          // The small word and the figure are one line of text, so they share a baseline.
          <Text role={role}>
            <Text role="bodyStrong">{before}</Text> {value.text}
          </Text>
        )}
      </View>
      {caption === null ? null : <WordSpace />}
      {caption === null ? null : (
        <View style={LINE}>
          {/* No line limit: a caption wraps and is never cut. */}
          <Text role="caption" tone="secondary">
            {keepDates(caption)}
          </Text>
        </View>
      )}
    </>
  );
  const inside =
    form === 'split' && daysLeft !== null ? (
      <View style={SPLIT}>
        <View style={SPLIT_WORDS}>{facts}</View>
        <WordSpace />
        <DaysLeftBlock {...daysLeft} />
      </View>
    ) : (
      facts
    );
  const placed = whole ? WHOLE : HALF;
  const ground = (fill: string): ViewStyle[] => [
    TILE,
    wash ? {} : elevationStyle(theme.name, 'raised'),
    { backgroundColor: fill },
  ];
  const paint = wash ? (
    <View style={WASH_GROUND}>
      <GradientFill gradient="wash" />
    </View>
  ) : null;

  if (!pressable) {
    // One element for a phone's screen reader, which reads the words in it in the order they are
    // drawn. Two tiles side by side are otherwise read across: both labels, then both values.
    return (
      <View style={[placed, ...ground(theme.color.surface)]} accessible={true} testID={testID}>
        {paint}
        {inside}
      </View>
    );
  }
  const named = t('ui.factRow.label', { label, value: drawn ?? t('notKnownYet') });
  // A tile that is pressed is read whole, as it is drawn: the value, then the caption under it.
  const captioned =
    caption === null ? named : t('ui.factTile.withCaption', { name: named, caption });
  const said =
    form === 'split' && daysLeft !== null
      ? [captioned, daysLeft.count, daysLeft.words].filter((part) => part !== null).join(' ')
      : captioned;
  // The screen's own sheet where it gives a press; else the tile's.
  const ownsSheet = proof !== null && onPress === undefined;
  const open =
    onPress ??
    ((): void => {
      setProofOpen(true);
    });
  return (
    <View style={placed}>
      <Pressable
        role="button"
        label={said}
        {...(proof === null ? {} : { hint: t('proof.hint') })}
        feedback="move"
        hover="none"
        stretch={true}
        radius={radius.row}
        testID={testID ?? ''}
        onPress={open}
      >
        {({ hovered, pressed }) => (
          <View
            style={[
              ...ground(
                pressed
                  ? theme.color.pressedBg
                  : hovered
                    ? theme.color.hoverBg
                    : theme.color.surface,
              ),
              TARGET,
              STRETCH,
            ]}
          >
            {wash && !hovered && !pressed ? paint : null}
            {inside}
          </View>
        )}
      </Pressable>
      {ownsSheet ? (
        <FieldProofSheet
          proof={
            proofOpen
              ? {
                  ...proof,
                  onClose: () => {
                    setProofOpen(false);
                    proof.onClose();
                  },
                }
              : null
          }
          testID={`${testID ?? ''}-proof`}
        />
      ) : null}
    </View>
  );
}
