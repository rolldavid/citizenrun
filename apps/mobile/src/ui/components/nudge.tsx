import type { JSX, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Button } from './button';
import { IconButton } from './icon-button';
import { Text } from './text';

export type NudgeProps = {
  /** One sentence, translated. It wraps where the row is too narrow for it. */
  text: string;
  buttonLabel: string;
  onPress: () => void;
  onDismiss: () => void;
  /** The id of the close button, where a caller names it itself (D-522). */
  partTestIDs?: { close: string };
  /** Reaches a view round the button, so a caller can stand something by it. */
  buttonRef?: Ref<HostInstance>;
  testID: string;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  borderRadius: radius.row,
  paddingVertical: space.x2,
  // A row of a list may stand right under it: their words share one edge.
  paddingHorizontal: space.rowPadding,
};
// The sentence takes the room the two buttons leave, and wraps in it.
const LINE: ViewStyle = { flex: 1, marginRight: space.x3 };
const CLOSE: ViewStyle = { marginLeft: space.x1 };

/**
 * C-Nudge: one inline prompt where the app is better. A sentence, one small button and a close
 * button on a raised `surface` row. It stands in the flow of the screen that draws it, never over
 * what the screen holds; it carries no color and leaves with a cut.
 */
export function Nudge({
  text,
  buttonLabel,
  onPress,
  onDismiss,
  partTestIDs,
  buttonRef,
  testID,
}: NudgeProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  return (
    <View
      testID={testID}
      style={[ROW, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
    >
      <View style={LINE}>
        <Text role="label">{text}</Text>
      </View>
      <View ref={buttonRef}>
        <Button
          variant="secondary"
          size="sm"
          label={buttonLabel}
          onPress={onPress}
          testID={`${testID}-button`}
        />
      </View>
      <View style={CLOSE}>
        <IconButton
          variant="plain"
          size="sm"
          icon="close"
          label={t('ui.close')}
          onPress={onDismiss}
          testID={partTestIDs?.close ?? `${testID}-close`}
        />
      </View>
    </View>
  );
}
