import { APP_BAR_VIEW, FIRST_VIEW } from '@citizenrun/shared';

// What a person did on the first view the server wrote, before the app was there (E-WEB-05): it is
// read from the view as the view goes, and done on the app's own controls.

/** What was typed in a field, and whether the person is still in it. */
type Typed = {
  id: string;
  text: string;
  focused: boolean;
  start: number | null;
  end: number | null;
};
type Press = { id: string; how: 'press' | 'enter'; at: number };
export type EarlyPresses = { typed: readonly Typed[]; presses: readonly Press[] };

const idOf = (control: Element): string => control.getAttribute(FIRST_VIEW.control) ?? '';

/** Everything a person has done on the view so far, or on its announcement bar. */
export function pressesOn(view: HTMLElement): EarlyPresses {
  const fields = [...view.querySelectorAll<HTMLInputElement>(`input[${FIRST_VIEW.control}]`)];
  const typed = fields
    .filter((field) => field.value !== '' || field === document.activeElement)
    .map((field) => ({
      id: idOf(field),
      text: field.value,
      focused: field === document.activeElement,
      start: field.selectionStart,
      end: field.selectionEnd,
    }));
  const marked = (mark: string, how: Press['how']): Press[] =>
    [...view.querySelectorAll(`[${mark}]`)].map((control) => ({
      id: idOf(control),
      how,
      at: Number(control.getAttribute(mark)),
    }));
  const presses = [...marked(FIRST_VIEW.pressed, 'press'), ...marked(FIRST_VIEW.entered, 'enter')];
  return { typed, presses: presses.sort((a, b) => a.at - b.at) };
}

/** The app's own control, once it is drawn and takes a press. */
function controlOf(id: string): HTMLElement | null {
  const control = document
    .getElementById('root')
    ?.querySelector<HTMLElement>(`[data-testid="${CSS.escape(id)}"]`);
  return control === undefined || control?.getAttribute('aria-disabled') === 'true'
    ? null
    : (control ?? null);
}

/** Whether the app has every control that was used; true where none was. */
export function hasControlsFor({ typed, presses }: EarlyPresses): boolean {
  return [...typed, ...presses].every(({ id }) => controlOf(id) !== null);
}

/** The announcement bar of the view that the app, which asks for its own on demand, has not drawn yet. */
export function barToKeep(view: HTMLElement): Element | null {
  return controlOf(APP_BAR_VIEW.close) === null
    ? view.querySelector(`[${APP_BAR_VIEW.box}]:not([hidden])`)
    : null;
}

/** The same without what was done on the announcement bar. */
export function withoutBar({ typed, presses }: EarlyPresses): EarlyPresses {
  return { typed, presses: presses.filter(({ id }) => id !== APP_BAR_VIEW.getApp) };
}

/** Gives a field the text as typing it would: the app's field is told of it by the same event. */
function type(field: HTMLInputElement, text: string): void {
  // The element's own way to take a text: React puts one of its own before it, which hides the change.
  Reflect.set(HTMLInputElement.prototype, 'value', text, field);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Does on the app's controls what was done on the view, which is gone: the text and the caret at once,
 * so that somebody who is typing types on, then each press in its order.
 */
export function carryOut({ typed, presses }: EarlyPresses): void {
  for (const { id, text, focused, start, end } of typed) {
    const field = controlOf(id);
    if (!(field instanceof HTMLInputElement)) continue;
    if (focused) field.focus({ preventScroll: true });
    if (text !== '') type(field, text);
    // An email field has no caret to read or to set.
    if (!focused || start === null) continue;
    const setCaret = (): void => {
      if (field.value === text) field.setSelectionRange(start, end);
    };
    setCaret();
    // While React is drawing it takes the text back and writes it again as it ends, caret last.
    queueMicrotask(setCaret);
  }
  // Each in a turn of its own, so it finds what the one before it changed.
  const [next, ...rest] = presses;
  if (next === undefined) return;
  setTimeout(() => {
    const control = controlOf(next.id);
    if (next.how === 'press') control?.click();
    else {
      control?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    }
    carryOut({ typed: [], presses: rest });
  }, 0);
}
