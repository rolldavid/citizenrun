import type { JSX } from 'react';

import { SegmentedControl } from '@/ui/components/segmented-control';
import type { RecordLensProps } from '@/ui/present/present-record';

export type { RecordLensProps } from '@/ui/present/present-record';

/**
 * C-RecordLens: the two ways a person's record lists its topics, "Your issues" and "All topics", as
 * one segmented control. It hides the topics that are not the viewer's and does nothing else: it
 * never reorders a topic and never counts one. A choice that is neither of its two is not passed on.
 */
export function RecordLens({
  label,
  value,
  options,
  onChange,
  testID,
}: RecordLensProps): JSX.Element {
  return (
    <SegmentedControl
      label={label}
      value={value}
      options={options}
      onChange={(next) => {
        const chosen = options.find((option) => option.value === next);
        if (chosen !== undefined) {
          onChange(chosen.value);
        }
      }}
      testID={testID}
    />
  );
}
