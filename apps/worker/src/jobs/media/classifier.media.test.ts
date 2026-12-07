import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ModelFilesError,
  createOnnxClassifier,
  readModelManifest,
  verifyModelFiles,
} from '../../lib/media/classifier.ts';
import type { ClassifierModel, ImageClassifier } from '../../lib/media/classifier.ts';
import { T_LOW } from '../../lib/media/classifier-thresholds.ts';

// TEST-media-video `real classifier smoke`: the vendored models on the worker image's runtime.
const MODELS_DIR = fileURLToPath(new URL('../../../models/', import.meta.url));

let scratch = '';
let models: readonly ClassifierModel[] = [];
let classifier: ImageClassifier | null = null;
const images = { pattern: Buffer.alloc(0), grey: Buffer.alloc(0), gradient: Buffer.alloc(0) };

/** Runs a program with an argument array and no shell; resolves with its exit code. */
function run(command: string, args: readonly string[]): Promise<number> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { shell: false, stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => {
      resolveRun(code ?? 1);
    });
  });
}

function loaded(): ImageClassifier {
  if (classifier === null) {
    throw new Error('The classifier was not created.');
  }
  return classifier;
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'classifier-smoke-'));
  const frame = join(scratch, 'testsrc2.png');
  const code = await run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=1280x720',
    '-frames:v',
    '1',
    frame,
  ]);
  expect(code).toBe(0);
  images.pattern = await readFile(frame);
  images.grey = await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 128, g: 128, b: 128 } },
  })
    .jpeg()
    .toBuffer();
  // A vertical gradient: each row one grey level, from black at the top to white at the bottom.
  const width = 600;
  const height = 1400;
  const raw = Buffer.alloc(width * height * 3);
  for (let row = 0; row < height; row += 1) {
    raw.fill(Math.round((row / (height - 1)) * 255), row * width * 3, (row + 1) * width * 3);
  }
  images.gradient = await sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg()
    .toBuffer();
  models = await readModelManifest(MODELS_DIR);
});

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('the real classifier', () => {
  it('the vendored models score a test pattern below T_LOW', async () => {
    await verifyModelFiles(MODELS_DIR, models);
    classifier = await createOnnxClassifier(MODELS_DIR, models);
    const scores = await loaded().score([images.pattern, images.grey, images.gradient]);
    expect(scores).toHaveLength(3);
    process.stdout.write(`${JSON.stringify({ event: 'classifier.smoke', scores })}\n`);
    for (const entry of scores) {
      expect(entry.nsfw).toBeGreaterThanOrEqual(0);
      expect(entry.nsfw).toBeLessThan(T_LOW);
      expect(entry.nsfl).toBeGreaterThanOrEqual(0);
      expect(entry.nsfl).toBeLessThan(T_LOW);
    }
  });

  it('results keep the input order', async () => {
    const [greyFirst, patternSecond] = await loaded().score([images.grey, images.pattern]);
    const [patternFirst, greySecond] = await loaded().score([images.pattern, images.grey]);
    for (const [a, b] of [
      [greyFirst, greySecond],
      [patternSecond, patternFirst],
    ] as const) {
      expect(a).toBeDefined();
      expect(b).toBeDefined();
      expect(Math.abs((a?.nsfw ?? -1) - (b?.nsfw ?? 1))).toBeLessThan(1e-6);
      expect(Math.abs((a?.nsfl ?? -1) - (b?.nsfl ?? 1))).toBeLessThan(1e-6);
    }
    // Concurrent calls are serialised and each gets its own answer.
    const [alone, together] = await Promise.all([
      loaded().score([images.grey]),
      loaded().score([images.pattern, images.grey]),
    ]);
    expect(Math.abs((alone[0]?.nsfw ?? -1) - (together[1]?.nsfw ?? 1))).toBeLessThan(1e-6);
  });

  it('a changed model file is refused', async () => {
    const copy = join(scratch, 'models');
    await mkdir(copy);
    await copyFile(join(MODELS_DIR, 'models.json'), join(copy, 'models.json'));
    for (const model of models) {
      await copyFile(join(MODELS_DIR, model.file), join(copy, model.file));
    }
    const second = models.find((model) => model.id === 'second');
    if (second === undefined) {
      throw new Error('The manifest has no second model.');
    }
    // Flip one byte in the middle of the second file: its size stays, its hash changes.
    const handle = await open(join(copy, second.file), 'r+');
    try {
      const offset = Math.floor(second.bytes / 2);
      const byte = Buffer.alloc(1);
      await handle.read(byte, 0, 1, offset);
      byte[0] = (byte[0] ?? 0) ^ 0xff;
      await handle.write(byte, 0, 1, offset);
    } finally {
      await handle.close();
    }
    const error = await verifyModelFiles(copy, models).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ModelFilesError);
    expect((error as ModelFilesError).file).toBe(second.file); // checked by the line above
  });
});
