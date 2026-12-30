import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { space } from '@/ui/tokens';

import type { BudgetProps, PowerRow } from '@citizenrun/shared/pages/office-parts';
import { WashFigure, WashValue } from './office-facts';

const LIST: ViewStyle = { gap: space.x4 };
// The word stands beside the name, and under it where the line has no room.
const HEAD: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  columnGap: space.x2,
};
const DESCRIPTION: ViewStyle = { marginTop: space.x1 };

/** What the office decides: each thing by its name, how far it decides it and what it means, then the budget it answers for. */
export function OfficeControls({
  powers,
  budget,
}: {
  powers: readonly PowerRow[];
  budget: BudgetProps | null;
}): JSX.Element {
  return (
    <View style={LIST}>
      {powers.map((row) => (
        <View key={row.key} testID={row.testID}>
          <View style={HEAD}>
            <Text role="label">{row.title}</Text>
            {row.share === null ? null : (
              <>
                <WordSpace />
                <Text role="caption" tone="secondary">
                  {row.share}
                </Text>
              </>
            )}
          </View>
          {row.description === '' ? null : (
            <>
              <WordSpace />
              <View style={DESCRIPTION}>
                <Text role="body" tone="secondary">
                  {row.description}
                </Text>
              </View>
            </>
          )}
        </View>
      ))}
      {budget === null ? null : (
        <WashFigure label={budget.label}>
          <WashValue value={budget.value} testID={budget.testID} />
        </WashFigure>
      )}
    </View>
  );
}
