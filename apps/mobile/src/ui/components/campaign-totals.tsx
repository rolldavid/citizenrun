import { useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { FigureSet } from './figure-set';
import type { SetFigure } from './figure-set';
import { GradientFill } from './gradient-fill';
import { Icon } from './icon';
import { MoneyFacts } from './money-facts';
import type { MoneyFactsProps } from './money-facts';
import { Pressable } from './pressable';
import { Tag } from './tag';
import { Text } from './text';
import { useLargerText } from './crowded-beside';
import { WordSpace } from './word-space';

export type CampaignTotalsProps = {
  /** What was raised, or what the state calls it, with its period; null where it is said elsewhere. */
  raised: {
    label: string;
    /** Null reads "not known yet". */
    value: string | null;
  } | null;
  /** That the amounts are of several campaigns of the person together; null for one. */
  together?: string | null;
  /** What was spent and what was left, side by side; none where the block has the first amount alone. */
  beside: readonly SetFigure[];
  /** What the campaign owes, only where it owes something; and which amounts nobody knows. */
  lines: readonly string[];
  /** The day the amounts are of, said once; null where none is stated. */
  day: string | null;
  /** The share control of what was raised. */
  share?: ReactElement | null;
  /** The amounts behind these, one press away; null with nothing more to say. */
  detail: (MoneyFactsProps & { labels: { open: string; close: string } }) | null;
  testID: string;
};

const BLOCK: ViewStyle = { borderRadius: radius.card, overflow: 'hidden' };
const INSIDE: ViewStyle = { padding: space.cardPadding };
// The control under it has room of its own.
const OVER_MORE: ViewStyle = { paddingBottom: space.x1 };
const VALUE: ViewStyle = { marginTop: space.x1, alignItems: 'flex-start' };
const BESIDE: ViewStyle = { marginTop: space.x4, maxWidth: size.emptyLine };
const FIRST: ViewStyle = { maxWidth: size.emptyLine };
const LINE: ViewStyle = { marginTop: space.x3 };
// Over the end of the first line, whose words leave its width free.
const SHARE: ViewStyle = { position: 'absolute', top: space.x2, right: space.x2 };
const BESIDE_SHARE: ViewStyle = { marginRight: size.target + space.x2 - space.cardPadding };
const TOGGLE: ViewStyle = {
  // As high as its two round corners, or the focus ring is drawn with smaller ones than the block's.
  minHeight: radius.card * 2,
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
  paddingHorizontal: space.cardPadding,
  paddingVertical: space.x2,
};
const TOGGLE_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const DETAIL: ViewStyle = {
  paddingHorizontal: space.cardPadding,
  paddingTop: space.x4,
  paddingBottom: space.x4,
};
/** The most characters of an amount that stands in its larger size on a phone. */
const LARGE_MAX = 11;
/** The same at large text, where each character is wider. */
const LARGE_MAX_LARGER_TEXT = 9;

/**
 * C-CampaignTotals: the money of one campaign at a glance. What was raised, large, over what was
 * spent and what was left; what is owed, only where something is; and the day once. Everything
 * behind these amounts is one press away, in the same block. An amount nobody filed says so, and a
 * reported zero is a zero.
 */
export function CampaignTotals({
  raised,
  together = null,
  beside,
  lines,
  day,
  share = null,
  detail,
  testID,
}: CampaignTotalsProps): JSX.Element {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const most = useLargerText() ? LARGE_MAX_LARGER_TEXT : LARGE_MAX;
  return (
    <View style={BLOCK} testID={testID}>
      <GradientFill gradient="wash" />
      <View style={detail === null ? INSIDE : [INSIDE, OVER_MORE]}>
        {raised === null ? null : (
          <>
            <View style={share === null ? null : BESIDE_SHARE}>
              <Text role="eyebrow" tone="secondary">
                {raised.label}
              </Text>
            </View>
            <WordSpace />
            <View style={VALUE}>
              {raised.value === null ? (
                <Tag variant="unknown" />
              ) : (
                <Text
                  role={raised.value.length > most ? 'numeralTitle' : 'numeralDisplay'}
                  tabular={true}
                  selectable={true}
                >
                  {raised.value}
                </Text>
              )}
            </View>
          </>
        )}
        {together === null ? null : (
          <>
            <WordSpace />
            <Text role="body">{together}</Text>
          </>
        )}
        {beside.length === 0 ? null : (
          <View style={raised === null && together === null ? FIRST : BESIDE}>
            <FigureSet figures={beside} />
          </View>
        )}
        {lines.map((line) => (
          <View key={line} style={LINE}>
            <Text role="body" selectable={true}>
              {line}
            </Text>
          </View>
        ))}
        {day === null ? null : (
          <View style={LINE}>
            <Text role="caption" tone="secondary">
              {day}
            </Text>
          </View>
        )}
      </View>
      {share === null ? null : <View style={SHARE}>{share}</View>}
      {detail === null ? null : (
        <>
          <Pressable
            role="button"
            label={open ? detail.labels.close : detail.labels.open}
            state={{ expanded: open }}
            onPress={() => {
              setOpen(!open);
            }}
            ringInside={true}
            radius={radius.card}
            testID={`${testID}-more`}
          >
            <View style={TOGGLE}>
              <View style={TOGGLE_WORDS}>
                <Text role="label" tone="brand">
                  {open ? detail.labels.close : detail.labels.open}
                </Text>
              </View>
              <Icon name={open ? 'minus' : 'chevronDown'} size="medium" tone="brand" />
            </View>
          </Pressable>
          {open ? (
            <View
              style={[DETAIL, { backgroundColor: theme.color.surface }]}
              testID={`${testID}-detail`}
            >
              <MoneyFacts groups={detail.groups} lines={detail.lines} sources={detail.sources} />
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}
