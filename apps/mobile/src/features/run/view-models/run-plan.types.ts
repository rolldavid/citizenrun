import type {
  DeclarationView,
  ErrorCode,
  FormView,
  OfficeSummary,
  RunPlan,
} from '@citizenrun/shared';

import type { ContactTarget } from '@/lib/contact-target';
import type { Href, OfficeActions } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';
import type { OpenOutcome } from '@/platform/links';

import type { RunCalendarEvent } from '../data/calendar-events';
import type { RunCalendarFlow, RunPlanFill, RunPlanPush } from '../data/run-flows.types';

export type { RunCalendarEvent } from '../data/calendar-events';
export type {
  RunCalendarRepeat,
  RunCalendarTexts,
  RunPlanFill,
  RunPlanPush,
} from '../data/run-flows.types';
export type { FormFillValues, FormSource } from '@/platform/pdf';

export type RunFormEntry = {
  form: FormView;
  onOpenOfficial: () => void; // links.openExternal(form.sourceUrl)
};

// SCR-office-slug-run
export type RunPlanCalendar = RunCalendarFlow & {
  events: readonly RunCalendarEvent[];
  subscribeHref: Href; // '/settings/calendar'
};

export type RunPlanReady =
  | { kind: 'notRunning'; office: OfficeSummary; officeHref: Href; actions: OfficeActions }
  | {
      kind: 'plan';
      declaration: DeclarationView;
      plan: RunPlan;
      officeHref: Href;
      forms: readonly RunFormEntry[] | 'loading' | 'error';
      // The votes_to_win entry of the office's easeInputs; null when it has no sourceUrl (an estimate) or easeInputs is null.
      winSource: { url: string; checkedAt: string | null } | null;
      saving:
        'step' | 'public' | 'ballotLine' | 'alerts' | 'petition' | 'filed' | 'withdraw' | null;
      // account_too_new, public_limit, declaration_hidden, ballot_line_invalid, declaration_ended, rate_limited
      errorCode: ErrorCode | null;
      // SCR-office-slug-run
      fill: RunPlanFill | null; // the open form sheet; null when closed
      // SCR-office-slug-run
      calendar: RunPlanCalendar;
      // SCR-office-slug-run
      push: RunPlanPush;
      // SCR-office-slug-run: the "Did you file" question, open after "I filed" or once after an approved claim;
      // onAnswer sends E-RUN-06 for 'yes' or 'no' and nothing for null (Skip, Esc, the scrim)
      filedSurvey: { open: boolean; onAnswer: (answer: 'yes' | 'no' | null) => void } | null;
      onToggleStep: (stepId: string, done: boolean) => void; // E-RUN-04 { steps }
      onOpenForm: (formId: string) => void;
      onRetryForms: () => void; // refetches E-FORM-01
      onChooseBallotLine: (line: string | null) => void; // E-RUN-04 { ballotLine }
      onSetPublic: (isPublic: boolean) => void; // E-RUN-04 { isPublic }, after the confirming dialog
      onSetNameInAlerts: (on: boolean) => void; // E-RUN-04 { nameInAlerts }
      onSetPetition: (collected: number | null) => void; // E-RUN-04 { petitionCollected }
      onSetFiled: (filed: boolean) => void; // E-RUN-04 { filed }
      onWithdraw: () => void; // E-RUN-05, then calendar.removeDeclarationEvents(id)
      onOpenSource: (url: string) => void;
      onOpenContact: (target: ContactTarget) => Promise<OpenOutcome>; // links.openContact
    };

export type RunPlanViewModel = ViewState<RunPlanReady>;
