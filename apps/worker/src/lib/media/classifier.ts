import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { InferenceSession } from 'onnxruntime-node';
import sharp from 'sharp';
import type { Sharp, SharpOptions } from 'sharp';
import { z } from 'zod';
import {
  CLASSIFIER_CHUNK,
  CLASSIFIER_INPUT_SIZE,
  CLASSIFIER_THREADS,
  CROP_RATIO,
} from './classifier-thresholds.ts';

// The image classifier of D-279: two vendored ONNX models whose files are pinned by
// `models.json`, scored on the edge-padded whole and, for a long image, three square crops.

/** s_nsfw and s_nsfl of one image or one view, each a probability from 0 to 1. */
export type ClassifierScores = { nsfw: number; nsfl: number };

/** Scoring failed; retryable for every caller. The message is static. */
export class ClassifierError extends Error {
  override readonly name = 'ClassifierError';
}

/** A model file or the manifest is missing, malformed or differs from its pin. */
export class ModelFilesError extends Error {
  override readonly name = 'ModelFilesError';
  /** The file's name inside the models folder, never a path. */
  readonly file: string;

  constructor(file: string, message: string) {
    super(message);
    this.file = file;
  }
}

export type ImageClassifier = {
  /** One result per image, in input order; each image is encoded JPEG, PNG or WebP bytes, already upright. Throws ClassifierError. */
  score(images: readonly Uint8Array[], signal?: AbortSignal): Promise<ClassifierScores[]>;
};

export type ModelInput = {
  name: string;
  type: 'float32' | 'uint8';
  layout: 'nhwc' | 'nchw';
  size: 224;
  batch: 'dynamic' | number;
  scale: number;
  mean: readonly [number, number, number];
  std: readonly [number, number, number];
};
export type ModelOutput = {
  name: string;
  kind: 'probabilities' | 'logits';
  labels: readonly string[];
};
export type ClassifierModel = {
  id: 'primary' | 'second';
  file: string;
  bytes: number;
  sha256: string;
  input: ModelInput;
  output: ModelOutput;
};
export type CropView =
  { kind: 'whole' } | { kind: 'crop'; left: number; top: number; side: number };

const MANIFEST_FILE = 'models.json';

// Decoding limits of the photo function (D-250): a warning is a failure, and a bomb is refused.
const INPUT_OPTIONS: SharpOptions = { failOn: 'warning', limitInputPixels: 50_000_000 };

const CHANNELS = 3;

const Positive = z.number().positive();

const ModelInputSchema = z
  .object({
    name: z.string().min(1).max(200),
    type: z.enum(['float32', 'uint8']),
    layout: z.enum(['nhwc', 'nchw']),
    size: z.literal(CLASSIFIER_INPUT_SIZE),
    batch: z.union([z.literal('dynamic'), z.number().int().positive()]),
    scale: Positive,
    mean: z.tuple([z.number(), z.number(), z.number()]),
    std: z.tuple([Positive, Positive, Positive]),
  })
  .superRefine((input, ctx) => {
    // A uint8 input takes the raw byte: any scaling would be silently ignored.
    if (
      input.type === 'uint8' &&
      (input.scale !== 1 ||
        input.mean.some((value) => value !== 0) ||
        input.std.some((v) => v !== 1))
    ) {
      ctx.addIssue({ code: 'custom', message: 'a uint8 input takes raw bytes', path: ['type'] });
    }
  });

const ModelOutputSchema = z.object({
  name: z.string().min(1).max(200),
  kind: z.enum(['probabilities', 'logits']),
  labels: z.array(z.string().min(1).max(100)).min(2).max(100),
});

const ModelSchema = z.object({
  id: z.enum(['primary', 'second']),
  // A plain file name inside the models folder, so no entry can point elsewhere.
  file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  input: ModelInputSchema,
  output: ModelOutputSchema,
  // Provenance, read by people and the image build, not by the classifier.
  repository: z.unknown().optional(),
  revision: z.unknown().optional(),
  path: z.unknown().optional(),
  licence: z.unknown().optional(),
  facts: z.unknown().optional(),
});

function hasLabel(labels: readonly string[], label: string): boolean {
  return labels.some((entry) => entry.toLowerCase() === label);
}

const ManifestSchema = z
  .object({ version: z.literal(1), models: z.array(ModelSchema).length(2) })
  .superRefine((manifest, ctx) => {
    const ids = manifest.models.map((model) => model.id);
    if (!ids.includes('primary') || !ids.includes('second')) {
      ctx.addIssue({ code: 'custom', message: 'one primary and one second', path: ['models'] });
    }
    manifest.models.forEach((model, index) => {
      const needed = model.id === 'primary' ? ['nsfw', 'nsfl'] : ['nsfw'];
      if (!needed.every((label) => hasLabel(model.output.labels, label))) {
        ctx.addIssue({
          code: 'custom',
          message: 'a needed label is missing',
          path: ['models', index, 'output', 'labels'],
        });
      }
    });
  });

type ParsedModel = z.infer<typeof ModelSchema>;

function toModel(parsed: ParsedModel): ClassifierModel {
  return {
    id: parsed.id,
    file: parsed.file,
    bytes: parsed.bytes,
    sha256: parsed.sha256,
    input: {
      name: parsed.input.name,
      type: parsed.input.type,
      layout: parsed.input.layout,
      size: parsed.input.size,
      batch: parsed.input.batch,
      scale: parsed.input.scale,
      mean: parsed.input.mean,
      std: parsed.input.std,
    },
    output: {
      name: parsed.output.name,
      kind: parsed.output.kind,
      labels: parsed.output.labels,
    },
  };
}

/** The two models `<modelsDir>/models.json` pins, primary first. Throws ModelFilesError naming models.json. */
export async function readModelManifest(modelsDir: string): Promise<readonly ClassifierModel[]> {
  let text: string;
  try {
    text = await readFile(join(modelsDir, MANIFEST_FILE), 'utf8');
  } catch {
    throw new ModelFilesError(MANIFEST_FILE, 'unreadable');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ModelFilesError(MANIFEST_FILE, 'not JSON');
  }
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    const path = issue === undefined ? '' : issue.path.map(String).join('.');
    throw new ModelFilesError(MANIFEST_FILE, path === '' ? 'invalid' : path);
  }
  const models = parsed.data.models.map(toModel);
  return [...models].sort((a, b) => (a.id === b.id ? 0 : a.id === 'primary' ? -1 : 1));
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer); // a stream opened without an encoding yields Buffers
  }
  return hash.digest('hex');
}

/** The boot check: each file exists with its pinned size and SHA-256. Throws ModelFilesError naming the file. */
export async function verifyModelFiles(
  modelsDir: string,
  models: readonly ClassifierModel[],
): Promise<void> {
  for (const model of models) {
    const path = join(modelsDir, model.file);
    let size: number;
    try {
      const found = await stat(path);
      if (!found.isFile()) {
        throw new ModelFilesError(model.file, 'missing');
      }
      size = found.size;
    } catch {
      throw new ModelFilesError(model.file, 'missing');
    }
    if (size !== model.bytes) {
      throw new ModelFilesError(model.file, 'wrong size');
    }
    let digest: string;
    try {
      digest = await sha256Of(path);
    } catch {
      throw new ModelFilesError(model.file, 'unreadable');
    }
    if (digest !== model.sha256) {
      throw new ModelFilesError(model.file, 'wrong hash');
    }
  }
}

/**
 * The views an image of this size is scored on (D-279): the edge-padded whole, and, when the long
 * side is at least CROP_RATIO times the short side, three squares of the short side's length at
 * the start, the centre and the end of the long side.
 */
export function viewsFor(width: number, height: number): readonly CropView[] {
  const long = Math.max(width, height);
  const side = Math.min(width, height);
  if (side < 1 || long / side < CROP_RATIO) {
    return [{ kind: 'whole' }];
  }
  const landscape = width > height;
  const offsets = [0, Math.floor((long - side) / 2), long - side];
  return [
    { kind: 'whole' },
    ...offsets.map((offset): CropView => ({
      kind: 'crop',
      left: landscape ? offset : 0,
      top: landscape ? 0 : offset,
      side,
    })),
  ];
}

/** Probabilities from logits, shifted by the largest value so no term overflows. */
export function softmax(values: readonly number[]): number[] {
  if (values.length === 0) {
    return [];
  }
  const top = Math.max(...values);
  const exps = values.map((value) => Math.exp(value - top));
  const sum = exps.reduce((total, value) => total + value, 0);
  return exps.map((value) => value / sum);
}

function probabilitiesOf(row: readonly number[], output: ModelOutput): number[] {
  if (row.length !== output.labels.length) {
    throw new ClassifierError('an output row does not match its labels');
  }
  return output.kind === 'logits' ? softmax(row) : [...row];
}

function labelValue(probabilities: readonly number[], output: ModelOutput, label: string): number {
  const index = output.labels.findIndex((entry) => entry.toLowerCase() === label);
  const value = index === -1 ? undefined : probabilities[index];
  if (value === undefined) {
    throw new ClassifierError('a needed label is missing');
  }
  return value;
}

/**
 * One view's scores from both models' output rows: s_nsfw is the larger of the two models' NSFW
 * probabilities, s_nsfl the primary's NSFL probability. Labels are found by name, ignoring case.
 */
export function combineViewScores(
  primary: readonly number[],
  second: readonly number[],
  outputs: { primary: ModelOutput; second: ModelOutput },
): ClassifierScores {
  const first = probabilitiesOf(primary, outputs.primary);
  const other = probabilitiesOf(second, outputs.second);
  return {
    nsfw: Math.max(
      labelValue(first, outputs.primary, 'nsfw'),
      labelValue(other, outputs.second, 'nsfw'),
    ),
    nsfl: labelValue(first, outputs.primary, 'nsfl'),
  };
}

/** The per-score maximum over the views (D-279: the highest unsafe score is kept); zero for none. */
export function maxScores(scores: readonly ClassifierScores[]): ClassifierScores {
  let nsfw = 0;
  let nsfl = 0;
  for (const entry of scores) {
    nsfw = Math.max(nsfw, entry.nsfw);
    nsfl = Math.max(nsfl, entry.nsfl);
  }
  return { nsfw, nsfl };
}

const loadRuntime = () => import('onnxruntime-node');
type Runtime = Awaited<ReturnType<typeof loadRuntime>>;

function classOf(error: unknown): string {
  return error instanceof Error ? error.constructor.name : 'unknown';
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new ClassifierError('aborted');
  }
}

/**
 * The whole image fitted inside the input square and padded to it by repeating its edge pixels.
 * A black letterbox reads to the primary model as dark skin-adjacent area and raised false holds,
 * so the padding copies the image's own edges instead (D-279 as amended for the whole view).
 */
async function wholeView(bytes: Uint8Array): Promise<Sharp> {
  const { data, info } = await sharp(bytes, INPUT_OPTIONS)
    .resize(CLASSIFIER_INPUT_SIZE, CLASSIFIER_INPUT_SIZE, { fit: 'inside' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const left = Math.floor((CLASSIFIER_INPUT_SIZE - info.width) / 2);
  const top = Math.floor((CLASSIFIER_INPUT_SIZE - info.height) / 2);
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: info.channels },
  }).extend({
    left,
    right: CLASSIFIER_INPUT_SIZE - info.width - left,
    top,
    bottom: CLASSIFIER_INPUT_SIZE - info.height - top,
    extendWith: 'copy',
  });
}

/** One view as 224 by 224 RGB bytes, row by row, three bytes a pixel. */
async function renderView(bytes: Uint8Array, view: CropView): Promise<Buffer> {
  const sized =
    view.kind === 'whole'
      ? await wholeView(bytes)
      : sharp(bytes, INPUT_OPTIONS)
          .extract({ left: view.left, top: view.top, width: view.side, height: view.side })
          .resize(CLASSIFIER_INPUT_SIZE, CLASSIFIER_INPUT_SIZE, { fit: 'fill' });
  // sharp writes sRGB by default, so a greyscale image also gives three channels; checked below.
  const { data, info } = await sized.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (
    info.width !== CLASSIFIER_INPUT_SIZE ||
    info.height !== CLASSIFIER_INPUT_SIZE ||
    info.channels !== CHANNELS
  ) {
    throw new ClassifierError('a view did not render at the input size');
  }
  return data;
}

/** A batch of rendered views in the model's type and layout, each value as its input says. */
function tensorOf(runtime: Runtime, input: ModelInput, views: readonly Buffer[]) {
  const size = CLASSIFIER_INPUT_SIZE;
  const plane = size * size;
  const count = views.length;
  const dims =
    input.layout === 'nchw' ? [count, CHANNELS, size, size] : [count, size, size, CHANNELS];
  const data =
    input.type === 'uint8'
      ? new Uint8Array(count * plane * CHANNELS)
      : new Float32Array(count * plane * CHANNELS);
  const [mean0, mean1, mean2] = input.mean;
  const [std0, std1, std2] = input.std;
  // A uint8 input takes the raw byte; the manifest check fixes its scale, mean and std at 1, 0, 1.
  const scale = input.type === 'uint8' ? null : input.scale;
  const convert = (value: number, mean: number, std: number): number =>
    scale === null ? value : (value * scale - mean) / std;
  views.forEach((pixels, viewIndex) => {
    const base = viewIndex * plane * CHANNELS;
    for (let pixel = 0; pixel < plane; pixel += 1) {
      const r = convert(pixels[pixel * CHANNELS] ?? 0, mean0, std0);
      const g = convert(pixels[pixel * CHANNELS + 1] ?? 0, mean1, std1);
      const b = convert(pixels[pixel * CHANNELS + 2] ?? 0, mean2, std2);
      if (input.layout === 'nhwc') {
        data[base + pixel * CHANNELS] = r;
        data[base + pixel * CHANNELS + 1] = g;
        data[base + pixel * CHANNELS + 2] = b;
      } else {
        data[base + pixel] = r;
        data[base + plane + pixel] = g;
        data[base + 2 * plane + pixel] = b;
      }
    }
  });
  return data instanceof Uint8Array
    ? new runtime.Tensor('uint8', data, dims)
    : new runtime.Tensor('float32', data, dims);
}

/** Every view's output row of one model, in view order, chunked as its batch dimension allows. */
async function runModel(
  runtime: Runtime,
  session: InferenceSession,
  model: ClassifierModel,
  views: readonly Buffer[],
  signal: AbortSignal | undefined,
): Promise<number[][]> {
  const perRun = model.input.batch === 'dynamic' ? CLASSIFIER_CHUNK : 1;
  const width = model.output.labels.length;
  const rows: number[][] = [];
  for (let start = 0; start < views.length; start += perRun) {
    throwIfAborted(signal);
    const chunk = views.slice(start, start + perRun);
    const result = await session.run({
      [model.input.name]: tensorOf(runtime, model.input, chunk),
    });
    const data = result[model.output.name]?.data;
    if (!(data instanceof Float32Array) || data.length !== chunk.length * width) {
      throw new ClassifierError('a model gave an unexpected output');
    }
    for (let index = 0; index < chunk.length; index += 1) {
      rows.push(Array.from(data.subarray(index * width, (index + 1) * width)));
    }
  }
  return rows;
}

function modelOf(models: readonly ClassifierModel[], id: ClassifierModel['id']): ClassifierModel {
  const model = models.find((entry) => entry.id === id);
  if (model === undefined) {
    throw new ModelFilesError(MANIFEST_FILE, `no ${id} model`);
  }
  return model;
}

/**
 * The classifier on the vendored models: one session per model, created here once (D-279, D-139).
 * Calls to `score` run one at a time in this process, so concurrent jobs never run the sessions at
 * once. A file the runtime cannot load throws ModelFilesError naming it.
 */
export async function createOnnxClassifier(
  modelsDir: string,
  models: readonly ClassifierModel[],
): Promise<ImageClassifier> {
  const primary = modelOf(models, 'primary');
  const second = modelOf(models, 'second');
  const runtime = await loadRuntime();
  const options: InferenceSession.SessionOptions = {
    intraOpNumThreads: CLASSIFIER_THREADS,
    interOpNumThreads: 1,
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
  };
  const open = async (model: ClassifierModel): Promise<InferenceSession> => {
    try {
      return await runtime.InferenceSession.create(join(modelsDir, model.file), options);
    } catch {
      throw new ModelFilesError(model.file, 'the runtime could not load the file');
    }
  };
  const sessions = { primary: await open(primary), second: await open(second) };
  const outputs = { primary: primary.output, second: second.output };

  async function scoreNow(
    images: readonly Uint8Array[],
    signal: AbortSignal | undefined,
  ): Promise<ClassifierScores[]> {
    try {
      const views: Buffer[] = [];
      const owners: number[] = [];
      for (const [index, bytes] of images.entries()) {
        throwIfAborted(signal);
        const { width, height } = await sharp(bytes, INPUT_OPTIONS).metadata();
        if (width < 1 || height < 1) {
          throw new ClassifierError('an image has no size');
        }
        for (const view of viewsFor(width, height)) {
          views.push(await renderView(bytes, view));
          owners.push(index);
        }
      }
      const primaryRows = await runModel(runtime, sessions.primary, primary, views, signal);
      const secondRows = await runModel(runtime, sessions.second, second, views, signal);
      const perImage: ClassifierScores[][] = images.map(() => []);
      owners.forEach((owner, view) => {
        const first = primaryRows[view];
        const other = secondRows[view];
        if (first === undefined || other === undefined) {
          throw new ClassifierError('a view has no output');
        }
        perImage[owner]?.push(combineViewScores(first, other, outputs));
      });
      return perImage.map((scores) => maxScores(scores));
    } catch (error) {
      if (error instanceof ClassifierError) {
        throw error;
      }
      // The class only: a decoder's or the runtime's message can quote the input.
      throw new ClassifierError(`scoring failed: ${classOf(error)}`);
    }
  }

  // One run at a time: two photo jobs and a video job share the two sessions (D-139).
  let queue: Promise<unknown> = Promise.resolve();
  return {
    score(images, signal) {
      const run = queue.then(() => scoreNow(images, signal));
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
