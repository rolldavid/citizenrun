import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { ListRow } from '@/ui/components/list-row';
import { MethodSection } from '@/ui/components/method-section';
import { Notice } from '@/ui/components/notice';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { presentTopicFacts } from '@/ui/present/present-method';
import { space } from '@/ui/tokens';

import { TOPIC_ANCHOR_PREFIX } from '../view-models/constants';
import type {
  HowWeCountViewModel,
  TopicListItem,
  TopicListState,
} from '../view-models/how-we-count.types';
import { METHOD_TEST_IDS } from '../view-models/test-ids';

import { FactList } from './fact-list';
import type { MethodWords } from './method-words';
import { sectionTestID } from './money-sections';
import type { Money } from './money-sections';
import { QUIET } from './page-states';
import { Paragraphs } from './prose-parts';

type ReadyData = Extract<HowWeCountViewModel, { status: 'ready' }>['data'];
/** One topic of the topic lists, as the money rules send it. */
export type MoneyTopic = NonNullable<Money['topics']>[number];

/** The rows that stand for a topic's list while its first page loads. */
const LOADING_ROWS = 3;

const TOPIC: ViewStyle = { marginTop: space.x6 };
// The heading takes focus from code and is no control, so it draws no ring.
const HEADING: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
const FACTS: ViewStyle = { marginTop: space.x2 };
const PEOPLE: ViewStyle = { paddingVertical: space.x2, gap: space.x1 };
// A button keeps its own width, at the column's left.
const CONTROL: ViewStyle = { marginTop: space.x2, alignItems: 'flex-start' };
const LIST: ViewStyle = { marginTop: space.x2 };
const AFTER_ROWS: ViewStyle = { marginTop: space.x2 };

/** What only the web reads of a holder that takes focus from code and is no stop for the Tab key. */
type WebFocusProps = { tabIndex?: -1 };

/** The anchor of a topic's block: the part of the page's address that names it. */
export function topicAnchor(issueId: string): string {
  return `${TOPIC_ANCHOR_PREFIX}${issueId}`;
}

type TopicListProps = {
  issueId: string;
  /** The topic, which names the list's own control. */
  topicName: string;
  state: TopicListState;
  onOpenBasis: (item: TopicListItem, issueId: string) => void;
  words: MethodWords;
};

/**
 * A topic's opened list: the committees in the order sent, each a row that opens its basis, then
 * what the list's paging asks for: a way to the next page, a row while it loads, or what failed
 * with another try. Nothing but a committee's name stands on a row.
 */
function TopicList({ issueId, topicName, state, onOpenBasis, words }: TopicListProps): JSX.Element {
  const { t, plain } = words;
  const base = `${METHOD_TEST_IDS.topic}-${issueId}`;
  if (state.status === 'loading') {
    return (
      <View style={LIST} testID={`${base}-loading`}>
        {Array.from({ length: LOADING_ROWS }, (_each, index) => (
          <View key={index} {...(index === 0 ? {} : QUIET)}>
            <Skeleton shape="plainRow" />
          </View>
        ))}
      </View>
    );
  }
  const items = state.list?.items ?? [];
  return (
    <View style={LIST}>
      {items.length === 0 ? null : (
        <View role="list">
          {items.map((item, index) => (
            // The committees stand in the order sent and never reorder, so a row's place is its key.
            <View key={index} role="listitem">
              <ListRow
                title={item.name}
                trailing={{ kind: 'chevron' }}
                onPress={() => {
                  onOpenBasis(item, issueId);
                }}
                testID={`${base}-committee-${String(index)}`}
              />
            </View>
          ))}
        </View>
      )}
      {state.status === 'ready' ? (
        <View style={CONTROL}>
          <Button
            variant="secondary"
            size="sm"
            label={t('funding:ui.showMore')}
            accessibilityLabel={t('funding:ui.showMoreOf', { list: topicName })}
            onPress={state.onMore}
            testID={`${base}-more`}
          />
        </View>
      ) : null}
      {state.status === 'loadingMore' ? <Skeleton shape="plainRow" /> : null}
      {state.status === 'moreFailed' ? (
        <View style={AFTER_ROWS}>
          <Notice
            kind="error"
            text={plain('errors:generic')}
            action={{
              label: t('common:ui.retry'),
              onPress: state.onMore,
              testID: `${base}-error-retry`,
            }}
            testID={`${base}-error`}
          />
        </View>
      ) : null}
    </View>
  );
}

export type TopicsSectionProps = {
  topics: readonly MoneyTopic[];
  topicLists: ReadyData['topicLists'];
  onOpenTopic: (issueId: string) => void;
  onOpenBasis: (item: TopicListItem, issueId: string) => void;
  title: string;
  /** The anchor the page lands on, and where its heading is handed over; null for none. */
  landing: string | null;
  landingRef: RefObject<ViewInstance | null>;
  words: MethodWords;
};

/**
 * The topic lists: the rule that places a committee on a list, then every topic in the order sent
 * with its subject, its scan terms, its counts and how many people its list names by party, in
 * words. A topic's committees stay behind a control until the reader asks for them, and each
 * committee's basis stays behind its row. The section sets no vote beside a committee.
 */
export function TopicsSection({
  topics,
  topicLists,
  onOpenTopic,
  onOpenBasis,
  title,
  landing,
  landingRef,
  words,
}: TopicsSectionProps): JSX.Element {
  const { t, method, ctx } = words;
  const focusable: WebFocusProps = { tabIndex: -1 };
  return (
    <MethodSection
      anchor="topics"
      title={title}
      {...(landing === 'topics' ? { ref: landingRef } : {})}
      testID={sectionTestID('topics')}
    >
      <Paragraphs
        texts={[
          t('method:statements.issueListOwn'),
          t('method:ruleP.intro'),
          t('method:statements.noDescription'),
          t('method:statements.noTopic'),
        ]}
      />
      {topics.map((topic) => {
        const { issueId } = topic;
        const anchor = topicAnchor(issueId);
        const facts = presentTopicFacts(topic, method, ctx);
        const state = topicLists[issueId];
        return (
          <View key={issueId} style={TOPIC} testID={`${METHOD_TEST_IDS.topic}-${issueId}`}>
            <View
              {...(landing === anchor ? { ref: landingRef } : {})}
              nativeID={anchor}
              style={HEADING}
              {...focusable}
            >
              <Text role="heading" heading={3}>
                {topic.topicName}
              </Text>
            </View>
            <View style={FACTS}>
              <FactList label={topic.topicName} rows={facts.rows} />
            </View>
            {facts.people === null ? null : (
              <View style={PEOPLE}>
                <Text role="body" tone="secondary">
                  {facts.people.label}
                </Text>
                {facts.people.lines.map((line, index) => (
                  // One line per party in the order sent: a line's place is its key.
                  <Text key={index} role="body">
                    {line}
                  </Text>
                ))}
              </View>
            )}
            {state === undefined ? (
              facts.showLabel === null ? null : (
                <View style={CONTROL}>
                  <Button
                    variant="secondary"
                    size="sm"
                    label={facts.showLabel}
                    onPress={() => {
                      onOpenTopic(issueId);
                    }}
                    testID={`${METHOD_TEST_IDS.topicShow}-${issueId}`}
                  />
                </View>
              )
            ) : (
              <TopicList
                issueId={issueId}
                topicName={topic.topicName}
                state={state}
                onOpenBasis={onOpenBasis}
                words={words}
              />
            )}
          </View>
        );
      })}
    </MethodSection>
  );
}
