import { LINK_REL } from '@citizenrun/shared';
import { act, cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { Button } from './button';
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
  'person',
  'personWithPhoto',
  'unclaimed',
  'withTag',
  'longName',
  'withActions',
  'blocked',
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
] as const;

const ALL: Readonly<Record<StateName, ProfileHeaderProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const BIO = 'Bus rider and renter. Running so the council meets when working people can come.';
const CREDIT = 'Fixture Photographer, CC BY 4.0, cropped';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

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

describe('ProfileHeader', () => {
  // One theme and one text size a case: twenty headers four times over is a long case on a slow machine.
  it.each([
    ['renders every state', 'light', 1],
    ['renders every state at large text', 'light', 1.3],
    ['renders every state in the dark', 'dark', 1],
    ['renders every state in the dark at large text', 'dark', 1.3],
  ] as const)('%s', (_case, theme, scale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const header = draw(fixture, { theme, textScale: scale });
      const name = `${state} ${theme} ${String(scale)}`;
      // The round avatar of 80, then the words 16 from it.
      const avatar = avatarOf(header);
      expect(avatar.style.width, name).toBe(`${String(size.avatar.xl)}px`);
      expect(avatar.style.height, name).toBe(`${String(size.avatar.xl)}px`);
      const row = header.firstElementChild;
      expect(row instanceof HTMLElement ? row.style.columnGap : '', name).toBe(
        `${String(space.x4)}px`,
      );
      // The name in the heading role, at full contrast, wrapping as far as it needs.
      const title = within(header).getByRole('heading');
      expect(title.textContent, name).toBe(fixture.name ?? fixture.handle);
      expect(title.style.fontFamily, name).toBe(typography.heading.style.fontFamily);
      expect(parseFloat(title.style.fontSize), name).toBeCloseTo(
        (typography.heading.style.fontSize ?? 0) * scale,
      );
      expect(title.style.color, name).toBe(written(color[theme].text));
      expect(window.getComputedStyle(title).webkitLineClamp, name).not.toBe('1');
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the twenty states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.person).toMatchObject({
      image: null,
      name: 'Carol Wynn',
      handle: null,
      tag: null,
      lines: ['County Treasurer · Fixture Wren County, ZZ'],
      bio: null,
      link: null,
      photoCredit: null,
      stats: [],
      actions: [],
      notice: null,
    });
    expect(STATES.personWithPhoto.image).not.toBeNull();
    expect(STATES.personWithPhoto.photoCredit).toBe(CREDIT);
    expect(STATES.unclaimed.lines).toContain('Created from public filings');
    expect(STATES.unclaimed.handle).toBeNull();
    expect(STATES.withTag.tag).not.toBeNull();
    expect(STATES.longName.name).toBe('Fixture Maria Guadalupe Hernandez Castellanos de la Fuente');
    expect(STATES.withActions.actions).toHaveLength(1);
    expect(STATES.blocked.notice).toBe('You blocked this account.');
    expect(STATES.ownProfile).toMatchObject({
      image: null,
      name: 'Jo Marsh',
      handle: 'jomarsh',
      bio: 'Alder. Night shift, day questions.',
      stats: [],
      notice: null,
    });
    expect(STATES.ownProfile.actions).toHaveLength(1);
    expect(STATES.ownProfileWithPhoto.image).not.toBeNull();
    expect(STATES.ownProfileNoName.name).toBeNull();
    expect(STATES.ownProfileAvatarPending.note).toBe('Your new photo is being checked.');
    expect(STATES.ownProfileBioHeld.note).toBe(
      'Your bio is being reviewed. Only you can see it for now.',
    );
    expect(STATES.ownProfileLongText.name).toHaveLength(50);
    expect(STATES.ownProfileLongText.bio).toHaveLength(160);
    expect(STATES.user).toMatchObject({
      image: null,
      name: 'Renee Castillo',
      handle: 'renee.castillo',
      bio: 'Riverbend. Water board meetings, every one. https://example.test/riverbend',
      link: { domain: 'example.test' },
      notice: null,
    });
    expect(STATES.user.stats.map((stat) => stat.text)).toEqual([
      '4 posts',
      '31 followers',
      '58 following',
    ]);
    expect(STATES.user.actions).toHaveLength(1);
    expect(STATES.userFollowing.actions).toHaveLength(1);
    expect(STATES.userNoName.name).toBeNull();
    expect(STATES.userLoggedOut.actions).toHaveLength(0);
    expect(STATES.userLoggedOut.stats.some((stat) => 'href' in stat)).toBe(false);
    expect(STATES.userBlocked.notice).toBe('You blocked this account.');
    expect(STATES.userBlocked.actions).toHaveLength(1);
    expect(STATES.userLongBio.bio).toHaveLength(160);
    expect(STATES.userWithPhoto.image).not.toBeNull();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const header = draw(fixture);
      // One heading, the name: the page's first where the app bar shows the handle instead.
      const headings = within(header).getAllByRole('heading');
      expect(headings, state).toHaveLength(1);
      expect(headings[0]?.textContent, state).toBe(fixture.name ?? fixture.handle);
      expect(headings[0]?.getAttribute('aria-level'), state).toBe(
        fixture.handle === null ? '2' : '1',
      );
      // The avatar adds nothing: the name is printed beside it.
      expect(header.querySelectorAll('[role="img"]'), state).toHaveLength(0);
      expect(avatarOf(header).closest('[aria-hidden="true"]'), state).not.toBeNull();
    }
    // The link is named by its domain, and says it leaves the app.
    const withLink = draw(STATES.withActions);
    const link = within(withLink).getByRole('link');
    expect(link.getAttribute('aria-label')).toContain('okafor.example');
    expect(link.getAttribute('href')).toBe('https://okafor.example/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.textContent).toBe('okafor.example');
    // An action keeps the name it came with.
    expect(within(withLink).getByRole('button', { name: 'Follow Dana Okafor' })).toBeDefined();
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const header = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(fixture.testID, state).toMatch(/^gallery\.profile-header-/);
      expect(header.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll('[role="button"], [role="link"], a')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    // The link's id follows the header's.
    const header = draw(STATES.withActions);
    expect(within(header).getByRole('link').getAttribute('data-testid')).toBe(
      'gallery.profile-header-with-actions-link',
    );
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

  it('the people form', () => {
    const header = draw(STATES.person);
    // The avatar, the name as a level 2 heading and the line: the app bar holds the name.
    expect(avatarOf(header).textContent).toBe('CW');
    const name = within(header).getByRole('heading', { level: 2, name: 'Carol Wynn' });
    const line = within(header).getByText('County Treasurer · Fixture Wren County, ZZ');
    expect(line.style.fontFamily).toBe(typography.caption.style.fontFamily);
    expect(line.style.color).toBe(written(color.light.textSecondary));
    expect(precedes(avatarOf(header), name)).toBe(true);
    expect(precedes(name, line)).toBe(true);
    // No handle, no stats row, nothing to press.
    expect(header.querySelector('[style*="PlusJakartaSans-SemiBold"]')).toBeNull();
    expect(header.querySelectorAll('[role="button"], [role="link"], a')).toHaveLength(0);
    expect(header.children).toHaveLength(1);

    // Counts a caller passes are drawn as the row of counts, under the lines.
    const counted = draw({
      ...STATES.person,
      stats: [{ id: 'followers', text: '31 followers', href: '/dev/gallery' }],
    });
    const count = within(counted).getByRole('link', { name: '31 followers' });
    expect(count.getAttribute('href')).toBe('/dev/gallery');
    expect(
      precedes(within(counted).getByText('County Treasurer · Fixture Wren County, ZZ'), count),
    ).toBe(true);
    expect(counted.querySelectorAll('a')).toHaveLength(1);

    // An account: the handle in meta under the name, the bio at full contrast, then the action
    // under the row.
    const account = draw(STATES.withActions);
    const handle = within(account).getByText('@dana_okafor');
    expect(handle.style.fontFamily).toBe('PlusJakartaSans-SemiBold');
    expect(handle.style.color).toBe(written(color.light.textSecondary));
    expect(precedes(within(account).getByRole('heading', { level: 1 }), handle)).toBe(true);
    const bio = within(account).getByText(BIO);
    expect(bio.style.fontFamily).toBe(typography.caption.style.fontFamily);
    expect(bio.style.color).toBe(written(color.light.text));
    expect(precedes(bio, within(account).getByRole('link'))).toBe(true);
    const actions = account.children[1];
    expect(account.children).toHaveLength(2);
    expect(actions instanceof HTMLElement ? actions.style.marginTop : '').toBe(
      `${String(space.x3)}px`,
    );
    expect(actions instanceof HTMLElement ? actions.style.flexWrap : '').toBe('wrap');
    expect(actions instanceof HTMLElement ? actions.style.columnGap : '').toBe(
      `${String(space.x2)}px`,
    );
    expect(actions?.contains(within(account).getByRole('button'))).toBe(true);

    // A tag stands beside the name, on the name's line while there is room.
    const tagged = draw(STATES.withTag);
    const tag = within(tagged).getByText('Independent');
    const heading = within(tagged).getByRole('heading');
    expect(precedes(heading, tag)).toBe(true);
    expect(heading.parentElement?.parentElement?.contains(tag)).toBe(true);
    expect(heading.parentElement?.parentElement?.style.flexWrap).toBe('wrap');
    expect(heading.parentElement?.parentElement?.style.columnGap).toBe(`${String(space.x2)}px`);
  });

  it('credit under the photo', () => {
    const header = draw(STATES.personWithPhoto);
    const avatar = avatarOf(header);
    const credit = within(header).getByText(CREDIT);
    // In meta, after the avatar, in the avatar's own column: under the photo, never over it.
    expect(credit.style.fontFamily).toBe('PlusJakartaSans-SemiBold');
    expect(precedes(avatar, credit)).toBe(true);
    const column = credit.closest<HTMLElement>(`[style*="width: ${String(size.avatar.xl)}px"]`);
    expect(column?.contains(avatar)).toBe(true);
    expect(avatar.contains(credit)).toBe(false);
    expect(column?.contains(within(header).getByRole('heading'))).toBe(false);
    // No credit, no line for one.
    expect(within(draw(STATES.person)).queryByText(CREDIT)).toBeNull();
  });

  it('the credit column keeps a hairline over its widest word, so no word loses its last mark', () => {
    const header = draw(STATES.personWithPhoto);
    // jsdom lays nothing out, so each layout handler the page keeps on an element is called directly:
    // https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
    const layOut = (element: Element, width: number): void => {
      const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
      if (typeof handler !== 'function') throw new Error('the element listens for no layout');
      act(() => {
        Reflect.apply(handler, element, [
          { nativeEvent: { layout: { x: 0, y: 0, width, height: 0 } } },
        ]);
      });
    };
    const column = within(header).getByText(CREDIT).closest<HTMLElement>('[style*="width"]');
    if (column === null) throw new Error('the credit stands in no column');
    layOut(column, size.avatar.xl);
    // "Photographer," is reported at the photo's own width, though it is a fraction wider.
    const word = [...header.querySelectorAll('[aria-hidden="true"] *')].find(
      (element) => element.children.length === 0 && element.textContent === 'Photographer,',
    );
    const run = word?.parentElement;
    if (run === null || run === undefined) throw new Error('the word is not measured');
    layOut(run, size.avatar.xl);
    expect(column.style.width).toBe(`${String(size.avatar.xl + rule.hairline)}px`);
  });

  it('blocked replaces the rest', () => {
    const header = draw({ ...STATES.blocked, photoCredit: CREDIT });
    // The name, the handle and the sentence, in body.
    expect(within(header).getByRole('heading', { level: 1, name: 'Dana Okafor' })).toBeDefined();
    expect(within(header).getByText('@dana_okafor')).toBeDefined();
    const notice = within(header).getByText('You blocked this account.');
    expect(notice.style.fontFamily).toBe(typography.body.style.fontFamily);
    expect(parseFloat(notice.style.fontSize)).toBe(typography.body.style.fontSize);
    // No line, bio, link or photo credit, and no action.
    expect(within(header).queryByText('Running for Fixture Alder City Council')).toBeNull();
    expect(within(header).queryByText(BIO)).toBeNull();
    expect(within(header).queryByText('okafor.example')).toBeNull();
    expect(within(header).queryByText(CREDIT)).toBeNull();
    expect(header.querySelectorAll('[role="button"], [role="link"], a')).toHaveLength(0);
    expect(header.children).toHaveLength(1);

    // The one way back stays: an action a screen passes is still drawn under the sentence (C-ProfileHeader).
    const withWayBack = draw({
      ...STATES.blocked,
      actions: [
        <Button
          key="unblock"
          variant="secondary"
          label="Unblock"
          onPress={() => undefined}
          testID="probe.unblock"
        />,
      ],
    });
    const unblock = within(withWayBack).getByRole('button', { name: 'Unblock' });
    expect(precedes(within(withWayBack).getByText('You blocked this account.'), unblock)).toBe(
      true,
    );
    expect(within(withWayBack).queryByText(BIO)).toBeNull();
  });

  it('the own profile', () => {
    for (const theme of ['light', 'dark'] as const) {
      const header = draw(STATES.ownProfile, { theme });
      // The name is the page's first heading: the app bar shows the handle.
      const name = within(header).getByRole('heading', { level: 1, name: 'Jo Marsh' });
      expect(avatarOf(header).textContent, theme).toBe('JM');
      expect(avatarOf(header).style.width, theme).toBe(`${String(size.avatar.xl)}px`);
      const handle = within(header).getByText('@jomarsh');
      expect(handle.style.color, theme).toBe(written(color[theme].textSecondary));
      expect(precedes(name, handle), theme).toBe(true);
      const bio = within(header).getByText('Alder. Night shift, day questions.');
      expect(bio.style.fontFamily, theme).toBe(typography.caption.style.fontFamily);
      expect(bio.style.color, theme).toBe(written(color[theme].text));
      // One action, to edit the profile; the way into settings is the app bar's, not the header's.
      const buttons = within(header).getAllByRole('button');
      expect(buttons, theme).toHaveLength(1);
      expect(buttons[0]?.getAttribute('aria-label') ?? buttons[0]?.textContent, theme).toBe(
        'Edit profile',
      );
      expect(buttons[0]?.getAttribute('data-testid'), theme).toBe(
        'gallery.profile-header-own-profile-edit',
      );
      expect(within(header).queryByRole('button', { name: /settings/i }), theme).toBeNull();
      expect(within(header).queryByRole('link'), theme).toBeNull();
      // No row of counts, and no room kept for one: the words, then the action.
      expect(header.children, theme).toHaveLength(2);
      expect(header.textContent, theme).toBe(
        'JMJo Marsh@jomarshAlder. Night shift, day questions.Edit profile',
      );
    }
    // Counts a caller passes are drawn under the bio, and one that is pressed is a button.
    const counted = draw({
      ...STATES.ownProfile,
      stats: [{ id: 'followers', text: '31 followers', onPress: () => undefined }],
    });
    const count = within(counted).getByRole('button', { name: '31 followers' });
    expect(precedes(within(counted).getByText('Alder. Night shift, day questions.'), count)).toBe(
      true,
    );
    expect(precedes(count, within(counted).getByRole('button', { name: 'Edit profile' }))).toBe(
      true,
    );
    expect(within(counted).getAllByRole('button')).toHaveLength(2);
  });

  it('the note', () => {
    for (const theme of ['light', 'dark'] as const) {
      const pending = draw(STATES.ownProfileAvatarPending, { theme });
      const bio = within(pending).getByText('Alder. Night shift, day questions.');
      const note = within(pending).getByText('Your new photo is being checked.');
      // One secondary caption line, right after the bio and 4 from it.
      expect(precedes(bio, note), theme).toBe(true);
      const bioBlock = [...(note.parentElement?.children ?? [])].find((part) => part.contains(bio));
      expect(bioBlock?.nextElementSibling, theme).toBe(note);
      expect(note.style.fontFamily, theme).toBe(typography.caption.style.fontFamily);
      expect(note.style.color, theme).toBe(written(color[theme].textSecondary));
      expect(note.parentElement?.style.rowGap, theme).toBe(`${String(space.x1)}px`);
    }
    const held = draw(STATES.ownProfileBioHeld);
    expect(
      within(held).getByText('Your bio is being reviewed. Only you can see it for now.'),
    ).toBeDefined();

    // With no bio the note follows the lines, and comes before the link.
    const noBio = draw({
      ...STATES.withActions,
      bio: null,
      note: 'Your bio is being reviewed. Only you can see it for now.',
    });
    const line = within(noBio).getByText('Running for Fixture Alder City Council');
    const note = within(noBio).getByText(
      'Your bio is being reviewed. Only you can see it for now.',
    );
    expect(precedes(line, note)).toBe(true);
    expect(precedes(note, within(noBio).getByRole('link'))).toBe(true);

    // A note is the owner's: the sentence of a blocked account stands in for it too.
    const blocked = draw({ ...STATES.blocked, note: 'Your new photo is being checked.' });
    expect(within(blocked).queryByText('Your new photo is being checked.')).toBeNull();
    // No note, no line for one.
    expect(within(draw(STATES.ownProfile)).queryByText(/being checked/)).toBeNull();
  });

  it('no name', () => {
    const header = draw(STATES.ownProfileNoName);
    // The handle stands as the heading, once, and gives the disc its initial.
    const heading = within(header).getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('jomarsh');
    expect(within(header).getAllByText('jomarsh')).toEqual([heading]);
    // The disc holds the handle's first character, and the type role draws it as a capital: "J".
    const initial = avatarOf(header).querySelector<HTMLElement>('[dir="auto"]');
    expect(initial?.textContent).toBe('j');
    expect(initial?.style.textTransform).toBe('uppercase');
  });

  it('long text wraps', () => {
    texts.props = [];
    const header = draw(STATES.ownProfileLongText, { textScale: 1.3 });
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
    // The name, the bio and the link take as many lines as they need.
    expect(lines(STATES.ownProfileLongText.name)).toBeUndefined();
    expect(lines(STATES.ownProfileLongText.bio)).toBeUndefined();
    expect(lines(STATES.ownProfileLongText.link.domain)).toBeUndefined();
    expect(within(header).getByText(STATES.ownProfileLongText.bio)).toBeDefined();
    // The words keep the room beside the photo and may shrink to it, so nothing runs off the edge.
    const words = within(header).getByRole('heading').closest<HTMLElement>('[style*="min-width"]');
    expect(words?.style.minWidth).toBe('0px');
    expect(words?.style.flexGrow).toBe('1');
  });

  it('a user header', () => {
    for (const theme of ['light', 'dark'] as const) {
      const header = draw(STATES.user, { theme });
      const name = within(header).getByRole('heading', { level: 1, name: 'Renee Castillo' });
      // The handle as it is written, in meta, quiet, under the name.
      const handle = within(header).getByText('@renee.castillo');
      expect(handle.style.fontFamily, theme).toBe(typography.meta.style.fontFamily);
      expect(handle.style.color, theme).toBe(written(color[theme].textSecondary));
      expect(precedes(name, handle), theme).toBe(true);
      expect(within(header).queryByText('renee.castillo'), theme).toBeNull();
      // The bio in caption at full contrast, and the address in it a link a person wrote.
      const bio = screen.getByTestId('gallery.profile-header-user-bio');
      expect(bio.style.fontFamily, theme).toBe(typography.caption.style.fontFamily);
      expect(bio.style.color, theme).toBe(written(color[theme].text));
      expect(bio.textContent, theme).toBe(STATES.user.bio);
      const inBio = screen.getByTestId('gallery.profile-header-user-bio-link');
      expect(bio.contains(inBio), theme).toBe(true);
      expect(inBio.tagName, theme).toBe('A');
      expect(inBio.getAttribute('href'), theme).toBe('https://example.test/riverbend');
      expect(inBio.getAttribute('rel'), theme).toBe(LINK_REL);
      expect(inBio.getAttribute('target'), theme).toBe('_blank');
      // The account's own link shows its domain, and says the same of itself.
      const link = screen.getByTestId('gallery.profile-header-user-link');
      expect(link.tagName, theme).toBe('A');
      expect(link.textContent, theme).toBe('example.test');
      expect(link.getAttribute('href'), theme).toBe('https://example.test/');
      expect(link.getAttribute('rel'), theme).toBe(LINK_REL);
      expect(link.getAttribute('target'), theme).toBe('_blank');
      expect(link.style.textDecorationLine, theme).toBe('underline');
      expect(precedes(bio, link), theme).toBe(true);
      // Three counts in one row, after the link: the posts as text, the other two as links.
      const stats = screen.getByTestId('gallery.profile-header-user-stats');
      expect(stats.textContent, theme).toBe('4 posts·31 followers·58 following');
      expect(precedes(link, stats), theme).toBe(true);
      const counts = within(stats).getAllByRole('link');
      expect(
        counts.map((count) => count.getAttribute('href')),
        theme,
      ).toEqual(['/u/renee.castillo/followers', '/u/renee.castillo/following']);
      expect(
        counts.map((count) => count.getAttribute('data-testid')),
        theme,
      ).toEqual([
        'gallery.profile-header-user-stats-followers',
        'gallery.profile-header-user-stats-following',
      ]);
      // The one action, under the words.
      const follow = within(header).getByRole('button', { name: 'Follow Renee Castillo' });
      expect(within(header).getAllByRole('button'), theme).toEqual([follow]);
      expect(precedes(stats, follow), theme).toBe(true);
      expect(header.children[1]?.contains(follow), theme).toBe(true);
    }

    // A screen's own ids for the counts take the place of the derived ones.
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

    // Following: the same header, and the button says so.
    const following = draw(STATES.userFollowing);
    expect(within(following).getByRole('button').getAttribute('aria-pressed')).toBe('true');
    // With no name the handle stands as the heading, once.
    const noName = draw(STATES.userNoName);
    expect(within(noName).getByRole('heading', { level: 1 }).textContent).toBe('renee.castillo');
    expect(within(noName).queryByText('@renee.castillo')).toBeNull();
  });

  it('blocked keeps only the notice and Unblock', () => {
    for (const theme of ['light', 'dark'] as const) {
      const header = draw(STATES.userBlocked, { theme });
      // The name, the handle and the sentence under them, in body.
      const name = within(header).getByRole('heading', { level: 1, name: 'Renee Castillo' });
      const handle = within(header).getByText('@renee.castillo');
      const notice = within(header).getByText('You blocked this account.');
      expect(notice.style.fontFamily, theme).toBe(typography.body.style.fontFamily);
      expect(notice.style.color, theme).toBe(written(color[theme].text));
      expect(precedes(name, handle), theme).toBe(true);
      expect(precedes(handle, notice), theme).toBe(true);
      // No bio, no link and no counts.
      expect(screen.queryByTestId('gallery.profile-header-user-blocked-bio'), theme).toBeNull();
      expect(screen.queryByTestId('gallery.profile-header-user-blocked-link'), theme).toBeNull();
      expect(screen.queryByTestId('gallery.profile-header-user-blocked-stats'), theme).toBeNull();
      expect(within(header).queryByText(/Riverbend/), theme).toBeNull();
      expect(within(header).queryByText('example.test'), theme).toBeNull();
      expect(within(header).queryByText('31 followers'), theme).toBeNull();
      expect(header.querySelectorAll('a, [role="link"]'), theme).toHaveLength(0);
      // One button, the way back, under the sentence.
      const buttons = within(header).getAllByRole('button');
      expect(buttons, theme).toHaveLength(1);
      expect(buttons[0]?.getAttribute('aria-label') ?? buttons[0]?.textContent, theme).toBe(
        'Unblock',
      );
      expect(buttons[0] === undefined ? false : precedes(notice, buttons[0]), theme).toBe(true);
    }
  });

  it('logged out counts are text', () => {
    const header = draw(STATES.userLoggedOut);
    const stats = screen.getByTestId('gallery.profile-header-user-logged-out-stats');
    // The counts are read, and none is a link or a button.
    expect(stats.textContent).toBe('4 posts·31 followers·58 following');
    expect(within(stats).queryAllByRole('link')).toHaveLength(0);
    expect(within(stats).queryAllByRole('button')).toHaveLength(0);
    expect(stats.querySelectorAll('a, [tabindex]')).toHaveLength(0);
    // Nothing to press but the two links a person wrote, and no row of actions.
    expect(within(header).queryAllByRole('button')).toHaveLength(0);
    expect(header.querySelectorAll('a')).toHaveLength(2);
    expect(header.children).toHaveLength(1);
  });

  it('a long bio wraps and keeps its link', () => {
    for (const scale of [1, 1.3]) {
      draw(STATES.userLongBio, { textScale: scale });
      const bio = screen.getByTestId('gallery.profile-header-user-long-bio-bio');
      expect(bio.textContent, String(scale)).toBe(STATES.userLongBio.bio);
      // Never cut: no line clamp and no ellipsis.
      const style = window.getComputedStyle(bio);
      expect(style.webkitLineClamp, String(scale)).toBeFalsy();
      expect(style.textOverflow, String(scale)).not.toBe('ellipsis');
      expect(
        screen.getByTestId('gallery.profile-header-user-long-bio-bio-link').getAttribute('href'),
        String(scale),
      ).toBe('https://example.test/riverbend');
    }
  });
});
