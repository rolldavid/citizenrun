import type { OfficeSummary } from '@citizenrun/shared';
import { useEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { officeShareTarget } from '@/lib/share-target';
import { useSharesOpen } from '@/lib/shares-open';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { endSeatLine, followSeatPage, useSeatLine } from '../view-models/seat-line';
import { openShare } from '../view-models/share-store';

const LINE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x1,
};

/** Whether the line stands under this office now; the page then holds its other notice back. */
export function useSeatOffered(officeId: string): boolean {
  const stands = useSeatLine(officeId);
  return useSharesOpen() && stands;
}

/** "Know someone who should run?", with the seat's share beside it. It goes with the page and with a press. */
export function SeatLine({ office }: { office: OfficeSummary }): JSX.Element {
  const { t } = useTranslation('share');
  useEffect(followSeatPage, []);
  return (
    <View style={LINE} role="status" testID="share.seat-line">
      <Text role="caption" tone="secondary">
        {t('seat.ask')}
      </Text>
      <Button
        variant="quiet"
        size="sm"
        label={t('seat.share')}
        onPress={() => {
          if (openShare(officeShareTarget(office))) endSeatLine();
        }}
        testID="share.seat-line-button"
      />
    </View>
  );
}
