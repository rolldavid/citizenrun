import { useRef } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useFocusOnMount } from '@/ui/focus';
import { space } from '@/ui/tokens';

import { EvidenceButton } from './evidence-button';
import type { Receipt } from './evidence-button';
import { FigureCard } from './figure-head';
import { PartyTallies } from './party-tallies';
import type { PartyTalliesProps } from './party-tallies';
import { Text } from './text';
import { VoteTags } from './vote-tags';
import type { VoteTag } from './vote-tags';

export type VoteRowProps = {
  /** The measure's identifier and its title in quotation marks. */
  measure: string;
  /** The date and the body. */
  meta: string;
  /** The motion as the clerk wrote it, with its label. */
  motion: string;
  /** The kinds of vote it was, each a tag under the motion. */
  tags: readonly VoteTag[];
  /** What a yes on the motion did, where that is sent. */
  plainWords: string | null;
  /** The recorded vote in words ("Voted yes"). */
  vote: string;
  /** The counts and the result, or the result alone where the counts are not the record's; null where the roll call has no result. */
  tally: string | null;
  partyTallies: PartyTalliesProps | null;
  /** Lines about the roll call itself, in the order given. */
  markers: readonly string[];
  /** What the measure would do; only where a body's votes are counted. */
  effect: string | null;
  /** Said of a vote that stands outside the count. */
  outsideCount: string | null;
  /** On a larger or mixed bill: the quote of the provision that touches the topic. */
  provisionQuote: string | null;
  /** Opens the row's detail. */
  receipt: Receipt | null;
  /** Reached by a deep link: focus moves here once. */
  focused: boolean;
  /** The row stands on a card of its own; left out, it stands on the ground it is given. */
  card?: boolean;
  /** What belongs to the row under its receipt: the way to its topic. */
  foot?: ReactNode;
  testID: string;
};

const ROW: ViewStyle = { paddingVertical: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
// The vote stands a step apart from what the roll call was on.
const APART: ViewStyle = { marginTop: space.x2 };
// A group that takes focus from code is no control, so it draws no ring of its own.
const FOCUS_TARGET: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/** The most lines a measure's identifier and title take; the whole text stays its spoken name. */
const MEASURE_LINES = 3;

/** Moves focus to `target` once, when it mounts: a row a deep link names takes the focus as it appears. */
function FocusMover({ target }: { target: RefObject<ViewInstance | null> }): null {
  useFocusOnMount(target);
  return null;
}

/** One line of context under the line before it. */
function Context({ text, quiet }: { text: string; quiet: boolean }): JSX.Element {
  return (
    <View style={UNDER}>
      {quiet ? (
        <Text role="caption" tone="secondary">
          {text}
        </Text>
      ) : (
        <Text role="caption">{text}</Text>
      )}
    </View>
  );
}

/**
 * C-VoteRow: one recorded vote on one roll call. What was voted on comes first: the measure, the
 * date and the body, the motion as the clerk wrote it, and the kinds of vote it was as tags. Then
 * the vote in words, at one weight for every option, the counts and the result, how each party
 * voted, and what the measure would do. The last line opens the detail, and is the row's only
 * target but for a `foot` the caller gives it. The vote itself has no color, no mark and
 * no tag.
 */
export function VoteRow({
  measure,
  meta,
  motion,
  tags,
  plainWords,
  vote,
  tally,
  partyTallies,
  markers,
  effect,
  outsideCount,
  provisionQuote,
  receipt,
  focused,
  card = false,
  foot = null,
  testID,
}: VoteRowProps): JSX.Element {
  const group = useRef<ViewInstance>(null);
  // What the row says, in the order it is read: what the motion was, before the vote on it.
  const said = [
    measure,
    meta,
    motion,
    ...tags.map((tag) => tag.said),
    plainWords,
    vote,
    tally,
    partyTallies?.text ?? null,
    ...markers,
    effect,
    outsideCount,
    provisionQuote,
  ]
    .filter((text) => text !== null)
    .join(' ');

  const lines = (
    <>
      <Text role="label" numberOfLines={MEASURE_LINES} accessibilityLabel={measure}>
        {measure}
      </Text>
      <Context text={meta} quiet={true} />
      <Context text={motion} quiet={false} />
      <VoteTags tags={tags} />
      {plainWords === null ? null : (
        <View style={UNDER}>
          <Text role="body" selectable={true}>
            {plainWords}
          </Text>
        </View>
      )}
      <View style={APART}>
        <Text role="bodyStrong">{vote}</Text>
      </View>
      {tally === null ? null : <Context text={tally} quiet={true} />}
      {partyTallies === null ? null : (
        <View style={UNDER}>
          <PartyTallies text={partyTallies.text} />
        </View>
      )}
      {markers.map((marker, index) => (
        <Context key={index} text={marker} quiet={true} />
      ))}
      {effect === null ? null : (
        <View style={UNDER}>
          <Text role="body" selectable={true}>
            {effect}
          </Text>
        </View>
      )}
      {outsideCount === null ? null : <Context text={outsideCount} quiet={true} />}
      {provisionQuote === null ? null : <Context text={provisionQuote} quiet={false} />}
      {receipt === null ? null : <EvidenceButton receipt={receipt} testID={`${testID}-receipt`} />}
      {foot}
    </>
  );
  const room = card ? null : ROW;
  return (
    <View
      ref={group}
      role="group"
      aria-label={said}
      style={focused ? [room, FOCUS_TARGET] : room}
      testID={testID}
      {...(focused ? { tabIndex: -1 as const } : {})}
    >
      {focused ? <FocusMover target={group} /> : null}
      {card ? <FigureCard>{lines}</FigureCard> : lines}
    </View>
  );
}
