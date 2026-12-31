import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Text } from './text';

/** The largest count a badge writes out. */
const MAX_COUNT = 99;

/** True for a count the badge does not write out: it draws the wider overflow form. */
export function countBadgeOverflows(count: number): boolean {
  return count > MAX_COUNT;
}

export type CountBadgeProps = {
  /** 'some' draws a plain dot: something is new, and how much is not known. */
  count: number | 'some';
  /** Default 'corner': on an icon's corner. 'row': at the end of a rail row. */
  size?: 'corner' | 'row';
  /** Set on the pill, so a test can read the count a control shows. */
  testID?: string;
};

/**
 * C-CountBadge: an unread count. It draws nothing for a count of zero and stops counting above
 * MAX_COUNT. Hidden from screen readers: the control it sits on carries the count in its label.
 */
export function CountBadge({
  count,
  size: sizeName = 'corner',
  testID,
}: CountBadgeProps): JSX.Element | null {
  const theme = useTheme();
  const { fontScale } = useBreakpoint();
  const { t } = useTranslation('common');
  if (count !== 'some' && !(count > 0)) {
    return null;
  }
  // The line of the count grows with the text size, the app's and the system's, and the badge
  // grows with it. The width keeps up with the height, so a single digit stays a circle.
  const line = typeRoles.meta.lineHeight * theme.textScale * fontScale;
  const side = Math.max(sizeName === 'row' ? size.badgeRow : size.badge, line);
  return (
    // The row keeps the badge as wide as its digits wherever it is placed.
    <View
      style={{ flexDirection: 'row', alignItems: 'center' }}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {count === 'some' ? (
        <View
          {...(testID === undefined ? {} : { testID })}
          style={{
            width: size.unreadDot,
            height: size.unreadDot,
            borderRadius: radius.full,
            backgroundColor: theme.color.brand,
          }}
        />
      ) : (
        <View
          {...(testID === undefined ? {} : { testID })}
          style={{
            minWidth: side,
            minHeight: side,
            borderRadius: radius.full,
            backgroundColor: theme.color.brand,
            paddingHorizontal: space.x1,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text role="meta" tone="onBrand" tabular>
            {countBadgeOverflows(count) ? t('ui.badge.overflow') : String(count)}
          </Text>
        </View>
      )}
    </View>
  );
}
