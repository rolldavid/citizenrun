import { filledAt, sentOrNull } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';

import type { OfficeActions, RunUnavailableReason } from './common.types';

export type RunStateInput = Pick<
  OfficeSummary,
  'placeholder' | 'endedOn' | 'retiredAt' | 'filingStatus'
> &
  Partial<Pick<OfficeSummary, 'partySelection'>> & {
    viewer: Pick<OfficeSummary['viewer'], 'running'>;
  };

export type RunStateAnswer = {
  runState: OfficeActions['runState'];
  runUnavailable: RunUnavailableReason | null;
};

// D-514
export function runStateFor(office: RunStateInput, milestoneHasRun: true): RunStateAnswer {
  // E-RUN-01 answers 422 office_not_runnable for a placeholder and office_retired for a retired one.
  if (office.placeholder) {
    return { runState: 'unavailable', runUnavailable: 'placeholder' };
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
