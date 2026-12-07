import { cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { color, rule } from '@/ui/tokens';

import { STATES as COMPOSER_STATES } from './composer.fixtures';
import { STATES as CROPPER_STATES } from './cropper.fixtures';
import indexSource from './index.ts?raw';
import { LazyComposer, LazyCropper } from './lazy-media-input';

// The image library draws nothing in jsdom.
vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] }),
}));

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

// Every source file of the app, as text.
const SOURCES = import.meta.glob('../../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** A value import or export of the cropper or the composer, however many lines it is written over. */
const STATIC =
  /^(import|export)(?!\s+type)[^;]*from\s+['"](\.\/|@\/ui\/components\/)(cropper|composer)['"]/m;

/** The files that may name the two modules: themselves, their tests and fixtures, and the wrappers. */
const MAY =
  /\/ui\/components\/((cropper|composer)\.[a-z.]+|lazy-media-input\.tsx|lazy-media-input\.test\.tsx)$/;

/** Where this file stands under the app's sources: a glob names each file from here. */
const HERE = 'file:///src/ui/components/';

/** A file of the scan as its path under the app's sources: `/src/ui/components/index.ts`. */
function pathOf(key: string): string {
  return new URL(key, HERE).pathname;
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Long enough for the test runner to compile the two modules, however busy the machine is. */
const COMPILED_WITHIN_MS = 60_000;

// The test runner compiles a module the first time it is asked for, which can take longer than a
// test may. Asking here leaves the wrappers as they are: each still asks for its module when it is
// first drawn, and stands its fallback in until the answer comes.
beforeAll(async () => {
  await import('./cropper');
  await import('./composer');
}, COMPILED_WITHIN_MS);

describe('the lazy media input', () => {
  it('the cropper loads on demand', async () => {
    cleanup();
    const props = CROPPER_STATES.square;
    renderWithProviders(<LazyCropper {...props} />);
    // Until the module arrives a canvas skeleton stands in its place.
    expect(screen.queryByTestId(props.testID)).toBeNull();
    const waiting = screen.getByRole('progressbar');
    expect(waiting.getAttribute('aria-label')).toBe('Loading');
    // Then the cropper's stage, and the skeleton is gone.
    const stage = await screen.findByTestId(props.testID);
    expect(stage.getAttribute('aria-label')).toBe('Crop area');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Crop shape' })).toBeTruthy();
  });

  it('the composer loads on demand', async () => {
    cleanup();
    const props = COMPOSER_STATES.typed;
    const view = renderWithProviders(<LazyComposer {...props} />);
    // Until the module arrives the bar's frame stands in its place: its ground and its top line,
    // and no control.
    expect(screen.queryByTestId(`${props.testID}-field`)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    const frame = view.container.querySelector<HTMLElement>('[style*="border-top-width"]');
    expect(frame?.style.backgroundColor).toBe(written(color.light.bg));
    expect(frame?.style.borderTopWidth).toBe(`${String(rule.hairline)}px`);
    expect(frame?.style.borderTopColor).toBe(written(color.light.ruleSoft));
    expect(frame?.childElementCount).toBe(0);
    // Then the bar, with its field and its send button.
    const field = await screen.findByTestId(`${props.testID}-field`);
    expect((field as HTMLTextAreaElement).value).toBe(props.value);
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('no static import', () => {
    const files = Object.keys(SOURCES).map((key) => ({
      path: pathOf(key),
      text: SOURCES[key] ?? '',
    }));
    // The scan reads the whole app, this folder and the screens alike.
    expect(files.length).toBeGreaterThan(200);
    const paths = files.map((file) => file.path);
    expect(paths).toContain('/src/ui/components/index.ts');
    expect(paths).toContain('/src/ui/components/cropper.tsx');
    expect(paths).toContain('/src/features/dev/screens/gallery-screen.tsx');
    const offenders = files
      .filter((file) => !MAY.test(file.path) && STATIC.test(file.text))
      .map((file) => file.path);
    expect(offenders).toEqual([]);
    // The files let off are the two modules, their fixtures and tests, and the wrappers. A glob
    // leaves out the file that holds it, so this test is not among them.
    expect(paths.filter((path) => MAY.test(path)).sort()).toEqual([
      '/src/ui/components/composer.fixtures.tsx',
      '/src/ui/components/composer.test.tsx',
      '/src/ui/components/composer.tsx',
      '/src/ui/components/cropper.fixtures.tsx',
      '/src/ui/components/cropper.test.tsx',
      '/src/ui/components/cropper.tsx',
      '/src/ui/components/lazy-media-input.tsx',
    ]);
    // The pattern does catch what it is for, on one line and over several.
    expect(STATIC.test("import { Cropper } from './cropper';")).toBe(true);
    expect(STATIC.test("export * from './composer';")).toBe(true);
    expect(STATIC.test("import {\n  Composer,\n} from '@/ui/components/composer';")).toBe(true);
    expect(STATIC.test("import type { CropperProps } from './cropper';")).toBe(false);
    expect(STATIC.test("import { frameFor } from './cropper-geometry';")).toBe(false);

    // `@/ui` takes the two wrappers and the two props types, and neither component as a value.
    const named = indexSource
      .split('\n')
      .filter((line) => /['"]\.\/(cropper|composer)['"]/.test(line));
    expect(named).toEqual([
      "export type { CropperProps } from './cropper';",
      "export type { ComposerProps } from './composer';",
    ]);
    expect(indexSource).toContain(
      "export { LazyCropper, LazyComposer } from './lazy-media-input';",
    );
    expect(indexSource).not.toMatch(/cropper-geometry/);
  });
});
