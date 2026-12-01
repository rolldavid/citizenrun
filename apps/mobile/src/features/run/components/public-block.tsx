import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Dialog } from '@/ui/components/dialog';
import { GroupCard } from '@/ui/components/group-card';
import { Notice } from '@/ui/components/notice';
import { Rule } from '@/ui/components/rule';
import { SectionHeader } from '@/ui/components/section-header';
import { Switch } from '@/ui/components/switch';
import { space } from '@/ui/tokens';

import { errorSentence } from './present-run-plan';
import { UNDER } from './run-plan-parts';
import type { BlockProps, WriteState } from './run-plan-parts';

const BETWEEN: ViewStyle = { marginVertical: space.x3 };

/**
 * Block 13: whether the run is listed on the office page, asked before it is made public and
 * turned off at once; why a public run was refused; and whether alerts name the office. Offline,
 * each switch says what it needs in place of its helper.
 */
export function PublicBlock({ data, t, writable, stale }: BlockProps & WriteState): JSX.Element {
  const { declaration, errorCode, saving } = data;
  const [asking, setAsking] = useState(false);
  const offline = t('common:states.offlineAction');
  const refused =
    errorCode === 'account_too_new' ||
    errorCode === 'public_limit' ||
    errorCode === 'declaration_hidden'
      ? errorCode
      : null;
  const close = (): void => {
    setAsking(false);
  };
  return (
    <View>
      <SectionHeader label={t('run:section.public')} />
      <GroupCard>
        <Switch
          label={t('run:public.label')}
          helper={stale ? offline : t('run:public.helper')}
          value={declaration.isPublic}
          busy={saving === 'public'}
          disabled={!writable}
          onChange={(next) => {
            if (next) {
              setAsking(true);
            } else {
              data.onSetPublic(false);
            }
          }}
          testID="run.public-toggle"
        />
        <View style={BETWEEN}>
          <Rule variant="soft" />
        </View>
        <Switch
          label={t('run:alerts.nameOffice')}
          helper={stale ? offline : t('run:alerts.nameOfficeHelper')}
          value={declaration.nameInAlerts}
          busy={saving === 'alerts'}
          disabled={!writable}
          onChange={data.onSetNameInAlerts}
          testID="run.alerts-name-office"
        />
      </GroupCard>
      {refused === null ? null : (
        <View style={UNDER}>
          <Notice kind="error" text={errorSentence(refused, t)} testID="run.public-error" />
        </View>
      )}
      <Dialog
        open={asking}
        onClose={close}
        title={t('run:public.confirmTitle')}
        body={t('run:public.confirmBody')}
        actions={[
          {
            label: t('common:cancel'),
            variant: 'quiet',
            onPress: close,
            testID: 'run.public-cancel',
          },
          {
            label: t('run:public.confirm'),
            variant: 'primary',
            onPress: () => {
              close();
              data.onSetPublic(true);
            },
            testID: 'run.public-confirm',
          },
        ]}
        testID="run.public-dialog"
      />
    </View>
  );
}
