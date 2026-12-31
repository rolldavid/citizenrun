// PM-links: the stylesheet text of a View Transition (D-036). No DOM access.
import type { ViewTransitionRequest } from './types';

/** A CSS function call over numbers, with no spaces. */
function cssCall(name: string, values: readonly number[]): string {
  return name + '(' + values.map(String).join(',') + ')';
}

/** The rule that times the crossfade of the page. */
export function viewTransitionCss(timing: ViewTransitionRequest['timing']): string {
  return (
    '::view-transition-old(root),::view-transition-new(root){animation-duration:' +
    String(timing.fadeMs) +
    'ms;animation-timing-function:' +
    cssCall('cubic-bezier', timing.easing) +
    '}'
  );
}
