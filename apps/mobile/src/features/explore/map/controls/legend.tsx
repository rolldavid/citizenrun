// MAP-legend: what the fills mean. The title names the metric and the issue in plain words and is
// the metric switch; the five steps are drawn with no number, and the steps are stated in the
// panel's accessible name instead (PC7B-16).
import { formatMoney, formatNumber } from '@citizenrun/shared';
import type { Issue, MapMeta, MapThemeTokens, TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Popover } from '@/ui/components/popover';
import { Pressable } from '@/ui/components/pressable';
import { RadioGroup } from '@/ui/components/radio-group';
import { Text } from '@/ui/components/text';
import { useElevation } from '@/ui/elevation';
import { issueShortName } from '@/ui/present/issue-short-name';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, rule, size, space } from '@/ui/tokens';

import { rampFor } from '../expressions';
import type { ColorSlot, MapMetric } from '../layers';

export type LegendProps = {
  /** What the fills show now: the controller's active slot. */
  slot: ColorSlot;
  /** E-REF-01: the name an issue is stored with, for an id this build has no short name for. */
  issues: readonly Issue[];
  /** E-TILE-05's thresholds, read out in the accessible name. */
  legend: MapMeta['legend'];
  tokens: MapThemeTokens;
  compact?: boolean;
  disabled: boolean;
  onMetricChange: (metric: MapMetric) => void;
};

const METRICS: readonly MapMetric[] = ['opportunity', 'ease', 'pay', 'deadline'];
const STEP_GAP = space.x1 - rule.hairline;

const PANEL: ViewStyle = {
  alignSelf: 'flex-start',
  maxWidth: '100%',
  minWidth: mapStyle.legendMinWidth,
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
  borderRadius: radius.row,
};
const TITLE: ViewStyle = {
  minHeight: size.target,
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
};
const TITLE_WORDS: ViewStyle = { flexShrink: 1 };
const STEPS: ViewStyle = { flexDirection: 'row', gap: STEP_GAP, height: mapStyle.legendBar };
const STEP: ViewStyle = { flexGrow: 1, flexBasis: 0, borderRadius: radius.full };
const ENDS: ViewStyle = {
  flexDirection: 'row',
  justifyContent: 'space-between',
  marginTop: space.x1,
};
const NO_DATA: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  marginTop: space.x2,
};
const SWATCH: ViewStyle = {
  height: mapStyle.legendBar,
  borderRadius: radius.full,
  borderWidth: mapStyle.noDataLine,
};

function isMetric(value: string): value is MapMetric {
  return (METRICS as readonly string[]).includes(value);
}

/** One literal call per metric, so the catalog check reads every key. */
function metricName(metric: MapMetric, t: TFunction): string {
  switch (metric) {
    case 'opportunity':
      return t('explore:map.metricOpportunity');
    case 'ease':
      return t('explore:map.metricEase');
    case 'pay':
      return t('explore:map.metricPay');
    case 'deadline':
      return t('explore:map.metricDeadline');
  }
}

/** The title: the metric and whose issues, one whole sentence per case. */
export function legendTitle(slot: ColorSlot, issues: readonly Issue[], t: TFunction): string {
  const { mode, metric } = slot;
  if (mode.kind === 'issue') {
    const issue =
      issueShortName(mode.issueId, t) ??
      issues.find((each) => each.id === mode.issueId)?.name ??
      null;
    // An issue with no name anywhere: the metric alone, never a made-up name.
    if (issue === null) return metricName(metric, t);
    switch (metric) {
      case 'opportunity':
        return t('explore:map.legendOpportunity', { issue });
      case 'ease':
        return t('explore:map.legendEase', { issue });
      case 'pay':
        return t('explore:map.legendPay', { issue });
      case 'deadline':
        return t('explore:map.legendDeadline', { issue });
    }
  }
  if (mode.kind === 'mine') {
    switch (metric) {
      case 'opportunity':
        return t('explore:map.legendOpportunityMine');
      case 'ease':
        return t('explore:map.legendEaseMine');
      case 'pay':
        return t('explore:map.legendPayMine');
      case 'deadline':
        return t('explore:map.legendDeadlineMine');
    }
  }
  switch (metric) {
    case 'opportunity':
      return t('explore:map.legendOpportunityAll');
    case 'ease':
      return t('explore:map.legendEaseAll');
    case 'pay':
      return t('explore:map.legendPayAll');
    case 'deadline':
      return t('explore:map.legendDeadlineAll');
  }
}

/** The five steps in words, from E-TILE-05's thresholds: the only place the legend states a number. */
export function legendSteps(
  metric: MapMetric,
  legend: MapMeta['legend'],
  locale: string,
  t: TFunction,
): string {
  switch (metric) {
    case 'opportunity':
      return t('explore:map.legendStepsOpportunity', {
        a: formatNumber(legend.opportunity[0], locale),
        d: formatNumber(legend.opportunity[3], locale),
      });
    case 'ease':
      return t('explore:map.legendStepsEase', {
        a: formatNumber(legend.ease[0], locale),
        d: formatNumber(legend.ease[3], locale),
      });
    case 'pay':
      return t('explore:map.legendStepsPay', {
        b: formatMoney(legend.payBandsCents[1], locale),
        c: formatMoney(legend.payBandsCents[2], locale),
        d: formatMoney(legend.payBandsCents[3], locale),
      });
    case 'deadline':
      return t('explore:map.legendStepsDeadline', {
        a: formatNumber(legend.deadlineDays[0], locale),
        d: formatNumber(legend.deadlineDays[3], locale),
      });
  }
}

export function Legend({
  slot,
  issues,
  legend,
  tokens,
  compact = false,
  disabled,
  onMetricChange,
}: LegendProps): JSX.Element {
  const theme = useTheme();
  const lift = useElevation('overlay');
  const translation = useTranslation(['explore', 'common']);
  // The presenters take the catalog-wide function; the catalog check reads every key they use.
  const t = translation.t as unknown as TFunction;
  const locale = translation.i18n.language;
  const titleRef = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  // One step's width as laid out, which the no-data swatch takes; an icon's width until then.
  const [stepWidth, setStepWidth] = useState<number>(size.icon.standard);

  const title = legendTitle(slot, issues, t);
  const steps = legendSteps(slot.metric, legend, locale, t);
  const deadline = slot.metric === 'deadline';
  const ramp = rampFor(slot.mode, tokens);
  const menuLabel = t('explore:map.metricMenuLabel');

  const scale = (
    <>
      <View style={STEPS}>
        {ramp.map((fill, step) => (
          <View
            // The five steps never change place.
            key={String(step)}
            testID={`explore.map-legend-step-${String(step)}`}
            style={[STEP, { backgroundColor: fill }]}
            {...(step === 0
              ? {
                  onLayout: (event) => {
                    setStepWidth(event.nativeEvent.layout.width);
                  },
                }
              : {})}
          />
        ))}
      </View>
      <View style={ENDS}>
        <Text role="meta" tone="secondary">
          {deadline ? t('explore:map.legendLater') : t('explore:map.legendLess')}
        </Text>
        <Text role="meta" tone="secondary">
          {deadline ? t('explore:map.legendSooner') : t('explore:map.legendMore')}
        </Text>
      </View>
      <View style={NO_DATA}>
        <View
          testID="explore.map-legend-no-data"
          style={[
            SWATCH,
            { width: stepWidth, backgroundColor: tokens.noData, borderColor: tokens.noDataLine },
          ]}
        />
        <Text role="meta" tone="secondary">
          {deadline ? t('explore:map.legendNoDate') : t('common:notKnownYet')}
        </Text>
      </View>
    </>
  );

  return (
    <View
      role="group"
      aria-label={`${title} ${steps}`}
      testID="explore.map-legend"
      style={[
        PANEL,
        compact ? { minWidth: 0, paddingVertical: 0 } : null,
        { backgroundColor: theme.color.surface },
        lift,
      ]}
    >
      <Pressable
        ref={titleRef}
        role="button"
        label={title}
        state={{ expanded: open }}
        disabled={disabled}
        feedback="none"
        radius={radius.small}
        testID="explore.map-legend-title"
        onPress={() => {
          setOpen(true);
        }}
      >
        <View style={TITLE}>
          <View style={TITLE_WORDS}>
            <Text role="label" tone={disabled ? 'disabled' : 'primary'}>
              {compact ? metricName(slot.metric, t) : title}
            </Text>
          </View>
          <Icon name="chevronDown" size="small" tone={disabled ? 'disabled' : 'primary'} />
        </View>
      </Pressable>
      {compact ? null : scale}
      <Popover
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        anchor={titleRef}
        placement="above-start"
        label={menuLabel}
        testID="explore.map-metric-menu"
      >
        {compact ? (
          <View style={{ padding: space.x3 }}>
            <View style={{ marginBottom: space.x2 }}>
              <Text role="label">{title}</Text>
            </View>
            {scale}
          </View>
        ) : null}
        <RadioGroup
          label={menuLabel}
          value={slot.metric}
          options={METRICS.map((metric) => ({ value: metric, label: metricName(metric, t) }))}
          onChange={(value) => {
            setOpen(false);
            if (isMetric(value)) onMetricChange(value);
          }}
          testID="explore.map-metric"
        />
      </Popover>
    </View>
  );
}
