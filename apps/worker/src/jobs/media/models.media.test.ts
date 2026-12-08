import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { beforeAll, describe, expect, it } from 'vitest';

// The classifier files of D-279 and the manifest that pins them, checked on the runtime the
// worker image ships: one session per model with two intra-op threads.
const MODELS_DIR = fileURLToPath(new URL('../../../models/', import.meta.url));

type ModelInput = {
  name: string;
  type: 'float32' | 'uint8';
  layout: 'nhwc' | 'nchw';
  size: number;
  batch: 'dynamic' | number;
  scale: number;
  mean: [number, number, number];
  std: [number, number, number];
};
type ModelOutput = { name: string; kind: 'probabilities' | 'logits'; labels: string[] };
type Model = {
  id: 'primary' | 'second';
  file: string;
  bytes: number;
  sha256: string;
  input: ModelInput;
  output: ModelOutput;
};

const MODELS = (
  JSON.parse(readFileSync(join(MODELS_DIR, 'models.json'), 'utf8')) as { models: Model[] }
).models;

const SESSION_OPTIONS: InferenceSession.SessionOptions = {
  intraOpNumThreads: 2,
  interOpNumThreads: 1,
  executionProviders: ['cpu'],
};

// D-139's 3 GB worker cap leaves the rest to ffmpeg.
const MAX_RSS_GROWTH_MB = 1536;

const MIB = 1024 * 1024;

/** Runs a program with an argument array and no shell; resolves with its exit code and output. */
function run(command: string, args: readonly string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolveRun({ code: code ?? 1, stdout: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

function rssMb(): number {
  return process.memoryUsage.rss() / MIB;
}

let rssBeforeSessionsMb = 0;
let loaded: Promise<Map<string, InferenceSession>> | null = null;

/** Both sessions, created once for the file, as the worker creates them once per process. */
function sessions(): Promise<Map<string, InferenceSession>> {
  loaded ??= (async () => {
    const map = new Map<string, InferenceSession>();
    for (const model of MODELS) {
      map.set(
        model.id,
        await InferenceSession.create(join(MODELS_DIR, model.file), SESSION_OPTIONS),
      );
    }
    return map;
  })();
  return loaded;
}

async function sessionOf(model: Model): Promise<InferenceSession> {
  const session = (await sessions()).get(model.id);
  if (session === undefined) {
    throw new Error(`no session for ${model.id}`);
  }
  return session;
}

/** The input dimensions of a batch of `batch` images in the model's layout. */
function dimsOf(input: ModelInput, batch: number, layout = input.layout): number[] {
  return layout === 'nchw'
    ? [batch, 3, input.size, input.size]
    : [batch, input.size, input.size, 3];
}

/** A batch of mid-grey (128) images, pre-processed as the manifest records. */
function greyBatch(input: ModelInput, batch: number, layout = input.layout): Tensor {
  const dims = dimsOf(input, batch, layout);
  const count = dims.reduce((product, value) => product * value, 1);
  if (input.type === 'uint8') {
    return new Tensor('uint8', new Uint8Array(count).fill(128), dims);
  }
  const data = new Float32Array(count);
  const plane = input.size * input.size;
  for (let index = 0; index < count; index += 1) {
    const channel = layout === 'nchw' ? Math.floor(index / plane) % 3 : index % 3;
    data[index] = (128 * input.scale - (input.mean[channel] ?? 0)) / (input.std[channel] ?? 1);
  }
  return new Tensor('float32', data, dims);
}

function tensorMetadata(session: InferenceSession): InferenceSession.TensorValueMetadata {
  const metadata = session.inputMetadata[0];
  if (metadata === undefined || !metadata.isTensor) {
    throw new Error('the first input is not a tensor');
  }
  return metadata;
}

/** Whether the session runs a grey image of the given layout at the recorded size. */
async function accepts(session: InferenceSession, model: Model, layout: 'nhwc' | 'nchw') {
  try {
    await session.run({ [model.input.name]: greyBatch(model.input, 1, layout) });
    return true;
  } catch {
    return false;
  }
}

/**
 * The layout and size the session declares: from its input shape when the dimensions are numbers,
 * otherwise from the one of the two layouts it accepts at the recorded size.
 */
async function observedLayout(
  session: InferenceSession,
  model: Model,
): Promise<{ layout: string; size: number | string | undefined }> {
  const shape = tensorMetadata(session).shape;
  if (shape[1] === 3) {
    return { layout: 'nchw', size: shape[2] };
  }
  if (shape[3] === 3) {
    return { layout: 'nhwc', size: shape[1] };
  }
  const nchw = await accepts(session, model, 'nchw');
  const nhwc = await accepts(session, model, 'nhwc');
  if (nchw === nhwc) {
    return { layout: 'unknown', size: undefined };
  }
  return { layout: nchw ? 'nchw' : 'nhwc', size: model.input.size };
}

async function scores(
  model: Model,
  batch: number,
): Promise<{ dims: readonly number[]; values: number[] }> {
  const session = await sessionOf(model);
  const result = await session.run({ [model.input.name]: greyBatch(model.input, batch) });
  const output = result[model.output.name];
  if (output === undefined) {
    throw new Error(`no output ${model.output.name}`);
  }
  return { dims: output.dims, values: Array.from(output.data as Float32Array) };
}

function softmax(values: readonly number[]): number[] {
  const top = Math.max(...values);
  const exps = values.map((value) => Math.exp(value - top));
  const sum = exps.reduce((total, value) => total + value, 0);
  return exps.map((value) => value / sum);
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

/** The names ffmpeg lists in the second column of a `-filters` or `-encoders` table. */
async function listedNames(args: readonly string[]): Promise<Set<string>> {
  const { code, stdout } = await run('ffmpeg', args);
  expect(code, args.join(' ')).toBe(0);
  return new Set(stdout.split('\n').map((line) => line.trim().split(/\s+/)[1] ?? ''));
}

beforeAll(() => {
  rssBeforeSessionsMb = rssMb();
});

describe('the classifier files', () => {
  it('the classifier files match their pinned hashes', async () => {
    expect(MODELS.map((model) => model.id)).toEqual(['primary', 'second']);
    for (const model of MODELS) {
      const path = join(MODELS_DIR, model.file);
      expect(statSync(path).size, model.file).toBe(model.bytes);
      expect(await sha256Of(path), model.file).toBe(model.sha256);
    }
  });

  it('both sessions load with two threads and declare the recorded input and output', async () => {
    for (const model of MODELS) {
      const session = await sessionOf(model);
      const input = tensorMetadata(session);
      expect(input.name, model.id).toBe(model.input.name);
      expect(input.type, model.id).toBe(model.input.type);
      expect(await observedLayout(session, model), model.id).toEqual({
        layout: model.input.layout,
        size: model.input.size,
      });
      expect(session.outputNames[0], model.id).toBe(model.output.name);
    }
  });

  it('each model returns one score per recorded label', async () => {
    for (const model of MODELS) {
      const { dims, values } = await scores(model, 1);
      expect(dims, model.id).toEqual([1, model.output.labels.length]);
      const probabilities = model.output.kind === 'probabilities' ? values : softmax(values);
      for (const value of probabilities) {
        expect(value, model.id).toBeGreaterThanOrEqual(0);
        expect(value, model.id).toBeLessThanOrEqual(1);
      }
      const sum = probabilities.reduce((total, value) => total + value, 0);
      expect(Math.abs(sum - 1), model.id).toBeLessThan(0.001);
    }
  });

  it('the batch dimension matches the manifest', async () => {
    for (const model of MODELS) {
      if (model.input.batch === 'dynamic') {
        const { dims, values } = await scores(model, 4);
        expect(dims, model.id).toEqual([4, model.output.labels.length]);
        expect(values, model.id).toHaveLength(4 * model.output.labels.length);
      } else {
        expect(tensorMetadata(await sessionOf(model)).shape[0], model.id).toBe(model.input.batch);
      }
    }
  });

  it('ffmpeg in the image has what the media jobs use', async () => {
    const filters = await listedNames(['-hide_banner', '-filters']);
    expect(['zscale', 'tonemap'].filter((name) => !filters.has(name))).toEqual([]);
    const encoders = await listedNames(['-hide_banner', '-encoders']);
    expect(
      ['libx264', 'libx265', 'libvpx-vp9', 'aac', 'libopus'].filter((name) => !encoders.has(name)),
    ).toEqual([]);
    const probe = await run('ffprobe', ['-version']);
    expect(probe.code).toBe(0);
    expect(probe.stdout).toMatch(/^ffprobe version /);
  });

  it("the two sessions' peak memory is recorded", async () => {
    for (const model of MODELS) {
      for (let count = 0; count < 20; count += 1) {
        await scores(model, 1);
      }
    }
    const rssGrowthMb = Math.round(rssMb() - rssBeforeSessionsMb);
    // resourceUsage() gives the peak resident set size in kilobytes.
    const peakRssMb = Math.round(process.resourceUsage().maxRSS / 1024);
    process.stdout.write(
      `${JSON.stringify({ event: 'classifier.memory', rssGrowthMb, peakRssMb })}\n`,
    );
    expect(rssGrowthMb).toBeLessThan(MAX_RSS_GROWTH_MB);
  });
});
