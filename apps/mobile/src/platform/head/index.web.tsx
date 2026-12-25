import Head from 'expo-router/head';
import { useLayoutEffect } from 'react';
import type { JSX } from 'react';

import type { HeadModule, ModalLayerProps, ThemeColorProps, TitleProps } from './types';

function ThemeColor({ color }: ThemeColorProps): JSX.Element {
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

function HiddenLayer({ target }: Pick<ModalLayerProps, 'target'>): null {
  useLayoutEffect(() => {
    const node = target.current;
    if (!(node instanceof HTMLElement)) return undefined;
    // The library keeps the focus in the modal it opened last, and hands it on from two stops beside
    // the box: all of it goes, up to the element the library put in the page.
    let layer = node;
    while (layer.parentElement !== null && layer.parentElement !== document.body) {
      layer = layer.parentElement;
    }
    const held = layer.contains(document.activeElement) ? document.activeElement : null;
    const shown = layer.style.display;
    layer.style.display = 'none';
    return () => {
      layer.style.display = shown;
      // Once the whole of the change is drawn: until then the box itself may still be out of sight.
      queueMicrotask(() => {
        const free = document.activeElement === null || document.activeElement === document.body;
        if (free && held instanceof HTMLElement && held.isConnected) held.focus();
      });
    };
  }, [target]);
  return null;
}

export const head: HeadModule = {
  ThemeColor,
  Title,
  ModalLayer,
  CoveredView,
  HiddenLayer,
  pageLines: true,
};

export type * from './types';
