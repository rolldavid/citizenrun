import { clamp, roundHalfAwayFromZero } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { AmountBar } from './progress';
import { Text } from './text';

export type MeterProps = {
  form: 'feed' | 'page';
  /** "Ease", "Impact". */
  name: string;
  /** 0 to 100; null is "not known yet". */
  score: number | null;
  /** "Easier than most"; it begins with "about" when the confidence is low. */
  phrase: string | null;
  /** Page form: the inputs panel under the meter is open. */
  expanded?: boolean;
  /** Feed: opens the office page at its effort section. Page: opens and closes the panel. */
  onPress: () => void;
  /** Lets the bar fill once, the first time this item is seen. */
  itemKey?: string;
  testID: string;
};

// One target, at least as high as the smallest one: a tile of the page's ground inside a card.
const FEED: ViewStyle = {
  minHeight: size.target,
  borderRadius: radius.row,
  padding: space.x3,
};
// A group card of its own: the inputs stand under it.
const PAGE: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  borderRadius: radius.card,
  padding: space.cardPadding,
};
const FEED_NAME_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  marginBottom: space.x2,
};
const FEED_NAME: ViewStyle = { flex: 1, minWidth: 0 };
const FEED_PHRASE: ViewStyle = { marginTop: space.x2 };
const PAGE_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  marginBottom: space.x2,
};
const PAGE_PHRASE: ViewStyle = { flex: 1, minWidth: 0 };
// Out of the meter's layout, so a word space takes no room in it.
const WORD_SPACE: ViewStyle = { position: 'absolute' };

/**
 * A space between the name and the phrase. Each stands in a box of its own with nothing between
 * them in the page's text, where the name would run into the phrase's first word and the meter's
 * text would not read as its name does. It draws nothing and no screen reader meets it.
 */
function WordSpace(): JSX.Element {
  return (
    <View style={WORD_SPACE}>
      <Text role="caption" hidden={true}>
        {' '}
      </Text>
    </View>
  );
}

/** The top of a score's range. */
const SCORE_MAX = 100;
/** The tenths of the bar: a score fills it to the nearest one. */
const TENTHS = 10;
const POINTS_PER_TENTH = SCORE_MAX / TENTHS;

/** How many tenths of the bar a score fills: its share of the scale, rounded half away from zero. */
function litOf(score: number | null): number {
  return score === null ? 0 : clamp(roundHalfAwayFromZero(score / POINTS_PER_TENTH), 0, TENTHS);
}

/**
 * C-Meter: Ease or Impact as one round bar and a phrase, never a number. The bar is the track
 * color filled from the left to the score's tenth with the meter gradient; a score nobody knows is
 * the empty track and "not known yet"; low confidence changes the phrase alone. The whole meter is
 * one target: in a feed card a tile of the page's ground, on a page a group card. On first view
 * the bar fills once per item (MO-meters).
 */
export function Meter({
  form,
  name,
  score,
  phrase,
  expanded = false,
  onPress,
  itemKey,
  testID,
}: MeterProps): JSX.Element {
  const { t } = useTranslation('common');
  const lit = litOf(score);
  const words = score === null || phrase === null ? t('notKnownYet') : phrase;
  const label = t('ui.meter.outOfTen', { name, phrase: words, count: lit });
  const theme = useTheme();
  const share = lit / TENTHS;

  if (form === 'feed') {
    return (
      <Pressable
        role="button"
        label={label}
        feedback="move"
        hover="none"
        radius={radius.row}
        testID={testID}
        onPress={onPress}
      >
        {({ hovered, pressed }) => (
          <View
            style={[
              FEED,
              {
                backgroundColor: pressed
                  ? theme.color.pressedBg
                  : hovered
                    ? theme.color.hoverBg
                    : theme.color.bg,
              },
            ]}
          >
            <View style={FEED_NAME_ROW}>
              <View style={FEED_NAME}>
                <Text role="eyebrow" tone="secondary">
                  {name}
                </Text>
              </View>
              <Icon name="chevronRight" size="small" tone="secondary" />
            </View>
            <WordSpace />
            <AmountBar
              share={share}
              height={size.meter.feed}
              fill="meter"
              once="meters"
              itemKey={itemKey}
            />
            <View style={FEED_PHRASE}>
              <Text role="label">{words}</Text>
            </View>
          </View>
        )}
      </Pressable>
    );
  }

  return (
    <Pressable
      role="button"
      label={label}
      state={{ expanded }}
      feedback="move"
      hover="none"
      radius={radius.card}
      testID={testID}
      onPress={onPress}
    >
      {({ hovered, pressed }) => (
        <View
          style={[
            PAGE,
            elevationStyle(theme.name, 'card'),
            {
              backgroundColor: pressed
                ? theme.color.pressedBg
                : hovered
                  ? theme.color.hoverBg
                  : theme.color.surface,
            },
          ]}
        >
          <View style={PAGE_ROW}>
            <Text role="eyebrow" tone="secondary">
              {name}
            </Text>
            <WordSpace />
            <View style={PAGE_PHRASE}>
              <Text role="label" align="end">
                {words}
              </Text>
            </View>
            {/* The chevron swaps in one frame: a cut. */}
            <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size="medium" />
          </View>
          <AmountBar
            share={share}
            height={size.meter.page}
            fill="meter"
            once="meters"
            itemKey={itemKey}
          />
        </View>
      )}
    </Pressable>
  );
}
