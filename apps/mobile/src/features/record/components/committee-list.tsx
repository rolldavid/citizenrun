import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { UnderReview } from '@/ui/components/under-review';
import type { CommitteeListProps } from '@/ui/present/present-record';
import { size, space } from '@/ui/tokens';

import { ReportButton } from './report-button';

export type { CommitteeListProps } from '@/ui/present/present-record';

const SEATS: ViewStyle = { marginTop: space.x2, gap: space.x2 };
const UNDER: ViewStyle = { marginTop: space.x1 };
// The sources of a seat on one row that wraps; each keeps a target's height to itself.
const SOURCES: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x3,
  minHeight: size.target,
};
const SOURCE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
// The small button keeps its own width, under the sentence.
const CONTROL: ViewStyle = { alignItems: 'flex-start' };

/**
 * C-CommitteeList: the committees a person sits on. One sentence per seat, as it was sent and in
 * the order sent, every one in the same type; under it the committee a subcommittee belongs to,
 * each source that lists the seat as a link that opens outside the app, and "Report a problem"
 * where the seat can be reported. A chair's seat and a member's seat look alike: the role is in
 * the sentence, and no seat carries a tag, a mark or a tint. A held seat is the notice and nothing
 * of the seat.
 */
export function CommitteeList({ title, seats, testID }: CommitteeListProps): JSX.Element {
  return (
    <View testID={testID}>
      <Text role="captionStrong">{title}</Text>
      <View role="list" aria-label={title} style={SEATS}>
        {seats.map((seat, index) => {
          const id = `${testID}-seat-${String(index)}`;
          if (seat.underReview !== null) {
            return (
              <View key={seat.key} role="listitem" testID={id}>
                <UnderReview text={seat.underReview} testID={`${id}-under-review`} />
              </View>
            );
          }
          return (
            <View key={seat.key} role="listitem" testID={id}>
              <Text role="body" selectable={true}>
                {seat.line}
              </Text>
              {seat.parent === null ? null : (
                <View style={UNDER}>
                  <Text role="caption" tone="secondary" selectable={true}>
                    {seat.parent}
                  </Text>
                </View>
              )}
              {seat.sources.length === 0 ? null : (
                <View style={SOURCES}>
                  {seat.sources.map((source, at) => (
                    <View key={source.url} style={SOURCE}>
                      <Text role="meta" tone="secondary">
                        <Link
                          external={true}
                          variant="inline"
                          href={source.url}
                          testID={`${id}-source-${String(at)}`}
                        >
                          {source.host}
                        </Link>
                      </Text>
                    </View>
                  ))}
                </View>
              )}
              {seat.report === null ? null : (
                <View style={CONTROL}>
                  <ReportButton report={seat.report} testID={`${id}-report`} />
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}
