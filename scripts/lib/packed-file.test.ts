import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { packedFiles } from './packed-file.ts';

/** One file of a tar archive, as npm writes it. */
function entry(name: string, text: string, prefix = ''): Buffer {
  const head = Buffer.alloc(512);
  head.write(name, 0);
  head.write(Buffer.byteLength(text).toString(8).padStart(11, '0'), 124);
  head.write(prefix, 345);
  const body = Buffer.alloc(Math.ceil(Buffer.byteLength(text) / 512) * 512);
  body.write(text);
  return Buffer.concat([head, body]);
}

describe('packedFiles', () => {
  it('reads each file whole, whatever its length and however long its path', () => {
    const long = 'x'.repeat(513);
    const tar = Buffer.concat([
      entry('package/NOTICE', 'Ours\n'),
      entry('package/empty', ''),
      entry('deep/file.js', long, 'package/dist'),
      Buffer.alloc(1024),
    ]);
    const files = packedFiles(gzipSync(tar));
    expect([...files].map(([name, bytes]) => [name, bytes.toString('utf8')])).toEqual([
      ['NOTICE', 'Ours\n'],
      ['empty', ''],
      ['dist/deep/file.js', long],
    ]);
  });

  it('refuses what is no archive', () => {
    expect(() => packedFiles(gzipSync(Buffer.alloc(512, 'a')))).toThrow('not a tar archive');
  });
});
