import type {
  DeclarationDetail,
  DeclarationView,
  ErrorCode,
  FormView,
  OfficeDetail,
} from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';

import type { RunFormEntry } from './run-plan.types';

type QueryStatus = 'pending' | 'error' | 'success';

export type RunPlanPhase =
  | { phase: 'loading' }
  | { phase: 'error'; code: ErrorCode }
  | { phase: 'notRunning'; office: OfficeDetail }
  | { phase: 'plan'; detail: DeclarationDetail };

/** The office page under the plan. */
export function officeHrefOf(slug: string): Href {
  return '/office/' + slug;
}

/** E-FORM-01 as the paperwork block reads it. */
export function formsStateOf(query: {
  status: QueryStatus;
  data: readonly FormView[] | undefined;
}): readonly FormView[] | 'loading' | 'error' {
  if (query.data !== undefined) {
    return query.data;
  }
  return query.status === 'error' ? 'error' : 'loading';
}

/** One entry per form, in the API's order; each opens its official source. */
export function formEntriesOf(
  forms: readonly FormView[],
  openOfficial: (url: string) => void,
): RunFormEntry[] {
  return forms.map((form) => ({
    form,
    onOpenOfficial: () => {
      openOfficial(form.sourceUrl);
    },
  }));
}

/** The proof of the votes to win: the office's votes_to_win entry when it has a source; an estimate has none. */
export function winSourceOf(
  easeInputs: OfficeDetail['easeInputs'],
): { url: string; checkedAt: string | null } | null {
  if (easeInputs === null) {
    return null;
  }
  const entry = easeInputs.find((input) => input.key === 'votes_to_win');
  if (entry === undefined || entry.sourceUrl === null) {
    return null;
  }
  return { url: entry.sourceUrl, checkedAt: entry.checkedAt };
}

/** True when an approved claim linked this declaration to a candidacy and the runner has not marked it filed: the filing question's second trigger. */
export function claimSurveyDue(declaration: DeclarationView, stale: boolean): boolean {
  return (
    declaration.candidacyId !== null && !declaration.filed && declaration.endedAt === null && !stale
  );
}

/** Which of the plan's states the queries are in; the first match wins. */
export function runPlanPhaseOf(input: {
  office: { status: QueryStatus; data: OfficeDetail | undefined; errorCode: ErrorCode | null };
  declaration: {
    status: QueryStatus | 'idle';
    data: DeclarationDetail | undefined;
    errorCode: ErrorCode | null;
  };
  running: boolean;
}): RunPlanPhase {
  const { office, declaration } = input;
  if (office.status === 'pending' || input.running) {
    return { phase: 'loading' };
  }
  if (office.status === 'error') {
    return { phase: 'error', code: office.errorCode ?? 'unavailable' };
  }
  if (office.data === undefined) {
    return { phase: 'loading' };
  }
  if (office.data.viewer.declarationId === null) {
    return { phase: 'notRunning', office: office.data };
  }
  if (declaration.status === 'pending' || declaration.status === 'idle') {
    return { phase: 'loading' };
  }
  if (declaration.status === 'error') {
    return { phase: 'error', code: declaration.errorCode ?? 'unavailable' };
  }
  if (declaration.data === undefined) {
    return { phase: 'loading' };
  }
  return { phase: 'plan', detail: declaration.data };
}
