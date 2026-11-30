import { useEffect, useState } from 'react';

/** Once for each new focusSeq: a new key and autoFocus for the search field; otherwise the last key and no autoFocus. */
export function useSearchFieldFocus(focusSeq: number): { fieldKey: string; autoFocus: boolean } {
  // The last request the field was mounted for.
  const [handled, setHandled] = useState(0);
  const due = focusSeq > handled;

  useEffect(() => {
    if (!due) return undefined;
    // The field has mounted with its focus: from the next frame the request is spent.
    const frame = requestAnimationFrame(() => {
      setHandled(focusSeq);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [due, focusSeq]);

  return { fieldKey: `search-${String(due ? focusSeq : handled)}`, autoFocus: due };
}
