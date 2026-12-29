import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useScreenFocused } from '@/lib/navigation';
import { Button } from '@/ui/components/button';
import { SearchField } from '@/ui/components/search-field';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type { CampaignsViewModel } from '../view-models/campaigns.types';

import { CampaignsOrder } from './campaigns-order';
import { useCampaignsT } from './use-campaigns-t';

const HEAD: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x3, gap: space.x3 };
const HEAD_WIDE: ViewStyle = { ...HEAD, paddingTop: space.x6 };
const TITLED: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
};
const WORDS: ViewStyle = { flexShrink: 1, gap: space.x1 };
const CONTROLS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  columnGap: space.x1,
};

/**
 * What stands over the list and scrolls away with it: the title, the way to the map, the search, the
 * kinds and the order. It is the same view in every state of the list, so the field keeps its focus.
 */
export function CampaignsHead({ vm }: { vm: CampaignsViewModel }): JSX.Element {
  const t = useCampaignsT();
  const compact = useBreakpoint().breakpoint === 'compact';
  const focused = useScreenFocused();
  const { search, filter } = vm;
  return (
    <View style={compact ? HEAD : HEAD_WIDE}>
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
            href={vm.exploreHref}
            testID="campaigns.explore-map"
          />
        )}
      </View>
      <SearchField
        label={t('campaigns:search')}
        labelHidden={true}
        placeholder={t('campaigns:search')}
        value={search.text}
        onChangeText={search.onText}
        onClear={search.onClear}
        busy={search.busy}
        maxLength={100}
        slashShortcut={focused}
        testID="campaigns.search"
      />
      <View style={CONTROLS}>
        <SegmentedControl
          label={t('campaigns:filter.label')}
          value={filter.value}
          options={[
            { value: 'all', label: t('campaigns:filter.all') },
            { value: 'offices', label: t('campaigns:filter.offices') },
            { value: 'people', label: t('campaigns:filter.people') },
          ]}
          onChange={(value) => {
            if (value === 'all' || value === 'offices' || value === 'people') {
              filter.onChange(value);
            }
          }}
          testID="campaigns.filter"
        />
        <CampaignsOrder order={vm.order} />
      </View>
      {filter.value === 'people' ? (
        <Text role="caption" tone="secondary">
          {t('campaigns:filter.peopleNote')}
        </Text>
      ) : null}
    </View>
  );
}
