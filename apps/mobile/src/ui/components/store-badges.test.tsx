import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import type * as UseBreakpoint from '@/ui/shells/use-breakpoint';
import type * as StoreBadgeArtModule from '@/ui/store-badge-art';
import { color, size, space } from '@/ui/tokens';

import { StoreBadges } from './store-badges';
import type { StoreBadgesProps } from './store-badges';
import { GROUND, PREVIEW, STATES } from './store-badges.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));

/** A stand-in for one store's artwork: a plain rectangle three times as wide as it is high. */
function standIn(fill: string): { uri: string; width: number; height: number } {
  return {
    uri: `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 132 44"><rect width="132" height="44" fill="${encodeURIComponent(fill)}"/></svg>`,
    width: 132,
    height: 44,
  };
}

// The artwork the component reads. No store's badge is in the repository, so the cases about
// drawing one stand a rectangle in for it, here and nowhere else; a case sets `real` to read the
// module as it ships.
const art = vi.hoisted(() => {
  const state: { real: boolean; current: unknown } = { real: false, current: null };
  return state;
});

vi.mock('@/ui/store-badge-art', async (importOriginal) => {
  const actual = await importOriginal<typeof StoreBadgeArtModule>();
  return {
    get STORE_BADGE_ART(): unknown {
      return art.real ? actual.STORE_BADGE_ART : art.current;
    },
  };
});

// The image library does not load in this environment. This stands in for its view and keeps what
// each badge asked it to draw.
const images = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement => {
    images.props.push({ ...props });
    return createElement('div', { 'data-badge-art': true });
  },
}));

// The layout the badges read: tight or not as a case sets it.
const layout = vi.hoisted(() => {
  const state: { isTight: boolean } = { isTight: false };
  return state;
});

vi.mock('@/ui/shells/use-breakpoint', async (importOriginal) => {
  const actual = await importOriginal<typeof UseBreakpoint>();
  return {
    ...actual,
    useBreakpoint: (): UseBreakpoint.Layout => ({
      ...actual.layoutFor({ width: 390, height: 844, fontScale: 1, topBarHeight: 0 }),
      isTight: layout.isTight,
    }),
  };
});

const LIGHT = { apple: standIn(color.light.well), google: standIn(color.light.well) };
const DARK = { apple: standIn(color.dark.well), google: standIn(color.dark.well) };
const STAND_INS = {
  apple: { light: LIGHT.apple, dark: DARK.apple },
  google: { light: LIGHT.google, dark: DARK.google },
};

type StateName = keyof typeof STATES;

const STATE_NAMES = ['row', 'stack', 'appleOnly', 'none'] as const;

const ALL: Readonly<Record<StateName, StoreBadgesProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const HOLDER = 'probe.holder';

afterEach(() => {
  art.real = false;
  art.current = null;
  layout.isTight = false;
  images.props = [];
});

/**
 * Renders the badges inside a holder, in place of whatever was drawn before, with the stand-in
 * artwork unless a case has set its own, and gives the holder back once the image view has loaded.
 */
async function draw(
  props: StoreBadgesProps,
  options: RenderWithProvidersOptions = {},
): Promise<HTMLElement> {
  cleanup();
  images.props = [];
  art.current ??= STAND_INS;
  renderWithProviders(
    <View testID={HOLDER}>
      <StoreBadges {...props} />
    </View>,
    options,
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  return screen.getByTestId(HOLDER);
}

/** The address of the file an image was asked to draw. */
function drawnUri(props: Record<string, unknown> | undefined): unknown {
  const source = props?.['source'];
  const first: unknown = Array.isArray(source) ? source[0] : undefined;
  return typeof first === 'object' && first !== null ? Reflect.get(first, 'uri') : undefined;
}

describe('StoreBadges', () => {
  it('renders every state', async () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        const holder = await draw(props, { theme });
        const expected = [props.appStoreUrl, props.playStoreUrl].filter((url) => url !== null);
        expect(within(holder).queryAllByRole('link'), `${state} ${theme}`).toHaveLength(
          expected.length,
        );
        expect(images.props, `${state} ${theme}`).toHaveLength(expected.length);
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the four states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].appleLabel, state).toBe('Download on the App Store');
      expect(ALL[state].googleLabel, state).toBe('Get it on Google Play');
      expect(ALL[state].testIDs, state).toEqual({
        apple: 'gallery.store-apple',
        google: 'gallery.store-google',
      });
    }
    expect(STATES.row.appStoreUrl).toBe('https://store.example.test/apple-app');
    expect(STATES.row.playStoreUrl).toBe('https://store.example.test/google-app');
    expect(STATES.row.layout).toBe('row');
    expect(STATES.stack.layout).toBe('stack');
    expect(STATES.appleOnly.playStoreUrl).toBeNull();
    expect(STATES.none.appStoreUrl).toBeNull();
    expect(STATES.none.playStoreUrl).toBeNull();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('both badges draw as links', async () => {
    const holder = await draw(STATES.row);
    const links = within(holder).getAllByRole('link');
    expect(links).toHaveLength(2);
    const apple = within(holder).getByRole('link', { name: STATES.row.appleLabel });
    const google = within(holder).getByRole('link', { name: STATES.row.googleLabel });
    expect(links).toEqual([apple, google]);
    expect(apple.getAttribute('data-testid')).toBe(STATES.row.testIDs.apple);
    expect(google.getAttribute('data-testid')).toBe(STATES.row.testIDs.google);
    for (const id of Object.values(STATES.row.testIDs)) {
      expect(id).toMatch(TEST_ID);
    }
    // Each is the store's artwork, whole: as high as a target, at the artwork's own proportions.
    expect(images.props).toHaveLength(2);
    for (const drawn of images.props) {
      expect(drawn['contentFit']).toBe('contain');
      expect(drawn['style']).toEqual({ height: size.target, width: size.target * 3 });
      // Nothing is laid over it or mixed into it.
      expect(drawn['tintColor']).toBeUndefined();
      expect(drawn['blurRadius']).toBeUndefined();
      // The link carries the name: the picture says nothing more.
      expect(drawn['alt']).toBe('');
    }
    for (const link of links) {
      const box = link.querySelector<HTMLElement>('[style*="height"]');
      expect(box?.style.height).toBe(`${String(size.target)}px`);
      expect(box?.style.width).toBe(`${String(size.target * 3)}px`);
      // A press neither moves nor fills the artwork.
      fireEvent.mouseDown(link);
      for (const part of [link, ...link.querySelectorAll<HTMLElement>('*')]) {
        expect(['', 'scale(1)']).toContain(part.style.transform);
        expect(part.style.backgroundColor).toBe('');
      }
      fireEvent.mouseUp(link);
    }
  });

  it('a null URL draws no badge', async () => {
    const holder = await draw(STATES.appleOnly);
    const links = within(holder).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('aria-label')).toBe(STATES.appleOnly.appleLabel);
    expect(screen.queryByTestId(STATES.appleOnly.testIDs.google)).toBeNull();
    expect(images.props).toHaveLength(1);

    const other = await draw({ ...STATES.row, appStoreUrl: null });
    expect(
      within(other)
        .getAllByRole('link')
        .map((link) => link.getAttribute('aria-label')),
    ).toEqual([STATES.row.googleLabel]);
  });

  it('no URL draws nothing', async () => {
    const holder = await draw(STATES.none);
    // Not a wrapper, not a gap: the holder is empty.
    expect(holder.childElementCount).toBe(0);
    expect(images.props).toHaveLength(0);
  });

  it('no artwork draws nothing', async () => {
    // The module as it ships: no store's artwork is committed.
    art.real = true;
    for (const state of STATE_NAMES) {
      const holder = await draw(ALL[state]);
      expect(holder.childElementCount, state).toBe(0);
      expect(screen.queryByRole('link'), state).toBeNull();
      expect(images.props, state).toHaveLength(0);
    }
  });

  it('artwork for one store draws that store alone', async () => {
    art.current = { apple: null, google: STAND_INS.google };
    const holder = await draw(STATES.row);
    expect(
      within(holder)
        .getAllByRole('link')
        .map((link) => link.getAttribute('aria-label')),
    ).toEqual([STATES.row.googleLabel]);
    // And nothing stands in for the other: no box, no words.
    expect(holder.textContent).toBe('');
    expect(holder.firstElementChild?.childElementCount).toBe(1);
  });

  it('pressing opens the store', async () => {
    const onOpen = vi.fn();
    await draw({ ...STATES.row, onOpen });
    fireEvent.click(screen.getByTestId(STATES.row.testIDs.apple));
    expect(onOpen.mock.calls).toEqual([['apple']]);
    fireEvent.click(screen.getByTestId(STATES.row.testIDs.google));
    expect(onOpen.mock.calls).toEqual([['apple'], ['google']]);
  });

  it('row and stack', async () => {
    const row = (await draw(STATES.row)).firstElementChild;
    expect(row instanceof HTMLElement && row.style.flexDirection).toBe('row');
    expect(row instanceof HTMLElement && row.style.gap).toBe(`${String(space.x3)}px`);
    expect(row?.childElementCount).toBe(2);

    const stack = (await draw(STATES.stack)).firstElementChild;
    // One above the other, centered, the same 12 apart.
    expect(stack instanceof HTMLElement && stack.style.flexDirection).toBe('');
    expect(stack === null ? '' : window.getComputedStyle(stack).flexDirection).toBe('column');
    expect(stack instanceof HTMLElement && stack.style.alignItems).toBe('center');
    expect(stack instanceof HTMLElement && stack.style.gap).toBe(`${String(space.x3)}px`);

    // A row on a tight layout is a stack.
    layout.isTight = true;
    const tight = (await draw(STATES.row)).firstElementChild;
    expect(tight === null ? '' : window.getComputedStyle(tight).flexDirection).toBe('column');
    expect(tight instanceof HTMLElement && tight.style.alignItems).toBe('center');
  });

  it('the dark theme uses the dark artwork', async () => {
    await draw(STATES.row, { theme: 'light' });
    expect(images.props.map(drawnUri)).toEqual([LIGHT.apple.uri, LIGHT.google.uri]);
    await draw(STATES.row, { theme: 'dark' });
    expect(images.props.map(drawnUri)).toEqual([DARK.apple.uri, DARK.google.uri]);
    expect(DARK.apple.uri).not.toBe(LIGHT.apple.uri);
  });

  it('takes its proportions from the file where the source names none', async () => {
    const bare = { uri: LIGHT.apple.uri };
    art.current = { apple: { light: bare, dark: bare }, google: null };
    const holder = await draw(STATES.row);
    const box = (): HTMLElement | null =>
      within(holder).getByRole('link').querySelector<HTMLElement>('[style*="height"]');
    // Until the file says, a square as high as a target; then its own proportions.
    expect(box()?.style.width).toBe(`${String(size.target)}px`);
    const onLoad = images.props[0]?.['onLoad'];
    act(() => {
      if (typeof onLoad === 'function') {
        Reflect.apply(onLoad, undefined, [{ source: { width: 264, height: 88 } }]);
      }
    });
    expect(box()?.style.width).toBe(`${String(size.target * 3)}px`);
    expect(box()?.style.height).toBe(`${String(size.target)}px`);
  });
});
