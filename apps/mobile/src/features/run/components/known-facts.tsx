import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { Text } from '@/ui/components/text';
import type { DisplayValue } from '@/ui/display-value';

import { UNDER } from './run-plan-parts';

const NONE: ViewStyle = {};

/**
 * Facts as tiles, two to a row, with the ones nobody knows as quiet lines together under them:
 * "Filing fee: not known yet". Each keeps its own test id, whether it is known or not.
 */
export function KnownFacts({
  facts,
  idPrefix,
  t,
}: {
  facts: readonly { key: string; label: string; value: DisplayValue }[];
  idPrefix: string;
  t: TFunction;
}): JSX.Element {
  const known = facts.filter((fact) => fact.value.text !== null);
  const missing = facts.filter((fact) => fact.value.text === null);
  return (
    <View>
      {known.length === 0 ? null : (
        <FactTiles>
          {known.map((fact) => (
            <FactTile
              key={fact.key}
              label={fact.label}
              value={fact.value}
              valueRole="heading"
              line={null}
              testID={`${idPrefix}-${fact.key}`}
            />
          ))}
        </FactTiles>
      )}
      {missing.length === 0 ? null : (
        <View style={known.length === 0 ? NONE : UNDER}>
          {missing.map((fact) => (
            <Text key={fact.key} role="caption" tone="secondary" testID={`${idPrefix}-${fact.key}`}>
              {t('common:ui.factRow.label', { label: fact.label, value: t('common:notKnownYet') })}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}
