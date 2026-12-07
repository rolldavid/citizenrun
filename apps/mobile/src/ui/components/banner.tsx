import { typeRoles } from '@citizenrun/shared';
import { createContext, useContext } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useShell } from '@/ui/shells/app-shell';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { Icon } from './icon';
import { Text } from './text';

export type BannerProps = {
  kind: 'info' | 'warning';
  /** One sentence. It says the kind in its words: the icon is not read out. */
  text: string;
  action?: { label: string; onPress: () => void; testID: string } | null;
  testID: string;
};

/**
 * True where C-Screen draws the shell's banner. A banner anywhere else is a screen's own, and
 * draws nothing while the shell has one: a screen shows one banner, the shell's.
 */
export const BannerSlotContext = createContext(false);

const BOX: ViewStyle = { gap: space.x3, paddingVertical: space.x3 };
// The action at the right, at the middle of the sentence.
const BESIDE: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
// The action under the sentence.
const STACKED: ViewStyle = { alignItems: 'flex-start' };
// The icon and the sentence start together, so the icon sits on the first line.
const WORDS: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x3 };
const WORDS_BESIDE: ViewStyle = { flex: 1 };
const WORDS_STACKED: ViewStyle = { alignSelf: 'stretch' };
const ICON_BOX: ViewStyle = { width: size.icon.medium, justifyContent: 'center' };
const SENTENCE: ViewStyle = { flex: 1 };
// Under the sentence's first letter, past the icon.
const ACTION_STACKED: ViewStyle = { marginLeft: size.icon.medium + space.x3 };

/**
 * C-Banner: a standing state of the account or the service, as a flat notice from edge to edge
 * with square corners: the icon, one sentence and, where there is something to do, one small
 * button. It stays while the state lasts and cannot be closed. A screen reader hears the sentence
 * when the banner appears and again when the sentence changes. It is never an error: no danger
 * color and no accent. Only one stands on a screen: a screen's own banner gives way to the shell's.
 */
export function Banner({ kind, text, action = null, testID }: BannerProps): JSX.Element | null {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const inSlot = useContext(BannerSlotContext);
  const shell = useShell();

  if (!inSlot && shell.banner !== null) {
    return null;
  }

  const stacked = layout.isNarrow && action !== null;
  // One line of the sentence at the text size in use: the icon is centered on it.
  const line = typeRoles.body.lineHeight * theme.textScale * layout.fontScale;
  // The shell's banner runs the width of the screen, so it keeps clear of the side insets itself;
  // a screen's own stands inside the screen's box.
  const left = layout.gutter + (inSlot ? insets.left : 0);
  const right = layout.gutter + (inSlot ? insets.right : 0);
  return (
    <View
      style={[
        BOX,
        stacked ? STACKED : BESIDE,
        { backgroundColor: theme.color.noticeBg, paddingLeft: left, paddingRight: right },
      ]}
      // A live region: what stands in it is said when it appears and when its words change.
      role="status"
      aria-live="polite"
      testID={testID}
    >
      <View style={[WORDS, stacked ? WORDS_STACKED : WORDS_BESIDE]}>
        <View style={[ICON_BOX, { minHeight: line }]}>
          <Icon name={kind === 'info' ? 'info' : 'warning'} size="medium" tone="primary" />
        </View>
        <View style={SENTENCE}>
          <Text role="body">{text}</Text>
        </View>
      </View>
      {action === null ? null : (
        <View style={stacked ? ACTION_STACKED : null}>
          <Button
            variant="secondary"
            size="sm"
            label={action.label}
            onPress={action.onPress}
            testID={action.testID}
          />
        </View>
      )}
    </View>
  );
}
