import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useScreenFocused } from '@/lib/navigation';
import { SearchField } from '@/ui/components/search-field';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type { CampaignsViewModel } from '../view-models/campaigns.types';

import { HEAD, HEAD_WIDE } from './campaigns-head-shape';
import { CampaignsOrder } from './campaigns-order';
import { CampaignsTitle } from './campaigns-title';
import { useCampaignsT } from './use-campaigns-t';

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
      <CampaignsTitle exploreHref={vm.exploreHref} />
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
