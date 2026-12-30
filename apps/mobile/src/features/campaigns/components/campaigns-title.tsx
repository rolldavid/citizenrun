import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type { CampaignsViewModel } from '../view-models/campaigns.types';

import { useCampaignsT } from './use-campaigns-t';

const TITLED: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
};

/** The name of the page and the way to the map. On a phone the bar over the page holds both. */
export function CampaignsTitle({
  exploreHref,
}: Pick<CampaignsViewModel, 'exploreHref'>): JSX.Element | null {
  const t = useCampaignsT();
  const compact = useBreakpoint().breakpoint === 'compact';
  if (compact) {
    return null;
  }
  return (
    <View style={TITLED}>
      <Text role="title" heading={1}>
        {t('campaigns:title')}
      </Text>
      <Button
        variant="quiet"
        size="sm"
        icon="map"
        label={t('campaigns:exploreMap')}
        href={exploreHref}
        testID="campaigns.explore-map"
      />
    </View>
  );
}
