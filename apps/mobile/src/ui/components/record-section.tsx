import { useContext } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Button, QUIET_EDGE } from './button';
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
  /** In the order sent. Earlier offices always have a name, even when shown alone. */
  bodies: readonly {
    id: string;
    name: string | null;
    lines: readonly string[];
    summary: RecordSummaryProps | null;
    composition: string[] | null;
    /** What stands under the body's own lines: its attendance and its committee seats, drawn by the host. */
    depth?: ReactNode;
  }[];
  /** The control that keeps only the viewer's topics, drawn by the host; none for a viewer with no issues. */
  lens?: ReactNode;
  /** The executive actions of an office that takes them, drawn by the host. */
  executive?: ReactNode;
  /** The disclosures and ethics records, drawn by the host. */
  documents?: ReactNode;
  /** The newest of all the person's votes, after the topics, drawn by the host. */
  votes?: ReactNode;
  /** The votes are being fetched: what stands under them waits, so that they never push it down. */
  votesOnTheWay?: boolean;
  /** What the topics' counts are of, over the first of them; null where none has a count. */
  topicsNote: string | null;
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
const TOPICS: ViewStyle = { marginTop: space.x6, gap: space.x2 };
const TOPICS_NOTE: ViewStyle = { marginBottom: space.x1 };
const AFTER_TOPICS: ViewStyle = { marginTop: space.x6 };
// The lens at the end of its own row under the heading.
const LENS: ViewStyle = { marginTop: space.x3, alignItems: 'flex-end' };
// The list of topics at its own width, at the start of the column.
const SELECT: ViewStyle = { alignSelf: 'stretch', maxWidth: size.rightColumn };

/**
 * C-RecordSection: the frame of a person's Record section. The heading with the link to how it is
 * counted; the coverage line of a record that cannot be shown in full; each body with its as-of
 * line, its summary, what its counted votes are made of, and its attendance and committee seats;
 * the executive actions and the filed documents, each a group of its own; the topics in the order
 * sent, a card for each under the line that says what their counts are of, with the control that keeps only the viewer's topics under the heading;
 * the newest of all the person's votes, with or without a topic;
 * the owner's list of other topics; and the fixed footers. One column, nothing sticky. A combined
 * profile keeps the lead in view and opens the rest under the summary.
 * No topic is reordered, colored or grouped by how its counts fall, and
 * the section carries no score and no party label for the person.
 */
export function RecordSection({
  title,
  method,
  coverage,
  bodies,
  topicsNote,
  topics,
  footers,
  ownerReply,
  lens = null,
  executive = null,
  documents = null,
  votes = null,
  votesOnTheWay = false,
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
  const hasDepth = (body: RecordSectionProps['bodies'][number]): boolean =>
    body.depth !== undefined && body.depth !== null && body.depth !== false;
  const groups = (
    <>
      {executive === null ? null : <View style={BLOCK}>{executive}</View>}
      {documents === null ? null : <View style={BLOCK}>{documents}</View>}
    </>
  );
  const detail = (
    <>
      {preview && lens !== null ? <View style={LENS}>{lens}</View> : null}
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
      {preview && hasDepth(first) ? (
        <View style={BLOCK}>
          <GroupCard>{first.depth}</GroupCard>
        </View>
      ) : null}
      {preview ? groups : null}
      {topics.length === 0 ? null : (
        <View style={TOPICS}>
          {topicsNote === null ? null : (
            <View style={TOPICS_NOTE}>
              <Text role="caption" tone="secondary">
                {topicsNote}
              </Text>
            </View>
          )}
          {topics.map((topic) => (
            <RecordTopic key={topic.testID} {...topic} />
          ))}
        </View>
      )}
      {votes === null ? null : (
        <View style={topics.length === 0 ? BLOCK : AFTER_TOPICS}>{votes}</View>
      )}
    </>
  );
  return (
    <View role="region" aria-label={title} style={SECTION} testID={testID}>
      <SectionHeader
        label={title}
        level={headingLevel}
        trailing={
          <View style={QUIET_EDGE}>
            <Button
              variant="quiet"
              size="sm"
              label={method.label}
              href={method.href}
              testID={partTestIDs.method}
            />
          </View>
        }
      />
      {preview || lens === null ? null : <View style={LENS}>{lens}</View>}
      {coverage === null ? null : (
        <View style={AFTER_HEADER}>
          <RecordCoverage {...coverage} />
        </View>
      )}
      {bodies.map((body, at) =>
        body.name === null &&
        body.lines.length === 0 &&
        body.summary === null &&
        !body.composition?.length &&
        !hasDepth(body) ? null : (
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
                    <Text role="body" selectable={true}>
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
              {preview || !hasDepth(body) ? null : (
                <View
                  style={
                    body.name === null &&
                    body.lines.length === 0 &&
                    body.summary === null &&
                    !body.composition?.length
                      ? null
                      : BODY_PART
                  }
                >
                  {body.depth}
                </View>
              )}
            </GroupCard>
          </View>
        ),
      )}
      {preview ? null : groups}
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
      {ownerReply === null || votesOnTheWay ? null : (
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
      {preview || votesOnTheWay ? null : (
        <View style={AFTER_TOPICS}>
          <RecordFooters {...footers} testID={partTestIDs.footers} />
        </View>
      )}
    </View>
  );
}
