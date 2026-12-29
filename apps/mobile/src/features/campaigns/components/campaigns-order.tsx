import type { CampaignsOrder as Order, TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Menu } from '@/ui/components/menu';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';

import type { CampaignsViewModel } from '../view-models/campaigns.types';

import { useCampaignsT } from './use-campaigns-t';

const ORDERS: readonly Order[] = ['recent', 'name', 'offices_first', 'people_first'];

// At the right edge, also where the kinds leave it a line of its own.
const PLACE: ViewStyle = { marginLeft: 'auto' };
const FACE: ViewStyle = {
  minHeight: size.target,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
};

function orderName(order: Order, t: TFunction): string {
  switch (order) {
    case 'recent':
      return t('campaigns:order.recent');
    case 'name':
      return t('campaigns:order.name');
    case 'offices_first':
      return t('campaigns:order.officesFirst');
    case 'people_first':
      return t('campaigns:order.peopleFirst');
  }
}

/** The order in force, as a quiet line that opens the four of them. */
export function CampaignsOrder({ order }: { order: CampaignsViewModel['order'] }): JSX.Element {
  const t = useCampaignsT();
  const anchor = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const inForce = orderName(order.value, t);
  return (
    <>
      <View style={PLACE}>
        <Pressable
          ref={anchor}
          role="button"
          label={t('campaigns:order.button', { order: inForce })}
          radius={radius.small}
          hover="fill"
          onPress={() => {
            setOpen(true);
          }}
          testID="campaigns.order"
        >
          <View style={FACE}>
            <Text role="caption" tone="brand">
              {inForce}
            </Text>
            <Icon name="chevronDown" size="small" tone="brand" />
          </View>
        </Pressable>
      </View>
      <Menu
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        anchor={anchor}
        label={t('campaigns:order.label')}
        items={ORDERS.map((each) => ({
          id: each,
          label: orderName(each, t),
          ...(each === order.value ? { icon: 'check' as const } : {}),
          onSelect: () => {
            order.onChange(each);
          },
        }))}
        testID="campaigns.order-menu"
      />
    </>
  );
}
