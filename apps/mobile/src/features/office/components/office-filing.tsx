import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { DeadlineBlock } from '@/ui/components/deadline-block';
import { GroupCard } from '@/ui/components/group-card';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { FactGrid, SOURCES, UNDER } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentFiling } from './present-office';

const PARTY_SEAT: ViewStyle = { gap: space.x2 };
const ABOVE_DEADLINE: ViewStyle = { paddingBottom: space.x3 };
const STEPS: ViewStyle = { marginTop: space.x4 };

/**
 * Block 12: the deadline with its date, its confidence, its source and the caution, said once;
 * then what filing asks as tiles, and the way to the steps. A party seat filled at a caucus or a meeting
 * has the sentence that says so in the deadline's place.
 */
export function OfficeFiling({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const filing = presentFiling(data.office, t, ctx, page, data.depth);
  const { partySeat, primaryBallotLine, deadline, steps } = filing;
  return (
    <View>
      <SectionHeader label={t('office:section.filing')} />
      {partySeat === null ? null : (
        <GroupCard>
          <View style={PARTY_SEAT}>
            <Text role="body">{partySeat.sentence}</Text>
            {partySeat.quote === null ? null : (
              <Text role="caption" tone="secondary" selectable={true}>
                {partySeat.quote}
              </Text>
            )}
            {partySeat.source === null ? null : <SourceLink {...partySeat.source} />}
          </View>
        </GroupCard>
      )}
      {primaryBallotLine === null ? null : (
        <View style={ABOVE_DEADLINE}>
          <Text role="caption" tone="secondary">
            {primaryBallotLine}
          </Text>
        </View>
      )}
      {deadline === null ? null : (
        // Its headline, ring and flag count days: the wrapper is what a journey's screenshot masks.
        <View testID={OFFICE_TEST_IDS.deadlineLive}>
          <DeadlineBlock {...deadline} />
        </View>
      )}
      <View style={UNDER}>
        <FactGrid rows={filing.rows} />
      </View>
      {filing.sources.length === 0 ? null : (
        <View style={SOURCES}>
          {filing.sources.map((source) => (
            <SourceLink key={source.testID} {...source} />
          ))}
        </View>
      )}
      {steps === null ? null : (
        <View style={STEPS}>
          <Button
            variant="secondary"
            label={steps.label}
            trailingIcon="chevronRight"
            fullWidth={true}
            onPress={steps.onPress}
            testID={steps.testID}
          />
        </View>
      )}
    </View>
  );
}
