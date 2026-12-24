import type { JSX } from 'react';
import { View } from 'react-native';

import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';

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
import { UnknownLine } from './office-missing';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentPay } from './present-office';

/**
 * Block 5: the pay on the wash, as large as the page's lead tiles; then what the office asks and
 * gives as tiles; then the sources the section stands on. Where only the most the law allows is known, the figure is that as a wash tile, with "up to"
 * before it: never the pay itself (D-317). The figure and every tile with a proof of its own open
 * that proof, and what nobody knows is one line under them. They carry the one caption that says a
 * value is disputed or past its target (D-945).
 */
export function OfficePay({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const pay = presentPay(data.office, t, ctx, page, data.depth);
  const { figure } = pay;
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
  } else if (figure.kind === 'upTo') {
    stated = (
      <FactTiles>
        <FactTile {...figure.tile} />
      </FactTiles>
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
      <UnknownLine data={data} t={t} section="pay" />
      {pay.sources.length === 0 ? null : (
        <View style={SOURCES}>
          {pay.sources.map((source) => (
            <SourceLink key={source.testID} {...source} />
          ))}
        </View>
      )}
    </View>
  );
}
