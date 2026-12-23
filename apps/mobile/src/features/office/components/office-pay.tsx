import type { JSX } from 'react';
import { View } from 'react-native';

import { BigNumber } from '@/ui/components/big-number';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { textScale } from '@/ui/tokens';

import { FactGrid, SOURCES, UNDER, WashFigure, saidWith } from './office-facts';
import type { WashPress } from './office-facts';
import { UnknownLine } from './office-missing';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentPay } from './present-office';

/**
 * Block 5: the pay stated large once, on the wash; then what the office asks and gives as tiles;
 * then the sources the section stands on. At large text the figure steps down a size, as a wash
 * tile's does (C-FactTile), so it stands whole inside its panel on a phone: a figure is never cut.
 * Where only the most the law allows is known, the figure is that as a wash tile, with "up to"
 * before it: never the pay itself (D-317). The figure and every tile with a proof of its own open
 * that proof, and what nobody knows is one line under them. They carry the one caption that says a value is disputed or past its target (D-945).
 */
export function OfficePay({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const theme = useTheme();
  const layout = useBreakpoint();
  const pay = presentPay(data.office, t, ctx, page, data.depth);
  const { figure } = pay;
  const largeText = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  /** What makes the wash panel one target: the name it is read by, with its caption after it. */
  const pressOf = (name: string, caption: string | null, onPress?: () => void): WashPress | null =>
    onPress === undefined
      ? null
      : {
          label: saidWith(name, caption),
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
        <WashFigure caption={caption} press={pressOf(figure.text, caption, figure.onPress)}>
          <Text role="title" testID={figure.testID}>
            {figure.text}
          </Text>
        </WashFigure>
      ) : (
        <WashFigure
          caption={caption}
          press={pressOf(figure.number.accessibilityLabel, caption, figure.onPress)}
        >
          <BigNumber {...figure.number} size={largeText ? 'display' : figure.number.size} />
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
