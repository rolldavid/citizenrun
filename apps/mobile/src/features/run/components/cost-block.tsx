import { formatMoney } from '@citizenrun/shared';
import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Disclosure } from '@/ui/components/disclosure';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { GroupCard } from '@/ui/components/group-card';
import { Rule } from '@/ui/components/rule';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import type { DisplayValue } from '@/ui/display-value';
import { sourceLine } from '@/ui/present';
import { space } from '@/ui/tokens';

import { assumptionSentence, feeValue } from './present-run-plan';
import { SOURCE, UNDER } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

type CostBlockProps = BlockProps & {
  /** Opens the sources of the filing fee. */
  onOpenFeeSources: () => void;
};

const LEAD: ViewStyle = { paddingBottom: space.x1 };
const ASSUMPTION: ViewStyle = { paddingVertical: space.x3 };
const CITATION: ViewStyle = { marginTop: space.x1 };

/**
 * Block 11: what the run costs. The fee with its source; the campaign's time and cost, both
 * estimates and both said with "about"; what the estimate assumes; then what the law adds.
 */
export function CostBlock({ data, t, ctx, onOpenFeeSources }: CostBlockProps): JSX.Element {
  const { plan } = data;
  const { effort, notarizationCents, requiredAdsCents, campaignFundsChildcare } = plan.costToRun;
  const money = (cents: number): string => formatMoney(cents, ctx.locale);
  // The campaign's time and cost are worked out, not read from a source.
  const estimate = (text: string | null): DisplayValue => ({ text, about: text !== null });
  const facts: { key: string; label: string; value: DisplayValue }[] = [
    { key: 'fee', label: t('run:cost.fee'), value: feeValue(plan.fee, t, ctx) },
    {
      key: 'time',
      label: t('run:cost.time'),
      value: estimate(effort === null ? null : t('run:cost.hours', { count: effort.hours })),
    },
    {
      key: 'estimate',
      label: t('run:cost.estimate'),
      value: estimate(effort === null ? null : money(effort.costCents)),
    },
  ];
  if (notarizationCents !== null) {
    facts.push({
      key: 'notarization',
      label: t('run:cost.notarization'),
      value: { text: money(notarizationCents), about: false },
    });
  }
  if (requiredAdsCents !== null) {
    facts.push({
      key: 'notices',
      label: t('run:cost.notices'),
      value: { text: money(requiredAdsCents), about: false },
    });
  }
  const assumptions = (effort?.assumptions ?? [])
    .map((entry) => ({ key: entry.key, text: assumptionSentence(entry, t, ctx) }))
    .filter((entry): entry is { key: string; text: string } => entry.text !== null);

  return (
    <View>
      <SectionHeader label={t('run:section.cost')} />
      <FactTiles>
        {facts.map((fact) => (
          <FactTile
            key={fact.key}
            label={fact.label}
            value={fact.value}
            valueRole="heading"
            line={null}
            testID={`run.cost-${fact.key}`}
          />
        ))}
      </FactTiles>
      {plan.fee.meta === null ? null : (
        <View style={SOURCE}>
          <SourceLink
            confidence={plan.fee.meta.confidence}
            text={sourceLine(plan.fee.meta, t, ctx)}
            onPress={onOpenFeeSources}
            testID="run.fee-source"
          />
        </View>
      )}
      {assumptions.length === 0 ? null : (
        <View style={UNDER}>
          <Disclosure
            icon="clock"
            testID="run.estimate-details"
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
              {assumptions.map((assumption, index) => (
                <Fragment key={assumption.key}>
                  {index === 0 ? null : <Rule variant="soft" />}
                  <View style={ASSUMPTION}>
                    <Text role="body">{assumption.text}</Text>
                  </View>
                </Fragment>
              ))}
            </GroupCard>
          </Disclosure>
        </View>
      )}
      {campaignFundsChildcare === null ? null : (
        <View style={UNDER}>
          <GroupCard>
            <Text role="body">
              {campaignFundsChildcare.allowed
                ? t('run:cost.childcare.allowed')
                : t('run:cost.childcare.notAllowed')}
            </Text>
            <View style={CITATION}>
              <Text role="meta" tone="secondary" selectable={true}>
                {campaignFundsChildcare.citation}
              </Text>
            </View>
          </GroupCard>
        </View>
      )}
    </View>
  );
}
