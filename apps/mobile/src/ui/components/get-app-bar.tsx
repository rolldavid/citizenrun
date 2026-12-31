import type { JSX, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space, wordsFrom } from '@/ui/tokens';

import { Button } from './button';
import { IconButton } from './icon-button';
import { Text } from './text';

export type GetAppBarProps = {
  /** One line, translated. */
  text: string;
  /** Said in place of `text` on a phone, where the whole line would be cut. A window too narrow for it leaves it to screen readers. */
  shortText?: string;
  buttonLabel: string;
  onGetApp: () => void;
  onClose: () => void;
  /** The ids of the button and of the close button, where a caller names them itself (D-522). */
  partTestIDs?: { getApp: string; close: string };
  /** Reaches a view round the button, so a caller can stand something by it. */
  buttonRef?: Ref<HostInstance>;
  testID: string;
};

// At least the bar's height: larger text makes it higher, and nothing in it is cut.
const BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.getAppBar,
  paddingVertical: space.x1,
  gap: space.x2,
};
// As wide as the close button at the other end, so the line and its button stand in the middle.
const SPACER: ViewStyle = { width: size.buttonSmall };
const MIDDLE: ViewStyle = {
  flex: 1,
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x3,
};
// The line gives way first: the two buttons keep their own width.
const LINE: ViewStyle = { flexShrink: 1 };
// Out of sight, and still read by a screen reader.
const UNSEEN: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};

/**
 * C-GetAppBar: the announcement bar above the shell on the web. One line and one small button in
 * the middle of a `well` row, and a close button at the right edge. It carries no color, casts no
 * shadow and never moves; where it stands, and that it stays there, is the shell's doing.
 */
export function GetAppBar({
  text,
  shortText = text,
  buttonLabel,
  onGetApp,
  onClose,
  partTestIDs,
  buttonRef,
  testID,
}: GetAppBarProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  return (
    <View
      testID={testID}
      style={[BAR, { backgroundColor: theme.color.well, paddingHorizontal: layout.gutter }]}
    >
      <View style={SPACER} />
      <View style={MIDDLE}>
        <View style={layout.width < wordsFrom.appBarLine ? UNSEEN : LINE}>
          <Text role="caption" numberOfLines={1}>
            {layout.breakpoint === 'compact' ? shortText : text}
          </Text>
        </View>
        <View ref={buttonRef}>
          <Button
            variant="secondary"
            size="sm"
            label={buttonLabel}
            onPress={onGetApp}
            testID={partTestIDs?.getApp ?? `${testID}-get-app`}
          />
        </View>
      </View>
      <IconButton
        variant="plain"
        size="sm"
        icon="close"
        label={t('ui.close')}
        onPress={onClose}
        testID={partTestIDs?.close ?? `${testID}-close`}
      />
    </View>
  );
}
