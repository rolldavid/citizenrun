import type { JSX, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { Button, QUIET_EDGE } from '@/ui/components/button';
import { Popover } from '@/ui/components/popover';
import { FOOT_ROOM, ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import type { Topic } from './present-topics';
import { TopicChip } from './topic-chip';
import { TopicsNotice } from './topics-notice';
import type { TopicsNoticeProps } from './topics-notice';
import { useExploreT } from './use-explore-t';

export type AllTopicsProps = {
  open: boolean;
  onClose: () => void;
  /** The button that opens it: on a wider screen the panel stands under it. */
  anchor: RefObject<HostInstance | null>;
  topics: readonly Topic[];
  selectedId: string;
  onFilter: (topic: Topic) => void;
  onHeart: (topic: Topic) => void;
  notice: TopicsNoticeProps;
};

const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
  minHeight: size.target,
};
const TITLE: ViewStyle = { flexShrink: 1 };
const BODY: ViewStyle = { paddingBottom: space.x3 };
const GRID: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', margin: -space.x1 };
const DETENTS = ['content'] as const;
/** What the window keeps of its height: the rows over the panel and the panel's own head. */
const ROUND_LIST = size.input * 4;
const LEAST_LIST = size.target * 3;

/**
 * Every topic of the catalog once, with its full name and both of its controls: a sheet from the
 * bottom on a phone, a panel under its button on a wider screen. A label filters and closes; a heart
 * saves and stays. It is loaded when it is first opened.
 */
export function AllTopics({
  open,
  onClose,
  anchor,
  topics,
  selectedId,
  onFilter,
  onHeart,
  notice,
}: AllTopicsProps): JSX.Element {
  const { t } = useExploreT();
  const { freeHeight, mainWidth, gutter } = useBreakpoint();
  const inSheet = useKeptForm(open);
  // From the button's edge at the gutter nearly to the other end of the page.
  const width = Math.min(size.topicsPanel, mainWidth - gutter - space.x2);
  // Two and not three on a wider screen: a full name stands on one line there.
  const cell: ViewStyle = { width: inSheet ? '100%' : '50%', padding: space.x1 };
  const title = t('explore:topics.open');
  const content = (
    <>
      <View style={HEAD}>
        <View style={TITLE}>
          <Text role="title" heading={2}>
            {title}
          </Text>
        </View>
        <View style={QUIET_EDGE}>
          <Button
            variant="quiet"
            label={t('common:done')}
            onPress={onClose}
            testID={EXPLORE_TEST_IDS.topicsDone}
          />
        </View>
      </View>
      <View style={BODY}>
        <Text role="meta" tone="secondary">
          {t('explore:topics.panelBody')}
        </Text>
      </View>
      <TopicsNotice {...notice} />
      <ScrollView
        style={[
          ROW_ROOM.area,
          inSheet ? FOOT_ROOM.area : { maxHeight: Math.max(LEAST_LIST, freeHeight - ROUND_LIST) },
        ]}
        contentContainerStyle={[ROW_ROOM.content, inSheet ? FOOT_ROOM.content : null]}
        showsVerticalScrollIndicator={false}
      >
        <View style={GRID}>
          {topics.map((topic) => (
            <View key={topic.id} style={cell}>
              <TopicChip
                topic={topic}
                selected={topic.id === selectedId}
                fills={true}
                onFilter={() => {
                  onFilter(topic);
                }}
                onHeart={() => {
                  onHeart(topic);
                }}
              />
            </View>
          ))}
        </View>
      </ScrollView>
    </>
  );
  return inSheet ? (
    <Sheet
      open={open}
      onClose={onClose}
      label={title}
      detents={DETENTS}
      testID={EXPLORE_TEST_IDS.topicsPanel}
    >
      {content}
    </Sheet>
  ) : (
    <Popover
      open={open}
      onClose={onClose}
      anchor={anchor}
      placement="below-end"
      width={width}
      label={title}
      testID={EXPLORE_TEST_IDS.topicsPanel}
    >
      {content}
    </Popover>
  );
}
