// The wide map (D-1087): whether the list beside the map is hidden. The choice lasts for the app
// session, in memory only: a new session starts with the list.
import { useState } from 'react';

let wideNow = false;

/** For tests: a new session. */
export function resetWideMap(): void {
  wideNow = false;
}

/** Whether the map is wide, and the function that sets it for the rest of the session. */
export function useWideMap(): [boolean, (next: boolean) => void] {
  const [wide, setWide] = useState(wideNow);
  return [
    wide,
    (next) => {
      wideNow = next;
      setWide(next);
    },
  ];
}
