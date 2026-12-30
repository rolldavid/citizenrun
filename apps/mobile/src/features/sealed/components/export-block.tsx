import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { OwnExport } from '../view-models/sealed.types';

import { useSealedT } from './use-sealed-t';

const BLOCK: ViewStyle = { gap: space.x3 };
const BUTTON: ViewStyle = { alignItems: 'flex-start' };
const WHOLE = 100;

/** The private messages of an export, which only a device can write into a file. */
export function ExportBlock({ vm }: { vm: OwnExport }): JSX.Element {
  const { t, locale } = useSealedT();
  const { state } = vm;
  return (
    <View style={BLOCK} testID="sealed.export">
      <SectionHeader label={t('sealed:export.title')} level={2} />
      <Text role="body">{t('sealed:export.body')}</Text>
      {state.kind === 'failed' ? (
        <Text role="caption" tone="danger" aria-live="polite" testID="sealed.export-failed">
          {t('sealed:export.failed')}
        </Text>
      ) : null}
      <View style={BUTTON}>
        {state.kind === 'making' ? (
          <Button
            variant="secondary"
            label={t('sealed:export.making', {
              share: formatNumber(Math.round(state.share * WHOLE), locale),
            })}
            disabled={true}
            testID="sealed.export-make"
          />
        ) : state.kind === 'ready' ? (
          <Button
            variant="primary"
            label={t('sealed:export.save')}
            onPress={vm.onSave}
            testID="sealed.export-save"
          />
        ) : (
          <Button
            variant="secondary"
            label={t('sealed:export.make')}
            onPress={vm.onMake}
            testID="sealed.export-make"
          />
        )}
      </View>
    </View>
  );
}
