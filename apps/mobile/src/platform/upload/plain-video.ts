import { Unreadable } from './plain-bytes';
import type { Patch, VideoBytes } from './plain-bytes';
import { mp4Patches } from './plain-mp4';
import { webmPatches } from './plain-webm';

// What a video tells besides its picture and its sound: where and when it was taken, and with what. The
// service takes that out of the videos it is given; one of a private chat it never sees, so the device
// does it. Nothing in the file moves, and the picture and the sound stay as they are, bit for bit.

/** The first bytes of every WebM. */
const WEBM = [0x1a, 0x45, 0xdf, 0xa3];

const endOf = (patch: Patch | undefined): number =>
  patch === undefined ? 0 : patch.at + patch.bytes.length;

/**
 * What to overwrite so that a video tells nothing but its picture and its sound, in the order of the
 * file; null for one that cannot be read well enough to know. Only the parts that say something are
 * read, never the whole file.
 */
export async function plainVideo(video: VideoBytes): Promise<readonly Patch[] | null> {
  try {
    const first = await video.read(0, Math.min(WEBM.length, video.size));
    const isWebm =
      first.length === WEBM.length && WEBM.every((byte, index) => first[index] === byte);
    const patches = await (isWebm ? webmPatches(video) : mp4Patches(video));
    patches.sort((one, other) => one.at - other.at);
    // Two for the same place, or one behind the end: the file is not what it says.
    const isApart = patches.every(({ at }, index) => at >= endOf(patches[index - 1]));
    return isApart && endOf(patches.at(-1)) <= video.size ? patches : null;
  } catch (error) {
    // A place outside of the bytes is a RangeError.
    if (error instanceof Unreadable || error instanceof RangeError) return null;
    throw error;
  }
}
