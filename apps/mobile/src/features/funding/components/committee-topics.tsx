import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { RowsCard } from '@/ui/components/rows-card';
import { Rule } from '@/ui/components/rule';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { LANDING, LANDING_STYLE, useLandOnce } from './land-once';

export type CommitteeTopicsProps = {
  title: string;
  entries: readonly { issueId: string; name: string; testID: string }[];
  /** The topic a link into the page names; the reader lands on it once. */
  landing?: string | null;
  testID: string;
};

const ENTRY: ViewStyle = { paddingVertical: space.x3 };

/** One topic by its neutral name. */
function Entry({ name, lands, testID }: { name: string; lands: boolean; testID: string }) {
  const frame = useRef<ViewInstance>(null);
  useLandOnce(frame, lands);
  return (
    <View
      style={lands ? [ENTRY, LANDING_STYLE] : ENTRY}
      testID={testID}
      {...(lands ? { ref: frame, ...LANDING } : {})}
    >
      <Text role="body" selectable={true}>
        {name}
      </Text>
    </View>
  );
}

/**
 * The topics whose list a committee is on, in the order sent, on one card. No entry names a person,
 * and no color, icon or logo stands for a topic or for the committee.
 */
export function CommitteeTopics({
  title,
  entries,
  landing = null,
  testID,
}: CommitteeTopicsProps): JSX.Element {
  return (
    <View testID={testID}>
      <SectionHeader label={title} />
      <RowsCard>
        <View role="list">
          {entries.map((entry, index) => (
            <View key={entry.issueId} role="listitem">
              {index === 0 ? null : <Rule variant="soft" />}
              <Entry name={entry.name} lands={landing === entry.issueId} testID={entry.testID} />
            </View>
          ))}
        </View>
      </RowsCard>
    </View>
  );
}
