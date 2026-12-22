import type { JSX } from 'react';

import { Dialog } from '@/ui/components/dialog';

import { useRunPresent } from './run-plan-parts';

export type FiledSurveyDialogProps = {
  open: boolean;
  /** Yes or No is one anonymous answer; null is Skip, Escape, the scrim or the back gesture. */
  onAnswer: (answer: 'yes' | 'no' | null) => void;
};

/**
 * "Did you file using {{appName}}?": two equal answers and Skip. Yes and No look the same, so
 * neither is pushed, and the dialog shows nothing after an answer.
 */
export function FiledSurveyDialog({ open, onAnswer }: FiledSurveyDialogProps): JSX.Element {
  const { t } = useRunPresent();
  return (
    <Dialog
      open={open}
      onClose={() => {
        onAnswer(null);
      }}
      size="sm"
      dismissible={true}
      title={t('run:survey.title')}
      body={t('run:survey.body')}
      actions={[
        {
          label: t('run:survey.skip'),
          variant: 'quiet',
          onPress: () => {
            onAnswer(null);
          },
          testID: 'run.survey-skip',
        },
        {
          label: t('run:survey.no'),
          variant: 'secondary',
          onPress: () => {
            onAnswer('no');
          },
          testID: 'run.survey-no',
        },
        {
          label: t('run:survey.yes'),
          variant: 'secondary',
          onPress: () => {
            onAnswer('yes');
          },
          testID: 'run.survey-yes',
        },
      ]}
      testID="run.survey-dialog"
    />
  );
}
