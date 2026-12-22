import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

export type OutsideLinkActionProps = {
  label: string;
  /** The campaign's own https page, as sent: the link opens it and nothing else. */
  href: string;
  /** The host the link opens, printed whole under it. */
  domain: string;
  testID: string;
  domainTestID: string;
};

const COLUMN: ViewStyle = { alignItems: 'flex-start', gap: space.x1, maxWidth: '100%' };
// The box of a secondary C-Button at its standard size.
const FACE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: size.button,
  paddingHorizontal: space.x4,
  paddingVertical: space.x2,
  borderRadius: radius.control,
  borderWidth: rule.hairline,
};

/**
 * An action that opens a campaign's own page outside the app (INV-28): a plain link to that page,
 * drawn as a secondary button, and under it the site it leads to, so a person sees where they are
 * going before they press. It opens the system browser on a phone and a new tab on the web; the
 * app takes no part in what happens there.
 */
export function OutsideLinkAction({
  label,
  href,
  domain,
  testID,
  domainTestID,
}: OutsideLinkActionProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  return (
    <View style={COLUMN}>
      <Pressable
        role="link"
        href={href}
        external={true}
        label={t('ui.link.external', { label })}
        radius={radius.control}
        testID={testID}
      >
        {({ pressed, hovered }) => {
          let fill = theme.color.surface;
          if (pressed) {
            fill = theme.color.pressedBg;
          } else if (hovered) {
            fill = theme.color.hoverBg;
          }
          return (
            <View
              style={[
                FACE,
                elevationStyle(theme.name, 'raised'),
                { borderColor: theme.color.ruleSoft, backgroundColor: fill },
              ]}
            >
              <Text role="bodyStrong">{label}</Text>
            </View>
          );
        }}
      </Pressable>
      <Text role="meta" tone="secondary" testID={domainTestID}>
        {domain}
      </Text>
    </View>
  );
}
