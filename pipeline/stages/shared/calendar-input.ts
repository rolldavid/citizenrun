// Store the known-office files read by expansion and deadlines in their existing check metadata.
// A later update to just the people or officeholders must not invalidate a calendar.
import type { StageMeta } from '../../lib/runner.ts';
import { OFFICE_REFS_FILE } from './office-ref.ts';

export function calendarInput(known: StageMeta | null, stage: 's04-expand' | 's05-deadlines') {
  const names = stage === 's04-expand' ? [OFFICE_REFS_FILE] : [OFFICE_REFS_FILE, 'offices'];
  return {
    name: 'known_calendar_input',
    passed: true,
    detail: names
      .map((name) => known?.files.find((f) => f.name === name)?.sha256 ?? 'absent')
      .join(':'),
  };
}
