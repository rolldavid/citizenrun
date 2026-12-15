import type { JSX } from 'react';
import { View } from 'react-native';

import { Disclosure } from '@/ui/components/disclosure';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';

import { ROWS } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

/** Block 12: where to learn to run, each opened in the system browser. Drawn only with links. */
export function TrainingBlock({ data, t }: BlockProps): JSX.Element | null {
  const links = data.plan.trainingLinks;
  if (links.length === 0) {
    return null;
  }
  const rows = links.map((link, index) => {
    const detail = t('run:training.line', { scope: link.scope, cost: link.cost });
    return (
      <RowNameContext.Provider key={index} value={`${link.name}. ${detail}`}>
        <ListRow
          form="floating"
          title={link.name}
          subtitle={
            <Text role="caption" tone="secondary">
              {detail}
            </Text>
          }
          trailing={{ kind: 'chevron' }}
          onPress={() => {
            data.onOpenSource(link.url);
          }}
          testID={`run.training-${String(index)}`}
        />
      </RowNameContext.Provider>
    );
  });
  return (
    <View>
      <SectionHeader label={t('run:section.training')} />
      <View style={ROWS}>
        {rows.slice(0, 2)}
        {rows.length <= 2 ? null : (
          <Disclosure
            icon="layers"
            testID="run.training-more"
            labels={{ open: t('run:training.more'), close: t('run:training.less') }}
          >
            <View style={ROWS}>{rows.slice(2)}</View>
          </Disclosure>
        )}
      </View>
    </View>
  );
}
