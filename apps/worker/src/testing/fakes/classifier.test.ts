import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ClassifierError } from '../../lib/media/classifier.ts';
import { FakeClassifier } from './classifier.ts';

function jpeg(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 90, g: 90, b: 90 } } })
    .jpeg()
    .toBuffer();
}

describe('FakeClassifier', () => {
  it('scripts per call and per index', async () => {
    const classifier = new FakeClassifier();
    const image = await jpeg(16, 16);
    classifier.next({ nsfw: 0.5, nsfl: 0.1 });
    expect(await classifier.score([image, image, image])).toEqual([
      { nsfw: 0.5, nsfl: 0.1 },
      { nsfw: 0.5, nsfl: 0.1 },
      { nsfw: 0.5, nsfl: 0.1 },
    ]);
    classifier.next([
      { nsfw: 0.1, nsfl: 0.2 },
      { nsfw: 0.3, nsfl: 0.4 },
    ]);
    expect(await classifier.score([image, image, image])).toEqual([
      { nsfw: 0.1, nsfl: 0.2 },
      { nsfw: 0.3, nsfl: 0.4 },
      { nsfw: 0.3, nsfl: 0.4 },
    ]);
    // Nothing scripted: the default, a pass, until it is changed.
    expect(await classifier.score([image])).toEqual([{ nsfw: 0.01, nsfl: 0.01 }]);
    classifier.setDefault({ nsfw: 0.02, nsfl: 0.6 });
    expect(await classifier.score([image])).toEqual([{ nsfw: 0.02, nsfl: 0.6 }]);
  });

  it('records sizes and counts', async () => {
    const classifier = new FakeClassifier();
    await classifier.score([await jpeg(640, 480), await jpeg(1080, 810)]);
    expect(classifier.calls).toEqual([
      {
        count: 2,
        sizes: [
          { width: 640, height: 480 },
          { width: 1080, height: 810 },
        ],
      },
    ]);
  });

  it('failNext throws once', async () => {
    const classifier = new FakeClassifier();
    const image = await jpeg(8, 8);
    classifier.failNext();
    await expect(classifier.score([image])).rejects.toBeInstanceOf(ClassifierError);
    expect(await classifier.score([image])).toEqual([{ nsfw: 0.01, nsfl: 0.01 }]);
  });

  it('failAlways throws on every call, and an aborted signal is refused', async () => {
    const image = await jpeg(8, 8);
    const always = new FakeClassifier();
    always.failAlways();
    await expect(always.score([image])).rejects.toBeInstanceOf(ClassifierError);
    await expect(always.score([image])).rejects.toBeInstanceOf(ClassifierError);
    const controller = new AbortController();
    controller.abort();
    const aborted = new FakeClassifier();
    await expect(aborted.score([image], controller.signal)).rejects.toBeInstanceOf(ClassifierError);
    expect(aborted.calls).toEqual([]);
  });
});
