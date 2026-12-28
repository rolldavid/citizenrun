import type { TextInputInstance } from 'react-native';

/**
 * Gives a field the focus with the caret at `at`, an index of its words. A browser puts the caret
 * of a field that has just been drawn before its words, and a phone puts it where it likes.
 */
export function focusAt(field: TextInputInstance | null, at: number): void {
  if (field === null) return;
  field.focus();
  // On the web a field is the browser's own, with the browser's name for it.
  const host: unknown = field;
  if (typeof host === 'object' && host !== null && 'setSelectionRange' in host) {
    (host as HTMLTextAreaElement).setSelectionRange(at, at);
  } else {
    field.setSelection(at, at);
  }
}
