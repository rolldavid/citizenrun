import type { JSX } from 'react';
import { View } from 'react-native';

import { FactRow } from '@/ui/components/fact-row';
import type { MethodFact } from '@/ui/present/present-method';

/**
 * A group of facts, each a label and its value, as one list a screen reader hears by its name: the
 * topic, the outcome or the body the facts are about. The rows stand in the order given.
 */
export function FactList({
  label,
  rows,
}: {
  label: string;
  rows: readonly MethodFact[];
}): JSX.Element {
  return (
    <View role="list" aria-label={label}>
      {rows.map((row, index) => (
        // The rows of a group never reorder, so a row's place is its key.
        <View key={index} role="listitem">
          <FactRow label={row.label} value={row.value} />
        </View>
      ))}
    </View>
  );
}
