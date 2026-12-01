import { cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { View } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';

import { AvatarStack, AvatarStackGroundContext } from './avatar-stack';
import type { AvatarStackProps } from './avatar-stack';
import { GROUND, PREVIEW, STATES } from './avatar-stack.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// The avatar's gradient loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an avatar loads no asset');
  },
}));

// The image library does not load in this environment. This stands in for its view; C-Avatar's own
// test covers the photo.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['two', 'three', 'one', 'noPhotos'] as const;

const ALL: Readonly<Record<StateName, AvatarStackProps>> = STATES;

const PROBE = 'probe.avatar-stack';
const SIDE = `${String(size.avatar.xs)}px`;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one stack in a box of its own, in place of whatever was drawn before, and gives back the box. */
function draw(props: AvatarStackProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(
    <View testID={PROBE}>
      <AvatarStack {...props} />
    </View>,
    options,
  );
  return screen.getByTestId(PROBE);
}

/** The avatars a stack draws, in the order they are drawn: each a round disc of the smallest size. */
function avatarsOf(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>('*')].filter(
    (part) =>
      part.style.width === SIDE &&
      part.style.height === SIDE &&
      part.style.borderRadius === '9999px',
  );
}

/** The disc of the ground's color the front avatar stands in. */
function frontOf(box: HTMLElement): HTMLElement {
  const front = avatarsOf(box).at(-1)?.parentElement;
  if (!front) {
    throw new Error('the stack draws no front avatar');
  }
  return front;
}

describe('AvatarStack', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const box = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(avatarsOf(box), name).toHaveLength(Math.min(ALL[state].people.length, 2));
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
    expect(STATES.two.people.map((person) => person.name)).toEqual(['Dana Okafor', 'Luis Ortega']);
    expect(STATES.two.people[0].image).not.toBeNull();
    expect(STATES.two.people[1].image).toBeNull();
    expect(STATES.three.people).toHaveLength(3);
    expect(STATES.one.people).toHaveLength(1);
    expect(STATES.noPhotos.people.map((person) => person.image)).toEqual([null, null]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // A stack takes no press and carries no name or role: the sentence beside it names the people.
    for (const state of STATE_NAMES) {
      const box = draw(ALL[state]);
      expect(box.querySelectorAll('[role], [aria-label], a, button'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    // Nothing in a stack can be pressed, so nothing in it carries an id.
    for (const state of STATE_NAMES) {
      const box = draw(ALL[state]);
      expect(box.querySelectorAll('[data-testid]'), state).toHaveLength(0);
    }
  });

  it('respects reduced motion', () => {
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const box = draw(ALL[state], { reducedMotion });
        for (const part of box.querySelectorAll<HTMLElement>('*')) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.animationName, state).toBe('');
          // The one thing that changes over time is a photo's fade.
          expect(['', 'opacity'], state).toContain(part.style.transitionProperty);
        }
      }
    }
  });

  it('two at most', () => {
    // Three people: the first two, and no third disc or count.
    const three = draw(STATES.three);
    expect(avatarsOf(three)).toHaveLength(2);
    expect(three.textContent).toBe('LO');
    // Two avatars of 28 overlapped by 12: 44 wide, 28 high, the second 16 along.
    const stack = three.firstElementChild;
    expect(stack instanceof HTMLElement ? stack.style.width : '').toBe(
      `${String(size.avatar.xs * 2 - size.avatarStackOverlap)}px`,
    );
    expect(stack instanceof HTMLElement ? stack.style.height : '').toBe(SIDE);
    const [back, front] = avatarsOf(three);
    expect(back?.parentElement?.style.left).toBe(
      `${String(size.avatar.xs - size.avatarStackOverlap)}px`,
    );
    // The first person is drawn last, over the second.
    expect(back?.textContent).toBe('LO');
    expect(front?.textContent).toBe('');
    const initials = avatarsOf(draw(STATES.noPhotos)).map((avatar) => avatar.textContent);
    expect(initials).toEqual(['CW', 'LO']);

    // One person is that person's avatar alone, with no disc round it.
    const one = draw(STATES.one);
    expect(avatarsOf(one)).toHaveLength(1);
    expect(one.querySelectorAll('[style*="position: absolute"][style*="padding"]')).toHaveLength(0);

    // Nobody is nothing.
    expect(draw({ people: [] }).children).toHaveLength(0);
  });

  it('decorative', () => {
    for (const state of STATE_NAMES) {
      const box = draw(ALL[state]);
      expect(box.querySelectorAll('[role="img"]'), state).toHaveLength(0);
      expect(box.firstElementChild?.getAttribute('aria-hidden'), state).toBe('true');
      for (const avatar of avatarsOf(box)) {
        expect(avatar.closest('[aria-hidden="true"]'), state).not.toBeNull();
      }
    }
  });

  it('the paper gap', () => {
    for (const theme of ['light', 'dark'] as const) {
      const front = frontOf(draw(STATES.two, { theme }));
      // A round disc of the page's ground, 2 past the avatar on every side, and no border.
      expect(front.style.backgroundColor, theme).toBe(written(color[theme].bg));
      expect(front.style.borderRadius, theme).toBe('9999px');
      expect(front.style.paddingTop, theme).toBe(`${String(space.pip)}px`);
      expect(front.style.paddingLeft, theme).toBe(`${String(space.pip)}px`);
      expect(front.style.top, theme).toBe(`${String(-space.pip)}px`);
      expect(front.style.left, theme).toBe(`${String(-space.pip)}px`);
      expect(front.style.borderWidth, theme).toBe('');
      expect(front.style.borderColor, theme).toBe('');
      expect(front.style.boxShadow, theme).toBe('');
    }
    // On another ground the gap takes that ground's color.
    cleanup();
    renderWithProviders(
      <View testID={PROBE}>
        <AvatarStackGroundContext.Provider value="surface">
          <AvatarStack {...STATES.two} />
        </AvatarStackGroundContext.Provider>
      </View>,
    );
    expect(frontOf(screen.getByTestId(PROBE)).style.backgroundColor).toBe(
      written(color.light.surface),
    );
  });
});
