import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { focusTarget } from '@/ui/focus';
import { useTight } from '@/ui/shells/use-tight';
import { space } from '@/ui/tokens';

import { IssueGridChip } from './issue-chip';

export type IssueGridProps = {
  /** Every issue, in the order they are shown; `label` is a chip's accessible name where `name` is short. */
  issues: readonly { id: string; name: string; label?: string }[];
  /** The group's accessible name: the text of the screen's heading. */
  label?: string;
  selectedIds: readonly string[];
  starredIds: readonly string[];
  maxSelected: number;
  maxStarred: number;
  onToggle: (id: string) => void;
  onToggleStar: (id: string) => void;
  /** A tap past `maxSelected`, or a star past `maxStarred`: nothing changes and the screen says why. */
  onLimit: (limit: 'selected' | 'starred') => void;
  /** Default 2: how many chips stand in a row. A tight layout has one. */
  columns?: 2 | 3;
  /** The chip the focus moves to once, when it is named: the first of those just added. */
  focusedId?: string | null;
  testID: string;
};

type GridIssue = IssueGridProps['issues'][number];

const GRID: ViewStyle = { gap: space.x1 };
const ROW: ViewStyle = { flexDirection: 'row', gap: space.x2 };
// A row, so its chip is as high as the cell by stretching.
const CELL: ViewStyle = { flex: 1, minWidth: 0, flexDirection: 'row' };

/** The issues in rows of `perRow`, in their own order. */
function rowsOf(issues: readonly GridIssue[], perRow: number): GridIssue[][] {
  const rows: GridIssue[][] = [];
  for (let start = 0; start < issues.length; start += perRow) {
    rows.push(issues.slice(start, start + perRow));
  }
  return rows;
}

/**
 * C-IssueGrid: every issue on one screen, as equal columns of chips, two unless the caller asks for
 * three, and one column on a tight layout. A row is as high as its tallest chip. The chips keep the
 * order they are given: selecting never moves one. Past either limit a tap changes nothing and
 * `onLimit` is called.
 */
export function IssueGrid({
  issues,
  label,
  selectedIds,
  starredIds,
  maxSelected,
  maxStarred,
  onToggle,
  onToggleStar,
  onLimit,
  columns = 2,
  focusedId = null,
  testID,
}: IssueGridProps): JSX.Element {
  const { t } = useTranslation('common');
  // One column on a tight layout.
  const tight = useTight();
  const perRow = tight ? 1 : columns;
  const focusedChip = useRef<ViewInstance>(null);

  useEffect(() => {
    if (focusedId !== null && focusedChip.current !== null) {
      focusTarget(focusedChip.current);
    }
  }, [focusedId]);

  const press = (id: string, selected: boolean): void => {
    if (selected || selectedIds.length < maxSelected) {
      onToggle(id);
    } else {
      onLimit('selected');
    }
  };
  const pressStar = (id: string, starred: boolean): void => {
    if (starred || starredIds.length < maxStarred) {
      onToggleStar(id);
    } else {
      onLimit('starred');
    }
  };

  return (
    <View role="group" aria-label={label} style={GRID} testID={testID}>
      {rowsOf(issues, perRow).map((row) => (
        <View key={row[0]?.id} style={ROW}>
          {row.map((item) => {
            const selected = selectedIds.includes(item.id);
            const starred = starredIds.includes(item.id);
            return (
              <View key={item.id} style={CELL}>
                <IssueGridChip
                  {...(item.id === focusedId ? { ref: focusedChip } : {})}
                  issueId={item.id}
                  name={item.name}
                  label={item.label ?? item.name}
                  size="md"
                  selected={selected}
                  onPress={() => {
                    press(item.id, selected);
                  }}
                  star={
                    selected
                      ? {
                          starred,
                          label: t('ui.issueGrid.star', { name: item.name }),
                          onToggle: () => {
                            pressStar(item.id, starred);
                          },
                        }
                      : null
                  }
                  testID={`${testID}-${item.id}`}
                />
              </View>
            );
          })}
          {/* The last row's chips keep their columns: empty cells stand in for what is missing. */}
          {Array.from({ length: perRow - row.length }, (_, place) => (
            <View key={place} style={CELL} />
          ))}
        </View>
      ))}
    </View>
  );
}
