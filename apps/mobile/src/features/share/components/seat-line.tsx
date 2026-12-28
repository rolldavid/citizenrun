import type { OfficeSummary } from '@citizenrun/shared';
import { useEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { officeShareTarget } from '@/lib/share-target';
import { openShare, useShareOffer, useSharePress } from '@/lib/shares-open';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { followSeatPage, useSeatPlace } from '../view-models/seat-line';
import type { SeatPlace } from '../view-models/seat-line';

const LINE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
};

/**
 * What stands in the line's place under this office, where somebody `canRun` for it. Where the line
 * stands or has stood, the page holds its other notice back: it asks for one thing alone.
 */
export function useSeatOffer(officeId: string, canRun: boolean): SeatPlace {
  const place = useSeatPlace(officeId);
  const open = useShareOffer();
  return place === 'line' && !(open && canRun) ? null : place;
}

/** "Know someone who should run?", with the seat's share beside it. It goes with the page. */
export function SeatLine({ office }: { office: OfficeSummary }): JSX.Element {
  const { t } = useTranslation('share');
  const { waiting, press } = useSharePress(() => {
    openShare(officeShareTarget(office));
  });
  useEffect(() => followSeatPage(office.id), [office.id]);
  return (
    <View style={LINE} role="status" testID="share.seat-line">
      <Text role="caption" tone="secondary">
        {t('seat.ask')}
      </Text>
      <Button
        variant="quiet"
        size="sm"
        label={t('seat.share')}
        busy={waiting}
        onPress={press}
        testID="share.seat-line-button"
      />
    </View>
  );
}
