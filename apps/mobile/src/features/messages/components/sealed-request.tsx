import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import type { ThreadReady } from '../view-models/thread.types';

import { useInboxT } from './inbox-t';

const BAR: ViewStyle = { borderTopWidth: rule.hairline, paddingTop: space.x3, gap: space.x3 };
const ANSWERS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};
// It takes what the two beside it leave, and a line of its own where that is too little.
const ACCEPT: ViewStyle = { flexGrow: 1, flexBasis: size.target * 2 };

/**
 * The foot of a first private message from somebody this device does not know, also where one follows
 * them: Accept, Block, Report.
 */
export function SealedRequest({
  composer,
  otherName,
  stale,
  onBlock,
  onReport,
}: {
  composer: ThreadReady['composer'];
  otherName: string;
  stale: boolean;
  onBlock: () => void;
  onReport: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const held = stale || composer.answering !== null;
  return (
    <View
      style={[
        BAR,
        {
          backgroundColor: theme.color.bg,
          borderTopColor: theme.color.ruleSoft,
          paddingBottom: space.x3 + insets.bottom,
          paddingLeft: layout.gutter + insets.left,
          paddingRight: layout.gutter + insets.right,
        },
      ]}
      testID="messages.sealed-request"
    >
      <Text role="label">{t('messages:request.question', { name: otherName })}</Text>
      <View style={ANSWERS}>
        <View style={ACCEPT}>
          <Button
            variant="primary"
            size="lg"
            fullWidth={true}
            label={stale ? t('common:states.offlineAction') : t('messages:request.accept')}
            busy={composer.answering === 'accept'}
            disabled={held}
            onPress={composer.onAccept}
            testID="messages.request-accept"
          />
        </View>
        <Button
          variant="quiet"
          size="lg"
          label={t('sealed:report.block')}
          disabled={held}
          onPress={onBlock}
          testID="messages.request-block"
        />
        <Button
          variant="quiet"
          size="lg"
          label={t('sealed:report.report')}
          disabled={held}
          onPress={onReport}
          testID="messages.request-report"
        />
      </View>
    </View>
  );
}
