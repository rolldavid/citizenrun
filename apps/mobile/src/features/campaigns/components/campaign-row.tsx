import { illustrationFor } from '@citizenrun/cards';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { noteOpener } from '@/lib/opener';
import { Avatar } from '@/ui/components/avatar';
import { Button } from '@/ui/components/button';
import { OfficeTile } from '@/ui/components/office-tile';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import type { CampaignRow as Row } from '../view-models/campaigns.types';

import {
  ACTION,
  ACTIONS,
  ACTIONS_UNDER,
  BODY,
  BODY_WIDE,
  CARD,
  SAID,
  SAID_WIDE,
  WORDS,
} from './campaign-row-shape';
import { presentCampaignRow } from './present-campaign-row';
import { useCampaignsT } from './use-campaigns-t';

const LINK: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const VIEW: ViewStyle = {
  minHeight: size.button,
  alignItems: 'center',
  justifyContent: 'center',
  paddingHorizontal: space.x4,
  borderRadius: radius.control,
};
const FILL: ViewStyle = { flex: 1 };

/**
 * One followed office or person. The card is one link to the page Explore opens, and View is drawn on
 * it as the part that says so; Discuss lies over it as a control of its own. So a keyboard meets two
 * stops a row, and no name is said twice.
 */
export function CampaignRow({
  row,
  onDiscuss,
}: {
  row: Row;
  onDiscuss: (subject: Row['subject']) => void;
}): JSX.Element {
  const t = useCampaignsT();
  const theme = useTheme();
  const compact = useBreakpoint().breakpoint === 'compact';
  const { item, subject } = row;
  const { kicker, name, line } = presentCampaignRow(item, t);
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
      testID="campaigns.row"
    >
      <View style={LINK}>
        <Pressable
          role="link"
          href={row.href}
          label={`${t('campaigns:viewName', { name })}. ${kicker}. ${line}`}
          radius={radius.row}
          hover="fill"
          feedback="fill"
          stretch={true}
          onPress={noteOpener}
          testID="campaigns.view"
        >
          <View style={FILL} />
        </Pressable>
      </View>
      <View style={compact ? BODY : BODY_WIDE} pointerEvents="box-none">
        <View
          style={compact ? SAID : SAID_WIDE}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          {item.kind === 'office' ? (
            <OfficeTile
              illustration={illustrationFor(item.office.officeTypeId)}
              size="lg"
              decorative={true}
            />
          ) : (
            <Avatar
              size="md"
              image={item.person.photo}
              name={name}
              handle={null}
              decorative={true}
            />
          )}
          <View style={WORDS}>
            <Text role="eyebrow" tone="secondary">
              {kicker}
            </Text>
            <Text role="bodyStrong">{name}</Text>
            <Text role="caption" tone="secondary">
              {line}
            </Text>
          </View>
        </View>
        <View style={compact ? ACTIONS_UNDER : ACTIONS} pointerEvents="box-none">
          <View
            style={[compact ? ACTION : null, VIEW, { backgroundColor: theme.color.tintBlue }]}
            pointerEvents="none"
            aria-hidden={true}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
          >
            <Text role="bodyStrong" tone="brand">
              {t('campaigns:view')}
            </Text>
          </View>
          <View style={compact ? ACTION : null}>
            <Button
              variant="primary"
              label={t('campaigns:discuss')}
              accessibilityLabel={t('campaigns:discussName', { name })}
              busy={row.opening}
              fullWidth={compact}
              onPress={() => {
                noteOpener();
                onDiscuss(subject);
              }}
              testID="campaigns.discuss"
            />
          </View>
        </View>
      </View>
    </View>
  );
}
