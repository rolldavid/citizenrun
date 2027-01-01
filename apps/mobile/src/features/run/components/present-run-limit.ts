import { illustrationFor } from '@citizenrun/cards';
import { LIMITS, daysUntil } from '@citizenrun/shared';
import type { DeclarationView, TFunction } from '@citizenrun/shared';
import { deadlineDate } from '@citizenrun/shared/pages/filing-words';
import { closingAhead } from '@citizenrun/shared/pages/office-closing';
import { officeRowPlace } from '@citizenrun/shared/pages/office-row';

import type { RunLimitProps, RunLimitRow } from '@/ui/components/run-limit';

import { keepNumber } from './keep-number';
import type { PresentCtx } from './present-run-plan';

// After every date: the runs with none.
const LAST = '~';

/** Null too where the answer is of a server that did not send the date yet. */
function electionDateOf(run: Partial<Pick<DeclarationView, 'electionDate'>>): string | null {
  return run.electionDate ?? null;
}

/** The date of a run that says most about dropping it, and where the run stands among the others. */
function dateOf(run: DeclarationView, t: TFunction, ctx: PresentCtx): { text: string; at: string } {
  const { office } = run;
  const zone = office.jurisdiction.timezone;
  const words = (date: string): string => deadlineDate(date, zone, ctx);
  const own = electionDateOf(run);
  if (own !== null && daysUntil(own, zone, ctx.now) < 0) {
    return { text: t('run:limit.over', { date: words(own) }), at: own };
  }
  const deadline = office.filingDeadline;
  if (deadline !== null && closingAhead(office, ctx.now)) {
    return {
      text: t('run:limit.closes', {
        date: deadlineDate(deadline.date, deadline.timezone ?? zone, ctx),
      }),
      at: deadline.date,
    };
  }
  const next = own ?? office.nextElection?.electionDate ?? null;
  return next === null || daysUntil(next, zone, ctx.now) < 0
    ? { text: t('run:limit.noDate'), at: LAST }
    : { text: t('run:limit.election', { date: words(next) }), at: next };
}

function standingOf(run: DeclarationView, t: TFunction): string {
  const seen = run.isPublic ? t('run:limit.public') : t('run:limit.private');
  const steps =
    run.stepsDone === 0 ? t('run:limit.noSteps') : t('run:limit.steps', { count: run.stepsDone });
  return t('run:limit.standing', {
    steps: run.filed ? t('run:limit.filed') : steps,
    seen,
  });
}

function endsOf(run: DeclarationView | undefined, t: TFunction): string {
  if (run === undefined) {
    return t('run:limit.ends');
  }
  const office = keepNumber(run.office.title);
  const ends = run.publicListed
    ? t('run:limit.endsPublic', { office })
    : t('run:limit.endsPrivate', { office });
  return run.filed ? t('run:limit.endsFiled', { ends }) : ends;
}

/**
 * The offices a person runs for, to choose the one to drop from: those whose election is over first,
 * then by their next date. More of them than one account may have are dropped one at a time.
 */
export function presentRunLimit(
  input: { runs: readonly DeclarationView[]; chosen: string | null; office: string },
  t: TFunction,
  ctx: PresentCtx,
): Omit<RunLimitProps, 'onChoose'> {
  const { runs, chosen, office } = input;
  const rows = runs
    .map((run) => {
      const date = dateOf(run, t, ctx);
      const row: RunLimitRow = {
        id: run.id,
        title: keepNumber(run.office.title),
        place: officeRowPlace(run.office, t),
        illustration: illustrationFor(run.office.officeTypeId),
        date: date.text,
        standing: standingOf(run, t),
      };
      return { row, at: date.at };
    })
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map(({ row }) => row);
  const dropped = runs.find((run) => run.id === chosen);
  const over = runs.length > LIMITS.openRunsAtOnce;
  const name = keepNumber(dropped?.office.title ?? '');
  return {
    title: t('run:limit.title', { count: runs.length }),
    body: over
      ? t('run:limit.bodyOver', { office, count: runs.length - LIMITS.openRunsAtOnce + 1 })
      : t('run:limit.body', { office }),
    rows,
    chosen: dropped?.id ?? null,
    ends: endsOf(dropped, t),
    yes: over ? t('run:limit.drop', { office: name }) : t('run:limit.yes', { office: name }),
  };
}
