import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HERO_FIRST_JS, HERO_FIRST_LIMIT_MS, holdAppScripts } from './hero-first.ts';

const RUNTIME = '/_expo/static/js/web/__runtime-0a1b.js';
const ENTRY = '/_expo/static/js/web/index-2c3d.js';
const JOINED = '/_expo/static/js/first/office-4e5f.js';

function shell(scripts: string): string {
  return `<html><head></head><body><div id="root"></div>${scripts}\n</body></html>`;
}

/** What the page holds when the script runs. */
type PageState = {
  image: 'loads' | 'fails' | 'none';
  hidden?: boolean;
  paintReports?: boolean;
  joined?: boolean;
};

type PaintCallback = (list: { getEntries: () => { element: unknown }[] }) => void;

/** Runs the script on a stand-in for the page, with the two app scripts held. */
function runOn(state: PageState) {
  const added: { src: string; async: boolean; joined?: boolean }[] = [];
  const link = (href: string, joined = false) => ({ href, hasAttribute: () => joined });
  const image = {
    settle: (): void => undefined,
    decode(): Promise<void> {
      return new Promise((resolve, reject) => {
        this.settle = () => {
          if (state.image === 'fails') {
            reject(new Error('the image cannot be decoded'));
          } else {
            resolve();
          }
        };
      });
    },
  };
  let changed: () => void = () => undefined;
  let report: PaintCallback | null = null;
  class Observer {
    constructor(callback: PaintCallback) {
      if (state.paintReports !== true) {
        throw new Error('this browser reports no paint');
      }
      report = callback;
    }
    observe(): void {
      // The test reports the paint itself.
    }
  }
  runInNewContext(HERO_FIRST_JS, {
    setTimeout,
    PerformanceObserver: Observer,
    document: {
      visibilityState: state.hidden === true ? 'hidden' : 'visible',
      querySelectorAll: () => [
        link(RUNTIME),
        link(ENTRY),
        ...(state.joined === true ? [link(JOINED, true)] : []),
      ],
      querySelector: () => (state.image === 'none' ? null : image),
      createElement: () => ({
        src: '',
        async: true,
        setAttribute(this: { joined?: boolean }) {
          this.joined = true;
        },
      }),
      addEventListener: (_type: string, listener: () => void) => {
        changed = listener;
      },
      body: {
        appendChild: ({ src, async, joined }: (typeof added)[number]) => {
          added.push({ src, async, ...(joined === true ? { joined } : {}) });
        },
      },
    },
  });
  return {
    added,
    settleImage: async (): Promise<void> => {
      image.settle();
      await vi.advanceTimersByTimeAsync(0);
    },
    reportPaint: (of: 'image' | 'text'): void => {
      report?.({ getEntries: () => [{ element: of === 'image' ? image : {} }] });
    },
    hide: (): void => {
      changed();
    },
  };
}

const BOTH = [
  { src: RUNTIME, async: false },
  { src: ENTRY, async: false },
];

describe('holdAppScripts', () => {
  it('turns the scripts of the app into preloads of the same priority and adds the start', () => {
    const html = shell(
      `<script src="${RUNTIME}" defer></script><script src="${ENTRY}" defer></script>`,
    );
    expect(holdAppScripts(html)).toBe(
      shell(
        `<link rel="preload" as="script" href="${RUNTIME}" fetchpriority="low" data-os-app>` +
          `<link rel="preload" as="script" href="${ENTRY}" fetchpriority="low" data-os-app>`,
      ).replace('</body>', `<script>${HERO_FIRST_JS}</script></body>`),
    );
  });

  it('keeps the mark of the joined file', () => {
    expect(
      holdAppScripts(shell(`<script src="${JOINED}" defer data-os-joined></script>`)),
    ).toContain(
      `<link rel="preload" as="script" href="${JOINED}" fetchpriority="low" data-os-app data-os-joined>`,
    );
  });

  it('leaves every other script and a shell without the app as they are', () => {
    for (const scripts of [
      '',
      '<script>inline()</script>',
      '<script src="/other.js" defer></script>',
      `<script src="${ENTRY}"></script>`,
    ]) {
      expect(holdAppScripts(shell(scripts))).toBe(shell(scripts));
    }
  });
});

describe('the start of the app after the image of a hero', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for the paint of the image, not of a text, and adds the scripts once, in order', async () => {
    const page = runOn({ image: 'loads', paintReports: true });
    page.reportPaint('text');
    expect(page.added).toEqual([]);
    page.reportPaint('image');
    expect(page.added).toEqual(BOTH);
    await page.settleImage();
    await vi.advanceTimersByTimeAsync(HERO_FIRST_LIMIT_MS);
    expect(page.added).toEqual(BOTH);
  });

  it('starts a moment after the image is decoded where the paint is not reported', async () => {
    const page = runOn({ image: 'loads' });
    await vi.advanceTimersByTimeAsync(1_000);
    await page.settleImage();
    expect(page.added).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(page.added).toEqual(BOTH);
  });

  it('starts at once with no image, a failed one or a page in the background', async () => {
    expect(runOn({ image: 'none' }).added).toEqual(BOTH);
    expect(runOn({ image: 'loads', hidden: true }).added).toEqual(BOTH);
    const failed = runOn({ image: 'fails' });
    expect(failed.added).toEqual([]);
    await failed.settleImage();
    expect(failed.added).toEqual(BOTH);
    const left = runOn({ image: 'loads' });
    left.hide();
    expect(left.added).toEqual(BOTH);
  });

  it('adds the joined file last, with the mark the app waits by', () => {
    expect(runOn({ image: 'none', joined: true }).added).toEqual([
      ...BOTH,
      { src: JOINED, async: false, joined: true },
    ]);
  });

  it('never waits past the limit', async () => {
    const page = runOn({ image: 'loads', paintReports: true });
    await vi.advanceTimersByTimeAsync(HERO_FIRST_LIMIT_MS - 1);
    expect(page.added).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.added).toEqual(BOTH);
  });
});
