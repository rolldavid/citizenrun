import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { MethodTable } from './method-table';
import type { MethodTableProps } from './method-table';
import { SectionHeader } from './section-header';
import { Text } from './text';

export type CommitteeTotalsProps = {
  title: string;
  /** What the committee reported, by period. */
  reported: MethodTableProps;
  /** Counts of officeholders with a row, by chamber, with the note that stands under them. */
  reach: MethodTableProps & { note: string };
  /** The ids of the two tables. */
  partTestIDs: { reported: string; reach: string };
  testID: string;
};

const TABLES: ViewStyle = { gap: space.x6 };
const UNDER_CAPTION: ViewStyle = { marginTop: space.x2 };
const NOTE: ViewStyle = { marginTop: space.x2 };

/** True for a table that has something to draw: a row, or the line that stands for none. */
function drawn(table: MethodTableProps): boolean {
  return table.rows.length > 0 || table.empty !== undefined;
}

/** One table under its caption, and the note that belongs to it. */
function Totals({
  table,
  note,
  testID,
}: {
  table: MethodTableProps;
  note: string | null;
  testID: string;
}): JSX.Element {
  return (
    <View>
      <Text role="label">{table.caption}</Text>
      <View style={UNDER_CAPTION}>
        <MethodTable {...table} testID={testID} />
      </View>
      {note === null ? null : (
        <View style={NOTE}>
          <Text role="caption" tone="secondary">
            {note}
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * C-CommitteeTotals: a committee's two tables, each under its caption: what it reported, and how
 * many current officeholders have a row from it, by chamber.
 * No row adds two kinds, no column names a person and nothing is marked as first. A table with no
 * row and no line for none is left out with its caption; with both left out nothing is drawn.
 */
export function CommitteeTotals({
  title,
  reported,
  reach,
  partTestIDs,
  testID,
}: CommitteeTotalsProps): JSX.Element | null {
  if (!drawn(reported) && !drawn(reach)) {
    return null;
  }
  return (
    <View testID={testID}>
      <SectionHeader label={title} />
      <View style={TABLES}>
        {drawn(reported) ? (
          <Totals table={reported} note={null} testID={partTestIDs.reported} />
        ) : null}
        {drawn(reach) ? (
          <Totals table={reach} note={reach.note} testID={partTestIDs.reach} />
        ) : null}
      </View>
    </View>
  );
}
