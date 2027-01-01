import { keepEnd, keepSmall, PHONE_END } from '@citizenrun/shared/pages/keep-end';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import { TextGrow } from '@/ui/components/text-grow';
import type { IconName } from '@/ui/icons';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import type { Breakpoint } from '@/ui/shells/use-breakpoint';
import { space, wordsFrom } from '@/ui/tokens';
import type { TypeRole } from '@/ui/typography';

import type { LandingOpen, LandingStepId } from '../view-models/landing.types';

const STEP: ViewStyle = { gap: space.x3 };
const HEADING = { heading: 2 } as const;
const CENTERED: ViewStyle = { alignItems: 'center' };
/** A headline may use some of the room at its side, so a short one stays on one line on a small phone. */
const WIDER: ViewStyle = { marginRight: -space.x3 };
const LABEL: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };

export const STEP_ICONS: Record<LandingStepId, IconName> = {
  explore: 'explore',
  offices: 'profile',
  campaigns: 'bookmark',
  chats: 'chats',
  activity: 'activity',
};

const TITLES: Record<Breakpoint, TypeRole> = {
  compact: 'display',
  medium: 'displayHero',
  expanded: 'posterMedium',
};

export type LandingStepProps = {
  id: LandingStepId;
  open: LandingOpen;
  /** Default false. True: a second copy that only shows, over the moving scene; readers have the first. */
  isPicture?: boolean;
  align?: 'start' | 'center';
};

/** What a step says: only what is open. */
export function useStepWords(
  id: LandingStepId,
  open: LandingOpen,
): { label: string; title: string; line: string } {
  const { t } = useTranslation('landing');
  return {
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
}

/** One step in words: its label, a real heading and one sentence. The pictures stand beside it. */
export function LandingStep({
  id,
  open,
  isPicture = false,
  align = 'start',
}: LandingStepProps): JSX.Element {
  const { breakpoint, width } = useBreakpoint();
  const words = useStepWords(id, open);
  return (
    <View style={[STEP, align === 'center' ? CENTERED : null]}>
      <View style={LABEL}>
        <Icon name={STEP_ICONS[id]} size="medium" tone="brand" />
        <Text role="eyebrow" tone="brand">
          {words.label}
        </Text>
      </View>
      <TextGrow even>
        <View style={breakpoint === 'compact' ? WIDER : null}>
          <Text
            role={width < wordsFrom.heroHeadline ? 'title' : TITLES[breakpoint]}
            {...(isPicture ? {} : HEADING)}
            align={align}
          >
            {keepSmall(words.title)}
          </Text>
        </View>
        <Text
          role={breakpoint === 'compact' ? 'leadCompact' : 'lead'}
          tone="secondary"
          align={align}
        >
          {keepEnd(words.line, PHONE_END)}
        </Text>
      </TextGrow>
    </View>
  );
}
