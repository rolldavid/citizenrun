import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { DeadlineBlock } from '@/ui/components/deadline-block';
import { FactRow, WordSpace } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { presentElectionOffice } from '@/ui/present/present-election-office';
import { space } from '@/ui/tokens';

import { FoldControl, useFold } from './fold';
import { OfficeElectionOffice } from './office-election-office';
import { FactGrid, SOURCES, UNDER } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentFiling, presentRun } from './present-office';

const PARTY_SEAT: ViewStyle = { gap: space.x2 };
const ABOVE_DEADLINE: ViewStyle = { paddingBottom: space.x3 };
const STEPS: ViewStyle = { marginTop: space.x3, gap: space.x2 };
const NEXT_STEP: ViewStyle = { gap: space.x1 };
const AFTER: ViewStyle = { marginTop: space.x6 };
// Whom to ask, and the way to every step: under the words of the card they belong to.
const ASK: ViewStyle = { marginTop: space.x3 };
// The rows of a card have room of their own over and under their words: the card gives it back.
const REPORTS: ViewStyle = { marginVertical: -space.x2 };
/** The reports the list opens with. */
const FIRST_REPORTS = 3;
// The caption of a report whose sources differ, under its row.
const MARK: ViewStyle = { paddingBottom: space.x2 };

/**
 * Block 12, "Filing": the deadline with its date, its confidence, its source, the caution and the
 * office to confirm it with, on one card; where the date is not known, a card that says so with the
 * same office to ask. Then what filing asks as tiles and the one row for their sources; then the
 * next step onto the ballot, the way to every step and the state's own page on where to vote; then the
 * reports a candidate files after filing, each with the day it is due and its source (D-945), the
 * first of them until the rest are asked for. A party seat filled at a caucus or a meeting has the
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
  const stepsButton =
    steps === null ? null : (
      <Button
        variant="secondary"
        label={steps.label}
        trailingIcon="chevronRight"
        fullWidth={true}
        onPress={steps.onPress}
        testID={steps.testID}
      />
    );
  const reports = useFold(afterFiling?.rows.length ?? 0, FIRST_REPORTS);
  const notKnown = data.sections.byId.filing.missing.includes('filingDeadline');
  const electionOffice =
    presentElectionOffice(data.office.electionOffice, t, ctx) === null ? null : (
      <OfficeElectionOffice data={data} t={t} ctx={ctx} />
    );
  // The deadline, what stands in its place, or whom to ask: the tiles stand under it.
  const hasLead = partySeat !== null || deadline !== null || notKnown || electionOffice !== null;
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
          <DeadlineBlock {...deadline} office={electionOffice} />
        </View>
      )}
      {notKnown ? (
        <GroupCard>
          <View testID={OFFICE_TEST_IDS.deadlineNotKnown}>
            <Text role="label">{t('office:field.filingDeadline')}</Text>
            <WordSpace />
            <Text role="caption" tone="secondary">
              {t('office:missing.tag')}
            </Text>
          </View>
          {electionOffice === null ? null : <View style={ASK}>{electionOffice}</View>}
        </GroupCard>
      ) : deadline === null && partySeat === null && electionOffice !== null ? (
        <GroupCard>{electionOffice}</GroupCard>
      ) : null}
      {filing.rows.length === 0 ? null : (
        <View style={hasLead ? UNDER : null}>
          <FactGrid rows={filing.rows} />
        </View>
      )}
      {filing.sources.map((source) => (
        <View key={source.testID} style={SOURCES}>
          <SourceLink {...source} />
        </View>
      ))}
      {nextStep === null && steps === null && filing.whereToVote === null ? null : (
        <View style={STEPS}>
          {nextStep === null ? (
            stepsButton
          ) : (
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
              {stepsButton === null ? null : <View style={ASK}>{stepsButton}</View>}
            </GroupCard>
          )}
          {filing.whereToVote === null ? null : (
            <Button
              variant="secondary"
              label={filing.whereToVote.label}
              trailingIcon="external"
              fullWidth={true}
              href={filing.whereToVote.href}
              external={true}
              testID={OFFICE_TEST_IDS.whereToVote}
            />
          )}
        </View>
      )}
      {afterFiling === null ? null : (
        <View style={AFTER} testID={OFFICE_TEST_IDS.afterFiling}>
          <SectionHeader label={afterFiling.head} level={3} />
          <GroupCard>
            {afterFiling.none === null ? (
              <View style={REPORTS}>
                {afterFiling.rows
                  .slice(0, reports.shown)
                  .map(({ key, mark, proof: _proof, ...row }) => (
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
              </View>
            ) : (
              <Text role="body">{afterFiling.none}</Text>
            )}
          </GroupCard>
          <FoldControl
            fold={reports}
            total={formatNumber(afterFiling.rows.length, ctx.locale)}
            t={t}
            testID={OFFICE_TEST_IDS.afterFilingShowAll}
          />
        </View>
      )}
    </View>
  );
}
