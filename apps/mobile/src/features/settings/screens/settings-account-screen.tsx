import { assertNever, formatDate } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';
import { useCallback, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { AddEmailLayer, ReauthLayer, SignInFirstLayer } from '@/features/auth';
import { errorText } from '@/features/settings/components/error-text';
import { KeepChatsPart } from '@/features/settings/components/private-chats-late';
import { SettingsFrame, SettingsGroup } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import type { SettingsT } from '@/features/settings/components/settings-translation';
import { useToastOn } from '@/features/settings/components/use-toast-on';
import type { SettingsAccountViewModel } from '@/features/settings/view-models/settings-account.types';
import { useSettingsAccountViewModel } from '@/features/settings/view-models/use-settings-account-view-model';
import { localDateOf } from '@/features/settings/components/instant-text';
import { CHATS_PASSKEY_OPEN } from '@/lib/chats-passkey-open';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { ListRow } from '@/ui/components/list-row';
import type { ListRowProps } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { space } from '@/ui/tokens';

/** What the person is asked before it is taken off: its name, and what the yes does. */
type Removal = { name: string; run: () => void };

type SignInMethod = Me['signInMethods'][number];

const WARNING: ViewStyle = { marginTop: space.x3, marginBottom: space.x2 };
const GROUP: ViewStyle = { marginTop: space.x6 };
const UNDER_HEAD: ViewStyle = { marginTop: space.x2, alignItems: 'flex-start' };

/** A way of signing in, by its name and the id its row is found by. */
function methodRow(method: SignInMethod, t: SettingsT): { title: string; testID: string } {
  switch (method) {
    case 'email':
      return { title: t('settings:account.method.email'), testID: 'settings.account-method-email' };
    case 'apple':
      return { title: t('settings:account.method.apple'), testID: 'settings.account-method-apple' };
    case 'google':
      return {
        title: t('settings:account.method.google'),
        testID: 'settings.account-method-google',
      };
    default:
      return assertNever(method);
  }
}

/**
 * SCR-settings-account: the account's email, the ways it signs in, and the way to end every
 * session, which asks first. Only the server's yes ends this one, so a failure says so and the
 * person stays signed in.
 */
export function SettingsAccountScreenView({ vm }: { vm: SettingsAccountViewModel }): JSX.Element {
  const { t, i18n } = useTranslation(SETTINGS_NAMESPACES);
  const [asking, setAsking] = useState(false);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [isRemovalOpen, setRemovalOpen] = useState(false);
  const logoutAllError = vm.status === 'ready' ? vm.data.logoutAll.errorCode : null;

  useToastOn(logoutAllError !== null, {
    kind: 'error',
    text: errorText(logoutAllError ?? 'generic', t),
  });

  const ask = useCallback(() => {
    setAsking(true);
  }, []);
  const wayError = vm.status === 'ready' ? vm.data.ways.errorCode : null;
  useToastOn(wayError !== null, {
    kind: 'error',
    text:
      wayError === 'passkey_here'
        ? t('settings:account.passkeyHere')
        : errorText(wayError ?? 'generic', t),
  });

  const close = (): void => {
    setAsking(false);
  };
  const closeRemoval = (): void => {
    setRemovalOpen(false);
  };

  /** The Remove at the end of a row; nothing where the way in stays. */
  const removeButton = (
    name: string,
    run: (() => void) | null,
    {
      busy,
      disabled,
      testID,
      onAsk,
    }: { busy: boolean; disabled: boolean; testID: string; onAsk?: () => void },
  ): Pick<ListRowProps, 'trailing'> =>
    run === null
      ? {}
      : {
          trailing: {
            kind: 'action',
            node: (
              <Button
                variant="secondary"
                size="sm"
                label={t('settings:account.remove')}
                accessibilityLabel={t('settings:account.removeNamed', { name })}
                onPress={() => {
                  onAsk?.();
                  setRemoval({ name, run });
                  setRemovalOpen(true);
                }}
                busy={busy}
                disabled={disabled}
                testID={testID}
              />
            ),
          },
        };

  return (
    <SettingsFrame
      state={vm}
      title={t('settings:row.account')}
      parentHref="/settings"
      firstGroup={t('settings:account.email')}
      testID="settings.account"
    >
      {(data, stale) => {
        const { me, ways } = data;
        const { change } = ways;
        const isWaiting = stale || change !== null;
        return (
          <>
            <SettingsGroup label={t('settings:account.email')} first={true}>
              {me.email !== null ? (
                <ListRow
                  title={me.email}
                  size="compact"
                  {...removeButton(t('settings:account.method.email'), ways.onRemoveEmail, {
                    busy: change?.kind === 'method' && change.method === 'email',
                    disabled: isWaiting,
                    testID: 'settings.account-remove-email',
                  })}
                  divider={false}
                  testID="settings.account-email"
                />
              ) : stale ? (
                // Adding an email needs a connection: the row says so and takes no press.
                <ListRow
                  title={t('settings:account.addEmail')}
                  trailing={{ kind: 'value', text: t('common:states.offlineAction') }}
                  divider={false}
                  testID="settings.account-add-email"
                />
              ) : (
                <ListRow
                  title={t('settings:account.addEmail')}
                  trailing={{ kind: 'chevron' }}
                  onPress={data.onOpenAddEmail}
                  divider={false}
                  testID="settings.account-add-email"
                />
              )}
              {me.emailStatus === 'ok' ? null : (
                <View style={WARNING}>
                  <Notice
                    kind="warning"
                    text={t(`settings:account.emailStatus.${me.emailStatus}`)}
                  />
                </View>
              )}
            </SettingsGroup>
            <SettingsGroup label={t('settings:account.methods')}>
              {ways.passkeys.map(({ id, manager, createdAt, onRemove }) => {
                const day = localDateOf(createdAt);
                const name = manager ?? t('settings:account.method.passkey');
                return (
                  <ListRow
                    key={id}
                    title={name}
                    {...(day === null
                      ? {}
                      : {
                          subtitle: t('settings:account.passkeyAdded', {
                            date: formatDate(day, i18n.language, 'long'),
                          }),
                        })}
                    size="compact"
                    {...removeButton(name, onRemove, {
                      busy: change?.kind === 'passkey' && change.id === id,
                      disabled: isWaiting,
                      testID: 'settings.account-remove-passkey',
                      onAsk: ways.onAskRemovePasskey,
                    })}
                    testID="settings.account-passkey"
                  />
                );
              })}
              {me.signInMethods.map((method, index) => {
                const row = methodRow(method, t);
                return (
                  <ListRow
                    key={method}
                    title={row.title}
                    size="compact"
                    divider={index < me.signInMethods.length - 1}
                    {...(method === 'google'
                      ? removeButton(row.title, ways.onRemoveGoogle, {
                          busy: change?.kind === 'method' && change.method === 'google',
                          disabled: isWaiting,
                          testID: 'settings.account-remove-google',
                        })
                      : {})}
                    testID={row.testID}
                  />
                );
              })}
              {ways.onAddPasskey === null ? null : (
                <ListRow
                  title={
                    ways.passkeys.length === 0
                      ? t('settings:account.addPasskey')
                      : t('settings:account.addAnotherPasskey')
                  }
                  {...(stale
                    ? { trailing: { kind: 'value', text: t('common:states.offlineAction') } }
                    : { trailing: { kind: 'chevron' }, onPress: ways.onAddPasskey })}
                  testID="settings.account-add-passkey"
                />
              )}
            </SettingsGroup>
            <View style={GROUP}>
              <SectionHeader label={t('settings:account.sessions')} level={2} />
              <View style={UNDER_HEAD}>
                <Button
                  variant="secondary"
                  label={stale ? t('common:states.offlineAction') : t('settings:account.logoutAll')}
                  onPress={data.keepFirst?.onAsk ?? ask}
                  busy={data.logoutAll.status === 'sending'}
                  disabled={stale}
                  testID="settings.logout-all"
                />
              </View>
            </View>
            <Dialog
              open={asking}
              onClose={close}
              title={t('settings:account.logoutAllTitle')}
              body={
                data.chatsElsewhere === null
                  ? t('settings:account.logoutAllBody')
                  : data.chatsElsewhere === 'removed'
                    ? t('settings:account.logoutAllBodyChats')
                    : t('settings:account.logoutAllBodyPasskey')
              }
              actions={[
                {
                  label: t('common:cancel'),
                  variant: 'quiet',
                  onPress: close,
                  testID: 'settings.logout-all-cancel',
                },
                {
                  label: t('settings:account.logoutAllConfirm'),
                  variant: 'primary',
                  onPress: () => {
                    close();
                    data.onLogoutAll();
                  },
                  testID: 'settings.logout-all-confirm',
                },
              ]}
              testID="settings.logout-all-dialog"
            />
            {data.keepFirst === null ? null : (
              <KeepChatsPart
                vm={data.keepFirst.vm}
                before={{
                  label: t('settings:account.logoutAllConfirm'),
                  body: t('settings:account.logoutAllBodyChats'),
                }}
                onMissing={ask}
              />
            )}
            <Dialog
              open={isRemovalOpen}
              onClose={closeRemoval}
              title={t('settings:account.removeTitle', { name: removal?.name ?? '' })}
              actions={[
                {
                  label: t('common:cancel'),
                  variant: 'quiet',
                  onPress: closeRemoval,
                  testID: 'settings.account-remove-cancel',
                },
                {
                  label: t('settings:account.remove'),
                  variant: 'destructive',
                  onPress: () => {
                    closeRemoval();
                    removal?.run();
                  },
                  testID: 'settings.account-remove-confirm',
                },
              ]}
              testID="settings.account-remove-dialog"
            />
            <AddEmailLayer
              title={t('settings:account.addEmail')}
              stage={data.addEmail.stage}
              email={data.addEmail.email}
              code={data.addEmail.code}
              onClose={data.onCloseAddEmail}
            />
            <ReauthLayer vm={data.reauth} />
          </>
        );
      }}
    </SettingsFrame>
  );
}

export function SettingsAccountScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsAccountViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('settings:row.account') })}</head.Title>
      <SettingsAccountScreenView vm={vm} />
      {CHATS_PASSKEY_OPEN ? <SignInFirstLayer /> : null}
    </>
  );
}
