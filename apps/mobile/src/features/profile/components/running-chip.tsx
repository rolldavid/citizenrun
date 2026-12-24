import { illustrationFor } from '@citizenrun/cards';
import type { ProfileRunningEntry, TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { Href } from '@/lib/view-models/common.types';
import { Icon } from '@/ui/components/icon';
import { OfficeTile } from '@/ui/components/office-tile';
import { Pressable } from '@/ui/components/pressable';
import { WordSpace } from '@/ui/components/fact-row';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, space, textScale } from '@/ui/tokens';

export type RunningChipProps = {
  entry: ProfileRunningEntry;
  officeHref: Href;
  t: TFunction;
};

const CHIP: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingVertical: space.x2,
  paddingLeft: space.x2,
  paddingRight: space.x3,
  borderRadius: radius.row,
};
const WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const HOLD: ViewStyle = { alignSelf: 'flex-start', maxWidth: '100%' };

/**
 * What an account runs for, in its header: the office's tile, its title, and whether the run is
 * filed or only said. It opens the office. On a phone with large text the tag is left off, because
 * the title needs the room and the office's page says it; the chip's name says it always.
 */
export function RunningChip({ entry, officeHref, t }: RunningChipProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { office, filed } = entry;
  const status = filed ? t('profile:user.filed') : t('common:notVerifiedTag');
  const tagged = !(
    layout.breakpoint === 'compact' && theme.textScale * layout.fontScale >= textScale.maxLargeRoles
  );
  return (
    <View style={HOLD}>
      <Pressable
        role="link"
        href={officeHref}
        label={t('profile:user.runningName', { office: office.title, status })}
        radius={radius.row}
        hover="fill"
        testID="profile.running-chip"
      >
        <View
          style={[
            CHIP,
            elevationStyle(theme.name, 'card'),
            { backgroundColor: theme.color.surface },
          ]}
        >
          <OfficeTile illustration={illustrationFor(office.officeTypeId)} size="md" />
          <View style={WORDS}>
            <Text role="meta" tone="secondary">
              {t('profile:user.running')}
            </Text>
            <WordSpace />
            <Text role="label">{office.title}</Text>
          </View>
          {tagged ? (
            // The tag stands at the middle of the chip, however many lines the title takes.
            <View>
              <WordSpace />
              <Tag label={status} variant={filed ? 'solid' : 'outline'} />
            </View>
          ) : null}
          <Icon name="chevronRight" size="small" tone="secondary" />
        </View>
      </Pressable>
    </View>
  );
}
