import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// CARD-tests: a canvas root names its gradients from a hook, and a hook runs only inside a render.

/** Runs `read` inside one React render, so the components it calls may use hooks; returns what it returns. */
export function inRender<T>(read: () => T): T {
  const held: T[] = [];
  function Probe(): null {
    held.push(read());
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  const [value] = held;
  if (value === undefined) {
    throw new Error('The probe did not render.');
  }
  return value;
}
