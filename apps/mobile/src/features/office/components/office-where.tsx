import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DistrictMapCreditRoom, useExploreMapParts } from '@/features/explore/map-entry';
import { useScreenFocused } from '@/lib/navigation';
import { DistrictCard } from '@/ui/components/district-card';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-sheets';
import { presentWhere } from './present-office';

const MEMBERS: ViewStyle = { marginTop: space.x2 };
// The last line of the map's credits takes its target from the room under it, and on a phone words
// that stood there would take the press first.
const MEMBERS_UNDER_CREDITS: ViewStyle = { marginTop: space.cardPadding };

/** Block 4: the district and its outline, with its name and its level, on one card. */
export function OfficeWhere({ data, t }: Pick<OfficeBlockProps, 'data' | 't'>): JSX.Element {
  const focused = useScreenFocused();
  const parts = useExploreMapParts(
    focused && data.where.style !== null && data.where.outline !== null,
  );
  const where = presentWhere(data.office, data.where, t);
  return (
    <View>
      <SectionHeader label={t('office:section.where')} />
      <DistrictCard
        {...where.map}
        style={data.where.style}
        parts={parts}
        creditRoom={
          where.map.outline === null || data.where.style === null ? null : <DistrictMapCreditRoom />
        }
      />
      {where.membersLine === null ? null : (
        <View style={where.map.outline === null ? MEMBERS : MEMBERS_UNDER_CREDITS}>
          <Text role="caption" tone="secondary">
            {where.membersLine}
          </Text>
        </View>
      )}
    </View>
  );
}
