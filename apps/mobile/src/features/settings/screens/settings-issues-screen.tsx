import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { IssuesStepView } from '@/features/onboarding';
import { SettingsPane, SettingsPaneFooter } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import { useSettingsBack } from '@/features/settings/components/use-settings-back';
import { useSettingsPanes } from '@/features/settings/components/use-settings-panes';
import { useToastOn } from '@/features/settings/components/use-toast-on';
import type { SettingsIssuesViewModel } from '@/features/settings/view-models/settings-issues.types';
import { useSettingsIssuesViewModel } from '@/features/settings/view-models/use-settings-issues-view-model';
import { head } from '@/platform/head';

/**
 * SCR-settings-issues: the issues step of sign-up under the settings app bar, or in the card beside
 * the settings list. A save that went through says so and goes back to the list of settings; beside
 * the list it only says so.
 */
export function SettingsIssuesScreenView({ vm }: { vm: SettingsIssuesViewModel }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const onBack = useSettingsBack('/settings');
  const inPane = useSettingsPanes() !== null;
  const saved = vm.status === 'ready' && vm.data.submit.status === 'saved';

  useToastOn(saved, { kind: 'success', text: t('settings:issues.saved') });

  // The view-model's way back, as the latest render has it.
  const leave = useRef<(() => void) | null>(null);
  useEffect(() => {
    leave.current = vm.status === 'ready' ? vm.data.onBack : null;
  });
  // After the toast: back once for each save that went through.
  const left = useRef(false);
  useEffect(() => {
    // Beside the list there is nowhere to go back to: the page stays.
    if (saved && !left.current && !inPane) {
      leave.current?.();
    }
    left.current = saved;
  }, [saved, inPane]);

  return (
    <IssuesStepView
      vm={vm}
      appBar={{ variant: 'screen', title: t('settings:issues.title'), onBack }}
      heading={null}
      groupLabel={t('settings:issues.title')}
      helper={t('onboarding:issues.body')}
      primaryLabel={t('common:save')}
      showChangeLater={false}
      testIDs={{
        screen: 'settings.issues',
        primary: 'settings.issues-save',
        grid: 'onboarding.issue',
      }}
      {...(inPane
        ? {
            frame: ({ content, foot, changed }) => (
              <SettingsPane
                title={t('settings:issues.title')}
                offline={vm.status === 'ready' && vm.stale}
                unsaved={changed && vm.status === 'ready' && vm.data.submit.status !== 'sending'}
                footer={
                  foot === null ? null : (
                    <SettingsPaneFooter
                      line={foot.footer.info?.line ?? null}
                      error={foot.notice?.text ?? null}
                      button={foot.footer.primary}
                    />
                  )
                }
                testID="settings.issues"
              >
                {content}
              </SettingsPane>
            ),
          }
        : {})}
    />
  );
}

export function SettingsIssuesScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsIssuesViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('settings:issues.title') })}</head.Title>
      <SettingsIssuesScreenView vm={vm} />
    </>
  );
}
