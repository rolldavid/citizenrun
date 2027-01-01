import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { PartyTallies } from '@/ui/components/party-tallies';
import { Text } from '@/ui/components/text';
import { VoteTags } from '@/ui/components/vote-tags';
import type { MeasureRollCallPresentation } from '@/ui/present/present-measure';
import { size, space } from '@/ui/tokens';

export type MeasureRollCallProps = MeasureRollCallPresentation & {
  testID: string;
};

const ROW: ViewStyle = { paddingVertical: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const APART: ViewStyle = { marginTop: space.x2, alignItems: 'flex-start' };
const LINK_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const SOURCE_LINE = { role: 'meta', tone: 'secondary' } as const;

/**
 * One roll call on a measure page: what the roll call says of itself, laid out with C-VoteRow's
 * lines and roles minus the measure and vote lines. No person, no option and no member list.
 */
export function MeasureRollCall({
  meta,
  motion,
  tags,
  plainWords,
  tally,
  partyTallies,
  markers,
  onVersion,
  link,
  testID,
}: MeasureRollCallProps): JSX.Element {
  return (
    <View style={ROW} testID={testID}>
      <Text role="caption" tone="secondary">
        {meta}
      </Text>
      <View style={UNDER}>
        <Text role="caption">{motion}</Text>
      </View>
      <VoteTags tags={tags} />
      {plainWords === null ? null : (
        <View style={UNDER}>
          <Text role="body" selectable={true}>
            {plainWords}
          </Text>
        </View>
      )}
      {tally === null ? null : (
        <View style={APART}>
          <Text role="caption">{tally}</Text>
        </View>
      )}
      {partyTallies === null ? null : (
        <View style={UNDER}>
          <PartyTallies {...partyTallies} />
        </View>
      )}
      {markers.map((marker, index) => (
        <View key={index} style={UNDER}>
          <Text role="caption" tone="secondary">
            {marker}
          </Text>
        </View>
      ))}
      {onVersion === null ? null : (
        <View style={UNDER}>
          <Text role="caption" tone="secondary">
            {onVersion}
          </Text>
        </View>
      )}
      {link === null ? null : (
        <View style={UNDER}>
          <Link
            external={true}
            href={link.url}
            row={LINK_ROW}
            line={SOURCE_LINE}
            testID={`${testID}-link`}
          >
            {link.label}
          </Link>
        </View>
      )}
    </View>
  );
}
