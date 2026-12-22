import { useAnswerFiledSurvey as useAnswerFiledSurveyMutation } from '@citizenrun/shared/api';
import { useCallback } from 'react';

/**
 * The anonymous "Did you file using CitizenRun?" answer (E-RUN-06). Each request adds one to the
 * month's tally, so an answer is sent once: no retry, no resend, nothing optimistic. The answer
 * lives only in the request body: never in a query key, a URL, a log or a report (INV-21).
 */
export function useAnswerFiledSurvey(): { send: (answer: 'yes' | 'no') => void } {
  const { mutate } = useAnswerFiledSurveyMutation({ mutation: { retry: 0 } });
  const send = useCallback(
    (answer: 'yes' | 'no') => {
      mutate({ data: { answer } });
    },
    [mutate],
  );
  return { send };
}
