import { afterEach, describe, expect, it } from 'vitest';

import { linkTo, pageOf, restFocus } from './focus-rest';

const HREF = '/p/probe';

/** Puts one page in the document, in place of whatever stood there. */
function page(html: string): void {
  document.body.innerHTML = html;
}

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`nothing has the id ${id}`);
  }
  return element;
}

/** Makes the page say that it does not draw `element`, as a browser says of a hidden screen. */
function undrawn(element: HTMLElement): void {
  Object.defineProperty(element, 'checkVisibility', { value: () => false });
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('focus-rest', () => {
  it("a phone's view stands in no page", () => {
    expect(pageOf(null)).toBeNull();
    expect(pageOf(undefined)).toBeNull();
    expect(pageOf({ focus: () => undefined, measure: () => undefined })).toBeNull();
    page('<div id="host"></div>');
    expect(pageOf(byId('host'))).toBe(document);
  });

  it('the link to an address is the first one the keyboard can reach', () => {
    page(`
      <div inert><a id="under" href="${HREF}"></a></div>
      <div aria-hidden="true"><a id="hidden" href="${HREF}"></a></div>
      <a id="gone" href="${HREF}"></a>
      <a id="other" href="${HREF}/more"></a>
      <a id="first" href="${HREF}"></a>
      <a id="second" href="${HREF}"></a>
    `);
    undrawn(byId('gone'));
    expect(linkTo(document, HREF)).toBe(byId('first'));
    expect(linkTo(document, '/p/none')).toBeNull();
  });

  it('a focus that rests on nothing goes to the opener, then the heading, then the main content', () => {
    page(`
      <div role="main" id="main" tabindex="-1">
        <div inert><h1 id="covered" tabindex="-1"></h1></div>
        <h1 id="heading" tabindex="-1"></h1>
        <a id="opener" href="${HREF}"></a>
      </div>
    `);
    expect(document.activeElement).toBe(document.body);
    restFocus(document, linkTo(document, HREF));
    expect(document.activeElement).toBe(byId('opener'));

    byId('opener').blur();
    restFocus(document);
    // The heading of the screen in view: never one a screen in front keeps out of reach.
    expect(document.activeElement).toBe(byId('heading'));

    // A heading that takes no focus, or none at all, leaves the main content to take it.
    byId('heading').blur();
    byId('heading').removeAttribute('tabindex');
    restFocus(document);
    expect(document.activeElement).toBe(byId('main'));
    byId('main').blur();
    byId('heading').remove();
    restFocus(document);
    expect(document.activeElement).toBe(byId('main'));
  });

  it('a heading as a role counts, and a page with no place for the focus is left alone', () => {
    page('<div id="heading" role="heading" aria-level="1" tabindex="-1"></div>');
    restFocus(document);
    expect(document.activeElement).toBe(byId('heading'));

    page('<div role="heading" aria-level="2" tabindex="-1"></div><p></p>');
    restFocus(document);
    expect(document.activeElement).toBe(document.body);
  });

  it('a control that has the focus keeps it', () => {
    page(`
      <h1 id="heading" tabindex="-1"></h1>
      <a id="opener" href="${HREF}"></a>
      <button id="held" type="button"></button>
    `);
    byId('held').focus();
    restFocus(document, linkTo(document, HREF));
    expect(document.activeElement).toBe(byId('held'));
  });
});
