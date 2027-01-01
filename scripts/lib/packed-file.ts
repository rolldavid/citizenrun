import { gunzipSync } from 'node:zlib';

const BLOCK = 512;

/** The files of an npm package by their paths inside it, out of the bytes of its `.tgz`. */
export function packedFiles(tgz: Uint8Array): ReadonlyMap<string, Buffer> {
  const tar = gunzipSync(tgz);
  const files = new Map<string, Buffer>();
  const field = (from: number, length: number): string =>
    tar
      .subarray(from, from + length)
      .toString('utf8')
      .replace(/\0.*$/s, '');
  let at = 0;
  while (at + BLOCK <= tar.length && tar[at] !== 0) {
    const size = Number.parseInt(field(at + 124, 12), 8);
    if (!Number.isSafeInteger(size)) {
      throw new Error('the package is not a tar archive this can read');
    }
    const prefix = field(at + 345, 155);
    const name = `${prefix === '' ? '' : `${prefix}/`}${field(at, 100)}`;
    const body = at + BLOCK;
    files.set(name.replace(/^package\//, ''), tar.subarray(body, body + size));
    at = body + Math.ceil(size / BLOCK) * BLOCK;
  }
  return files;
}
