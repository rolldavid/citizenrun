import type { Me } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { errorText } from '@/features/settings/components/error-text';
import { SettingsFrame } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import { useToastOn } from '@/features/settings/components/use-toast-on';
import type { SettingsPrivacyViewModel } from '@/features/settings/view-models/settings-privacy.types';
import { useSettingsPrivacyViewModel } from '@/features/settings/view-models/use-settings-privacy-view-model';
import { head } from '@/platform/head';
import { RadioGroup } from '@/ui/components/radio-group';
import { Switch } from '@/ui/components/switch';
import { Text } from '@/ui/components/text';
import { usePulse } from '@/ui/motion';
import { space } from '@/ui/tokens';

type PrivacyData = Extract<SettingsPrivacyViewModel, { status: 'ready' }>['data'];

const CONTROL: ViewStyle = { marginTop: space.x6 };

type PolicyGroupProps<P extends string> = {
  label: string;
  /** The profile's own value. */
  value: P;
  options: readonly { value: P; label: string; helper?: string }[];
  /** This group's choice is on its way. */
  saving: boolean;
  /** Shown from the cache with no connection. */
  stale: boolean;
  onSet: (policy: P) => void;
  testID: string;
};

/**
 * One policy of the profile as one choice of a few. The group shows the profile's own value: a
 * choice is sent and the group changes when the profile does. While one is on its way the group is
 * busy and takes no other; with no connection it takes none.
 */
function PolicyGroup<P extends string>({
  label,
  value,
  options,
  saving,
  stale,
  onSet,
  testID,
}: PolicyGroupProps<P>): JSX.Element {
  const pulse = usePulse(saving, 'held');
  return (
    <Animated.View style={[CONTROL, pulse]} aria-busy={saving}>
      <RadioGroup
        label={label}
        value={value}
        options={options}
        onChange={(chosen) => {
          if (saving || stale || chosen === value) {
            return;
          }
          // The group names its choice in plain text: the option it names carries the policy.
          const option = options.find((each) => each.value === chosen);
          if (option !== undefined) {
            onSet(option.value);
          }
        }}
        testID={testID}
      />
    </Animated.View>
  );
}

/** "Who can message me": each choice says under it what it means for a new conversation. */
function MessagePolicy({ data, stale }: { data: PrivacyData; stale: boolean }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  return (
    <PolicyGroup<Me['dmPolicy']>
      label={t('settings:privacy.messages')}
      value={data.me.dmPolicy}
      options={[
        {
          value: 'everyone',
          label: t('settings:privacy.messagesOption.everyone'),
          helper: t('settings:privacy.messagesHelper.everyone'),
        },
        {
          value: 'following',
          label: t('settings:privacy.messagesOption.following'),
          helper: t('settings:privacy.messagesHelper.following'),
        },
        {
          value: 'none',
          label: t('settings:privacy.messagesOption.none'),
          helper: t('settings:privacy.messagesHelper.none'),
        },
      ]}
      saving={data.saving === 'dmPolicy'}
      stale={stale}
      onSet={data.onSetDmPolicy}
      testID="settings.dm-policy"
    />
  );
}

/** "Who can tag me". */
function TagPolicy({ data, stale }: { data: PrivacyData; stale: boolean }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  return (
    <PolicyGroup<Me['tagPolicy']>
      label={t('settings:privacy.tags')}
      value={data.me.tagPolicy}
      options={[
        { value: 'everyone', label: t('settings:privacy.tagsEveryone') },
        { value: 'following', label: t('settings:privacy.tagsFollowing') },
        { value: 'none', label: t('settings:privacy.tagsNone') },
      ]}
      saving={data.saving === 'tagPolicy'}
      stale={stale}
      onSet={data.onSetTagPolicy}
      testID="settings.privacy-tags"
    />
  );
}

/**
 * SCR-settings-privacy: what the profile never shows, whether the feed is personalized, then who
 * can message the viewer and who can tag them, and, for a viewer with a campaign of their own,
 * whether people can offer to help it. It asks nothing about AI screening (D-900).
 */
export function SettingsPrivacyScreenView({ vm }: { vm: SettingsPrivacyViewModel }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const errorCode = vm.status === 'ready' ? vm.data.errorCode : null;

  useToastOn(errorCode !== null, {
    kind: 'error',
    text: errorCode === null ? '' : errorText(errorCode, t),
  });

  return (
    <SettingsFrame
      state={vm}
      title={t('settings:row.privacy')}
      parentHref="/settings"
      firstGroup={null}
      testID="settings.privacy"
    >
      {(data, stale) => (
        <>
          <Text role="caption" tone="secondary">
            {t('settings:privacy.intro')}
          </Text>
          <View style={CONTROL}>
            <Switch
              label={t('settings:privacy.personalize')}
              helper={t('settings:privacy.personalizeHelper')}
              value={data.me.personalize}
              onChange={data.onSetPersonalize}
              busy={data.saving === 'personalize'}
              disabled={stale}
              testID="settings.privacy-personalize"
            />
          </View>
          <MessagePolicy data={data} stale={stale} />
          <TagPolicy data={data} stale={stale} />
          {data.showAcceptsHelp ? (
            <View style={CONTROL}>
              <Switch
                label={t('settings:privacy.help')}
                helper={t('settings:privacy.helpHelper')}
                value={data.me.acceptsHelp}
                onChange={data.onSetAcceptsHelp}
                busy={data.saving === 'acceptsHelp'}
                disabled={stale}
                testID="settings.privacy-help"
              />
            </View>
          ) : null}
        </>
      )}
    </SettingsFrame>
  );
}

export function SettingsPrivacyScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsPrivacyViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('settings:row.privacy') })}</head.Title>
      <SettingsPrivacyScreenView vm={vm} />
    </>
  );
}
