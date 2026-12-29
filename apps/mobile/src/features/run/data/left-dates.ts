import { getI18n } from '@/lib/i18n';
import { calendar } from '@/platform/calendar';
import type { CalendarRunSigns } from '@/platform/calendar';

// The phone's events of a run that has ended (D-172). Android deletes them, and what it cannot delete now
// waits until the app is opened or shown again; iOS cannot, and the person is told; the web does nothing.

/**
 * `left`: the app tries again. `kept`: some may stand that only the person can delete. `stays`: iOS, where
 * every date stays.
 */
export type LeftDates = 'left' | 'kept' | 'stays';

/** A run as its dates in the calendar name it. */
export type DatedRun = {
  id: string;
  office: { title: string; jurisdiction: { name: string } };
};

const listeners = new Set<(left: LeftDates) => void>();

/** Calls `listener` when dates of an ended run stay, until the function it returns is called. */
export function onLeftDates(listener: (left: LeftDates) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What the events of the run say: the words of presentCalendarTexts, and the last line of an earlier build. */
function signsOf({ office }: DatedRun): CalendarRunSigns {
  const { t } = getI18n();
  const [closingStart = ''] = t('calendar:closesAt', { time: '\n' }).split('\n');
  const names = { office: office.title, place: office.jurisdiction.name };
  return {
    ownCalendarName: t('common:device.calendar.ownCalendarName'),
    titles: [
      t('calendar:events.opens', names),
      t('calendar:events.deadline', names),
      t('calendar:events.petition', names),
      t('calendar:events.election', names),
    ],
    reportTitleEnd: t('calendar:events.report', { ...names, report: '' }),
    ownLines: [
      t('common:confirmBeforeFiling'),
      t('calendar:expectedDay'),
      t('calendar:closingTimeNotKnown'),
    ],
    closingStart,
  };
}

/**
 * Takes the phone's events of an ended run away, whoever is here by then. That some had to stay is told
 * only to the person whose run it was. Nothing waits for it.
 */
export async function removeRunDates(run: DatedRun, isStillHere: () => boolean): Promise<void> {
  const outcome = await calendar.removeDeclarationEvents(run.id, signsOf(run));
  if (!isStillHere()) return;
  if (outcome === 'left' || outcome === 'kept' || outcome === 'stays') {
    for (const listener of [...listeners]) listener(outcome);
  }
}
