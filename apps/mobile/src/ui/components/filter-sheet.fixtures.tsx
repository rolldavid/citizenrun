import type { RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import { Chip } from './chip';
import type { FilterSheetProps } from './filter-sheet';
import type { InteractionPreviewState } from './pressable';
import { RadioGroup } from './radio-group';
import { Switch } from './switch';

const press = (): void => undefined;

/** What draws the sheet gives it the button it stands under. */
const NO_ANCHOR: RefObject<HostInstance | null> = { current: null };

const SORTS = [
  { value: 'opportunity', label: 'Opportunity' },
  { value: 'impact', label: 'Impact' },
  { value: 'ease', label: 'Ease' },
  { value: 'pay', label: 'Pay' },
  { value: 'deadline', label: 'Filing deadline' },
] as const;

const MIN_PAY = ['Any', '$10,000', '$40,000', '$80,000'] as const;

const CHIPS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };

/** The three sections of Explore's filters, with ids of the state they are drawn in. */
function sections(state: string): FilterSheetProps['sections'] {
  const id = `gallery.filter-sheet-${state}`;
  return [
    {
      id: 'sort',
      label: 'Sort by',
      content: (
        <RadioGroup
          label="Sort by"
          labelHidden={true}
          value="opportunity"
          options={SORTS}
          onChange={press}
          testID={`${id}-sort`}
        />
      ),
    },
    {
      id: 'min-pay',
      label: 'Pays at least',
      content: (
        <View style={CHIPS}>
          {MIN_PAY.map((label, index) => (
            <Chip
              key={label}
              label={label}
              size="sm"
              selected={index === 0}
              onPress={press}
              testID={`${id}-min-pay-${String(index)}`}
            />
          ))}
        </View>
      ),
    },
    {
      id: 'fits',
      label: 'Fits around a job',
      content: (
        <Switch value={false} onChange={press} label="Fits around a job" testID={`${id}-fits`} />
      ),
    },
  ];
}

export const STATES = {
  open: {
    open: true,
    onClose: press,
    anchor: NO_ANCHOR,
    title: 'Filters',
    sections: sections('open'),
    applyLabel: 'Show 38 offices',
    onApply: press,
    clearLabel: 'Clear',
    onClear: press,
    testID: 'gallery.filter-sheet-open',
  },
  // Before the count is known the button says what it shows, without a number.
  uncounted: {
    open: true,
    onClose: press,
    anchor: NO_ANCHOR,
    title: 'Filters',
    sections: sections('uncounted'),
    applyLabel: 'Show offices',
    onApply: press,
    clearLabel: 'Clear',
    onClear: press,
    testID: 'gallery.filter-sheet-uncounted',
  },
  closed: {
    open: false,
    onClose: press,
    anchor: NO_ANCHOR,
    title: 'Filters',
    sections: sections('closed'),
    applyLabel: 'Show 38 offices',
    onApply: press,
    clearLabel: 'Clear',
    onClear: press,
    testID: 'gallery.filter-sheet-closed',
  },
} as const satisfies Readonly<Record<string, FilterSheetProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
