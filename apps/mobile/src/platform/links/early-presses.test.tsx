import { EXPLORE_CONTROLS } from '@citizenrun/shared';
import { act, fireEvent, screen } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPLORE_TEST_IDS } from '@/features/explore/components/explore-test-ids';
import { renderWithProviders } from '@/test/render';
import { Button } from '@/ui/components/button';
import { SearchField } from '@/ui/components/search-field';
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
    expect(EXPLORE_CONTROLS.zipGo).toBe(`${zipField}-submit`);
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
