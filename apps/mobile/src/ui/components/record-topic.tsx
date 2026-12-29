import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Button } from './button';
import { WordSpace } from './fact-row';
import { FamilyLines } from './family-lines';
import type { FamilyLinesProps } from './family-lines';
import { FigureCard, FigureHead } from './figure-head';
import { LargerBills } from './larger-bills';
import { ListRow } from './list-row';
import { OwnWords } from './own-words';
import type { OwnWordsProps } from './own-words';
import { ReplyBlock } from './reply-block';
import type { ReplyBlockProps } from './reply-block';
import { Rule } from './rule';
import { TopicMoneyLine } from './topic-money-line';
import type { TopicMoneyLineProps } from './topic-money-line';

export type RecordTopicProps = {
  /** The neutral topic name. */
  name: string;
  /** Each measure family's sentences, in the order sent. */
  families: readonly FamilyLinesProps[];
  /** The lines that say larger or mixed bills touch the topic. */
  largerBills: readonly string[];
  /** The way to the topic's listed votes. */
  votes: { label: string; href: string } | null;
  ownWords: OwnWordsProps | null;
  reply: ReplyBlockProps | null;
  /**
   * For the person who owns the profile, on a topic with no reply: opens the editor. Null for every
   * other reader and beside a reply. Offline it is the disabled form.
   */
  addReply: { label: string; onPress: () => void } | { label: string; disabled: true } | null;
  /** Null draws nothing, and keeps no room. */
  moneyLine: TopicMoneyLineProps | null;
  testID: string;
};

const PARTS: ViewStyle = { marginTop: space.x2, gap: space.x3 };
// The small button keeps its own width.
const CONTROL: ViewStyle = { marginLeft: -space.x2, alignItems: 'flex-start' };
const UNDER_RULE: ViewStyle = { marginTop: space.x4 };

/** The counts a topic leads with: those of its one family, where it has one. */
function leadOf(families: RecordTopicProps['families']): FamilyLinesProps['figure'] {
  const [only] = families;
  return families.length === 1 && only !== undefined && only.body === null ? only.figure : null;
}

/**
 * C-RecordTopic: one topic of a person's record, on a card of its own. Its neutral name as a
 * heading, with the counts at the right and the thin bar under them where the topic has one family
 * of measures; with more than one, each family has its own. Then, in the same order for every
 * person and every topic: each family's sentences, the larger-bills lines, the way
 * to the listed votes, the person's own words, their reply, and last, after a rule, the line that
 * names listed committees. A part that is absent takes no room at all. Nothing joins the money line to the votes above it.
 */
export function RecordTopic(topic: RecordTopicProps): JSX.Element {
  const { name, families, testID } = topic;
  const lead = leadOf(families);
  return (
    <View role="region" aria-label={name} testID={testID}>
      <FigureCard>
        <FigureHead
          name={name}
          heading={3}
          figure={lead?.text ?? null}
          share={lead?.share ?? null}
        />
        <WordSpace />
        <RecordTopicParts {...topic} named={true} />
      </FigureCard>
    </View>
  );
}

/** Everything a topic holds under its name, on its card and on the sheet behind its row. */
export function RecordTopicParts({
  families,
  largerBills,
  votes,
  ownWords,
  reply,
  addReply,
  moneyLine,
  named,
  onLeave,
  testID,
}: Omit<RecordTopicProps, 'name'> & {
  /** The name over the parts carries the counts of the topic's one family, which are not said twice. */
  named: boolean;
  /** Called as a link to another page of the app is followed. */
  onLeave?: () => void;
}): JSX.Element | null {
  const parts: ReactNode[] = [];
  const lead = named ? leadOf(families) : null;
  families.forEach((family) => {
    parts.push(
      <FamilyLines key={family.testID} {...family} figure={lead === null ? family.figure : null} />,
    );
  });
  if (largerBills.length > 0) {
    parts.push(<LargerBills key="larger" lines={largerBills} />);
  }
  if (votes !== null) {
    parts.push(
      <ListRow
        key="votes"
        title={votes.label}
        trailing={{ kind: 'chevron' }}
        size="compact"
        href={votes.href}
        {...(onLeave === undefined ? {} : { onPress: onLeave })}
        testID={`${testID}-votes`}
      />,
    );
  }
  if (ownWords !== null) {
    parts.push(<OwnWords key="own-words" {...ownWords} />);
  }
  if (reply !== null) {
    parts.push(<ReplyBlock key="reply" {...reply} />);
  } else if (addReply !== null) {
    // The id the reply's own edit control has: only one of the two is ever drawn.
    const id = `${testID}-reply-edit`;
    parts.push(
      <View key="add-reply" style={CONTROL}>
        {'disabled' in addReply ? (
          <Button variant="quiet" size="sm" label={addReply.label} disabled={true} testID={id} />
        ) : (
          <Button
            variant="quiet"
            size="sm"
            label={addReply.label}
            onPress={addReply.onPress}
            testID={id}
          />
        )}
      </View>,
    );
  }
  if (moneyLine !== null) {
    parts.push(
      <View key="money-line">
        <Rule variant="soft" />
        <View style={UNDER_RULE}>
          <TopicMoneyLine {...moneyLine} {...(onLeave === undefined ? {} : { onPress: onLeave })} />
        </View>
      </View>,
    );
  }

  return parts.length === 0 ? null : <View style={PARTS}>{parts}</View>;
}
