import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PlaceMapCard } from '@/features/explore/map-entry';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentMembersLine } from './present-office';

const MEMBERS: ViewStyle = { marginTop: space.x2 };
// The last line of the map's credits takes its target from the room under it, and on a phone words
// that stood there would take the press first.
const MEMBERS_UNDER_CREDITS: ViewStyle = { marginTop: space.cardPadding };

/**
 * Block 4: where the office is: its district on the map, with its name and its level, on one card.
 * Among the page's sections it has a head as they do; beside the page the card says it all.
 */
export function OfficeWhere({
  data,
  t,
  headed,
}: Pick<OfficeBlockProps, 'data' | 't'> & { headed: boolean }): JSX.Element {
  const membersLine = presentMembersLine(data.office, t);
  return (
    <View>
      {headed ? <SectionHeader label={t('office:section.where')} /> : null}
      <PlaceMapCard map={data.where} t={t} testID={OFFICE_TEST_IDS.miniMap} />
      {membersLine === null ? null : (
        <View style={data.where.outline === null ? MEMBERS : MEMBERS_UNDER_CREDITS}>
          <Text role="caption" tone="secondary">
            {membersLine}
          </Text>
        </View>
      )}
    </View>
  );
}
