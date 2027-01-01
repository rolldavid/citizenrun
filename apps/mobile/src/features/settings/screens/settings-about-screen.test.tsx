import { BRAND, SOURCE_CREDITS } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-about.fixtures';
import type { SettingsAboutViewModel } from '@/features/settings/view-models/settings-about.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { color } from '@/ui/tokens';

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
const METHOD_ROWS = ['settings.about-how-we-count', 'settings.about-corrections'];
/** The information pages in the order of the server pages' footer, then the notices, with their rows' names. */
const DOCUMENTS = [
  ['settings.about-privacy', 'Privacy policy', '/privacy'],
  ['settings.about-terms', 'Terms', '/terms'],
  ['settings.about-content-policy', 'Content policy', '/content-policy'],
  ['settings.about-child-safety', 'Child safety', '/child-safety'],
  ['settings.about-delete-account', 'Delete your account', '/delete-account'],
  ['settings.about-dmca', 'Copyright and DMCA', '/dmca'],
  ['settings.about-support', 'Contact support', '/support'],
  ['settings.about-report-intimate-image', 'Report an intimate image', '/report-intimate-image'],
  ['settings.about-credits', 'Data sources and credits', '/credits'],
  ['settings.about-notices', 'Open source notices', '/notices.txt'],
] as const;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SettingsAboutViewModel): HTMLElement {
  cleanup();
  setViewport(390, 844);
  renderWithProviders(<SettingsAboutScreenView vm={vm} />);
  return screen.getByTestId('settings.about');
}

/** The nearest thing behind an element that is painted as a surface, or null on the bare page. */
function surfaceUnder(element: HTMLElement): HTMLElement | null {
  const painted = document.createElement('div');
  painted.style.backgroundColor = color.light.surface;
  let behind = element.parentElement;
  while (
    behind !== null &&
    window.getComputedStyle(behind).backgroundColor !== painted.style.backgroundColor
  ) {
    behind = behind.parentElement;
  }
  return behind;
}

function rowIds(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid^="settings.about-"]')]
    .map((row) => row.getAttribute('data-testid') ?? '')
    .filter((id) => ROWS.includes(id));
}

/** The ids of the rows that are pressed to open a page, in the order they are drawn. */
function pressed(root: HTMLElement): string[] {
  return within(root)
    .getAllByRole('button')
    .map((row) => row.getAttribute('data-testid') ?? '')
    .filter((id) => id.startsWith('settings.about-'));
}

const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  let drawn = 0;
  for (const role of CONTROL_ROLES) {
    const controls = screen.queryAllByRole(role);
    drawn += controls.length;
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      controls.length,
    );
  }
  // Every state has a control: a bare page would pass for a named one.
  expect(drawn, fixture).toBeGreaterThan(0);
}

describe('renders every fixture with named controls', () => {
  it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
    draw(vm);
    expectNamedControls(name);
  });
});

describe('SettingsAboutScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([
      'aboutM1',
      'aboutM9',
      'aboutMethodRows',
      'aboutSources',
    ]);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
    }
  });

  it('stands the policy rows on one card', () => {
    const root = draw(fixtures.aboutM9);
    const rows = pressed(root).map((id) => screen.getByTestId(id));
    // The nearest surface behind each row is the same card.
    const cards = new Set(rows.map(surfaceUnder));
    expect(cards.size).toBe(1);
    expect(cards.has(null)).toBe(false);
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

    // Every source once, in the order given: a publisher of many files is credited by one line.
    const credited = SOURCE_CREDITS.filter(
      (source, index) => SOURCE_CREDITS.findIndex((other) => other.name === source.name) === index,
    );
    expect(credited.length).toBeLessThan(SOURCE_CREDITS.length);
    expect(new Set(credited.map((source) => source.name))).toEqual(
      new Set(SOURCE_CREDITS.map((source) => source.name)),
    );
    const items = within(root).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(credited.map((source) => source.name));
    // One link per source with a secure address, opening outside the app.
    const linked = credited.flatMap((source, index) =>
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

    // Then the policies, with nothing said of the figures between the two.
    const last = items[items.length - 1];
    const policies = within(root).getByRole('heading', { name: 'Policies and help' });
    if (last === undefined) {
      throw new Error('the list has no item');
    }
    expect(last.compareDocumentPosition(policies)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(root.textContent).not.toMatch(/links to its source|Confirm with/u);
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

  it('draws nothing that would move while the sources are on their way', () => {
    const root = draw({ ...fixtures.aboutM9, sources: null });
    expect(root.textContent).toContain('not affiliated');
    expect(root.textContent).not.toContain('Privacy policy');
    expect(pressed(root)).toEqual([]);
  });

  it('has no sources section without sources', () => {
    const root = draw(fixtures.aboutM1);
    expect(root.textContent).not.toContain('Where the data comes from');
    expect(within(root).queryAllByRole('listitem')).toEqual([]);
    expect(root.querySelector('[data-testid^="settings.about-source-"]')).toBeNull();
  });

  it('the method rows open their pages in the app', () => {
    const onOpen = vi.fn();
    const root = draw({ ...fixtures.aboutMethodRows, onOpen });
    // After the policies, in the order sent, each one a link to its page with a chevron.
    const ids = [...root.querySelectorAll('[data-testid^="settings.about-"]')]
      .map((row) => row.getAttribute('data-testid') ?? '')
      .filter((id) => [...ROWS, ...METHOD_ROWS].includes(id));
    expect(ids).toEqual([...ROWS, ...METHOD_ROWS]);
    const how = screen.getByTestId('settings.about-how-we-count');
    const corrections = screen.getByTestId('settings.about-corrections');
    expect(how.textContent).toBe('How we count');
    expect(corrections.textContent).toBe('Corrections');
    for (const [row, href] of [
      [how, '/how-we-count'],
      [corrections, '/corrections'],
    ] as const) {
      const link = row.closest('a') ?? row.querySelector('a');
      expect(link?.getAttribute('href'), href).toBe(href);
      // A page of the app: it opens in place, never in another tab.
      expect(link?.getAttribute('target'), href).toBeNull();
      expect(row.querySelector('svg'), href).not.toBeNull();
    }
    // The address is the one sent, and the view-model's opener is for pages outside the app. The
    // test page stays where it is: jsdom follows no link.
    const stay = (event: Event): void => {
      event.preventDefault();
    };
    window.addEventListener('click', stay, true);
    fireEvent.click(how);
    fireEvent.click(corrections);
    window.removeEventListener('click', stay, true);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('settings.about-privacy'));
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Without the two links, neither row is drawn.
    for (const vm of [fixtures.aboutM1, fixtures.aboutSources]) {
      draw(vm);
      for (const id of METHOD_ROWS) {
        expect(screen.queryByTestId(id), id).toBeNull();
      }
      expect(document.body.textContent).not.toContain('How we count');
    }
  });

  it('nine links in the footer order, then the notices', () => {
    const root = draw(fixtures.aboutM9);
    const ids: readonly string[] = DOCUMENTS.map(([id]) => id);
    expect(pressed(root)).toEqual(ids);
    for (const [id, name] of DOCUMENTS) {
      const row = screen.getByTestId(id);
      expect(row.textContent, id).toBe(name);
      expect(within(root).getByRole('button', { name })).toBe(row);
      // Each leads somewhere, and none is a link: the pages are the server's, no route of the app.
      expect(row.querySelector('svg'), id).not.toBeNull();
      expect(row.getAttribute('href'), id).toBeNull();
      expect(row.querySelector('a'), id).toBeNull();
      expect(row.closest('a'), id).toBeNull();
    }
    // They stand under their heading, after the sources.
    const policies = within(root).getByRole('heading', { name: 'Policies and help' });
    const first = screen.getByTestId('settings.about-privacy');
    expect(policies.compareDocumentPosition(first)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // No method page is listed without its link.
    for (const id of METHOD_ROWS) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
  });

  it('a link opens its page', () => {
    const onOpen = vi.fn();
    draw({ ...fixtures.aboutM9, onOpen });
    fireEvent.click(screen.getByTestId('settings.about-dmca'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith('/dmca');
    // Every row hands the opener the address it was given.
    for (const [id, , url] of DOCUMENTS) {
      fireEvent.click(screen.getByTestId(id));
      expect(onOpen, id).toHaveBeenLastCalledWith(url);
    }
    expect(onOpen).toHaveBeenCalledTimes(1 + DOCUMENTS.length);
  });

  it('the non-affiliation sentence and the sources are on the screen', () => {
    const root = draw(fixtures.aboutM9);
    expect(
      within(root).getByText(
        'This app is not affiliated with and does not represent any government or political entity.',
      ),
    ).toBeTruthy();
    expect(fixtures.aboutM9.sources.length).toBeGreaterThan(0);
    const items = within(root)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    for (const source of fixtures.aboutM9.sources) {
      expect(items, source.name).toContain(source.name);
    }
    expect(
      within(root)
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(['Where the data comes from', 'Policies and help']);
  });

  it('the rows keep the order they are given in', () => {
    const root = draw({
      ...fixtures.aboutM1,
      links: [
        { id: 'credits', url: 'https://example.test/credits' },
        { id: 'terms', url: 'https://example.test/terms' },
      ],
    });
    expect(pressed(root)).toEqual(['settings.about-credits', 'settings.about-terms']);
  });
});
