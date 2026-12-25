import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';

// The setup file replaces expo-router/head with a component that renders nothing; here it renders its children
// in place, so the tag the web file asks for can be read.
vi.mock('expo-router/head', () => ({
  default: ({ children }: { children?: ReactNode }) => children,
}));

const native = await vi.importActual<typeof NativeIndex>('./index.native');
const web = await vi.importActual<typeof WebIndex>('./index.web');

function themeColorMeta(): HTMLMetaElement | null {
  return document.querySelector('meta[name="theme-color"]');
}

function titleElement(): HTMLTitleElement | null {
  return document.querySelector('title');
}

describe('head', () => {
  it('both files export the same members', () => {
    expect(Object.keys(native.head).sort()).toEqual([
      'CoveredView',
      'HiddenLayer',
      'ModalLayer',
      'ThemeColor',
      'Title',
      'pageLines',
    ]);
    expect(Object.keys(web.head).sort()).toEqual([
      'CoveredView',
      'HiddenLayer',
      'ModalLayer',
      'ThemeColor',
      'Title',
      'pageLines',
    ]);
  });

  it('only the web lays its text out by the lines of a page', () => {
    expect(web.head.pageLines).toBe(true);
    expect(native.head.pageLines).toBe(false);
  });

  it('takes a covered view out of keyboard navigation until it is revealed', () => {
    const target = { current: document.createElement('div') };
    const view = render(<web.head.CoveredView target={target} />);
    expect(target.current.hasAttribute('inert')).toBe(true);
    view.unmount();
    expect(target.current.hasAttribute('inert')).toBe(false);
  });

  it('takes a modal out of the page with its hold on the focus, and gives both back', async () => {
    const layer = document.createElement('div');
    layer.innerHTML =
      '<i tabindex="0"></i><div><section><button>In it</button></section></div><i tabindex="0"></i>';
    const elsewhere = document.createElement('button');
    document.body.append(layer, elsewhere);
    const target = { current: layer.querySelector('section') };
    const button = layer.querySelector('button');
    button?.focus();
    const view = render(<web.head.HiddenLayer target={target} />);
    expect(layer.style.display).toBe('none');
    // A browser takes the focus off what is not drawn.
    button?.blur();
    view.unmount();
    expect(layer.style.display).toBe('');
    await Promise.resolve();
    expect(document.activeElement).toBe(button);

    // Focus that has gone somewhere else since stays there.
    const again = render(<web.head.HiddenLayer target={target} />);
    elsewhere.focus();
    again.unmount();
    await Promise.resolve();
    expect(document.activeElement).toBe(elsewhere);
    layer.remove();
    elsewhere.remove();
  });

  describe('the box the library draws around an open modal', () => {
    /** A box as the library marks it, with the named frame an overlay draws inside it. */
    function modalBox(): { box: HTMLElement; frame: HTMLElement } {
      const box = document.createElement('div');
      box.setAttribute('aria-modal', 'true');
      box.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Fixture"></div>';
      const frame = box.firstElementChild;
      if (!(frame instanceof HTMLElement)) throw new Error('no frame');
      return { box, frame };
    }
    // The library gives the box its role once it is on top, and takes it away when it is not.
    async function role(box: HTMLElement, value: 'dialog' | null): Promise<void> {
      if (value === null) box.removeAttribute('role');
      else box.setAttribute('role', value);
      await Promise.resolve();
    }

    it('is no dialog, so the frame inside it is the only one', async () => {
      const { box, frame } = modalBox();
      const view = render(<web.head.ModalLayer target={{ current: box }} visible={true} />);
      expect(box.hasAttribute('aria-modal')).toBe(false);
      await role(box, 'dialog');
      expect(box.getAttribute('role')).toBe('none');
      expect(box.hasAttribute('aria-modal')).toBe(false);
      expect(box.hasAttribute('inert')).toBe(false);
      // The library writes its marks again: they go again.
      box.setAttribute('aria-modal', 'true');
      await role(box, 'dialog');
      expect(box.getAttribute('role')).toBe('none');
      expect(box.hasAttribute('aria-modal')).toBe(false);
      expect(frame.getAttribute('role')).toBe('dialog');
      expect(frame.getAttribute('aria-modal')).toBe('true');
      view.unmount();
    });

    it('is inert only while another one covers it', async () => {
      const under = modalBox();
      const over = modalBox();
      const first = { current: under.box };
      const second = { current: over.box };
      const stack = (covered: boolean) => (
        <>
          <web.head.ModalLayer target={first} visible={true} />
          <web.head.ModalLayer target={second} visible={covered} />
        </>
      );
      const view = render(stack(false));
      await role(under.box, 'dialog');
      expect(under.box.hasAttribute('inert')).toBe(false);
      view.rerender(stack(true));
      // Until the library has let the lower one go, it can still give the focus up.
      expect(under.box.hasAttribute('inert')).toBe(false);
      await role(under.box, null);
      await role(over.box, 'dialog');
      expect(under.box.hasAttribute('inert')).toBe(true);
      expect(over.box.hasAttribute('inert')).toBe(false);
      expect(over.box.getAttribute('role')).toBe('none');
      view.rerender(stack(false));
      expect(under.box.hasAttribute('inert')).toBe(false);
      await role(under.box, 'dialog');
      expect(under.box.getAttribute('role')).toBe('none');
      expect(under.box.hasAttribute('inert')).toBe(false);
      view.unmount();
    });
  });

  it('the web file sets the theme-color meta tag and follows its color', () => {
    const { ThemeColor } = web.head;
    const view = render(<ThemeColor color="#F1EFE7" />);
    expect(themeColorMeta()?.getAttribute('content')).toBe('#F1EFE7');
    view.rerender(<ThemeColor color="#121210" />);
    expect(themeColorMeta()?.getAttribute('content')).toBe('#121210');
    view.unmount();
    expect(themeColorMeta()).toBeNull();
  });

  it('the web file sets the document title and follows its text', () => {
    const { Title } = web.head;
    const view = render(<Title>Status · Fixture</Title>);
    expect(titleElement()?.textContent).toBe('Status · Fixture');
    view.rerender(<Title>Sign in · Fixture</Title>);
    expect(titleElement()?.textContent).toBe('Sign in · Fixture');
    view.unmount();
    expect(titleElement()).toBeNull();
  });

  it('the phone file renders nothing', () => {
    const { ThemeColor, Title } = native.head;
    const view = render(
      <>
        <ThemeColor color="#F1EFE7" />
        <Title>Status · Fixture</Title>
      </>,
    );
    expect(view.container.childNodes).toHaveLength(0);
    expect(themeColorMeta()).toBeNull();
    expect(titleElement()).toBeNull();
    view.unmount();
  });
});
