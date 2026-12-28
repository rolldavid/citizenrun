import * as kit from '@citizenrun/cards/slide';
import { slideDesign, slideSticker } from '@citizenrun/shared/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCaptureQueue, readCapture } from './capture';
import { RENDER_TIMEOUT_MS } from './constants';
import { cssFont, paintSlide } from './paint';

describe('the capture queue on phones', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('draws one slide at a time, in order', async () => {
    const queue = createCaptureQueue();
    queue.subscribe(() => undefined);
    const first = queue.draw(slideDesign('one'), null);
    const second = queue.draw(slideDesign('two'), 'file:///fixture.jpg');
    await vi.advanceTimersByTimeAsync(0);
    const job = queue.current();
    expect(job?.design.boxes[0]?.text).toBe('one');
    job?.done('png-1');
    await expect(first).resolves.toBe('png-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.current()).toMatchObject({ photoUri: 'file:///fixture.jpg' });
    // A late answer of the first changes nothing.
    job?.done('late');
    queue.current()?.done('png-2');
    await expect(second).resolves.toBe('png-2');
    expect(queue.current()).toBeNull();
  });

  it('fails with no host, when the host goes, and after the time limit', async () => {
    const queue = createCaptureQueue();
    await expect(queue.draw(slideDesign('one'), null)).resolves.toBeNull();
    const leave = queue.subscribe(() => undefined);
    const left = queue.draw(slideDesign('two'), null);
    await vi.advanceTimersByTimeAsync(0);
    leave();
    await expect(left).resolves.toBeNull();
    queue.subscribe(() => undefined);
    const slow = queue.draw(slideDesign('three'), null);
    await vi.advanceTimersByTimeAsync(RENDER_TIMEOUT_MS);
    await expect(slow).resolves.toBeNull();
  });

  it('a slide on a photo is done only once the photo is on it', () => {
    expect(readCapture('', { photo: false, words: null })).toBe('retry');
    expect(readCapture('words', { photo: false, words: null })).toBe('done');
    expect(readCapture('words', { photo: true, words: null })).toBe('addPhoto');
    expect(readCapture('words', { photo: true, words: 'words' })).toBe('retry');
    expect(readCapture('words+photo', { photo: true, words: 'words' })).toBe('done');
  });
});

describe('the painter on the web', () => {
  function recorder() {
    const calls: unknown[][] = [];
    const target: Record<string | symbol, unknown> = {
      createLinearGradient: (...line: number[]) => {
        calls.push(['gradient', ...line]);
        return { addColorStop: (...stop: unknown[]) => calls.push(['stop', ...stop]) };
      },
    };
    const ctx = new Proxy(target, {
      get: (known, name) =>
        known[name] ??
        ((...args: unknown[]) => {
          calls.push([String(name), ...args]);
        }),
    });
    return { calls, target, ctx: ctx as unknown as CanvasRenderingContext2D };
  }

  it('paints the background, then each line where the layout puts it', () => {
    const design = slideDesign('Vote\non Tuesday', {
      background: 'dawn',
      box: { scale: 2, rotation: 90, plate: 'fill', align: 'left', font: 'anton' },
    });
    const { calls, target, ctx } = recorder();
    paintSlide(ctx, design, null, kit);
    const [box] = kit.layoutSlide(design).boxes;
    if (box?.kind !== 'text') throw new Error('the design holds a text');
    expect(calls.filter(([op]) => op === 'stop')).toHaveLength(2);
    expect(calls).toContainEqual(['fillRect', 0, 0, 1080, 1350]);
    expect(calls).toContainEqual(['rotate', Math.PI / 2]);
    expect(calls).toContainEqual(['scale', 2, 2]);
    expect(calls.filter(([op]) => op === 'roundRect')).toHaveLength(1);
    expect(calls.filter(([op]) => op === 'fillText')).toEqual(
      box.lines.map((line) => ['fillText', line.text, line.x, line.baseline]),
    );
    expect(target).toMatchObject({ font: cssFont('anton', 72), textAlign: 'left' });
    expect(target['fontKerning']).toBe('none');
  });

  it('paints a sticker between the texts it stands among, from the shapes of the layout', () => {
    vi.stubGlobal(
      'Path2D',
      class {
        readonly d: string;
        constructor(d: string) {
          this.d = d;
        }
      },
    );
    const design = slideDesign('under', { background: 'cobalt' });
    const over = slideDesign('over', { background: 'cobalt' }).boxes;
    design.boxes.push(slideSticker('Vote', { sticker: 'vote', scale: 2 }), ...over);
    const { calls, ctx } = recorder();
    paintSlide(ctx, design, null, kit);
    const sticker = kit.layoutSlide(design).boxes[1];
    if (sticker?.kind !== 'sticker') throw new Error('the second entry is a sticker');
    const paths = sticker.parts.flatMap((part) => (part.kind === 'path' ? [part] : []));
    const painted = (op: string) =>
      calls.filter(([name]) => name === op).map(([, path]) => (path as { d: string }).d);
    expect(painted('fill')).toEqual(paths.filter((p) => p.fill !== 'none').map((p) => p.d));
    expect(painted('stroke')).toEqual(paths.filter((p) => p.stroke !== undefined).map((p) => p.d));
    const said = calls.filter(([op]) => op === 'fillText').map(([, text]) => text);
    expect(said).toEqual(['under', 'Vote', 'over']);
    vi.unstubAllGlobals();
  });

  it('a photo covers the canvas from its centre and has no background over it', () => {
    const { calls, ctx } = recorder();
    const source = {} as CanvasImageSource;
    const design = slideDesign('Words', { background: null });
    paintSlide(ctx, design, { source, width: 540, height: 540 }, kit);
    expect(calls[0]).toEqual(['drawImage', source, -135, 0, 1350, 1350]);
    expect(calls.some(([op]) => op === 'fillRect')).toBe(false);
  });
});
