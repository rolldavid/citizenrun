import type { JSX } from 'react';
import { View } from 'react-native';

import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';

import { SOURCES, WashFigure, WashValue, washName } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentBudget } from './present-office';

/**
 * Block 7: the money the office answers for, on the wash, with the year it is of and its source.
 * Under the figure one caption: what the sum counts, by the name of the survey it is from, or the
 * words that say it is disputed or past its target (D-945). The panel opens the figure's footing.
 */
export function OfficeBudget({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const budget = presentBudget(data.office, t, ctx, page, data.depth);
  if (budget === null) {
    return null;
  }
  const caption = budget.mark?.text ?? budget.caption;
  return (
    <View>
      <SectionHeader label={t('office:section.budget')} />
      <WashFigure
        label={budget.number.label}
        caption={caption}
        press={
          budget.onPress === undefined
            ? null
            : {
                label: washName(budget.number.label, budget.number.value, caption, t),
                hint: t('common:proof.hint'),
                onPress: budget.onPress,
                testID: `${OFFICE_TEST_IDS.proofOpen}-budget`,
              }
        }
      >
        <WashValue value={budget.number.value} testID={budget.number.testID} />
      </WashFigure>
      {budget.sources.length === 0 ? null : (
        <View style={SOURCES}>
          {budget.sources.map((source) => (
            <SourceLink key={source.testID} {...source} />
          ))}
        </View>
      )}
    </View>
  );
}
