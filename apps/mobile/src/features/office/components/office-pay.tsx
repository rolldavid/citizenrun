import type { JSX } from 'react';
import { View } from 'react-native';

import { BigNumber } from '@/ui/components/big-number';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { textScale } from '@/ui/tokens';

import { FactGrid, SOURCES, UNDER, WashFigure } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { presentPay } from './present-office';

/**
 * Block 5: the pay stated large once, on the wash; then what the office asks and gives as tiles;
 * then the sources the section stands on. At large text the figure steps down a size, as a wash
 * tile's does (C-FactTile), so it stands whole inside its panel on a phone: a figure is never cut.
 */
export function OfficePay({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const theme = useTheme();
  const layout = useBreakpoint();
  const pay = presentPay(data.office, t, ctx, page);
  const largeText = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  return (
    <View>
      <SectionHeader label={t('office:section.pay')} />
      <WashFigure>
        {pay.figure.kind === 'unpaid' ? (
          <Text role="title" testID={pay.figure.testID}>
            {pay.figure.text}
          </Text>
        ) : (
          <BigNumber {...pay.figure.number} size={largeText ? 'display' : pay.figure.number.size} />
        )}
      </WashFigure>
      <View style={UNDER}>
        <FactGrid rows={pay.rows} />
      </View>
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
