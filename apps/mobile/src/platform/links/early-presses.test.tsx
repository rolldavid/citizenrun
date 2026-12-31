import {
  APP_BAR_VIEW,
  EXPLORE_CONTROLS,
  EXPLORE_TOPIC_CONTROLS,
  LANDING_CONTROLS,
} from '@citizenrun/shared';
import { act, fireEvent, screen } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPLORE_TEST_IDS } from '@/features/explore/components/explore-test-ids';
import { ALL_TOPICS_ID } from '@/features/explore/components/present-topics';
import { LANDING_TEST_IDS } from '@/features/landing/components/landing-test-ids';
import { renderWithProviders } from '@/test/render';
import { Button } from '@/ui/components/button';
import { SearchField } from '@/ui/components/search-field';
import { TextField } from '@/ui/components/text-field';
import { ZipField } from '@/ui/components/zip-field';

import { removeView } from './hand-focus';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const LIST = 'fixture.list';
const did: string[] = [];

/** The app's page: the controls the view stands for, each saying what it did. */
function Page({ isReady = true }: { isReady?: boolean }): JSX.Element {
  const [text, setText] = useState('');
  const [zip, setZip] = useState('');
  return (
    <>
      <SearchField
        label="Search"
        placeholder="Search"
        value={text}
        onChangeText={setText}
        onSubmit={() => did.push(`enter ${text}`)}
        testID={EXPLORE_CONTROLS.search}
      />
      <Button
        variant="secondary"
        label="Filters"
        onPress={() => did.push('filters')}
        testID={EXPLORE_CONTROLS.filters}
      />
      <Button
        variant="secondary"
        label="Map"
        disabled={!isReady}
        onPress={() => did.push('map')}
        testID={EXPLORE_CONTROLS.map}
      />
      <ZipField
        label="ZIP code"
        value={zip}
        onChangeText={setZip}
        submitLabel="Apply"
        onSubmit={() => did.push(`zip ${zip}`)}
        testID={EXPLORE_CONTROLS.zip}
      />
    </>
  );
}

let view: HTMLElement;

function control(tag: 'input' | 'button', id: string): HTMLElement {
  const made = document.createElement(tag);
  made.setAttribute('data-os-control', id);
  view.append(made);
  return made;
}

/** A field of the view with a text in it, and the caret behind its first two letters. */
function typed(id: string, text: string, isIn = false): HTMLElement {
  const field = control('input', id) as HTMLInputElement;
  field.value = text;
  if (isIn) {
    field.focus();
    field.setSelectionRange(2, 2);
  }
  return field;
}

function pressed(id: string, at: number): void {
  control('button', id).setAttribute('data-os-pressed', String(at));
}

/** Lets every turn the presses are done in go by. */
function settle(ms = 0): void {
  act(() => {
    vi.advanceTimersByTime(ms + 20);
  });
}

const fieldOf = (id: string): HTMLInputElement => screen.getByTestId(id);

beforeEach(() => {
  vi.useFakeTimers();
  did.length = 0;
  view = document.createElement('div');
  document.body.append(view);
});
afterEach(() => {
  view.remove();
  vi.useRealTimers();
});

const FORM = { email: 'fixture.email-field', go: 'fixture.email-continue' } as const;

/** A form that asks for an address. An email field has no caret to read or to set. */
function Form(): JSX.Element {
  const [address, setAddress] = useState('');
  return (
    <>
      <TextField
        kind="email"
        label="Email"
        value={address}
        onChangeText={setAddress}
        testID={FORM.email}
      />
      <Button
        variant="primary"
        label="Continue"
        onPress={() => did.push(`send ${address}`)}
        testID={FORM.go}
      />
    </>
  );
}

/** Draws the app's page under the view. */
function open(page: JSX.Element): RenderResult {
  const drawn = renderWithProviders(page);
  drawn.container.id = 'root';
  return drawn;
}

describe('what was done before the app was there', () => {
  it('names the controls as the app does', () => {
    const { search, sort, filters, topics, near, zip } = EXPLORE_CONTROLS;
    const { searchField, sortOpen, filterOpen, topicsOpen, zipNear, zipField, mode } =
      EXPLORE_TEST_IDS;
    expect([search, sort, filters, topics, near, zip]).toEqual([
      searchField,
      sortOpen,
      filterOpen,
      topicsOpen,
      zipNear,
      zipField,
    ]);
    expect([EXPLORE_CONTROLS.grid, EXPLORE_CONTROLS.map]).toEqual([`${mode}-grid`, `${mode}-map`]);
    const { chips, heart } = EXPLORE_TEST_IDS;
    expect(EXPLORE_TOPIC_CONTROLS).toEqual({ filter: chips, heart, all: ALL_TOPICS_ID });
    expect(LANDING_CONTROLS).toEqual({
      zip: LANDING_TEST_IDS.zip,
      zipGo: `${LANDING_TEST_IDS.zip}-submit`,
    });
    expect(EXPLORE_CONTROLS.zipGo).toBe(`${zipField}-submit`);
  });

  it('leaves the bar alone over the page until the app has drawn its own, unless it is closed', () => {
    const bar = document.createElement('div');
    bar.setAttribute('data-os-bar', '');
    view.append(bar);
    const { rerender } = open(<Page />);
    act(() => {
      removeView(view, LIST);
    });
    // The page waits for no bar.
    expect([...view.children]).toEqual([bar]);
    expect(view.hasAttribute('data-os-bar-left')).toBe(true);
    settle(200);
    expect(view.isConnected).toBe(true);
    rerender(
      <>
        <Page />
        <Button variant="secondary" label="Close" testID="appbar.close" />
      </>,
    );
    settle(50);
    expect(view.isConnected).toBe(false);

    document.body.append(view);
    bar.hidden = true;
    rerender(<Page />);
    act(() => {
      removeView(view, LIST);
    });
    expect(view.isConnected).toBe(false);
  });

  it('asks for the app where the bar said so, once that bar is there, and holds nothing up for it', () => {
    const bar = document.createElement('div');
    bar.setAttribute('data-os-bar', '');
    pressed(APP_BAR_VIEW.getApp, 1);
    bar.append(...view.children);
    view.append(bar);
    pressed(EXPLORE_CONTROLS.filters, 2);
    const { rerender } = open(<Page />);
    act(() => {
      removeView(view, LIST);
    });
    settle();
    expect(did).toEqual(['filters']);
    expect([...view.children]).toEqual([bar]);
    rerender(
      <>
        <Page />
        <Button
          variant="secondary"
          label="Get the app"
          onPress={() => did.push('app')}
          testID={APP_BAR_VIEW.getApp}
        />
        <Button variant="secondary" label="Close" testID={APP_BAR_VIEW.close} />
      </>,
    );
    settle(50);
    settle();
    expect(did).toEqual(['filters', 'app']);
    expect(view.isConnected).toBe(false);
  });

  it('keeps the text, the focus and the caret of somebody who is typing', () => {
    open(<Page />);
    typed(EXPLORE_CONTROLS.zip, '430');
    typed(EXPLORE_CONTROLS.search, 'mayor', true);
    act(() => {
      removeView(view, LIST);
    });
    const field = fieldOf(EXPLORE_CONTROLS.search);
    expect(document.activeElement).toBe(field);
    expect([field.value, field.selectionStart]).toEqual(['mayor', 2]);
    expect(fieldOf(EXPLORE_CONTROLS.zip).value).toBe('430');
    expect(view.isConnected).toBe(false);
    // The app has the text and not the field alone: the next letter adds to it.
    fireEvent.change(field, { target: { value: 'mayors' } });
    expect(field.value).toBe('mayors');
  });

  it('keeps the caret where the view goes as the page is drawn', async () => {
    function Drawn(): JSX.Element {
      useLayoutEffect(() => {
        removeView(view, LIST);
      }, []);
      return (
        <div id="root">
          <Page />
        </div>
      );
    }
    typed(EXPLORE_CONTROLS.search, 'mayor', true);
    renderWithProviders(<Drawn />);
    await act(async () => {
      await Promise.resolve();
    });
    const field = fieldOf(EXPLORE_CONTROLS.search);
    expect([field.value, field.selectionStart]).toEqual(['mayor', 2]);
  });

  it('does each press on the control of the app, in the order they were made, and once', () => {
    open(<Page />);
    pressed(EXPLORE_CONTROLS.filters, 3);
    pressed(EXPLORE_CONTROLS.map, 1);
    typed(EXPLORE_CONTROLS.zip, '43050').setAttribute('data-os-entered', '2');
    act(() => {
      removeView(view, LIST);
    });
    settle();
    settle();
    settle();
    expect(did).toEqual(['map', 'zip 43050', 'filters']);
    act(() => {
      removeView(view, LIST);
    });
    settle();
    expect(did).toHaveLength(3);
  });

  it('takes an email address over, which has no caret to put back, and the press after it', () => {
    open(<Form />);
    const field = control('input', FORM.email) as HTMLInputElement;
    field.type = 'email';
    field.value = 'name@example.com';
    field.focus();
    pressed(FORM.go, 1);
    act(() => {
      removeView(view, LIST);
    });
    settle();
    expect(fieldOf(FORM.email).value).toBe('name@example.com');
    expect(document.activeElement).toBe(fieldOf(FORM.email));
    expect(did).toEqual(['send name@example.com']);
  });

  it('presses Enter in the search with the text that was typed', () => {
    open(<Page />);
    typed(EXPLORE_CONTROLS.search, 'mayor', true).setAttribute('data-os-entered', '1');
    act(() => {
      removeView(view, LIST);
    });
    settle();
    expect(did).toEqual(['enter mayor']);
  });

  it('keeps the view that was used until its control is there, with what is done meanwhile', () => {
    const { rerender } = open(<Page isReady={false} />);
    pressed(EXPLORE_CONTROLS.map, 1);
    act(() => {
      removeView(view, LIST);
    });
    settle(500);
    expect(view.isConnected).toBe(true);
    pressed(EXPLORE_CONTROLS.filters, 2);
    rerender(<Page />);
    settle(100);
    settle();
    expect(view.isConnected).toBe(false);
    expect(did).toEqual(['map', 'filters']);
  });

  it('goes after a while where the control does not come, and at once where nothing was done', () => {
    open(<Page isReady={false} />);
    pressed(EXPLORE_CONTROLS.map, 1);
    removeView(view, LIST);
    settle(6_000);
    expect(view.isConnected).toBe(false);
    settle();
    expect(did).toEqual([]);

    document.body.append(view);
    view.replaceChildren();
    removeView(view, LIST);
    expect(view.isConnected).toBe(false);
  });

  it('does nothing of it where another page takes the place', () => {
    open(<Page />);
    pressed(EXPLORE_CONTROLS.filters, 1);
    removeView(view, undefined);
    settle();
    expect(view.isConnected).toBe(false);
    expect(did).toEqual([]);
  });
});
