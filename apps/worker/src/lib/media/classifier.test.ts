import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ModelFilesError,
  combineViewScores,
  maxScores,
  readModelManifest,
  softmax,
  viewsFor,
} from './classifier.ts';
import type { ModelOutput } from './classifier.ts';
import { T_HIGH, T_LOW } from './classifier-thresholds.ts';

// The classifier's pure parts and its manifest; no model file is loaded here.

const MODELS_DIR = fileURLToPath(new URL('../../../models/', import.meta.url));

const PRIMARY: ModelOutput = {
  name: 'probabilities',
  kind: 'probabilities',
  labels: ['NSFW', 'NSFL', 'SFW'],
};
const SECOND: ModelOutput = { name: 'logits', kind: 'probabilities', labels: ['normal', 'nsfw'] };

const folders: string[] = [];

afterEach(async () => {
  for (const folder of folders.splice(0)) {
    await rm(folder, { recursive: true, force: true });
  }
});

/** A models folder holding only a changed copy of the committed manifest. */
async function manifestWith(change: (manifest: { models: Record<string, unknown>[] }) => void) {
  const manifest = JSON.parse(await readFile(join(MODELS_DIR, 'models.json'), 'utf8')) as {
    models: Record<string, unknown>[];
  };
  change(manifest);
  const folder = await mkdtemp(join(tmpdir(), 'classifier-manifest-'));
  folders.push(folder);
  await writeFile(join(folder, 'models.json'), JSON.stringify(manifest));
  return folder;
}

async function refusal(folder: string): Promise<unknown> {
  return readModelManifest(folder).then(
    () => null,
    (error: unknown) => error,
  );
}

function inputOf(model: Record<string, unknown> | undefined): Record<string, unknown> {
  return (model?.input ?? {}) as Record<string, unknown>; // the committed manifest has an input
}

function outputOf(model: Record<string, unknown> | undefined): Record<string, unknown> {
  return (model?.output ?? {}) as Record<string, unknown>; // the committed manifest has an output
}

describe('the image classifier', () => {
  it('views of a square and a near-square image', () => {
    expect(viewsFor(1000, 1000)).toEqual([{ kind: 'whole' }]);
    expect(viewsFor(1499, 1000)).toEqual([{ kind: 'whole' }]);
    expect(viewsFor(1000, 1499)).toEqual([{ kind: 'whole' }]);
  });

  it('views of a wide image', () => {
    expect(viewsFor(1500, 1000)).toEqual([
      { kind: 'whole' },
      { kind: 'crop', left: 0, top: 0, side: 1000 },
      { kind: 'crop', left: 250, top: 0, side: 1000 },
      { kind: 'crop', left: 500, top: 0, side: 1000 },
    ]);
  });

  it('views of a tall image', () => {
    expect(viewsFor(720, 1280)).toEqual([
      { kind: 'whole' },
      { kind: 'crop', left: 0, top: 0, side: 720 },
      { kind: 'crop', left: 0, top: 280, side: 720 },
      { kind: 'crop', left: 0, top: 560, side: 720 },
    ]);
  });

  it('softmax', () => {
    expect(softmax([0, 0])).toEqual([0.5, 0.5]);
    expect(softmax([1000, 0])).toEqual([1, 0]);
    const spread = softmax([2, 1, 0]);
    expect(spread.reduce((total, value) => total + value, 0)).toBeCloseTo(1, 12);
    expect(spread[0]).toBeGreaterThan(spread[1] ?? 1);
  });

  it('the second model can raise nsfw but never nsfl', () => {
    expect(
      combineViewScores([0.1, 0.05, 0.85], [0.8, 0.2], { primary: PRIMARY, second: SECOND }),
    ).toEqual({ nsfw: 0.2, nsfl: 0.05 });
    // The primary's own order is honoured: labels are found by name.
    const reordered: ModelOutput = { ...PRIMARY, labels: ['SFW', 'nsfl', 'nsfw'] };
    expect(
      combineViewScores([0.85, 0.05, 0.1], [0.95, 0.05], { primary: reordered, second: SECOND }),
    ).toEqual({ nsfw: 0.1, nsfl: 0.05 });
    // A high second-model score never moves nsfl.
    expect(
      combineViewScores([0.01, 0.02, 0.97], [0.01, 0.99], { primary: PRIMARY, second: SECOND }),
    ).toEqual({ nsfw: 0.99, nsfl: 0.02 });
    // Logits go through softmax once; probabilities never do.
    const logits: ModelOutput = { ...SECOND, kind: 'logits' };
    expect(
      combineViewScores([0.1, 0.05, 0.85], [0, 0], { primary: PRIMARY, second: logits }).nsfw,
    ).toBe(0.5);
    expect(
      combineViewScores([0.1, 0.05, 0.85], [0.3, 0.3], { primary: PRIMARY, second: SECOND }).nsfw,
    ).toBe(0.3);
  });

  it('the highest view wins', () => {
    expect(
      maxScores([
        { nsfw: 0.05, nsfl: 0.01 },
        { nsfw: 0.3, nsfl: 0.02 },
        { nsfw: 0.1, nsfl: 0.4 },
        { nsfw: 0.08, nsfl: 0.03 },
      ]),
    ).toEqual({ nsfw: 0.3, nsfl: 0.4 });
    expect(maxScores([])).toEqual({ nsfw: 0, nsfl: 0 });
  });

  it('the committed manifest parses', async () => {
    const models = await readModelManifest(MODELS_DIR);
    expect(models.map((model) => model.id)).toEqual(['primary', 'second']);
    for (const model of models) {
      expect(model.input.size).toBe(224);
      expect(model.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(model.bytes).toBeGreaterThan(0);
      // Provenance is read by people, not kept by the classifier.
      expect(Object.keys(model).sort()).toEqual(
        ['bytes', 'file', 'id', 'input', 'output', 'sha256'].sort(),
      );
    }
  });

  it('a bad manifest is refused', async () => {
    const bad = [
      await manifestWith((manifest) => {
        const input = inputOf(manifest.models[0]);
        input.type = 'uint8';
        input.scale = 1 / 255;
      }),
      await manifestWith((manifest) => {
        outputOf(manifest.models[0]).labels = ['NSFW', 'SFW', 'OTHER'];
      }),
      await manifestWith((manifest) => {
        const [first] = manifest.models;
        manifest.models.push({ ...first, id: 'primary' });
      }),
      await manifestWith((manifest) => {
        inputOf(manifest.models[1]).std = [0.5, 0, 0.5];
      }),
      await manifestWith((manifest) => {
        inputOf(manifest.models[1]).size = 256;
      }),
      await manifestWith((manifest) => {
        const [first] = manifest.models;
        if (first !== undefined) {
          first.file = '../elsewhere.onnx';
        }
      }),
      await manifestWith((manifest) => {
        const [first] = manifest.models;
        if (first !== undefined) {
          first.id = 'second';
        }
      }),
    ];
    for (const folder of bad) {
      const error = await refusal(folder);
      expect(error).toBeInstanceOf(ModelFilesError);
      expect((error as ModelFilesError).file).toBe('models.json'); // checked by the line above
    }
    const missing = await mkdtemp(join(tmpdir(), 'classifier-manifest-'));
    folders.push(missing);
    expect(await refusal(missing)).toBeInstanceOf(ModelFilesError);
  });

  it('the thresholds are the published defaults', () => {
    expect(T_LOW).toBe(0.2);
    expect(T_HIGH).toBe(0.85);
  });
});
