import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Disclosure } from '@/ui/components/disclosure';
import { Link } from '@/ui/components/link';
import { MoneyGroupHeading } from '@/ui/components/money-group-heading';
import { SectionHeader } from '@/ui/components/section-header';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import type { MoneySourcesView, PeriodSourcesView } from '@/ui/present/present-funding';
import { size, space } from '@/ui/tokens';

/** `committees`: the same of the committees that gave, behind a control; nothing without it. */
export type MoneySourcesProps = MoneySourcesView &
  Partial<Pick<PeriodSourcesView, 'committees'>> & {
    /** The control that chooses the period, under the heading; without it the page has one. */
    choice?: ReactNode;
    /** True where the block is a section of its page, not a part of the Funding section. */
    section?: boolean;
  };

const BLOCK: ViewStyle = { gap: space.x3 };
// A name may run to several lines: it keeps room over and under it inside its row.
const NAME: ViewStyle = { paddingVertical: space.x2 };
// A link in a line of its own keeps a target's height.
const TARGET: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const METHOD = { role: 'caption', tone: 'secondary' } as const;
const RECEIPT = { role: 'meta', tone: 'secondary' } as const;
/** The room the share column keeps: a figure of one decimal place and its sign, at any text size. */
const SHARE_WIDTH = size.target * 2 + space.x4;

/**
 * C-MoneySources: where a period's money comes from. The heading, the sent lines as sentences, then
 * the industries and interest groups as a table of two columns, the name and its share, in the
 * order they were sent: fixed-width figures at the right, every second row on the ground of the
 * page. Under it the line that says how the groups were made, with the way to the published rule,
 * and the filing the figures were read from. A table and nothing else: no bar, no chart and no
 * color for a group, and every row is drawn the same. No share is added or compared here, and no
 * individual is named. The committees that gave stand behind a control, as a block of their own.
 */
export function MoneySources({
  title,
  lines,
  columns,
  groups,
  basis,
  method,
  receipt,
  committees = null,
  choice = null,
  section = false,
  testID,
}: MoneySourcesProps): JSX.Element {
  return (
    <View style={BLOCK} testID={testID}>
      {section ? (
        <SectionHeader label={title} />
      ) : (
        <MoneyGroupHeading text={title} sentence={false} level={3} />
      )}
      {choice}
      {lines.map((line, index) => (
        // The lines stand in the order sent and never reorder, so a line's place is its key.
        <Text key={index} role="body" selectable={true}>
          {line}
        </Text>
      ))}
      {groups.length === 0 ? null : (
        <Table
          caption={title}
          columns={[
            { id: 'group', header: columns.group },
            { id: 'share', header: columns.share, numeric: true, width: SHARE_WIDTH },
          ]}
          rows={groups.map((group, index) => ({
            // A code may stand twice in what is sent; a row's place never does.
            id: String(index),
            cells: {
              group: (
                <View style={NAME}>
                  <Text role="body" selectable={true}>
                    {group.name}
                  </Text>
                </View>
              ),
              // A row whose sentence holds its own figure leaves the column empty.
              share: group.share === null ? <View /> : { text: group.share, about: false },
            },
          }))}
          testID={`${testID}-table`}
        />
      )}
      <View>
        {method.text === null ? null : (
          <Text role="caption" tone="secondary" selectable={true}>
            {method.text}
          </Text>
        )}
        <Link href={method.href} row={TARGET} line={METHOD} testID={`${testID}-method`}>
          {method.label}
        </Link>
        {receipt === null ? null : (
          <Link
            external={true}
            href={receipt.url}
            row={TARGET}
            line={RECEIPT}
            testID={`${testID}-receipt`}
          >
            {receipt.text}
          </Link>
        )}
      </View>
      {basis === null ? null : (
        <Disclosure labels={basis.labels} icon="info" testID={`${testID}-basis`}>
          <Text role="body" selectable={true}>
            {basis.text}
          </Text>
        </Disclosure>
      )}
      {committees === null ? null : (
        <Disclosure labels={committees.labels} icon="layers" testID={`${testID}-committees`}>
          <MoneySources {...committees.view} />
        </Disclosure>
      )}
    </View>
  );
}
