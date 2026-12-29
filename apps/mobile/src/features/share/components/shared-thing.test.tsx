import { createI18n } from '@citizenrun/shared';
import type { SharedThing, TFunction } from '@citizenrun/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { cloneElement } from 'react';
import type { JSX } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fixtureSharePost,
  sharedHeld,
  sharedMoney,
  sharedVote,
} from '@/ui/present/shared-thing.fixtures';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { forgetLoadedCode } from '@/test/on-demand';
import { renderWithProviders, setViewport } from '@/test/render';
import { MediaBoxContext } from '@/ui/components/media-tap-layer';

import { SharedThingBox, usePostSquares, useSharedWords } from './shared-thing';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));
vi.mock('@/lib/on-demand', async (importOriginal) =>
  (await import('@/test/on-demand')).onDemandAnew(await importOriginal()),
);

const POST_ID = '01890000-0000-7000-8000-000000000830';
const t = createI18n().getFixedT('en') as unknown as TFunction;

// The drawings are fetched before the first test, however long a slow machine takes for them; each
// test still starts on a page that has not loaded them.
beforeAll(async () => {
  await import('./shared-look');
});
beforeEach(() => {
  forgetLoadedCode();
  setViewport(430, 932);
});

/** The box of a feed's card, which opens the post and likes on two presses, or of the post's page. */
function Box({
  shared,
  place,
  onOpenThing,
}: {
  shared: SharedThing;
  place: 'feed' | 'page';
  onOpenThing?: (href: string) => void;
}): JSX.Element {
  return (
    <MediaBoxContext
      value={{
        href: place === 'feed' ? `/p/${POST_ID}` : null,
        onDoubleTap: null,
        onOpen: null,
        testID: null,
      }}
    >
      <SharedThingBox
        shared={shared}
        {...(onOpenThing === undefined ? {} : { onOpenThing })}
        testID="box"
      />
    </MediaBoxContext>
  );
}

describe('the squares of a grid of posts', () => {
  function Squares({ posts }: { posts: Parameters<typeof usePostSquares>[0] }): JSX.Element {
    const cells = usePostSquares(posts, t);
    return (
      <>
        {cells.map((cell) => (
          <div
            key={cell.id}
            data-testid={cell.kind}
            title={'altText' in cell ? cell.altText : 'alt' in cell ? cell.alt : cell.text}
          >
            {'canvas' in cell ? cloneElement(cell.canvas, { width: 120 }) : null}
          </div>
        ))}
      </>
    );
  }

  it('a share is its own tile, named by the card, and a photo stays a photo', async () => {
    const share = fixtureSharePost(POST_ID, sharedMoney);
    const photo = fixturePost();
    renderWithProviders(
      <Squares
        posts={[
          { post: share, href: `/p/${share.id}` },
          { post: photo, href: `/p/${photo.id}` },
        ]}
      />,
    );
    const tile = screen.getByTestId('slide');
    expect(tile.title).toBe(`What ${share.author.name ?? ''} shared`);
    expect(screen.getByTestId('photo').title).toContain('Photo');
    await waitFor(() => {
      expect(tile.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 1080 1080');
    });
    expect(tile.title).toContain('$48,200');
    expect(tile.textContent).toContain('By Sep 30, 2026');
  });
});

describe('the card of a share in the box of its post', () => {
  it('opens the thing in a feed and on its own page, and is read as the whole statement', async () => {
    const onOpenThing = vi.fn();
    const { rerender } = renderWithProviders(
      <Box shared={sharedVote} place="feed" onOpenThing={onOpenThing} />,
    );
    const box = await screen.findByTestId('box');
    expect(box.getAttribute('href')).toBe(sharedVote.href);
    const name = box.getAttribute('aria-label');
    expect(name).toContain('Fixture Holder');
    expect(name).toContain('Fixture bridge repair fund');
    // The link holds none of the card's words.
    expect(box.textContent).toBe('');
    fireEvent.click(box);
    expect(onOpenThing).toHaveBeenCalledWith(sharedVote.href);
    rerender(<Box shared={sharedVote} place="page" />);
    expect(screen.getByTestId('box').getAttribute('href')).toBe(sharedVote.href);
  });

  it('a thing with no page leaves the box as it is: a link to the post in a feed, a picture on its page', async () => {
    const gone = { ...sharedHeld, state: 'gone', href: null } satisfies SharedThing;
    const { rerender } = renderWithProviders(<Box shared={gone} place="feed" />);
    expect((await screen.findByTestId('box')).getAttribute('href')).toBe(`/p/${POST_ID}`);
    rerender(<Box shared={gone} place="page" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('No longer');
  });

  it('names the fact that is being checked, and nothing of it', async () => {
    renderWithProviders(<Box shared={sharedHeld} place="page" />);
    const name = (await screen.findByTestId('box')).getAttribute('aria-label') ?? '';
    expect(name).toContain('We are checking this vote record');
    expect(name).not.toContain('SB 12');
  });
});

describe('the words of a share in a message', () => {
  function Row({ shared }: { shared: SharedThing }): JSX.Element | null {
    const row = useSharedWords(true)?.row(shared);
    return row === undefined ? null : (
      <div data-testid="row" title={row.title}>
        {row.leading}
        <p>{row.lines.join(' / ')}</p>
      </div>
    );
  }

  it('what is checked shows whose it is, with initials and none of the fact', async () => {
    renderWithProviders(<Row shared={sharedHeld} />);
    const row = await screen.findByTestId('row');
    expect(row.title).toBe('We are checking this vote record');
    expect(row.textContent).toBe('FHFixture Holder');
  });

  it('what is gone has a plain tile and no name', async () => {
    renderWithProviders(<Row shared={{ ...sharedHeld, state: 'gone', subject: null }} />);
    const row = await screen.findByTestId('row');
    expect(row.title).toContain('No longer');
    expect(row.textContent).toBe('');
  });
});
