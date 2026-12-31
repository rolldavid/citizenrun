import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { SignUpMethod, SignUpSubject } from '@/lib/view-models/sign-up.types';
import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { IconButton } from './icon-button';
import { Sheet } from './sheet';
import { SubjectCard } from './sign-up-subject';
import { signUpWords } from './sign-up-words';
import type { AccountActionKind } from './sign-up-words';
import { Text } from './text';
import { useKeptForm } from './use-kept-form';

export type { SignUpMethod, SignUpSubject } from '@/lib/view-models/sign-up.types';
export type { AccountActionKind } from './sign-up-words';

export type SignUpPromptProps = {
  open: boolean;
  /** The close button, Esc and a press on the scrim. The focus goes back to what opened it. */
  onClose: () => void;
  /** What the person pressed. */
  action: AccountActionKind;
  /** What it is about; null where the caller has nothing to show, and the prompt starts at its heading. */
  subject: SignUpSubject | null;
  /** What this browser and this build offer beside email. A provider with no key set is left out. */
  providers: { passkey: boolean; apple: boolean; google: boolean };
  /** True while discussions can be joined: a follow then brings the subject's own. */
  joinsOpen: boolean;
  /** A way to sign up was chosen: the caller keeps the action and opens sign-in with that way. */
  onMethod: (method: SignUpMethod) => void;
  onLogIn: () => void;
  testID?: string;
};

const HEADING: ViewStyle = { marginTop: space.x4 };
const BODY: ViewStyle = { marginTop: space.x2 };
const METHODS: ViewStyle = { marginTop: space.x4, gap: space.x2 };
const FOOT: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'center',
  marginTop: space.x3,
};
// In the frame's corner, over its padding. Last in the tree, so the focus starts on the first way in.
const CLOSE: ViewStyle = { position: 'absolute', top: -space.x4, right: -space.x4 };
// A sheet has its grabber above the content, and no padding there.
const CLOSE_SHEET: ViewStyle = { ...CLOSE, top: -space.x1 };
// The subject, or the heading where there is none, ends before the close button.
const CLEAR_OF_CLOSE: ViewStyle = { marginRight: size.target - space.x4 + space.x2 };

/**
 * C-SignUpPrompt: asked in place when a visitor presses something that needs an account. What they
 * pressed is the first thing in it, then what comes of it beyond that, if anything, and the ways to
 * sign up. A dialog from medium up and a sheet on a phone.
 */
export function SignUpPrompt({
  open,
  onClose,
  action,
  subject,
  providers,
  joinsOpen,
  onMethod,
  onLogIn,
  testID = 'signup.prompt',
}: SignUpPromptProps): JSX.Element {
  const { t } = useTranslation(['common', 'auth']);
  const isSheet = useKeptForm(open);
  const words = signUpWords(t, action, subject?.title ?? '', joinsOpen);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      label={words.title}
      dialogWidth={size.signUpDialog}
      testID={testID}
    >
      <View>
        {subject === null ? null : (
          <View style={CLEAR_OF_CLOSE}>
            <SubjectCard subject={subject} />
          </View>
        )}
        <View style={subject === null ? CLEAR_OF_CLOSE : HEADING}>
          <Text role="title" heading={2}>
            {words.title}
          </Text>
        </View>
        {words.body === undefined ? null : (
          <View style={BODY}>
            <Text role="body" tone="secondary">
              {words.body}
            </Text>
          </View>
        )}
        <View style={METHODS}>
          {providers.passkey ? (
            <Button
              variant="primary"
              size="lg"
              fullWidth={true}
              icon="key"
              label={t('auth:methods.passkey')}
              testID={`${testID}-passkey`}
              onPress={() => {
                onMethod('passkey');
              }}
            />
          ) : null}
          {providers.apple ? (
            <Button
              variant="secondary"
              size="lg"
              fullWidth={true}
              label={t('auth:methods.apple')}
              testID={`${testID}-apple`}
              onPress={() => {
                onMethod('apple');
              }}
            />
          ) : null}
          {providers.google ? (
            <Button
              variant="secondary"
              size="lg"
              fullWidth={true}
              mark="google"
              label={t('auth:methods.google')}
              testID={`${testID}-google`}
              onPress={() => {
                onMethod('google');
              }}
            />
          ) : null}
          <Button
            variant={providers.passkey ? 'secondary' : 'primary'}
            size="lg"
            fullWidth={true}
            label={t('auth:methods.email')}
            testID={`${testID}-email`}
            onPress={() => {
              onMethod('email');
            }}
          />
        </View>
        <View style={FOOT}>
          <Text role="caption" tone="secondary">
            {t('common:ui.signUp.haveAccount')}
          </Text>
          <Button
            variant="quiet"
            size="sm"
            label={t('common:ui.visitor.logIn')}
            testID={`${testID}-log-in`}
            onPress={onLogIn}
          />
        </View>
        <View style={isSheet ? CLOSE_SHEET : CLOSE}>
          <IconButton
            icon="close"
            label={t('common:ui.close')}
            testID={`${testID}-close`}
            onPress={onClose}
          />
        </View>
      </View>
    </Sheet>
  );
}
