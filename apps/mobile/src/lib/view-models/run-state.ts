import { runStateOf } from '@citizenrun/shared/pages/office-run';
import type { RunStateAnswer, RunStateInput } from '@citizenrun/shared/pages/office-run';

// D-514
export function runStateFor(office: RunStateInput, _milestoneHasRun: true): RunStateAnswer {
  return runStateOf(office);
}
