import type { JSX } from 'react';
import { View } from 'react-native';

import { GroupCard } from '@/ui/components/group-card';
import { RadioGroup } from '@/ui/components/radio-group';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';

import { ballotLineOptionValue, lineLabel } from './present-run-plan';
import { UNDER } from './run-plan-parts';
import type { BlockProps, WriteState } from './run-plan-parts';

/**
 * Block 3: the ballot line, where the office has more than one. The choice is private: it is drawn
 * here and in a form's party field, and nowhere else. The group has no disabled form, so while the
 * plan cannot be changed its look stays and a choice does nothing; the notice at the top says why.
 */
export function BallotLineBlock({ data, t, writable }: BlockProps & WriteState): JSX.Element {
  const { plan } = data;
  const options = plan.ballotLineOptions.map((option) => ({
    line: option.line,
    value: ballotLineOptionValue(option.line),
    label: lineLabel(option.line, t),
    ...(option.available ? {} : { helper: t('run:line.unavailable') }),
  }));
  const chosen = options.find((option) => option.line === plan.ballotLine);
  return (
    <View>
      <SectionHeader label={t('run:section.line')} />
      <GroupCard>
        <RadioGroup
          label={t('run:line.label')}
          labelHidden={true}
          value={chosen?.value ?? null}
          options={options.map(({ value, label, helper }) => ({
            value,
            label,
            ...(helper === undefined ? {} : { helper }),
          }))}
          onChange={(value) => {
            // The line is found by matching the options, never by parsing the value.
            const option = options.find((each) => each.value === value);
            if (writable && option !== undefined) {
              data.onChooseBallotLine(option.line);
            }
          }}
          testID="run.ballot-line"
        />
        <View style={UNDER}>
          <Text role="caption" tone="secondary">
            {t('run:line.private')}
          </Text>
        </View>
      </GroupCard>
    </View>
  );
}
