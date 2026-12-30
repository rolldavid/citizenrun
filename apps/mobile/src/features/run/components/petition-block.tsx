import type { RunPlan } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';

import { Dialog } from '@/ui/components/dialog';
import { GroupCard } from '@/ui/components/group-card';
import { PetitionTracker } from '@/ui/components/petition-tracker';
import { SectionHeader } from '@/ui/components/section-header';
import { TextField } from '@/ui/components/text-field';

import { presentPetition } from './present-run-plan';
import type { BlockProps, WriteState } from './run-plan-parts';

/** The most signatures a count can hold. */
const MOST = 1_000_000;
const WHOLE = /^\d{1,7}$/;

/** The count a field's text states: null for an empty field, 'invalid' for anything but a count. */
function countOf(text: string): number | null | 'invalid' {
  const typed = text.trim();
  if (typed === '') {
    return null;
  }
  if (!WHOLE.test(typed)) {
    return 'invalid';
  }
  const count = Number(typed);
  return count <= MOST ? count : 'invalid';
}

/**
 * Whether the plan has signatures to track: a number to reach, a day they are due or a count the
 * person keeps. Zero signatures means the office asks for no petition.
 */
export function hasPetition({ signatures, petition }: RunPlan): boolean {
  const { value } = signatures.required;
  return value === null ? petition.due !== null || petition.collected !== null : value > 0;
}

/**
 * Block 9: the signatures gathered against the number needed, and the dialog that sets the count.
 * The figure changes when the server answers. The tracker's edit control has no disabled form, so
 * while the plan cannot be changed it does nothing, and offline its label says what it needs.
 */
export function PetitionBlock({
  data,
  t,
  ctx,
  writable,
  stale,
}: BlockProps & WriteState): JSX.Element | null {
  const { plan } = data;
  // The count being typed; null while the dialog is closed.
  const [draft, setDraft] = useState<string | null>(null);
  if (!hasPetition(plan)) {
    return null;
  }
  const petition = presentPetition(plan, t, ctx);
  const typed = draft === null ? null : countOf(draft);
  const close = (): void => {
    setDraft(null);
  };
  return (
    <View>
      <SectionHeader label={t('run:section.petition')} />
      <GroupCard>
        <PetitionTracker
          {...petition}
          editLabel={stale ? t('common:states.offlineAction') : petition.editLabel}
          onEdit={() => {
            if (writable) {
              setDraft(plan.petition.collected === null ? '' : String(plan.petition.collected));
            }
          }}
          testID="run.petition"
        />
      </GroupCard>
      <Dialog
        open={draft !== null}
        onClose={close}
        title={t('run:petition.dialogTitle')}
        actions={[
          {
            label: t('common:cancel'),
            variant: 'quiet',
            onPress: close,
            testID: 'run.petition-cancel',
          },
          {
            label: t('run:petition.save'),
            variant: 'primary',
            onPress: () => {
              if (typed === 'invalid' || draft === null) {
                return;
              }
              data.onSetPetition(typed);
              close();
            },
            testID: 'run.petition-save',
          },
        ]}
        testID="run.petition-dialog"
      >
        <TextField
          kind="number"
          label={t('run:petition.field')}
          value={draft ?? ''}
          onChangeText={setDraft}
          helper={t('run:petition.helper')}
          {...(typed === 'invalid'
            ? { status: 'error' as const, statusText: t('run:petition.invalid') }
            : {})}
          testID="run.petition-field"
        />
      </Dialog>
    </View>
  );
}
