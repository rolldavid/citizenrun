import type { Me } from '@citizenrun/shared';
import { useRef, useState } from 'react';

import { readMeFromCache, useMe, writeMeToCache } from '@/features/system';
import { noteIssuesSaved } from '@/lib/issues-saved';
import { goBack } from '@/lib/navigation';
import type { Href } from '@/lib/view-models/common.types';
import { failureCode, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ApiFailure, Outcome } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { changeIssues, setIssues } from '../data/onboarding-requests';
import { useIssues } from '../data/use-issues';

import { buildIssuesStep, issueChanges, issuesBody } from './issues.build';
import type { IssuesPlace } from './issues.build';
import type { OnboardingIssuesData, OnboardingIssuesViewModel } from './issues.types';

type Submit = OnboardingIssuesData['submit'];

const SUBMIT_IDLE: Submit = { status: 'idle', errorCode: null };
const SUBMIT_SENDING: Submit = { status: 'sending', errorCode: null };

function hasTooManyStars(failure: ApiFailure): boolean {
  return failure.kind === 'api' && failure.fields['changes'] === 'too_many';
}

/** Saves what changed and answers the person with it; at once where nothing did. */
async function saveChanges(me: Me, changes: ReturnType<typeof issueChanges>): Promise<Outcome<Me>> {
  if (changes.length === 0) return { ok: true, value: me };
  const outcome = await changeIssues(changes);
  if (!outcome.ok) return outcome;
  // On top of the profile as it is now: another part of the app may have changed it since the press.
  const now = readMeFromCache(queryClient.get());
  noteIssuesSaved(
    me.id,
    changes.map((change) => change.issueId),
  );
  return { ok: true, value: { ...(now?.id === me.id ? now : me), ...outcome.value } };
}

/**
 * The issues control of SCR-onboarding-issues and SCR-settings-issues. Sign-up hands over the whole
 * list (E-ME-09); Settings sends what changed, so any number of likes and another device's are safe.
 */
export function useIssuesEditor(options: {
  place: IssuesPlace;
  onSaved: (me: Me) => void;
  backTo: Href;
}): OnboardingIssuesViewModel {
  const { issues, source: issuesSource } = useIssues();
  const { me, source: meSource } = useMe();
  const online = useIsOnline();
  const [submit, setSubmit] = useState<Submit>(SUBMIT_IDLE);
  const sending = useRef(false);

  // Issue picks are private: never logged, never in a URL
  const onContinue = (picked: readonly { issueId: string; starred: boolean }[]): void => {
    if (!online || sending.current || issues === null || me === null) return;
    const body = options.place === 'signUp' ? issuesBody(picked, issues) : null;
    if (options.place === 'signUp' && body === null) return;
    sending.current = true;
    setSubmit(SUBMIT_SENDING);
    const saving =
      body === null ? saveChanges(me, issueChanges(picked, me.issues, issues)) : setIssues(body);
    void saving.then((outcome) => {
      sending.current = false;
      if (outcome.ok) {
        setSubmit(SUBMIT_IDLE);
        writeMeToCache(queryClient.get(), outcome.value);
        options.onSaved(outcome.value);
        return;
      }
      const code = failureCode(outcome.failure);
      if (hasTooManyStars(outcome.failure)) {
        // Another device has starred issues that this page has not read: with them in it, the page says
        // how many there may be and lets go of the star that was set here first.
        void Promise.resolve(meSource.refetch()).then(() => {
          const now = readMeFromCache(queryClient.get());
          const isNews = JSON.stringify(now?.issues) !== JSON.stringify(me.issues);
          setSubmit({ status: 'idle', errorCode: isNews ? null : code });
        });
        return;
      }
      setSubmit({ status: 'idle', errorCode: code });
      if (code === 'unknown_issue') {
        void issuesSource.refetch();
      }
    });
  };

  const onBack = (): void => {
    goBack(options.backTo);
  };

  const view = viewStateOf<OnboardingIssuesData | null>(
    [issuesSource, meSource],
    () =>
      issues === null || me === null
        ? null
        : { ...buildIssuesStep({ issues, me, place: options.place }), submit, onContinue, onBack },
    online,
  );
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return { ...view, data: view.data };
}
