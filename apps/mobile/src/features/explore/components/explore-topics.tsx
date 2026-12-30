import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Button, QUIET_EDGE } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { motion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { ExploreReadyData } from '../view-models/explore.types';

import { useAllTopics } from './all-topics-loader';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { ALL_TOPICS_ID, presentTopics } from './present-topics';
import type { Topic } from './present-topics';
import { FittedTopics, ScrollingTopics } from './topic-row';
import { TopicsNotice } from './topics-notice';
import { useExploreT } from './use-explore-t';

const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
  minHeight: size.target,
  marginBottom: space.x2,
};
// The panel's button, then what the screen puts at the end of the line.
const HEAD_END: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x4 };
const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const TOPICS: ViewStyle = { flex: 1, minWidth: 0 };
const UNDER: ViewStyle = { paddingTop: space.x2 };
const NO_IDS: readonly string[] = [];
/** How long after a heart has moved topics a press on one of them is taken for a second press of the first. */
const MOVE_MS = motion.duration.heartHold;
type Still = {
  order: readonly string[];
  pressed: string | null;
  moved: ReadonlySet<string>;
  at: number;
};

/**
 * Keeps a quick second press from the topic that has come to stand where the pressed one was. `press`
 * does nothing for a topic that has only just moved, unless it is the pressed one.
 */
function useStillRow(topics: readonly Topic[]) {
  const last = useRef<Still>({ order: [], pressed: null, moved: new Set(), at: 0 });
  useLayoutEffect(() => {
    const { current } = last;
    const order = topics.map((topic) => topic.id);
    const moved = order.filter((id, index) => current.order[index] !== id);
    current.order = order;
    if (moved.length === 0 || current.pressed === null) return;
    current.moved = new Set(moved);
    current.at = Date.now();
  }, [topics]);
  return useCallback((topic: Topic, isHeart: boolean, action: () => void): void => {
    const { current } = last;
    const hasJustMoved = current.moved.has(topic.id) && Date.now() - current.at < MOVE_MS;
    if (hasJustMoved && topic.id !== current.pressed) return;
    current.pressed = isHeart ? topic.id : null;
    action();
  }, []);
}

/** What the last hearts came to, or that the topics are not there; null where there is nothing to say. */
function noticeOf(
  data: ExploreReadyData,
  topics: readonly Topic[],
  t: ReturnType<typeof useExploreT>['t'],
): string | null {
  if (data.issuesFailed) return t('explore:topics.unavailable');
  const [failed, ...others] = data.hearts.failedIssueIds;
  if (failed === undefined) return null;
  const name = topics.find((topic) => topic.id === failed)?.name;
  return others.length > 0 || name === undefined
    ? t('explore:topics.notSavedMany')
    : t('explore:topics.notSaved', { issue: name });
}

/**
 * The topics of Explore: a label filters what is shown, its heart says what the person likes, and
 * neither does the other's work. A phone has them in one line that scrolls under their heading; over
 * its map the line alone (`floats`), beside the button that `ExploreTopicsButton` is. A wider screen
 * has the topics that fit. "All topics" is always there and opens every one.
 */
export function ExploreTopics({
  data,
  floats = false,
  coveredEnd = 0,
  button,
  end,
}: {
  data: ExploreReadyData;
  /** The line alone, over the map of a phone. */
  floats?: boolean;
  /** The points at the row's end that the map's switch stands over. */
  coveredEnd?: number;
  /** The panel's button where the caller draws it. */
  button?: { ref: React.RefObject<ViewInstance | null>; open: boolean; onClose: () => void };
  /** What a phone has at the end of the heading's line. */
  end?: ReactNode;
}): JSX.Element {
  const { t } = useExploreT();
  const { breakpoint, gutter } = useBreakpoint();
  const compact = breakpoint === 'compact';
  const { issues, viewerIssueIds, selectedIssueId, onSelectIssue, hearts } = data;
  const topics = useMemo(
    () => presentTopics(issues, viewerIssueIds, t),
    [issues, viewerIssueIds, t],
  );
  const selectedId = selectedIssueId ?? ALL_TOPICS_ID;
  const ownButton = useRef<ViewInstance>(null);
  const [ownOpen, setOwnOpen] = useState(false);
  const anchor = button?.ref ?? ownButton;
  const open = button?.open ?? ownOpen;
  const close = (): void => {
    if (button === undefined) setOwnOpen(false);
    else button.onClose();
  };
  const { parts } = useAllTopics(open);

  // On a wider screen the chosen topic may have no room in the line: one from the panel, or one that
  // other hearts pushed out. It then stands first after "All issues" for as long as it is chosen, so
  // what is shown always has its mark.
  const [unseen, setUnseen] = useState(NO_IDS);
  const onUnseen = useCallback((ids: readonly string[]) => {
    setUnseen(ids);
  }, []);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  if (
    selectedIssueId !== null &&
    pinnedId !== selectedIssueId &&
    unseen.includes(selectedIssueId)
  ) {
    setPinnedId(selectedIssueId);
  }
  const pinned = pinnedId !== null && pinnedId === selectedIssueId ? pinnedId : null;
  const inLine = useMemo(() => {
    const topic = topics.find((each) => each.id === pinned);
    return topic === undefined
      ? topics
      : [...topics.slice(0, 1), topic, ...topics.slice(1).filter((each) => each !== topic)];
  }, [topics, pinned]);

  const press = useStillRow(inLine);
  const onFilter = (topic: Topic): void => {
    press(topic, false, () => {
      onSelectIssue(topic.issueId);
    });
  };
  const onHeart = (topic: Topic): void => {
    press(topic, true, () => {
      if (topic.issueId !== null) hearts.onToggle(topic.issueId);
    });
  };
  const row = { topics: inLine, selectedId, onFilter, onHeart, label: t('explore:topics.label') };
  const notice = {
    text: noticeOf(data, topics, t),
    onRetry: data.issuesFailed ? data.onRetryIssues : hearts.onRetry,
  };
  const panel =
    parts === null ? null : (
      <parts.AllTopics
        open={open}
        onClose={close}
        anchor={anchor}
        topics={topics}
        selectedId={selectedId}
        onFilter={(topic) => {
          press(topic, false, () => {
            onSelectIssue(topic.issueId);
            close();
          });
        }}
        onHeart={onHeart}
        notice={{ ...notice, testID: EXPLORE_TEST_IDS.topicsPanelNotice }}
      />
    );
  const openButton =
    button !== undefined || data.issuesFailed ? null : (
      <View style={QUIET_EDGE}>
        <Button
          ref={ownButton}
          variant="quiet"
          label={t('explore:topics.open')}
          onPress={() => {
            setOwnOpen(true);
          }}
          testID={EXPLORE_TEST_IDS.topicsOpen}
        />
      </View>
    );
  const under = (
    <View style={{ paddingHorizontal: compact ? gutter : 0 }}>
      <TopicsNotice {...notice} testID={EXPLORE_TEST_IDS.topicsNotice} />
      {hearts.showsHint && notice.text === null && !floats ? (
        <View style={UNDER}>
          <Text role="caption" tone="secondary">
            {t('explore:topics.hint')}
          </Text>
        </View>
      ) : null}
    </View>
  );
  if (compact) {
    return (
      <View>
        {floats ? null : (
          <View style={[HEAD, { paddingHorizontal: gutter }]}>
            <Text role="label" heading={2}>
              {t('explore:topics.label')}
            </Text>
            <View style={HEAD_END}>
              {openButton}
              {end}
            </View>
          </View>
        )}
        {data.issuesFailed ? null : <ScrollingTopics {...row} coveredEnd={coveredEnd} />}
        {floats && notice.text === null ? null : under}
        {panel}
      </View>
    );
  }
  return (
    <View>
      {data.issuesFailed ? null : (
        <View style={LINE}>
          <View style={TOPICS}>
            <FittedTopics {...row} panel={anchor} onUnseen={onUnseen} />
          </View>
          {openButton}
        </View>
      )}
      {under}
      {panel}
    </View>
  );
}
