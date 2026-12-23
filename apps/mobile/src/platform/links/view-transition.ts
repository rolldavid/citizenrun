// PM-links: the name and the stylesheet text of a View Transition (MO-card-to-page, D-036). No DOM access.
import type { ViewTransitionRequest } from './types';

const TRANSITION_NAME = /^[a-z][a-z0-9-]{0,31}$/;
/** CSS keywords, which are not names. */
const RESERVED_NAMES: readonly string[] = ['none', 'auto'];

/** True for a view-transition-name this app may set: a short lower-case CSS identifier. */
export function isTransitionName(name: string): boolean {
  return TRANSITION_NAME.test(name) && !RESERVED_NAMES.includes(name);
}

/** A CSS function call over numbers, with no spaces. */
function cssCall(name: string, values: readonly number[]): string {
  return name + '(' + values.map(String).join(',') + ')';
}

/** The rules that time a transition: the page crossfade, and the shared element's move when it has a name. */
export function viewTransitionCss(
  name: string | null,
  timing: ViewTransitionRequest['timing'],
): string {
  const easing = cssCall('cubic-bezier', timing.easing);
  const page =
    '::view-transition-old(root),::view-transition-new(root){animation-duration:' +
    String(timing.fadeMs) +
    'ms;animation-timing-function:' +
    easing +
    '}';
  if (name === null) {
    return page;
  }
  return (
    page +
    '::view-transition-group(' +
    name +
    '){animation-duration:' +
    String(timing.moveMs) +
    'ms;animation-timing-function:' +
    easing +
    ';overflow:hidden}'
  );
}
