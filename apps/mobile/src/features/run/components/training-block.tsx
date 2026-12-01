import type { JSX } from 'react';
import { View } from 'react-native';

import { ListRow } from '@/ui/components/list-row';
import { SectionHeader } from '@/ui/components/section-header';

import { ROWS } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

/** Block 12: where to learn to run, each opened in the system browser. Drawn only with links. */
export function TrainingBlock({ data, t }: BlockProps): JSX.Element | null {
  const links = data.plan.trainingLinks;
  if (links.length === 0) {
    return null;
  }
  return (
    <View>
      <SectionHeader label={t('run:section.training')} />
      <View style={ROWS}>
        {links.map((link, index) => (
          <ListRow
            // The links of a plan keep their order.
            key={index}
            form="floating"
            title={link.name}
            subtitle={t('run:training.line', { scope: link.scope, cost: link.cost })}
            trailing={{ kind: 'chevron' }}
            onPress={() => {
              data.onOpenSource(link.url);
            }}
            testID={`run.training-${String(index)}`}
          />
        ))}
      </View>
    </View>
  );
}
