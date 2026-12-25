import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { LandingLayout } from './landing-layout';
import { MoreLink, useLandingText } from './landing-parts';

const HEADING: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  columnGap: space.x4,
  marginBottom: space.x2,
};
const FACT: ViewStyle = { gap: space.x1, padding: space.cardPadding, borderRadius: radius.card };
const KIND: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };

function Fact({
  icon,
  kind,
  title,
  body,
  fills,
}: {
  icon: IconName;
  kind: string;
  title: string;
  body: string;
  fills: boolean;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        FACT,
        fills ? { flex: 1 } : null,
        elevationStyle(theme.name, 'raised'),
        { backgroundColor: theme.color.surface },
      ]}
    >
      <View style={KIND}>
        <Icon name={icon} size="small" tone="secondary" />
        <Text role="eyebrow" tone="secondary">
          {kind}
        </Text>
      </View>
      <Text role="heading" heading={3}>
        {title}
      </Text>
      <Text role="caption" tone="secondary">
        {body}
      </Text>
    </View>
  );
}

/** What the numbers are made of, in three facts, with the page that says all of it where it is open. */
export function LandingCount({
  layout,
  linked,
}: {
  layout: LandingLayout;
  linked: boolean;
}): JSX.Element {
  const { t } = useLandingText();
  const fills = layout.form === 'expanded';
  return (
    <View testID="landing.count">
      <View style={HEADING}>
        <Text role="eyebrow" tone="brand" heading={2}>
          {t('common:ui.nav.method')}
        </Text>
        {linked ? (
          <MoreLink
            label={t('feed:landing.countMore')}
            href="/how-we-count"
            testID="landing.how-we-count"
          />
        ) : null}
      </View>
      <View style={{ flexDirection: fills ? 'row' : 'column', gap: space.x3 }}>
        <Fact
          icon="coins"
          kind={t('feed:landing.countPay')}
          title={t('feed:landing.countPayTitle')}
          body={t('feed:landing.countPayBody')}
          fills={fills}
        />
        <Fact
          icon="calendar"
          kind={t('feed:landing.countDates')}
          title={t('feed:landing.countDatesTitle')}
          body={t('common:confirmBeforeFiling')}
          fills={fills}
        />
        <Fact
          icon="help"
          kind={t('feed:landing.countGaps')}
          title={t('feed:landing.countGapsTitle')}
          body={t('feed:landing.countGapsBody')}
          fills={fills}
        />
      </View>
    </View>
  );
}
