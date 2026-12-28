import Head from 'expo-router/head';
import { useLayoutEffect } from 'react';
import type { JSX } from 'react';

import type { HeadModule, ModalLayerProps, ThemeColorProps, TitleProps } from './types';

function ThemeColor({ color, text }: ThemeColorProps): JSX.Element {
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--field-text', text);
  }, [text]);
  return (
    <Head>
      <meta name="theme-color" content={color} />
    </Head>
  );
}

function Title({ children }: TitleProps): JSX.Element {
  return (
    <Head>
      <title>{children}</title>
    </Head>
  );
}

// react-native-web draws a box around every open modal, marks it `aria-modal` and gives the topmost
// the role `dialog`. The overlay's own frame inside it is the dialog: it has the name, the role and
// `aria-modal`. So the box is made none, or a screen reader would meet two. The role the library
// gives or takes away still says which modal it holds the focus in. The open modals' boxes, in the
// order they opened: the last is on top.
const open: HTMLElement[] = [];

/** The role of a box the library holds the focus in, once it is no dialog; one it let go has none. */
const HELD = 'none';

/** Marks one modal's box for its place in the stack. */
function mark(node: HTMLElement): void {
  if (node.getAttribute('role') === 'dialog') {
    node.setAttribute('role', HELD);
  }
  node.removeAttribute('aria-modal');
  // The top modal never goes inert, so focus can always enter it; one under it is marked inert
  // only once react-native-web has let it go, after the top one has taken focus.
  if (open.at(-1) === node || node.getAttribute('role') === HELD) {
    node.removeAttribute('inert');
  } else {
    node.setAttribute('inert', '');
  }
}

function ModalLayer({ target, visible }: ModalLayerProps): null {
  // A layout effect, so a closing modal's cleanup frees the one under it before react-native-web
  // gives focus back to the control that opened the closing one.
  useLayoutEffect(() => {
    const node = target.current;
    if (!visible || !(node instanceof HTMLElement)) return undefined;
    open.push(node);
    mark(node);
    const observer = new MutationObserver(() => {
      mark(node);
    });
    observer.observe(node, { attributes: true, attributeFilter: ['role', 'aria-modal'] });
    return () => {
      observer.disconnect();
      const index = open.indexOf(node);
      if (index !== -1) open.splice(index, 1);
      node.removeAttribute('inert');
      const top = open.at(-1);
      if (top !== undefined) mark(top);
    };
  }, [target, visible]);
  return null;
}

function CoveredView({ target }: Pick<ModalLayerProps, 'target'>): null {
  useLayoutEffect(() => {
    const node = target.current;
    if (!(node instanceof HTMLElement) || node.hasAttribute('inert')) return undefined;
    node.setAttribute('inert', '');
    return () => {
      node.removeAttribute('inert');
    };
  }, [target]);
  return null;
}

/** Keys that only change another key: alone they move no focus. */
const HELD_KEYS: ReadonlySet<string> = new Set([
  'Alt',
  'AltGraph',
  'CapsLock',
  'Control',
  'Fn',
  'Meta',
  'Shift',
]);

/** What a page opens over itself: the app puts the focus in it, on a control nobody has reached for. */
const DIALOG = '[role="dialog"], [role="alertdialog"]';

/** True for a key that writes into the field it is pressed in. */
function writes(event: KeyboardEvent): boolean {
  const { target } = event;
  if (!(target instanceof HTMLElement) || event.key === 'Tab' || event.key === 'Escape') {
    return false;
  }
  return target.isContentEditable || target.matches('input, textarea, select');
}

function FocusSource(): null {
  useLayoutEffect(() => {
    const root = document.documentElement;
    // Null until a person has pressed anything: until then the browser alone decides, so a focus an
    // extension or an assistive tool gives stays visible.
    let keys: boolean | null = null;
    let entered: { readonly from: Element | null } | null = null;
    const mark = (): void => {
      if (keys !== null) root.dataset.focus = keys ? 'keys' : 'pointer';
    };
    // A dialog that opens by itself, as after signing in on a page loaded anew, before anybody has
    // pressed anything: its first control has the focus and no frame, until the first key.
    const markUntouched = (target: Element): void => {
      if (target.closest(DIALOG) === null) delete root.dataset.focus;
      else root.dataset.focus = 'pointer';
    };
    const onKey = (event: KeyboardEvent): void => {
      const { altKey, ctrlKey, key, metaKey } = event;
      // Marked at once: where a control is the only one, Tab gives no focus anew. Safari on a Mac
      // goes from control to control with Alt and Tab together.
      if (key === 'Tab' && !metaKey && !ctrlKey) {
        entered = null;
        keys = true;
        mark();
        return;
      }
      // A shortcut of the browser or the system moves no focus in the page.
      if (HELD_KEYS.has(key) || metaKey || ctrlKey || altKey) return;
      entered = null;
      if (!writes(event)) keys = true;
    };
    const onPointer = (): void => {
      entered = null;
      keys = false;
      mark();
    };
    // Tab from the address bar tells the page of no key: the window gets the focus, and then
    // another element than the one that had it before. A click there comes with its pointer first.
    // The element that gets back the focus it had keeps the look it had.
    const onFocus = (event: FocusEvent): void => {
      if (!(event.target instanceof Element)) {
        entered = { from: document.activeElement };
        return;
      }
      if (entered !== null) {
        if (event.target === entered.from) return;
        entered = null;
        keys = true;
      }
      if (keys === null) markUntouched(event.target);
      else mark();
    };
    // Before every listener in the page, so each reads the mark of the focus it is told of.
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('focus', onFocus, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('focus', onFocus, true);
      delete root.dataset.focus;
    };
  }, []);
  return null;
}

export const head: HeadModule = {
  ThemeColor,
  Title,
  ModalLayer,
  CoveredView,
  FocusSource,
  pageLines: true,
};

export type * from './types';
