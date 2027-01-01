import { BRAND } from '@citizenrun/shared';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { wordsFrom } from '@/ui/tokens';

import type { LandingViewModel } from '../view-models/landing.types';

import { LandingScreenView } from './landing-screen';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

/** The pictures are a file of their own. */
const SCENE_WAIT = { timeout: 5000 };

const VM: LandingViewModel = {
  steps: ['explore', 'offices', 'campaigns', 'chats', 'activity'],
  open: { dms: true, rooms: true, activity: true },
  office: null,
  signInHref: '/sign-in',
  signUpHref: '/welcome',
  startsAt: null,
  explore: { href: '/explore', onPress: () => undefined },
  map: { href: '/explore?view=map', onPress: () => undefined },
  onNearExplore: () => undefined,
  onZip: () => true,
};

describe('the landing in words', () => {
  it.each([360, 430, 820, 1440])('says every step as a heading at %i', (width) => {
    setViewport(width, 900);
    renderWithProviders(<LandingScreenView vm={VM} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('See who represents you.');
    // Which of its spaces may break a line is no part of what a heading says.
    const said = screen
      .getAllByRole('heading', { level: 2 })
      .map((node) => node.textContent.replaceAll('\u00a0', ' '));
    expect(said).toEqual([
      'Find the seat.',
      'See who holds it, and who’s running.',
      'Follow it in Campaigns.',
      'Talk it over in Chats.',
      'Know when something changes.',
      'Find your campaigns.',
    ]);
  });

  it('takes a smaller step of its headings where a page enlarged in a browser would break a word', () => {
    const sizes = (width: number): number[] => {
      cleanup();
      setViewport(width, 520);
      renderWithProviders(<LandingScreenView vm={VM} />);
      return [
        screen.getByRole('heading', { level: 1 }),
        screen.getByRole('heading', { name: /Campaigns\.$/ }),
      ].map((heading) => Number.parseFloat(heading.style.fontSize));
    };
    const whole = sizes(360);
    for (const width of [276, wordsFrom.heroHeadline]) expect(sizes(width)).toEqual(whole);
    for (const width of [wordsFrom.heroHeadline - 1, 240]) {
      sizes(width).forEach((size, index) => {
        expect(size).toBeLessThan(whole[index] ?? 0);
      });
    }
  });

  it('says nothing of groups and discussions while they are closed', () => {
    renderWithProviders(<LandingScreenView vm={{ ...VM, open: { ...VM.open, rooms: false } }} />);
    expect(screen.queryByText(/community discussion/)).toBeNull();
    expect(screen.getByText('Message a neighbor.')).toBeTruthy();
  });

  it.each([
    ['landing.nav-explore', 'explore'],
    ['landing.explore', 'map'],
    ['landing.close-explore', 'map'],
  ] as const)(
    'leads from %s to Explore by a link, and with a plain press its own way',
    (id, way) => {
      const onPress = vi.fn();
      renderWithProviders(<LandingScreenView vm={{ ...VM, [way]: { ...VM[way], onPress } }} />);
      const link = screen.getByTestId(id);
      expect(link.tagName).toBe('A');
      expect(link.getAttribute('href')).toBe(VM[way].href);
      // A press with a key held is the browser's: a new tab or a new window.
      for (const key of ['metaKey', 'ctrlKey', 'shiftKey']) {
        fireEvent.click(link, { [key]: true });
      }
      expect(onPress).not.toHaveBeenCalled();
      // The page goes there itself, so the browser does not.
      expect(fireEvent.click(link)).toBe(false);
      expect(onPress).toHaveBeenCalledOnce();
    },
  );

  it.each([360, 430, 820, 1440])('has all three ways on in its bar at %i', (width) => {
    setViewport(width, 900);
    renderWithProviders(<LandingScreenView vm={VM} />);
    for (const [id, name, href] of [
      ['landing.sign-in', 'Sign in', '/sign-in'],
      ['landing.sign-up', 'Sign up', '/welcome'],
      ['landing.nav-explore', 'Explore', '/explore'],
    ] as const) {
      const link = screen.getByRole('link', { name });
      expect(link.getAttribute('data-testid')).toBe(id);
      expect(link.getAttribute('href')).toBe(href);
    }
    // The name is said where the mark stands alone, too.
    expect(screen.getByRole('img', { name: BRAND.displayName })).toBeTruthy();
  });

  it('gets Explore ready when a press on one of them is near', () => {
    const onNearExplore = vi.fn();
    renderWithProviders(<LandingScreenView vm={{ ...VM, onNearExplore }} />);
    const finger = { touches: [{ force: 1 }], changedTouches: [{ force: 1 }] };
    fireEvent.touchStart(screen.getByTestId('landing.explore'), finger);
    fireEvent.focus(screen.getByTestId('landing.nav-explore'));
    fireEvent.pointerEnter(screen.getByTestId('landing.close-explore'));
    expect(onNearExplore).toHaveBeenCalledTimes(3);
    fireEvent.touchStart(screen.getByTestId('landing.sign-in'), finger);
    expect(onNearExplore).toHaveBeenCalledTimes(3);
  });

  it('says when a text is not a ZIP code', () => {
    const onZip = vi.fn(() => false);
    renderWithProviders(<LandingScreenView vm={{ ...VM, onZip }} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '12' } });
    fireEvent.click(screen.getByText('Show offices'));
    expect(onZip).toHaveBeenCalledWith('12');
    expect(screen.getByText('Enter a five-digit ZIP code.')).toBeTruthy();
  });

  it('has its pictures under the words, hidden from readers and out of the keyboard\u2019s way', async () => {
    renderWithProviders(<LandingScreenView vm={VM} />, { reducedMotion: true });
    const names = await screen.findAllByText('School Board, District 3', {}, SCENE_WAIT);
    expect(names.length).toBeGreaterThan(3);
    for (const name of names) expect(name.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByText(/invented/)).toBeNull();
    // The bar, the two ways in, the end and the foot: nothing of a picture can be reached.
    expect(screen.getAllByRole('button', { hidden: true }).length).toBeLessThanOrEqual(5);
  });

  it.each([360, 430, 820])('cuts no word of its pictures in larger text at %i', async (width) => {
    setViewport(width, 900);
    renderWithProviders(<LandingScreenView vm={VM} />, { reducedMotion: true, textScale: 1.3 });
    const names = await screen.findAllByText('School Board, District 3', {}, SCENE_WAIT);
    expect(names.length).toBeGreaterThan(3);
    const pictures = [
      ...document.querySelectorAll<HTMLElement>('[aria-hidden="true"] [dir="auto"]'),
    ];
    expect(pictures.length).toBeGreaterThan(30);
    for (const text of pictures) {
      const said = text.textContent;
      // The two letters of a face stand inside its circle.
      if (/^[A-Z]{2}$/u.test(said)) continue;
      expect(getComputedStyle(text).textOverflow, said).not.toBe('ellipsis');
      expect(getComputedStyle(text).whiteSpace, said).not.toBe('nowrap');
      // Nothing round a text ends at a height of its own: the panel grows with its words.
      const holder = text.parentElement;
      expect(holder?.style.height ?? '', said).toBe('');
      // A name stands among its lines, never scaled and laid over them.
      if (names.includes(text)) expect(holder?.style.transform ?? '', said).toBe('');
    }
  });

  it('shows no picture of what is closed', async () => {
    const open = { dms: false, rooms: false, activity: false };
    renderWithProviders(
      <LandingScreenView vm={{ ...VM, open, steps: ['explore', 'offices', 'campaigns'] }} />,
      { reducedMotion: true },
    );
    await screen.findAllByText('School Board, District 3', {}, SCENE_WAIT);
    for (const word of ['Discuss', 'Morgan Vale', 'Neighbors for Cedar Bend', 'now']) {
      expect(screen.queryByText(word)).toBeNull();
    }
  });

  it('shows a direct message where only those are open', async () => {
    const open = { dms: true, rooms: false, activity: true };
    renderWithProviders(<LandingScreenView vm={{ ...VM, open }} />, { reducedMotion: true });
    expect(await screen.findByText('Direct message', {}, SCENE_WAIT)).toBeTruthy();
    expect(screen.queryByText('Discuss')).toBeNull();
    expect(screen.queryByText('Discussion \u00b7 Cedar Bend')).toBeNull();
  });
});
