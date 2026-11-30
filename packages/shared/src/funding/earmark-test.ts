/** A memo or purpose text that marks a contribution as earmarked (L-earmark-test). */
export const EARMARK_PATTERN = /earmark|earmk|ermk|conduit/i;

/** True when either text is a string that matches EARMARK_PATTERN. Stores nothing (L-earmark-test). */
export function isEarmarkText(memoText: string | null, purposeText: string | null): boolean {
  return (
    (memoText !== null && EARMARK_PATTERN.test(memoText)) ||
    (purposeText !== null && EARMARK_PATTERN.test(purposeText))
  );
}
