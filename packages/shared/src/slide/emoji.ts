// The emojis a sticker can be, as a list that is loaded when it is looked at: no page carries it.

export type EmojiGroupId =
  'smileys' | 'hands' | 'hearts' | 'civic' | 'places' | 'nature' | 'food' | 'party';

export type EmojiEntry = {
  emoji: string;
  name: string;
  /** The name and the other words it is found by, in lower case. */
  words: string;
};

export type EmojiGroup = { id: EmojiGroupId; entries: readonly EmojiEntry[] };

/** The order the groups are shown in. */
const GROUP_IDS: readonly EmojiGroupId[] = [
  'smileys',
  'hands',
  'hearts',
  'civic',
  'places',
  'nature',
  'food',
  'party',
];

function entryOf(line: string): EmojiEntry {
  const space = line.indexOf(' ');
  const words = line.slice(space + 1);
  const [name = words] = words.split(', ');
  return { emoji: line.slice(0, space), name, words: words.toLowerCase() };
}

let loading: Promise<readonly EmojiGroup[]> | null = null;

/** The emojis by group, each with its name. A load that failed may be tried again. */
export function loadEmojis(): Promise<readonly EmojiGroup[]> {
  loading ??= import('../i18n/emoji-names.ts').then(
    ({ emoji }) =>
      GROUP_IDS.map((id) => ({ id, entries: emoji[id].trim().split('\n').map(entryOf) })),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}
