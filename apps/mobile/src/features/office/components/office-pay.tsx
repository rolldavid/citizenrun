import { sentOrNull } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import { Disclosure } from '@/ui/components/disclosure';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { LatePart } from './late-part';
import {
  FactGrid,
  SOURCES,
  UNDER,
  WashFigure,
  WashValue,
  saidWith,
  washName,
} from './office-facts';
import type { WashPress } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentPay } from './present-office';

/** The table of earlier years, which is loaded when it is opened. */
const payYears = onDemand(() => import('./office-pay-years'));

// The law's words start where the tile's words do.
const LAW: ViewStyle = {
  marginTop: space.x2,
  paddingHorizontal: space.x3 + space.pip,
  gap: space.x1,
};

/**
 * Block 5: what the office asks and gives as tiles, then the one row for the sources the section
 * stands on. The pay is the page's first tile and is not said again; where no tile says it, it is
 * here on the wash, as large as one. Where only the most the law allows is known, that figure is
 * said with "up to" before it: never as the pay itself (D-317). Where only the least is, it stands
 * here with "at least" and the law's own words under it (D-1111). The figure and every tile with a
 * proof of its own open that proof. They carry the one caption that says a value is disputed or past
 * its target (D-945). The pay of the years a source states is behind a control, last.
 */
export function OfficePay({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const yearsOpener = useRef<ViewInstance>(null);
  const pay = presentPay(data.office, t, ctx, page, data.depth, data.sections.lead);
  const { figure } = pay;
  const years = sentOrNull(data.office.payYears) ?? [];
  /** What makes the wash panel one target: the name it is read by. */
  const pressOf = (label: string, onPress?: () => void): WashPress | null =>
    onPress === undefined
      ? null
      : {
          label,
          hint: t('common:proof.hint'),
          onPress,
          testID: `${OFFICE_TEST_IDS.proofOpen}-pay`,
        };
  let stated: JSX.Element | null = null;
  if (figure === null) {
    stated = null;
  } else if (figure.kind === 'limit') {
    stated = (
      <>
        <FactTiles>
          <FactTile {...figure.tile} />
        </FactTiles>
        {figure.law === null ? null : (
          <View style={LAW} testID={OFFICE_TEST_IDS.payLaw}>
            <Text role="meta" tone="secondary">
              {t('office:pay.lawSays')}
            </Text>
            <Text role="caption" tone="secondary" selectable={true}>
              {t('common:ui.sources.quote', { quote: figure.law })}
            </Text>
          </View>
        )}
      </>
    );
  } else {
    const caption = figure.mark?.text ?? null;
    stated =
      figure.kind === 'unpaid' ? (
        <WashFigure
          caption={caption}
          press={pressOf(saidWith(figure.text, caption), figure.onPress)}
        >
          <Text role="title" testID={figure.testID}>
            {figure.text}
          </Text>
        </WashFigure>
      ) : (
        <WashFigure
          // One caption: the period, or how the value stands, and then the period is over it.
          label={caption === null ? t('office:pay.label') : figure.number.label}
          caption={caption ?? figure.number.label}
          press={pressOf(
            caption === null
              ? saidWith(
                  washName(t('office:pay.label'), figure.number.value, null, t),
                  figure.number.label,
                )
              : washName(
                  saidWith(t('office:pay.label'), figure.number.label),
                  figure.number.value,
                  caption,
                  t,
                ),
            figure.onPress,
          )}
        >
          <WashValue value={figure.number.value} testID={figure.number.testID} />
        </WashFigure>
      );
  }
  return (
    <View>
      <SectionHeader label={t('office:section.pay')} />
      {stated}
      {pay.rows.length === 0 ? null : (
        <View style={stated === null ? null : UNDER}>
          <FactGrid rows={pay.rows} />
        </View>
      )}
      {pay.sources.length === 0 ? null : (
        <View style={SOURCES}>
          {pay.sources.map((source) => (
            <SourceLink key={source.testID} {...source} />
          ))}
        </View>
      )}
      {years.length === 0 ? null : (
        <View style={stated === null && pay.rows.length === 0 ? null : UNDER}>
          <Disclosure
            icon="clock"
            labels={{ open: t('office:pay.years.open'), close: t('office:pay.years.close') }}
            controlRef={yearsOpener}
            testID={OFFICE_TEST_IDS.payYears}
          >
            <LatePart source={payYears} opener={yearsOpener} testID={OFFICE_TEST_IDS.payYears}>
              {({ OfficePayYears }) => <OfficePayYears years={years} t={t} ctx={ctx} />}
            </LatePart>
          </Disclosure>
        </View>
      )}
    </View>
  );
}
