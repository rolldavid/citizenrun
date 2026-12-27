import type { JSX, ReactNode } from 'react';

import type { MiniMapStillProps } from './mini-map-still';
import { ListRow, RowNameContext } from './list-row';
import { RowIcon } from './row-icon';
import { Text } from './text';
import { WordSpace } from './word-space';

export type PlaceRowProps = Pick<
  MiniMapStillProps,
  'placeName' | 'levelLabel' | 'approximateText' | 'openLabel' | 'onPress' | 'testID'
> & {
  /** A small square picture of where the place is, at the row's start; without one a pin stands there. */
  picture?: ReactNode;
};

/**
 * Where a district is, in words: its name, its level and, where the shape on file is not its own,
 * the words that say so. The whole row opens it on the map, where there is a shape to show.
 */
export function PlaceRow({
  placeName,
  levelLabel,
  approximateText,
  openLabel,
  onPress,
  picture = null,
  testID,
}: PlaceRowProps): JSX.Element {
  const lines = [levelLabel, approximateText].filter((line) => line !== null && line !== '');
  // The words it shows, in the order it draws them, then what a press does.
  const said = [placeName, ...lines, onPress === null ? null : openLabel]
    .filter((part) => part !== null)
    .map((part) => part.replace(/\.$/u, ''))
    .join('. ');
  return (
    <RowNameContext.Provider value={said}>
      <ListRow
        form="floating"
        leading={picture ?? <RowIcon name="pin" />}
        title={placeName}
        subtitle={lines.map((line) => (
          <Text key={line} role="caption" tone="secondary">
            <WordSpace />
            {line}
          </Text>
        ))}
        {...(onPress === null ? {} : { onPress, trailing: { kind: 'chevron' } })}
        testID={testID}
      />
    </RowNameContext.Provider>
  );
}
