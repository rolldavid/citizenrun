import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { WordSpace } from '@/ui/components/fact-row';
import { IssueTile } from '@/ui/components/issue-tile';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { ROWS } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { presentControls } from './present-office';
import type { PowerRow } from './present-office';

// The relevance words at the left of their line, the issues' tiles at its right.
const RELEVANCE_LINE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
  marginTop: space.x1,
};
const WORDS: ViewStyle = { flexShrink: 1 };
const TILES: ViewStyle = { flexDirection: 'row', gap: space.x1, marginLeft: 'auto' };
const DESCRIPTION: ViewStyle = { marginTop: space.x1 };

/**
 * What a power's row says as one target: every word it shows, in the order it draws them, then the
 * issues its tiles stand for, which it shows as pictures.
 */
function nameOf(row: PowerRow): string {
  return [row.title, row.relevance, row.description, ...row.tiles.map((tile) => tile.label)]
    .filter((part): part is string => part !== null && part !== '')
    .join('. ');
}

function Power({ row }: { row: PowerRow }): JSX.Element {
  return (
    <RowNameContext.Provider value={nameOf(row)}>
      <ListRow
        form="floating"
        title={row.title}
        subtitle={
          <>
            <WordSpace />
            <View style={RELEVANCE_LINE}>
              {row.relevance === null ? null : (
                <View style={WORDS}>
                  <Text role="caption" tone="secondary">
                    {row.relevance}
                  </Text>
                </View>
              )}
              {row.tiles.length === 0 ? null : (
                <View style={TILES}>
                  {row.tiles.map((tile) => (
                    // The row fills under a pointer, and a tile on a filled ground keeps its keyline.
                    <IssueTile
                      key={tile.issueId}
                      issueId={tile.issueId}
                      label={tile.label}
                      keyline={true}
                    />
                  ))}
                </View>
              )}
            </View>
            <WordSpace />
            {row.description === '' ? null : (
              <View style={DESCRIPTION}>
                <Text role="caption" tone="secondary">
                  {row.description}
                </Text>
              </View>
            )}
          </>
        }
        onPress={row.onPress}
        testID={row.testID}
      />
    </RowNameContext.Provider>
  );
}

/**
 * Block 6: each power of the office as a row card that opens its footing. No drawing and no colour but
 * the issues' tiles.
 */
export function OfficeControls({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const rows = presentControls(data.office, data.issues, t, ctx, page);
  return (
    <View>
      <SectionHeader label={t('office:section.controls')} />
      <View style={ROWS}>
        {rows.map((row) => (
          <Power key={row.key} row={row} />
        ))}
      </View>
    </View>
  );
}
