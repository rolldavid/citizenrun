import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { KeyGroup } from './key-group';
import { Radio } from './radio';
import { useRadioKeys } from './radio-keys';
import { Text } from './text';

export type RadioGroupProps = {
  label: string;
  /** Keeps the label as the group's name and drops it from the layout. */
  labelHidden?: boolean;
  /** Null while nothing is chosen. */
  value: string | null;
  options: readonly { value: string; label: string; helper?: string }[];
  onChange: (value: string) => void;
  testID: string;
};

const LABEL: ViewStyle = { marginBottom: space.x2 };

/**
 * C-RadioGroup: one choice from a short list, as C-Radio rows split by soft rules. The group is one
 * stop in the Tab order: only the chosen option, or the first while nothing is chosen, takes the
 * Tab key, and the arrow keys move the choice and the focus with it, round from each end to the
 * other. Nothing is chosen for the person.
 */
export function RadioGroup({
  label,
  labelHidden = false,
  value,
  options,
  onChange,
  testID,
}: RadioGroupProps): JSX.Element {
  const keys = useRadioKeys(
    options.map((option) => option.value),
    value,
    onChange,
  );

  return (
    <KeyGroup
      role="radiogroup"
      accessibilityLabel={label}
      testID={testID}
      onKeyDown={keys.onKeyDown}
    >
      {labelHidden ? null : (
        <View style={LABEL}>
          <Text role="label">{label}</Text>
        </View>
      )}
      {options.map((option, index) => (
        <Fragment key={option.value}>
          <Radio
            ref={keys.refOf(index)}
            selected={option.value === value}
            label={option.label}
            focusable={index === keys.stop}
            testID={`${testID}-${option.value}`}
            onSelect={() => {
              if (option.value !== value) {
                onChange(option.value);
              }
            }}
            {...(option.helper === undefined ? {} : { helper: option.helper })}
          />
        </Fragment>
      ))}
    </KeyGroup>
  );
}
