import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PlaceRow } from '@/ui/components/place-row';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-sheets';
import { presentWhere } from './present-office';

const MEMBERS: ViewStyle = { marginTop: space.x2 };

/** Block 4: where the office is, as one row: the district by its name and its level. It opens the map. */
export function OfficeWhere({ data, t }: Pick<OfficeBlockProps, 'data' | 't'>): JSX.Element {
  const where = presentWhere(data.office, data.where, t);
  return (
    <View>
      <SectionHeader label={t('office:section.where')} />
      <PlaceRow {...where.place} />
      {where.membersLine === null ? null : (
        <View style={MEMBERS}>
          <Text role="caption" tone="secondary">
            {where.membersLine}
          </Text>
        </View>
      )}
    </View>
  );
}
