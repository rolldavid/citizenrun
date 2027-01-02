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
import { instantTime, localDateOf } from '@/features/settings/components/instant-text';
import { CHATS_PASSKEY_OPEN } from '@/lib/chats-passkey-open';
import { dayOf } from '@/lib/day-after';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { ListRow } from '@/ui/components/list-row';
import type { ListRowProps } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { space } from '@/ui/tokens';

type Ways = Extract<SettingsAccountViewModel, { status: 'ready' }>['data']['ways'];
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

/** A way in that was taken off, by the name its row had. */
function removedName(removed: NonNullable<Ways['removed']>, t: SettingsT): string {
  return removed.kind === 'passkey'
    ? (removed.manager ?? t('settings:account.method.passkey'))
    : removed.method === 'google'
      ? methodRow('google', t).title
      : t('settings:account.email');
}

/** What the sign-in again is for: the question that "Remove" asks (D-1235). */
function sheetTitle(confirms: string | null, ways: Ways, t: SettingsT): { title?: string } {
  if (confirms === 'sessions') return { title: t('settings:account.logoutAllTitle') };
  const passkey = ways.passkeys.find(({ id }) => confirms === `passkey:${id}`);
  const name =
    passkey !== undefined
      ? (passkey.manager ?? t('settings:account.method.passkey'))
      : confirms === 'google'
        ? methodRow('google', t).title
        : confirms === 'email'
          ? t('settings:account.email')
          : null;
  return name === null ? {} : { title: t('settings:account.removeTitle', { name }) };
}

/**
 * SCR-settings-account: the account's email, the ways it signs in, and the way to end every
 * session, which asks first. Only the server's yes ends this one, so a failure says so and the
 * person stays signed in.
 */
export function SettingsAccountScreenView({ vm }: { vm: SettingsAccountViewModel }): JSX.Element {
  const { t, i18n } = useTranslation(SETTINGS_NAMESPACES);
  const [asking, setAsking] = useState(false);
  const logoutAllError = vm.status === 'ready' ? vm.data.logoutAll.errorCode : null;

  useToastOn(logoutAllError !== null, {
    kind: 'error',
    text: errorText(logoutAllError ?? 'generic', t),
  });

  const othersOut = vm.status === 'ready' && vm.data.logoutAll.othersOut;
  useToastOn(othersOut, { kind: 'success', text: t('settings:account.othersOut') });

  const ask = useCallback(() => {
    setAsking(true);
  }, []);
  const wayError = vm.status === 'ready' ? vm.data.ways.error : null;
  useToastOn(wayError !== null, {
    kind: 'error',
    text:
      wayError?.code === 'passkey_here'
        ? t('settings:account.passkeyHere')
        : errorText(wayError?.code ?? 'generic', t, {
            seconds: wayError?.retryAfterSeconds ?? null,
            locale: i18n.language,
          }),
  });

  const removed = vm.status === 'ready' ? vm.data.ways.removed : null;
  useToastOn(removed !== null, {
    kind: 'success',
    text: removed === null ? '' : t('settings:account.removed', { name: removedName(removed, t) }),
  });

  const close = (): void => {
    setAsking(false);
  };

  /** The Remove at the end of a row; nothing where the way in stays. */
  const removeButton = (
    name: string,
    run: (() => void) | null,
    { busy, disabled, testID }: { busy: boolean; disabled: boolean; testID: string },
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
                onPress={run}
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
        const { change, waiting } = ways;
        const isWaiting = stale || change !== null;
        const { stays } = data.logoutAll;
        const until = stays === null ? null : instantTime(stays.until, i18n.language);
        return (
          <>
            <SettingsGroup label={t('settings:account.email')} first={true}>
              {me.email !== null ? (
                <ListRow
                  title={me.email}
                  size="compact"
                  {...removeButton(t('settings:account.email'), ways.onRemoveEmail, {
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
                    })}
                    testID="settings.account-passkey"
                  />
                );
              })}
              {ways.notKept === null ? null : (
                <View style={WARNING}>
                  {ways.notKept.onAgain === null ? (
                    <Notice
                      kind="warning"
                      text={t('settings:account.passkeyNoChats')}
                      testID="settings.account-not-kept"
                    />
                  ) : (
                    <Notice
                      kind="warning"
                      text={t('settings:account.passkeyNotKept')}
                      action={{
                        label: t('common:device.tryAgain'),
                        onPress: ways.notKept.onAgain,
                        testID: 'settings.account-keep-again',
                      }}
                      testID="settings.account-not-kept"
                    />
                  )}
                </View>
              )}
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
              {waiting === null ? null : (
                <ListRow
                  title={
                    waiting.kind === 'passkey'
                      ? t('settings:account.method.passkey')
                      : t('settings:account.email')
                  }
                  subtitle={t('settings:account.worksFrom', {
                    date: dayOf(new Date(waiting.startsAt), i18n.language),
                  })}
                  size="compact"
                  trailing={{
                    kind: 'action',
                    node: (
                      <Button
                        variant="secondary"
                        size="sm"
                        label={t('common:cancel')}
                        onPress={waiting.onCancel}
                        busy={change?.kind === 'cancelling'}
                        disabled={isWaiting}
                        testID="settings.account-waiting-cancel"
                      />
                    ),
                  }}
                  testID="settings.account-waiting"
                />
              )}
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
              {stays === null || until === null ? null : (
                <View style={WARNING}>
                  {stays.onTouch === null || stale ? (
                    <Notice
                      kind="info"
                      text={t('settings:account.oneStays', { time: until })}
                      testID="settings.account-stays"
                    />
                  ) : (
                    <Notice
                      kind="info"
                      text={t('settings:account.oneStaysPasskey', { time: until })}
                      action={{
                        label: t('settings:account.usePasskey'),
                        onPress: stays.onTouch,
                        testID: 'settings.account-stays-passkey',
                      }}
                      testID="settings.account-stays"
                    />
                  )}
                </View>
              )}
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
            <AddEmailLayer
              title={t('settings:account.addEmail')}
              stage={data.addEmail.stage}
              email={data.addEmail.email}
              code={data.addEmail.code}
              onClose={data.onCloseAddEmail}
            />
            <ReauthLayer vm={data.reauth} {...sheetTitle(data.reauth.confirms, ways, t)} />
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
