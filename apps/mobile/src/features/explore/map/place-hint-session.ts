// The line that says what choosing a place gives. It is gone for the rest of the app session once a
// place has been chosen, whichever map it was chosen on. In memory only.
import { useEffect, useState } from 'react';

let learnedNow = false;

/** For tests: a new session. */
export function resetPlaceHint(): void {
  learnedNow = false;
}

/** Whether the line is still owed; `chosen` is whether a place is chosen now. */
export function usePlaceHint(chosen: boolean): boolean {
  const [learned, setLearned] = useState(learnedNow || chosen);
  useEffect(() => {
    if (chosen) learnedNow = true;
  }, [chosen]);
  if (chosen && !learned) setLearned(true);
  return !learned;
}
