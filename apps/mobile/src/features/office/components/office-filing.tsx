import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { DeadlineBlock } from '@/ui/components/deadline-block';
import { FactRow } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { Link } from '@/ui/components/link';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { OfficeElectionOffice } from './office-election-office';
import { FactGrid, SOURCES, UNDER } from './office-facts';
import { UnknownLine } from './office-missing';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentFiling, presentRun } from './present-office';

const PARTY_SEAT: ViewStyle = { gap: space.x2 };
const ABOVE_DEADLINE: ViewStyle = { paddingBottom: space.x3 };
const STEPS: ViewStyle = { marginTop: space.x4 };
const NEXT_STEP: ViewStyle = { gap: space.x1 };
const AFTER: ViewStyle = { marginTop: space.x6 };
// The caption of a report whose sources differ, under its row.
const MARK: ViewStyle = { paddingBottom: space.x2 };

// One quiet line under the tiles, the whole row its target.
const VOTE_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const VOTE_LINE = { role: 'label' } as const;

/**
 * Block 12, "Filing": the deadline with its date, its confidence, its source and the caution,
 * said once; then what filing asks as tiles, and the state's own page on where to vote; then the next step onto the ballot and the way to
 * every step, where the steps are sent; then the reports a candidate files after filing, each with
 * the day it is due and its source (D-945). A party seat filled at a caucus or a meeting has the
 * sentence that says so in the deadline's place.
 */
export function OfficeFiling({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const filing = presentFiling(data.office, t, ctx, page, data.depth);
  const run = presentRun(data.run, data.office, t, ctx, page);
  const { partySeat, primaryBallotLine, deadline } = filing;
  const { nextStep, afterFiling } = run;
  // With every step sent, the button counts them; else it stays the way to the filing tracks.
  const steps = run.allSteps ?? filing.steps;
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
      {deadline === null ? null : <OfficeElectionOffice data={data} t={t} ctx={ctx} />}
      {filing.rows.length === 0 ? null : (
        <View style={deadline === null && partySeat === null ? null : UNDER}>
          <FactGrid rows={filing.rows} />
        </View>
      )}
      {filing.whereToVote === null ? null : (
        <Link
          href={filing.whereToVote.href}
          external={true}
          line={VOTE_LINE}
          row={VOTE_ROW}
          testID={OFFICE_TEST_IDS.whereToVote}
        >
          {filing.whereToVote.label}
        </Link>
      )}
      <UnknownLine data={data} t={t} section="filing" />
      {deadline === null && partySeat === null ? (
        <OfficeElectionOffice data={data} t={t} ctx={ctx} />
      ) : null}
      {filing.sources.length === 0 ? null : (
        <View style={SOURCES}>
          {filing.sources.map((source) => (
            <SourceLink key={source.testID} {...source} />
          ))}
        </View>
      )}
      {nextStep === null ? null : (
        <View style={STEPS}>
          <GroupCard>
            <View style={NEXT_STEP} testID={OFFICE_TEST_IDS.runNextStep}>
              <Text role="eyebrow" tone="secondary">
                {nextStep.head}
              </Text>
              <Text role="label">{nextStep.step.title}</Text>
              {nextStep.step.due === null ? null : (
                <Text role="caption" tone="secondary">
                  {nextStep.step.due}
                </Text>
              )}
            </View>
          </GroupCard>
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
      {afterFiling === null ? null : (
        <View style={AFTER} testID={OFFICE_TEST_IDS.afterFiling}>
          <SectionHeader label={afterFiling.head} level={3} />
          {afterFiling.none === null ? (
            <GroupCard>
              {afterFiling.rows.map(({ key, mark, proof: _proof, ...row }) => (
                <View key={key}>
                  <FactRow {...row} />
                  {mark == null ? null : (
                    <View style={MARK}>
                      <Text role="caption" tone="secondary">
                        {mark.text}
                      </Text>
                    </View>
                  )}
                </View>
              ))}
            </GroupCard>
          ) : (
            <Text role="body">{afterFiling.none}</Text>
          )}
        </View>
      )}
    </View>
  );
}
