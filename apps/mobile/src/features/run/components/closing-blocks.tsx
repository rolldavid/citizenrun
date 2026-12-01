import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Checkbox } from '@/ui/components/checkbox';
import { Dialog } from '@/ui/components/dialog';
import { GroupCard } from '@/ui/components/group-card';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { BlockProps, WriteState } from './run-plan-parts';

const PART: ViewStyle = { marginTop: space.x6 };
const STOP: ViewStyle = { marginTop: space.x6, alignItems: 'flex-start' };
const NEEDS: ViewStyle = { marginTop: space.x2 };

/**
 * Blocks 14 to 16: "I have filed", the way to stop running, asked before it is done, and the
 * caution that closes the page.
 */
export function ClosingBlocks({ data, t, writable, stale }: BlockProps & WriteState): JSX.Element {
  const [asking, setAsking] = useState(false);
  const filed = t('run:filed.label');
  const close = (): void => {
    setAsking(false);
  };
  return (
    <View>
      <GroupCard>
        <Checkbox
          checked={data.plan.filed}
          onChange={data.onSetFiled}
          label={filed}
          labelText={filed}
          disabled={!writable || data.saving === 'filed'}
          testID="run.filed"
        />
        {stale ? (
          <View style={NEEDS}>
            <Text role="caption" tone="secondary">
              {t('common:states.offlineAction')}
            </Text>
          </View>
        ) : null}
      </GroupCard>
      <View style={STOP}>
        <Button
          variant="destructive"
          label={stale ? t('common:states.offlineAction') : t('run:withdraw.action')}
          busy={data.saving === 'withdraw'}
          disabled={!writable}
          onPress={() => {
            setAsking(true);
          }}
          testID="run.withdraw"
        />
      </View>
      <View style={PART}>
        <Text role="label">{t('common:confirmBeforeFiling')}</Text>
      </View>
      <Dialog
        open={asking}
        onClose={close}
        title={t('run:withdraw.title')}
        body={t('run:withdraw.body')}
        actions={[
          {
            label: t('common:cancel'),
            variant: 'quiet',
            onPress: close,
            testID: 'run.withdraw-cancel',
          },
          {
            label: t('run:withdraw.confirm'),
            variant: 'destructive',
            onPress: () => {
              close();
              data.onWithdraw();
            },
            testID: 'run.withdraw-confirm',
          },
        ]}
        testID="run.withdraw-dialog"
      />
    </View>
  );
}
