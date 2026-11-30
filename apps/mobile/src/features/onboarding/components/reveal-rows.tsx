import type { TFunction } from '@citizenrun/shared';
import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';

import { ListRow } from '@/ui/components/list-row';
import { Rule } from '@/ui/components/rule';

import type { DistrictRevealViewModel } from '../view-models/reveal.types';

import { revealRowLevel } from './present-reveal';

export type RevealRowsProps = {
  rows: DistrictRevealViewModel['rows'];
  t: TFunction;
};

export const REVEAL_ROW_TEST_ID = 'onboarding.reveal-row';

/**
 * SCR-onboarding-reveal: the person's districts, one row each, in the order the view-model gives
 * them: the name, and under it the level. A row is read, not pressed.
 */
export function RevealRows({ rows, t }: RevealRowsProps): JSX.Element {
  return (
    <View>
      {rows.map((row, index) => (
        <Fragment key={row.id}>
          {index === 0 ? null : <Rule variant="soft" />}
          <ListRow
            size="compact"
            title={row.name}
            subtitle={revealRowLevel(row.level, t)}
            testID={REVEAL_ROW_TEST_ID}
          />
        </Fragment>
      ))}
    </View>
  );
}
