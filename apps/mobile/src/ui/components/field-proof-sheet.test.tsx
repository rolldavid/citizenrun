import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, radius, rule, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FactTile } from './fact-tile';
import { FactTiles } from './fact-tiles';
import { STATES as TILES } from './fact-tile.fixtures';
import { FieldProofSheet } from './field-proof-sheet';
import type { FieldProofProps, FieldProofSheetProps } from './field-proof-sheet';
import { GROUND, PREVIEW, STATES } from './field-proof-sheet.fixtures';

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
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'single',
  'derived',
  'disputed',
  'computed',
  'noSource',
  'stale',
  'textScale',
] as const;

const ALL: Readonly<Record<StateName, FieldProofSheetProps>> = STATES;

const COMPACT = [360, 740] as const;
const EXPANDED = [1440, 900] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const LIT = { 'High confidence': 3, 'Medium confidence': 2, 'Low confidence': 1 } as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** The proof a state shows: never null in a fixture. */
function proofOf(state: StateName): FieldProofProps {
  const { proof } = ALL[state];
  if (proof === null) {
    throw new Error(`${state} shows no proof`);
  }
  return proof;
}

/** Renders one sheet, in place of whatever was drawn before, and gives back its frame. */
function draw(props: FieldProofSheetProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<FieldProofSheet {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The group of one source, by its place in the list. */
function groupOf(frame: HTMLElement, testID: string, place: number): HTMLElement {
  return within(frame).getByTestId(`${testID}-source-${String(place)}`);
}

describe('FieldProofSheet', () => {
  it.each([
    ['renders every state on a phone', COMPACT, 'light'],
    ['renders every state on a phone in the dark', COMPACT, 'dark'],
    ['renders every state on a wide window', EXPANDED, 'light'],
    ['renders every state on a wide window in the dark', EXPANDED, 'dark'],
  ] as const)('%s', (_case, viewport, theme) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    setViewport(viewport[0], viewport[1]);
    for (const state of STATE_NAMES) {
      const proof = proofOf(state);
      const { testID } = ALL[state];
      const frame = draw(ALL[state], { theme });
      const name = `${state} ${theme} ${String(viewport[0])}`;
      // The field's name in eyebrow capitals, then the value as the sheet's heading.
      const label = within(frame).getByText(proof.label);
      expect(label.style.textTransform, name).toBe('uppercase');
      expect(label.style.color, name).toBe(written(color[theme].textSecondary));
      const value = within(frame).getByRole('heading', { name: proof.value });
      expect(value.style.fontSize, name).toBe(
        `${String(typography.heading.style.fontSize ?? 0)}px`,
      );
      expect(value.style.color, name).toBe(written(color[theme].text));
      // How it was worked out and how old it is, in body, where either applies.
      for (const sentence of [proof.derived, proof.stale]) {
        if (sentence !== null) {
          const drawn = within(frame).getByText(sentence);
          expect(drawn.style.fontSize, name).toBe(
            `${String(typography.body.style.fontSize ?? 0)}px`,
          );
          expect(drawn.style.color, name).toBe(written(color[theme].text));
        }
      }
      // One group per source, on the ground color with the control radius and no line at its side.
      proof.sources.forEach((source, index) => {
        const group = groupOf(frame, testID, index + 1);
        expect(group.style.backgroundColor, name).toBe(written(color[theme].bg));
        expect(group.style.borderRadius, name).toBe(`${String(radius.control)}px`);
        expect(group.style.borderLeftWidth, name).toBe('');
        expect(group.style.borderWidth, name).toBe('');
        expect(group.style.boxShadow, name).toBe('');
        const publisher = within(group).getByText(source.publisher);
        expect(publisher.style.fontFamily, name).toBe(typography.label.style.fontFamily);
        if (source.value !== null) {
          expect(within(group).getByText(source.value), name).toBeDefined();
        }
        if (source.quote !== null) {
          expect(within(group).getByText(`“${source.quote}”`), name).toBeDefined();
        }
        const checked = within(group).getByText(source.checked);
        expect(checked.style.color, name).toBe(written(color[theme].textSecondary));
        expect(checked.style.fontFamily, name).toBe(typography.meta.style.fontFamily);
      });
      expect(frame.querySelectorAll(`[data-testid^="${testID}-source-"]`), name).toHaveLength(
        proof.sources.length,
      );
      // The groups stand 8 apart.
      expect(groupOf(frame, testID, 1).parentElement?.style.gap, name).toBe(
        `${String(space.x2)}px`,
      );
      // The confidence in words, with as many marks lit as the words say, and how often it is checked.
      if (proof.confidence !== null) {
        const words = within(frame).getByText(proof.confidence);
        expect(words.style.color, name).toBe(written(color[theme].textSecondary));
        const lit = [...(words.parentElement?.querySelectorAll<HTMLElement>('*') ?? [])].filter(
          (part) =>
            part.style.width === `${String(size.confidenceDot)}px` &&
            part.style.backgroundColor !== '',
        );
        expect(lit, name).toHaveLength(LIT[proof.confidence as keyof typeof LIT]);
      }
      if (proof.cadence !== null) {
        expect(within(frame).getByText(proof.cadence).style.color, name).toBe(
          written(color[theme].textSecondary),
        );
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seven states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.field-proof-sheet-${kebab(state)}`);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
    }
    expect(STATES.single.proof.sources).toHaveLength(1);
    expect(STATES.derived.proof.derived).toBe('Worked out from the 2024 result.');
    expect(STATES.disputed.proof.sources.map((source) => source.value)).toEqual([
      'Democratic',
      'Independent',
    ]);
    expect(STATES.computed.proof.ruleCitation).toBe('Fixture Code 12-4-101');
    expect(STATES.noSource.proof.sources[0]).toMatchObject({ url: null, quote: null });
    expect(STATES.noSource.proof.onReport).toBeNull();
    expect(STATES.stale.proof.sources[0].checked).toContain('not confirmed since');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        const frame = draw(ALL[state]);
        // The sheet is a dialog, and its one heading is the value.
        expect(frame.getAttribute('role'), state).toBe('dialog');
        expect(within(frame).getAllByRole('heading'), state).toHaveLength(1);
      }
    }
  });

  it('has a testID', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const frame = draw(ALL[state]);
      expect(frame.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      // Everything a person can press carries an id made from the sheet's.
      for (const target of frame.querySelectorAll('a, [role="button"], [role="link"]')) {
        const id = target.getAttribute('data-testid') ?? '';
        expect(id.startsWith(`${ALL[state].testID}-`), `${state} ${id}`).toBe(true);
      }
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    // With reduced motion the sheet fades and does not rise.
    const still = draw(STATES.single, { reducedMotion: true });
    expect(still.style.transform).toBe('');
    expect(still.style.opacity).toBe('0');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(still.style.opacity).toBe('1');
    // Without it the sheet rises; nothing inside it moves either way.
    const rising = draw(STATES.single);
    expect(rising.style.transform).toBe('translateY(100%)');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(rising.style.transform).toBe('translateY(0%)');
    const group = groupOf(rising, STATES.single.testID, 1);
    for (const part of [group, ...group.querySelectorAll<HTMLElement>('*')]) {
      expect(part.style.transform).toBe('');
      expect(part.style.animationName).toBe('');
    }
    vi.useRealTimers();
  });

  it('a source with a link is an outside link named for its publisher', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.disputed);
    const links = within(frame).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://elections.wrencounty.example/results-2024',
      'https://voters.zz.example/officials',
    ]);
    for (const link of links) {
      // Opens outside the app, and says so in its name.
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      expect(link.getAttribute('aria-label')).toMatch(/, opens in your browser$/u);
      // 20 high, and 44 to press: down to the words under it, and the rest over it.
      const reach = link.firstElementChild as HTMLElement;
      expect([reach.style.top, reach.style.bottom]).toEqual(['-20px', '-4px']);
    }
    expect(links[0]?.getAttribute('data-testid')).toBe('gallery.field-proof-sheet-disputed-link-1');
    expect(links[1]?.getAttribute('data-testid')).toBe('gallery.field-proof-sheet-disputed-link-2');
    // The publisher is printed once, as the link.
    expect(within(frame).getAllByText('voters.zz.example')).toHaveLength(1);
  });

  it('disputed: each source with what it says, and a notice that they disagree', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.disputed);
    const first = groupOf(frame, STATES.disputed.testID, 1);
    const second = groupOf(frame, STATES.disputed.testID, 2);
    // The value each source gives stands in its own group, before the text it was read from.
    expect(within(first).getByText('Democratic')).toBeDefined();
    expect(within(first).getByText('“Ben Holloway (Democratic)”')).toBeDefined();
    expect(within(second).getByText('Independent')).toBeDefined();
    expect(within(second).queryByText('Democratic')).toBeNull();
    // The notice is information, on the notice ground: no warning color, no dashed outline.
    const notice = within(frame).getByTestId('gallery.field-proof-sheet-disputed-disputed');
    expect(notice.textContent).toContain(
      'These sources disagree. We show both until one is corrected.',
    );
    expect(notice.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    for (const part of [frame, ...frame.querySelectorAll<HTMLElement>('*')]) {
      expect(part.style.borderStyle).not.toBe('dashed');
    }
    // Sources that agree draw no notice and no value of their own.
    const agreed = draw(STATES.single);
    expect(within(agreed).queryByTestId('gallery.field-proof-sheet-single-disputed')).toBeNull();
  });

  it('computed: the rule stands under the day the source was checked', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.computed);
    const group = groupOf(frame, STATES.computed.testID, 1);
    const checked = within(group).getByText('Checked Mon, Nov 9, 2026');
    const rule = within(group).getByText('Fixture Code 12-4-101');
    expect(checked.compareDocumentPosition(rule) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(rule.style.color).toBe(written(color.light.textSecondary));
    expect(rule.style.fontFamily).toBe(typography.meta.style.fontFamily);
    // The rule belongs to the value's own source: a second source does not repeat it.
    const both = draw(STATES.textScale);
    expect(
      within(both).getAllByText(
        'Fixture Charter of Wren County, article 12, section 4, as amended in 2019',
      ),
    ).toHaveLength(1);
  });

  it('no source: the words say so, with no link and no way to report when signed out', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.noSource);
    expect(within(frame).getByText('A default value with no source yet')).toBeDefined();
    expect(within(frame).queryAllByRole('link')).toHaveLength(0);
    expect(within(frame).getByText('Low confidence')).toBeDefined();
    expect(within(frame).queryByTestId('gallery.field-proof-sheet-no-source-report')).toBeNull();
    // Nothing is said of how often a source is checked when that is not known.
    expect(within(frame).queryByText(/^Checked (daily|weekly|monthly)/u)).toBeNull();
    // A proof whose source carries no confidence says nothing of it.
    const bare = draw({
      proof: { ...STATES.single.proof, confidence: null, cadence: null },
      testID: 'probe.field-proof',
    });
    expect(within(bare).queryByText(/confidence/iu)).toBeNull();
  });

  it('report a mistake is a quiet small button that calls the page', () => {
    setViewport(...COMPACT);
    const onReport = vi.fn<() => void>();
    const frame = draw({
      proof: { ...STATES.single.proof, onReport },
      testID: STATES.single.testID,
    });
    const report = within(frame).getByRole('button', { name: 'Report a mistake' });
    expect(report.getAttribute('data-testid')).toBe('gallery.field-proof-sheet-single-report');
    fireEvent.click(report);
    expect(onReport).toHaveBeenCalledTimes(1);
  });

  it('at large text nothing is cut', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const proof = proofOf('textScale');
      const frame = draw(STATES.textScale, { textScale: 1.3 });
      const sentences = [
        proof.label,
        proof.value,
        proof.derived,
        proof.stale,
        proof.confidence,
        proof.cadence,
        proof.ruleCitation,
        ...proof.sources.flatMap((source) => [
          source.publisher,
          source.value,
          source.quote === null ? null : `“${source.quote}”`,
        ]),
      ].filter((sentence): sentence is string => sentence !== null);
      for (const sentence of sentences) {
        const drawn = within(frame).getAllByText(sentence)[0];
        if (drawn === undefined) {
          throw new Error(`"${sentence}" is not drawn`);
        }
        const style = window.getComputedStyle(drawn);
        expect(style.whiteSpace, sentence).not.toBe('nowrap');
        expect(style.textOverflow, sentence).not.toBe('ellipsis');
        expect(drawn.style.webkitLineClamp, sentence).toBeFalsy();
        // Nothing holds a line to a height.
        expect(drawn.style.height, sentence).toBe('');
        expect(drawn.parentElement?.style.height, sentence).toBe('');
      }
      // The value scales with the text.
      expect(
        parseFloat(within(frame).getByRole('heading', { name: proof.value }).style.fontSize),
      ).toBeCloseTo((typography.heading.style.fontSize ?? 0) * 1.3);
    }
  });

  it('closes like any sheet, and draws nothing closed', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    const onClose = vi.fn<() => void>();
    const open: FieldProofSheetProps = {
      proof: { ...STATES.single.proof, onClose },
      testID: STATES.single.testID,
    };
    draw(open);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    // With no proof it draws nothing.
    cleanup();
    const { rerender } = renderWithProviders(
      <FieldProofSheet proof={null} testID={STATES.single.testID} />,
    );
    expect(screen.queryByTestId(STATES.single.testID)).toBeNull();
    // A sheet that leaves keeps what it showed until it is gone.
    rerender(<FieldProofSheet {...open} />);
    expect(screen.getByRole('heading', { name: '$52,900 a year' })).toBeDefined();
    rerender(<FieldProofSheet proof={null} testID={STATES.single.testID} />);
    expect(screen.getByRole('heading', { name: '$52,900 a year' })).toBeDefined();
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(screen.queryByTestId(STATES.single.testID)).toBeNull();
    vi.useRealTimers();
  });

  it('the sheet returns focus to the tile', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    cleanup();
    renderWithProviders(
      <FactTiles>
        <FactTile {...TILES.withProof} />
        <FactTile {...TILES.derived} />
      </FactTiles>,
    );
    const tile = screen.getByTestId('gallery.fact-tile-with-proof');
    tile.focus();
    expect(document.activeElement).toBe(tile);
    fireEvent.click(tile);
    const sheet = screen.getByTestId('gallery.fact-tile-with-proof-proof');
    // Focus moves into the sheet while it is open.
    expect(sheet.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(screen.queryByTestId('gallery.fact-tile-with-proof-proof')).toBeNull();
    // Closed, focus is back on the tile that opened it, not on the tile beside it.
    expect(document.activeElement).toBe(tile);
    vi.useRealTimers();
  });

  it('one sheet on a screen serves every tile', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    function Page(): JSX.Element {
      const [shown, setShown] = useState<FieldProofProps | null>(null);
      const close = (): void => {
        setShown(null);
      };
      const pays = { ...STATES.single.proof, onClose: close };
      const since = { ...STATES.derived.proof, onClose: close };
      return (
        <>
          <FactTiles>
            <FactTile
              {...TILES.withProof}
              proof={pays}
              onPress={() => {
                setShown(pays);
              }}
            />
            <FactTile
              {...TILES.derived}
              proof={since}
              onPress={() => {
                setShown(since);
              }}
            />
          </FactTiles>
          <FieldProofSheet proof={shown} testID="probe.proof-sheet" />
        </>
      );
    }
    cleanup();
    renderWithProviders(<Page />);
    expect(screen.queryByRole('dialog')).toBeNull();
    const second = screen.getByTestId('gallery.fact-tile-derived');
    second.focus();
    fireEvent.click(second);
    // The one sheet, with the pressed tile's proof: the tile opens none of its own.
    expect(screen.getAllByTestId('probe.proof-sheet')).toHaveLength(1);
    expect(screen.queryByTestId('gallery.fact-tile-derived-proof')).toBeNull();
    const sheet = screen.getByTestId('probe.proof-sheet');
    expect(within(sheet).getByRole('heading', { name: '2025' })).toBeDefined();
    expect(within(sheet).getByText('Worked out from the 2024 result.')).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(second);
    // The other tile opens the same sheet with its own proof.
    fireEvent.click(screen.getByTestId('gallery.fact-tile-with-proof'));
    expect(
      within(screen.getByTestId('probe.proof-sheet')).getByRole('heading', {
        name: '$52,900 a year',
      }),
    ).toBeDefined();
    vi.useRealTimers();
  });

  it('its scroll area keeps the room of a fill and a focus ring round the links and the button in it', () => {
    const room = `${String(space.x2 + rule.focus + rule.focusGap)}px`;
    draw(ALL.single);
    let area: HTMLElement | null = screen.getByTestId(`${ALL.single.testID}-link-1`);
    while (area !== null && window.getComputedStyle(area).overflowY !== 'auto') {
      area = area.parentElement;
    }
    const content = area?.firstElementChild ?? null;
    if (area === null || content === null) throw new Error('the link stands in no scroll area');
    expect(window.getComputedStyle(area).marginLeft).toBe(`-${room}`);
    expect(window.getComputedStyle(content).paddingLeft).toBe(room);
  });
});
