import { assertNever } from '../errors.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeDetail, OfficeSummary } from '../schemas/index.ts';
import { filledAt } from '../text/filled-at.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { officeFilingStanding } from '../time/filing-standing.ts';

// Whether an office can be run for at a moment, and why not in words.

/** Why nobody can run for the office. */
export type RunUnavailableReason =
  | 'placeholder'
  | 'filingSteps'
  | 'ended'
  | 'retired'
  | 'caucus'
  | 'partyMeeting'
  | 'noElection'
  | 'closed';

export type RunStateInput = Pick<
  OfficeSummary,
  'placeholder' | 'endedOn' | 'retiredAt' | 'filingStatus'
> &
  Partial<Pick<OfficeSummary, 'partySelection'>> & {
    viewer: Pick<OfficeSummary['viewer'], 'running'>;
  };

export type RunStateAnswer = {
  runState: 'idle' | 'running' | 'unavailable';
  runUnavailable: RunUnavailableReason | null;
};

/**
 * Why nobody can run for an office whose own details are not known. Its days to file may be, from the
 * law or the election office, and the page then says them: the reason follows the same status, so the
 * two never contradict each other.
 */
function placeholderReason(office: RunStateInput): RunUnavailableReason {
  if (sentOrNull(office.endedOn) !== null || office.retiredAt !== null) return 'placeholder';
  switch (office.filingStatus) {
    case 'closed':
      return 'closed';
    case 'not_open_yet':
    case 'open':
    case 'opens_not_known':
      return 'filingSteps';
    case 'dates_not_known':
    case 'no_election':
      return 'placeholder';
    default:
      // A status the API adds later says no day.
      return 'placeholder';
  }
}

// D-514
export function runStateOf(office: RunStateInput): RunStateAnswer {
  // E-RUN-01 answers 422 office_not_runnable for a placeholder and office_retired for a retired one.
  if (office.placeholder) {
    return { runState: 'unavailable', runUnavailable: placeholderReason(office) };
  }
  // Whoever was running when the government ended keeps the way to the plan, which says so (D-1111).
  if (sentOrNull(office.endedOn) !== null) {
    return office.viewer.running
      ? { runState: 'running', runUnavailable: null }
      : { runState: 'unavailable', runUnavailable: 'ended' };
  }
  if (office.retiredAt !== null) {
    return { runState: 'unavailable', runUnavailable: 'retired' };
  }
  // A runner keeps the way to the plan, whatever the filing status.
  if (office.viewer.running) {
    return { runState: 'running', runUnavailable: null };
  }
  switch (office.filingStatus) {
    case 'no_election': {
      const at = filledAt(office);
      // A party seat that no one files for has no date to wait for.
      if (at !== null) {
        return {
          runState: 'unavailable',
          runUnavailable: at === 'caucus' ? 'caucus' : 'partyMeeting',
        };
      }
      return { runState: 'unavailable', runUnavailable: 'noElection' };
    }
    case 'closed':
      return { runState: 'unavailable', runUnavailable: 'closed' };
    // Filing not open yet, or dates not known: the API accepts a run (PC6B-03).
    case 'not_open_yet':
    case 'opens_not_known':
    case 'dates_not_known':
    case 'open':
      return { runState: 'idle', runUnavailable: null };
    default:
      // A status the API adds later leaves Run as it is for an open window.
      return { runState: 'idle', runUnavailable: null };
  }
}

/** Why nobody can run, as the button says it. */
export function unavailableLabel(reason: RunUnavailableReason, t: TFunction): string {
  switch (reason) {
    case 'placeholder':
      return t('office:run.unavailable.placeholder');
    case 'filingSteps':
      return t('office:run.unavailable.filingSteps');
    case 'ended':
      return t('office:run.unavailable.ended');
    case 'retired':
      return t('office:run.unavailable.retired');
    case 'caucus':
      return t('office:run.unavailable.caucus');
    case 'partyMeeting':
      return t('office:run.unavailable.partyMeeting');
    case 'noElection':
      return t('office:run.unavailable.noElection');
    case 'closed':
      return t('office:run.unavailable.closed');
    default:
      return assertNever(reason);
  }
}

/** The office as it stands at `now`: an answer kept past the closing minute reads as closed. */
export function officeAt(office: OfficeDetail, now: Date): OfficeDetail {
  return office.filingStatus !== 'closed' && officeFilingStanding(office, now).state === 'closed'
    ? { ...office, filingStatus: 'closed' }
    : office;
}
