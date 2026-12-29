import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { space } from '@/ui/tokens';

import type { BudgetProps, PowerRow } from './present-office';
import { WashFigure, WashValue } from './office-facts';

const LIST: ViewStyle = { gap: space.x4 };
const DESCRIPTION: ViewStyle = { marginTop: space.x1 };

/** What the office decides: each thing by its name and what it means, then the budget it answers for. */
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
          <Text role="label">{row.title}</Text>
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
