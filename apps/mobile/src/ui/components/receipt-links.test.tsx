import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, size } from '@/ui/tokens';

import { ReceiptLinks } from './receipt-links';
import type { ReceiptLinksProps } from './receipt-links';
import { GROUND, PREVIEW, STATES } from './receipt-links.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['one', 'several', 'none', 'form3l', 'stateReport'] as const;

const ALL: Readonly<Record<StateName, ReceiptLinksProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one list in place of whatever was drawn before. */
function draw(props: ReceiptLinksProps, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(<ReceiptLinks {...props} />, options);
}

/** The name a link to an outside address takes. */
function nameOf(label: string): string {
  return `${label}, opens in your browser`;
}

/** The rules drawn on the page: hidden lines one hairline high. */
function rules(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
    (part) => part.style.height === `${String(rule.hairline)}px`,
  );
}

describe('ReceiptLinks', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const links = screen.queryAllByRole('link');
          expect(links, name).toHaveLength(fixture.links.length);
          fixture.links.forEach((link, index) => {
            const anchor = links[index] as HTMLElement;
            // The whole label is the link, in body, underlined as it wraps.
            expect(anchor.textContent, name).toBe(link.label);
            const run = anchor.querySelector('[dir="auto"]') as HTMLElement;
            const words = run.firstElementChild as HTMLElement;
            expect(parseFloat(run.style.fontSize), name).toBeCloseTo(16 * scale);
            expect(words.style.textDecorationLine, name).toBe('underline');
            expect(words.style.whiteSpace, name).toBe('normal');
            // Its host stands under it, in the secondary meta line.
            const under = anchor.parentElement?.nextElementSibling as HTMLElement;
            const host = under.firstElementChild as HTMLElement;
            // A press on the host opens the link, whose target reaches under it.
            expect(window.getComputedStyle(under).pointerEvents, name).toBe('none');
            expect(host.textContent, name).toBe(link.host);
            expect(parseFloat(host.style.fontSize), name).toBeCloseTo(12 * scale);
            expect(host.style.color, name).toBe(written(color[theme].textSecondary));
          });
          // A seam between two links with no line, and none before the first or after the last.
          expect(rules(), name).toHaveLength(Math.max(fixture.links.length - 1, 0));
          for (const line of rules()) {
            expect(line.style.backgroundColor, name).toBe('');
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.receipt-links-${kebab(state)}`);
      expect(ALL[state].form, state).toBe('list');
    }
    expect(STATES.one.links).toHaveLength(1);
    expect(STATES.several.links).toHaveLength(3);
    expect(STATES.none.links).toHaveLength(0);
    // Every address is an official site's, over https.
    for (const state of STATE_NAMES) {
      for (const link of ALL[state].links) {
        expect(new URL(link.url).protocol, state).toBe('https:');
        expect(new URL(link.url).host, state).toBe(link.host);
      }
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      if (fixture.links.length === 0) {
        expect(screen.queryByRole('list'), state).toBeNull();
        continue;
      }
      // A list of links, each named by its sentence and by where it opens.
      expect(screen.getAllByRole('listitem'), state).toHaveLength(fixture.links.length);
      for (const link of fixture.links) {
        const anchor = screen.getByRole('link', { name: nameOf(link.label) });
        expect(anchor.getAttribute('href'), state).toBe(link.url);
        expect(anchor.getAttribute('target'), state).toBe('_blank');
        expect(anchor.getAttribute('rel'), state).toBe('noopener noreferrer nofollow');
      }
      expect(document.querySelectorAll(PRESSABLE), state).toHaveLength(fixture.links.length);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      fixture.links.forEach((link, index) => {
        const id = `${fixture.testID}-${String(index)}`;
        expect(id, state).toMatch(TEST_ID);
        expect(screen.getByTestId(id).getAttribute('href'), state).toBe(link.url);
      });
      for (const element of document.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // Lines of words: nothing of them moves, with motion or without.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        if (ALL[state].links.length === 0) continue;
        draw(ALL[state], { reducedMotion });
        for (const part of screen.getByRole('list').querySelectorAll<HTMLElement>('*')) {
          expect(part.style.transform).toBe('');
          expect(part.style.transition).toBe('');
          expect(part.style.animationName).toBe('');
        }
      }
    }
  });

  it('44-point targets', () => {
    // Each link keeps a target's height to itself, with no other link inside it.
    for (const state of STATE_NAMES) {
      if (ALL[state].links.length === 0) continue;
      draw(ALL[state]);
      for (const anchor of screen.getAllByRole('link')) {
        const room = anchor.closest<HTMLElement>('[style*="min-height"]');
        expect(room?.style.minHeight).toBe(`${String(size.target)}px`);
        expect(room?.querySelectorAll(PRESSABLE)).toHaveLength(1);
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      draw(ALL[state], { textScale: 1.3 });
      for (const node of document.body.querySelectorAll<HTMLElement>('[dir="auto"], a')) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      for (const room of document.body.querySelectorAll<HTMLElement>('[style*="min-height"]')) {
        expect(room.style.height, state).toBe('');
      }
    }
  });

  it.each([
    [
      'form3l',
      'The Form 3L Fixture for Congress filed for Tuesday, July 1, 2025 to Wednesday, December 31, 2025.',
      'docquery.fec.gov',
    ],
    [
      'stateReport',
      'The report as filed with the Fixture Disclosure Commission.',
      'disclosure.example.org',
    ],
  ] as const)('%s', (state, label, host) => {
    draw(STATES[state]);
    const link = screen.getByRole('link', { name: nameOf(label) });
    expect(link.parentElement?.nextElementSibling?.textContent).toBe(host);
  });

  it('no link draws nothing', () => {
    draw(STATES.none);
    expect(document.querySelectorAll('[dir="auto"], [role], a')).toHaveLength(0);
  });

  it('a link opens outside and is never read by the app', () => {
    const fetched = vi.spyOn(globalThis, 'fetch');
    const onOpen = vi.fn<(url: string) => void>();
    draw({ ...STATES.several, onOpen });
    // The link is the browser's to follow: the component adds no handler of its own.
    const anchor = screen.getByTestId(`${STATES.several.testID}-0`);
    expect(anchor.tagName).toBe('A');
    // The test page has nowhere to go, so the press is kept from leaving it.
    const stay = (event: Event): void => {
      event.preventDefault();
    };
    window.addEventListener('click', stay, true);
    fireEvent.click(anchor);
    window.removeEventListener('click', stay, true);
    expect(onOpen).not.toHaveBeenCalled();
    // Nothing is fetched from a link, and no page is drawn from one.
    expect(fetched).not.toHaveBeenCalled();
    expect(document.querySelectorAll('img, iframe')).toHaveLength(0);
    fetched.mockRestore();
  });
});
