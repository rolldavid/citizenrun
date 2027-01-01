import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { SystemUpdateViewModel } from '@/features/system/view-models/system-update.types';
import { useSystemUpdateViewModel } from '@/features/system/view-models/use-system-update-view-model';
import { SystemScreen } from '@/ui/components/system-screen';

/**
 * SCR-system-update: this version can no longer talk to the service. Nothing closes the screen;
 * "Update" is offered where a store can deliver one, and on the web, whose page loads the new version.
 */
export function SystemUpdateScreenView({ vm }: { vm: SystemUpdateViewModel }): JSX.Element {
  const { t } = useTranslation(['system']);
  const onPress = vm.storeSupported ? vm.onOpenStore : vm.onLoadAgain;
  // A press that did not help is no fault of the person's: the new version is on its way.
  const body = onPress === null ? t('system:update.bodyNoStore') : t('system:update.bodyWeb');
  return (
    <SystemScreen
      testID="system.update"
      title={t('system:update.title')}
      {...(vm.storeSupported ? {} : { body })}
      {...(onPress === null
        ? {}
        : {
            action: {
              label: t('system:update.action'),
              onPress,
              variant: 'primary' as const,
              testID: 'system.update-action',
            },
          })}
    />
  );
}

export function SystemUpdateScreen(): JSX.Element {
  return <SystemUpdateScreenView vm={useSystemUpdateViewModel()} />;
}
