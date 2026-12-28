import { Fragment, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Button } from './button';
import { Icon } from './icon';
import { MoneyFacts } from './money-facts';
import type { MoneyFactsProps } from './money-facts';
import { Pressable } from './pressable';
import { SectionHeader } from './section-header';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Tag } from './tag';
import { Text } from './text';
import { WordSpace } from './word-space';

/** One person of the race, in the order given. */
export type RaceMoneyPerson = {
  id: string;
  name: string;
  /** "Holds the seat", "No longer running"; none for anyone else. */
  marks: readonly string[];
  /** The period and the day of this person's reports, where they are others than the race's. */
  day: string | null;
  /**
   * What was raised, in short, with how long its bar is, from 0 to 1, on the race's one scale. With a
   * null share it is drawn with no bar: there is nothing to compare it with.
   */
  raised: { value: string; share: number | null } | null;
  /** What was spent and what was left, in short: the amounts that are known. */
  beside: readonly { id: 'spent' | 'cash'; text: string }[];
  /** What is said in the place of an amount: why there is none, a zero, or a sum of two campaigns. */
  words: string | null;
  /** What a screen reader says for the whole row. */
  said: string;
  /** The exact amounts and where they came from, one press away; null with nothing more. */
  detail: (MoneyFactsProps & { link: { label: string; said: string; href: string } | null }) | null;
  testID: string;
};

export type RaceMoneyProps = {
  title: string;
  /** What the large amounts are and the day they run through, over the people. */
  note: string | null;
  /** The one line of a race nothing is known of; then nothing else is drawn. */
  notKnown: string | null;
  coverageLink?: SourceLineProps | null;
  people: readonly RaceMoneyPerson[];
  /** How many people stand there before "Show all" is pressed. */
  first: number;
  /** What nobody knows of anyone, once, under the people. */
  under: readonly string[];
  showAll: string;
  showFewer: string;
  testID: string;
};

const NOTE: ViewStyle = { marginBottom: space.x3 };
const CARD: ViewStyle = { borderRadius: radius.card, paddingVertical: space.x2 };
const ROW: ViewStyle = {
  minHeight: size.target,
  paddingHorizontal: space.cardPadding,
  paddingVertical: space.x3,
  gap: space.x1,
};
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x2 };
const WHO: ViewStyle = { flex: 1, minWidth: 0, gap: space.pip };
const NAME: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  rowGap: space.x1,
};
// A name wider than the row is broken inside a word, and never runs out of the card.
const NAME_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0, maxWidth: '100%' };
// The amounts begin at the name's edge, under one another from person to person.
const AMOUNTS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  columnGap: space.x3,
};
// As narrow as a short amount with its word, so that three stand side by side on the smallest phone.
const COLUMN: ViewStyle = { minWidth: size.target + space.x8 };
// The small amounts stay together where the row is too narrow for all three.
const SMALL: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.x3 };
const TRACK: ViewStyle = {
  height: size.meter.feed,
  marginTop: space.x1,
  borderRadius: radius.full,
  overflow: 'hidden',
};
// An amount too small to see is still drawn as a point.
const FILL: ViewStyle = { height: '100%', minWidth: size.meter.feed, borderRadius: radius.full };
const DETAIL: ViewStyle = {
  marginHorizontal: space.x3,
  marginBottom: space.x2,
  padding: space.x4,
  borderRadius: radius.row,
};
const LINK: ViewStyle = { marginTop: space.x4, alignItems: 'flex-start' };
const UNDER: ViewStyle = { marginTop: space.x3, gap: space.x1 };
const MORE: ViewStyle = { marginTop: space.x3, alignItems: 'flex-start' };

/** One person: the name, the amounts, and one bar for what was raised. */
function Row({
  person,
  open,
  filled,
}: {
  person: RaceMoneyPerson;
  /** Null for a person with nothing to open. */
  open: boolean | null;
  /** The row is painted under a finger or a pointer. */
  filled: boolean;
}): JSX.Element {
  const theme = useTheme();
  const { raised } = person;
  return (
    <View style={ROW}>
      <View style={HEAD}>
        <View style={WHO}>
          <View style={NAME}>
            <View style={NAME_WORDS}>
              <Text role="label">{person.name}</Text>
            </View>
            {person.marks.map((mark) => (
              <Fragment key={mark}>
                <WordSpace />
                <Tag variant="outline" label={mark} />
              </Fragment>
            ))}
          </View>
          {person.day === null ? null : (
            <>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {person.day}
              </Text>
            </>
          )}
        </View>
        {open === null ? null : (
          <Icon name={open ? 'minus' : 'chevronDown'} size="medium" tone="secondary" />
        )}
      </View>
      <WordSpace />
      {person.words === null ? null : (
        <Text role="caption" tone="secondary">
          {person.words}
        </Text>
      )}
      <WordSpace />
      {raised === null && person.beside.length === 0 ? null : (
        <View style={AMOUNTS}>
          {raised === null ? null : (
            <View style={COLUMN}>
              <Text role="numeralHeading" tabular={true}>
                {raised.value}
              </Text>
            </View>
          )}
          {person.beside.length === 0 ? null : (
            <View style={SMALL}>
              {person.beside.map(({ id, text }, at) => (
                <View key={id} style={at === person.beside.length - 1 ? null : COLUMN}>
                  <WordSpace />
                  <Text role="caption" tone="secondary" tabular={true}>
                    {text}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}
      {raised === null || raised.share === null ? null : (
        <View
          style={[
            TRACK,
            // On the fill of a pressed row the track has the color of the card, so it is still seen.
            { backgroundColor: filled ? theme.color.surface : theme.color.track },
          ]}
        >
          {raised.share <= 0 ? null : (
            <View
              style={[
                FILL,
                {
                  width: `${String(Math.min(raised.share, 1) * 100)}%`,
                  backgroundColor: theme.color.text,
                },
              ]}
            />
          )}
        </View>
      )}
    </View>
  );
}

function Person({ person }: { person: RaceMoneyPerson }): JSX.Element {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const { detail } = person;
  if (detail === null) {
    return (
      <View testID={person.testID} accessible={true} role="img" aria-label={person.said}>
        <Row person={person} open={null} filled={false} />
      </View>
    );
  }
  return (
    <View testID={person.testID}>
      <Pressable
        role="button"
        label={person.said}
        state={{ expanded: open }}
        onPress={() => {
          setOpen(!open);
        }}
        hover="fill"
        ringInside={true}
        radius={radius.card}
        testID={`${person.testID}-more`}
      >
        {({ hovered, pressed }) => <Row person={person} open={open} filled={hovered || pressed} />}
      </Pressable>
      {open ? (
        <View
          style={[DETAIL, { backgroundColor: theme.color.bg }]}
          testID={`${person.testID}-detail`}
        >
          <MoneyFacts groups={detail.groups} lines={detail.lines} sources={detail.sources} />
          {detail.link === null ? null : (
            <View style={LINK}>
              <Button
                variant="secondary"
                size="sm"
                label={detail.link.label}
                accessibilityLabel={detail.link.said}
                href={detail.link.href}
                testID={`${person.testID}-funding`}
              />
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

/**
 * C-RaceMoney: everyone in a race side by side. For each person the amount raised over one bar, all
 * on one scale as wide as the card and drawn only where there is another to compare it with, with what was spent and what was left as small amounts beside
 * it. The order is the one given. Everyone is drawn alike: no color, icon or weight tells one person
 * from another, and only the holder of the seat and someone who no longer runs have a mark. The exact amounts and what stands behind
 * them open under the person. A person nobody filed for says so, and so does one who reported zeros.
 */
export function RaceMoney({
  title,
  note,
  notKnown,
  coverageLink = null,
  people,
  first,
  under,
  showAll,
  showFewer,
  testID,
}: RaceMoneyProps): JSX.Element {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const listed = open ? people : people.slice(0, first);
  return (
    <View testID={testID}>
      <SectionHeader label={title} />
      {notKnown !== null ? (
        <>
          <Text role="body">{notKnown}</Text>
          {coverageLink === null ? null : <SourceLine {...coverageLink} />}
        </>
      ) : (
        <>
          {note === null ? null : (
            <View style={NOTE}>
              <Text role="caption" tone="secondary">
                {note}
              </Text>
            </View>
          )}
          <View
            role="list"
            aria-label={title}
            style={[
              CARD,
              elevationStyle(theme.name, 'card'),
              { backgroundColor: theme.color.surface },
            ]}
          >
            {listed.map((person) => (
              <View key={person.id} role="listitem">
                <Person person={person} />
              </View>
            ))}
          </View>
          {under.length === 0 ? null : (
            <View style={UNDER}>
              {under.map((line) => (
                <Text key={line} role="caption" tone="secondary">
                  {line}
                </Text>
              ))}
            </View>
          )}
          {people.length <= first ? null : (
            <View style={MORE}>
              <Button
                variant="secondary"
                size="sm"
                label={open ? showFewer : showAll}
                onPress={() => {
                  setOpen(!open);
                }}
                testID={`${testID}-all`}
              />
            </View>
          )}
        </>
      )}
    </View>
  );
}
