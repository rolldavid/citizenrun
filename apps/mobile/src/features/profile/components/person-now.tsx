import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { RowIcon } from '@/ui/components/row-icon';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { size, space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import type { PersonDate, PersonLine } from './present-person';

// The office, then the date: as close as two tiles stand, over the hero's edge.
const BLOCK: ViewStyle = { gap: space.x2 + space.pip, marginTop: -size.heroOverlap };

export type PersonNowLine = {
  line: PersonLine;
  /** "Mayor pro tem · Chairs Finance"; null for a race, and where nothing is known. */
  duty: string | null;
};

/** The office held or the race, as a row that leads to the office: its place, then what the person does there. */
function OfficeRow({ line, duty }: PersonNowLine): ReactElement {
  const under = [line.place, ...(line.note === null ? [] : [line.note])];
  return (
    <RowNameContext.Provider
      value={[line.title, ...under, ...(duty === null ? [] : [duty])].join('. ')}
    >
      <ListRow
        title={line.title}
        // The place and the duty are longer than a line on a phone: they wrap, uncut.
        subtitle={
          <>
            {under.map((text) => (
              <View key={text}>
                <WordSpace />
                <Text role="caption" tone="secondary">
                  {text}
                </Text>
              </View>
            ))}
            {duty === null ? null : (
              <View>
                <WordSpace />
                <Text role="caption" testID={PERSON_TEST_IDS.duty}>
                  {duty}
                </Text>
              </View>
            )}
          </>
        }
        leading={<RowIcon name="pin" />}
        trailing={{ kind: 'chevron' }}
        form="floating"
        href={line.officeHref}
        testID={line.id === 'race' ? PERSON_TEST_IDS.race : PERSON_TEST_IDS.office}
      />
    </RowNameContext.Provider>
  );
}

/**
 * The page's first answer, over the hero's edge: the office the person holds, the race they are in,
 * and the one date that comes next, with how the last election went under it. While the office of the
 * seat is on its way, the date keeps its room.
 */
export function PersonNow({
  lines,
  date,
  dateOnTheWay,
}: {
  lines: readonly PersonNowLine[];
  date: PersonDate | null;
  dateOnTheWay: boolean;
}): JSX.Element | null {
  if (lines.length === 0 && date === null) {
    return null;
  }
  return (
    <View style={BLOCK} testID={PERSON_TEST_IDS.now}>
      {lines.map((each) => (
        <OfficeRow key={each.line.id} {...each} />
      ))}
      {date !== null ? (
        <FactTiles>
          <FactTile
            label={date.label}
            icon="calendar"
            value={{ text: date.value, about: false }}
            valueRole="heading"
            line={date.line}
            form="wide"
            testID={PERSON_TEST_IDS.date}
          />
        </FactTiles>
      ) : dateOnTheWay ? (
        <View testID={PERSON_TEST_IDS.dateLoading}>
          <Skeleton shape="row" />
        </View>
      ) : null}
    </View>
  );
}
