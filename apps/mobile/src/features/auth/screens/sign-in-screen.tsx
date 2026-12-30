import { assertNever, typeRoles } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { TextInputInstance, ViewStyle } from 'react-native';

import { AUTH_NAMESPACES } from '@/features/auth/components/auth-translation';
import type { AuthT } from '@/features/auth/components/auth-translation';
import { AuthScreen, WholeWindow } from '@/features/auth/components/auth-screen';
import type { AuthAction, AuthScreenProps } from '@/features/auth/components/auth-screen';
import {
  CodeBoxes,
  NoEmailLine,
  RESEND_TEST_ID,
  useResend,
  verifyButton,
} from '@/features/auth/components/code-control';
import { EmailField, isEmailAddress } from '@/features/auth/components/email-field';
import { LegalLine, LinkedSentence } from '@/features/auth/components/legal-line';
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
import { Checkbox } from '@/ui/components/checkbox';
import { Select } from '@/ui/components/select';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';

type StageProps = { vm: SignInViewModel };

const TEST_ID = 'auth.sign-in';
const OR: ViewStyle = { marginVertical: space.x3 };
const LEGAL: ViewStyle = { marginTop: space.x4, alignItems: 'center' };
const EMAIL_ACTION: ViewStyle = { marginTop: space.x4 };

/** What every stage gives the frame: the step bar comes with the account a new person makes. */
function frameOf(vm: SignInViewModel): Pick<AuthScreenProps, 'step' | 'offline' | 'testID'> {
  return { step: vm.signingUp ? 1 : null, offline: vm.offline, testID: TEST_ID };
}

/** The word between two ways to sign in; its line is kept while the second is on its way. */
function Or({ shown }: { shown: boolean }): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const scale = Math.max(useBreakpoint().fontScale, useTheme().textScale);
  return (
    <View style={[OR, { minHeight: typeRoles.caption.lineHeight * scale }]} testID="auth.or">
      {shown ? (
        <Text role="caption" tone="secondary" align="center">
          {t('auth:methods.or')}
        </Text>
      ) : null}
    </View>
  );
}

/** The first stage's heading and sentence: what was asked for that needs an account, or a plain welcome. */
function wordsFor(
  { reason, joinsOpen }: Pick<SignInViewModel, 'reason' | 'joinsOpen'>,
  t: AuthT,
): { title: string; body: string } {
  const title = t('auth:methods.title');
  switch (reason) {
    case null:
      return { title, body: t('auth:methods.body') };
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

type MethodsStageProps = StageProps & {
  /** What is typed in the email field. */
  address: string;
  onChangeAddress: (address: string) => void;
};

/**
 * `methods`: the first screen of sign-in and of sign-up. The email field and its button, which
 * always work, then the providers' own buttons where they are offered, and one small line that names
 * the terms and the privacy policy. A provider chosen in the sign-up prompt comes first and has the
 * focus: its own button is what its rules let start it.
 */
function MethodsStage({ vm, address, onChangeAddress }: MethodsStageProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const { breakpoint } = useBreakpoint();
  // Sent on as something that is no address, and not changed since.
  const [refused, setRefused] = useState(false);
  const { email, chosenMethod, appleButton, googleButton, providersDrawn, providersRoom } = vm;
  // The room for the buttons is there from the first drawing, so none of them moves the form.
  const offered =
    appleButton !== null || googleButton !== null || providersRoom.apple + providersRoom.google > 0;
  // "or" stands between two ways in, so it waits for the second to be there.
  const [secondDrawn, setSecondDrawn] = useState(true);
  const second = appleButton !== null || googleButton !== null;
  const or = <Or shown={second && providersDrawn && secondDrawn} />;
  const lead =
    (chosenMethod === 'apple' && appleButton !== null) ||
    (chosenMethod === 'google' && googleButton !== null)
      ? chosenMethod
      : null;
  const notice = vm.notice === null ? null : signInNoticeText(vm.notice, t);

  // An address that is all this screen asks for is typed without a press on its field. Under the
  // hero's band, where the app has just been opened, the field waits.
  const fieldRef = useRef<TextInputInstance>(null);
  const asksOnlyEmail = vm.onlyEmail && vm.canLeave;
  useEffect(() => {
    if (asksOnlyEmail) fieldRef.current?.focus();
  }, [asksOnlyEmail]);

  const submit = (): void => {
    if (vm.offline || vm.providersBusy || email.status === 'sending') return;
    if (!isEmailAddress(address)) {
      setRefused(true);
      return;
    }
    email.onSubmit(address.trim());
  };

  const field = (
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
      ref={fieldRef}
      // On a phone a keyboard would cover the other ways in, so it waits to be asked for there.
      autoFocus={lead === null && (chosenMethod !== null || breakpoint !== 'compact')}
      testID="auth.email-field"
    />
  );
  const emailAction: AuthAction = {
    label: t('auth:methods.email'),
    onPress: submit,
    busy: email.status === 'sending',
    disabled: vm.providersBusy,
    testID: 'auth.email-continue',
  };
  const legal = (
    <View style={LEGAL}>
      <LegalLine
        i18nKey="auth:methods.legal"
        links={vm.legalLinks}
        testIDs={{ terms: 'auth.methods-terms', privacy: 'auth.methods-privacy' }}
      />
    </View>
  );
  const frame = {
    ...frameOf(vm),
    first: true,
    onBack: vm.canLeave ? vm.onBack : null,
    ...wordsFor(vm, t),
    notice,
    // Where a provider was chosen its button takes the focus; the field takes it by itself.
    controlTakesFocus: lead !== null || chosenMethod !== null || breakpoint !== 'compact',
  } as const;

  if (lead !== null) {
    return (
      <AuthScreen
        {...frame}
        action={null}
        otherWay={
          <>
            {or}
            {field}
            <View style={EMAIL_ACTION}>
              <Button
                variant="secondary"
                size="lg"
                fullWidth={true}
                {...emailAction}
                {...(vm.offline ? { label: t('common:states.offlineAction'), disabled: true } : {})}
              />
            </View>
            <View style={EMAIL_ACTION}>
              <ProviderButtons
                appleButton={lead === 'apple' ? null : appleButton}
                googleButton={lead === 'google' ? null : googleButton}
                room={{ ...providersRoom, [lead]: 0 }}
              />
            </View>
          </>
        }
        after={legal}
      >
        <ProviderButtons
          appleButton={lead === 'apple' ? appleButton : null}
          googleButton={lead === 'google' ? googleButton : null}
          room={{ apple: 0, google: 0, [lead]: providersRoom[lead] }}
          takesFocus={true}
          onDrawn={setSecondDrawn}
        />
      </AuthScreen>
    );
  }
  return (
    <AuthScreen
      {...frame}
      action={emailAction}
      otherWay={
        offered ? (
          <>
            {or}
            <ProviderButtons
              appleButton={appleButton}
              googleButton={googleButton}
              room={providersRoom}
              onDrawn={setSecondDrawn}
            />
          </>
        ) : null
      }
      after={legal}
    >
      {field}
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
    <AuthScreen {...frameOf(vm)} onBack={null} title={t('auth:wait.title')} action={null}>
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

type AgreementsStageProps = StageProps & {
  agreements: NonNullable<SignInViewModel['agreements']>;
};

/**
 * `agreements`: the one box of sign-up (D-900). It opens unticked, nothing ticks it for the person,
 * and the button waits for it. The tick lives here and goes when the stage does.
 */
function AgreementsStage({ vm, agreements }: AgreementsStageProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const [agreed, setAgreed] = useState(false);
  const { links } = agreements;
  return (
    <AuthScreen
      {...frameOf(vm)}
      onBack={vm.onBack}
      title={t('auth:agree.title')}
      action={{
        label: agreed ? t('auth:agree.continue') : t('auth:agree.needTick'),
        onPress: () => {
          if (agreed) {
            agreements.onAgree();
          }
        },
        disabled: !agreed,
        testID: 'onboarding.terms-continue',
      }}
    >
      <Checkbox
        checked={agreed}
        onChange={setAgreed}
        label={
          <LinkedSentence
            i18nKey="auth:agree.label"
            role="body"
            tone="primary"
            links={{
              terms: { href: links.terms, testID: 'auth.agree-terms' },
              privacy: { href: links.privacyPolicy, testID: 'auth.agree-privacy' },
            }}
          />
        }
        labelText={t('auth:agree.labelText')}
        testID="onboarding.terms-agree"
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
      return <MethodsStage vm={vm} address={address} onChangeAddress={setAddress} />;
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
    case 'agreements':
      return vm.agreements === null ? (
        <WaitingStage vm={vm} />
      ) : (
        <AgreementsStage vm={vm} agreements={vm.agreements} />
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
