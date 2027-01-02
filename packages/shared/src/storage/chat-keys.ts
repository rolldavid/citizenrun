// L-object-keys: where the photo, video or file of a chat message lies. A link shows the key, so the key
// tells nothing: no name, no chat, no message, no person and no time.

const RANDOM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** `chats/`: everything sent in a chat but the photos of direct messages from before Chats. */
export const CHAT_OBJECTS_PREFIX = 'chats/';

/** `sealed/`: the encrypted files of protected chats. */
export const SEALED_OBJECTS_PREFIX = 'sealed/';

/** The object of one encrypted file under a place made at random, which is not the id of the file. */
export function sealedFileKey(place: string): string {
  if (!RANDOM_UUID.test(place)) {
    throw new RangeError('The place of a sealed file must be a random lower-case uuid');
  }
  return `${SEALED_OBJECTS_PREFIX}${place}`;
}

/** `trees/`: large pieces of the trees of private groups, which hold public keys alone. */
export const TREE_OBJECTS_PREFIX = 'trees/';

/** The object of one such piece under a place made at random: its link tells nothing of the group. */
export function treePieceKey(place: string): string {
  if (!RANDOM_UUID.test(place)) {
    throw new RangeError('The place of a piece must be a random lower-case uuid');
  }
  return `${TREE_OBJECTS_PREFIX}${place}`;
}

/** `copies/`: the large pieces of the sealed copies of private chats. */
export const COPY_OBJECTS_PREFIX = 'copies/';

/** The object of one such piece under a place made at random. */
export function copyPieceKey(place: string): string {
  if (!RANDOM_UUID.test(place)) {
    throw new RangeError('The place of a piece must be a random lower-case uuid');
  }
  return `${COPY_OBJECTS_PREFIX}${place}`;
}

/** The objects of one attachment under a place made at random; what a kind does not have is null. */
export function chatAttachmentKeys(
  place: string,
  kind: 'photo' | 'video' | 'file',
): { object: string; thumb: string | null; poster: string | null } {
  if (!RANDOM_UUID.test(place)) {
    throw new RangeError('The place of an attachment must be a random lower-case uuid');
  }
  const prefix = `${CHAT_OBJECTS_PREFIX}${place}/`;
  switch (kind) {
    case 'photo':
      return { object: `${prefix}1080.jpg`, thumb: `${prefix}320.jpg`, poster: null };
    case 'video':
      return {
        object: `${prefix}720.mp4`,
        thumb: `${prefix}320.jpg`,
        poster: `${prefix}poster.jpg`,
      };
    case 'file':
      return { object: `${prefix}file`, thumb: null, poster: null };
  }
}
