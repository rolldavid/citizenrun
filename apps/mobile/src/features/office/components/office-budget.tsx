import type { JSX } from 'react';
import { View } from 'react-native';

import { BigNumber } from '@/ui/components/big-number';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';

import { SOURCES, WashFigure } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { presentBudget } from './present-office';

/** Block 7: the money the office answers for, on the wash, with the year it is of and its source. */
export function OfficeBudget({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const budget = presentBudget(data.office, t, ctx, page);
  return (
    <View>
      <SectionHeader label={t('office:section.budget')} />
      <WashFigure>
        <BigNumber {...budget.number} />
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
