import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import type { IconName } from '@/ui/icons';
import { space } from '@/ui/tokens';

import type { LandingOpen, LandingStepId } from '../view-models/landing.types';

const STEP: ViewStyle = { gap: space.x3 };
const LABEL: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };

const ICONS: Record<LandingStepId, IconName> = {
  explore: 'explore',
  offices: 'profile',
  campaigns: 'bookmark',
  chats: 'chats',
  activity: 'activity',
};

/** One step in words: its label, a real heading and one sentence. The pictures stand beside it. */
export function LandingStep({ id, open }: { id: LandingStepId; open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  const words = {
    explore: {
      label: t('steps.explore.label'),
      title: t('steps.explore.title'),
      line: t('steps.explore.line'),
    },
    offices: {
      label: t('steps.offices.label'),
      title: t('steps.offices.title'),
      line: t('steps.offices.line'),
    },
    campaigns: {
      label: t('steps.campaigns.label'),
      title: t('steps.campaigns.title'),
      line: t('steps.campaigns.line'),
    },
    chats: {
      label: t('steps.chats.label'),
      title: t('steps.chats.title'),
      line: !open.rooms
        ? t('steps.chats.lineDmsOnly')
        : open.dms
          ? t('steps.chats.line')
          : t('steps.chats.lineRoomsOnly'),
    },
    activity: {
      label: t('steps.activity.label'),
      title: t('steps.activity.title'),
      line: t('steps.activity.line'),
    },
  }[id];
  return (
    <View style={STEP}>
      <View style={LABEL}>
        <Icon name={ICONS[id]} size="medium" tone="brand" />
        <Text role="eyebrow" tone="brand">
          {words.label}
        </Text>
      </View>
      <Text role="display" heading={2}>
        {words.title}
      </Text>
      <Text role="lead" tone="secondary">
        {words.line}
      </Text>
    </View>
  );
}
