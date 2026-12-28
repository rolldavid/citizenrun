import { SAFE_URL_MAX } from '@citizenrun/shared';
import type { ErrorCode, PersonDetail, TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { FocusEvent, ViewStyle } from 'react-native';

import type { PersonOwner } from '@/features/profile/view-models/person.types';
import { Button } from '@/ui/components/button';
import { FormScroll } from '@/ui/components/form-scroll';
import { Notice } from '@/ui/components/notice';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { TextField } from '@/ui/components/text-field';
import { space } from '@/ui/tokens';

import { checkLinksDraft, initialLinksDraft, linksDraftChanged } from './links-form';
import type { LinksDraft, LinksField } from './links-form';
import { PERSON_TEST_IDS } from './person-test-ids';
import { errorSentence } from './use-person-t';

/** The links sheet as the page holds it: whether it shows, and the ways to open and close it. */
export type LinksSheetState = {
  open: boolean;
  /** The refusal of the last save, until the person closes the sheet on it. */
  errorCode: ErrorCode | null;
  onOpen: () => void;
  onClose: () => void;
};

/**
 * Whether the links sheet shows. The owner opens it; it stays while a save is on its way and
 * while a refusal the person has not closed stands, and it closes by itself once a save went in.
 */
export function useLinksSheet(owner: PersonOwner | null): LinksSheetState {
  const saving = owner?.linksSaving ?? false;
  const refusal = owner?.linksError ?? null;
  const [requested, setRequested] = useState(false);
  const [dismissed, setDismissed] = useState<ErrorCode | null>(null);
  const [wasSaving, setWasSaving] = useState(saving);
  if (saving !== wasSaving) {
    setWasSaving(saving);
    if (saving) {
      // A new save: its refusal is shown even when it is the one closed before.
      setDismissed(null);
    } else if (refusal === null) {
      setRequested(false);
    }
  }
  const errorCode = refusal !== null && refusal !== dismissed ? refusal : null;
  return {
    open: requested || saving || errorCode !== null,
    errorCode,
    onOpen: () => {
      setRequested(true);
    },
    onClose: () => {
      if (saving) return;
      setRequested(false);
      setDismissed(refusal);
    },
  };
}

export type LinksSheetProps = {
  owner: PersonOwner;
  person: PersonDetail;
  state: LinksSheetState;
  t: TFunction;
};

const FULL = ['full'] as const;
const FORM: ViewStyle = { gap: space.x4, paddingTop: space.x2 };
// The fields scroll inside the sheet, so the keyboard never covers the one being typed in.
const SCROLLS: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const NO_ERRORS: Partial<Record<LinksField, 'link_invalid'>> = {};

/**
 * Keeps the form's scroll area from holding the focus (DS-focus): a browser lets a script focus an
 * area that scrolls, and the sheet starts its focus on the first thing in it that takes one. The
 * area gives the focus up, so it goes on to the first field.
 */
function passFocusOn(event: FocusEvent): void {
  const area = event.currentTarget;
  if (event.target === area && typeof area !== 'number') {
    area.blur();
  }
}

/**
 * The owner's links: the website, the Donate page and the Volunteer page, each an https link or
 * empty. A field that holds anything else says so and nothing is sent. What is typed lives in the
 * sheet alone and is dropped when it closes. Changes wait for a review before they show.
 */
export function LinksSheet({ owner, person, state, t }: LinksSheetProps): JSX.Element {
  const [start, setStart] = useState<LinksDraft>(() => initialLinksDraft(person));
  const [draft, setDraft] = useState<LinksDraft>(start);
  const [refused, setRefused] = useState(NO_ERRORS);
  const [wasOpen, setWasOpen] = useState(state.open);
  if (state.open !== wasOpen) {
    setWasOpen(state.open);
    if (state.open) {
      // Each opening starts from the links as they stand now.
      const fresh = initialLinksDraft(person);
      setStart(fresh);
      setDraft(fresh);
      setRefused(NO_ERRORS);
    }
  }

  const changed = linksDraftChanged(start, draft);
  const saving = owner.linksSaving;

  const save = (): void => {
    const checked = checkLinksDraft(draft);
    if (!checked.ok) {
      setRefused(checked.fields);
      return;
    }
    setRefused(NO_ERRORS);
    owner.onSaveLinks(checked.links);
  };

  const field = (name: LinksField, label: string, testID: string): JSX.Element => (
    <TextField
      kind="url"
      label={label}
      value={draft[name]}
      onChangeText={(text) => {
        setDraft((now) => ({ ...now, [name]: text }));
        // A refused field is checked again at the next save.
        setRefused((now) => (now[name] === undefined ? now : { ...now, [name]: undefined }));
      }}
      onClear={() => {
        setDraft((now) => ({ ...now, [name]: '' }));
        setRefused((now) => (now[name] === undefined ? now : { ...now, [name]: undefined }));
      }}
      maxLength={SAFE_URL_MAX}
      disabled={saving}
      {...(refused[name] === undefined
        ? {}
        : { status: 'error' as const, statusText: t('errors:link_invalid') })}
      testID={testID}
    />
  );

  return (
    <Sheet
      open={state.open}
      onClose={state.onClose}
      title={t('profile:links.title')}
      detents={FULL}
      dismissible={!saving}
      footer={
        <Button
          variant="primary"
          label={changed ? t('common:save') : t('profile:links.noChanges')}
          disabled={!changed}
          busy={saving}
          fullWidth={true}
          onPress={save}
          testID={PERSON_TEST_IDS.linksSave}
        />
      }
      testID={PERSON_TEST_IDS.linksSheet}
    >
      <FormScroll
        style={SCROLLS}
        contentContainerStyle={ROW_ROOM.content}
        keyboardShouldPersistTaps="handled"
        onFocus={passFocusOn}
        showsVerticalScrollIndicator={false}
      >
        <View style={FORM}>
          {field('website', t('profile:links.website'), PERSON_TEST_IDS.linksWebsite)}
          {field('donateUrl', t('profile:links.donate'), PERSON_TEST_IDS.linksDonate)}
          {field('volunteerUrl', t('profile:links.volunteer'), PERSON_TEST_IDS.linksVolunteer)}
          <Text role="caption" tone="secondary">
            {t('profile:links.review')}
          </Text>
          {state.errorCode === null ? null : (
            <Notice
              kind="error"
              text={errorSentence(state.errorCode, t)}
              testID={PERSON_TEST_IDS.linksError}
            />
          )}
        </View>
      </FormScroll>
    </Sheet>
  );
}
