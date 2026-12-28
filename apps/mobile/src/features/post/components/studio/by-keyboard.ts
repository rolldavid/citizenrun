/** An element that can say whether a selector matches it: a page's can, a phone's view cannot. */
type Matcher = { matches: (selector: string) => boolean };

function isMatcher(element: unknown): element is Matcher {
  return (
    typeof element === 'object' &&
    element !== null &&
    'matches' in element &&
    typeof element.matches === 'function'
  );
}

/** True for a focus a keyboard brought. A phone moves the focus for nothing else. */
export function byKeyboard(focused: unknown): boolean {
  return !isMatcher(focused) || focused.matches(':focus-visible');
}
