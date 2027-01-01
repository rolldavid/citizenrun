import { illustrationFor } from '@citizenrun/cards';
import { officeFilingWindow } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { deadlineDate } from '@citizenrun/shared/pages/filing-words';
import { closingAhead } from '@citizenrun/shared/pages/office-closing';
import { officeRowPlace } from '@citizenrun/shared/pages/office-row';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { RunMoment as Moment } from '@/lib/run-request';
import { RunCelebration } from '@/ui/components/run-celebration';
import { RunQuestion } from '@/ui/components/run-question';
import type { RunQuestionProps } from '@/ui/components/run-question';

import { useRunMomentActions } from '../view-models/use-run-moment-actions';

import { errorSentence } from './run-plan-parts';
import { useFilingPresent } from './use-filing-present';
import { keepNumber } from './keep-number';
import { presentRunLimit } from './present-run-limit';
import type { PresentCtx } from './present-run-plan';

/** The day filing closes, while it is still to come; null where nobody knows one. */
function closesOf(
  { office }: Moment['ask'],
  ctx: PresentCtx,
): RunQuestionProps['office']['closes'] {
  const deadline = office.filingDeadline;
  if (deadline === null || !closingAhead(office, ctx.now)) {
    return null;
  }
  return deadlineDate(deadline.date, deadline.timezone ?? office.jurisdiction.timezone, ctx);
}

function failureOf(
  step: Moment['step'],
  { again, dropsOnly }: { again: boolean; dropsOnly: boolean },
  t: TFunction,
): RunQuestionProps['failure'] {
  if (step.at !== 'failed') {
    return null;
  }
  if (step.reason === 'offline') {
    return { text: t('run:question.offline'), again };
  }
  if (step.reason === 'lost') {
    // Of more runs than may be, the press only drops one.
    return { text: dropsOnly ? t('run:limit.lost') : t('run:question.lost'), again };
  }
  return { text: errorSentence(step.reason, t), again };
}

/**
 * One ask as it is drawn: the question until the server has said yes, then the celebration. While one
 * gives way to the other, and while the last one leaves, `open` says which still stands.
 */
export function RunMoment({ moment, open }: { moment: Moment; open: boolean }): JSX.Element {
  const { t, ctx } = useFilingPresent([officeFilingWindow(moment.ask.office)]);
  // The place of an office is written by the cards' catalog.
  useTranslation('cards');
  const { ask, step, chosen } = moment;
  const actions = useRunMomentActions(moment);
  const { office } = ask;
  const title = keepNumber(office.title);
  const place = officeRowPlace(office, t);
  const illustration = illustrationFor(office.officeTypeId);
  const celebrates = step.at === 'celebrating';
  return (
    <>
      <RunQuestion
        open={open && !celebrates && step.at !== 'opening'}
        office={{ title, place, closes: closesOf(ask, ctx), illustration }}
        // It leaves as it stood when the answer came.
        busy={step.at === 'sending' || celebrates}
        slow={actions.slow}
        failure={failureOf(step, actions, t)}
        last={actions.last}
        limit={
          actions.toDrop === null
            ? null
            : {
                ...presentRunLimit({ runs: actions.toDrop, chosen, office: title }, t, ctx),
                onChoose: actions.onChoose,
              }
        }
        onYes={actions.onYes}
        onClose={actions.onClose}
      />
      <RunCelebration
        open={open && celebrates}
        office={{ title, place, illustration }}
        next={ask.openPlan ? t('run:celebration.opens') : t('run:celebration.ready')}
        onAnyKey={actions.onAnyKey}
        onEnd={actions.onCelebrated}
      />
    </>
  );
}
