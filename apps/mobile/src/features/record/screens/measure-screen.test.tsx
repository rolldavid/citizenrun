import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Text } from '@/ui/components/text';
import { shareMenuCode } from '@/test/share-menu';
import { openSharing } from '@/test/shares';

import * as fixtures from '../view-models/measure.fixtures';
import type { MeasureReadyData, MeasureViewModel } from '../view-models/measure.types';
import { publicPageVisitor } from '../view-models/public-page-states';

import { MeasureScreenView } from './measure-screen';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, MeasureViewModel>> = fixtures;
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

type ReadyModel = Extract<MeasureViewModel, { status: 'ready' }>;

function frame(vm: MeasureViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <MeasureScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

function draw(vm: MeasureViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId('measure.screen');
}

function readyOf(vm: MeasureViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: MeasureViewModel, over: Partial<MeasureReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

function styleOf(node: HTMLElement): string {
  return `${node.style.fontFamily} ${node.style.fontSize}`;
}

function stylesOf(roles: readonly Parameters<typeof Text>[0]['role'][]): string[] {
  cleanup();
  function Sample(): JSX.Element {
    return (
      <>
        {roles.map((role) => (
          <Text key={role} role={role} testID={`sample.${role}`}>
            {role}
          </Text>
        ))}
      </>
    );
  }
  renderWithProviders(<Sample />);
  return roles.map((role) => styleOf(screen.getByTestId(`sample.${role}`)));
}

// The rows of the share menu arrive on demand: loaded first, every case has them with the press.
beforeAll(async () => {
  await shareMenuCode.load();
});

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  setViewport(...COMPACT);
});

describe('MeasureScreenView', () => {
  it('renders every fixture', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    expect(Object.keys(FIXTURES)).toHaveLength(16);
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm);
        const at = `${name} ${String(viewport[0])}`;
        for (const leak of ['{{', 'record:', 'funding:', 'errors:', 'common:', 'profile:']) {
          expect(document.body.textContent, `${at}: ${leak}`).not.toContain(leak);
        }
        expect(screen.getByTestId('shell.app-bar-back'), at).toBeTruthy();
        if (vm.status === 'ready') {
          const headings = within(root).getAllByRole('heading', { level: 1 });
          expect(
            headings.map((h) => h.textContent),
            at,
          ).toEqual([vm.data.measure.identifier]);
          expect(screen.getByTestId('measure.header'), at).toBeTruthy();
          expect(screen.getByTestId('measure.versions'), at).toBeTruthy();
          expect(screen.getByTestId('measure.share'), at).toBeTruthy();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('says nothing of how it was read, checked or labelled, and asks for no report', () => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toMatch(
        /under review|report a|rubric|\bAI\b|checked|counted|not known yet|how this is|corrected|label changed/i,
      );
    }
  });

  it('tells the visitor page once that it has drawn', () => {
    const onReady = vi.fn<() => void>();
    draw(withData(fixtures.measureLoggedOut, { publicPage: { ...publicPageVisitor, onReady } }));
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('no member list', () => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      // No person row, no avatar image, no option words, no link to /c/ or /u/.
      expect(root.querySelector('img'), name).toBeNull();
      expect(root.textContent, name).not.toMatch(/\bVoted (?:yes|no)\b/u);
      for (const link of root.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href') ?? '';
        expect(href, name).not.toMatch(/^\/(?:c|u)\//u);
      }
    }
  });

  it('two texts, each the link that opens it, and two topics by name', () => {
    draw(fixtures.measureTwoVersions);
    const texts = within(screen.getByTestId('measure.versions')).getAllByRole('link');
    expect(texts.map((link) => link.getAttribute('data-testid'))).toEqual([
      'measure.version-text-ih',
      'measure.version-text-eh',
    ]);
    for (const link of texts) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight).toBe(
        '44px',
      );
    }
    expect(screen.getByTestId('measure.topic-0').textContent).toContain('Fixture topic A');
    expect(screen.getByTestId('measure.topic-1').textContent).toContain('Fixture topic B');
    expect(screen.getByTestId('measure.roll-call-0').textContent).toContain('On version eh');
    expect(screen.getByTestId('measure.roll-call-1').textContent).toContain('On version ih');
  });

  it('a measure whose topics are held draws the rest of the page and no empty block', () => {
    draw(fixtures.measureUnderReview);
    expect(screen.queryByTestId('measure.topic-0')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Topics' })).toBeNull();
    expect(screen.getByTestId('measure.roll-call-0')).toBeTruthy();
  });

  it('the kind of a roll call is a tag, and a plain pass or fail reads in one form', () => {
    draw(fixtures.measureVoteKinds);
    expect(screen.getByText('Procedural vote')).not.toBeNull();
    expect(screen.getAllByText('Lopsided vote')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('A vote on procedure');
    expect(document.body.textContent.match(/Result: [^.]+\./gu)).toEqual([
      'Result: Passed.',
      'Result: Failed.',
    ]);
  });

  it('listed', () => {
    draw(fixtures.measureListed);
    expect(screen.getByTestId('measure.topic-0').textContent).toBe('Fixture topic A');
  });

  it('a text with no date is named alone, and a roll call with no result says nothing for it', () => {
    draw(fixtures.measureAllUnknown);
    expect(screen.getByTestId('measure.versions').textContent).not.toMatch(/\d{4}/u);
    expect(screen.getByTestId('measure.roll-call-0').textContent).not.toContain('Result');
  });

  it('no roll calls, no block for them', () => {
    draw(fixtures.measureNoRollCalls);
    expect(screen.queryByRole('heading', { name: 'Roll calls' })).toBeNull();
    expect(screen.queryByTestId('measure.roll-call-0')).toBeNull();
    draw(fixtures.measureReady);
    expect(screen.getByRole('heading', { name: 'Roll calls' })).toBeTruthy();
  });

  it('a link to a topic lands on the topics', () => {
    draw(fixtures.measureLabelFocused);
    const label = screen.getByTestId('measure.topic-0');
    expect(document.activeElement?.contains(label)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('plain type only', () => {
    const allowed = stylesOf([
      'heading',
      'title',
      'body',
      'bodyStrong',
      'label',
      'caption',
      'captionStrong',
      'meta',
      'eyebrow',
    ]);
    const numerals = stylesOf([
      'numeralHero',
      'numeralDisplay',
      'numeralTitle',
      'numeralHeading',
      'display',
    ]).filter((s) => !allowed.includes(s));
    for (const [name, vm] of Object.entries(FIXTURES)) {
      if (vm.status !== 'ready') continue;
      const root = draw(vm);
      for (const node of root.querySelectorAll<HTMLElement>('[dir="auto"]')) {
        if (node.style.fontFamily === '') continue;
        const s = styleOf(node);
        expect(allowed, `${name}: ${node.textContent}`).toContain(s);
        expect(numerals, `${name}: ${node.textContent}`).not.toContain(s);
      }
    }
  });

  it('not found, error and offline', () => {
    draw(fixtures.measureNotFound);
    expect(screen.getByTestId('measure.not-found').textContent).toContain(
      'That page is not available.',
    );

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    fireEvent.click(screen.getByTestId('measure.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    fireEvent.click(screen.getByTestId('measure.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});

describe('sharing the link of a bill', () => {
  const open = (vm: MeasureViewModel): MeasureViewModel => {
    const { shareMenu } = readyOf(vm).data;
    return withData(vm, { shareMenu: { ...shareMenu, open: true, items: ['copyLink'] } });
  };

  it('the icon has its menu while sharing is open, and none while it is closed', () => {
    draw(open(fixtures.measureReady));
    expect(screen.queryByRole('menuitem')).toBeNull();
    openSharing();
    draw(open(fixtures.measureReady));
    expect(screen.queryAllByRole('menuitem').map(nameOf)).toEqual(['Copy link']);
  });
});
