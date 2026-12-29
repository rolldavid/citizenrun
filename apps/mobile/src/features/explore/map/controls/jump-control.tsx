// MAP-jump: the region in view, and a menu of the covered regions. Choosing one is a cut to that
// region; nobody is flown across open ocean. The region in view is shown whole again.
import { REGION_ORDER } from '@citizenrun/shared';
import type { MapArea, TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { Popover } from '@/ui/components/popover';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';

import { BarCell } from './bar-cell';

export type JumpControlProps = {
  /** The region in view. */
  area: MapArea;
  /** The covered areas (E-TILE-06), in any order. */
  covered: readonly MapArea[];
  disabled: boolean;
  /** True on the bar of controls, false for a button of its own over a phone's map. */
  inBar: boolean;
  onJump: (area: MapArea) => void;
};

const ANCHOR: ViewStyle = { alignSelf: 'flex-end' };
const ROW: ViewStyle = {
  minHeight: size.listRowCompact,
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
  paddingHorizontal: space.x2,
};
const NAME: ViewStyle = { flexShrink: 1 };

/** One literal call per region, so the catalog check reads every key. */
export function regionName(area: MapArea, t: TFunction): string {
  switch (area) {
    case 'lower48':
      return t('explore:map.regionLower48');
    case 'alaska':
      return t('explore:map.regionAlaska');
    case 'hawaii':
      return t('explore:map.regionHawaii');
    case 'puerto_rico':
      return t('explore:map.regionPuertoRico');
    case 'us_virgin_islands':
      return t('explore:map.regionUsVirginIslands');
    case 'guam':
      return t('explore:map.regionGuam');
    case 'northern_mariana_islands':
      return t('explore:map.regionNorthernMarianaIslands');
    case 'american_samoa':
      return t('explore:map.regionAmericanSamoa');
  }
}

export function JumpControl({
  area,
  covered,
  disabled,
  inBar,
  onJump,
}: JumpControlProps): JSX.Element {
  const translation = useTranslation(['explore']);
  // regionName takes the catalog-wide function; the catalog check reads every key it uses.
  const t = translation.t as unknown as TFunction;
  const anchor = useRef<HostInstance>(null);
  const [open, setOpen] = useState(false);
  const regions = REGION_ORDER.filter((each) => covered.includes(each));
  const label = t('explore:map.jumpLabel');
  const show = (): void => {
    setOpen(true);
  };

  return (
    <>
      {inBar ? (
        <BarCell
          ref={anchor}
          icon="chevronDown"
          opens={true}
          word={regionName(area, t)}
          label={label}
          disabled={disabled}
          onPress={show}
          testID="explore.map-jump"
        />
      ) : (
        <View ref={anchor} style={ANCHOR}>
          <Button
            variant="secondary"
            size="sm"
            icon="chevronDown"
            label={regionName(area, t)}
            accessibilityLabel={label}
            disabled={disabled}
            onPress={show}
            testID="explore.map-jump"
          />
        </View>
      )}
      <Popover
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        anchor={anchor}
        placement="below-end"
        padded="rows"
        label={label}
        testID="explore.map-jump-menu"
      >
        {regions.map((each) => {
          const name = regionName(each, t);
          return (
            <Pressable
              key={each}
              role="menuitem"
              label={name}
              state={{ selected: each === area }}
              hover="fill"
              feedback="fill"
              radius={radius.tile}
              testID={`explore.map-jump-${each}`}
              onPress={() => {
                setOpen(false);
                onJump(each);
              }}
            >
              <View style={ROW}>
                <View style={NAME}>
                  <Text role="label">{name}</Text>
                </View>
                {each === area ? <Icon name="check" size="medium" /> : null}
              </View>
            </Pressable>
          );
        })}
      </Popover>
    </>
  );
}
