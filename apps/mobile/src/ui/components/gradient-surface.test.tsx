import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { ScreenFocusScope, motion } from '@/ui/motion';
import { color, glow, gradient, radius } from '@/ui/tokens';

import source from './gradient-surface.tsx?raw';
import * as surfaceModule from './gradient-surface';
import type { GradientSurfaceProps } from './gradient-surface';
import { GROUND, PREVIEW, REDUCED_MOTION, STATES } from './gradient-surface.fixtures';
import { InteractionPreview, Pressable } from './pressable';
import { Text } from './text';

const { GradientSurface } = surfaceModule;

// The props each native View receives, so a case can tell a surface its size: the test page lays
// nothing out, so no view there is ever measured.
const views = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      views.props.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone's React Native; the module build is the one that runs on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A gradient loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a gradient loads no asset');
  },
}));

type StateName = keyof typeof STATES;
const STATE_NAMES = [
  'hero',
  'featured',
  'heroReducedMotion',
  'featuredReducedMotion',
  'featuredNoDrift',
] as const satisfies readonly StateName[];
const THEMES = ['light', 'dark'] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.surface';
/** The size the cases give a surface. */
const BOX = { width: 300, height: 200 };
/** A phone's window. */
const WINDOW = { width: 390, height: 844 };

/** Where the page says every element stands; a case moves it to take a surface off the screen. */
const place = { left: 0, top: 100, width: BOX.width, height: BOX.height };

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Tells the surface with this id its size, as the first layout does. */
function layOut(testID: string, box: { width: number; height: number } = BOX): void {
  const root = views.props.findLast(
    (props) => props['testID'] === testID && typeof props['onLayout'] === 'function',
  );
  if (root === undefined) {
    throw new Error(`no surface ${testID} was rendered`);
  }
  act(() => {
    (root['onLayout'] as (event: unknown) => void)({
      nativeEvent: { layout: { x: 0, y: 0, ...box } },
    });
  });
}

const words = <Text role="body">Open the office</Text>;

/** Renders one surface under the probe id, a measured hero with both glows unless told otherwise. */
function draw(
  given: Partial<GradientSurfaceProps> = {},
  options: RenderWithProvidersOptions = {},
  measured = true,
): HTMLElement {
  cleanup();
  views.props = [];
  renderWithProviders(
    <GradientSurface
      gradient="hero"
      glows={['coral', 'sky']}
      radius="hero"
      testID={PROBE}
      {...given}
    >
      {given.children ?? words}
    </GradientSurface>,
    options,
  );
  if (measured) layOut(PROBE);
  return screen.getByTestId(PROBE);
}

/** The drawing: the one view that takes no press and that a screen reader skips. */
function drawingOf(surface: HTMLElement): HTMLElement {
  const drawing = surface.firstElementChild;
  if (!(drawing instanceof HTMLElement)) {
    throw new Error('the surface has no drawing');
  }
  return drawing;
}

/** The painted layers in order: the gradient, then each glow. */
function layersOf(surface: HTMLElement): HTMLElement[] {
  return [...drawingOf(surface).children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );
}

function stopsOf(definition: Element | null): { offset: number; color: string; alpha: number }[] {
  return [...(definition?.querySelectorAll('stop') ?? [])].map((stop) => ({
    offset: Number(stop.getAttribute('offset')),
    color: stop.getAttribute('stop-color') ?? '',
    alpha: Number(stop.getAttribute('stop-opacity') ?? 1),
  }));
}

function numberOf(element: Element | null, name: string): number {
  return Number(element?.getAttribute(name));
}

/** One number of a layer's transform, as the page writes it. */
function moved(
  layer: HTMLElement | undefined,
  part: 'translateX' | 'translateY' | 'scale',
): number {
  const transform = layer?.style.transform ?? '';
  const found = new RegExp(`${part}\\(([-0-9.e]+)(?:px)?\\)`).exec(transform);
  if (found?.[1] === undefined) {
    throw new Error(`no ${part} in "${transform}"`);
  }
  return Number(found[1]);
}

function run(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** Longer than the wait between two looks at where the surface stands. */
const A_LOOK_MS = 600;

beforeEach(() => {
  setViewport(WINDOW.width, WINDOW.height);
  Object.assign(place, { left: 0, top: 100, width: BOX.width, height: BOX.height });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    ...place,
    x: place.left,
    y: place.top,
    right: place.left + place.width,
    bottom: place.top + place.height,
    toJSON: () => ({}),
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('GradientSurface', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of THEMES) {
      for (const state of STATE_NAMES) {
        cleanup();
        views.props = [];
        renderWithProviders(<GradientSurface {...STATES[state]} />, {
          theme,
          reducedMotion: REDUCED_MOTION.includes(state),
        });
        layOut(STATES[state].testID);
        const surface = screen.getByTestId(STATES[state].testID);
        expect(surface.querySelectorAll('linearGradient'), state).toHaveLength(1);
        expect(surface.querySelectorAll('radialGradient'), state).toHaveLength(
          STATES[state].glows.length,
        );
        expect(surface.textContent, state).not.toBe('');
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
    expect(REDUCED_MOTION).toEqual(['heroReducedMotion', 'featuredReducedMotion']);
    // A hero and a featured card, as the two components that stand on a surface draw them.
    expect(STATES.hero).toMatchObject({
      gradient: 'hero',
      glows: ['coral', 'sky'],
      radius: 'hero',
    });
    expect(STATES.featured).toMatchObject({
      gradient: 'featured',
      glows: ['coral'],
      radius: 'card',
    });
    expect(STATES.featuredNoDrift.drift).toBe(false);
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      cleanup();
      renderWithProviders(<GradientSurface {...STATES[state]} />);
      const surface = screen.getByTestId(STATES[state].testID);
      expect(surface.getAttribute('data-testid'), state).toMatch(TEST_ID);
      expect(surface.getAttribute('data-testid'), state).toBe(
        `gallery.gradient-surface-${kebab(state)}`,
      );
    }
  });

  it('the drawing is decoration: hidden, behind the children, and takes no press', () => {
    const surface = draw();
    const drawing = drawingOf(surface);
    expect(drawing.getAttribute('aria-hidden')).toBe('true');
    expect(drawing.style.position).toBe('absolute');
    expect(drawing.style.pointerEvents).toBe('none');
    for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
      expect(drawing.style[edge], edge).toBe('0px');
    }
    // A phone's screen reader skips it too.
    const hidden = views.props.filter((props) => props['aria-hidden'] === true);
    // One view, drawn once before the surface knew its size and once after.
    expect(hidden).toHaveLength(2);
    for (const props of hidden) {
      expect(props['accessibilityElementsHidden']).toBe(true);
      expect(props['importantForAccessibility']).toBe('no-hide-descendants');
    }
    expect(surface.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
    // The children come after it, so they are drawn over it, and are no part of it.
    expect(surface.children).toHaveLength(2);
    expect(surface.lastElementChild?.textContent).toBe('Open the office');
    expect(drawing.textContent).toBe('');
    // The surface itself has no role and no label: it is a ground.
    expect(surface.getAttribute('role')).toBeNull();
    expect(surface.getAttribute('aria-label')).toBeNull();
  });

  it('paints the named gradient from its token, in each theme', () => {
    for (const theme of THEMES) {
      for (const name of ['hero', 'featured'] as const) {
        const token = gradient[theme][name];
        const surface = draw({ gradient: name, glows: ['coral'], radius: 'card' }, { theme });
        const definition = surface.querySelector('linearGradient');
        expect(stopsOf(definition), `${theme} ${name}`).toEqual(
          token.stops.map(([stopColor, offset]) => ({ offset, color: stopColor, alpha: 1 })),
        );

        // Painted larger than the box by the token's size, left-aligned and centred on its height.
        const [layer] = layersOf(surface);
        const painted = { width: BOX.width * token.size, height: BOX.height * token.size };
        expect(layer?.style.position).toBe('absolute');
        expect(layer?.style.left).toBe('0px');
        expect(parseFloat(layer?.style.width ?? '')).toBeCloseTo(painted.width, 5);
        expect(parseFloat(layer?.style.height ?? '')).toBeCloseTo(painted.height, 5);
        expect(parseFloat(layer?.style.top ?? '')).toBeCloseTo(
          (BOX.height - painted.height) / 2,
          5,
        );
        const rect = layer?.querySelector('rect');
        expect(numberOf(rect ?? null, 'width')).toBeCloseTo(painted.width, 5);
        expect(numberOf(rect ?? null, 'height')).toBeCloseTo(painted.height, 5);
        expect(rect?.getAttribute('fill')).toBe(`url(#${definition?.getAttribute('id') ?? ''})`);

        // The line of the gradient, as the web draws one at the token's angle across that layer.
        const turn = (token.angle * Math.PI) / 180;
        const along = { x: Math.sin(turn), y: -Math.cos(turn) };
        const half = (Math.abs(painted.width * along.x) + Math.abs(painted.height * along.y)) / 2;
        expect(definition?.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
        expect(numberOf(definition, 'x1')).toBeCloseTo(painted.width / 2 - along.x * half, 3);
        expect(numberOf(definition, 'y1')).toBeCloseTo(painted.height / 2 - along.y * half, 3);
        expect(numberOf(definition, 'x2')).toBeCloseTo(painted.width / 2 + along.x * half, 3);
        expect(numberOf(definition, 'y2')).toBeCloseTo(painted.height / 2 + along.y * half, 3);
      }
    }
    // The values the tokens hold: the cobalt, violet and cobalt of Daybreak at 120 degrees, 2.2 times the box.
    const surface = draw({}, { theme: 'light' });
    expect(stopsOf(surface.querySelector('linearGradient'))).toEqual([
      { offset: 0, color: '#1E44F0', alpha: 1 },
      { offset: 0.5, color: '#6B3DF2', alpha: 1 },
      { offset: 1, color: '#2A49F3', alpha: 1 },
    ]);
    expect(layersOf(surface)[0]?.style.width).toBe('660px');
    expect(layersOf(surface)[0]?.style.height).toBe('440px');
    expect(layersOf(surface)[0]?.style.top).toBe('-120px');
    expect(gradient.light.hero.angle).toBe(120);
  });

  it('each glow is a round fade at its token centre, radius and fade', () => {
    for (const theme of THEMES) {
      const surface = draw({}, { theme });
      const [, coral, sky] = layersOf(surface);
      const definitions = [...surface.querySelectorAll('radialGradient')];
      expect(definitions).toHaveLength(2);

      // Coral near the top right: its centre a tenth of the width in from that corner.
      const coralReach = glow.coral.radius * BOX.width;
      const coralX = BOX.width - glow.coral.centre[0] * BOX.width;
      const coralY = glow.coral.centre[1] * BOX.width;
      expect(parseFloat(coral?.style.left ?? '')).toBeCloseTo(coralX - coralReach, 5);
      expect(parseFloat(coral?.style.top ?? '')).toBeCloseTo(coralY - coralReach, 5);
      expect(parseFloat(coral?.style.width ?? '')).toBeCloseTo(coralReach * 2, 5);
      expect(parseFloat(coral?.style.height ?? '')).toBeCloseTo(coralReach * 2, 5);
      expect(stopsOf(coral?.querySelector('radialGradient') ?? null)).toEqual([
        { offset: 0, color: glow.coral.color, alpha: glow.coral.peak },
        { offset: glow.coral.fadeAt, color: glow.coral.color, alpha: 0 },
      ]);

      // Sky near the bottom left, its centre just under the lower edge.
      const skyReach = glow.sky.radius * BOX.width;
      const skyX = glow.sky.centre[0] * BOX.width;
      const skyY = BOX.height - glow.sky.centre[1] * BOX.width;
      expect(parseFloat(sky?.style.left ?? '')).toBeCloseTo(skyX - skyReach, 5);
      expect(parseFloat(sky?.style.top ?? '')).toBeCloseTo(skyY - skyReach, 5);
      expect(parseFloat(sky?.style.width ?? '')).toBeCloseTo(skyReach * 2, 5);
      expect(stopsOf(sky?.querySelector('radialGradient') ?? null)).toEqual([
        { offset: 0, color: glow.sky.color, alpha: glow.sky.peak },
        { offset: glow.sky.fadeAt, color: glow.sky.color, alpha: 0 },
      ]);

      // Each fade is a circle about the middle of its layer, as far as the token's radius.
      for (const [layer, reach] of [
        [coral, coralReach],
        [sky, skyReach],
      ] as const) {
        const definition = layer?.querySelector('radialGradient') ?? null;
        const circle = layer?.querySelector('circle') ?? null;
        expect(definition?.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
        for (const name of ['cx', 'cy', 'r']) {
          expect(numberOf(definition, name), name).toBeCloseTo(reach, 5);
          expect(numberOf(circle, name), name).toBeCloseTo(reach, 5);
        }
        expect(circle?.getAttribute('fill')).toBe(`url(#${definition?.getAttribute('id') ?? ''})`);
      }
    }
    // The values the tokens hold, on a box 300 wide and 200 high.
    const surface = draw();
    const [, coral, sky] = layersOf(surface);
    expect([coral?.style.left, coral?.style.top, coral?.style.width]).toEqual([
      '162px',
      '-78px',
      '216px',
    ]);
    expect(parseFloat(sky?.style.left ?? '')).toBeCloseTo(-69, 5);
    expect(parseFloat(sky?.style.top ?? '')).toBeCloseTo(131, 5);
    expect(parseFloat(sky?.style.width ?? '')).toBeCloseTo(168, 5);
    expect(stopsOf(coral?.querySelector('radialGradient') ?? null)).toEqual([
      { offset: 0, color: '#FF6A5C', alpha: 0.9 },
      { offset: 0.68, color: '#FF6A5C', alpha: 0 },
    ]);
    expect(stopsOf(sky?.querySelector('radialGradient') ?? null)).toEqual([
      { offset: 0, color: '#6ED7FF', alpha: 0.45 },
      { offset: 0.7, color: '#6ED7FF', alpha: 0 },
    ]);
  });

  it('draws only the glows it is given, and the sky glow on a hero alone', () => {
    const coralOnly = draw({ gradient: 'featured', glows: ['coral'], radius: 'card' });
    expect(layersOf(coralOnly)).toHaveLength(2);
    expect(coralOnly.querySelectorAll('radialGradient')).toHaveLength(1);
    expect(stopsOf(coralOnly.querySelector('radialGradient'))[0]?.color).toBe(glow.coral.color);
    const none = draw({ glows: [] });
    expect(layersOf(none)).toHaveLength(1);
    expect(none.querySelectorAll('radialGradient')).toHaveLength(0);
    // A glow named twice is drawn once.
    expect(layersOf(draw({ glows: ['coral', 'coral'] }))).toHaveLength(2);

    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    cleanup();
    expect(() =>
      renderWithProviders(
        <GradientSurface gradient="featured" glows={['coral', 'sky']} radius="card">
          {words}
        </GradientSurface>,
      ),
    ).toThrow('The sky glow belongs to a hero.');
    errors.mockRestore();
  });

  it('the ids of the gradients differ between two instances', () => {
    cleanup();
    views.props = [];
    renderWithProviders(
      <>
        <GradientSurface
          gradient="hero"
          glows={['coral', 'sky']}
          radius="hero"
          testID="probe.first"
        >
          {words}
        </GradientSurface>
        <GradientSurface
          gradient="hero"
          glows={['coral', 'sky']}
          radius="hero"
          testID="probe.second"
        >
          {words}
        </GradientSurface>
      </>,
    );
    layOut('probe.first');
    layOut('probe.second');
    const idsOf = (testID: string): string[] =>
      [...screen.getByTestId(testID).querySelectorAll('linearGradient, radialGradient')].map(
        (definition) => definition.getAttribute('id') ?? '',
      );
    const first = idsOf('probe.first');
    const second = idsOf('probe.second');
    expect(first).toHaveLength(3);
    expect(second).toHaveLength(3);
    expect(new Set([...first, ...second]).size).toBe(6);
    for (const id of [...first, ...second]) {
      // A name a `url(#...)` reference can carry as it is.
      expect(id).toMatch(/^[A-Za-z][A-Za-z0-9-]*$/);
    }
    // Each shape is filled from a gradient of its own surface.
    for (const [testID, ids] of [
      ['probe.first', first],
      ['probe.second', second],
    ] as const) {
      const fills = [...screen.getByTestId(testID).querySelectorAll('rect, circle')].map((shape) =>
        shape.getAttribute('fill'),
      );
      expect(fills).toEqual(ids.map((id) => `url(#${id})`));
    }
  });

  it('a hero rounds its two lower corners, a card all four, and both clip the drawing', () => {
    const hero = draw({ radius: 'hero' });
    expect(hero.style.overflow).toBe('hidden');
    expect(hero.style.borderBottomLeftRadius).toBe(`${String(radius.hero)}px`);
    expect(hero.style.borderBottomRightRadius).toBe('36px');
    expect(['', '0px']).toContain(hero.style.borderTopLeftRadius);
    expect(['', '0px']).toContain(hero.style.borderTopRightRadius);
    const card = draw({ gradient: 'featured', glows: ['coral'], radius: 'card' });
    expect(card.style.overflow).toBe('hidden');
    expect(card.style.borderRadius).toBe(`${String(radius.card)}px`);
    expect(card.style.borderRadius).toBe('28px');
  });

  it('until it knows its size it is the color the gradient starts from', () => {
    for (const theme of THEMES) {
      const surface = draw({}, { theme }, false);
      expect(surface.querySelector('svg')).toBeNull();
      expect(layersOf(surface)).toHaveLength(0);
      const [first] = gradient[theme].hero.stops;
      expect(first?.[0]).toBe('#1E44F0');
      expect(surface.style.backgroundColor).toBe(written(first?.[0] ?? ''));
      expect(surface.textContent).toBe('Open the office');
      // A size of nothing is no size.
      layOut(PROBE, { width: 0, height: 0 });
      expect(screen.getByTestId(PROBE).querySelector('svg')).toBeNull();
      layOut(PROBE);
      expect(screen.getByTestId(PROBE).querySelectorAll('svg')).toHaveLength(3);
    }
  });

  it('follows a new size', () => {
    draw();
    layOut(PROBE, { width: 400, height: 100 });
    const [layer, coral] = layersOf(screen.getByTestId(PROBE));
    expect(layer?.style.width).toBe('880px');
    expect(layer?.style.height).toBe('220px');
    expect(layer?.style.top).toBe('-60px');
    expect(parseFloat(coral?.style.width ?? '')).toBeCloseTo(glow.coral.radius * 400 * 2, 5);
  });

  it('a control on it draws its focus ring in the color that shows there', () => {
    for (const theme of THEMES) {
      draw(
        {
          children: (
            <InteractionPreview state={{ focused: true }}>
              <Pressable role="button" label="Open the office" testID="probe.control">
                {words}
              </Pressable>
            </InteractionPreview>
          ),
        },
        { theme },
      );
      const control = screen.getByTestId('probe.control');
      expect(control.style.outlineStyle).toBe('solid');
      expect(control.style.outlineColor).toBe(written(color[theme].focusRingOnHero));
    }
  });

  it('states no stop, alpha, angle or size of its own', () => {
    const code = source
      .split('\n')
      .filter((line: string) => !/^\s*(\/\/|\/\*\*|\*)/.test(line))
      .join('\n');
    expect(code).not.toMatch(/rgba?\(|#[0-9A-Fa-f]{3,8}\b/);
    expect(code).not.toMatch(/stopOpacity=\{(?!token\.peak|0\})/);
    // No token value is written out: the angle, the size, a middle stop, a peak, a fade or a share.
    const tokenValues = [
      gradient.light.hero.angle,
      gradient.light.hero.size,
      ...gradient.light.hero.stops.map(([, offset]) => offset),
      ...[glow.coral, glow.sky].flatMap((token) => [
        token.peak,
        token.fadeAt,
        token.radius,
        ...token.centre,
      ]),
    ].filter((value) => value !== 0 && value !== 1);
    expect(tokenValues).toContain(120);
    expect(tokenValues).toContain(2.2);
    for (const value of tokenValues) {
      const literal = String(Math.abs(value)).replace('.', '\\.');
      expect(code, String(value)).not.toMatch(new RegExp(`(?<![\\w.])${literal}(?![\\w.])`));
    }
  });
});

describe('GradientSurface in motion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('the gradient drifts the whole of its overhang and back, and the glows float', () => {
    const surface = draw();
    const [layer, coral, sky] = layersOf(surface);
    // At its first frame: the gradient left-aligned, the coral glow at rest, the sky glow at its far end.
    expect(moved(layer, 'translateX')).toBe(0);
    expect(moved(coral, 'scale')).toBe(1);
    expect(moved(sky, 'scale')).toBe(motion.scale.glowFloat);

    run(A_LOOK_MS);
    run(motion.duration.drift / 2);
    expect(moved(layer, 'translateX')).toBeLessThan(0);
    expect(moved(layer, 'translateY')).toBe(0);
    expect(moved(coral, 'translateX')).toBeLessThan(0);
    expect(moved(coral, 'scale')).toBeGreaterThan(1);
    expect(moved(sky, 'scale')).toBeLessThan(motion.scale.glowFloat);

    // The far end is the layer's right edge on the box's right edge: all that hangs over.
    const overhang = (gradient.light.hero.size - 1) * BOX.width;
    let farthest = 0;
    for (let elapsed = 0; elapsed < motion.duration.drift * 2; elapsed += 250) {
      run(250);
      farthest = Math.min(farthest, moved(layer, 'translateX'));
      expect(moved(layer, 'translateX')).toBeGreaterThanOrEqual(-overhang - 0.001);
      expect(moved(layer, 'translateX')).toBeLessThanOrEqual(0);
    }
    expect(farthest).toBeCloseTo(-overhang, 0);
    expect(overhang).toBeCloseTo(360, 5);
  });

  it('nothing drifts or floats under reduced motion', () => {
    const surface = draw({}, { reducedMotion: true });
    const [layer, coral, sky] = layersOf(surface);
    const [farX, farY] = motion.distance.glowFloat;
    for (const elapsed of [0, A_LOOK_MS, 3000, motion.duration.drift, motion.duration.drift * 2]) {
      run(elapsed);
      // Each at its first frame.
      expect(moved(layer, 'translateX'), String(elapsed)).toBe(0);
      expect(moved(layer, 'translateY'), String(elapsed)).toBe(0);
      expect(moved(coral, 'translateX'), String(elapsed)).toBe(0);
      expect(moved(coral, 'translateY'), String(elapsed)).toBe(0);
      expect(moved(coral, 'scale'), String(elapsed)).toBe(1);
      expect(moved(sky, 'translateX'), String(elapsed)).toBe(farX);
      expect(moved(sky, 'translateY'), String(elapsed)).toBe(farY);
      expect(moved(sky, 'scale'), String(elapsed)).toBe(motion.scale.glowFloat);
    }
  });

  it('a surface told not to drift stands still', () => {
    const surface = draw({ drift: false });
    const [layer, coral] = layersOf(surface);
    run(A_LOOK_MS);
    run(motion.duration.drift);
    expect(moved(layer, 'translateX')).toBe(0);
    expect(moved(coral, 'translateX')).toBe(0);
    expect(moved(coral, 'scale')).toBe(1);
  });

  it('the loop stops when drift turns off, and holds its frame', () => {
    cleanup();
    views.props = [];
    const surfaceWith = (drift: boolean): ReactElement => (
      <GradientSurface
        gradient="hero"
        glows={['coral', 'sky']}
        radius="hero"
        testID={PROBE}
        drift={drift}
      >
        {words}
      </GradientSurface>
    );
    const view = renderWithProviders(surfaceWith(true));
    layOut(PROBE);
    const [layer, coral, sky] = layersOf(screen.getByTestId(PROBE));
    run(A_LOOK_MS);
    run(3000);
    expect(moved(layer, 'translateX')).toBeLessThan(0);

    view.rerender(surfaceWith(false));
    const held = [moved(layer, 'translateX'), moved(coral, 'scale'), moved(sky, 'scale')];
    run(A_LOOK_MS);
    run(motion.duration.drift);
    expect([moved(layer, 'translateX'), moved(coral, 'scale'), moved(sky, 'scale')]).toEqual(held);

    view.rerender(surfaceWith(true));
    run(A_LOOK_MS);
    run(2000);
    expect(moved(layer, 'translateX')).not.toBe(held[0]);
  });

  it('the loops stop when the surface leaves the screen, and start again when it is back', () => {
    const surface = draw();
    const [layer, coral, sky] = layersOf(surface);
    run(A_LOOK_MS);
    run(3000);
    expect(moved(layer, 'translateX')).toBeLessThan(0);

    // Scrolled away, below the window's lower edge.
    place.top = WINDOW.height + 40;
    run(A_LOOK_MS);
    const held = [moved(layer, 'translateX'), moved(coral, 'scale'), moved(sky, 'scale')];
    run(motion.duration.drift);
    expect([moved(layer, 'translateX'), moved(coral, 'scale'), moved(sky, 'scale')]).toEqual(held);

    // Back, with its top edge inside the window: it goes on from where it stood.
    place.top = WINDOW.height - 10;
    run(A_LOOK_MS);
    expect(Math.abs(moved(layer, 'translateX') - (held[0] ?? 0))).toBeLessThan(40);
    run(2000);
    expect(moved(layer, 'translateX')).not.toBe(held[0]);
    expect(moved(coral, 'scale')).not.toBe(held[1]);
  });

  it('a surface off any edge of the window, or drawn at no size, does not move', () => {
    const off = [
      { left: 0, top: -BOX.height - 1 },
      { left: 0, top: WINDOW.height },
      { left: -BOX.width - 1, top: 100 },
      { left: WINDOW.width, top: 100 },
      // A screen the web has stopped drawing measures as nothing.
      { left: 0, top: 0, width: 0, height: 0 },
    ];
    for (const where of off) {
      Object.assign(place, { width: BOX.width, height: BOX.height }, where);
      const surface = draw();
      const [layer, coral] = layersOf(surface);
      run(A_LOOK_MS);
      run(3000);
      expect(moved(layer, 'translateX'), JSON.stringify(where)).toBe(0);
      expect(moved(coral, 'scale'), JSON.stringify(where)).toBe(1);
    }
    // A surface that only just shows moves.
    Object.assign(place, { left: 0, top: WINDOW.height - 1, width: BOX.width, height: BOX.height });
    const [layer] = layersOf(draw());
    run(A_LOOK_MS);
    run(3000);
    expect(moved(layer, 'translateX')).toBeLessThan(0);
  });

  it('a touch held on the surface holds the frame until it is let go', () => {
    const surface = draw();
    const [layer] = layersOf(surface);
    run(A_LOOK_MS);
    run(2000);
    const finger = { identifier: 1, target: surface, clientX: 20, clientY: 120, force: 1 };
    fireEvent.touchStart(surface, { touches: [finger], changedTouches: [finger] });
    const held = moved(layer, 'translateX');
    expect(held).toBeLessThan(0);
    run(4000);
    expect(moved(layer, 'translateX')).toBe(held);
    fireEvent.touchEnd(surface, { touches: [], changedTouches: [finger] });
    run(2000);
    expect(moved(layer, 'translateX')).not.toBe(held);

    // A mouse press does the same.
    fireEvent.pointerDown(surface, { pointerType: 'mouse' });
    const heldByMouse = moved(layer, 'translateX');
    run(3000);
    expect(moved(layer, 'translateX')).toBe(heldByMouse);
    fireEvent.pointerUp(surface, { pointerType: 'mouse' });
    run(2000);
    expect(moved(layer, 'translateX')).not.toBe(heldByMouse);
  });

  it('at most two surfaces move at once', () => {
    cleanup();
    views.props = [];
    const ids = ['probe.first', 'probe.second', 'probe.third'];
    renderWithProviders(
      <>
        {ids.map((testID) => (
          <GradientSurface
            key={testID}
            gradient="featured"
            glows={['coral']}
            radius="card"
            testID={testID}
          >
            {words}
          </GradientSurface>
        ))}
      </>,
    );
    for (const testID of ids) layOut(testID);
    run(A_LOOK_MS);
    run(3000);
    const drifted = ids.map((testID) =>
      moved(layersOf(screen.getByTestId(testID))[0], 'translateX'),
    );
    const floated = ids.map((testID) => moved(layersOf(screen.getByTestId(testID))[1], 'scale'));
    expect(drifted.filter((x) => x < 0)).toHaveLength(2);
    expect(drifted.filter((x) => x === 0)).toHaveLength(1);
    expect(floated.filter((scale) => scale > 1)).toHaveLength(2);
    expect(floated.filter((scale) => scale === 1)).toHaveLength(1);
    // The one that waits is the same surface in both: its layers move together or not at all.
    expect(drifted.findIndex((x) => x === 0)).toBe(floated.findIndex((scale) => scale === 1));
  });

  it('a surface on a screen that another screen covers holds its frame until the screen is in front again', () => {
    cleanup();
    views.props = [];
    // A covered screen of a phone's stack stays mounted where it stood: its box is still inside
    // the window, so only the screen's focus says it is not shown.
    const screenWith = (focused: boolean): ReactElement => (
      <ScreenFocusScope focused={focused}>
        <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero" testID={PROBE}>
          {words}
        </GradientSurface>
      </ScreenFocusScope>
    );
    const view = renderWithProviders(screenWith(true));
    layOut(PROBE);
    const [layer, coral, sky] = layersOf(screen.getByTestId(PROBE));
    const frame = (): number[] => [
      moved(layer, 'translateX'),
      moved(coral, 'scale'),
      moved(sky, 'scale'),
    ];
    run(A_LOOK_MS);
    run(3000);
    expect(moved(layer, 'translateX')).toBeLessThan(0);

    view.rerender(screenWith(false));
    const held = frame();
    run(A_LOOK_MS);
    run(motion.duration.drift);
    expect(frame()).toEqual(held);

    // In front again, it goes on from where it stood.
    view.rerender(screenWith(true));
    run(A_LOOK_MS);
    expect(Math.abs(moved(layer, 'translateX') - (held[0] ?? 0))).toBeLessThan(40);
    run(2000);
    expect(moved(layer, 'translateX')).not.toBe(held[0]);
    expect(moved(coral, 'scale')).not.toBe(held[1]);
  });

  it('a surface on a covered screen gives its place to a third, and a covered screen never starts one', () => {
    cleanup();
    views.props = [];
    const ids = ['probe.first', 'probe.second', 'probe.third'] as const;
    const surface = (testID: string): ReactElement => (
      <GradientSurface gradient="featured" glows={['coral']} radius="card" testID={testID}>
        {words}
      </GradientSurface>
    );
    // The first stands on one screen and the other two on the screen pushed over it.
    const stack = (firstInFront: boolean): ReactElement => (
      <>
        <ScreenFocusScope focused={firstInFront}>{surface(ids[0])}</ScreenFocusScope>
        {surface(ids[1])}
        {surface(ids[2])}
      </>
    );
    const drift = (testID: string): number =>
      moved(layersOf(screen.getByTestId(testID))[0], 'translateX');
    const float = (testID: string): number =>
      moved(layersOf(screen.getByTestId(testID))[1], 'scale');

    const view = renderWithProviders(stack(true));
    for (const testID of ids) layOut(testID);
    run(A_LOOK_MS);
    run(3000);
    // The first two to ask hold the two places, and the third waits at its first frame.
    expect(drift(ids[0])).toBeLessThan(0);
    expect(drift(ids[1])).toBeLessThan(0);
    expect(drift(ids[2])).toBe(0);
    expect(float(ids[2])).toBe(1);

    // The first screen is covered: its surface stops where it is, and the third starts.
    view.rerender(stack(false));
    const held = [drift(ids[0]), float(ids[0])];
    run(A_LOOK_MS);
    run(3000);
    expect([drift(ids[0]), float(ids[0])]).toEqual(held);
    expect(drift(ids[2])).toBeLessThan(0);
    expect(float(ids[2])).toBeGreaterThan(1);

    // A surface first drawn on a covered screen never moves, and takes no place from the others.
    cleanup();
    views.props = [];
    renderWithProviders(stack(false));
    for (const testID of ids) layOut(testID);
    run(A_LOOK_MS);
    run(3000);
    expect(drift(ids[0])).toBe(0);
    expect(float(ids[0])).toBe(1);
    expect(drift(ids[1])).toBeLessThan(0);
    expect(drift(ids[2])).toBeLessThan(0);
  });

  it('a scope under a covered screen is covered too', () => {
    cleanup();
    views.props = [];
    renderWithProviders(
      <ScreenFocusScope focused={false}>
        <ScreenFocusScope focused={true}>
          <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero" testID={PROBE}>
            {words}
          </GradientSurface>
        </ScreenFocusScope>
      </ScreenFocusScope>,
    );
    layOut(PROBE);
    const [layer] = layersOf(screen.getByTestId(PROBE));
    run(A_LOOK_MS);
    run(3000);
    expect(moved(layer, 'translateX')).toBe(0);
  });
});
