import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { List } from '@/ui/components/list';
import { Rule } from '@/ui/components/rule';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { RecordVotesViewModel } from '../view-models/record-votes.types';

import { useListedVotes } from './listed-votes';
import { COLUMN, VOTES_TEST_IDS } from './record-votes-parts';
import { useRecordWords } from './record-words';
import { ReportSheetHost } from './report-sheet-host';

// What the screen draws once the list has answered. It loads it on demand, by
// './record-votes-page-loader' (D-448).

type ReadyVotes = Extract<RecordVotesViewModel, { status: 'ready' }>;

/** The report sheet has one id on every screen that draws it. */
const REPORT_SHEET_TEST_ID = 'record.report-sheet';

// A vote's receipt row reaches a step past the column at each side, and a list clips at its own
// edge. So the list stands that step wider than the column, and each of its parts keeps the
// column's edge with the same step inside.
const REACH = space.x2;
const LIST_REACH: ViewStyle = { flex: 1, marginHorizontal: -REACH };
const IN_LIST: ViewStyle = {
  ...COLUMN,
  maxWidth: size.officeContent + 2 * REACH,
  paddingHorizontal: REACH,
};
const HEADER: ViewStyle = { ...IN_LIST, paddingTop: space.x4, paddingBottom: space.x3 };
const LINK_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINK_LINE = { role: 'caption', tone: 'secondary' } as const;
const PART: ViewStyle = { marginTop: space.x3 };
// The rule between two rows: the list leaves its row gap above it, and it keeps as much below.
const ROW_RULE: ViewStyle = { marginBottom: space.x2 };
const END: ViewStyle = { ...IN_LIST, paddingTop: space.x4, paddingBottom: space.x12 };

/**
 * The list itself: the person's link, what the list is, then every vote as it was sent, newest
 * first, and more of them as the reader reaches the end. Nothing here counts, sorts or filters it.
 */
export function RecordVotesPage({ vm }: { vm: ReadyVotes }): JSX.Element {
  const { t } = useRecordWords();
  const { person, votes, fromVote, newestHref, report, onOpenLink, onRefresh } = vm.data;
  const listed = useListedVotes({
    rows: votes.items,
    focused: fromVote,
    report,
    offline: vm.stale,
    onOpenLink,
    testIDs: VOTES_TEST_IDS,
  });
  const none = votes.items.length === 0 && (votes.status === 'end' || votes.status === 'ready');

  const header = (
    <View style={HEADER}>
      <Link href={person.recordHref} row={LINK_ROW} line={LINK_LINE} testID={VOTES_TEST_IDS.person}>
        {person.name}
      </Link>
      {none ? (
        <View style={PART}>
          <Text role="body" testID={VOTES_TEST_IDS.empty}>
            {t('record:ui.allVotes.empty')}
          </Text>
        </View>
      ) : (
        <Text role="caption" tone="secondary">
          {t('record:ui.allVotes.note')}
        </Text>
      )}
      {fromVote === null ? null : (
        <View style={PART} testID={VOTES_TEST_IDS.fromVote}>
          <Text role="caption">{t('record:ui.allVotes.fromVote')}</Text>
          <Link href={newestHref} row={LINK_ROW} line={LINK_LINE} testID={VOTES_TEST_IDS.newest}>
            {t('record:ui.allVotes.newest')}
          </Link>
        </View>
      )}
    </View>
  );

  const end = (
    <View style={END}>
      {listed.dropped > 0 ? (
        <Text role="caption" tone="secondary" testID={VOTES_TEST_IDS.newerLines}>
          {t('record:ui.newerLines')}
        </Text>
      ) : null}
    </View>
  );

  return (
    <>
      <View style={LIST_REACH}>
        <List
          items={votes.items}
          renderItem={(_row, index) => (
            <View style={IN_LIST}>
              {index === 0 ? null : (
                <View style={ROW_RULE}>
                  <Rule variant="soft" />
                </View>
              )}
              {listed.row(index)}
            </View>
          )}
          keyOf={(row) => row.rollCallKey}
          header={header}
          separator="soft"
          // The person is already in view: more rows load below them.
          status={votes.status === 'loading' ? 'loadingMore' : votes.status}
          loadingShape="plainRow"
          inset={REACH}
          end={end}
          onEndReached={votes.onEndReached}
          onRetryMore={votes.onRetryMore}
          onRefresh={onRefresh}
          refreshing={vm.refreshing}
          testID={VOTES_TEST_IDS.list}
        />
      </View>
      {listed.detail}
      <ReportSheetHost flow={report} testID={REPORT_SHEET_TEST_ID} />
    </>
  );
}
