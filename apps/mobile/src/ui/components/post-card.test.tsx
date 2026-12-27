import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { heartFilledPath } from '@/ui/icons/heart-filled';
import { motion } from '@/ui/motion';
import { color, fixed, gesture, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { pressOrder } from './__fixtures__/following-link';
import type { ActionRowProps } from './action-row';
import { PostCard } from './post-card';
import type { PostCardProps } from './post-card';
import { GROUND, PREVIEW, STATES } from './post-card.fixtures';

// The router: `push` is recorded, and the link stand-in gives its child the anchor a browser would
// get and follows it after the child's own press, as the router's link does, so a
// case sees the anchor a browser would get. `useRouter` is what a media box with an address and a
// double tap asks for.
const router = vi.hoisted(() => ({ push: vi.fn<(href: string) => void>() }));

vi.mock('expo-router', async () => {
  const { FollowingLink } = await import('./__fixtures__/following-link');
  return { Link: FollowingLink, useRouter: (): { push: (href: string) => void } => router };
});

// The image library draws nothing in jsdom: a picture is a box that says its key.
vi.mock('expo-image', () => {
  const Image = (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] });
  Image.prefetch = (): Promise<boolean> => Promise.resolve(true);
  return { Image };
});

// The gesture library draws nothing in jsdom either.
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: (props: { children: ReactNode }): ReactElement =>
    createElement('div', { 'data-gesture-root': '' }, props.children),
  GestureDetector: (props: { children: ReactNode }): ReactElement =>
    createElement('div', null, props.children),
  ScrollView: (props: { children: ReactNode }): ReactElement =>
    createElement('div', null, props.children),
  useTapGesture: (): object => ({}),
}));

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Neither an icon nor an office tile loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a post card loads no asset');
  },
}));

type StateName = keyof typeof STATES;
type PostActions = Extract<ActionRowProps, { kind: 'post' }>;

const STATE_NAMES = [
  'photo',
  'carousel',
  'square',
  'video',
  'noName',
  'noContext',
  'longCaption',
  'liked',
  'bigCounts',
  'moreTags',
  'noComments',
  'postPage',
  'processing',
  'held',
  'removed',
  'failed',
  'longName',
  'reposted',
  'repostedWithNote',
] as const;

/** The states whose box holds what the author alone sees of a post that is not live. */
const NOT_LIVE = ['processing', 'held', 'removed', 'failed'] as const;

const ALL: Readonly<Record<StateName, PostCardProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const POST_PAGE = '/p/fixture-1';
const CAPTION = 'Knocked on every door on Mill Road today. 61 signatures. I need 85 by Friday.';
const CONTEXT = 'Running for City Council, Ward 3';
const PETITION = 'https://example.test/petition';
/** Three lines of body text, and a caption far longer than that. */
const THREE_LINES = 66;
const WHOLE = 400;

const REPOSTED = 'Reposted by Renee Castillo and 2 others';
const REPOSTED_ONE = 'Reposted by Renee Castillo';
const REPOSTER = 'test_renee_castillo';

afterEach(() => {
  vi.useRealTimers();
  router.push.mockClear();
  pressOrder.length = 0;
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one card, in place of whatever was drawn before. */
function draw(props: PostCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<PostCard {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The actions of a state that has them. */
function actionsOf(state: StateName): PostActions {
  const { actions } = ALL[state];
  if (actions === null) {
    throw new Error(`${state} has no actions`);
  }
  return actions;
}

/** The header row of a card: the row as high as a card's header. */
function headerOf(card: HTMLElement): HTMLElement {
  const header = [...card.children].find(
    (part): part is HTMLElement =>
      part instanceof HTMLElement && part.style.minHeight === `${String(size.cardHeaderMin)}px`,
  );
  if (header === undefined) {
    throw new Error('the card draws no header row');
  }
  return header;
}

/** The header's one link: the avatar and the two lines, to the author. */
function headerLinkOf(card: HTMLElement): HTMLElement {
  const link = headerOf(card).querySelector<HTMLElement>('[role="link"]');
  if (link === null) {
    throw new Error("the card's header is no link");
  }
  return link;
}

/** What a card's header says beside its avatar: the title, then the line under it. */
function wordsOf(card: HTMLElement): string {
  return headerLinkOf(card).firstElementChild?.children[1]?.textContent ?? '';
}

/** The 4:5 box of a card: what holds its media. */
function boxOf(card: HTMLElement): HTMLElement {
  const box = [...card.children].find(
    (part): part is HTMLElement =>
      part instanceof HTMLElement && /aspect-ratio: ?0\.8\b/.test(part.getAttribute('style') ?? ''),
  );
  if (box === undefined) {
    throw new Error('the card draws no 4:5 box');
  }
  return box;
}

/**
 * Tells a box its height, as the page does once it is laid out. jsdom lays nothing out, so the
 * handler the page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(testID: string, height: number): void {
  const box = screen.getByTestId(testID);
  const handler: unknown = Reflect.get(box, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error(`the box ${testID} listens for no layout`);
  }
  act(() => {
    Reflect.apply(handler, box, [{ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } }]);
  });
}

/** Lays a caption out: the cut text at one height and the whole text at another. */
function measureCaption(card: string, cut: number, whole: number): void {
  layOut(`${card}-caption-lines`, cut);
  layOut(`${card}-caption-whole`, whole);
}

/** The large heart, while it is drawn. */
function largeHeart(card: HTMLElement): Element | null {
  return card.querySelector(`path[d="${heartFilledPath}"][fill="${fixed.doubleTapHeartFill}"]`);
}

/** Two presses on the media of a card, 100 ms apart. */
function doubleTap(testID: string): void {
  const media = screen.getByTestId(`${testID}-media`);
  fireEvent.click(media);
  act(() => {
    vi.advanceTimersByTime(100);
  });
  fireEvent.click(media);
}

describe('PostCard', () => {
  // Every state in both themes at both text sizes: a hosted runner draws them about ten times slower.
  it('renders every state', { timeout: 20_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const card = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(card.getAttribute('role'), name).toBe('group');
          expect(card.style.backgroundColor, name).toBe(written(color[theme].surface));
          // The title: the author's name, or the handle of an author with none.
          const title = within(card).getByText(props.author.name ?? `@${props.author.handle}`, {
            selector: 'a *',
          });
          expect(title.style.color, name).toBe(written(color[theme].text));
          expect(parseFloat(title.style.fontSize), name).toBeCloseTo(
            (typography.label.style.fontSize ?? 0) * scale,
          );
          // The box stands on the well, and the age is the last thing in the card.
          expect(boxOf(card).style.backgroundColor, name).toBe(written(color[theme].well));
          expect(screen.getByTestId(`${props.testID}-age-live`).textContent, name).toBe('2 h');
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seventeen states, then the two of a repost', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      expect(props.testID, state).toBe(`gallery.post-card-${kebab(state)}`);
      // A state with actions names its row after itself, so no id repeats on a page.
      if (props.actions !== null) {
        expect(props.actions.testID, state).toBe(`gallery.post-card-${kebab(state)}-actions`);
        expect(props.actions.canRepost, state).toBe(false);
      }
    }
    expect(STATES.photo).toMatchObject({
      context: CONTEXT,
      caption: CAPTION,
      captionLines: 2,
      href: POST_PAGE,
      commentsLabel: 'View all 12 comments',
      ageLabel: '2 h',
      moreTagsLabel: null,
    });
    expect(STATES.photo.author).toMatchObject({ name: 'Dana Okafor', handle: 'dana.okafor' });
    expect(STATES.photo.taggedOffice?.title).toBe('City Council, Ward 3');
    expect(actionsOf('photo')).toMatchObject({ liked: false, likeCount: 48, commentCount: 12 });
    expect(STATES.noName.author.name).toBeNull();
    expect(STATES.noContext.context).toBeNull();
    expect(STATES.longCaption.caption).toHaveLength(600);
    expect(STATES.longCaption.caption).toContain(PETITION);
    expect(actionsOf('liked')).toMatchObject({ liked: true, likeCount: 49 });
    expect(actionsOf('bigCounts')).toMatchObject({ likeCount: 12_400, commentCount: 10_250 });
    expect(STATES.moreTags.moreTagsLabel).toBe('and 2 more tags');
    expect(STATES.noComments.commentsLabel).toBeNull();
    expect(STATES.postPage.href).toBeNull();
    expect('captionLines' in STATES.postPage).toBe(false);
    expect(STATES.postPage.commentsLabel).toBeNull();
    expect(STATES.processing.actions).toBeNull();
    for (const state of ['held', 'removed', 'failed'] as const) {
      expect(STATES[state].actions, state).not.toBeNull();
    }
    expect(STATES.longName.author.name).toHaveLength(60);
    expect(STATES.longName.author.handle).toHaveLength(30);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    const card = draw(STATES.photo);
    expect(card.getAttribute('role')).toBe('group');
    // The author, the menu, the media, the four actions, the office and the comments, in order.
    expect(
      within(card)
        .getByRole('link', { name: `Dana Okafor @dana.okafor · ${CONTEXT}` })
        .getAttribute('href'),
    ).toBe('/u/dana.okafor');
    expect(within(card).getByRole('button', { name: 'More actions' })).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Photo by Dana Okafor' })).toBe(
      screen.getByTestId('gallery.post-card-photo-media'),
    );
    for (const name of ['Like, 48 likes', 'Comments, 12 comments', 'Share']) {
      expect(within(card).getByRole('button', { name }), name).toBeTruthy();
    }
    // The avatar beside the name says nothing of its own.
    expect(within(card).queryByRole('img', { name: 'Dana Okafor' })).toBeNull();
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      expect(props.testID, state).toMatch(TEST_ID);
      expect(draw(props).getAttribute('data-testid'), state).toBe(props.testID);
    }
    draw(STATES.photo);
    for (const part of ['header', 'menu', 'media', 'caption', 'office', 'comments', 'age-live']) {
      expect(screen.getByTestId(`gallery.post-card-photo-${part}`), part).toBeTruthy();
    }
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    const onToggleLike = vi.fn();
    const card = draw(
      { ...STATES.photo, actions: { ...actionsOf('photo'), onToggleLike } },
      { reducedMotion: true },
    );
    doubleTap('gallery.post-card-photo');
    expect(onToggleLike).toHaveBeenCalledTimes(1);
    // The large heart fades where it stands: nothing in the card is scaled, turned or moved.
    expect(largeHeart(card)).not.toBeNull();
    const moved = [...card.querySelectorAll<HTMLElement>('*')]
      .map((part) => part.style.transform)
      .filter((transform) => transform !== '' && transform !== 'scale(1)');
    expect(moved).toEqual([]);
    act(() => {
      vi.advanceTimersByTime(motion.duration.heartHold);
    });
    expect(largeHeart(card)).toBeNull();
  });

  it('the header line', () => {
    const card = draw(STATES.photo);
    // The avatar and the two lines are one link to the author, named by every word it shows.
    const link = screen.getByTestId('gallery.post-card-photo-header');
    expect(link).toBe(headerLinkOf(card));
    expect(link.getAttribute('href')).toBe('/u/dana.okafor');
    expect(link.getAttribute('aria-label')).toBe(`Dana Okafor @dana.okafor · ${CONTEXT}`);
    const title = within(link).getByText('Dana Okafor');
    expect(title.textContent).toBe('Dana Okafor');
    // The menu button stands beside the link, outside it.
    expect(link.contains(screen.getByTestId('gallery.post-card-photo-menu'))).toBe(false);
    // One line under it: the handle in `meta`, then the context, in the secondary color.
    const handle = within(card).getAllByText('@dana.okafor')[0];
    const line = handle?.parentElement;
    expect(line?.textContent).toBe(`@dana.okafor · ${CONTEXT}`);
    expect(line?.style.color).toBe(written(color.light.textSecondary));
    expect(parseFloat(line?.style.fontSize ?? '')).toBe(typography.caption.style.fontSize);
    expect(parseFloat(handle?.style.fontSize ?? '')).toBe(typography.meta.style.fontSize);
    expect(handle?.style.fontFamily).toBe(typography.meta.style.fontFamily);
    // A `sm` avatar before the words.
    const avatar = link.firstElementChild?.firstElementChild;
    expect(avatar instanceof HTMLElement && avatar.style.width).toBe(`${String(size.avatar.sm)}px`);
    // No context: the handle alone.
    const plain = draw(STATES.noContext);
    expect(within(plain).getAllByText('@dana.okafor')[0]?.parentElement?.textContent).toBe(
      '@dana.okafor',
    );
  });

  it('no name, no repeat', () => {
    const card = draw(STATES.noName);
    const link = screen.getByTestId('gallery.post-card-no-name-header');
    expect(link.getAttribute('aria-label')).toBe(`@dana.okafor ${CONTEXT}`);
    expect(within(link).getAllByText('@dana.okafor')).toHaveLength(1);
    // The line under it holds the context alone: the header writes the handle once.
    const context = within(card).getByText(CONTEXT);
    expect(context.textContent).toBe(CONTEXT);
    expect(context.style.color).toBe(written(color.light.textSecondary));
    expect(wordsOf(card)).toBe(`@dana.okafor${CONTEXT}`);
    // With neither a name nor a context the header is the handle alone.
    const bare = draw({ ...STATES.noName, context: null });
    expect(wordsOf(bare)).toBe('@dana.okafor');
    expect(within(bare).queryByText(CONTEXT)).toBeNull();
  });

  it('the caption starts with the handle', () => {
    draw(STATES.photo);
    const caption = screen.getByTestId('gallery.post-card-photo-caption');
    expect(caption.textContent).toBe(`@dana.okafor ${CAPTION}`);
    const handle = caption.firstElementChild;
    expect(handle?.textContent).toBe('@dana.okafor');
    expect(handle instanceof HTMLElement ? parseFloat(handle.style.fontSize) : null).toBe(
      typography.bodyStrong.style.fontSize,
    );
    // The words in `body`, in the text color.
    expect(parseFloat(caption.style.fontSize)).toBe(typography.body.style.fontSize);
    expect(caption.style.color).toBe(written(color.light.text));
    // No caption: no line for one.
    draw({ ...STATES.photo, caption: null });
    expect(screen.queryByTestId('gallery.post-card-photo-caption')).toBeNull();
  });

  it('links in a caption open outside', () => {
    draw(STATES.longCaption);
    measureCaption('gallery.post-card-long-caption', THREE_LINES, WHOLE);
    fireEvent.click(screen.getByTestId('gallery.post-card-long-caption-caption-more'));
    const link = screen.getByRole('link', { name: `${PETITION}, opens in your browser` });
    expect(link).toBe(screen.getByTestId('gallery.post-card-long-caption-caption-link'));
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe(PETITION);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('nofollow ugc noopener noreferrer');
    expect(link.textContent).toBe(PETITION);
  });

  it('more expands the caption', () => {
    draw(STATES.longCaption);
    // Nothing says there is more until the caption is laid out.
    expect(screen.queryByTestId('gallery.post-card-long-caption-caption-more')).toBeNull();
    measureCaption('gallery.post-card-long-caption', THREE_LINES, WHOLE);
    const more = screen.getByRole('button', { name: 'more' });
    expect(more).toBe(screen.getByTestId('gallery.post-card-long-caption-caption-more'));
    fireEvent.click(more);
    // The cut and the word are gone, and so is the copy the caption was measured with.
    expect(screen.queryByTestId('gallery.post-card-long-caption-caption-more')).toBeNull();
    expect(screen.queryByTestId('gallery.post-card-long-caption-caption-whole')).toBeNull();
    expect(screen.getByTestId('gallery.post-card-long-caption-caption').textContent).toBe(
      `@dana.okafor ${STATES.longCaption.caption ?? ''}`,
    );
  });

  it('a short caption has no more', () => {
    draw(STATES.photo);
    measureCaption('gallery.post-card-photo', THREE_LINES, THREE_LINES);
    expect(screen.queryByTestId('gallery.post-card-photo-caption-more')).toBeNull();
    expect(screen.queryByRole('button', { name: 'more' })).toBeNull();
    // On its own page the caption is never cut, and never measured.
    draw(STATES.postPage);
    expect(screen.queryByTestId('gallery.post-card-post-page-caption-whole')).toBeNull();
  });

  it('the tagged office', () => {
    const card = draw(STATES.photo);
    const office = screen.getByTestId('gallery.post-card-photo-office');
    expect(within(card).getByRole('link', { name: 'City Council, Ward 3' })).toBe(office);
    expect(office.getAttribute('href')).toBe('/office/fixture-city-council-ward-3');
    // A small tile before the title, and no line under the row.
    expect(office.querySelector('svg')).not.toBeNull();
    expect(within(card).queryByText('and 2 more tags')).toBeNull();

    // More tags: the row says so under its title.
    const more = draw(STATES.moreTags);
    const row = screen.getByTestId('gallery.post-card-more-tags-office');
    expect(within(row).getByText('and 2 more tags')).toBeTruthy();
    expect(within(more).getAllByText('and 2 more tags')).toHaveLength(1);
    // Tags and no office: one line in the secondary color.
    const tagsOnly = draw({ ...STATES.moreTags, taggedOffice: null });
    expect(screen.queryByTestId('gallery.post-card-more-tags-office')).toBeNull();
    expect(within(tagsOnly).getByText('and 2 more tags').style.color).toBe(
      written(color.light.textSecondary),
    );
    // Neither: no row.
    const none = draw({ ...STATES.photo, taggedOffice: null });
    expect(screen.queryByTestId('gallery.post-card-photo-office')).toBeNull();
    expect(within(none).queryByText('City Council, Ward 3')).toBeNull();
  });

  it('comments and age', () => {
    const card = draw(STATES.photo);
    const comments = screen.getByTestId('gallery.post-card-photo-comments');
    expect(within(card).getByRole('link', { name: 'View all 12 comments' })).toBe(comments);
    expect(comments.getAttribute('href')).toBe(POST_PAGE);
    const age = screen.getByTestId('gallery.post-card-photo-age-live');
    expect(age.textContent).toBe('2 h');
    // One line: the link, a dot, the age, all in the secondary color of `caption`.
    const line = age.parentElement;
    expect(line?.textContent).toBe('View all 12 comments · 2 h');
    expect(line?.contains(comments)).toBe(true);
    // The dot is decoration: a screen reader never stops at it.
    const dot = age.previousElementSibling;
    expect(dot?.textContent).toBe(' · ');
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
    // 18 high, and 44 to press: all of it under the line, for the row over it may end right there.
    // The card's padding and the gap to the next card hold it.
    const reach = comments.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['0px', '-26px']);
    expect(26).toBeLessThanOrEqual(space.cardPadding + space.feedGap);
    for (const part of [within(comments).getByText('View all 12 comments'), age]) {
      expect(part.style.color).toBe(written(color.light.textSecondary));
      expect(parseFloat(part.style.fontSize)).toBe(typography.caption.style.fontSize);
    }

    // On the post's own page there is no link to it: the age alone.
    const page = draw(STATES.postPage);
    expect(screen.queryByTestId('gallery.post-card-post-page-comments')).toBeNull();
    expect(within(page).queryByText(/comments$/)).toBeNull();
    expect(screen.getByTestId('gallery.post-card-post-page-age-live').textContent).toBe('2 h');
    // No comments yet: the age alone.
    draw(STATES.noComments);
    expect(screen.queryByTestId('gallery.post-card-no-comments-comments')).toBeNull();
    // A label with nowhere to go is plain text.
    const plain = draw({ ...STATES.postPage, commentsLabel: 'View all 12 comments' });
    expect(screen.queryByTestId('gallery.post-card-post-page-comments')).toBeNull();
    expect(within(plain).getByText('View all 12 comments').closest('a')).toBeNull();
  });

  it('a double tap likes, never unlikes', () => {
    vi.useFakeTimers();
    const onToggleLike = vi.fn();
    const card = draw({ ...STATES.photo, actions: { ...actionsOf('photo'), onToggleLike } });
    doubleTap('gallery.post-card-photo');
    expect(onToggleLike).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'light' }]);
    expect(largeHeart(card)).not.toBeNull();
    // It opens nothing.
    act(() => {
      vi.advanceTimersByTime(motion.duration.heartHold + gesture.doubleTapMs);
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(largeHeart(card)).toBeNull();

    // Already liked: the heart stamps, and nothing else happens.
    hapticsFake.reset();
    const liked = draw({ ...STATES.liked, actions: { ...actionsOf('liked'), onToggleLike } });
    doubleTap('gallery.post-card-liked');
    expect(onToggleLike).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([]);
    expect(largeHeart(liked)).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(motion.duration.heartHold);
    });
    expect(largeHeart(liked)).toBeNull();
  });

  it('reposted draws the header and no note', () => {
    const card = draw(STATES.reposted);
    const id = 'gallery.post-card-reposted';
    // The line stands above the header: one caption sentence, which goes nowhere here.
    const line = within(card).getByText(REPOSTED);
    expect(card.firstElementChild?.contains(line)).toBe(true);
    expect(card.children[1]).toBe(headerOf(card));
    expect(line.style.color).toBe(written(color.light.textSecondary));
    expect(parseFloat(line.style.fontSize)).toBe(typography.caption.style.fontSize);
    expect(line.closest('[role="link"]')).toBeNull();
    expect(screen.getByTestId(`${id}-repost`).contains(line)).toBe(true);
    // The card under it is the original, unchanged: its author, its caption, its actions.
    expect(headerLinkOf(card).getAttribute('href')).toBe('/u/dana.okafor');
    expect(screen.getByTestId(`${id}-caption`).textContent).toBe(`@dana.okafor ${CAPTION}`);
    expect(screen.getByTestId(`${id}-actions`)).toBeTruthy();
    // A group of reposters shows no note: the meta block starts with the caption.
    expect(screen.queryByTestId(`${id}-note`)).toBeNull();
    const meta = card.lastElementChild;
    expect(meta?.firstElementChild?.contains(screen.getByTestId(`${id}-caption`))).toBe(true);
    // A post that is no repost has no line above its header.
    const plain = draw(STATES.photo);
    expect(plain.firstElementChild).toBe(headerOf(plain));
    expect(within(plain).queryByText(REPOSTED)).toBeNull();
  });

  it("a single reposter's note is the first meta row", () => {
    const card = draw(STATES.repostedWithNote);
    const id = 'gallery.post-card-reposted-with-note';
    // The line names the one reposter and goes to their page.
    const line = screen.getByRole('link', { name: REPOSTED_ONE });
    expect(line.getAttribute('href')).toBe(`/u/${REPOSTER}`);
    expect(card.firstElementChild?.contains(line)).toBe(true);
    // The note reads as a caption does: the reposter's handle in `bodyStrong`, then the words in `body`.
    const note = screen.getByTestId(`${id}-note`);
    expect(note.textContent).toBe(`@${REPOSTER} ${STATES.repostedWithNote.note?.text ?? ''}`);
    const handle = note.firstElementChild;
    expect(handle?.textContent).toBe(`@${REPOSTER}`);
    expect(handle instanceof HTMLElement ? parseFloat(handle.style.fontSize) : null).toBe(
      typography.bodyStrong.style.fontSize,
    );
    expect(parseFloat(note.style.fontSize)).toBe(typography.body.style.fontSize);
    // It comes first in the meta block, before the original's own caption.
    const meta = card.lastElementChild;
    const caption = screen.getByTestId(`${id}-caption`);
    expect(meta?.firstElementChild?.contains(note)).toBe(true);
    expect(note.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(caption.textContent).toBe(`@dana.okafor ${CAPTION}`);
    // A long note is cut as a caption is, and its word draws the rest.
    measureCaption(id, THREE_LINES, THREE_LINES);
    layOut(`${id}-note-lines`, THREE_LINES);
    layOut(`${id}-note-whole`, WHOLE);
    fireEvent.click(screen.getByTestId(`${id}-note-more`));
    expect(screen.queryByTestId(`${id}-note-more`)).toBeNull();
    // Null, the row is left out.
    draw({ ...STATES.repostedWithNote, note: null });
    expect(screen.queryByTestId(`${id}-note`)).toBeNull();
  });

  it('the author link and the box both call onOpen', () => {
    // A box with no double tap is a real link: the callback, then the post's page.
    const { actions: _actions, ...noActions } = STATES.photo;
    draw({
      ...noActions,
      actions: null,
      onOpen: () => {
        pressOrder.push('onOpen');
      },
    });
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-media'));
    expect(pressOrder).toEqual(['onOpen', `follow ${POST_PAGE}`]);
    // The author's header link tells the screen too, then goes to the author.
    pressOrder.length = 0;
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-header'));
    expect(pressOrder).toEqual(['onOpen', 'follow /u/dana.okafor']);

    // In the feed the box waits for a second press: the callback runs once, before the router is asked.
    vi.useFakeTimers();
    pressOrder.length = 0;
    const onOpen = vi.fn();
    draw({ ...STATES.photo, onOpen });
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-media'));
    expect(onOpen).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(gesture.doubleTapMs);
    });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(router.push.mock.calls).toEqual([[POST_PAGE]]);
    expect(onOpen.mock.invocationCallOrder[0]).toBeLessThan(
      router.push.mock.invocationCallOrder[0] ?? 0,
    );
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-header'));
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(pressOrder).toEqual(['follow /u/dana.okafor']);
    // The menu and tagged office do not open the post. View all comments does.
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-menu'));
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-office'));
    expect(onOpen).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-comments'));
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it('uses the author destination independently of the post and comments', () => {
    const onOpen = vi.fn();
    const onOpenAuthor = vi.fn();
    draw({ ...STATES.photo, onOpen, onOpenAuthor });
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-header'));
    expect(onOpenAuthor).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-comments'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('one press opens the post', () => {
    vi.useFakeTimers();
    const onToggleLike = vi.fn();
    draw({ ...STATES.photo, actions: { ...actionsOf('photo'), onToggleLike } });
    fireEvent.click(screen.getByTestId('gallery.post-card-photo-media'));
    act(() => {
      vi.advanceTimersByTime(gesture.doubleTapMs - 1);
    });
    expect(router.push).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(router.push.mock.calls).toEqual([[POST_PAGE]]);
    expect(onToggleLike).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
  });

  it('a state block has no box link', () => {
    for (const state of NOT_LIVE) {
      const card = draw(ALL[state]);
      const box = boxOf(card);
      expect(screen.queryByTestId(`${ALL[state].testID}-media`), state).toBeNull();
      expect(within(box).queryByRole('link'), state).toBeNull();
      // The block says the state in the box.
      expect(screen.getByTestId(`${ALL[state].testID}-state`), state).toBeTruthy();
      expect(box.contains(screen.getByTestId(`${ALL[state].testID}-state`)), state).toBe(true);
    }
  });

  it('a processing card has no action row', () => {
    const card = draw(STATES.processing);
    expect(card.querySelector('[data-testid^="gallery.post-card-processing-actions"]')).toBeNull();
    for (const button of within(card).queryAllByRole('button')) {
      expect(button.getAttribute('aria-label') ?? '').not.toMatch(/^(Like|Comments|Repost|Share)/);
    }
    // The row is absent, never drawn disabled.
    expect(card.querySelector('[aria-disabled="true"]')).toBeNull();
    // The meta block follows the box directly.
    expect(boxOf(card).nextElementSibling).toBe(card.lastElementChild);
    // A post that is live keeps its row between the two.
    const live = draw(STATES.photo);
    expect(boxOf(live).nextElementSibling).toBe(
      screen.getByTestId('gallery.post-card-photo-actions'),
    );
    // Held, removed and failed posts keep theirs.
    for (const state of ['held', 'removed', 'failed'] as const) {
      draw(STATES[state]);
      expect(screen.getByTestId(`gallery.post-card-${state}-actions`), state).toBeTruthy();
    }
  });

  it('the age text is masked in screenshots', () => {
    // A relative age changes as time passes: the id of its text ends in `-live`, and a capture
    // masks every such element.
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const card = draw(props);
      const masked = [...card.querySelectorAll<HTMLElement>('[data-testid$="-live"]')];
      expect(masked, state).toHaveLength(1);
      expect(masked[0]?.getAttribute('data-testid'), state).toBe(`${props.testID}-age-live`);
      expect(masked[0]?.textContent, state).toBe(props.ageLabel);
      // The mask covers the age alone, and no control stands under it.
      expect(masked[0]?.childElementCount, state).toBe(0);
      expect(masked[0]?.closest('a, button, [role="button"]'), state).toBeNull();
    }
  });

  it('null actions draw no action row', () => {
    expect(STATES.processing.actions).toBeNull();
    const card = draw(STATES.processing);
    const id = STATES.processing.testID;
    // No like control under any of the ids a row could give it, and no row at all.
    expect(screen.queryByTestId(`${id}-like`)).toBeNull();
    expect(screen.queryByTestId(`${id}-actions`)).toBeNull();
    expect(screen.queryByTestId(`${id}-actions-like`)).toBeNull();
    expect(card.querySelector('[data-testid$="-like"], [data-testid$="-actions"]')).toBeNull();
    expect(within(card).queryByRole('button', { name: /^Like/ })).toBeNull();
    // Any post whose actions are null draws none, whatever stands in its box.
    const live = draw({ ...STATES.photo, actions: null });
    expect(live.querySelector('[data-testid$="-like"], [data-testid$="-actions"]')).toBeNull();
    // The photo fixture still draws its row, with the like control in it.
    const photo = draw(STATES.photo);
    const row = screen.getByTestId('gallery.post-card-photo-actions');
    expect(photo.contains(row)).toBe(true);
    expect(row.contains(screen.getByTestId('gallery.post-card-photo-actions-like'))).toBe(true);
  });

  it('no bookmark on a post', () => {
    for (const state of STATE_NAMES) {
      const card = draw(ALL[state]);
      expect(within(card).queryByLabelText('Bookmark'), state).toBeNull();
      expect(card.querySelector('[data-testid$="-bookmark"]'), state).toBeNull();
    }
  });

  it('nothing over media', () => {
    const card = draw(STATES.photo);
    const box = boxOf(card);
    // One photo: no counter, no caption, no text of any kind in the box.
    expect(box.textContent).toBe('');
    // The media, and nothing over them while no heart plays.
    expect(box.childElementCount).toBe(1);
    // The box has corners inside the card's own, and no frame and no tint.
    expect(box.style.borderRadius).toBe(`${String(radius.row)}px`);
    expect(box.style.borderWidth).toBe('');
    expect(box.style.opacity).toBe('');
    // The caption is under the box, in the meta block.
    expect(box.contains(screen.getByTestId('gallery.post-card-photo-caption'))).toBe(false);
  });
});
