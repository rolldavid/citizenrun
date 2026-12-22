import type { TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonClaim } from '@/features/profile/view-models/person.types';
import { Dialog } from '@/ui/components/dialog';
import type { DialogProps } from '@/ui/components/dialog';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { TextField } from '@/ui/components/text-field';
import { space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import { errorSentence } from './use-person-t';

export type ClaimDialogProps = {
  /** The claim control: its dialog's stage, what was sent and how it went. */
  claim: PersonClaim;
  t: TFunction;
};

type Stage = Exclude<PersonClaim['dialog'], 'closed'>;
type Actions = NonNullable<DialogProps['actions']>;

const FORM: ViewStyle = { gap: space.x4 };

/**
 * "Is this you?" (D-798): one dialog in two stages. The form asks for the campaign's website and
 * an email address at that website; the instruction that follows a claim that went in names the
 * address to write from, the address to write to and the code for the subject. What is typed lives
 * here alone and is dropped when the dialog closes. While the claim is on its way the confirming
 * action is busy under its own words and the dialog stays.
 */
export function ClaimDialog({ claim, t }: ClaimDialogProps): JSX.Element {
  const open = claim.dialog !== 'closed';
  // The stage last shown stays drawn while the dialog leaves.
  const [stage, setStage] = useState<Stage>(claim.dialog === 'sent' ? 'sent' : 'form');
  const [wasOpen, setWasOpen] = useState(open);
  const [website, setWebsite] = useState(claim.website);
  const [senderEmail, setSenderEmail] = useState('');
  if (claim.dialog !== 'closed' && claim.dialog !== stage) {
    setStage(claim.dialog);
  }
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      // Each opening starts from the campaign's website and an empty address.
      setWebsite(claim.website);
      setSenderEmail('');
    }
  }

  const { pending } = claim;
  if (stage === 'sent') {
    const done: Actions = [
      {
        label: t('profile:claim.done'),
        variant: 'primary',
        onPress: claim.onClose,
        testID: PERSON_TEST_IDS.claimDone,
      },
    ];
    return (
      <Dialog
        open={open}
        onClose={claim.onClose}
        size="sm"
        title={t('profile:claim.sentTitle')}
        body={
          pending === null
            ? t('profile:claim.pending')
            : t('profile:claim.sentBody', { from: pending.senderEmail, to: pending.sendTo })
        }
        actions={done}
        testID={PERSON_TEST_IDS.claimDialog}
      >
        {pending === null ? null : (
          <Text role="meta" selectable={true} testID={PERSON_TEST_IDS.claimCode}>
            {t('profile:claim.code', { code: pending.code })}
          </Text>
        )}
      </Dialog>
    );
  }

  const refusal = claim.errorCode === null ? null : errorSentence(claim.errorCode, t);
  const actions: Actions = [
    {
      label: t('common:cancel'),
      variant: 'quiet',
      // Nothing closes the dialog while the claim is on its way.
      onPress: () => {
        if (!claim.sending) claim.onClose();
      },
      testID: PERSON_TEST_IDS.claimCancel,
    },
    {
      label: t('profile:claim.confirm'),
      variant: 'primary',
      busy: claim.sending,
      onPress: () => {
        claim.onClaim({ website, senderEmail });
      },
      testID: PERSON_TEST_IDS.claimConfirm,
    },
  ];
  return (
    <Dialog
      open={open}
      onClose={claim.onClose}
      size="sm"
      title={t('profile:claim.title')}
      body={t('profile:claim.body')}
      actions={actions}
      dismissible={!claim.sending}
      testID={PERSON_TEST_IDS.claimDialog}
    >
      <View style={FORM}>
        <TextField
          kind="url"
          label={t('profile:claim.website')}
          value={website}
          onChangeText={setWebsite}
          disabled={claim.sending}
          {...(refusal !== null && claim.fieldError === 'website'
            ? { status: 'error' as const, statusText: refusal }
            : {})}
          testID={PERSON_TEST_IDS.claimWebsite}
        />
        <TextField
          kind="email"
          label={t('profile:claim.email')}
          value={senderEmail}
          onChangeText={setSenderEmail}
          helper={t('profile:claim.emailHelp')}
          disabled={claim.sending}
          {...(refusal !== null && claim.fieldError === 'senderEmail'
            ? { status: 'error' as const, statusText: refusal }
            : {})}
          testID={PERSON_TEST_IDS.claimEmail}
        />
        {refusal !== null && claim.fieldError === null ? (
          <Notice kind="error" text={refusal} testID={PERSON_TEST_IDS.claimError} />
        ) : null}
      </View>
    </Dialog>
  );
}
