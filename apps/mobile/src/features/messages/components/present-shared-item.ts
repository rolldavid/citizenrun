import type { PostView, SharedItem, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';
import type { ReactElement } from 'react';

import type { SharedWords } from '@/features/share';
import { sharedOf } from '@/lib/shared-of';
import type { Href } from '@/lib/view-models/common.types';
import { Avatar } from '@/ui/components/avatar';
import { Icon } from '@/ui/components/icon';
import { SharedItemThumb } from '@/ui/components/shared-item-card';
import type { SharedItemCardProps } from '@/ui/components/shared-item-card';
import { presentRowCard } from '@/ui/present/present-row-card';

import type { SharedPageRef } from '../view-models/thread.types';

/** A handle as it is written. */
const AT = '@';

const TEST_ID = 'messages.shared';

type Picture = { key: string; url: string } | null;

/** The round picture a card of a person or an account leads with; the name is printed beside it. */
function avatar(image: Picture, name: string | null, handle: string | null): ReactElement {
  return createElement(Avatar, {
    size: 'md',
    image: image === null ? null : { key: image.key, url: image.url },
    name,
    handle,
    decorative: true,
  });
}

/** An item that is gone: one sentence, and nothing to open. The card draws no leading for it. */
function unavailable(kind: SharedItemCardProps['kind'], t: TFunction): SharedItemCardProps {
  return {
    kind,
    leading: avatar(null, null, null),
    title: '',
    lines: [],
    href: null,
    unavailableText: t('messages:shared.unavailable'),
    testID: TEST_ID,
  };
}

/**
 * An item of a type this version does not know, which a newer server may send: one calm sentence, as
 * for an item that is gone, and never an error that takes the thread with it.
 */
function unknownItem(_item: never, t: TFunction): SharedItemCardProps {
  return { ...unavailable('post', t), unavailableText: t('share:unknownItem') };
}

/**
 * What a shared post leads with: the square crop of its first photo, or of its video's poster,
 * named by who posted it; its author's avatar for a post with no finished media.
 */
function postLeading(post: PostView, t: TFunction): ReactElement {
  const { author } = post;
  const first = post.media[0];
  if (first === undefined) {
    return avatar(author.avatar, author.name, author.handle);
  }
  const { display } = first;
  const picture = display.thumb ?? (first.kind === 'video' ? display.poster : null) ?? display;
  return createElement(SharedItemThumb, {
    image: { key: picture.key, url: picture.url, blurhash: display.blurhash },
    alt: t('messages:photo.alt', { name: author.name ?? author.handle }),
  });
}

/** The lines a card has under its title. */
const LINES = 3;

/**
 * A post that shares a thing: the thing's own words and picture, and who shared it where a line is
 * left for that. The lines that make the words true always come first.
 */
function sharedPost(
  post: PostView,
  words: SharedWords,
  t: TFunction,
): Pick<SharedItemCardProps, 'kind' | 'leading' | 'title' | 'lines'> | null {
  const thing = sharedOf(post);
  if (thing === null) return null;
  const { title, lines, leading } = words.row(thing);
  const by = t('share:by', { handle: post.author.handle });
  return {
    // Its lines are facts, which are never cut as a caption is.
    kind: thing.type === 'office' || thing.type === 'result' ? 'office' : 'person',
    title,
    lines: lines.length < LINES ? [...lines, by] : lines,
    leading,
  };
}

function whatPageIs({ kind, slug }: SharedPageRef, t: TFunction): string {
  switch (kind) {
    case 'office':
      return t('messages:sharedPage.office');
    case 'person':
      return t('messages:sharedPage.person');
    case 'user':
      // An account is known by its handle, whatever the sender calls it.
      return slug === null ? t('messages:sharedPage.user') : AT + slug;
  }
}

/** What stands on the card of a page: its name over what it is, or what it is alone. */
function sharedPageWords(
  page: SharedPageRef,
  t: TFunction,
): Pick<SharedItemCardProps, 'title' | 'lines'> {
  const { title } = page;
  const what = whatPageIs(page, t);
  return title === null
    ? { title: what, lines: [t('messages:sharedPage.open')] }
    : { title, lines: [what] };
}

/**
 * The card of a page in a private chat. Its name came with the message, from the sender's device: asking
 * the server for the page would tell it what was shared.
 */
export function presentSharedPage(
  page: SharedPageRef,
  href: Href | null,
  t: TFunction,
): SharedItemCardProps {
  return {
    kind: page.kind,
    leading: createElement(Icon, { name: 'link' }),
    ...sharedPageWords(page, t),
    href,
    testID: TEST_ID,
  };
}

/**
 * C-SharedItemCard's props for an item shared in a message: an office as its row card, a post by
 * its picture, its author's handle and the first line of its caption, a post that shares a thing by
 * the thing's words once `words` has them, a person or an account by
 * its avatar and name. `href` is where the card leads, null when it leads nowhere. An item that is
 * no longer available, or of a type this version does not know, is one sentence.
 */
export function presentSharedItem(
  shared: SharedItem,
  href: Href | null,
  t: TFunction,
  ctx: { locale: string; now: Date },
  words: SharedWords | null = null,
): SharedItemCardProps {
  switch (shared.type) {
    case 'office': {
      const { office } = shared;
      if (office === null) return unavailable('office', t);
      // Its deadline is the date, never a bare day count.
      return { ...presentRowCard(office, t, ctx), href, testID: TEST_ID };
    }
    case 'post': {
      const { post } = shared;
      if (post === null) return unavailable('post', t);
      const firstLine = (post.caption ?? '').split('\n')[0]?.trim() ?? '';
      return {
        kind: 'post',
        leading: postLeading(post, t),
        title: AT + post.author.handle,
        lines: firstLine === '' ? [] : [firstLine],
        ...(words === null ? null : sharedPost(post, words, t)),
        href,
        testID: TEST_ID,
      };
    }
    case 'person': {
      const { person } = shared;
      if (person === null) return unavailable('person', t);
      return {
        kind: 'person',
        leading: avatar(person.photo, person.name, null),
        title: person.name,
        lines: [],
        href,
        testID: TEST_ID,
      };
    }
    case 'user': {
      const { user } = shared;
      if (user === null) return unavailable('user', t);
      const written = AT + user.handle;
      return {
        kind: 'user',
        leading: avatar(user.avatar, user.name, user.handle),
        title: user.name ?? written,
        lines: user.name === null ? [] : [written],
        href,
        testID: TEST_ID,
      };
    }
    default:
      return unknownItem(shared, t);
  }
}
