import type { PersonVoteRow } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { GroupCard } from '@/ui/components/group-card';
import { ListRow } from '@/ui/components/list-row';
import { Rule } from '@/ui/components/rule';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { Href } from '@/lib/view-models/common.types';

import type { RecentVotes } from '../view-models/record-votes.types';
import type { RecordReportFlow } from '../view-models/shared.types';

import { useListedVotes } from './listed-votes';
import { errorSentence, useRecordWords } from './record-words';

/** The ids of the newest votes on the Record section. A row adds its place from 0 after a hyphen. */
export const RECENT_VOTES_TEST_IDS = {
  block: 'record.all-votes',
  loading: 'record.all-votes-loading',
  retry: 'record.all-votes-retry',
  row: 'record.all-votes-row',
  topic: 'record.all-votes-topic',
  detail: 'record.all-votes-detail',
  all: 'record.all-votes-all',
  newerLines: 'record.all-votes-newer-lines',
} as const;

const AFTER_TITLE: ViewStyle = { marginTop: space.x1 };
const PART: ViewStyle = { marginTop: space.x3 };

type Bind = { report: RecordReportFlow; offline: boolean; onOpenLink: (url: string) => void };

/** The newest votes with a rule between two, then the row that leads to all of them. */
function RecentRows({
  rows,
  href,
  ...bind
}: Bind & { rows: readonly PersonVoteRow[]; href: Href }): JSX.Element {
  const { t } = useRecordWords();
  const listed = useListedVotes({ rows, ...bind, testIDs: RECENT_VOTES_TEST_IDS });
  return (
    <>
      <View style={AFTER_TITLE}>
        <Text role="caption" tone="secondary">
          {t('record:ui.allVotes.note')}
        </Text>
      </View>
      {rows.map((row, index) => (
        <View key={row.rollCallKey}>
          {index === 0 ? null : <Rule variant="soft" />}
          {listed.row(index)}
        </View>
      ))}
      {listed.dropped === 0 ? null : (
        <Text role="caption" tone="secondary" testID={RECENT_VOTES_TEST_IDS.newerLines}>
          {t('record:ui.newerLines')}
        </Text>
      )}
      <ListRow
        title={t('record:ui.allVotes.all')}
        trailing={{ kind: 'chevron' }}
        size="compact"
        href={href}
        testID={RECENT_VOTES_TEST_IDS.all}
      />
      {listed.detail}
    </>
  );
}

/**
 * "All votes" on the Record section: the newest votes with or without a topic, and the way to the
 * whole list. It counts nothing. A person with no vote to list has no such group.
 */
export function AllVotesBlock({
  votes,
  ...bind
}: Bind & { votes: NonNullable<RecentVotes> }): JSX.Element {
  const { t } = useRecordWords();
  const title = t('record:ui.allVotes.title');
  return (
    <View role="group" aria-label={title} testID={RECENT_VOTES_TEST_IDS.block}>
      <GroupCard>
        <Text role="bodyStrong">{title}</Text>
        {votes.status === 'ready' ? (
          <RecentRows rows={votes.rows} href={votes.href} {...bind} />
        ) : votes.status === 'loading' ? (
          <View style={PART} aria-busy={true} testID={RECENT_VOTES_TEST_IDS.loading}>
            <Skeleton shape="line" lines={3} />
          </View>
        ) : (
          <View style={AFTER_TITLE}>
            <Text role="body" tone="secondary">
              {votes.code === null ? t('common:states.offlineTitle') : errorSentence(votes.code, t)}
            </Text>
            <Button
              variant="quiet"
              size="sm"
              label={t('common:ui.retry')}
              onPress={votes.onRetry}
              testID={RECENT_VOTES_TEST_IDS.retry}
            />
          </View>
        )}
      </GroupCard>
    </View>
  );
}
