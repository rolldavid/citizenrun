import { assertNever } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { AUTH_NAMESPACES } from '@/features/auth/components/auth-translation';
import type { AuthT } from '@/features/auth/components/auth-translation';
import { AuthScreen, WholeWindow } from '@/features/auth/components/auth-screen';
import type { AuthScreenProps } from '@/features/auth/components/auth-screen';
import {
  CodeBoxes,
  NoEmailLine,
  RESEND_TEST_ID,
  useResend,
  verifyButton,
} from '@/features/auth/components/code-control';
import { EmailField, isEmailAddress } from '@/features/auth/components/email-field';
import { LegalLine } from '@/features/auth/components/legal-line';
import { signInNoticeText } from '@/features/auth/components/notice-text';
import { ProviderButtons } from '@/features/auth/components/provider-buttons';
import { stateNameKey } from '@/features/auth/components/state-name';
import type { SignInViewModel } from '@/features/auth/view-models/sign-in.types';
import { useSignInViewModel } from '@/features/auth/view-models/use-sign-in-view-model';
import {
  AdultsOnlyScreenView,
  UnavailableInStateScreenView,
  stateUnavailableViewModel,
} from '@/features/system';
import { useFacesSettled } from '@/ui/use-faces-settled';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { Select } from '@/ui/components/select';
import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

type StageProps = { vm: SignInViewModel };

const TEST_ID = 'auth.sign-in';
const LEGAL: ViewStyle = { marginTop: space.x4, alignItems: 'center' };
/** The ways in stand one above the other. */
const WAYS: ViewStyle = { gap: space.x3, marginTop: space.x4 };

/** What every stage gives the frame: the step bar comes with the account a new person makes. */
function frameOf(vm: SignInViewModel): Pick<AuthScreenProps, 'step' | 'offline' | 'testID'> {
  return { step: vm.signingUp ? 1 : null, offline: vm.offline, testID: TEST_ID };
}

/** The first stage's heading, and what was asked for that needs an account. */
function wordsFor(
  { reason, joinsOpen }: Pick<SignInViewModel, 'reason' | 'joinsOpen'>,
  t: AuthT,
): { title: string; body?: string } {
  const title = t('auth:methods.title');
  switch (reason) {
    case null:
      return { title };
    case 'campaigns':
      return { title, body: t('auth:methods.reason.campaigns') };
    case 'chats':
      return { title, body: t('auth:methods.reason.chats') };
    case 'activity':
      return { title, body: t('auth:methods.reason.activity') };
    case 'profile':
      return { title, body: t('auth:methods.reason.profile') };
    case 'settings':
      return { title, body: t('auth:methods.reason.settings') };
    case 'discussion':
      // An address says nothing of who may join, so the page promises it only where it is known.
      return {
        title: t('auth:methods.chatTitle'),
        body:
          joinsOpen === true
            ? t('auth:methods.reason.discussion')
            : t('auth:methods.reason.seeDiscussion'),
      };
    case 'discuss':
      // A press on Discuss comes here only where joining was not known to be paused.
      return {
        title: t('auth:methods.chatTitle'),
        body:
          joinsOpen === false
            ? t('auth:methods.reason.seeDiscussion')
            : t('auth:methods.reason.discuss'),
      };
    default:
      return assertNever(reason);
  }
}

/** The heading and the way out of every screen a person can start on. */
function startOf(vm: SignInViewModel, t: AuthT, locale: string) {
  return {
    ...frameOf(vm),
    ...wordsFor(vm, t),
    notice: vm.notice === null ? null : signInNoticeText(vm.notice, t, locale),
    // Without a connection one button says so in place of all the ways in.
    action: vm.offline
      ? { label: t('common:states.offlineAction'), disabled: true, testID: 'auth.offline' }
      : null,
    after: <Legal vm={vm} />,
  } as const;
}

/** An account can begin with every way in, so every one stands over this sentence (D-1220). */
function Legal({ vm }: StageProps): JSX.Element {
  return (
    <View style={LEGAL}>
      <LegalLine
        links={vm.legalLinks}
        testIDs={{ terms: 'auth.methods-terms', privacy: 'auth.methods-privacy' }}
      />
    </View>
  );
}

/**
 * `methods`: the first screen of sign-in and of sign-up. The ways in, one button each: a passkey,
 * a provider's account, an address (D-1231). A provider chosen in the sign-up prompt has the focus where
 * only a press on its own button may begin it.
 */
function MethodsStage({ vm }: StageProps): JSX.Element {
  const { t, i18n } = useTranslation(AUTH_NAMESPACES);
  const { chosenMethod, passkey, providersBusy } = vm;
  const [isPasskeyPressed, setPasskeyPressed] = useState(chosenMethod === 'passkey');
  const chosen = chosenMethod === 'apple' || chosenMethod === 'google' ? chosenMethod : null;
  return (
    <AuthScreen
      {...startOf(vm, t, i18n.language)}
      first={true}
      onBack={vm.canLeave ? vm.onBack : null}
      controlTakesFocus={chosen !== null}
      otherWay={
        vm.offline ? null : (
          <View style={WAYS}>
            {passkey === null ? null : (
              <Button
                variant="primary"
                size="lg"
                fullWidth={true}
                icon="key"
                label={t('auth:methods.passkey')}
                onPress={() => {
                  setPasskeyPressed(true);
                  passkey.onPress();
                }}
                busy={providersBusy && isPasskeyPressed}
                disabled={providersBusy && !isPasskeyPressed}
                testID="auth.passkey-button"
              />
            )}
            <ProviderButtons
              appleButton={vm.appleButton}
              googleButton={vm.googleButton}
              room={vm.providersRoom}
              chosen={chosen}
            />
            <Button
              variant="secondary"
              size="lg"
              fullWidth={true}
              label={t('auth:methods.email')}
              onPress={vm.onOpenEmail}
              disabled={providersBusy}
              testID="auth.email-open"
            />
          </View>
        )
      }
    >
      {null}
    </AuthScreen>
  );
}

type PasskeyStageProps = StageProps & { passkey: NonNullable<SignInViewModel['passkey']> };

/**
 * `passkey`: none was found at once, and a browser does not say whether there is one. The person does:
 * no passkey is ever made because none was found (D-1222).
 */
function PasskeyStage({ vm, passkey }: PasskeyStageProps): JSX.Element {
  const { t, i18n } = useTranslation(AUTH_NAMESPACES);
  const [pressed, setPressed] = useState<'create' | 'signIn' | null>(null);
  const stateOf = (way: 'create' | 'signIn'): { busy: boolean; disabled: boolean } => ({
    busy: vm.providersBusy && pressed === way,
    disabled: vm.providersBusy && pressed !== way,
  });
  return (
    <AuthScreen
      {...startOf(vm, t, i18n.language)}
      onBack={vm.onBack}
      otherWay={
        vm.offline ? null : (
          <View style={WAYS}>
            <Button
              variant="primary"
              size="lg"
              fullWidth={true}
              label={t('auth:passkey.create')}
              onPress={() => {
                setPressed('create');
                passkey.onCreate();
              }}
              {...stateOf('create')}
              testID="auth.passkey-create"
            />
            <Button
              variant="secondary"
              size="lg"
              fullWidth={true}
              label={t('auth:passkey.signIn')}
              onPress={() => {
                setPressed('signIn');
                passkey.onSignIn();
              }}
              {...stateOf('signIn')}
              testID="auth.passkey-sign-in"
            />
          </View>
        )
      }
    >
      {null}
    </AuthScreen>
  );
}

type EmailStageProps = StageProps & {
  /** What is typed in the email field. */
  address: string;
  onChangeAddress: (address: string) => void;
};

/** `email`: the address a code is sent to, typed without a press on its field. */
function EmailStage({ vm, address, onChangeAddress }: EmailStageProps): JSX.Element {
  const { t, i18n } = useTranslation(AUTH_NAMESPACES);
  // Sent on as something that is no address, and not changed since.
  const [refused, setRefused] = useState(false);
  const { email } = vm;
  const { breakpoint } = useBreakpoint();
  // Under the hero's band on a phone, where the app has just been opened, the field waits.
  const [takesFocus] = useState(vm.canLeaveEmail || breakpoint !== 'compact');
  const submit = (): void => {
    if (vm.offline || email.status === 'sending') return;
    if (!isEmailAddress(address)) {
      setRefused(true);
      return;
    }
    email.onSubmit(address.trim());
  };
  return (
    <AuthScreen
      {...startOf(vm, t, i18n.language)}
      first={vm.passkey === null && vm.appleButton === null && vm.googleButton === null}
      onBack={vm.canLeaveEmail ? vm.onBack : null}
      controlTakesFocus={takesFocus}
      action={{
        label: t('auth:methods.email'),
        onPress: submit,
        busy: email.status === 'sending',
        testID: 'auth.email-continue',
      }}
    >
      <EmailField
        value={address}
        onChangeText={(typed) => {
          onChangeAddress(typed);
          setRefused(false);
        }}
        onSubmit={submit}
        errorCode={email.errorCode}
        retryAfterSeconds={email.retryAfterSeconds}
        notAnAddress={refused}
        autoFocus={takesFocus}
        testID="auth.email-field"
      />
    </AuthScreen>
  );
}

type CodeStageProps = StageProps & { code: NonNullable<SignInViewModel['code']> };

/** `code`: the six digits. They live here, are emptied by a wrong code, and go when the stage does. */
function CodeStage({ vm, code }: CodeStageProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const [value, setValue] = useState('');
  const [answered, setAnswered] = useState(code.status);
  if (answered !== code.status) {
    setAnswered(code.status);
    // A code that turned out wrong is typed again from the first box.
    if (code.status === 'wrong') {
      setValue('');
    }
  }
  const resend = useResend(code);
  const spent = code.status === 'locked' || code.status === 'expired';

  return (
    <AuthScreen
      {...frameOf(vm)}
      onBack={vm.onBack}
      title={t('auth:code.title')}
      body={t('auth:code.sentToStep', { email: code.sentTo })}
      controlTakesFocus={!spent}
      action={{
        ...verifyButton(code, value, t),
        testID: 'auth.code-verify',
      }}
      quiet={[{ ...resend, testID: RESEND_TEST_ID }]}
      after={
        <NoEmailLine
          code={code}
          ways={{
            apple: vm.providersDrawn && vm.appleButton !== null,
            google: vm.providersDrawn && vm.googleButton !== null,
          }}
          align="center"
        />
      }
    >
      <CodeBoxes
        code={code}
        value={value}
        onChangeText={setValue}
        autoFocus={true}
        fills={true}
        testIDs={{ field: 'auth.code-field' }}
      />
    </AuthScreen>
  );
}

/** `checkingAge` and `finishing`: the app is working, and asks nothing. */
function WaitingStage({ vm }: StageProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  return (
    <AuthScreen
      {...frameOf(vm)}
      onBack={null}
      title={vm.signingUp ? t('auth:wait.title') : t('auth:wait.signingIn')}
      action={null}
    >
      <Skeleton shape="line" lines={2} />
    </AuthScreen>
  );
}

type StateStageProps = StageProps & { statePicker: NonNullable<SignInViewModel['statePicker']> };

/** `state`: where the person lives, asked once and only where a state's rule differs. */
function StateStage({ vm, statePicker }: StateStageProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const [chosen, setChosen] = useState<string | null>(null);
  // Each state under its name, in the order of the names.
  const options = statePicker.codes
    .flatMap((code) => {
      const key = stateNameKey(code);
      return key === null ? [] : [{ value: code, label: t(key) }];
    })
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));

  return (
    <AuthScreen
      {...frameOf(vm)}
      onBack={vm.onBack}
      title={t('auth:state.title')}
      body={t('auth:state.body')}
      action={{
        label: chosen === null ? t('auth:state.needState') : t('auth:state.continue'),
        onPress: () => {
          if (chosen !== null) {
            statePicker.onSubmit(chosen);
          }
        },
        disabled: chosen === null,
        testID: 'auth.state-continue',
      }}
    >
      <Select
        label={t('auth:state.label')}
        placeholder={t('auth:state.placeholder')}
        value={chosen}
        options={options}
        onChange={setChosen}
        testID="auth.state-select"
      />
    </AuthScreen>
  );
}

/**
 * One stage at a time; a stage whose own part of the view-model is missing asks nothing. The address
 * typed lives here, so the way back from the code finds it in its field. It is in memory alone and
 * goes when the person leaves the screen, or is told that they may not go on.
 */
function Stage({ vm }: StageProps): JSX.Element {
  const [address, setAddress] = useState('');
  switch (vm.stage) {
    case 'methods':
      return <MethodsStage vm={vm} />;
    case 'passkey':
      return vm.passkey === null ? (
        <MethodsStage vm={vm} />
      ) : (
        <PasskeyStage vm={vm} passkey={vm.passkey} />
      );
    case 'email':
      return <EmailStage vm={vm} address={address} onChangeAddress={setAddress} />;
    case 'code':
      return vm.code === null ? <WaitingStage vm={vm} /> : <CodeStage vm={vm} code={vm.code} />;
    case 'checkingAge':
    case 'finishing':
      return <WaitingStage vm={vm} />;
    case 'state':
      return vm.statePicker === null ? (
        <WaitingStage vm={vm} />
      ) : (
        <StateStage vm={vm} statePicker={vm.statePicker} />
      );
    default:
      return assertNever(vm.stage);
  }
}

/**
 * SCR-sign-in and SCR-welcome: every sign-in and the first step of sign-up, on one screen that moves
 * stage by stage. A stage is one heading, one control and one button, and the next stage replaces it
 * with a cut. While the person may not go on, the screen that says why stands in place of the stages.
 */
export function SignInScreenView({ vm }: { vm: SignInViewModel }): JSX.Element {
  if (vm.blocked === 'adultsOnly') {
    return (
      <WholeWindow>
        <AdultsOnlyScreenView vm={{ onClose: vm.onBack }} />
      </WholeWindow>
    );
  }
  if (vm.blocked !== null) {
    return (
      <WholeWindow>
        <UnavailableInStateScreenView
          vm={stateUnavailableViewModel({
            stateCode: vm.blocked.stateUnavailable,
            signedIn: false,
            onBack: vm.onBack,
          })}
        />
      </WholeWindow>
    );
  }
  return <Stage vm={vm} />;
}

export function SignInScreen({ next }: { next: string | null }): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const vm = useSignInViewModel({ next });
  // The view the server drew of this page goes once the app's own stands in its faces (E-WEB-05).
  const settled = useFacesSettled(true);
  usePublicHeroRemoval({ tookPageData: true, chromeShown: false, ready: settled, list: TEST_ID });
  return (
    <>
      <head.Title>
        {t('common:documentTitle', { title: t('auth:methods.documentTitle') })}
      </head.Title>
      <SignInScreenView vm={vm} />
    </>
  );
}
