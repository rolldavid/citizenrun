import type { PostView, PublicPageData } from '@citizenrun/shared';
import { act, render, waitFor } from '@testing-library/react';
import { Suspense, lazy, useEffect } from 'react';
import type { JSX } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { linksFake } from '@/test/platform/links';

import { usePostPageAnswer } from './use-post-page-answer';
import type { PostPage } from './use-post-page-answer';

// The hook hands the page data on without reading its body, so the post is a stand-in.
const POST_PAGE: PublicPageData = {
  v: 1,
  route: 'post',
  params: { id: 'post-1' },
  mode: 'initial',
  data: { id: 'post-1' } as unknown as PostView,
};

/** What each drawn probe held, in the order they were drawn; a render thrown away adds nothing. */
let seen: (PostPage | null)[] = [];

function Probe({ id }: { id: string }): null {
  const page = usePostPageAnswer(id);
  useEffect(() => {
    seen.push(page);
  }, [page]);
  return null;
}

/** A part beside the probe whose code is still loading on the first try, and the way to let it arrive. */
function lazyPart(): { Part: () => JSX.Element; arrive: () => void } {
  let arrive: () => void = () => undefined;
  const code = new Promise<{ default: () => null }>((resolve) => {
    arrive = () => {
      resolve({ default: () => null });
    };
  });
  const Lazy = lazy(() => code);
  return {
    Part: () => <Lazy />,
    arrive: () => {
      arrive();
    },
  };
}

beforeEach(() => {
  resetPublicPageDataForTests();
  linksFake.scriptPublicPageData(POST_PAGE);
  seen = [];
});

describe('usePostPageAnswer', () => {
  it('hands the page data to the screen that is drawn', () => {
    const { unmount } = render(<Probe id="post-1" />);
    expect(seen.at(-1)?.answer).toBe(POST_PAGE);
    unmount();
  });

  it('a first render that is thrown away leaves the data for the render that is drawn', async () => {
    const { Part, arrive } = lazyPart();
    const { unmount } = render(
      <Suspense fallback={null}>
        <Probe id="post-1" />
        <Part />
      </Suspense>,
    );
    // Nothing is drawn while the part beside the probe loads.
    expect(seen).toEqual([]);
    await act(async () => {
      arrive();
      await Promise.resolve();
    });
    // The render that was drawn holds the page's data, not nothing.
    await waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    expect(seen[0]?.answer).toBe(POST_PAGE);
    unmount();
  });

  it('a screen mounted after one was drawn gets nothing', () => {
    const first = render(<Probe id="post-1" />);
    expect(seen.at(-1)?.answer).toBe(POST_PAGE);
    first.unmount();
    render(<Probe id="post-1" />);
    expect(seen.at(-1)).toBeNull();
  });

  it('another post gets nothing', () => {
    render(<Probe id="post-2" />);
    expect(seen.at(-1)).toBeNull();
  });
});
