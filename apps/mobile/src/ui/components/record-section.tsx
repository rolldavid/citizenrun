import { useContext } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { CompositionLine } from './composition-line';
import { GroupCard } from './group-card';
import { ProfileDetails, ProfileDisclosure } from './profile-details';
import { RecordCoverage } from './record-coverage';
import type { RecordCoverageProps } from './record-coverage';
import { RecordFooters } from './record-footers';
import type { RecordFootersProps } from './record-footers';
import { RecordSummary } from './record-summary';
import type { RecordSummaryProps } from './record-summary';
import { RecordTopic } from './record-topic';
import type { RecordTopicProps } from './record-topic';
import { Rule } from './rule';
import { SectionHeader } from './section-header';
import { Select } from './select';
import { Text } from './text';

export type RecordSectionProps = {
  /** The section's heading. */
  title: string;
  /** The link to how the section is counted. */
  method: { label: string; href: string };
  /** The fixed state of a record that cannot be shown in full. */
  coverage: RecordCoverageProps | null;
  /** The bodies shown, in the order sent; `name` is set only where there is more than one. */
  bodies: readonly {
    id: string;
    name: string | null;
    lines: readonly string[];
    summary: RecordSummaryProps | null;
    composition: string[] | null;
  }[];
  /** The topics, in the order sent. */
  topics: readonly RecordTopicProps[];
  footers: RecordFootersProps;
  /** For the person who owns the profile: the topics a reply may still be started on. */
  ownerReply: {
    label: string;
    options: readonly { value: string; label: string }[];
    onSelect: (issueId: string) => void;
  } | null;
  /** The ids of the parts that are siblings of the section's own id. */
  partTestIDs: {
    method: string;
    asOf: string;
    footers: string;
    otherTopic: string;
    composition: string;
  };
  headingLevel: 2;
  testID: string;
};

// One column, no wider than a column of long-form text.
const SECTION: ViewStyle = { alignSelf: 'stretch', width: '100%', maxWidth: size.longForm };
const AFTER_HEADER: ViewStyle = { marginTop: space.x3 };
const BLOCK: ViewStyle = { marginTop: space.x4 };
const LINES: ViewStyle = { gap: space.x1 };
const BODY_PART: ViewStyle = { marginTop: space.x3 };
const TOPIC: ViewStyle = { marginTop: space.x6 };
const UNDER_RULE: ViewStyle = { marginTop: space.x4 };
const AFTER_TOPICS: ViewStyle = { marginTop: space.x6 };
// The list of topics at its own width, at the start of the column.
const SELECT: ViewStyle = { alignSelf: 'stretch', maxWidth: size.rightColumn };

/**
 * C-RecordSection: the frame of a person's Record section. The heading with the link to how it is
 * counted; the coverage line of a record that cannot be shown in full; each body with its as-of
 * line, its summary and what its counted votes are made of; the topics in the order sent, each
 * after a rule; the owner's list of other topics; and the fixed footers. One column, nothing
 * sticky. A combined profile can open the supporting votes under the summary.
 * No topic is reordered, colored or grouped by how its counts fall, and
 * the section carries no score and no party label for the person.
 */
export function RecordSection({
  title,
  method,
  coverage,
  bodies,
  topics,
  footers,
  ownerReply,
  partTestIDs,
  headingLevel,
  testID,
}: RecordSectionProps): JSX.Element {
  const profile = useContext(ProfileDetails);
  const [first] = bodies;
  const preview =
    profile !== null &&
    bodies.length === 1 &&
    first !== undefined &&
    first.summary !== null &&
    topics.length > 0 &&
    ownerReply === null &&
    footers.note === null;
  const detail = (
    <>
      {preview && first.summary ? (
        <View style={LINES}>
          {first.summary.topics.map((line, index) => (
            <Text key={index} role="body" selectable={true}>
              {line}
            </Text>
          ))}
          {first.summary.more === null ? null : (
            <Text role="caption" tone="secondary">
              {first.summary.more}
            </Text>
          )}
        </View>
      ) : null}
      {preview && first.composition !== null && first.composition.length > 0 ? (
        <View style={BODY_PART}>
          <CompositionLine lines={first.composition} testID={partTestIDs.composition} />
        </View>
      ) : null}
      {topics.map((topic) => (
        <View key={topic.testID} style={TOPIC}>
          <Rule variant="soft" />
          <View style={UNDER_RULE}>
            <RecordTopic {...topic} />
          </View>
        </View>
      ))}
    </>
  );
  return (
    <View role="region" aria-label={title} style={SECTION} testID={testID}>
      <SectionHeader
        label={title}
        level={headingLevel}
        trailing={
          <Button
            variant="quiet"
            size="sm"
            label={method.label}
            href={method.href}
            testID={partTestIDs.method}
          />
        }
      />
      {coverage === null ? null : (
        <View style={AFTER_HEADER}>
          <RecordCoverage {...coverage} />
        </View>
      )}
      {bodies.map((body, at) =>
        body.name === null &&
        body.lines.length === 0 &&
        body.summary === null &&
        !body.composition?.length ? null : (
          <View key={body.id} style={at === 0 && coverage === null ? AFTER_HEADER : BLOCK}>
            <GroupCard>
              {body.name === null ? null : <Text role="bodyStrong">{body.name}</Text>}
              {body.lines.length === 0 ? null : (
                <View style={LINES}>
                  {body.lines.map((line, index) => (
                    <Text
                      key={index}
                      role="caption"
                      tone="secondary"
                      selectable={true}
                      {...(at === 0 && index === 0 ? { testID: partTestIDs.asOf } : {})}
                    >
                      {line}
                    </Text>
                  ))}
                </View>
              )}
              {body.summary === null ? null : (
                <View style={BODY_PART}>
                  {preview ? (
                    <Text role="bodyStrong" selectable={true}>
                      {body.summary.lead}
                    </Text>
                  ) : (
                    <RecordSummary {...body.summary} />
                  )}
                </View>
              )}
              {preview || body.composition === null || body.composition.length === 0 ? null : (
                <View style={BODY_PART}>
                  <Rule variant="soft" />
                  <View style={BODY_PART}>
                    <CompositionLine lines={body.composition} testID={partTestIDs.composition} />
                  </View>
                </View>
              )}
            </GroupCard>
          </View>
        ),
      )}
      {preview ? (
        <View style={BODY_PART}>
          <ProfileDisclosure kind="record">
            {detail}
            <View style={AFTER_TOPICS}>
              <RecordFooters {...footers} testID={partTestIDs.footers} />
            </View>
          </ProfileDisclosure>
        </View>
      ) : (
        detail
      )}
      {ownerReply === null ? null : (
        <View style={AFTER_TOPICS}>
          <View style={SELECT}>
            <Select
              label={ownerReply.label}
              value={null}
              options={ownerReply.options}
              placeholder={ownerReply.label}
              onChange={ownerReply.onSelect}
              testID={partTestIDs.otherTopic}
            />
          </View>
        </View>
      )}
      {preview ? null : (
        <View style={AFTER_TOPICS}>
          <RecordFooters {...footers} testID={partTestIDs.footers} />
        </View>
      )}
    </View>
  );
}
