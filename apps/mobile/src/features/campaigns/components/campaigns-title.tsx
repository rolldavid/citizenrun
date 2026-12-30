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
const WORDS: ViewStyle = { flexShrink: 1, gap: space.x1 };

/** The name of the page, what it holds and the way to the map. */
export function CampaignsTitle({
  exploreHref,
}: Pick<CampaignsViewModel, 'exploreHref'>): JSX.Element {
  const t = useCampaignsT();
  const compact = useBreakpoint().breakpoint === 'compact';
  return (
    <View style={TITLED}>
      <View style={WORDS}>
        {/* On a phone the bar over the page holds the title, and the way to the map. */}
        {compact ? null : (
          <Text role="title" heading={1}>
            {t('campaigns:title')}
          </Text>
        )}
        <Text role="body" tone="secondary">
          {t('campaigns:lead')}
        </Text>
      </View>
      {compact ? null : (
        <Button
          variant="quiet"
          size="sm"
          icon="map"
          label={t('campaigns:exploreMap')}
          href={exploreHref}
          testID="campaigns.explore-map"
        />
      )}
    </View>
  );
}
