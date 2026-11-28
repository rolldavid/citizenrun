import { BRAND, SOURCE_CREDITS } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-about.fixtures';
import type { SettingsAboutViewModel } from '@/features/settings/view-models/settings-about.types';
import { renderWithProviders, setViewport } from '@/test/render';

import { SettingsAboutScreenView } from './settings-about-screen';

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

const FIXTURES: Readonly<Record<string, SettingsAboutViewModel>> = fixtures;

const ROWS = ['settings.about-privacy', 'settings.about-terms', 'settings.about-content-policy'];

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SettingsAboutViewModel): HTMLElement {
  cleanup();
  setViewport(390, 844);
  renderWithProviders(<SettingsAboutScreenView vm={vm} />);
  return screen.getByTestId('settings.about');
}

function rowIds(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid^="settings.about-"]')]
    .map((row) => row.getAttribute('data-testid') ?? '')
    .filter((id) => ROWS.includes(id));
}

describe('SettingsAboutScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual(['aboutM1', 'aboutSources']);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
    }
  });

  it('one heading, the sentences, the links', () => {
    const onOpen = vi.fn();
    const root = draw({ ...fixtures.aboutM1, onOpen });

    // The page's own title is the screen's one heading: the app bar carries none.
    const headings = within(root).getAllByRole('heading', { level: 1 });
    expect(headings.map((heading) => heading.textContent)).toEqual([BRAND.displayName]);
    expect(
      within(root)
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(['Policies and help']);
    expect(within(root).getByTestId('shell.app-bar-back')).not.toBeNull();

    // The sentence names the app as this build is named, which the catalog's own default supplies.
    expect(root.textContent).toContain(
      ' shows which offices you could run for, what each pays and decides, and how to file. It is free and takes no money from campaigns.',
    );
    // The sentence as written.
    expect(root.textContent).toContain(
      'This app is not affiliated with and does not represent any government or political entity.',
    );

    expect(rowIds(root)).toEqual(ROWS);
    expect(ROWS.map((id) => screen.getByTestId(id).textContent)).toEqual([
      'Privacy policy',
      'Terms',
      'Content policy',
    ]);
    // A row opens its page through the view-model; it is no link inside a link.
    for (const id of ROWS) {
      const row = screen.getByTestId(id);
      expect(row.querySelector('a'), id).toBeNull();
      expect(row.closest('a'), id).toBeNull();
    }
    const urls = Object.fromEntries(fixtures.aboutM1.links.map((link) => [link.id, link.url]));
    fireEvent.click(screen.getByTestId('settings.about-privacy'));
    expect(onOpen).toHaveBeenLastCalledWith(urls.privacy);
    fireEvent.click(screen.getByTestId('settings.about-terms'));
    expect(onOpen).toHaveBeenLastCalledWith(urls.terms);
    fireEvent.click(screen.getByTestId('settings.about-content-policy'));
    expect(onOpen).toHaveBeenLastCalledWith(urls.contentPolicy);
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it('lists the sources', () => {
    const root = draw(fixtures.aboutSources);
    expect(
      within(root)
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(['Where the data comes from', 'Policies and help']);

    // Every source as it is given, in its order, one item each.
    const items = within(root).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(
      SOURCE_CREDITS.map((source) => source.name),
    );
    // One link per source with a secure address, opening outside the app.
    const linked = SOURCE_CREDITS.flatMap((source, index) =>
      source.url?.startsWith('https://') === true ? [{ ...source, index }] : [],
    );
    expect(linked.length).toBeGreaterThan(0);
    const links = [
      ...root.querySelectorAll<HTMLElement>('[data-testid^="settings.about-source-"]'),
    ];
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual(
      linked.map((source) => `settings.about-source-${String(source.index)}`),
    );
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      linked.map((source) => source.url),
    );
    expect(links.map((link) => link.textContent)).toEqual(linked.map((source) => source.name));
    for (const link of links) {
      expect(link.tagName).toBe('A');
      expect(link.getAttribute('target')).toBe('_blank');
    }

    // Then where to check a figure, and the one caution sentence, before the policies.
    const caution = within(root).getByText(
      'Every figure links to its source. Confirm with your election office.',
    );
    const last = items[items.length - 1];
    const policies = within(root).getByRole('heading', { name: 'Policies and help' });
    if (last === undefined) {
      throw new Error('the list has no item');
    }
    expect(last.compareDocumentPosition(caution)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(caution.compareDocumentPosition(policies)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(rowIds(root)).toEqual(ROWS);
  });

  it('draws a source with no secure address as plain text', () => {
    const root = draw({
      ...fixtures.aboutM1,
      sources: [
        { name: 'Fixture Clerk', url: null },
        { name: 'Fixture Archive', url: 'http://example.test/archive' },
        { name: 'Fixture Records', url: 'https://example.test/records' },
      ],
    });
    expect(
      within(root)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Fixture Clerk', 'Fixture Archive', 'Fixture Records']);
    const links = [
      ...root.querySelectorAll<HTMLElement>('[data-testid^="settings.about-source-"]'),
    ];
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual([
      'settings.about-source-2',
    ]);
    expect(links[0]?.getAttribute('href')).toBe('https://example.test/records');
  });

  it('has no sources section without sources', () => {
    const root = draw(fixtures.aboutM1);
    expect(root.textContent).not.toContain('Where the data comes from');
    expect(root.textContent).not.toContain('Every figure links to its source.');
    expect(root.textContent).not.toContain('Confirm with your election office.');
    expect(within(root).queryAllByRole('listitem')).toEqual([]);
    expect(root.querySelector('[data-testid^="settings.about-source-"]')).toBeNull();
  });

  it('a link with no row of its own is not drawn', () => {
    const root = draw({
      ...fixtures.aboutM1,
      links: [
        { id: 'terms', url: 'https://example.test/terms' },
        { id: 'credits', url: 'https://example.test/credits' },
      ],
    });
    expect(rowIds(root)).toEqual(['settings.about-terms']);
  });
});
