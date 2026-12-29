import type { JSX } from 'react';

import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';

/** Facts as tiles, two to a row. The caller hands only the ones that are known. */
export function KnownFacts({
  facts,
  idPrefix,
}: {
  facts: readonly { key: string; label: string; value: string }[];
  idPrefix: string;
}): JSX.Element {
  return (
    <FactTiles>
      {facts.map((fact) => (
        <FactTile
          key={fact.key}
          label={fact.label}
          value={{ text: fact.value, about: false }}
          valueRole="heading"
          line={null}
          testID={`${idPrefix}-${fact.key}`}
        />
      ))}
    </FactTiles>
  );
}
