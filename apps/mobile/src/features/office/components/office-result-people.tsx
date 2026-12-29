import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { WordSpace } from '@/ui/components/fact-row';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { rule, space } from '@/ui/tokens';

export type ResultPersonRow = {
  key: string;
  name: string;
  /** "Democratic", as the ballot named it; null where it named none. */
  party: string | null;
  /** "Won"; null for everyone else, of whom nothing is said. */
  outcome: string | null;
  /** "18,204 votes"; null where nobody's votes are on file. */
  votes: string | null;
  /** "52.8%"; null unless the votes of all are known. */
  share: string | null;
};

export type OfficeResultPeopleProps = {
  /** "Unofficial"; null for a certified result. */
  unofficial: string | null;
  rows: readonly ResultPersonRow[];
  /** Why there are no shares, or that the votes per person are not known; null for neither. */
  note: string | null;
  testID: string;
};

const LIST: ViewStyle = { marginTop: space.x3 };
const ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  columnGap: space.x4,
  rowGap: space.x1,
  paddingVertical: space.x2,
};
const WHO: ViewStyle = { flexShrink: 1, gap: space.x1 };
// The votes take the rest of the line, at its right; under a long name they go below it.
const COUNT: ViewStyle = { flexGrow: 1, flexShrink: 1, alignItems: 'flex-end' };
const NOTE: ViewStyle = { marginTop: space.x2 };

/** Everyone who ran in a past election, by votes, in the sheet its row opens. */
export function OfficeResultPeople({
  unofficial,
  rows,
  note,
  testID,
}: OfficeResultPeopleProps): JSX.Element {
  const theme = useTheme();
  return (
    <View style={LIST} testID={testID}>
      {unofficial === null ? null : <Tag variant="outline" label={unofficial} />}
      {rows.map((row, index) => (
        <View
          key={row.key}
          style={[
            ROW,
            index === 0
              ? null
              : { borderTopWidth: rule.hairline, borderTopColor: theme.color.rule },
          ]}
          testID={`${testID}-row`}
        >
          <View style={WHO}>
            <Text role="bodyStrong">{row.name}</Text>
            {row.party === null ? null : (
              <Text role="meta" tone="secondary">
                {row.party}
              </Text>
            )}
            {row.outcome === null ? null : <Tag variant="solid" label={row.outcome} />}
          </View>
          {row.votes === null ? null : (
            <>
              <WordSpace />
              <View style={COUNT}>
                <Text role="body" tabular={true} align="end">
                  {row.votes}
                </Text>
                {row.share === null ? null : (
                  <Text role="meta" tone="secondary" tabular={true} align="end">
                    {row.share}
                  </Text>
                )}
              </View>
            </>
          )}
        </View>
      ))}
      {note === null ? null : (
        <View style={NOTE}>
          <Text role="caption" tone="secondary">
            {note}
          </Text>
        </View>
      )}
    </View>
  );
}
