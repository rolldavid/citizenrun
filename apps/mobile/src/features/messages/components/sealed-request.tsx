import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import type { ThreadReady } from '../view-models/thread.types';

import { useInboxT } from './inbox-t';
import { THREAD_COLUMN } from './thread-column';

const PLACE: ViewStyle = { paddingTop: space.x2, paddingBottom: space.x1 };
const BAR: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x3,
  rowGap: space.x2,
  paddingVertical: space.x3,
  paddingHorizontal: space.x4,
  borderRadius: radius.row,
};
// The words take what the answers leave, and a line of their own where that is too little.
const WORDS: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: size.target * 3 };
const ANSWERS: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  marginLeft: 'auto',
};

/**
 * The bar over a chat with somebody new, until this person decides. The field under the chat stays
 * open: an answer is a yes as well.
 */
export function SealedRequest({
  composer,
  otherName,
  stale,
  onBlock,
}: {
  composer: ThreadReady['composer'];
  otherName: string;
  stale: boolean;
  onBlock: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const theme = useTheme();
  const { gutter } = useBreakpoint();
  const held = stale || composer.answering !== null;
  const question = t('messages:request.question', { name: otherName });
  return (
    <View style={[THREAD_COLUMN, PLACE, { paddingHorizontal: gutter }]}>
      <View
        role="group"
        aria-label={question}
        style={[
          BAR,
          elevationStyle(theme.name, 'raised'),
          { backgroundColor: theme.color.surface },
        ]}
        testID="messages.sealed-request"
      >
        <View style={WORDS}>
          <Text role="label">{question}</Text>
        </View>
        <View style={ANSWERS}>
          <Button
            variant="destructive"
            size="sm"
            label={t('sealed:report.block')}
            disabled={held}
            onPress={onBlock}
            testID="messages.request-block"
          />
          <Button
            variant="primary"
            size="sm"
            label={t('messages:request.accept')}
            busy={composer.answering === 'accept'}
            disabled={held}
            onPress={composer.onAccept}
            testID="messages.request-accept"
          />
        </View>
      </View>
    </View>
  );
}
