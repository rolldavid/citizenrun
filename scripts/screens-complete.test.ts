import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// TEST-screens-capture: every screen fixture has a capture entry, and every fixture entry names a
// fixture that exists. routes.ts is read as text, so its ids and paths are single-quoted literals.
// Every section of the gallery has a capture entry too; the gallery's source is read as text as
// well, so each section's kebab name is a single-quoted literal. An entry that is captured at some
// viewports only lists them as single-quoted literals, each one a viewport of the capture's config.
// Every screen is captured once at 130% text too, on a fixture that is itself captured, and so are
// the pages the server writes. An entry a function builds has no literal to read, so these last
// checks load the list the capture runs.

type RouteEntry = { id: string; path: string };
type CapturedEntry = RouteEntry & { auth: string; prepare?: unknown };
type ViewportList = { id: string; viewports: string[] };

const ROOT = repoRoot();
const ROUTES_FILE = 'apps/mobile/e2e/screens/routes.ts';
const CAPTURE_CONFIG_FILE = 'apps/mobile/playwright.screens.config.ts';
const FEATURES_DIR = 'apps/mobile/src/features';
const GALLERY_FILE = 'apps/mobile/src/features/dev/screens/gallery-screen.tsx';
const FIXTURE_PREFIX = '/dev/screens/';
/** SCR-dev-screens' `unknownPair` capture: a pair no screen registers, drawn as not found. */
const UNKNOWN_PAIR_PATH = '/dev/screens/none/none';
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The `{ id: '...', path: '...' }` pairs of a routes file, in order. */
function parseRouteEntries(source: string): RouteEntry[] {
  return [...source.matchAll(/\{\s*id:\s*'([^']*)',\s*path:\s*'([^']*)'/g)].map((match) => ({
    id: match[1] ?? '',
    path: match[2] ?? '',
  }));
}

/** How many objects of a routes file open with an `id:` value, however it is written; the type has none. */
function idFieldCount(source: string): number {
  return [...source.matchAll(/\{\s*id:(?!\s*string\b)/g)].length;
}

/** The entries of a routes file that list the viewports they are captured at, with each list in
 *  the order it is written. */
function viewportLists(source: string): ViewportList[] {
  return [
    ...source.matchAll(
      /\{\s*id:\s*'([^']*)',\s*path:\s*'[^']*',[^{}]*?\bviewports:\s*\[([^\]]*)\]/g,
    ),
  ].map((match) => ({
    id: match[1] ?? '',
    viewports: [...(match[2] ?? '').matchAll(/'([^']*)'/g)].map((each) => each[1] ?? ''),
  }));
}

/** How many objects of a routes file carry a `viewports:` value, however it is written; the type's
 *  own field is optional, `viewports?:`. */
function viewportsFieldCount(source: string): number {
  return [...source.matchAll(/\bviewports:/g)].length;
}

/** The viewports a capture config gives its projects: each `size: '<width>x<height>'`, in order. */
function captureViewports(source: string): string[] {
  return [...source.matchAll(/\bsize:\s*'(\d+x\d+)'/g)].map((match) => match[1] ?? '');
}

/** The lists that name no viewport, a viewport the capture has not, or one viewport twice. */
function badViewportLists(
  lists: readonly ViewportList[],
  viewports: readonly string[],
): ViewportList[] {
  return lists.filter(
    (list) =>
      list.viewports.length === 0 ||
      list.viewports.some((each) => !viewports.includes(each)) ||
      new Set(list.viewports).size !== list.viewports.length,
  );
}

/** The names of a fixtures module's `export const` declarations, in order. */
function fixtureExports(source: string): string[] {
  return [...source.matchAll(/^export const ([A-Za-z_$][\w$]*)/gm)].map((match) => match[1] ?? '');
}

/** The `/dev/screens/<screen>/<fixture>` part of an entry's path, or null for any other path. */
function fixturePath(path: string): { screen: string; fixture: string } | null {
  const bare = path.split('?')[0] ?? '';
  if (!bare.startsWith(FIXTURE_PREFIX)) {
    return null;
  }
  const parts = bare.slice(FIXTURE_PREFIX.length).split('/');
  if (parts.length !== 2 || parts[0] === '' || parts[1] === '') {
    return null;
  }
  return { screen: parts[0] ?? '', fixture: parts[1] ?? '' };
}

/** The fixtures that no entry opens: no entry's path is `/dev/screens/<screen>/<that name>`. */
function missingFixtureEntries(
  fixtures: readonly string[],
  entries: readonly RouteEntry[],
): string[] {
  const opened = new Set(
    entries.flatMap((entry) => {
      const found = fixturePath(entry.path);
      return found === null ? [] : [found.fixture];
    }),
  );
  return fixtures.filter((fixture) => !opened.has(fixture));
}

/** The entries under `/dev/screens/` whose fixture does not exist, or whose path is malformed; the
 *  unknown-pair entry names no fixture on purpose. */
function danglingEntries(
  entries: readonly RouteEntry[],
  fixtures: readonly string[],
): RouteEntry[] {
  const known = new Set(fixtures);
  return entries.filter((entry) => {
    if (!entry.path.startsWith(FIXTURE_PREFIX) || entry.path === UNKNOWN_PAIR_PATH) {
      return false;
    }
    const found = fixturePath(entry.path);
    return found === null || !known.has(found.fixture);
  });
}

/** What a gallery entry's path starts with when it draws one section. */
const GALLERY_SECTION_PREFIX = '/dev/gallery?only=';
/** What follows a gallery section's path in its entry at 130% text. */
const GALLERY_TEXT_SCALE = '&textScale=1.3';
const TEXT_SCALE_ID = '-x130';

/** The gallery's one-section entries, an open overlay among them, that have no entry at 130% text:
 *  the same id followed by `-x130`, on the same path followed by `&textScale=1.3`. */
function missingGalleryTextScale(entries: readonly RouteEntry[]): RouteEntry[] {
  return entries.filter(
    (entry) =>
      entry.path.startsWith(GALLERY_SECTION_PREFIX) &&
      !entry.path.includes('textScale=') &&
      !entries.some(
        (other) =>
          other.id === `${entry.id}${TEXT_SCALE_ID}` &&
          other.path === `${entry.path}${GALLERY_TEXT_SCALE}`,
      ),
  );
}

/** The gallery's one-section entries at 130% text that repeat no entry at 100%: the id without
 *  `-x130` on the path without `&textScale=1.3`. */
function strayGalleryTextScale(entries: readonly RouteEntry[]): RouteEntry[] {
  return entries.filter(
    (entry) =>
      entry.path.startsWith(GALLERY_SECTION_PREFIX) &&
      entry.path.includes('textScale=') &&
      !(
        entry.id.endsWith(TEXT_SCALE_ID) &&
        entry.path.endsWith(GALLERY_TEXT_SCALE) &&
        entries.some(
          (other) =>
            other.id === entry.id.slice(0, -TEXT_SCALE_ID.length) &&
            other.path === entry.path.slice(0, -GALLERY_TEXT_SCALE.length),
        )
      ),
  );
}

/** The query of a screen's or the whole gallery's entry at 130% text. */
const SCREEN_TEXT_SCALE = '?textScale=1.3';

/** The screens whose fixtures are captured at 100% but that have no entry at 130% text, or more
 *  than one: an id ending `-x130` on one of the screen's fixtures followed by `?textScale=1.3`. */
function badScreenTextScale(entries: readonly RouteEntry[]): string[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const found = fixturePath(entry.path);
    if (found === null || entry.path === UNKNOWN_PAIR_PATH) {
      continue;
    }
    const at130 =
      entry.id.endsWith(TEXT_SCALE_ID) &&
      entry.path === `${FIXTURE_PREFIX}${found.screen}/${found.fixture}${SCREEN_TEXT_SCALE}`;
    counts.set(found.screen, (counts.get(found.screen) ?? 0) + (at130 ? 1 : 0));
  }
  return [...counts]
    .filter(([, count]) => count !== 1)
    .map(([screen, count]) => `${screen}: ${String(count)}`);
}

/** The entries at 130% text whose path without the text scale is no other entry's path. */
function strayTextScale(entries: readonly RouteEntry[]): RouteEntry[] {
  return entries.filter(
    (entry) =>
      entry.id.endsWith(TEXT_SCALE_ID) &&
      !entries.some(
        (other) =>
          other !== entry &&
          [`${other.path}${SCREEN_TEXT_SCALE}`, `${other.path}${GALLERY_TEXT_SCALE}`].includes(
            entry.path,
          ),
      ),
  );
}

/** The pages the server writes whole, each on its own address. */
const DOCUMENT_ENTRIES: readonly RouteEntry[] = [
  { id: 'legal-privacy', path: '/privacy' },
  { id: 'legal-terms', path: '/terms' },
  { id: 'legal-content-policy', path: '/content-policy' },
  { id: 'doc-child-safety', path: '/child-safety' },
  { id: 'doc-delete-account', path: '/delete-account' },
  { id: 'doc-dmca', path: '/dmca' },
  { id: 'doc-support', path: '/support' },
  { id: 'doc-report-intimate-image', path: '/report-intimate-image' },
  { id: 'doc-credits', path: '/credits' },
  { id: 'doc-unsubscribe-invalid', path: '/unsubscribe?token=invalid' },
  { id: 'doc-not-me-invalid', path: '/not-me' },
];

/** The public pages as the server writes them, before the app takes over. */
const HERO_IDS = ['public-hero-office', 'public-hero-candidate', 'public-hero-user'] as const;

/** An id that names when a screen was built, not what it shows. */
const STAGE_NAME = /\bm\d{2}\b|stage|milestone/i;

/** The first load of the capture's list brings the browser test library with it. */
const LOAD_TIMEOUT_MS = 60_000;

/** What the id of a gallery section's entry starts with. */
const GALLERY_SECTION_ID = 'dev-gallery-section-';

/** The kebab names of the sections a gallery source lists, in the order they are written: the
 *  second literal of a call to one of its `...Section` helpers, or a `slug:` literal. */
function gallerySectionSlugs(source: string): string[] {
  return [
    ...source.matchAll(/\b\w*[sS]ection(?:<\w+>)?\(\s*'[^']*',\s*'([^']*)'|\bslug:\s*'([^']*)'/g),
  ].map((match) => match[1] ?? match[2] ?? '');
}

/** How many sections a gallery source lists, however each is written: every element of its
 *  `GALLERY_SECTIONS` array opens a line at the array's own indent. */
function gallerySectionCount(source: string): number {
  const list = /const GALLERY_SECTIONS\b[^=]*=\s*\[\n([\s\S]*?)\n\];/.exec(source)?.[1] ?? '';
  return [...list.matchAll(/^ {2}[A-Za-z{]/gm)].length;
}

/** The gallery sections with no entry of their own: `dev-gallery-section-<slug>` on
 *  `/dev/gallery?only=<slug>`. */
function missingGallerySections(
  slugs: readonly string[],
  entries: readonly RouteEntry[],
): string[] {
  return slugs.filter(
    (slug) =>
      !entries.some(
        (entry) =>
          entry.id === `${GALLERY_SECTION_ID}${slug}` &&
          entry.path === `${GALLERY_SECTION_PREFIX}${slug}`,
      ),
  );
}

/** The gallery's one-section entries, at either text size, whose path names no section. */
function unknownGallerySections(
  slugs: readonly string[],
  entries: readonly RouteEntry[],
): RouteEntry[] {
  const known = new Set(slugs);
  return entries.filter(
    (entry) =>
      entry.path.startsWith(GALLERY_SECTION_PREFIX) &&
      !known.has(entry.path.slice(GALLERY_SECTION_PREFIX.length).split('&')[0] ?? ''),
  );
}

/**
 * The fixture modules whose view-models come before their screens: a module waits here until the
 * stage that draws its screen gives it its entries and takes it off this list. A module on the list
 * whose fixtures already have an entry fails the check, so the list only shrinks.
 */
const AWAITING_SCREEN_MODULES: readonly string[] = [];

/** Fixtures of a captured screen that draw a system screen not drawn yet, on the same terms. */
const AWAITING_SCREEN_FIXTURES: readonly string[] = [];

/** The folders of a feature that hold screen fixtures: its view-models, and its screens' fixtures
 *  for a screen whose states are drawn without a view-model hook of their own. */
const FIXTURE_DIRS = ['view-models', 'screens/__fixtures__'] as const;

/** Every `apps/mobile/src/features/*\/<fixture dir>/*.fixtures.ts`, repository-relative. */
function fixtureFiles(): string[] {
  const featuresDir = join(ROOT, FEATURES_DIR);
  return readdirSync(featuresDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((feature) =>
      FIXTURE_DIRS.flatMap((sub) => {
        const dir = join(featuresDir, feature.name, sub);
        if (!existsSync(dir)) {
          return [];
        }
        return readdirSync(dir)
          .filter((name) => name.endsWith('.fixtures.ts'))
          .map((name) => `${FEATURES_DIR}/${feature.name}/${sub}/${name}`);
      }),
    )
    .sort();
}

/** What a typed screen shell carries until its screen is drawn: its id ends with it. */
const TYPED_SHELL_MARKER = 'typed-shell';
/** A test names the marker to check that it is gone; only the code that renders a screen counts. */
const TEST_SOURCE = /\.test\.tsx?$/;

type SourceFile = { path: string; source: string };

/** The screen files that still hold a typed shell: their source names the marker. Tests are left out. */
function typedShells(files: readonly SourceFile[]): string[] {
  return files
    .filter((file) => !TEST_SOURCE.test(file.path) && file.source.includes(TYPED_SHELL_MARKER))
    .map((file) => file.path);
}

/** Every file under `apps/mobile/src/features/*\/screens/`, at any depth, with its source. */
function screenFiles(): SourceFile[] {
  const featuresDir = join(ROOT, FEATURES_DIR);
  return readdirSync(featuresDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((feature) => {
      const dir = join(featuresDir, feature.name, 'screens');
      if (!existsSync(dir)) {
        return [];
      }
      return readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .map((name) => `${FEATURES_DIR}/${feature.name}/screens/${name}`)
        .filter((path) => statSync(join(ROOT, path)).isFile());
    })
    .sort()
    .map((path) => ({ path, source: readFileSync(join(ROOT, path), 'utf8') }));
}

describe('the pure checks', () => {
  const SHELL_SOURCE = {
    path: 'apps/mobile/src/features/hello/screens/hello-screen.tsx',
    source: '<View testID="hello.screen-typed-shell" />',
  };
  const DRAWN_SOURCE = {
    path: 'apps/mobile/src/features/hello/screens/other-screen.tsx',
    source: '<Screen testID="hello.screen" />',
  };

  it('typedShells names a screen file that still holds a typed shell', () => {
    expect(typedShells([SHELL_SOURCE, DRAWN_SOURCE])).toEqual([SHELL_SOURCE.path]);
  });

  it('typedShells passes screen files with no typed shell', () => {
    expect(typedShells([DRAWN_SOURCE])).toEqual([]);
    // A test that checks the marker is gone is not a shell.
    const test = {
      path: 'apps/mobile/src/features/hello/screens/hello-screen.test.tsx',
      source: 'expect(document.querySelector(\'[data-testid$="typed-shell"]\')).toBeNull();',
    };
    expect(typedShells([test, DRAWN_SOURCE])).toEqual([]);
  });

  const ROUTES = `
    export const SCREENS: ScreenEntry[] = [
      { id: 'dev-gallery', path: '/dev/gallery', auth: 'none', prepare: waitForGallery },
      {
        id: 'hello-hello-ready',
        path: '/dev/screens/hello/helloReady',
        auth: 'none',
      },
      { id: 'hello-hello-gone', path: '/dev/screens/hello/helloGone', auth: 'none' },
      { id: 'hello-hello-ready-x130', path: '/dev/screens/hello/helloReady?textScale=1.3', auth: 'none' },
    ];
  `;

  it('parseRouteEntries reads each id and path, one line or several', () => {
    expect(parseRouteEntries(ROUTES)).toEqual([
      { id: 'dev-gallery', path: '/dev/gallery' },
      { id: 'hello-hello-ready', path: '/dev/screens/hello/helloReady' },
      { id: 'hello-hello-gone', path: '/dev/screens/hello/helloGone' },
      { id: 'hello-hello-ready-x130', path: '/dev/screens/hello/helloReady?textScale=1.3' },
    ]);
    expect(idFieldCount(ROUTES)).toBe(4);
  });

  it('counts an entry written with double quotes, which parseRouteEntries leaves out', () => {
    const source = `type ScreenEntry = { id: string; path: string };\n{ id: "dev-x", path: "/dev/x" }`;
    expect(parseRouteEntries(source)).toEqual([]);
    expect(idFieldCount(source)).toBe(1);
  });

  it('viewportLists reads the viewports an entry is captured at, and no other entry', () => {
    const source = `
      export type ScreenEntry = { id: string; path: string; viewports?: readonly ScreenViewport[] };
      export const SCREENS: ScreenEntry[] = [
        {
          id: 'dev-gallery',
          path: '/dev/gallery',
          auth: 'none',
          viewports: ['820x1180', '1440x900'],
          prepare: waitForGallery,
        },
        { id: 'dev-art', path: '/dev/art', auth: 'none' },
        { id: 'dev-wide', path: '/dev/wide', auth: 'none', viewports: ['1440x900'] },
      ];
    `;
    expect(viewportLists(source)).toEqual([
      { id: 'dev-gallery', viewports: ['820x1180', '1440x900'] },
      { id: 'dev-wide', viewports: ['1440x900'] },
    ]);
    expect(viewportsFieldCount(source)).toBe(2);
  });

  it('counts a viewport list that is no literal, which viewportLists leaves out', () => {
    const source = `
      { id: 'dev-gallery', path: '/dev/gallery', auth: 'none', viewports: WIDE },
      { id: 'dev-wide', path: '/dev/wide', auth: 'none', viewports: ['1440x900'] },
    `;
    expect(viewportLists(source)).toEqual([{ id: 'dev-wide', viewports: ['1440x900'] }]);
    expect(viewportsFieldCount(source)).toBe(2);
  });

  it('captureViewports reads the size of each viewport of a capture config', () => {
    const source = `
      const VIEWPORTS = [
        { size: '360x740', width: 360, height: 740, deviceScaleFactor: 2 },
        { size: '1440x900', width: 1440, height: 900, deviceScaleFactor: 1 },
      ] as const;
    `;
    expect(captureViewports(source)).toEqual(['360x740', '1440x900']);
  });

  it('badViewportLists reports an empty list, an unknown viewport and a repeated one', () => {
    const viewports = ['360x740', '820x1180', '1440x900'];
    const wide = { id: 'dev-gallery', viewports: ['820x1180', '1440x900'] };
    const empty = { id: 'dev-empty', viewports: [] };
    const unknown = { id: 'dev-unknown', viewports: ['1440x900', '390x844'] };
    const twice = { id: 'dev-twice', viewports: ['1440x900', '1440x900'] };
    expect(badViewportLists([wide, empty, unknown, twice], viewports)).toEqual([
      empty,
      unknown,
      twice,
    ]);
    expect(badViewportLists([wide], viewports)).toEqual([]);
  });

  it('fixtureExports reads every exported constant and nothing else', () => {
    const source = [
      "import type { HelloVm } from './hello';",
      'export type HelloFixture = HelloVm;',
      "export const helloReady: HelloVm = { status: 'ready' };",
      'const helper = 1;',
      'export const helloOffline = { ...helloReady };',
      'export function notAFixture() {}',
    ].join('\n');
    expect(fixtureExports(source)).toEqual(['helloReady', 'helloOffline']);
  });

  it('missingFixtureEntries reports a fixture with no entry', () => {
    const entries = parseRouteEntries(ROUTES);
    expect(missingFixtureEntries(['helloReady', 'helloOffline'], entries)).toEqual([
      'helloOffline',
    ]);
    expect(missingFixtureEntries(['helloReady'], entries)).toEqual([]);
  });

  it('a gallery entry or a text-scale entry does not count as a fixture of its own', () => {
    const entries = parseRouteEntries(ROUTES);
    expect(missingFixtureEntries(['gallery'], entries)).toEqual(['gallery']);
  });

  it('danglingEntries reports an entry whose fixture does not exist', () => {
    const entries = parseRouteEntries(ROUTES);
    expect(danglingEntries(entries, ['helloReady'])).toEqual([
      { id: 'hello-hello-gone', path: '/dev/screens/hello/helloGone' },
    ]);
    expect(danglingEntries(entries, ['helloReady', 'helloGone'])).toEqual([]);
  });

  it('a text-scale entry matches the fixture it opens', () => {
    const entries = [
      { id: 'hello-hello-ready-x130', path: '/dev/screens/hello/helloReady?textScale=1.3' },
    ];
    expect(missingFixtureEntries(['helloReady'], entries)).toEqual([]);
    expect(danglingEntries(entries, ['helloReady'])).toEqual([]);
  });

  it('danglingEntries does not report the unknown-pair entry', () => {
    const entries = [
      { id: 'dev-screens-unknown-pair', path: '/dev/screens/none/none' },
      { id: 'hello-none', path: '/dev/screens/hello/none' },
    ];
    expect(danglingEntries(entries, ['helloReady'])).toEqual([
      { id: 'hello-none', path: '/dev/screens/hello/none' },
    ]);
  });

  it('missingGalleryTextScale reports a gallery section or overlay with no entry at 130% text', () => {
    const section = { id: 'dev-gallery-section-text', path: '/dev/gallery?only=text' };
    const overlay = { id: 'dev-gallery-toast-error', path: '/dev/gallery?only=toast' };
    const sectionAt130 = {
      id: 'dev-gallery-section-text-x130',
      path: '/dev/gallery?only=text&textScale=1.3',
    };
    expect(missingGalleryTextScale([section, overlay, sectionAt130])).toEqual([overlay]);
    // The whole gallery and a screen's fixture are not sections of the gallery.
    expect(
      missingGalleryTextScale([
        { id: 'dev-gallery', path: '/dev/gallery' },
        { id: 'hello-hello-ready', path: '/dev/screens/hello/helloReady' },
      ]),
    ).toEqual([]);
    // The id and the path must both be the section's own.
    expect(
      missingGalleryTextScale([
        section,
        { id: 'dev-gallery-section-text-130', path: '/dev/gallery?only=text&textScale=1.3' },
      ]),
    ).toEqual([section]);
    expect(
      missingGalleryTextScale([
        section,
        { id: 'dev-gallery-section-text-x130', path: '/dev/gallery?textScale=1.3&only=text' },
      ]),
    ).toEqual([section]);
  });

  it('strayGalleryTextScale reports a 130% gallery entry that repeats no entry at 100%', () => {
    const section = { id: 'dev-gallery-section-text', path: '/dev/gallery?only=text' };
    const sectionAt130 = {
      id: 'dev-gallery-section-text-x130',
      path: '/dev/gallery?only=text&textScale=1.3',
    };
    const stray = {
      id: 'dev-gallery-section-rule-x130',
      path: '/dev/gallery?only=rule&textScale=1.3',
    };
    expect(strayGalleryTextScale([section, sectionAt130, stray])).toEqual([stray]);
    // An entry of another section's id on this section's path is not its repeat.
    const crossed = {
      id: 'dev-gallery-section-rule-x130',
      path: '/dev/gallery?only=text&textScale=1.3',
    };
    expect(strayGalleryTextScale([section, crossed])).toEqual([crossed]);
    // The whole gallery at 130% is not a section.
    expect(
      strayGalleryTextScale([{ id: 'dev-gallery-text-130', path: '/dev/gallery?textScale=1.3' }]),
    ).toEqual([]);
  });

  const GALLERY = `
    function shellsSection(): GallerySection {
      return { id: 'Shells', slug: 'shells', cell: 'full' };
    }

    function section<P extends object>(
      id: string,
      slug: string,
    ): GallerySection {
      return { id, slug };
    }

    const GALLERY_SECTIONS: readonly GallerySection[] = [
      shellsSection(),
      section('C-Text', 'text', 'wide', Text, textFixtures),
      // A specimen the gallery draws itself.
      specimenSection('C-Sheet', 'sheet', Object.keys(SHEET_STATES), (state) => {
        return <SheetSpecimen state={state} />;
      }),
      fixtureSection<PopoverProps>(
        'C-Popover',
        'popover',
        'wide',
      ),
      {
        id: 'C-IssueTile',
        slug: 'issue-tile',
        cell: 'wide',
      },
    ];
  `
    .split('\n')
    .map((line) => line.slice(4))
    .join('\n');

  it('gallerySectionSlugs reads the kebab name of a section, however the section is written', () => {
    expect(gallerySectionSlugs(GALLERY)).toEqual([
      'shells',
      'text',
      'sheet',
      'popover',
      'issue-tile',
    ]);
    expect(gallerySectionCount(GALLERY)).toBe(5);
  });

  it('counts a section whose kebab name is no literal, which gallerySectionSlugs leaves out', () => {
    const source = [
      'const GALLERY_SECTIONS: readonly GallerySection[] = [',
      "  section('C-Text', 'text', 'wide', Text, textFixtures),",
      "  section('C-Rule', RULE_SLUG, 'wide', Rule, ruleFixtures),",
      '  ruleSection(),',
      '];',
    ].join('\n');
    expect(gallerySectionSlugs(source)).toEqual(['text']);
    expect(gallerySectionCount(source)).toBe(3);
  });

  it('missingGallerySections reports a section with no entry of its own', () => {
    const entries = [
      { id: 'dev-gallery', path: '/dev/gallery' },
      { id: 'dev-gallery-section-text', path: '/dev/gallery?only=text' },
      { id: 'dev-gallery-section-text-x130', path: '/dev/gallery?only=text&textScale=1.3' },
      // An open overlay over its section, and a section's entry at 130% text, are not the
      // section's own entry.
      { id: 'dev-gallery-sheet-open', path: '/dev/gallery?only=sheet' },
      { id: 'dev-gallery-section-rule-x130', path: '/dev/gallery?only=rule&textScale=1.3' },
    ];
    expect(missingGallerySections(['text', 'sheet', 'rule'], entries)).toEqual(['sheet', 'rule']);
    expect(missingGallerySections(['text'], entries)).toEqual([]);
    // The id and the path must both be the section's own.
    expect(
      missingGallerySections(
        ['text', 'rule'],
        [
          { id: 'dev-gallery-section-text', path: '/dev/gallery?only=rule' },
          { id: 'dev-gallery-rule', path: '/dev/gallery?only=rule' },
        ],
      ),
    ).toEqual(['text', 'rule']);
  });

  it('unknownGallerySections reports a one-section entry whose path names no section', () => {
    const section = { id: 'dev-gallery-section-text', path: '/dev/gallery?only=text' };
    const overlay = { id: 'dev-gallery-sheet-open', path: '/dev/gallery?only=sheet' };
    const gone = { id: 'dev-gallery-section-gone', path: '/dev/gallery?only=gone' };
    const goneAt130 = {
      id: 'dev-gallery-section-gone-x130',
      path: '/dev/gallery?only=gone&textScale=1.3',
    };
    expect(unknownGallerySections(['text', 'sheet'], [section, overlay, gone, goneAt130])).toEqual([
      gone,
      goneAt130,
    ]);
    // The whole gallery and a screen's fixture are not sections of the gallery.
    expect(
      unknownGallerySections(
        ['text'],
        [
          { id: 'dev-gallery', path: '/dev/gallery' },
          { id: 'dev-gallery-text-130', path: '/dev/gallery?textScale=1.3' },
          { id: 'hello-hello-ready', path: '/dev/screens/hello/helloReady' },
        ],
      ),
    ).toEqual([]);
  });

  it('badScreenTextScale reports a screen with no entry at 130% text, or with two', () => {
    const ready = { id: 'hello-hello-ready', path: '/dev/screens/hello/helloReady' };
    const readyAt130 = {
      id: 'hello-hello-ready-x130',
      path: '/dev/screens/hello/helloReady?textScale=1.3',
    };
    const longAt130 = {
      id: 'hello-hello-long-text-x130',
      path: '/dev/screens/hello/helloLongText?textScale=1.3',
    };
    expect(badScreenTextScale([ready, readyAt130])).toEqual([]);
    expect(badScreenTextScale([ready])).toEqual(['hello: 0']);
    expect(badScreenTextScale([ready, readyAt130, longAt130])).toEqual(['hello: 2']);
    // A state that is about large text is a fixture's own entry, not the screen's 130% capture.
    const state = {
      id: 'hello-hello-text-scale',
      path: '/dev/screens/hello/helloReady?textScale=1.3',
    };
    expect(badScreenTextScale([ready, state])).toEqual(['hello: 0']);
    // Another text scale is not 130%.
    const at200 = { ...readyAt130, path: '/dev/screens/hello/helloReady?textScale=2' };
    expect(badScreenTextScale([ready, at200])).toEqual(['hello: 0']);
    // The unknown pair and the gallery are no screens.
    expect(
      badScreenTextScale([
        { id: 'dev-screens-unknown-pair', path: '/dev/screens/none/none' },
        { id: 'dev-gallery-section-text', path: '/dev/gallery?only=text' },
      ]),
    ).toEqual([]);
  });

  it('strayTextScale reports an entry at 130% text that opens no captured fixture', () => {
    const ready = { id: 'hello-hello-ready', path: '/dev/screens/hello/helloReady' };
    const readyAt130 = {
      id: 'hello-hello-ready-x130',
      path: '/dev/screens/hello/helloReady?textScale=1.3',
    };
    const section = { id: 'dev-gallery-section-text', path: '/dev/gallery?only=text' };
    const sectionAt130 = {
      id: 'dev-gallery-section-text-x130',
      path: '/dev/gallery?only=text&textScale=1.3',
    };
    expect(strayTextScale([ready, readyAt130, section, sectionAt130])).toEqual([]);
    expect(strayTextScale([readyAt130, section, sectionAt130])).toEqual([readyAt130]);
    // An id at 130% whose path does not ask for it is a stray too.
    const plain = { id: 'hello-hello-ready-x130', path: '/dev/screens/hello/helloReady' };
    expect(strayTextScale([ready, plain])).toEqual([plain]);
  });

  it('danglingEntries reports a malformed fixture path', () => {
    expect(danglingEntries([{ id: 'hello-x', path: '/dev/screens/hello' }], ['hello'])).toEqual([
      { id: 'hello-x', path: '/dev/screens/hello' },
    ]);
  });
});

describe('the real tree', () => {
  const source = readFileSync(join(ROOT, ROUTES_FILE), 'utf8');
  const entries = parseRouteEntries(source);
  const files = fixtureFiles();
  const exportsOf = (file: string): string[] =>
    fixtureExports(readFileSync(join(ROOT, file), 'utf8'));
  const fixtures = files.flatMap(exportsOf);
  const awaiting = [
    ...files.filter((file) => AWAITING_SCREEN_MODULES.includes(file)).flatMap(exportsOf),
    ...AWAITING_SCREEN_FIXTURES,
  ];
  const captured = files
    .filter((file) => !AWAITING_SCREEN_MODULES.includes(file))
    .flatMap(exportsOf)
    .filter((fixture) => !AWAITING_SCREEN_FIXTURES.includes(fixture));
  const gallerySource = readFileSync(join(ROOT, GALLERY_FILE), 'utf8');
  const gallerySlugs = gallerySectionSlugs(gallerySource);

  it('every entry is written with single-quoted id and path literals', () => {
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBe(idFieldCount(source));
  });

  it('ids are unique and kebab-case', () => {
    const ids = entries.map((entry) => entry.id);
    expect(ids.filter((id) => !KEBAB.test(id))).toEqual([]);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });

  it('every screen fixture has an entry', () => {
    expect(missingFixtureEntries(captured, entries)).toEqual([]);
  });

  it('every fixture awaiting its screen exists and has no entry yet', () => {
    expect(AWAITING_SCREEN_MODULES.filter((file) => !files.includes(file))).toEqual([]);
    expect(AWAITING_SCREEN_FIXTURES.filter((fixture) => !fixtures.includes(fixture))).toEqual([]);
    const opened = awaiting.filter(
      (fixture) => missingFixtureEntries([fixture], entries).length === 0,
    );
    expect(opened).toEqual([]);
  });

  it('no typed screen shell remains', () => {
    const files = screenFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(typedShells(files)).toEqual([]);
  });

  it('a page that is not offered yet is captured, and no address leads to it', () => {
    const chats = readFileSync(join(ROOT, 'apps/mobile/src/lib/protected-chats.ts'), 'utf8');
    const isOffered = !chats.includes('export const SEALED_OPEN: boolean = false;');
    const address = /export const PRIVATE_CHATS_PATH = '\/settings\/([a-z-]+)';/.exec(chats)?.[1];
    expect(address).toBeDefined();
    const pages = readdirSync(join(ROOT, 'apps/mobile/app/settings'));
    expect(pages.includes(`${address ?? ''}.tsx`)).toBe(isOffered);
    // Nor does a page that takes any address.
    expect(pages.filter((name) => name.startsWith('['))).toEqual([]);
    const drawn = entries.map(({ path }) => fixturePath(path)?.screen);
    expect(drawn).toContain('settings-private-chats');
  });

  it('every fixture entry names an existing fixture', () => {
    expect(danglingEntries(entries, fixtures)).toEqual([]);
  });

  it('every gallery section is written with a kebab name literal', () => {
    expect(gallerySlugs.length).toBeGreaterThan(0);
    expect(gallerySlugs.length).toBe(gallerySectionCount(gallerySource));
    expect(gallerySlugs.filter((slug) => !KEBAB.test(slug))).toEqual([]);
    expect(gallerySlugs.filter((slug, index) => gallerySlugs.indexOf(slug) !== index)).toEqual([]);
  });

  it('every gallery section has an entry, and every one-section entry names a section', () => {
    expect(missingGallerySections(gallerySlugs, entries)).toEqual([]);
    expect(unknownGallerySections(gallerySlugs, entries)).toEqual([]);
  });

  it('every gallery section and overlay entry has its entry at 130% text, and no other', () => {
    expect(entries.some((entry) => entry.path.startsWith(GALLERY_SECTION_PREFIX))).toBe(true);
    expect(missingGalleryTextScale(entries)).toEqual([]);
    expect(strayGalleryTextScale(entries)).toEqual([]);
  });

  it('every viewport list is written with literals and names viewports of the capture', () => {
    const viewports = captureViewports(readFileSync(join(ROOT, CAPTURE_CONFIG_FILE), 'utf8'));
    const lists = viewportLists(source);
    expect(viewports).toEqual(['360x740', '430x932', '820x1180', '1440x900']);
    expect(lists.length).toBe(viewportsFieldCount(source));
    expect(badViewportLists(lists, viewports)).toEqual([]);
  });

  it('the whole gallery has no entry at either text size: its sections are the record', () => {
    // Taller than a capture holds at every viewport, so no run could take it.
    const whole = entries.filter((entry) => /^\/dev\/gallery(\?textScale=1\.3)?$/.test(entry.path));
    expect(whole).toEqual([]);
    expect(entries.map((entry) => entry.id)).not.toContain('dev-gallery');
    expect(entries.map((entry) => entry.id)).not.toContain('dev-gallery-text-130');
    // Every section is captured in its place, at both text sizes and at every viewport.
    const sections = entries.filter((entry) => entry.id.startsWith(GALLERY_SECTION_ID));
    expect(sections.length).toBe(gallerySlugs.length * 2);
    const listed = viewportLists(source).map((list) => list.id);
    expect(sections.filter((entry) => listed.includes(entry.id))).toEqual([]);
  });

  describe('the list the capture runs', () => {
    let screens: readonly CapturedEntry[] = [];

    beforeAll(async () => {
      const module = (await import(pathToFileURL(join(ROOT, ROUTES_FILE)).href)) as {
        SCREENS: readonly CapturedEntry[];
      };
      screens = module.SCREENS;
    }, LOAD_TIMEOUT_MS);

    it('every entry is a literal or a public page, and ids are unique', () => {
      const ids = screens.map((entry) => entry.id);
      expect([...ids].sort()).toEqual([...entries.map((entry) => entry.id), ...HERO_IDS].sort());
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('every screen has exactly one text-scale capture', () => {
      expect(screens.some((entry) => entry.path.startsWith(FIXTURE_PREFIX))).toBe(true);
      expect(badScreenTextScale(screens)).toEqual([]);
    });

    it('every text-scale capture opens a captured fixture', () => {
      expect(screens.some((entry) => entry.id.endsWith(TEXT_SCALE_ID))).toBe(true);
      expect(strayTextScale(screens)).toEqual([]);
    });

    it('the gallery has a text-scale capture', () => {
      // One for each section, since the whole gallery is taller than a capture holds.
      const at130 = screens
        .filter(
          (entry) =>
            entry.id.startsWith(GALLERY_SECTION_ID) && entry.path.endsWith(GALLERY_TEXT_SCALE),
        )
        .map((entry) => entry.id);
      expect(at130.sort()).toEqual(
        gallerySlugs.map((slug) => `${GALLERY_SECTION_ID}${slug}${TEXT_SCALE_ID}`).sort(),
      );
    });

    it('the server pages are captured', () => {
      for (const page of DOCUMENT_ENTRIES) {
        const found = screens.filter((entry) => entry.id === page.id || entry.path === page.path);
        expect(found).toEqual([{ ...page, auth: 'none' }]);
      }
      for (const id of HERO_IDS) {
        const found = screens.filter((entry) => entry.id === id);
        expect(found).toEqual([expect.objectContaining({ id, auth: 'none' })]);
        expect(typeof found[0]?.prepare).toBe('function');
      }
    });

    it('no capture id names a stage or milestone', () => {
      expect(screens.filter((entry) => STAGE_NAME.test(entry.id))).toEqual([]);
    });
  });
});
