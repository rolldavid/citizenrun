import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Button } from './button';
import { FigureCard } from './figure-head';
import { FigureSet } from './figure-set';
import type { SetFigure } from './figure-set';
import { GroupCard } from './group-card';
import { Link } from './link';
import { OutsideKinds } from './outside-totals';
import type { OutsideKind } from './outside-totals';
import { SectionHeader } from './section-header';
import { Tag } from './tag';
import { Text } from './text';

/** One person of the race, in the order sent. */
export type RaceOutsidePerson = {
  id: string;
  name: string;
  /** The person's page; null where they have none. */
  href: string | null;
  kinds: readonly OutsideKind[];
  /** What is said of a person with no total; null with one, or where it is not known yet. */
  line: string | null;
  /** What was spent on this person is not known yet. */
  unknown: boolean;
  /** Listed before "Show all" is pressed. */
  first: boolean;
  testID: string;
};

export type RaceOutsideProps = {
  title: string;
  note: string;
  /** The one line of a race nothing is known of; then nothing else is drawn. */
  notKnown: string | null;
  totals: {
    label: string;
    figures: readonly SetFigure[];
    /** The sentences of the two totals, then how many people they count. */
    lines: readonly string[];
  } | null;
  people: readonly RaceOutsidePerson[];
  /** That the short list leaves people out, and what that does not mean; null when it leaves out none. */
  short: string | null;
  /** How many people are not known yet and were sent with no name; null for none. */
  unnamed: string | null;
  showAll: string;
  showFewer: string;
  toggleTestID: string;
  testID: string;
};

const NOTE: ViewStyle = { marginBottom: space.x3 };
const SIDES: ViewStyle = { marginTop: space.x2 };
const LINE: ViewStyle = { marginTop: space.x2 };
const LIST: ViewStyle = { marginTop: space.x3, gap: space.x2 };
const UNDER: ViewStyle = { marginTop: space.x2 };
const MORE: ViewStyle = { marginTop: space.x2, alignItems: 'flex-start' };
const HEAD: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  columnGap: space.x3,
  rowGap: space.x1,
};
const NAME: ViewStyle = { flexShrink: 1, minWidth: 0 };

/** One person of the race on a card of their own, the same for everyone. */
function Person({ person }: { person: RaceOutsidePerson }): JSX.Element {
  return (
    <View testID={person.testID}>
      <FigureCard>
        <View style={HEAD}>
          <View style={NAME}>
            <Text role="label" heading={3}>
              {person.href === null ? (
                person.name
              ) : (
                <Link href={person.href} testID={`${person.testID}-link`}>
                  {person.name}
                </Link>
              )}
            </Text>
          </View>
          {person.unknown ? <Tag variant="unknown" /> : null}
        </View>
        {person.kinds.length === 0 ? null : (
          <View style={SIDES}>
            <OutsideKinds kinds={person.kinds} />
          </View>
        )}
        {person.line === null ? null : (
          <View style={LINE}>
            <Text role="caption" tone="secondary" selectable={true}>
              {person.line}
            </Text>
          </View>
        )}
      </FigureCard>
    </View>
  );
}

/**
 * C-RaceOutside: what others spent in a race. The total for and the total against, side by side and
 * never added; how many people they count; then every person of the race in the order given, each
 * drawn alike. A long race starts with a short list that says it is one. No person is ranked, and
 * no color or icon tells a side or a person from another.
 */
export function RaceOutside({
  title,
  note,
  notKnown,
  totals,
  people,
  short,
  unnamed,
  showAll,
  showFewer,
  toggleTestID,
  testID,
}: RaceOutsideProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const listed = open ? people : people.filter((person) => person.first);
  return (
    <View testID={testID}>
      <SectionHeader label={title} />
      {notKnown !== null ? (
        <Text role="body">{notKnown}</Text>
      ) : (
        <>
          <View style={NOTE}>
            <Text role="caption" tone="secondary">
              {note}
            </Text>
          </View>
          {totals === null ? null : (
            <GroupCard>
              <Text role="meta">{totals.label}</Text>
              {totals.figures.length === 0 ? null : (
                <View style={SIDES}>
                  <FigureSet figures={totals.figures} />
                </View>
              )}
              {totals.lines.map((line) => (
                <View key={line} style={LINE}>
                  <Text role="caption" tone="secondary" selectable={true}>
                    {line}
                  </Text>
                </View>
              ))}
            </GroupCard>
          )}
          {listed.length === 0 ? null : (
            <View role="list" aria-label={title} style={LIST}>
              {listed.map((person) => (
                <View key={person.id} role="listitem">
                  <Person person={person} />
                </View>
              ))}
            </View>
          )}
          {open || short === null ? null : (
            <View style={UNDER}>
              <Text role="caption" tone="secondary">
                {short}
              </Text>
            </View>
          )}
          {unnamed === null ? null : (
            <View style={UNDER}>
              <Text role="caption" tone="secondary">
                {unnamed}
              </Text>
            </View>
          )}
          {short === null ? null : (
            <View style={MORE}>
              <Button
                variant="secondary"
                size="sm"
                label={open ? showFewer : showAll}
                onPress={() => {
                  setOpen(!open);
                }}
                testID={toggleTestID}
              />
            </View>
          )}
        </>
      )}
    </View>
  );
}
