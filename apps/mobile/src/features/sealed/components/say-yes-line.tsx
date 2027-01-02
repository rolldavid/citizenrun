import { formatInstant, localDateTimeIn } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { dayText } from '@/lib/private-chats';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { useSealedCtx } from './use-sealed-ctx';

const LINE: ViewStyle = { marginTop: space.x3 };

/** Where the person says yes to chats that are closed here, and until when: after that they are lost (D-1274). */
export function SayYesLine({ until }: { until: string | null }): JSX.Element {
  const ctx = useSealedCtx();
  const { t, zone, locale, now } = ctx;
  const dayOf = (at: Date): string => localDateTimeIn(zone, at).date;
  const whenOf = (at: string): string =>
    dayOf(new Date(at)) <= dayOf(now) ? formatInstant(at, zone, locale, 'time') : dayText(at, ctx);
  return (
    <View style={LINE} testID="unlock.say-yes">
      <Text role="body" tone="secondary" align="center">
        {until === null
          ? t('unlock:otherDevice')
          : t('unlock:otherDeviceBefore', { when: whenOf(until) })}
      </Text>
    </View>
  );
}
