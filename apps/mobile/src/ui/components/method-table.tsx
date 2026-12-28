import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { DisplayValue } from '@/ui/display-value';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { FactRow, WordSpace } from './fact-row';
import { Link } from './link';
import { RowsCard } from './rows-card';
import { Table } from './table';
import type { TableProps } from './table';
import { Tag } from './tag';
import { Text } from './text';

export type MethodTableProps = {
  /** Names the table for a screen reader. */
  caption: string;
  columns: readonly {
    id: string;
    header: string;
    numeric?: boolean;
    /** A column of sentences or phrases: in a block its words are drawn as text to read. */
    prose?: boolean;
  }[];
  rows: readonly {
    id: string;
    /** By column id. A column the row leaves out is a value nobody knows. */
    cells: Readonly<Record<string, DisplayValue>>;
    /** The page the row opens. */
    href?: string;
  }[];
  /** The one line drawn when there are no rows. */
  empty?: string;
  testID: string;
};

type Column = MethodTableProps['columns'][number];
type Row = MethodTableProps['rows'][number];

/** From this many columns a table that does not fit draws each row as a block. */
const BLOCKS_FROM = 3;
// The room one column needs at the default text size: the unknown tag, the widest thing a cell
// never wraps or cuts, with the cell's own room at each side.
const COLUMN_ROOM = size.target * 3 + space.x4;

const UNKNOWN: DisplayValue = { text: null, about: false };

const BLOCKS: ViewStyle = { gap: space.x2 };
const BLOCK: ViewStyle = { paddingVertical: space.x2 };
// A name that opens a page keeps a target's height to itself.
const NAME_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const NAME_LINE = { role: 'label' } as const;
// Words that wrap keep room over and under them, so two rows of sentences never touch.
const WORDS: ViewStyle = { paddingVertical: space.x2 };
const FACT_WORDS: ViewStyle = { paddingVertical: space.x2, gap: space.x1 };
const EMPTY_IN_TABLE: ViewStyle = { paddingHorizontal: space.x2, paddingVertical: space.x3 };

/** A value as it is worded: "about" before an estimate, and null for one nobody knows. */
function wordsOf(value: DisplayValue, about: (value: string) => string): string | null {
  return value.text === null ? null : value.about ? about(value.text) : value.text;
}

/**
 * A label and the sentence that belongs to it, one under the other and both from the left: the
 * form of a fact row for words that are read and not looked up. Its room is the fact row's.
 */
export function FactWords({ label, words }: { label: string; words: string }): JSX.Element {
  return (
    <View style={FACT_WORDS}>
      <Text role="body" tone="secondary">
        {label}
      </Text>
      <WordSpace />
      <Text role="body">{words}</Text>
    </View>
  );
}

/**
 * C-MethodTable: a small table of published numbers. A table with its caption as its name; on a
 * phone, a table of three columns or more is drawn row by row instead, each row a card under its
 * first value, so nothing scrolls sideways. A wider window draws it the same way when its columns
 * have no room for the unknown tag in each at the text size in use, so no tag runs into its
 * neighbour or past the table's edge. A value nobody knows is the unknown tag and an estimate
 * reads "about". The rows stand in the order given: nothing is sorted, ranked, marked or added up.
 */
export function MethodTable({
  caption,
  columns,
  rows,
  empty,
  testID,
}: MethodTableProps): JSX.Element | null {
  const theme = useTheme();
  const { breakpoint, mainWidth, gutter, fontScale } = useBreakpoint();
  const { t } = useTranslation('common');
  const about = (value: string): string => t('aboutValue', { value });
  // The table stands in a column of long-form text, or in what the window leaves of one, and the
  // tag grows with the text.
  const room = Math.min(size.longForm, mainWidth - gutter * 2);
  const needed = columns.length * COLUMN_ROOM * Math.max(fontScale, theme.textScale);
  const fits = breakpoint !== 'compact' && needed <= room;

  if (fits || columns.length < BLOCKS_FROM) {
    // Words wrap inside their column, so a sentence is never cut; a number keeps its one line.
    const cellsOf = (row: Row): TableProps['rows'][number]['cells'] => {
      const cells: Record<string, DisplayValue | ReactElement> = {};
      columns.forEach((column, index) => {
        const value = row.cells[column.id];
        if (value === undefined) {
          return;
        }
        const words = wordsOf(value, about);
        // The first cell of a row that opens a page names the row, so the table words it itself.
        const named = index === 0 && row.href !== undefined;
        cells[column.id] =
          words === null || column.numeric === true || named ? (
            value
          ) : (
            <View style={WORDS}>
              <Text role="body">{words}</Text>
            </View>
          );
      });
      return cells;
    };
    return (
      <Table
        caption={caption}
        columns={columns}
        rows={rows.map((row) => ({
          id: row.id,
          cells: cellsOf(row),
          ...(row.href === undefined ? {} : { href: row.href }),
        }))}
        {...(empty === undefined
          ? {}
          : {
              empty: (
                <View style={EMPTY_IN_TABLE}>
                  <Text role="caption" tone="secondary">
                    {empty}
                  </Text>
                </View>
              ),
            })}
        testID={testID}
      />
    );
  }

  if (rows.length === 0) {
    return empty === undefined ? null : (
      <View testID={testID}>
        <Text role="caption" tone="secondary">
          {empty}
        </Text>
      </View>
    );
  }

  const [first, ...rest] = columns;
  const nameOf = (row: Row): JSX.Element => {
    const value: DisplayValue = (first === undefined ? undefined : row.cells[first.id]) ?? UNKNOWN;
    const words = wordsOf(value, about);
    if (words === null) {
      return <Tag variant="unknown" />;
    }
    if (row.href === undefined) {
      return <Text role="label">{words}</Text>;
    }
    return (
      <Link href={row.href} row={NAME_LINK} line={NAME_LINE} testID={`${testID}-${row.id}`}>
        {words}
      </Link>
    );
  };
  const factOf = (row: Row, column: Column): JSX.Element => {
    const value = row.cells[column.id] ?? UNKNOWN;
    const words = column.prose === true ? wordsOf(value, about) : null;
    return words === null ? (
      <FactRow key={column.id} label={column.header} value={value} />
    ) : (
      <FactWords key={column.id} label={column.header} words={words} />
    );
  };

  return (
    <View role="list" aria-label={caption} style={BLOCKS} testID={testID}>
      {rows.map((row) => (
        <View key={row.id} role="listitem">
          <RowsCard>
            <View style={BLOCK} testID={row.href === undefined ? `${testID}-${row.id}` : undefined}>
              {nameOf(row)}
              {rest.map((column) => factOf(row, column))}
            </View>
          </RowsCard>
        </View>
      ))}
    </View>
  );
}
