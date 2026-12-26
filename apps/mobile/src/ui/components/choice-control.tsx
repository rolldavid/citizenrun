import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { playHaptic } from '@/ui/haptic';
import { size, space } from '@/ui/tokens';

import { SegmentedControl } from './segmented-control';
import { Select } from './select';

/** The most choices shown side by side. */
const MOST_CELLS = 4;
const CONTROL_LABEL_MAX = 14; // 06a C-SegmentedControl

const CONTROL: ViewStyle = { marginTop: space.x3, alignItems: 'flex-start' };
const SELECT: ViewStyle = { alignSelf: 'stretch', maxWidth: size.rightColumn };

/**
 * One choice of a few periods or places: cells side by side for two to four short names, and a list
 * for one, for more or for longer ones.
 */
export function ChoiceControl({
  label,
  value,
  options,
  wrapValue = false,
  onChange,
  testID,
}: {
  label: string;
  /** Null while nothing is chosen. */
  value: string | null;
  options: readonly { value: string; label: string }[];
  /** A list's chosen name may run to several lines. */
  wrapValue?: boolean;
  onChange: (value: string) => void;
  testID: string;
}): JSX.Element {
  const cells =
    options.length >= 2 &&
    options.length <= MOST_CELLS &&
    options.every((option) => option.label.length <= CONTROL_LABEL_MAX);
  return (
    <View style={CONTROL}>
      {cells ? (
        <SegmentedControl
          label={label}
          value={value ?? ''}
          options={options}
          onChange={onChange}
          testID={testID}
        />
      ) : (
        <View style={SELECT}>
          <Select
            label={label}
            value={value}
            options={options}
            {...(wrapValue ? { wrapValue } : {})}
            placeholder={label}
            onChange={(chosen) => {
              // The cells play this themselves; a list does not.
              playHaptic('selection');
              onChange(chosen);
            }}
            testID={testID}
          />
        </View>
      )}
    </View>
  );
}
