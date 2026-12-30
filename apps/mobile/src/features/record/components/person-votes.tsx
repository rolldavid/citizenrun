import type { PersonVoteRow } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useShareOffer } from '@/lib/shares-open';
import { BarRow } from '@/ui/components/bar-row';
import { Button } from '@/ui/components/button';
import { CompositionLine } from '@/ui/components/composition-line';
import { GroupCard } from '@/ui/components/group-card';
import { IconButton } from '@/ui/components/icon-button';
import { Link } from '@/ui/components/link';
import { RecordCoverage } from '@/ui/components/record-coverage';
import { RecordSummary } from '@/ui/components/record-summary';
import { RecordTopicParts } from '@/ui/components/record-topic';
import type { RecordTopicProps } from '@/ui/components/record-topic';
import { SectionHeader } from '@/ui/components/section-header';
import { Select } from '@/ui/components/select';
import { Sheet } from '@/ui/components/sheet';
import { DetailScroll } from '@/ui/components/detail-scroll';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { VoteRow } from '@/ui/components/vote-row';
import { VoteRowDetail } from '@/ui/components/vote-row-detail';
import { presentVoteRow, presentVoteRowDetail, recordBodyNames } from '@/ui/present/present-record';
import { presentTopicRow, presentVoteGlance, sortedLines } from '@/ui/present/present-votes-glance';
import { RECORD_SECTION_TEST_IDS } from '@/ui/present/record-section-ids';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { RecordSectionData } from '../view-models/record-section.types';
import type { RecentVotes } from '../view-models/record-votes.types';

import { RECENT_VOTES_TEST_IDS } from './all-votes-block';
import { BodyDepth, DocumentsBlock, ExecutiveBlock } from './record-depth';
import { RecordLens } from './record-lens';
import { RecordSheets } from './record-sheets';
import { nothingLine, recordShown } from './record-shown';
import type { RecordShown } from './record-shown';
import { errorSentence, useRecordWords } from './record-words';
import { voteShare } from './shared-vote';
import { useVotesHoldBack } from './votes-hold-back';

/** The ids of the votes on a person's page. A topic's row and sheet add the topic's place in the record. */
export const PERSON_VOTES_TEST_IDS = {
  topic: 'record.topic-row',
  topicSheet: 'record.topic-sheet',
  sorted: 'record.sorted',
  about: 'record.about',
  aboutSheet: 'record.about-sheet',
  detail: 'record.detail',
  detailSheet: 'record.detail-sheet',
} as const;

/** The votes shown before the row that leads to all of them. */
const NEWEST_SHOWN = 3;

const PARTS: ViewStyle = { gap: space.x6 };
const BLOCKS: ViewStyle = { gap: space.x3 };
// Beside each other where the page has the width: the topics, and the newest votes.
const COLUMNS: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x4 };
const COLUMN: ViewStyle = { flex: 1, minWidth: 0 };
const LINES: ViewStyle = { gap: space.x1 };
const LENS: ViewStyle = { alignItems: 'flex-end' };
const SORTED: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  marginTop: space.x1,
};
const SORTED_WORDS: ViewStyle = { flexShrink: 1, gap: space.x1 };
const SELECT: ViewStyle = { alignSelf: 'stretch', maxWidth: size.rightColumn };
const TOPIC_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const TOPIC_LINE = { role: 'caption', tone: 'secondary' } as const;

type DetailId = 'service' | 'executive' | 'documents';
/** What stands open over the page: a topic by its id, a vote by its key, or one of the details. */
type Open =
  | { kind: 'topic'; id: string }
  | { kind: 'vote'; key: string }
  | { kind: 'about' }
  | { kind: 'detail'; id: DetailId };

/** The votes while they load, in the place their rows will take. */
export function PersonVotesLoading(): JSX.Element {
  return (
    <View aria-busy={true} testID={RECORD_SECTION_TEST_IDS.section}>
      <GroupCard>
        <Skeleton shape="line" lines={6} />
      </GroupCard>
    </View>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <View role="group" aria-label={label}>
      <SectionHeader label={label} level={3} />
      {children}
    </View>
  );
}

/** The newest votes, a row each, then the row that leads to all of them. */
function NewestVotes({
  votes,
  onOpen,
}: {
  votes: NonNullable<RecentVotes>;
  onOpen: (key: string) => void;
}): JSX.Element {
  const { t, record: recordT } = useRecordWords();
  const { i18n } = useTranslation();
  const rows =
    votes.status === 'ready'
      ? votes.rows
          .flatMap((vote) => {
            const glance = presentVoteGlance(vote, recordT, i18n.language);
            return glance === null ? [] : [{ key: vote.rollCallKey, glance }];
          })
          .slice(0, NEWEST_SHOWN)
      : [];
  return (
    <View testID={RECENT_VOTES_TEST_IDS.block}>
      <Group label={t('record:ui.glance.newest')}>
        <GroupCard>
          {votes.status === 'ready' ? (
            <>
              {rows.map(({ key, glance }, index) => (
                <BarRow
                  key={key}
                  {...glance}
                  onPress={() => {
                    onOpen(key);
                  }}
                  testID={`${RECENT_VOTES_TEST_IDS.row}-${String(index)}`}
                />
              ))}
              <BarRow
                title={t('record:ui.allVotes.all')}
                figure={null}
                href={votes.href}
                testID={RECENT_VOTES_TEST_IDS.all}
              />
            </>
          ) : votes.status === 'loading' ? (
            <View aria-busy={true} testID={RECENT_VOTES_TEST_IDS.loading}>
              <Skeleton shape="line" lines={6} />
            </View>
          ) : (
            <>
              <Text role="body" tone="secondary">
                {votes.code === null
                  ? t('common:states.offlineTitle')
                  : errorSentence(votes.code, t)}
              </Text>
              <Button
                variant="quiet"
                size="sm"
                label={t('common:ui.retry')}
                onPress={votes.onRetry}
                testID={RECENT_VOTES_TEST_IDS.retry}
              />
            </>
          )}
        </GroupCard>
      </Group>
    </View>
  );
}

/** What the counts are of: each body's sentences as sent, and how to read a topic's count. */
function AboutCounts({ shown }: { shown: RecordShown }): JSX.Element {
  const { props, bodies } = shown;
  return (
    <View style={PARTS}>
      {bodies.map((body) =>
        body.lines.length === 0 && body.summary === null && !body.composition?.length ? null : (
          <View key={body.id} style={BLOCKS}>
            {body.name === null ? null : <Text role="bodyStrong">{body.name}</Text>}
            {body.lines.length === 0 ? null : (
              <View style={LINES}>
                {body.lines.map((line, index) => (
                  <Text key={index} role="caption" tone="secondary" selectable={true}>
                    {line}
                  </Text>
                ))}
              </View>
            )}
            {body.summary === null ? null : <RecordSummary {...body.summary} />}
            {body.composition === null || body.composition.length === 0 ? null : (
              <CompositionLine
                lines={body.composition}
                testID={RECORD_SECTION_TEST_IDS.composition}
              />
            )}
          </View>
        ),
      )}
      {props.topicsNote === null ? null : (
        <Text role="caption" tone="secondary">
          {props.topicsNote}
        </Text>
      )}
    </View>
  );
}

/** One vote in full on its sheet: the motion, the result, how the parties voted, and the ways on. */
function VoteSheet({
  vote,
  open,
  onClose,
}: {
  vote: PersonVoteRow;
  open: boolean;
  onClose: () => void;
}): JSX.Element {
  const { t, record: recordT } = useRecordWords();
  const sharesOpen = useShareOffer();
  const { props, dropped } = presentVoteRow(vote, recordT, {
    onOpenMore: onClose,
    focused: false,
    testID: `${RECENT_VOTES_TEST_IDS.detail}-vote`,
  });
  return (
    <VoteRowDetail
      {...presentVoteRowDetail(vote, recordT, {
        open,
        onClose,
        measureHref: `/measures/${vote.measure.slug}`,
        share: sharesOpen ? voteShare(vote, t('common:ui.actions.share'), onClose) : null,
        testID: RECENT_VOTES_TEST_IDS.detail,
      })}
    >
      {props === null ? null : (
        <VoteRow
          {...props}
          // The sheet is what its last line opens.
          receipt={null}
          foot={
            vote.topic === null ? null : (
              <Link
                href={vote.itemUrl}
                row={TOPIC_LINK}
                line={TOPIC_LINE}
                onPress={onClose}
                testID={RECENT_VOTES_TEST_IDS.topic}
              >
                {t('record:ui.allVotes.topic', { topic: vote.topic.name })}
              </Link>
            )
          }
        />
      )}
      {dropped > 0 ? (
        <Text role="caption" tone="secondary">
          {t('record:ui.newerLines')}
        </Text>
      ) : null}
    </VoteRowDetail>
  );
}

/**
 * A person's votes behind their row on the person's page: a row for each topic, with the side the
 * record names, the number of votes and a thin bar; the newest votes, a row each with the vote in a
 * word; then what else the record holds. Every sentence, count, rule and quote of the record stands on
 * the sheet behind its row, so nothing is said twice and nothing is left out. The order of the topics
 * is the one sent, and no row has a color of its own.
 */
export function PersonVotes({
  data,
  stale,
}: {
  data: RecordSectionData;
  stale: boolean;
}): JSX.Element {
  const { t, record: recordT } = useRecordWords();
  const layout = useBreakpoint();
  const shown = recordShown(data, stale, recordT);
  const { props, bodies, executive, documents, lens, nothing } = shown;
  const { record, votes } = data;
  const holdsBack = useVotesHoldBack(votes);
  // What was opened last stays drawn while its sheet leaves.
  const [open, setOpen] = useState<{ of: Open; up: boolean } | null>(null);
  const show = (of: Open): void => {
    setOpen({ of, up: true });
  };
  const close = (): void => {
    setOpen((now) => (now === null ? null : { ...now, up: false }));
  };

  const names = recordBodyNames(record.bodies);
  const topics = record.topics.flatMap((topic, index) => {
    const topicID = `${RECORD_SECTION_TEST_IDS.topic}-${String(index)}`;
    const parts = props.topics.find(({ testID }) => testID === topicID);
    return parts === undefined ? [] : [{ topic, parts, index }];
  });
  const sorted = sortedLines(record.bodies, recordT);
  const hasAbout = bodies.some(
    (body) => body.lines.length > 0 || body.summary !== null || !!body.composition?.length,
  );
  const deep = bodies.filter((body) => body.depth !== null);
  // An office that casts no votes has what it does in the open; beside votes it stands behind a row.
  const quiet = topics.length > 0 || votes !== null;
  const details: { id: DetailId; title: string }[] = quiet
    ? [
        ...(deep.length === 0
          ? []
          : [{ id: 'service' as const, title: t('record:ui.glance.service') }]),
        ...(executive === null ? [] : [{ id: 'executive' as const, title: executive.title }]),
        ...(documents === null ? [] : [{ id: 'documents' as const, title: documents.title }]),
      ]
    : [];

  const service = (
    <View style={PARTS}>
      {deep.map(({ id, name, depth }) =>
        depth === null ? null : (
          <View key={id} style={BLOCKS}>
            {name === null ? null : <Text role="bodyStrong">{name}</Text>}
            <BodyDepth {...depth} />
          </View>
        ),
      )}
    </View>
  );
  const about = (
    <IconButton
      icon="info"
      size="sm"
      variant="plain"
      label={t('record:ui.glance.about')}
      onPress={() => {
        show({ kind: 'about' });
      }}
      testID={PERSON_VOTES_TEST_IDS.about}
    />
  );

  const byTopic =
    topics.length === 0 ? null : (
      <Group label={t('record:ui.glance.byTopic')}>
        {lens === null ? null : (
          <View style={[LENS, { paddingBottom: space.x2 }]}>
            <RecordLens {...lens} />
          </View>
        )}
        <GroupCard>
          {topics.map(({ topic, index }) => (
            <BarRow
              key={topic.issueId}
              {...presentTopicRow(topic, recordT, names)}
              figureTone="quiet"
              onPress={() => {
                show({ kind: 'topic', id: topic.issueId });
              }}
              testID={`${PERSON_VOTES_TEST_IDS.topic}-${String(index)}`}
            />
          ))}
        </GroupCard>
        {sorted.length === 0 && !hasAbout ? null : (
          <View style={SORTED} testID={PERSON_VOTES_TEST_IDS.sorted}>
            <View style={SORTED_WORDS}>
              {(sorted.length === 0 ? [t('record:ui.glance.about')] : sorted).map((line) => (
                <Text key={line} role="caption" tone="secondary">
                  {line}
                </Text>
              ))}
            </View>
            {hasAbout ? about : null}
          </View>
        )}
      </Group>
    );
  const newest =
    votes === null ? null : (
      <NewestVotes
        votes={votes}
        onOpen={(key) => {
          show({ kind: 'vote', key });
        }}
      />
    );
  const beside = layout.breakpoint !== 'compact' && byTopic !== null && newest !== null;

  const of = open?.of ?? null;
  const topicOpen =
    of?.kind === 'topic' ? topics.find(({ topic }) => topic.issueId === of.id) : undefined;
  const voteOpen =
    of?.kind === 'vote' && votes?.status === 'ready'
      ? votes.rows.find((vote) => vote.rollCallKey === of.key)
      : undefined;
  const isUp = open?.up === true;
  // A topic's own controls open a sheet of their own: the topic's leaves first.
  const after = (press: () => void) => (): void => {
    close();
    press();
  };
  const leaving = (parts: RecordTopicProps): RecordTopicProps => ({
    ...parts,
    ownWords:
      parts.ownWords === null || parts.ownWords.history === null
        ? parts.ownWords
        : {
            ...parts.ownWords,
            history: { ...parts.ownWords.history, onPress: after(parts.ownWords.history.onPress) },
          },
    reply:
      parts.reply === null || parts.reply.edit === null || 'disabled' in parts.reply.edit
        ? parts.reply
        : {
            ...parts.reply,
            edit: { ...parts.reply.edit, onPress: after(parts.reply.edit.onPress) },
          },
    addReply:
      parts.addReply === null || 'disabled' in parts.addReply
        ? parts.addReply
        : { ...parts.addReply, onPress: after(parts.addReply.onPress) },
  });

  return (
    <View style={PARTS} testID={RECORD_SECTION_TEST_IDS.section}>
      {nothing || props.coverage !== null ? (
        <RecordCoverage
          {...(props.coverage ?? {
            text: nothingLine(recordT),
            link: null,
            testID: RECORD_SECTION_TEST_IDS.coverage,
          })}
        />
      ) : null}
      {beside ? (
        <View style={COLUMNS}>
          <View style={COLUMN}>{byTopic}</View>
          <View style={COLUMN}>{newest}</View>
        </View>
      ) : (
        <>
          {byTopic}
          {newest}
        </>
      )}
      {quiet ? null : (
        <>
          {executive === null ? null : <ExecutiveBlock {...executive} />}
          {deep.length === 0 ? null : <GroupCard>{service}</GroupCard>}
          {documents === null ? null : <DocumentsBlock {...documents} />}
          {hasAbout ? <AboutCounts shown={shown} /> : null}
        </>
      )}
      {details.length === 0 || holdsBack ? null : (
        <Group label={t('record:ui.glance.details')}>
          <GroupCard>
            {details.map(({ id, title }) => (
              <BarRow
                key={id}
                title={title}
                figure={null}
                onPress={() => {
                  show({ kind: 'detail', id });
                }}
                testID={`${PERSON_VOTES_TEST_IDS.detail}-${id}`}
              />
            ))}
          </GroupCard>
        </Group>
      )}
      {props.ownerReply === null || holdsBack ? null : (
        <View style={SELECT}>
          <Select
            label={props.ownerReply.label}
            value={null}
            options={props.ownerReply.options}
            placeholder={props.ownerReply.label}
            onChange={props.ownerReply.onSelect}
            testID={props.partTestIDs.otherTopic}
          />
        </View>
      )}
      {props.note === null || holdsBack ? null : (
        <Text role="caption" tone="secondary" testID={props.partTestIDs.note}>
          {props.note}
        </Text>
      )}

      <Sheet
        open={isUp && topicOpen !== undefined}
        onClose={close}
        title={topicOpen?.topic.topicName ?? ''}
        testID={PERSON_VOTES_TEST_IDS.topicSheet}
      >
        <DetailScroll>
          {topicOpen === undefined ? null : (
            <RecordTopicParts {...leaving(topicOpen.parts)} named={false} onLeave={close} />
          )}
        </DetailScroll>
      </Sheet>
      {voteOpen === undefined ? null : (
        <VoteSheet key={voteOpen.rollCallKey} vote={voteOpen} open={isUp} onClose={close} />
      )}
      <Sheet
        open={isUp && of?.kind === 'about'}
        onClose={close}
        title={t('record:ui.glance.about')}
        testID={PERSON_VOTES_TEST_IDS.aboutSheet}
      >
        <DetailScroll>
          <AboutCounts shown={shown} />
        </DetailScroll>
      </Sheet>
      {of?.kind === 'detail' ? (
        <Sheet
          open={isUp}
          onClose={close}
          title={details.find(({ id }) => id === of.id)?.title ?? ''}
          testID={PERSON_VOTES_TEST_IDS.detailSheet}
        >
          <DetailScroll>
            {of.id === 'service' ? service : null}
            {of.id === 'executive' && executive !== null ? (
              <ExecutiveBlock {...executive} bare={true} onLeave={close} />
            ) : null}
            {of.id === 'documents' && documents !== null ? (
              <DocumentsBlock {...documents} bare={true} />
            ) : null}
          </DetailScroll>
        </Sheet>
      ) : null}
      <RecordSheets data={data} />
    </View>
  );
}
