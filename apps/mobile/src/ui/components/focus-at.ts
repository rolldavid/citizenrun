import type { TextInputInstance } from 'react-native';

/** True for a field of a page: one that a browser draws, and not a phone's app. */
export function isPageField(field: unknown): field is HTMLTextAreaElement {
  return typeof field === 'object' && field !== null && 'setSelectionRange' in field;
}

/**
 * Gives a field the focus with the caret at `at`, an index of its words. A browser puts the caret
 * of a field that has just been drawn before its words, and a phone puts it where it likes.
 */
export function focusAt(field: TextInputInstance | null, at: number): void {
  if (field === null) return;
  field.focus();
  // On the web a field is the browser's own, with the browser's name for it.
  const host: unknown = field;
  if (isPageField(host)) {
    host.setSelectionRange(at, at);
  } else {
    field.setSelection(at, at);
  }
}
