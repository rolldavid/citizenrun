type Picture = { url: string };
/** What is read of a post, as either of the two shapes a request answers has it. */
type Post = {
  media: readonly {
    display: {
      kind: 'image' | 'video';
      url: string;
      poster: Picture | null;
      thumb: Picture | null;
    } | null;
  }[];
};

/** How long a new post waits for its first picture before it is shown without it. */
const PICTURE_WAIT_MS = 1500;

/** The picture a post opens with: its first photo, or its video's poster. */
function firstPictureOf(post: Post): string | null {
  const first = post.media[0];
  const display = first?.display ?? null;
  if (display === null) return null;
  if (display.kind !== 'video') return display.url;
  return display.poster?.url ?? display.thumb?.url ?? null;
}

/**
 * Loads the picture a post opens with, so that the post arrives whole. It never fails: a picture
 * that is slow or missing is loaded when it is drawn.
 */
export async function loadFirstPicture(post: Post): Promise<void> {
  const url = firstPictureOf(post);
  if (url === null) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loaded = import('expo-image').then(({ Image }) => Image.prefetch(url)).catch(() => false);
  await Promise.race([
    loaded,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PICTURE_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}
