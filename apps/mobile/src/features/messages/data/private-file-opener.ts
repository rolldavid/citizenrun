import type { FileClient, FileOpening, OpenedFile } from '@/lib/private-files';

// The files of one private chat that are open while it is on screen. What a person looks at is readable
// here and nowhere else, so it is held only as long as it is looked at: a picture until enough others
// were seen after it, a video until another one plays, and all of it until the chat is left.

/** So many pictures stay open that are not on screen any more; the oldest goes first. */
const UNSEEN_MOST = 6;
/** So many are opened at once: each one is decrypted on this device. */
const AT_ONCE = 3;

type Part = 'whole' | 'small';
/** A picture that is drawn by itself: a photo, or the still of a video. */
export type SeenPicture = { message: string; part: Part };
export type OpenFiles = {
  /** By message. */
  openings: Readonly<Record<string, FileOpening>>;
  /** Addresses that can be drawn: `<message>:full` of a photo, `<message>:poster` of a still. */
  links: Readonly<Record<string, string>>;
};

/** Opens one file of the chat on screen. */
export type OpenFile = (
  input: Omit<Parameters<FileClient<never>['openFile']>[0], 'chat'>,
) => ReturnType<FileClient<never>['openFile']>;

export type PrivateFileOpener = {
  /** Who opens them from now on. */
  serve: (open: OpenFile) => void;
  get: () => OpenFiles;
  subscribe: (listener: () => void) => () => void;
  /** The pictures on screen: each is opened, once. */
  show: (pictures: readonly SeenPicture[]) => void;
  /** The person asks for it once more. */
  again: (picture: SeenPicture) => void;
  /** What was opened could not be drawn: it is opened once more, and then counts as damaged. */
  broken: (picture: SeenPicture) => void;
  /** Opens a video to play it. Null where it was stopped or cannot be had, which its message says. */
  play: (message: string) => Promise<string | null>;
  /** Opens a file for whoever asks, who releases it. */
  take: (message: string) => Promise<OpenedFile | null>;
  stop: (message: string) => void;
  /** The chat is on screen. The answer is for when it is left: everything is stopped and freed. */
  begin: () => () => void;
};

const NOTHING: OpenFiles = { openings: {}, links: {} };
const linkKey = ({ message, part }: SeenPicture): string =>
  `${message}:${part === 'whole' ? 'full' : 'poster'}`;

export function createPrivateFileOpener(): PrivateFileOpener {
  let open: OpenFile = () => Promise.resolve({ state: 'cancelled' });
  let now = NOTHING;
  let isOpen = false;
  const listeners = new Set<() => void>();
  const running = new Map<string, AbortController>();
  /** In the order in which they were last on screen. */
  const pictures = new Map<string, OpenedFile>();
  /** Those that were tried and are not tried again by themselves. */
  const tried = new Set<string>();
  const undrawn = new Set<string>();
  let seen: readonly SeenPicture[] = [];
  let playing: { message: string; file: OpenedFile } | null = null;
  /** The video that was asked for last. */
  let toPlay: string | null = null;

  const change = (next: OpenFiles): void => {
    now = next;
    for (const listener of [...listeners]) listener();
  };
  const say = (message: string, opening: FileOpening): void => {
    const { [message]: before = null, ...others } = now.openings;
    if (before === opening) return;
    change({ ...now, openings: opening === null ? others : { ...others, [message]: opening } });
  };
  const drop = (key: string): void => {
    const { [key]: _gone, ...links } = now.links;
    change({ ...now, links });
    pictures.get(key)?.release();
    pictures.delete(key);
  };

  /** One at a time for each message and part; null where nothing came of it. */
  const read = async (
    { message, part }: SeenPicture,
    isSaid: boolean,
  ): Promise<OpenedFile | null> => {
    const key = linkKey({ message, part });
    if (!isOpen || running.has(key)) return null;
    const own = new AbortController();
    running.set(key, own);
    const isOver = (): boolean => own.signal.aborted;
    if (isSaid) say(message, { state: 'opening', share: 0 });
    const answer = await open({
      message,
      part,
      onShare: (share) => {
        if (isSaid && !isOver()) say(message, { state: 'opening', share });
      },
      signal: own.signal,
    }).catch(() => ({ state: 'no_connection' as const }));
    if (running.get(key) === own) running.delete(key);
    if (isOver()) {
      if (answer.state === 'ready') answer.release();
      return null;
    }
    if (answer.state === 'ready') {
      if (isSaid) say(message, null);
      return { uri: answer.uri, release: answer.release };
    }
    if (isSaid) say(message, answer.state === 'cancelled' ? null : { state: answer.state });
    return null;
  };

  const next = (): void => {
    for (const picture of seen) {
      const key = linkKey(picture);
      if (running.size >= AT_ONCE) return;
      if (pictures.has(key) || tried.has(key) || running.has(key)) continue;
      tried.add(key);
      // A still says nothing of itself: the video is asked for by a press, and says how it stands then.
      void read(picture, picture.part === 'whole').then((file) => {
        if (file !== null) {
          tried.delete(key);
          pictures.set(key, file);
          change({ ...now, links: { ...now.links, [key]: file.uri } });
          tidy();
        }
        next();
      });
    }
  };
  const tidy = (): void => {
    const onScreen = new Set(seen.map(linkKey));
    const unseen = [...pictures.keys()].filter((key) => !onScreen.has(key));
    for (const key of unseen.slice(0, Math.max(0, unseen.length - UNSEEN_MOST))) drop(key);
  };

  const endPlaying = (): void => {
    playing?.file.release();
    playing = null;
  };
  const stop = (message: string): void => {
    const key = linkKey({ message, part: 'whole' });
    running.get(key)?.abort();
    running.delete(key);
    say(message, null);
    next();
  };
  const again = (picture: SeenPicture): void => {
    const key = linkKey(picture);
    tried.delete(key);
    if (pictures.has(key)) drop(key);
    next();
  };

  return {
    serve: (next) => {
      open = next;
    },
    get: () => now,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    show: (wanted) => {
      seen = wanted;
      for (const key of wanted.map(linkKey)) {
        const held = pictures.get(key);
        if (held === undefined) continue;
        pictures.delete(key);
        pictures.set(key, held);
      }
      tidy();
      next();
    },
    again,
    broken: (picture) => {
      const key = linkKey(picture);
      if (!pictures.has(key)) return;
      if (undrawn.has(key)) {
        drop(key);
        tried.add(key);
        if (picture.part === 'whole') say(picture.message, { state: 'damaged' });
        return;
      }
      undrawn.add(key);
      again(picture);
    },
    play: async (message) => {
      if (playing?.message === message) return playing.file.uri;
      if (toPlay !== null && toPlay !== message) stop(toPlay);
      toPlay = message;
      endPlaying();
      const file = await read({ message, part: 'whole' }, true);
      if (toPlay === message) toPlay = null;
      if (file === null) return null;
      playing = { message, file };
      return file.uri;
    },
    take: (message) => read({ message, part: 'whole' }, true),
    stop,
    begin: () => {
      isOpen = true;
      return () => {
        isOpen = false;
        for (const own of running.values()) own.abort();
        running.clear();
        for (const { release } of pictures.values()) release();
        pictures.clear();
        tried.clear();
        undrawn.clear();
        seen = [];
        toPlay = null;
        endPlaying();
        change(NOTHING);
      };
    },
  };
}
