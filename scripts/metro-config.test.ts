import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// apps/mobile/metro.config.cjs resolves the `locales` re-export of zod's entry modules to a module
// that exports English alone, which keeps every zod locale out of the web bundle (D-164). It also
// resolves each `@citizenrun/shared/api/<name>` request that babel.config.cjs writes to the one
// generated file that defines the name, so the web bundle carries only the operations it calls, and
// each `<entry>/root/<name>` request to the module that defines the name: the shared package's, the
// card package's, the list package's, uuid's, a feature's or the presenters'. The plural rules the
// entry installs for Hermes stay out of the web build.

type Resolution = { type: string; filePath?: string };
type ResolveContext = {
  originModulePath: string;
  resolveRequest: (
    context: ResolveContext,
    moduleName: string,
    platform: string | null,
  ) => Resolution;
};
type Resolve = (context: ResolveContext, moduleName: string, platform: string | null) => Resolution;

const APP = join(repoRoot(), 'apps/mobile');
const STUB = join(APP, 'src/lib/zod-locales.ts');
const LOCALES_REQUEST = '../locales/index.js';
const fromApp = createRequire(join(APP, 'package.json'));
const ZOD = dirname(fromApp.resolve('zod/package.json'));
const ZOD_ENTRIES = ['v4/core/index.js', 'v4/classic/external.js'];
const METRO_ANSWER: Resolution = { type: 'sourceFile', filePath: '/resolved/by/metro.js' };
const API = join(repoRoot(), 'packages/shared/src/api');
const API_ENTRY = '@citizenrun/shared/api';
const API_INDEX: Resolution = { type: 'sourceFile', filePath: join(API, 'index.ts') };
const SHARED = join(repoRoot(), 'packages/shared/src');
const ROOT_ENTRY = '@citizenrun/shared';
const ROOT_INDEX: Resolution = { type: 'sourceFile', filePath: join(SHARED, 'index.app.ts') };
const CARDS = join(repoRoot(), 'packages/cards/src');
const FEATURES = join(APP, 'src/features');

/** The names a feature's index exports as values, read from its text. */
function valueNames(index: string): string[] {
  return [...index.matchAll(/^export \{([^}]*)\}/gm)].flatMap((match) =>
    (match[1] ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '' && !name.startsWith('type ')),
  );
}

/** The app's own modules, as text: its tests are not built, so what they import is left out. */
function appSources(): string[] {
  return ['app', 'src'].flatMap((folder) =>
    readdirSync(join(APP, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => readFileSync(join(APP, folder, file), 'utf8')),
  );
}

/** The values those modules import by name from an entry, or export again. */
function importedValues(sources: readonly string[], entry: string): string[] {
  const from = new RegExp(`^(?:import|export) \\{([^}]*)\\} from '${entry}';`, 'gm');
  const names = sources.flatMap((source) =>
    [...source.matchAll(from)].flatMap((match) =>
      (match[1] ?? '')
        .replace(/\/\/.*$/gm, '')
        .split(',')
        .map((name) => (name.trim().split(/\s+as\s+/)[0] ?? '').trim())
        .filter((name) => name !== '' && !name.startsWith('type ')),
    ),
  );
  return [...new Set(names)].sort();
}

/** The declaration of `name`, or the renaming that makes it, at the start of a line. */
function definition(name: string): RegExp {
  return new RegExp(
    `^export (?:(?:async )?(?:function|const|class) ${name}\\b|\\{[^}]* as ${name}\\b)`,
    'm',
  );
}

function resolveRequest(): Resolve {
  const config = fromApp('./metro.config.cjs') as { resolver: { resolveRequest: Resolve } };
  return config.resolver.resolveRequest;
}

function contextFrom(originModulePath: string): ResolveContext {
  return { originModulePath, resolveRequest: vi.fn(() => METRO_ANSWER) };
}

describe('metro.config.cjs', () => {
  it('resolves the locales import of zod core and zod classic to the English-only module', () => {
    expect(existsSync(STUB)).toBe(true);
    const resolve = resolveRequest();
    for (const entry of ZOD_ENTRIES) {
      const context = contextFrom(join(ZOD, entry));
      expect(resolve(context, LOCALES_REQUEST, 'web')).toEqual({
        type: 'sourceFile',
        filePath: STUB,
      });
      expect(context.resolveRequest).not.toHaveBeenCalled();
    }
  });

  it('leaves every other request to Metro', () => {
    const resolve = resolveRequest();
    const cases: [string, string][] = [
      [join(ZOD, 'v4/core/index.js'), './schemas.js'],
      [join(ZOD, 'v4/classic/schemas.js'), '../locales/en.js'],
      [join(APP, 'src/lib/env.ts'), LOCALES_REQUEST],
      [join(APP, 'node_modules/other/v4/core/index.js'), LOCALES_REQUEST],
    ];
    for (const [origin, request] of cases) {
      const context = contextFrom(origin);
      expect(resolve(context, request, 'ios')).toEqual(METRO_ANSWER);
      expect(context.resolveRequest).toHaveBeenCalledWith(context, request, 'ios');
    }
  });

  it('matches the import the installed zod makes', () => {
    for (const entry of ZOD_ENTRIES) {
      expect(readFileSync(join(ZOD, entry), 'utf8')).toContain(
        `export * as locales from "${LOCALES_REQUEST}";`,
      );
    }
  });

  it('leaves the plural rules installed for Hermes out of the web build alone', () => {
    const resolve = resolveRequest();
    const entry = join(APP, 'index.ts');
    const requests = [
      ...readFileSync(entry, 'utf8').matchAll(/^import '(@formatjs\/[^']+)';/gm),
    ].map((match) => match[1] ?? '');
    expect(requests).toEqual([
      '@formatjs/intl-pluralrules/polyfill.js',
      '@formatjs/intl-pluralrules/locale-data/en.js',
    ]);
    for (const request of requests) {
      const web = contextFrom(entry);
      expect(resolve(web, request, 'web')).toEqual({ type: 'empty' });
      expect(web.resolveRequest).not.toHaveBeenCalled();
      for (const platform of ['ios', 'android']) {
        const phone = contextFrom(entry);
        expect(resolve(phone, request, platform)).toEqual(METRO_ANSWER);
        expect(phone.resolveRequest).toHaveBeenCalledWith(phone, request, platform);
      }
    }
  });

  it('resolves a name of the generated client to the file that defines it', () => {
    const resolve = resolveRequest();
    const cases: [string, string][] = [
      ['useGetReadyz', 'web/web.ts'],
      ['createClientError', 'safety/safety.ts'],
      ['getMe', 'me/me.ts'],
    ];
    for (const [name, file] of cases) {
      const context = contextFrom(join(APP, 'src/lib/client-errors.ts'));
      vi.mocked(context.resolveRequest).mockReturnValue(API_INDEX);
      expect(resolve(context, `${API_ENTRY}/${name}`, 'web')).toEqual({
        type: 'sourceFile',
        filePath: join(API, file),
      });
      expect(context.resolveRequest).toHaveBeenCalledWith(context, API_ENTRY, 'web');
    }
  });

  it('resolves a name no generated file defines to the entry', () => {
    const resolve = resolveRequest();
    for (const name of ['NoSuchOperation', 'ReadyzResponse']) {
      const context = contextFrom(join(APP, 'src/lib/client-errors.ts'));
      vi.mocked(context.resolveRequest).mockReturnValue(API_INDEX);
      expect(resolve(context, `${API_ENTRY}/${name}`, 'ios')).toEqual(API_INDEX);
    }
  });

  it('leaves the entry itself to Metro', () => {
    const resolve = resolveRequest();
    const context = contextFrom(join(APP, 'src/lib/client-errors.ts'));
    expect(resolve(context, API_ENTRY, 'web')).toEqual(METRO_ANSWER);
    expect(context.resolveRequest).toHaveBeenCalledWith(context, API_ENTRY, 'web');
  });

  it('resolves a name of the shared entry to the module that defines it', () => {
    const resolve = resolveRequest();
    const cases: [string, string][] = [
      ['ApiError', 'errors.ts'], // export *
      ['LIMITS', 'policy/limits.ts'], // export { } from
      ['createI18n', 'i18n/index.app.ts'], // defined in a module that also re-exports
      ['formatDate', 'i18n/format/date.ts'], // two re-exports deep
    ];
    for (const [name, file] of cases) {
      const context = contextFrom(join(APP, 'src/lib/i18n.ts'));
      vi.mocked(context.resolveRequest).mockReturnValue(ROOT_INDEX);
      expect(resolve(context, `${ROOT_ENTRY}/root/${name}`, 'ios')).toEqual({
        type: 'sourceFile',
        filePath: join(SHARED, file),
      });
      expect(context.resolveRequest).toHaveBeenCalledWith(context, ROOT_ENTRY, 'ios');
    }
  });

  it('resolves every value of the shared entry to a module that holds the same value', async () => {
    const resolve = resolveRequest();
    const entry = (await import(ROOT_INDEX.filePath ?? '')) as Record<string, unknown>;
    const names = Object.keys(entry);
    expect(names.length).toBeGreaterThan(100);
    for (const name of names) {
      const context = contextFrom(join(APP, 'src/lib/i18n.ts'));
      vi.mocked(context.resolveRequest).mockReturnValue(ROOT_INDEX);
      const { filePath } = resolve(context, `${ROOT_ENTRY}/root/${name}`, 'web');
      expect(filePath, name).not.toBe(ROOT_INDEX.filePath);
      const module = (await import(filePath ?? '')) as Record<string, unknown>;
      expect(module[name], name).toBe(entry[name]);
    }
  }, 60_000);

  it('resolves a name the shared entry does not export to the entry', () => {
    const resolve = resolveRequest();
    const context = contextFrom(join(APP, 'src/lib/i18n.ts'));
    vi.mocked(context.resolveRequest).mockReturnValue(ROOT_INDEX);
    expect(resolve(context, `${ROOT_ENTRY}/root/NoSuchName`, 'web')).toEqual(ROOT_INDEX);
  });

  it('resolves every value the app imports from a split entry to a module that holds it', () => {
    const resolve = resolveRequest();
    const entries: [string, string][] = [
      ['@citizenrun/shared/record', join(SHARED, 'record/index.ts')],
      ['@citizenrun/shared/funding', join(SHARED, 'funding/index.ts')],
      ['@citizenrun/cards', join(CARDS, 'index.ts')],
      ['@/ui/present', join(APP, 'src/ui/present/index.ts')],
    ];
    const sources = appSources();
    for (const [entry, index] of entries) {
      const names = importedValues(sources, entry);
      expect(names.length, entry).toBeGreaterThan(3);
      for (const name of names) {
        const context = contextFrom(join(APP, 'src/features/office/index.ts'));
        vi.mocked(context.resolveRequest).mockReturnValue({ type: 'sourceFile', filePath: index });
        const { filePath } = resolve(context, `${entry}/root/${name}`, 'web');
        expect(context.resolveRequest).toHaveBeenCalledWith(context, entry, 'web');
        expect(filePath, `${entry}: ${name}`).not.toBe(index);
        expect(readFileSync(filePath ?? '', 'utf8'), `${entry}: ${name}`).toMatch(definition(name));
      }
    }
  });

  it('resolves every value the app imports from the list package to a file of its own', () => {
    const resolve = resolveRequest();
    const index = join(
      dirname(fromApp.resolve('@shopify/flash-list/package.json')),
      'dist/index.js',
    );
    expect(existsSync(index)).toBe(true);
    const names = importedValues(appSources(), '@shopify/flash-list');
    expect(names.length).toBeGreaterThan(1);
    for (const name of names) {
      const context = contextFrom(join(APP, 'src/ui/components/list.tsx'));
      vi.mocked(context.resolveRequest).mockReturnValue({ type: 'sourceFile', filePath: index });
      const { filePath } = resolve(context, `@shopify/flash-list/root/${name}`, 'web');
      expect(filePath, name).not.toBe(index);
      expect(existsSync(filePath ?? ''), name).toBe(true);
    }
  });

  it('resolves a function of uuid to the file whose default export it is', () => {
    const resolve = resolveRequest();
    const index = join(dirname(fromApp.resolve('uuid/package.json')), 'dist/index.js');
    expect(existsSync(index)).toBe(true);
    const names = importedValues([readFileSync(join(SHARED, 'ids.ts'), 'utf8')], 'uuid');
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const context = contextFrom(join(SHARED, 'ids.ts'));
      vi.mocked(context.resolveRequest).mockReturnValue({ type: 'sourceFile', filePath: index });
      expect(resolve(context, `uuid/root/${name}`, 'web')).toEqual({
        type: 'sourceFile',
        filePath: join(dirname(index), `${name}.js`),
      });
      expect(readFileSync(join(dirname(index), `${name}.js`), 'utf8')).toMatch(/^export default /m);
      expect(readFileSync(index, 'utf8')).toMatch(
        new RegExp(`^export \\{ default as ${name} \\} from ['"]\\./${name}\\.js['"]`, 'm'),
      );
    }
  });

  it('resolves every value of a feature index to the module that defines it', () => {
    const resolve = resolveRequest();
    const indexes = readdirSync(FEATURES)
      .map((feature) => [feature, join(FEATURES, feature, 'index.ts')] as const)
      .filter(([, index]) => existsSync(index));
    expect(indexes.length).toBeGreaterThan(10);
    for (const [feature, index] of indexes) {
      for (const name of valueNames(readFileSync(index, 'utf8'))) {
        const context = contextFrom(join(APP, 'app/_layout.tsx'));
        vi.mocked(context.resolveRequest).mockReturnValue({ type: 'sourceFile', filePath: index });
        const { filePath } = resolve(context, `@/features/${feature}/root/${name}`, 'web');
        expect(filePath, `${feature}: ${name}`).not.toBe(index);
        expect(readFileSync(filePath ?? '', 'utf8')).toMatch(definition(name));
      }
    }
  });
});
