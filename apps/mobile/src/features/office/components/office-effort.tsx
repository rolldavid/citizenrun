import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { GroupCard } from '@/ui/components/group-card';
import { Meter } from '@/ui/components/meter';
import { MeterInputs } from '@/ui/components/meter-inputs';
import { Disclosure } from '@/ui/components/disclosure';
import { Rule } from '@/ui/components/rule';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { FactGrid, UNDER } from './office-facts';
import type { OfficePanel, OfficePanels } from './office-panels';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentEasePhrase, presentImpactPhrase, presentPageSources } from './present-office';
import type { Fact } from './present-office';
import { presentEaseInputs, presentEffort, presentImpactInputs } from './present-office-scores';

export type OfficeEffortProps = OfficeBlockProps & {
  /** Which panels are open; the page holds it, so the deal and the action card can open one. */
  panels: OfficePanels;
  onTogglePanel: (panel: OfficePanel) => void;
};

// The two meters, each a card of its own, one under the other.
const METERS: ViewStyle = { gap: space.x3 };
// The inputs of an open meter: a card close under the meter's own.
const PANEL: ViewStyle = { marginTop: space.x2 };
const ASSUMPTION: ViewStyle = { paddingVertical: space.x3 };
const LEAD: ViewStyle = { paddingBottom: space.x1 };

/**
 * Block 13: how hard the office is to win and how much it moves, each as a page meter that opens
 * what its score was worked out from, on a card close under it; then the campaign's time and cost, both estimates, and what
 * the estimate assumes, one sentence each.
 */
export function OfficeEffort({
  data,
  t,
  ctx,
  panels,
  onTogglePanel,
}: OfficeEffortProps): JSX.Element {
  const page = useOfficeSheets();
  const { office } = data;
  const effort = presentEffort(office, t, ctx);
  const openPageSources = (): void => {
    page.openSources(t('office:sources.title'), presentPageSources(office, t, ctx));
  };
  const facts: Fact[] = [
    {
      key: 'effortHours',
      label: t('office:effort.campaignTime'),
      value: effort.hours,
      testID: `${OFFICE_TEST_IDS.field}-effortHours`,
    },
    {
      key: 'effortCostCents',
      label: t('office:effort.estimatedCost'),
      value: effort.cost,
      testID: `${OFFICE_TEST_IDS.field}-effortCostCents`,
    },
  ];
  return (
    <View>
      <SectionHeader label={t('office:section.effort')} />
      <View style={METERS}>
        <View>
          <Meter
            form="page"
            name={t('office:meter.easeName')}
            score={office.ease}
            phrase={presentEasePhrase(office, t)}
            expanded={panels.ease}
            onPress={() => {
              onTogglePanel('ease');
            }}
            itemKey={`office:${office.id}:ease`}
            testID={OFFICE_TEST_IDS.meterEase}
          />
          {panels.ease ? (
            <View style={PANEL}>
              <GroupCard>
                <MeterInputs
                  inputs={presentEaseInputs(office, t, ctx)}
                  sourceLink={{
                    confidence: office.easeConfidence,
                    text: t('office:meter.sourcesLink'),
                    onPress: openPageSources,
                    testID: OFFICE_TEST_IDS.easeInputsSources,
                  }}
                  testID={OFFICE_TEST_IDS.easeInputs}
                />
              </GroupCard>
            </View>
          ) : null}
        </View>
        <View>
          <Meter
            form="page"
            name={t('office:meter.impactName')}
            score={office.impact}
            phrase={presentImpactPhrase(office, t)}
            expanded={panels.impact}
            onPress={() => {
              onTogglePanel('impact');
            }}
            itemKey={`office:${office.id}:impact`}
            testID={OFFICE_TEST_IDS.meterImpact}
          />
          {panels.impact ? (
            <View style={PANEL}>
              <GroupCard>
                <MeterInputs
                  inputs={presentImpactInputs(office, data.issues, t, ctx)}
                  sourceLink={{
                    confidence: null,
                    text: t('office:meter.sourcesLink'),
                    onPress: openPageSources,
                    testID: OFFICE_TEST_IDS.impactInputsSources,
                  }}
                  testID={OFFICE_TEST_IDS.impactInputs}
                />
              </GroupCard>
            </View>
          ) : null}
        </View>
      </View>
      <View style={UNDER}>
        <FactGrid rows={facts} />
      </View>
      {effort.assumptions.length === 0 ? null : (
        <View style={UNDER}>
          <Disclosure
            icon="clock"
            testID="office.estimate-details"
            labels={{
              open: t('office:effort.showEstimate'),
              close: t('office:effort.hideEstimate'),
            }}
          >
            <GroupCard>
              <View style={LEAD}>
                <Text role="caption" tone="secondary">
                  {t('office:effort.assumptionsLead')}
                </Text>
              </View>
              {effort.assumptions.map((assumption, index) => (
                <Fragment key={assumption.key}>
                  {index === 0 ? null : <Rule variant="soft" />}
                  <View style={ASSUMPTION}>
                    <Text
                      role="body"
                      testID={`${OFFICE_TEST_IDS.effortAssumption}-${assumption.key}`}
                    >
                      {assumption.text}
                    </Text>
                  </View>
                </Fragment>
              ))}
            </GroupCard>
          </Disclosure>
        </View>
      )}
    </View>
  );
}
