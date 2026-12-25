import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { GroupCard } from '@/ui/components/group-card';
import { Link } from '@/ui/components/link';
import { List } from '@/ui/components/list';
import { Text } from '@/ui/components/text';
import { presentExecActionRow } from '@/ui/present/present-record';
import { reportControl } from '@/ui/present/present-report-sheet';
import { size, space } from '@/ui/tokens';

import type { RecordActionsViewModel } from '../view-models/record-actions.types';

import { ExecActionRow } from './exec-action-row';
import { ACTIONS_TEST_IDS, COLUMN } from './record-actions-parts';
import { useRecordWords } from './record-words';
import { ReportSheetHost } from './report-sheet-host';

// What the screen draws once the list has answered. It loads it on demand, by
// './record-actions-page-loader' (D-448).

type ReadyActions = Extract<RecordActionsViewModel, { status: 'ready' }>;

/** The report sheet has one id on every screen that draws it. */
const REPORT_SHEET_TEST_ID = 'record.report-sheet';

// A card's shadow reaches past its edge, and a list clips at its own. So the list stands a step
// wider than the column, and each of its parts keeps the column's edge with the same step inside.
const REACH = space.x2;
const LIST_REACH: ViewStyle = { flex: 1, marginHorizontal: -REACH };
const IN_LIST: ViewStyle = {
  ...COLUMN,
  maxWidth: size.officeContent + 2 * REACH,
  paddingHorizontal: REACH,
};
// Each act is a group of its own: space keeps two apart, with no line between them.
const ROW: ViewStyle = { ...IN_LIST, paddingBottom: space.x3 };
const HEADER: ViewStyle = { ...IN_LIST, paddingTop: space.x4, paddingBottom: space.x3 };
const PERSON_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const PERSON_LINE = { role: 'caption', tone: 'secondary' } as const;
const EMPTY: ViewStyle = { marginTop: space.x2 };
const END: ViewStyle = { ...IN_LIST, paddingTop: space.x4, paddingBottom: space.x12 };

/**
 * The list itself: the person's link, then every executive act as it was sent, newest first as
 * sent, each a group of its own with its date and its official pages, and more of them as the
 * reader reaches the end. An act is a sentence: a signature and a veto are drawn alike, and
 * nothing here counts, sorts or filters the list.
 */
export function RecordActionsPage({ vm }: { vm: ReadyActions }): JSX.Element {
  const { t, record: recordT, report: reportT, ctx } = useRecordWords();
  const { person, items, report } = vm.data;

  // Each act carries the control on its own target; a held one is the notice alone.
  const presented = items.items.map((row, index) =>
    presentExecActionRow(row, recordT, ctx, {
      report: reportControl(report, row.reportTarget, row.title, reportT, vm.stale),
      testID: `${ACTIONS_TEST_IDS.row}-${String(index)}`,
    }),
  );
  const dropped = presented.reduce((sum, entry) => sum + entry.dropped, 0);
  const none = items.items.length === 0 && (items.status === 'end' || items.status === 'ready');

  const header = (
    <View style={HEADER}>
      <Link
        href={person.recordHref}
        row={PERSON_LINK}
        line={PERSON_LINE}
        testID={ACTIONS_TEST_IDS.person}
      >
        {person.name}
      </Link>
      {none ? (
        <View style={EMPTY}>
          <Text role="body" testID={ACTIONS_TEST_IDS.empty}>
            {t('record:ui.actions.empty')}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const end = (
    <View style={END}>
      {dropped > 0 ? (
        <Text role="caption" tone="secondary" testID={ACTIONS_TEST_IDS.newerLines}>
          {t('record:ui.newerLines')}
        </Text>
      ) : null}
    </View>
  );

  return (
    <>
      <View style={LIST_REACH}>
        <List
          items={items.items}
          renderItem={(_row, index) => {
            const props = presented[index]?.props ?? null;
            // An act this build has no words for keeps its place and draws nothing.
            return props === null ? (
              <View />
            ) : (
              <View style={ROW}>
                <GroupCard>
                  <ExecActionRow {...props} />
                </GroupCard>
              </View>
            );
          }}
          keyOf={(row) => row.key}
          header={header}
          // The person is already in view: more rows load below them.
          status={items.status === 'loading' ? 'loadingMore' : items.status}
          loadingShape="plainRow"
          inset={REACH}
          end={end}
          onEndReached={items.onEndReached}
          onRetryMore={items.onRetryMore}
          testID={ACTIONS_TEST_IDS.list}
        />
      </View>
      <ReportSheetHost flow={report} testID={REPORT_SHEET_TEST_ID} />
    </>
  );
}
