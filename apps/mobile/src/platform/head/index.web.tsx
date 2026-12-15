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

// react-native-web marks every open modal's root `aria-modal` and gives the role `dialog` only to
// the topmost, so a modal under another would carry `aria-modal` with no role. The open modals'
// roots, in the order they opened: the last is on top.
const open: HTMLElement[] = [];

/** Marks one modal root for its place in the stack. */
function mark(node: HTMLElement): void {
  if (node.getAttribute('role') === 'dialog') {
    node.setAttribute('aria-modal', 'true');
  } else {
    node.removeAttribute('aria-modal');
  }
  // The top modal never goes inert, so focus can always enter it; one under it is marked inert
  // only once react-native-web has let it go, after the top one has taken focus.
  if (open.at(-1) === node || node.getAttribute('role') === 'dialog') {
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
    observer.observe(node, { attributes: true, attributeFilter: ['role'] });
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

export const head: HeadModule = { ThemeColor, Title, ModalLayer, CoveredView };

export type * from './types';
