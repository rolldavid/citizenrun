import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { useLargerText } from './crowded-beside';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Tag } from './tag';
import { Text } from './text';
import { WordSpace } from './word-space';

/** One amount or share of a detail: its words at the left, the figure at the right. */
export type MoneyFact = {
  id: string;
  label: string;
  /** Null reads "not known yet". */
  value: string | null;
  /** What the figure is a share of, or the day it is of, under its words. */
  note?: string | null;
  testID?: string;
};

export type MoneyFactsProps = {
  /** The amounts by what a person asks of them; a group with no heading leads. */
  groups: readonly { id: string; heading: string | null; facts: readonly MoneyFact[] }[];
  /** Whole sentences under the amounts: what they leave out, and how they are counted. */
  lines: readonly string[];
  /** The official pages the amounts were read from. */
  sources: readonly SourceLineProps[];
};

// The groups stand beside one another where there is room, so a figure stays close to its words; on a
// phone each is as wide as the page.
const GROUPS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: space.x8,
  // Each group has its room under it, and the last row gives it back.
  marginBottom: -space.x6,
};
const COLUMN: ViewStyle = {
  flexGrow: 1,
  flexShrink: 1,
  flexBasis: size.target * 5,
  maxWidth: size.emptyLine,
};
const LIST: ViewStyle = { ...COLUMN, gap: space.x2, marginBottom: space.x6 };
const FACT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: space.x3,
};
const STACKED: ViewStyle = { gap: space.pip };
const WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const FIGURE: ViewStyle = { flexShrink: 0 };
const LINES: ViewStyle = { marginTop: space.x4, gap: space.x2 };

/**
 * The amounts behind a total, in groups by what a person asks, each under a small heading; one amount
 * to a row, the figures under one another at the right; then the sentences that belong to them and the
 * pages they were read from. At large text a figure stands under its words. Internal to the design
 * system.
 */
export function MoneyFacts({ groups, lines, sources }: MoneyFactsProps): JSX.Element {
  const large = useLargerText();
  return (
    <View>
      <View style={GROUPS}>
        {groups.map((group) => (
          <View key={group.id} style={LIST}>
            {group.heading === null ? null : (
              <Text role="eyebrow" tone="secondary" heading={3}>
                {group.heading}
              </Text>
            )}
            {group.facts.map(({ id, label, value, note = null, testID }) => (
              <View key={id} style={large ? STACKED : FACT} testID={testID}>
                <View style={WORDS}>
                  <Text role="body">{label}</Text>
                  {note === null ? null : (
                    <>
                      <WordSpace />
                      <Text role="caption" tone="secondary">
                        {note}
                      </Text>
                    </>
                  )}
                </View>
                <WordSpace />
                <View style={FIGURE}>
                  {value === null ? (
                    <Tag variant="unknown" />
                  ) : (
                    <Text role="label" tabular={true} selectable={true}>
                      {value}
                    </Text>
                  )}
                </View>
              </View>
            ))}
          </View>
        ))}
        {/* Empty columns fill the last row, so a group alone in it is as wide as those above it. */}
        {groups.slice(1).map((group) => (
          <View key={`${group.id}-column`} style={COLUMN} />
        ))}
      </View>
      {lines.length === 0 ? null : (
        <View style={LINES}>
          {lines.map((line) => (
            <Text key={line} role="caption" tone="secondary" selectable={true}>
              {line}
            </Text>
          ))}
        </View>
      )}
      {sources.map((source) => (
        <SourceLine key={source.testID} {...source} />
      ))}
    </View>
  );
}
