import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Link } from '@/ui/components/link';
import { RowsCard } from '@/ui/components/rows-card';
import { Rule } from '@/ui/components/rule';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { UnderReview } from '@/ui/components/under-review';
import type { CommitteeTopicEntry } from '@/ui/present/present-committee';
import { size, space } from '@/ui/tokens';

import { LANDING, LANDING_STYLE, useLandOnce } from './land-once';

export type CommitteeTopicsProps = {
  title: string;
  entries: readonly CommitteeTopicEntry[];
  /** The place of the entry a link into the page names; the reader lands on it once. */
  landing?: number | null;
  testID: string;
};

const ENTRY: ViewStyle = { paddingVertical: space.x3 };
// The topic's link keeps a target's height to itself.
const LINK_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const TOPIC = { role: 'label' } as const;
// The small button keeps its own width, under the sentence.
const CONTROL: ViewStyle = { marginTop: space.x1, marginLeft: -space.x2, alignItems: 'flex-start' };

/**
 * One topic list the committee is on: the topic's neutral name as the way to its list, the basis as
 * the sentence that was sent, and the report control. A held placement shows "Under review" in the
 * entry's place, under the topic's name, with no link, basis or control of it.
 */
function Entry({ entry, lands }: { entry: CommitteeTopicEntry; lands: boolean }): JSX.Element {
  const frame = useRef<ViewInstance>(null);
  useLandOnce(frame, lands);
  const landing = lands ? { ref: frame, ...LANDING } : {};
  const { report } = entry;
  if (entry.underReview !== null) {
    return (
      <View style={lands ? [ENTRY, LANDING_STYLE] : ENTRY} testID={entry.testIDs.row} {...landing}>
        <UnderReview context={entry.topic} text={entry.underReview} />
      </View>
    );
  }
  return (
    <View style={ENTRY} testID={entry.testIDs.row}>
      <View style={lands ? LANDING_STYLE : null} {...landing}>
        <Link href={entry.href} row={LINK_ROW} line={TOPIC} testID={entry.testIDs.link}>
          {entry.topic}
        </Link>
      </View>
      {entry.basis === null ? null : (
        <Text role="body" selectable={true}>
          {entry.basis}
        </Text>
      )}
      {report === null ? null : (
        <View style={CONTROL}>
          {'disabled' in report ? (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              disabled={true}
              testID={entry.testIDs.report}
            />
          ) : 'href' in report ? (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              href={report.href}
              testID={entry.testIDs.report}
            />
          ) : (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              onPress={report.onPress}
              testID={entry.testIDs.report}
            />
          )}
        </View>
      )}
    </View>
  );
}

/**
 * The topic lists a committee is on, in the order sent, on one card. A committee on no
 * list draws nothing: the page then says nothing about topics. No entry names a person, and no
 * color, icon or logo stands for a topic or for the committee.
 */
export function CommitteeTopics({
  title,
  entries,
  landing = null,
  testID,
}: CommitteeTopicsProps): JSX.Element | null {
  if (entries.length === 0) {
    return null;
  }
  return (
    <View testID={testID}>
      <SectionHeader label={title} />
      <RowsCard>
        <View role="list">
          {entries.map((entry, index) => (
            // The entries stand in the order sent and never reorder, so an entry's place is its key.
            <View key={index} role="listitem">
              {index === 0 ? null : <Rule variant="soft" />}
              <Entry entry={entry} lands={landing === index} />
            </View>
          ))}
        </View>
      </RowsCard>
    </View>
  );
}
