import { spawn } from 'node:child_process';
import { access, chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PostMediaRow, PostRow, UploadRow, UserRow } from '@citizenrun/db';
import {
  getTestDb,
  insertPost,
  insertPostMedia,
  insertUpload,
  insertUser,
  putTestObject,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import { VIDEO_MAX_BYTES_PHONE, VIDEO_MAX_BYTES_WEB, newId } from '@citizenrun/shared';
import { postMediaKeys } from '@citizenrun/shared/storage';
import type { FakeClock } from '@citizenrun/shared/testing';

// The generated video samples of TEST-media-video (TC-52): each is made once per folder with the
// image's own ffmpeg, from argument arrays with no shell. No sample comes from a real recording.

export type SampleName =
  | 'h264-720p-10s.mp4'
  | 'portrait-rotated-90.mov'
  | 'hevc-10bit-hlg-4k-5s.mov'
  | 'pq-hdr10-3s.mp4'
  | 'vp9-720p-3s.webm'
  | 'with-location.mp4'
  | 'duration-60.4s.mp4'
  | 'duration-60.6s.mp4'
  | 'two-video-streams.mkv'
  | '5k-3s.mp4'
  | 'audio-only.m4a'
  | 'truncated.mp4'
  | 'clip-60s.mp4';

const COMMON = ['-y', '-hide_banner', '-loglevel', 'error'];
const SINE = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
const X264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
// The last bytes of ffmpeg's standard error kept for a failure's message.
const ERROR_TAIL = 2000;

function testsrc2(size: string): string[] {
  return ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30`];
}

function hdr(size: string, seconds: string, transfer: string): string[] {
  return [
    ...testsrc2(size),
    '-t',
    seconds,
    '-c:v',
    'libx265',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p10le',
    '-x265-params',
    `colorprim=bt2020:transfer=${transfer}:colormatrix=bt2020nc`,
    '-color_primaries',
    'bt2020',
    '-color_trc',
    transfer,
    '-colorspace',
    'bt2020nc',
    '-tag:v',
    'hvc1',
  ];
}

function cut(seconds: string): string[] {
  return [...testsrc2('320x180'), ...SINE, '-t', seconds, ...X264, '-c:a', 'aac'];
}

/** ffmpeg's inputs and options for a sample made from lavfi sources; the source sample for the others. */
function recipe(name: SampleName, source: (name: SampleName) => string): string[] {
  switch (name) {
    case 'h264-720p-10s.mp4':
      return [...testsrc2('1280x720'), ...SINE, '-t', '10', ...X264, '-c:a', 'aac'];
    case 'portrait-rotated-90.mov':
      return [
        '-display_rotation:v:0',
        '90',
        '-i',
        source('h264-720p-10s.mp4'),
        '-c',
        'copy',
        '-t',
        '3',
      ];
    case 'hevc-10bit-hlg-4k-5s.mov':
      return hdr('3840x2160', '5', 'arib-std-b67');
    case 'pq-hdr10-3s.mp4':
      return hdr('1920x1080', '3', 'smpte2084');
    case 'vp9-720p-3s.webm':
      return [
        ...testsrc2('1280x720'),
        ...SINE,
        '-t',
        '3',
        '-c:v',
        'libvpx-vp9',
        '-deadline',
        'realtime',
        '-cpu-used',
        '8',
        '-b:v',
        '1M',
        '-c:a',
        'libopus',
      ];
    case 'with-location.mp4':
      // A fixture point at 0, 0: no real place.
      return [
        ...testsrc2('640x360'),
        '-t',
        '3',
        ...X264,
        '-metadata',
        'location=+00.0000+000.0000/',
        '-metadata',
        'com.apple.quicktime.location.ISO6709=+00.0000+000.0000+000.000/',
        '-movflags',
        'use_metadata_tags',
      ];
    case 'duration-60.4s.mp4':
      return cut('60.4');
    case 'duration-60.6s.mp4':
      return cut('60.6');
    case 'two-video-streams.mkv':
      return [
        ...testsrc2('320x180'),
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x180:rate=30',
        '-t',
        '3',
        '-map',
        '0:v',
        '-map',
        '1:v',
        ...X264,
      ];
    case '5k-3s.mp4':
      return [...testsrc2('5120x2880'), '-t', '3', ...X264];
    case 'audio-only.m4a':
      return [...SINE, '-t', '3', '-c:a', 'aac'];
    case 'clip-60s.mp4':
      return [...testsrc2('320x180'), '-t', '60', ...X264];
    case 'truncated.mp4':
      throw new Error('truncated.mp4 is cut from another sample, not made by ffmpeg');
  }
}

/** Runs ffmpeg with an argument array and no shell; rejects with the end of its error output. */
function ffmpeg(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-ERROR_TAIL);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with ${String(code)}: ${stderr}`));
      }
    });
  });
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** The sample's path in `dir`, made on first use and cached by name there. */
export async function makeSample(dir: string, name: SampleName): Promise<string> {
  const path = join(dir, name);
  if (await exists(path)) {
    return path;
  }
  if (name === 'truncated.mp4') {
    const whole = await readFile(await makeSample(dir, 'h264-720p-10s.mp4'));
    await writeFile(path, whole.subarray(0, Math.floor(whole.byteLength / 2)));
    return path;
  }
  const sources = new Map<SampleName, string>();
  if (name === 'portrait-rotated-90.mov') {
    sources.set('h264-720p-10s.mp4', await makeSample(dir, 'h264-720p-10s.mp4'));
  }
  const args = recipe(name, (source) => {
    const found = sources.get(source);
    if (found === undefined) {
      throw new Error(`the source sample ${source} was not made`);
    }
    return found;
  });
  // Written under a temporary name first, so a failed run never leaves a sample in the cache.
  const partial = join(dir, `partial-${name}`);
  await ffmpeg([...COMMON, ...args, partial]);
  await rename(partial, path);
  return path;
}

/** The declared content type of a sample in the tests: Matroska is declared as WebM. */
export function declaredTypeOf(name: SampleName): 'video/mp4' | 'video/quicktime' | 'video/webm' {
  if (name.endsWith('.mov')) {
    return 'video/quicktime';
  }
  if (name.endsWith('.webm') || name.endsWith('.mkv')) {
    return 'video/webm';
  }
  return 'video/mp4';
}

/** One video of a processing post, as the route leaves it (TEST-media-video's factory rows). */
export type PostVideo = {
  author: UserRow;
  post: PostRow;
  upload: UploadRow;
  media: PostMediaRow;
  keys: { object: string; thumb: string; poster: string };
  payload: { target: 'post_media'; mediaId: string };
};

/**
 * A consumed `post` video upload of the author with its original under its `incoming/` key, and an
 * unfinished `video` medium of a processing post holding the keys `postMediaKeys` gives. Declared
 * `video/mp4` from `ios` unless the options say otherwise.
 */
export async function insertPostVideo(
  clock: FakeClock,
  bytes: Uint8Array,
  options: {
    author?: UserRow;
    authorOverrides?: UserOverrides;
    post?: PostRow;
    declared?: string;
    stored?: string;
    maxBytes?: number;
    platform?: 'ios' | 'android' | 'web';
  } = {},
): Promise<PostVideo> {
  const db = getTestDb();
  const author = options.author ?? (await insertUser(db, options.authorOverrides ?? {}));
  const post =
    options.post ??
    (await insertPost(db, {
      authorId: author.id,
      status: 'processing',
      createdAt: new Date(clock.now().getTime() - 4_000),
    }));
  const declared = options.declared ?? 'video/mp4';
  const platform = options.platform ?? 'ios';
  const upload = await insertUpload(db, {
    userId: author.id,
    purpose: 'post',
    kind: 'video',
    platform,
    contentType: declared,
    declaredBytes: bytes.byteLength,
    maxBytes:
      options.maxBytes ?? (platform === 'web' ? VIDEO_MAX_BYTES_WEB : VIDEO_MAX_BYTES_PHONE),
    consumedAt: new Date(clock.now().getTime() - 4_000),
  });
  const mediaId = newId();
  const keys = postMediaKeys(post.id, mediaId, 'video');
  if (keys.poster === null) {
    throw new Error('A video medium has a poster key.');
  }
  const media = await insertPostMedia(db, {
    id: mediaId,
    postId: post.id,
    uploadId: upload.id,
    kind: 'video',
    unfinished: true,
    objectKey: keys.object,
    thumbKey: keys.thumb,
    posterKey: keys.poster,
  });
  await putTestObject('media', upload.key, bytes, options.stored ?? declared);
  return {
    author,
    post,
    upload,
    media,
    keys: { object: keys.object, thumb: keys.thumb, poster: keys.poster },
    payload: { target: 'post_media', mediaId },
  };
}

/**
 * A stand-in for ffmpeg or ffprobe at `<dir>/<name>`: a `#!/bin/sh` script, mode 755, that runs
 * `body` with the tool's arguments as `$@`. Paths in `body` are absolute: the tool runs with no
 * environment and no PATH.
 */
export async function standInTool(dir: string, name: string, body: string): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
  return path;
}

/** A stand-in body that records its environment, working folder and arguments under `prefix`, then exits 1. */
export function recordingBody(prefix: string): string {
  return [
    `/usr/bin/env > '${prefix}.env'`,
    `pwd > '${prefix}.cwd'`,
    `for arg in "$@"; do printf '%s\\n' "$arg"; done > '${prefix}.args'`,
    'exit 1',
  ].join('\n');
}

/** The names of the variables a recorded environment holds, beyond the shell's own. */
export function foreignVariables(envOutput: string): string[] {
  const own = new Set(['PWD', 'SHLVL', '_', 'OLDPWD']);
  return envOutput
    .split('\n')
    .filter((line) => line.includes('='))
    .map((line) => line.slice(0, line.indexOf('=')))
    .filter((name) => !own.has(name));
}
