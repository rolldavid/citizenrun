// What the parts of plain-video.ts share.

/** Bytes that stand at a place of the file from now on. */
export type Patch = { at: number; bytes: Uint8Array<ArrayBuffer> };
export type VideoBytes = {
  size: number;
  read: (at: number, length: number) => Promise<Uint8Array>;
};

/** The file is not what it says, or says what nothing here can read. */
export class Unreadable extends Error {}

export const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const ZEROS = new Uint8Array(64 * 1024);
/** Zeros over a place of any length, a little at a time: no more than one piece is in memory. */
export function blankAt(at: number, length: number): Patch[] {
  const patches: Patch[] = [];
  for (let done = 0; done < length; done += ZEROS.length) {
    patches.push({
      at: at + done,
      bytes: ZEROS.subarray(0, Math.min(ZEROS.length, length - done)),
    });
  }
  return patches;
}
