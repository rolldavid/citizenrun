import type { DeclarationView, ErrorCode, OfficeDetail } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useOfficeToggles, useRunOffice } from '@/features/office';
import type { OfficeActions } from '@/lib/view-models/common.types';
import {
  failureCode,
  querySource,
  readApiFailure,
  useIsOnline,
  viewStateOf,
} from '@/lib/view-models/query';
import { runStateFor } from '@/lib/view-models/run-state';
import { links } from '@/platform/links';

import { calendarEventsOf } from '../data/calendar-events';
import type { RunCalendarEvent } from '../data/calendar-events';
import { useAnswerFiledSurvey } from '../data/use-answer-filed-survey';
import { useCalendarFlow } from '../data/use-calendar-flow';
import { useDeclaration } from '../data/use-declaration';
import { useDeclarationForms } from '../data/use-declaration-forms';
import { useFillFlow } from '../data/use-fill-flow';
import { useOfficeForRun } from '../data/use-office-for-run';
import { usePushFlow } from '../data/use-push-flow';
import { useUpdateDeclaration } from '../data/use-update-declaration';
import type { DeclarationChange } from '../data/use-update-declaration';
import { useWithdrawDeclaration } from '../data/use-withdraw-declaration';

import {
  claimSurveyDue,
  formEntriesOf,
  formsStateOf,
  officeHrefOf,
  runPlanPhaseOf,
  winSourceOf,
} from './run-plan.build';
import type { RunPlanPhase } from './run-plan.build';
import type { RunPlanReady, RunPlanViewModel } from './run-plan.types';

const NO_EVENTS: readonly RunCalendarEvent[] = [];
const SUBSCRIBE_HREF = '/settings/calendar';

function openExternal(url: string): void {
  void links.openExternal(url);
}

/** SCR-office-slug-run: the plan of the viewer's declaration on the office, found through the office. */
export function useRunPlanViewModel(slug: string): RunPlanViewModel {
  const office = useOfficeForRun(slug);
  const officeData: OfficeDetail | undefined = office.data;
  const declarationId = officeData?.viewer.declarationId ?? null;
  const declaration = useDeclaration(declarationId);
  const forms = useDeclarationForms(declarationId, declaration.data !== undefined);

  const { run, pendingOfficeId } = useRunOffice();
  const toggles = useOfficeToggles();
  const online = useIsOnline();

  const officeId = officeData?.id ?? '';
  const officeHref = officeHrefOf(slug);

  // The filing question, held in this mount only: nothing on the device remembers it.
  const [surveyMode, setSurveyMode] = useState<'filed' | 'claim' | null>(null);
  const surveyModeRef = useRef<'filed' | 'claim' | null>(null);
  // The declarations already checked for the claim trigger in this mount.
  const claimChecked = useRef(new Set<string>());
  const openSurvey = useCallback((mode: 'filed' | 'claim') => {
    surveyModeRef.current = mode;
    setSurveyMode(mode);
  }, []);
  const { send: sendAnswer } = useAnswerFiledSurvey();

  const onSaved = useCallback(
    (change: DeclarationChange) => {
      // Trigger 1: the runner ticked "I filed" on a plan that was not filed.
      if (
        change.kind === 'filed' &&
        change.source === 'user' &&
        change.filed &&
        change.wasFiled === false
      ) {
        openSurvey('filed');
      }
    },
    [openSurvey],
  );
  const update = useUpdateDeclaration({
    declarationId: declarationId ?? '',
    officeId,
    officeSlug: slug,
    onSaved,
  });
  const { change: changeDeclaration } = update;

  const onAnswer = useCallback(
    (answer: 'yes' | 'no' | null) => {
      const mode = surveyModeRef.current;
      // A second press after the dialog closed sends nothing.
      if (mode === null) {
        return;
      }
      if (answer !== null) {
        sendAnswer(answer);
      }
      surveyModeRef.current = null;
      setSurveyMode(null);
      if (mode === 'claim') {
        // The plan is marked filed so the question does not return on the next visit.
        changeDeclaration({ kind: 'filed', filed: true, source: 'claimSurvey' });
      }
    },
    [sendAnswer, changeDeclaration],
  );
  const withdrawal = useWithdrawDeclaration({
    declarationId: declarationId ?? '',
    officeId,
    officeSlug: slug,
    officeHref,
  });
  const formList = forms.data?.items;
  const fillFlow = useFillFlow({ forms: formList ?? null });
  const plan = declaration.data?.plan;
  const events = useMemo(() => (plan === undefined ? NO_EVENTS : calendarEventsOf(plan)), [plan]);
  const calendarFlow = useCalendarFlow({
    declarationId: declarationId ?? '',
    officeSlug: slug,
    events,
  });
  const push = usePushFlow();

  const officeSource = querySource(office);
  const declarationSource = querySource(declaration);
  const officeCode: ErrorCode | null =
    officeSource.status === 'error' ? failureCode(readApiFailure(office.error)) : null;
  const declarationCode: ErrorCode | null =
    declarationId !== null && declarationSource.status === 'error'
      ? failureCode(readApiFailure(declaration.error))
      : null;

  // The run may have ended on another device: read the office again once before showing not_found.
  const refetchOffice = office.refetch;
  const refetchedFor = useRef<string | null>(null);
  useEffect(() => {
    if (
      declarationCode === 'not_found' &&
      declarationId !== null &&
      refetchedFor.current !== declarationId
    ) {
      refetchedFor.current = declarationId;
      void refetchOffice();
    }
  }, [declarationCode, declarationId, refetchOffice]);

  const phase = runPlanPhaseOf({
    office: { status: officeSource.status, data: officeData, errorCode: officeCode },
    declaration: {
      status: declarationId === null ? 'idle' : declarationSource.status,
      data: declaration.data,
      errorCode: declarationCode,
    },
    running: officeData !== undefined && pendingOfficeId === officeData.id,
  });

  const write = (change: DeclarationChange): void => {
    if (online) {
      update.change(change);
    }
  };

  const notRunningOf = (detail: OfficeDetail): RunPlanReady => {
    const answer = runStateFor(detail, true);
    const actions: OfficeActions = {
      runState: answer.runState,
      runUnavailable: answer.runUnavailable,
      following: detail.viewer.following,
      bookmarked: detail.viewer.bookmarked,
      // The plan then shows here: the declaration is cached and the office names it.
      onRun: () => {
        run(detail, { openPlan: false });
      },
      onToggleFollow: () => {
        if (online) toggles.setFollowing(detail, !detail.viewer.following);
      },
      onToggleBookmark: () => {
        if (online) toggles.setBookmarked(detail.id, !detail.viewer.bookmarked);
      },
    };
    return { kind: 'notRunning', office: detail, officeHref, actions };
  };

  const planOf = (found: Extract<RunPlanPhase, { phase: 'plan' }>['detail']): RunPlanReady => {
    const formsState = formsStateOf({ status: querySource(forms).status, data: formList });
    return {
      kind: 'plan',
      declaration: found.declaration,
      plan: found.plan,
      officeHref,
      forms:
        formsState === 'loading' || formsState === 'error'
          ? formsState
          : formEntriesOf(formsState, openExternal),
      winSource: winSourceOf(officeData?.easeInputs ?? null),
      saving: withdrawal.pending ? 'withdraw' : update.saving,
      errorCode: withdrawal.errorCode ?? update.errorCode,
      fill: fillFlow.fill,
      calendar: { ...calendarFlow, events, subscribeHref: SUBSCRIBE_HREF },
      push,
      filedSurvey: { open: surveyMode !== null, onAnswer },
      onToggleStep: (stepId, done) => {
        write({ kind: 'step', stepId, done });
      },
      onOpenForm: fillFlow.onOpenForm,
      onRetryForms: () => {
        void forms.refetch();
      },
      onChooseBallotLine: (line) => {
        write({ kind: 'ballotLine', line });
      },
      onSetPublic: (isPublic) => {
        write({ kind: 'public', isPublic });
      },
      onSetNameInAlerts: (on) => {
        write({ kind: 'alerts', nameInAlerts: on });
      },
      onSetPetition: (collected) => {
        write({ kind: 'petition', collected });
      },
      onSetFiled: (filed) => {
        write({ kind: 'filed', filed, source: 'user', wasFiled: found.declaration.filed });
      },
      onWithdraw: () => {
        if (online) withdrawal.withdraw();
      },
      onOpenSource: openExternal,
      onOpenContact: (target) => links.openContact(target),
    };
  };

  const sources = declarationId === null ? [officeSource] : [officeSource, declarationSource];
  const view = viewStateOf<RunPlanReady | null>(
    sources,
    () => {
      switch (phase.phase) {
        case 'notRunning':
          return notRunningOf(phase.office);
        case 'plan':
          return planOf(phase.detail);
        case 'loading':
        case 'error':
          return null;
      }
    },
    online,
  );

  // Trigger 2: an approved claim linked the plan to a candidacy that is not marked filed. Asked once
  // per declaration in this mount; closing the question marks the plan filed.
  const shownDeclaration: DeclarationView | null =
    view.status === 'ready' && view.data?.kind === 'plan' ? view.data.declaration : null;
  const shownStale = view.status === 'ready' && view.stale;
  useEffect(() => {
    if (
      shownDeclaration === null ||
      !claimSurveyDue(shownDeclaration, shownStale) ||
      claimChecked.current.has(shownDeclaration.id)
    ) {
      return;
    }
    claimChecked.current.add(shownDeclaration.id);
    openSurvey('claim');
  }, [shownDeclaration, shownStale, openSurvey]);

  switch (view.status) {
    case 'error':
      return {
        ...view,
        onRetry: () => {
          void office.refetch();
          if (declarationId !== null) void declaration.refetch();
        },
      };
    case 'ready':
      // Every source has data while a Run of this office is in flight: the plan follows its answer.
      return view.data === null ? { status: 'loading' } : { ...view, data: view.data };
    case 'loading':
    case 'offline':
      return view;
  }
}
