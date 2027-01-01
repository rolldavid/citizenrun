import { LINK_REL } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { breakpoints, color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FollowButton } from './follow-button';
import { InteractionPreview } from './pressable';
import { ProfileHeader } from './profile-header';
import type { ProfileHeaderProps } from './profile-header';
import { GROUND, PREVIEW, STATES } from './profile-header.fixtures';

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

// The image library does not load in this environment. This stands in for its view; C-Avatar's own
// test covers the photo.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
}));

// The props each Text receives: the page's own styles do not say how many lines a text may take.
const texts = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    Text: (props: ReactNative.TextProps): ReactElement => {
      texts.props.push({ ...props });
      return createElement(actual.Text, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'ownProfile',
  'ownProfileWithPhoto',
  'ownProfileNoName',
  'ownProfileAvatarPending',
  'ownProfileBioHeld',
  'ownProfileLongText',
  'user',
  'userFollowing',
  'userNoName',
  'userLoggedOut',
  'userBlocked',
  'userLongBio',
  'userWithPhoto',
  'userFull',
  'ownProfileTagged',
] as const;

const ALL: Readonly<Record<StateName, ProfileHeaderProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PHONE = [390, 844] as const;
const WIDE = [1440, 900] as const;
const VIEWPORTS = [PHONE, WIDE] as const;
/** A step shorter than a frame, so no frame of a run is missed. */
const STEP_MS = 10;
/** Longer than the follow button's stamp takes to settle. */
const SETTLED_MS = 1500;
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

beforeEach(() => {
  setViewport(...WIDE);
});
afterEach(() => {
  setViewport(...WIDE);
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one header, in place of whatever was drawn before, and gives back its root. */
function draw(
  props: ProfileHeaderProps,
  options: RenderWithProvidersOptions = {},
  pressed = false,
): HTMLElement {
  cleanup();
  const header = <ProfileHeader {...props} />;
  renderWithProviders(
    pressed ? <InteractionPreview state={{ pressed: true }}>{header}</InteractionPreview> : header,
    options,
  );
  return screen.getByTestId(props.testID);
}

/** The round avatar of a header. */
function avatarOf(header: HTMLElement): HTMLElement {
  const avatar = header.querySelector<HTMLElement>('[style*="border-radius: 9999px"]');
  if (avatar === null) {
    throw new Error('the header draws no avatar');
  }
  return avatar;
}

/** True when `first` is drawn before `second`. */
function precedes(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The header of an account whose follow button holds its own truth, as a screen does. */
function LiveFollow(): JSX.Element {
  const [following, setFollowing] = useState(false);
  return (
    <ProfileHeader
      {...STATES.user}
      actions={[
        <FollowButton
          key="follow"
          following={following}
          onToggle={() => {
            setFollowing(!following);
          }}
          subject="Renee Castillo"
          itemKey="probe-live-follow"
          testID="probe.follow"
        />,
      ]}
    />
  );
}

/** The scale the stamp holds a button at: 1 at rest. */
function stampScale(button: HTMLElement): number {
  for (let part = button.parentElement; part !== null; part = part.parentElement) {
    const found = /^scale\(([0-9.]+)\)$/.exec(part.style.transform);
    if (found?.[1] !== undefined) {
      return Number(found[1]);
    }
  }
  return 1;
}

/** The ids of what can be pressed, in the order it is read and reached. */
function reached(header: HTMLElement): (string | null)[] {
  return [...header.querySelectorAll('[role="button"], [role="link"], a')].map((element) =>
    element.getAttribute('data-testid'),
  );
}

describe('ProfileHeader', () => {
  // One theme and one text size a case: every header eight times over is a long case.
  it.each([
    ['renders every state', 'light', 1],
    ['renders every state at large text', 'light', 1.3],
    ['renders every state in the dark', 'dark', 1],
    ['renders every state in the dark at large text', 'dark', 1.3],
  ] as const)('%s', (_case, theme, scale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const header = draw(fixture, { theme, textScale: scale });
        const name = `${state} ${theme} ${String(scale)} ${String(viewport[0])}`;
        // The name is the page's one heading, larger where there is room, at full contrast.
        const role = viewport === PHONE ? 'heading' : 'title';
        const title = within(header).getByRole('heading', { level: 1 });
        expect(title.textContent, name).toBe(fixture.name ?? fixture.handle);
        expect(title.style.fontFamily, name).toBe(typography[role].style.fontFamily);
        expect(title.style.color, name).toBe(written(color[theme].text));
        // The photo adds nothing to what is read: the name is printed beside it.
        expect(avatarOf(header).closest('[aria-hidden="true"]'), name).not.toBeNull();
        // Only the tags of what is in review are read as one name each.
        const tags = [...header.querySelectorAll('[role="img"]')];
        expect(
          tags.map((tag) => tag.getAttribute('aria-label')),
          name,
        ).toEqual((fixture.notes ?? []).map(({ said }) => said));
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the fifteen states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.ownProfileNoName.name).toBeNull();
    expect(STATES.ownProfileLongText.name).toHaveLength(50);
    expect(STATES.ownProfileLongText.bio).toHaveLength(160);
    expect(STATES.userLongBio.bio).toHaveLength(160);
    expect(STATES.userLoggedOut.actions).toHaveLength(0);
    expect(STATES.userLoggedOut.stats.some((stat) => 'href' in stat)).toBe(false);
    expect(STATES.userWithPhoto.image).not.toBeNull();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a testID on everything a person can press', () => {
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        const header = draw(ALL[state]);
        expect(ALL[state].testID, state).toMatch(/^gallery\.profile-header-/);
        for (const id of reached(header)) {
          expect(id ?? '', state).toMatch(TEST_ID);
        }
      }
    }
  });

  it('every account gets the same photo, larger where there is room', () => {
    const widthAt = (viewport: readonly [number, number]): number => {
      setViewport(viewport[0], viewport[1]);
      const widths = STATE_NAMES.map((state) => avatarOf(draw(ALL[state])).style.width);
      expect(new Set(widths).size).toBe(1);
      return Number.parseFloat(widths[0] ?? '0');
    };
    const phone = widthAt(PHONE);
    expect(phone).toBeGreaterThanOrEqual(size.avatar.xl);
    expect(widthAt(WIDE)).toBeGreaterThan(phone);
  });

  it('a user header, from top to bottom', () => {
    for (const theme of ['light', 'dark'] as const) {
      const header = draw(STATES.user, { theme });
      const id = STATES.user.testID;
      const name = within(header).getByRole('heading', { level: 1, name: 'Renee Castillo' });
      // The handle as it is written, in meta, quiet, under the name.
      const handle = within(header).getByText('@renee.castillo');
      expect(handle.style.fontFamily, theme).toBe(typography.meta.style.fontFamily);
      expect(handle.style.color, theme).toBe(written(color[theme].textSecondary));
      expect(within(header).queryByText('renee.castillo'), theme).toBeNull();
      // The bio at full contrast, and the address in it a link a person wrote.
      const bio = screen.getByTestId(`${id}-bio`);
      expect(bio.style.color, theme).toBe(written(color[theme].text));
      expect(bio.textContent, theme).toBe(STATES.user.bio);
      const inBio = screen.getByTestId(`${id}-bio-link`);
      expect(bio.contains(inBio), theme).toBe(true);
      expect(inBio.getAttribute('href'), theme).toBe('https://example.test/riverbend');
      expect(inBio.getAttribute('rel'), theme).toBe(LINK_REL);
      expect(inBio.getAttribute('target'), theme).toBe('_blank');
      // The account's own link shows its domain, and says the same of itself.
      const link = screen.getByTestId(`${id}-link`);
      expect(link.tagName, theme).toBe('A');
      expect(link.textContent, theme).toBe('example.test');
      expect(link.getAttribute('href'), theme).toBe('https://example.test/');
      expect(link.getAttribute('rel'), theme).toBe(LINK_REL);
      expect(link.getAttribute('target'), theme).toBe('_blank');
      const stats = screen.getByTestId(`${id}-stats`);
      expect(stats.textContent, theme).toBe('4 posts31 followers58 following');
      const order = [name, handle, stats, bio, link];
      for (const [index, part] of order.entries()) {
        const next = order[index + 1];
        if (next !== undefined) expect(precedes(part, next), String(index)).toBe(true);
      }
    }
  });

  it('beside the name where there is room, and under the words on a phone, stand the buttons', () => {
    const id = STATES.userFull.testID;
    const buttons = [`${id}-follow`, `${id}-message`, `${id}-help`, `${id}-more`];
    const rest = [`${id}-stats-followers`, `${id}-stats-following`, `${id}-bio-link`, `${id}-link`];
    expect(reached(draw(STATES.userFull))).toEqual([...buttons, ...rest, `${id}-running`]);
    setViewport(...PHONE);
    // The menu shares the row of the first two; the third has a row of its own under them.
    expect(reached(draw(STATES.userFull))).toEqual([
      ...rest,
      `${id}-running`,
      `${id}-follow`,
      `${id}-message`,
      `${id}-more`,
      `${id}-help`,
    ]);
  });

  it('on a phone the figures stand beside the photo and the name under both', () => {
    setViewport(...PHONE);
    const header = draw(STATES.user);
    const stats = screen.getByTestId(`${STATES.user.testID}-stats`);
    const name = within(header).getByRole('heading');
    expect(precedes(avatarOf(header), stats)).toBe(true);
    expect(precedes(stats, name)).toBe(true);
    const top = header.children[0];
    expect(top?.contains(stats)).toBe(true);
    expect(top?.contains(name)).toBe(false);
    // With no figures the name takes their place, and leaves no gap beside the photo.
    const blocked = draw(STATES.userBlocked);
    expect(blocked.children[0]?.contains(within(blocked).getByRole('heading'))).toBe(true);
  });

  it('on a phone the buttons share the row evenly, and each takes the row at a large text size', () => {
    setViewport(...PHONE);
    const id = STATES.ownProfile.testID;
    const rowOf = (textScale: number): HTMLElement => {
      const header = draw(STATES.ownProfile, { textScale });
      const settings = within(header).getByTestId(`${id}-settings`);
      let row = within(header).getByTestId(`${id}-edit`);
      while (!row.contains(settings)) {
        if (row.parentElement === null) throw new Error('the buttons share no box');
        row = row.parentElement;
      }
      return row;
    };
    expect(rowOf(1).style.flexDirection).toBe('row');
    expect([...rowOf(1).children].map((cell) => (cell as HTMLElement).style.flexGrow)).toEqual([
      '1',
      '1',
    ]);
    expect(rowOf(2).style.flexDirection).not.toBe('row');
  });

  it("a screen's own ids for the counts take the place of the derived ones", () => {
    draw({
      ...STATES.user,
      statPartTestIDs: {
        followers: 'gallery.profile-followers',
        following: 'gallery.profile-following',
      },
    });
    expect(screen.getByTestId('gallery.profile-followers').getAttribute('href')).toBe(
      '/u/renee.castillo/followers',
    );
    expect(screen.getByTestId('gallery.profile-following').getAttribute('href')).toBe(
      '/u/renee.castillo/following',
    );
  });

  it('following says so', () => {
    const following = draw(STATES.userFollowing);
    const button = within(following).getByRole('button', { name: 'Following Renee Castillo' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('blocked keeps only who it is, the notice and Unblock', () => {
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        const header = draw(STATES.userBlocked, { theme });
        const notice = within(header).getByText('You blocked this account.');
        expect(notice.style.fontFamily, theme).toBe(typography.body.style.fontFamily);
        expect(notice.style.color, theme).toBe(written(color[theme].text));
        expect(within(header).getByRole('heading', { level: 1 }).textContent).toBe(
          'Renee Castillo',
        );
        // On a phone the bar over the page holds the handle.
        expect(within(header).queryAllByText('@renee.castillo'), theme).toHaveLength(
          viewport[0] < breakpoints.medium ? 0 : 1,
        );
        // No bio, no link and no counts.
        expect(header.textContent, theme).not.toMatch(/Riverbend|example\.test|followers/);
        expect(reached(header), theme).toEqual([`${STATES.userBlocked.testID}-unblock`]);
      }
    }
    // The sentence stands in for a note and for what the account runs for too.
    const more = draw({
      ...STATES.userFull,
      notice: 'You blocked this account.',
      notes: STATES.ownProfileAvatarPending.notes,
    });
    expect(within(more).queryByText('Photo in review')).toBeNull();
    expect(within(more).queryByTestId(`${STATES.userFull.testID}-running`)).toBeNull();
  });

  it('logged out counts are text', () => {
    const header = draw(STATES.userLoggedOut);
    const stats = screen.getByTestId(`${STATES.userLoggedOut.testID}-stats`);
    expect(stats.textContent).toBe('4 posts31 followers58 following');
    expect(stats.querySelectorAll('a, [role], [tabindex]')).toHaveLength(0);
    // Nothing to press but the two links a person wrote.
    expect(reached(header)).toEqual([
      `${STATES.userLoggedOut.testID}-bio-link`,
      `${STATES.userLoggedOut.testID}-link`,
    ]);
  });

  it('the own profile', () => {
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      const header = draw(STATES.ownProfile);
      expect(avatarOf(header).textContent).toBe('JM');
      expect(within(header).queryAllByText('@jomarsh')).toHaveLength(
        viewport[0] < breakpoints.medium ? 0 : 1,
      );
      expect(within(header).getByText('Alder. Night shift, day questions.')).toBeDefined();
      expect(
        within(header)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Edit profile', 'Settings']);
    }
    // A candidacy stands beside the name on a phone. Elsewhere it stands beside the handle, so that
    // the buttons after the name keep their place when it comes.
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      const tagged = draw(STATES.ownProfileTagged);
      const tag = within(tagged).getByText('Qualified');
      const heading = within(tagged).getByRole('heading');
      const besideName = heading.parentElement?.parentElement;
      expect(precedes(heading, tag)).toBe(true);
      expect(besideName?.style.flexWrap).toBe('wrap');
      const compact = viewport[0] < breakpoints.medium;
      expect(besideName?.contains(tag)).toBe(compact);
      if (!compact) {
        const line = within(tagged).getByText('@jomarsh').parentElement;
        expect(line?.contains(tag)).toBe(true);
        expect(line?.style.flexWrap).toBe('wrap');
        for (const button of within(tagged).getAllByRole('button')) {
          expect(precedes(button, tag)).toBe(true);
        }
      }
    }
  });

  it('the tags of what is in review', () => {
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      const pending = draw(STATES.ownProfileAvatarPending);
      const note = within(pending).getByRole('img', {
        name: "Your new photo is in review. Others can't see it yet.",
      });
      expect(precedes(within(pending).getByText('Alder. Night shift, day questions.'), note)).toBe(
        true,
      );
      expect(note.textContent).toBe('Photo in review');
      const held = draw(STATES.ownProfileBioHeld);
      expect(
        within(held).getByRole('img', { name: "Your bio is in review. Others can't see it yet." })
          .textContent,
      ).toBe('Bio in review');
      // Nothing in review, no tag for it.
      expect(within(draw(STATES.ownProfile)).queryByText(/in review/)).toBeNull();
    }
  });

  it('no name', () => {
    const header = draw(STATES.ownProfileNoName);
    // The handle stands as the heading, once, and gives the disc its initial.
    const heading = within(header).getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('jomarsh');
    expect(within(header).getAllByText(/jomarsh/)).toEqual([heading]);
    const initial = avatarOf(header).querySelector<HTMLElement>('[dir="auto"]');
    expect(initial?.textContent).toBe('j');
    expect(initial?.style.textTransform).toBe('uppercase');
  });

  it('a long name takes two lines, and all it needs with larger text; a bio is never cut', () => {
    const lines = (words: string): unknown => {
      // Plain words are a text's one child; a bio is a text of segments, of which these are one.
      const props = texts.props.find((text) => {
        const children: unknown = text['children'];
        return children === words || (Array.isArray(children) && children.flat().includes(words));
      });
      if (props === undefined) {
        throw new Error(`"${words}" is not drawn`);
      }
      return props['numberOfLines'];
    };
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      for (const [textScale, cut] of [
        [1, 2],
        [1.3, undefined],
      ] as const) {
        texts.props = [];
        const header = draw(STATES.ownProfileLongText, { textScale });
        expect(lines(STATES.ownProfileLongText.name)).toBe(cut);
        expect(lines(STATES.ownProfileLongText.bio)).toBeUndefined();
        expect(lines(STATES.ownProfileLongText.link.domain)).toBeUndefined();
        // The name gives way, so the buttons beside it are never pushed out of the line.
        expect(within(header).getByRole('heading').parentElement?.style.flexShrink).toBe('1');
      }
      draw(STATES.userLongBio);
      expect(screen.getByTestId(`${STATES.userLongBio.testID}-bio`).textContent).toBe(
        STATES.userLongBio.bio,
      );
      expect(screen.getByTestId(`${STATES.userLongBio.testID}-bio-link`).getAttribute('href')).toBe(
        'https://example.test/riverbend',
      );
    }
  });

  it('respects reduced motion', () => {
    // A header never moves; under reduced motion nothing in it does, pressed or not.
    for (const state of STATE_NAMES) {
      const header = draw(ALL[state], { reducedMotion: true }, true);
      for (const part of [header, ...header.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
  });

  it('respects reduced motion when its follow button turns on', () => {
    vi.useFakeTimers();
    try {
      cleanup();
      renderWithProviders(<LiveFollow />, { reducedMotion: true });
      fireEvent.click(screen.getByTestId('probe.follow'));
      expect(screen.getByTestId('probe.follow').textContent).toBe('Following');
      // The done state fades in where it stands, within the fade's time: nothing is scaled.
      const fades: { at: number; opacity: number }[] = [];
      for (let elapsed = STEP_MS; elapsed <= SETTLED_MS; elapsed += STEP_MS) {
        act(() => {
          vi.advanceTimersByTime(STEP_MS);
        });
        const button = screen.getByTestId('probe.follow');
        const faded = button.parentElement?.closest<HTMLElement>('[style*="opacity"]');
        fades.push({
          at: elapsed,
          opacity: faded === null || faded === undefined ? 1 : Number(faded.style.opacity),
        });
        expect(stampScale(button)).toBe(1);
      }
      expect(Math.min(...fades.map((fade) => fade.opacity))).toBeLessThan(1);
      // A frame's slack after the fade's own time.
      const after = fades.filter((fade) => fade.at >= motion.duration.fade + 4 * STEP_MS);
      expect(after.length).toBeGreaterThan(0);
      expect(after.every((fade) => fade.opacity === 1)).toBe(true);
      expect(document.querySelectorAll('[style*="rotate"]')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
