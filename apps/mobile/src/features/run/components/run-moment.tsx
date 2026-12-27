import { illustrationFor } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { RunMoment as Moment } from '@/lib/run-request';
import { RunCelebration } from '@/ui/components/run-celebration';
import { RunQuestion } from '@/ui/components/run-question';
import type { RunQuestionProps } from '@/ui/components/run-question';
import { deadlineDate, officeRowClosing, officeRowPlace } from '@/ui/present';

import { useRunMomentActions } from '../view-models/use-run-moment-actions';

import { errorSentence, useRunPresent } from './run-plan-parts';
import { presentRunLimit } from './present-run-limit';
import type { PresentCtx } from './present-run-plan';

/** The day filing closes, while it is still to come; null where nobody knows one. */
function closesOf(
  { office }: Moment['ask'],
  t: TFunction,
  ctx: PresentCtx,
): RunQuestionProps['office']['closes'] {
  const deadline = office.filingDeadline;
  if (deadline === null || officeRowClosing(office, t, ctx).state !== 'open') {
    return null;
  }
  return deadlineDate(deadline.date, deadline.timezone ?? office.jurisdiction.timezone, ctx);
}

function failureOf(
  step: Moment['step'],
  again: boolean,
  t: TFunction,
): RunQuestionProps['failure'] {
  if (step.at !== 'failed') {
    return null;
  }
  return {
    text: step.reason === 'offline' ? t('run:question.offline') : errorSentence(step.reason, t),
    again,
  };
}

/**
 * One ask as it is drawn: the question until the server has said yes, then the celebration. While one
 * gives way to the other, and while the last one leaves, `open` says which still stands.
 */
export function RunMoment({ moment, open }: { moment: Moment; open: boolean }): JSX.Element {
  const { t, ctx } = useRunPresent();
  // The place of an office is written by the cards' catalog.
  useTranslation('cards');
  const { ask, step, chosen } = moment;
  const actions = useRunMomentActions(moment);
  const { office } = ask;
  const title = office.title;
  const place = officeRowPlace(office, t);
  const illustration = illustrationFor(office.officeTypeId);
  const celebrates = step.at === 'celebrating';
  return (
    <>
      <RunQuestion
        open={open && !celebrates && step.at !== 'opening'}
        office={{ title, place, closes: closesOf(ask, t, ctx), illustration }}
        // It leaves as it stood when the answer came.
        busy={step.at === 'sending' || celebrates}
        failure={failureOf(step, actions.again, t)}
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
