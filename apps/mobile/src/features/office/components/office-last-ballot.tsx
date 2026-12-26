import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { ROWS, SOURCES } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentLastBallot } from './present-office-ballot';

const LINE: ViewStyle = { paddingBottom: space.x3 };
const MORE: ViewStyle = { alignItems: 'flex-start', marginTop: space.x2 };

/**
 * The people of the last ballot, from the day after the vote until a result replaces them: the day,
 * that its result is not known yet, and a row for each person that leads to their page.
 */
export function OfficeLastBallot({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const [all, setAll] = useState(false);
  const ballot = presentLastBallot(data.office, t, ctx, page, all);
  if (ballot === null) {
    return null;
  }
  return (
    <View testID={OFFICE_TEST_IDS.lastBallot}>
      <SectionHeader label={ballot.title} />
      <View style={LINE}>
        <Text role="body">{ballot.line}</Text>
      </View>
      <View style={ROWS}>
        {ballot.rows.map((row) => (
          <PersonRow key={row.href} {...row} />
        ))}
      </View>
      {ballot.showAll === null ? null : (
        <View style={MORE}>
          <Button
            variant="quiet"
            label={ballot.showAll}
            onPress={() => {
              setAll(true);
            }}
            testID={OFFICE_TEST_IDS.lastBallotShowAll}
          />
        </View>
      )}
      {ballot.more === null ? null : (
        <View style={MORE}>
          <Text role="caption" tone="secondary">
            {ballot.more}
          </Text>
        </View>
      )}
      <View style={SOURCES}>
        <SourceLink {...ballot.source} />
      </View>
    </View>
  );
}
