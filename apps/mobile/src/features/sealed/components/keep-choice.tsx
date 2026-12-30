import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { RadioGroup } from '@/ui/components/radio-group';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { BrowserKeep } from '../view-models/sealed.types';

import { useSealedT } from './use-sealed-t';

const BOX: ViewStyle = { gap: space.x2 };

/** What this browser keeps of the private chats. */
export function KeepChoice({
  keep,
  labelHidden = false,
  onKeep,
}: {
  keep: BrowserKeep;
  /** A heading over it says it already. */
  labelHidden?: boolean;
  onKeep: (keep: BrowserKeep) => void;
}): JSX.Element {
  const { t } = useSealedT();
  return (
    <View style={BOX}>
      <RadioGroup
        label={t('sealed:settings.browser')}
        labelHidden={labelHidden}
        value={keep}
        options={[
          {
            value: 'session',
            label: t('sealed:settings.session'),
            helper: t('sealed:settings.sessionBody'),
          },
          {
            value: 'trusted',
            label: t('sealed:settings.trust'),
            helper: t('sealed:settings.trustBody'),
          },
        ]}
        onChange={(value) => {
          onKeep(value === 'trusted' ? 'trusted' : 'session');
        }}
        testID="sealed.keep"
      />
      <Text role="caption" tone="secondary">
        {t('sealed:settings.browserNote')}
      </Text>
    </View>
  );
}
