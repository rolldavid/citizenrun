import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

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
import { space } from '@/ui/tokens';

type PrivacyData = Extract<SettingsPrivacyViewModel, { status: 'ready' }>['data'];

const CONTROL: ViewStyle = { marginTop: space.x6 };

/**
 * "Who can tag me": one choice of three. The group shows the profile's own value: a choice is sent
 * and the group changes when the profile does. While one is on its way the group is busy and takes
 * no other; with no connection it takes none.
 */
function TagPolicy({ data, stale }: { data: PrivacyData; stale: boolean }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const saving = data.saving === 'tagPolicy';
  return (
    <View style={CONTROL} aria-busy={saving}>
      <RadioGroup
        label={t('settings:privacy.tags')}
        value={data.me.tagPolicy}
        options={[
          { value: 'everyone', label: t('settings:privacy.tagsEveryone') },
          { value: 'following', label: t('settings:privacy.tagsFollowing') },
          { value: 'none', label: t('settings:privacy.tagsNone') },
        ]}
        onChange={(value) => {
          if (saving || stale || value === data.me.tagPolicy) {
            return;
          }
          if (value === 'everyone' || value === 'following' || value === 'none') {
            data.onSetTagPolicy(value);
          }
        }}
        testID="settings.privacy-tags"
      />
    </View>
  );
}

/**
 * SCR-settings-privacy: what the profile never shows, then who can tag the viewer. It asks nothing
 * about AI screening (D-900).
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
          <Switch
            label={t('settings:privacy.personalize')}
            helper={t('settings:privacy.personalizeHelper')}
            value={data.me.personalize}
            onChange={data.onSetPersonalize}
            busy={data.saving === 'personalize'}
            disabled={stale}
            testID="settings.privacy-personalize"
          />
          <TagPolicy data={data} stale={stale} />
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
