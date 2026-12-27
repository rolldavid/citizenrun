import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { OFFICE_TEST_IDS } from './office-test-ids';

export type OfficeResultYearProps = {
  /** "2024 general". */
  year: string;
  /** "Ward 1": the seat, where a board filled more than one that day; left out for none. */
  seat?: string;
  /** The word for a result that is not certified; null for a certified one. */
  unofficial: string | null;
};

// The seat and the tag stand under the year: they do not fit the column side by side.
const CELL: ViewStyle = { alignItems: 'flex-start', gap: space.x1, paddingVertical: space.x2 };
// Words that wrap to a second line fill a row of the table's least height: they keep room above
// and below them, so they never touch the rows on either side.
const WORDS: ViewStyle = { paddingVertical: space.x1 };
const SEAT: ViewStyle = { marginTop: space.x1 };

export type OfficeResultWordsProps = { text: string; testID?: string };

/**
 * Words of a past result that stand whole in their cell: a winner with a party, the votes of a
 * vote to keep the holder, a turnout with its basis. They wrap, and are never cut.
 */
export function OfficeResultWords({ text, testID }: OfficeResultWordsProps): JSX.Element {
  return (
    <View style={WORDS}>
      <Text role="body" {...(testID === undefined ? {} : { testID })}>
        {text}
      </Text>
    </View>
  );
}

/**
 * The year cell of a past result that says more than its year: under it the seat it is of, and the
 * tag of a result that is not certified yet (D-322).
 */
export function OfficeResultYear({ year, seat, unofficial }: OfficeResultYearProps): JSX.Element {
  return (
    <View style={CELL}>
      <Text role="body">{year}</Text>
      {seat === undefined ? null : (
        <Text role="meta" tone="secondary" testID={OFFICE_TEST_IDS.resultSeat}>
          {seat}
        </Text>
      )}
      {unofficial === null ? null : <Tag variant="outline" label={unofficial} />}
    </View>
  );
}

export type OfficeResultSeatProps = { seat: string; children?: ReactNode };

/** The seat of a past result in the sheet its row opens, under the winner's name and over everyone who ran. */
export function OfficeResultSeat({ seat, children }: OfficeResultSeatProps): JSX.Element {
  return (
    <View style={SEAT}>
      <Text role="body" tone="secondary" testID={OFFICE_TEST_IDS.resultSheetSeat}>
        {seat}
      </Text>
      {children}
    </View>
  );
}
