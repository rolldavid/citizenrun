import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { SEALED, dayText } from '@/lib/private-chats';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { Disclosure } from '@/ui/components/disclosure';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { DevicesReady, OwnDevice } from '../view-models/sealed.types';

import { KeepChoice } from './keep-choice';
import { AddLayer } from './layers';
import { deviceLine, deviceText } from './present-sealed';
import { useSealedCtx } from './use-sealed-ctx';
import { useSealedToast } from './use-sealed-toast';

const PAGE: ViewStyle = { gap: space.x6 };
const PART: ViewStyle = { gap: space.x3 };
const BUTTON: ViewStyle = { alignItems: 'flex-start' };

/** The question before a device is taken off. Keeping it comes first. */
function RemoveDialog({ data }: { data: DevicesReady }): JSX.Element {
  const { t } = useSealedCtx();
  const { removing } = data;
  // A dialog that is closing keeps its question.
  const [asked, setAsked] = useState<OwnDevice | null>(removing?.device ?? null);
  if (removing !== null && removing.device !== asked) setAsked(removing.device);
  return (
    <Dialog
      open={removing !== null}
      onClose={data.onKeepDevice}
      size="sm"
      title={
        asked === null
          ? ''
          : t('sealed:settings.removeTitle', { device: deviceText(asked.name, t) })
      }
      body={t('sealed:settings.removeBody')}
      dismissible={removing?.busy !== true}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: data.onKeepDevice,
          disabled: removing?.busy === true,
          testID: 'sealed.remove-cancel',
        },
        {
          label: t('sealed:settings.remove'),
          variant: 'destructive',
          onPress: data.onRemove,
          busy: removing?.busy === true,
          testID: 'sealed.remove-confirm',
        },
      ]}
      testID="sealed.remove-dialog"
    />
  );
}

function Recovery({ data, stale }: { data: DevicesReady; stale: boolean }): JSX.Element {
  const { t } = useSealedCtx();
  const others = data.devices.some(({ isThis, name }) => !isThis && name.kind !== 'recovery');
  switch (data.recovery) {
    case 'ready':
      return (
        <Disclosure
          labels={{ open: t('sealed:settings.ready'), close: t('sealed:settings.ready') }}
          icon="info"
          quiet={true}
          testID="sealed.recovery-ready"
        >
          <Text role="body">{t('sealed:settings.readyHow')}</Text>
        </Disclosure>
      );
    case 'unavailable':
      return <Text role="body">{t('sealed:settings.unavailable')}</Text>;
    case 'stale':
    case 'off':
    case 'saving':
      return (
        <>
          <Text role="body">
            {data.recovery === 'stale'
              ? t('sealed:settings.stale')
              : others
                ? t('sealed:settings.elsewhere')
                : t('sealed:settings.onlyHere')}
          </Text>
          <View style={BUTTON}>
            <Button
              variant="secondary"
              label={t('sealed:settings.protect')}
              busy={data.recovery === 'saving'}
              disabled={stale}
              onPress={data.onProtect}
              testID="sealed.protect"
            />
          </View>
        </>
      );
  }
}

function Part({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <View style={PART}>
      <SectionHeader label={label} level={2} />
      {children}
    </View>
  );
}

/**
 * The settings page of private chats: the devices they are on, the way to one more, and what
 * happens when the phone changes. In a browser also what this one keeps.
 */
export function DevicesPage({ data, stale }: { data: DevicesReady; stale: boolean }): JSX.Element {
  const ctx = useSealedCtx();
  const { t } = ctx;
  useSealedToast(data.toast);
  const isFull =
    data.devices.filter(({ name }) => name.kind !== 'recovery').length >= SEALED.devicesMost;

  return (
    <View style={PAGE}>
      <Text role="body">{t('sealed:settings.intro')}</Text>
      <View style={PART}>
        {data.isUnsure ? (
          <Notice kind="warning" text={t('sealed:settings.unsure')} testID="sealed.unsure" />
        ) : null}
        <View>
          {data.devices.map((device) => {
            const name = deviceText(device.name, t);
            return (
              <ListRow
                key={device.id}
                title={name}
                subtitle={
                  <Text role="caption" tone="secondary">
                    {deviceLine(device, ctx)}
                  </Text>
                }
                {...(device.isThis || device.leaving || data.removesFrom !== null
                  ? {}
                  : {
                      trailing: {
                        kind: 'action',
                        node: (
                          <Button
                            variant="quiet"
                            size="sm"
                            label={t('sealed:settings.remove')}
                            accessibilityLabel={t('sealed:settings.removeNamed', { device: name })}
                            disabled={stale}
                            onPress={() => {
                              data.onAskRemove(device.id);
                            }}
                            testID="sealed.remove"
                          />
                        ),
                      } as const,
                    })}
                testID="sealed.device"
              />
            );
          })}
        </View>
        {data.removesFrom === null ? null : (
          <Text role="caption" tone="secondary" testID="sealed.removes-from">
            {t('sealed:settings.tooNew', { date: dayText(data.removesFrom, ctx) })}
          </Text>
        )}
        {isFull ? (
          <Text role="caption" tone="secondary" testID="sealed.devices-full">
            {t('sealed:settings.full', { n: SEALED.devicesMost })}
          </Text>
        ) : (
          <View style={BUTTON}>
            <Button
              variant="secondary"
              label={t('sealed:link.add')}
              disabled={stale}
              onPress={data.onAdd}
              testID="sealed.add"
            />
          </View>
        )}
      </View>
      <Part label={t('sealed:settings.recovery')}>
        <Recovery data={data} stale={stale} />
      </Part>
      {data.keep === null ? null : (
        <Part label={t('sealed:settings.browser')}>
          <KeepChoice keep={data.keep} labelHidden={true} onKeep={data.onKeep} />
        </Part>
      )}
      <RemoveDialog data={data} />
      {data.add === null ? null : <AddLayer vm={data.add} />}
    </View>
  );
}
