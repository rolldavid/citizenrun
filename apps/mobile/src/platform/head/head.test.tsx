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

describe('head.FocusSource', () => {
  const root = document.documentElement;
  const key = (name: string, target: EventTarget, held: KeyboardEventInit = {}): void => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, ...held }));
  };
  const press = (target: EventTarget): void => {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  };

  it('marks the page with what moved the focus last', () => {
    const drawn = render(
      <>
        <web.head.FocusSource />
        <button type="button">one</button>
        <input aria-label="two" />
      </>,
    );
    const button = drawn.getByRole('button');
    const field = drawn.getByLabelText('two');
    // Nobody has pressed anything yet: the browser decides.
    button.focus();
    expect(root.dataset.focus).toBeUndefined();
    button.blur();

    press(button);
    button.focus();
    expect(root.dataset.focus).toBe('pointer');
    // The next keys move no focus: the clicked control stays without a frame.
    key('Shift', button);
    key('4', button, { metaKey: true, shiftKey: true });
    key('ArrowDown', button);
    expect(root.dataset.focus).toBe('pointer');

    key('Tab', button);
    field.focus();
    expect(root.dataset.focus).toBe('keys');
    // Writing says nothing about how the person moves.
    key('a', field);
    button.focus();
    expect(root.dataset.focus).toBe('keys');

    // A press takes the frame away at once, also from the control that has the focus.
    press(button);
    expect(root.dataset.focus).toBe('pointer');
    field.focus();
    key('a', field);
    key('Enter', field);
    button.focus();
    expect(root.dataset.focus).toBe('pointer');

    drawn.unmount();
    expect(root.dataset.focus).toBeUndefined();
  });

  it('gives no frame to a control the app focused in a dialog before anybody pressed anything', () => {
    const drawn = render(
      <>
        <web.head.FocusSource />
        <button type="button">page</button>
        <div role="dialog" aria-label="Fixture">
          <button type="button">close</button>
        </div>
      </>,
    );
    const page = drawn.getByRole('button', { name: 'page' });
    const close = drawn.getByRole('button', { name: 'close' });
    close.focus();
    expect(root.dataset.focus).toBe('pointer');
    // On the page itself the browser decides, as before.
    page.focus();
    expect(root.dataset.focus).toBeUndefined();
    close.focus();
    key('Tab', close);
    expect(root.dataset.focus).toBe('keys');
    drawn.unmount();
  });

  it('takes Alt and Tab for the keyboard, and Control and Tab for the browser', () => {
    const drawn = render(
      <>
        <web.head.FocusSource />
        <button type="button">one</button>
      </>,
    );
    const button = drawn.getByRole('button');
    press(button);
    key('Tab', document.body, { ctrlKey: true });
    button.focus();
    expect(root.dataset.focus).toBe('pointer');
    button.blur();
    key('Tab', document.body, { altKey: true });
    button.focus();
    expect(root.dataset.focus).toBe('keys');
    drawn.unmount();
  });

  it('marks the page at once at Tab, for a control that keeps the focus', () => {
    const drawn = render(
      <>
        <web.head.FocusSource />
        <button type="button">one</button>
      </>,
    );
    const button = drawn.getByRole('button');
    press(button);
    button.focus();
    key('Tab', button);
    expect(root.dataset.focus).toBe('keys');
    drawn.unmount();
  });

  it('takes a focus that enters with the window for the keyboard, unless a pointer brought it', () => {
    const drawn = render(
      <>
        <web.head.FocusSource />
        <button type="button">one</button>
        <button type="button">two</button>
      </>,
    );
    const one = drawn.getByRole('button', { name: 'one' });
    const two = drawn.getByRole('button', { name: 'two' });
    const enter = (): void => {
      window.dispatchEvent(new FocusEvent('focus'));
    };
    // Back to the window by a click on another control.
    press(one);
    one.focus();
    enter();
    press(two);
    two.focus();
    expect(root.dataset.focus).toBe('pointer');
    // Back to the window, which gives the focus to the control that had it, also after a key that
    // moved no focus.
    key(' ', two);
    enter();
    two.dispatchEvent(new FocusEvent('focus'));
    expect(root.dataset.focus).toBe('pointer');
    // From the address bar by Tab.
    enter();
    one.focus();
    expect(root.dataset.focus).toBe('keys');
    drawn.unmount();
  });

  it('is nothing on a phone', () => {
    const drawn = render(<native.head.FocusSource />);
    expect(root.dataset.focus).toBeUndefined();
    drawn.unmount();
  });
});

describe('head', () => {
  it('both files export the same members', () => {
    expect(Object.keys(native.head).sort()).toEqual([
      'CoveredView',
      'FocusSource',
      'ModalLayer',
      'ThemeColor',
      'Title',
      'pageLines',
    ]);
    expect(Object.keys(web.head).sort()).toEqual([
      'CoveredView',
      'FocusSource',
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
    const view = render(<ThemeColor color="#F1EFE7" text="#111433" />);
    expect(themeColorMeta()?.getAttribute('content')).toBe('#F1EFE7');
    // What a browser fills into a field takes the text's color from the page.
    const fieldText = (): string =>
      document.documentElement.style.getPropertyValue('--field-text').trim();
    expect(fieldText()).toBe('#111433');
    view.rerender(<ThemeColor color="#121210" text="#F2F4FF" />);
    expect(themeColorMeta()?.getAttribute('content')).toBe('#121210');
    expect(fieldText()).toBe('#F2F4FF');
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
        <ThemeColor color="#F1EFE7" text="#111433" />
        <Title>Status · Fixture</Title>
      </>,
    );
    expect(view.container.childNodes).toHaveLength(0);
    expect(themeColorMeta()).toBeNull();
    expect(titleElement()).toBeNull();
    view.unmount();
  });
});
