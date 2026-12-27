import { useRef } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useFocusOnMount } from '@/ui/focus';
import { space } from '@/ui/tokens';

import { EvidenceButton } from './evidence-button';
import { FigureCard } from './figure-head';
import { PartyTallies } from './party-tallies';
import type { PartyTalliesProps } from './party-tallies';
import { Tag } from './tag';
import { Text } from './text';
import { UnderReview } from './under-review';

export type VoteRowProps = {
  /** The measure's identifier and its title in quotation marks. */
  measure: string;
  /** The date and the body. */
  meta: string;
  /** The motion as the clerk wrote it, with its label. */
  motion: string;
  /** What a procedural motion means, where one is sent. */
  plainWords: string | null;
  /** The recorded vote in words ("Voted yes"); null for a held vote. */
  vote: string | null;
  /** For a vote worked out from the result: the line that says the record does not name it. */
  workedOut?: string | null;
  /** The counts and the result, or the result alone where the counts are not the record's; null where the roll call has no result. */
  tally: string | null;
  /** "not known yet" where the roll call has no result: then no overall count shows. */
  resultUnknown: string | null;
  partyTallies: PartyTalliesProps | null;
  /** Lines about the roll call itself, in the order given. */
  markers: readonly string[];
  /** The marker that says where the vote was read: its place in `markers`, and its own id. */
  sourceMarker?: { index: number; testID: string } | null;
  /** What the measure would do; only where a body's votes are counted. */
  effect: string | null;
  /** Whether the vote is counted, with the reason when it is not. */
  counted: string | null;
  /** On a larger or mixed bill: the quote of the provision that touches the topic. */
  provisionQuote: string | null;
  /** Opens the row's detail. */
  receipt: { label: string; accessibilityLabel: string; onPress: () => void } | null;
  /** The line of a held vote or a held measure; null otherwise. */
  underReview: string | null;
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
function Context({
  text,
  quiet,
  testID,
}: {
  text: string;
  quiet: boolean;
  testID?: string;
}): JSX.Element {
  return (
    <View style={UNDER} testID={testID}>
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
 * date and the body, the motion as the clerk wrote it, and what a procedural motion means. Then
 * the vote in words, at one weight for every option, with the line under it that says a vote is
 * worked out from the result, the counts and the result, how each party voted, where the vote was read
 * when it comes from a body's own record or its minutes, and what the measure would do and whether
 * the vote is counted where a body's votes are counted. The receipt row opens the
 * detail, and is the row's only target but for a `foot` the caller gives it. A vote has no color, no mark and no tag; the one tag a row may hold says a roll
 * call's result is not known yet. A held vote keeps what it was on and shows the notice in the
 * vote's place; a held measure keeps the vote and shows the notice in place of what its label said.
 */
export function VoteRow({
  measure,
  meta,
  motion,
  plainWords,
  vote,
  workedOut = null,
  tally,
  resultUnknown,
  partyTallies,
  markers,
  sourceMarker = null,
  effect,
  counted,
  provisionQuote,
  receipt,
  underReview,
  focused,
  card = false,
  foot = null,
  testID,
}: VoteRowProps): JSX.Element {
  const group = useRef<ViewInstance>(null);
  const held = underReview !== null;
  // A held vote takes everything from the vote line on with it; a held measure only its label.
  const showsVote = vote !== null;
  const showsRollCall = !(held && vote === null);
  const showsLabel = !held;

  // What the row says, in the order it is read: what the motion was, before the vote on it.
  const said = [
    measure,
    meta,
    motion,
    ...(plainWords === null ? [] : [plainWords]),
    ...(showsVote ? [vote] : []),
    ...(showsVote && workedOut !== null ? [workedOut] : []),
    ...(showsRollCall
      ? [
          ...(tally === null ? [] : [tally]),
          ...(tally === null && resultUnknown !== null ? [resultUnknown] : []),
          ...(partyTallies === null ? [] : [partyTallies.text]),
          ...markers,
        ]
      : []),
    ...(showsLabel
      ? [
          ...(effect === null ? [] : [effect]),
          ...(counted === null ? [] : [counted]),
          ...(provisionQuote === null ? [] : [provisionQuote]),
        ]
      : []),
    ...(held ? [underReview] : []),
  ].join(' ');

  const lines = (
    <>
      <Text role="label" numberOfLines={MEASURE_LINES} accessibilityLabel={measure}>
        {measure}
      </Text>
      <Context text={meta} quiet={true} />
      <Context text={motion} quiet={false} />
      {plainWords === null ? null : (
        <View style={UNDER}>
          <Text role="body" selectable={true}>
            {plainWords}
          </Text>
        </View>
      )}
      {showsVote ? (
        <View style={APART}>
          <Text role="bodyStrong">{vote}</Text>
        </View>
      ) : null}
      {showsVote && workedOut !== null ? (
        <Context text={workedOut} quiet={false} testID={`${testID}-worked-out`} />
      ) : null}
      {showsRollCall ? (
        <>
          {tally === null ? null : <Context text={tally} quiet={true} />}
          {tally === null && resultUnknown !== null ? (
            <View style={UNDER}>
              <Tag variant="unknown" label={resultUnknown} />
            </View>
          ) : null}
          {partyTallies === null ? null : (
            <View style={UNDER}>
              <PartyTallies text={partyTallies.text} />
            </View>
          )}
          {markers.map((marker, index) => (
            <Context
              key={index}
              text={marker}
              quiet={true}
              {...(sourceMarker !== null && sourceMarker.index === index
                ? { testID: sourceMarker.testID }
                : {})}
            />
          ))}
        </>
      ) : null}
      {showsLabel ? (
        <>
          {effect === null ? null : (
            <View style={UNDER}>
              <Text role="body" selectable={true}>
                {effect}
              </Text>
            </View>
          )}
          {counted === null ? null : <Context text={counted} quiet={true} />}
          {provisionQuote === null ? null : <Context text={provisionQuote} quiet={false} />}
        </>
      ) : null}
      {held ? (
        <View style={APART}>
          <UnderReview text={underReview} testID={`${testID}-under-review`} />
        </View>
      ) : null}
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
