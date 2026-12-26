import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { CountBadge } from '@/ui/components/count-badge';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { Tooltip } from '@/ui/components/tooltip';
import { elevationStyle } from '@/ui/elevation';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

export type ExploreControlButtonProps = {
  icon: IconName;
  /** What the button says: its words, or its name and its tooltip where it is the icon alone. */
  label: string;
  /** 'labeled': the icon and the words. 'icon': the icon alone, in a row with no room for words. */
  form: 'labeled' | 'icon';
  /** What it opens is open. */
  open: boolean;
  /** A chevron at the end: it opens a menu. */
  chevron?: boolean;
  /** One word beside the icon form's icon: the choice in force, where it is not the usual one. */
  word?: string | null;
  /** The number of choices in force, on the corner of the icon form; the words carry it otherwise. */
  badge?: number;
  onPress: () => void;
  /** Reaches the button, so what it opens stands by it and gives the focus back to it. */
  anchor: RefObject<ViewInstance | null>;
  testID: string;
};

const BODY: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x2,
  minHeight: size.button,
  borderWidth: rule.hairline,
  borderRadius: radius.control,
};
const LABELED: ViewStyle = { paddingHorizontal: space.x4 };
const WORDED: ViewStyle = { paddingHorizontal: space.x3 };
const SQUARE: ViewStyle = { width: size.button };
// The words give way before the icons do.
const WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const CORNER: ViewStyle = { position: 'absolute', top: -space.x1, right: -space.x1 };

/**
 * A button of Explore's control row that opens something: Sort or Filters. It looks as a secondary
 * button does, says whether what it opens is open, and is what that stands by.
 */
export function ExploreControlButton({
  icon,
  label,
  form,
  open,
  chevron = false,
  word = null,
  badge = 0,
  onPress,
  anchor,
  testID,
}: ExploreControlButtonProps): JSX.Element {
  const theme = useTheme();
  const labeled = form === 'labeled';
  const press = (): void => {
    // Some browsers leave the focus on the page after a pointer press: what opens gives the focus
    // back to what had it.
    const host = anchor.current;
    if (host !== null && 'setAttribute' in host) host.focus();
    onPress();
  };
  const button = (
    <Pressable
      ref={anchor}
      role="button"
      label={label}
      state={{ expanded: open }}
      feedback="move"
      hover="none"
      radius={radius.control}
      testID={testID}
      onPress={press}
    >
      {({ pressed, hovered }) => (
        <View
          style={[
            BODY,
            labeled ? LABELED : word === null ? SQUARE : WORDED,
            {
              borderColor: theme.color.ruleSoft,
              backgroundColor: pressed
                ? theme.color.pressedBg
                : hovered || open
                  ? theme.color.hoverBg
                  : theme.color.surface,
            },
            elevationStyle(theme.name, 'raised'),
          ]}
        >
          <Icon name={icon} size="medium" tone="primary" />
          {labeled ? (
            <View style={WORDS}>
              <Text role="bodyStrong" numberOfLines={1}>
                {label}
              </Text>
            </View>
          ) : null}
          {!labeled && word !== null ? (
            <View style={WORDS}>
              <Text role="label" numberOfLines={1}>
                {word}
              </Text>
            </View>
          ) : null}
          {labeled && chevron ? <Icon name="chevronDown" size="small" tone="primary" /> : null}
          {!labeled && badge > 0 ? (
            <View style={CORNER} pointerEvents="none">
              <CountBadge count={badge} size="corner" />
            </View>
          ) : null}
        </View>
      )}
    </Pressable>
  );
  return labeled ? button : <Tooltip text={label}>{button}</Tooltip>;
}
