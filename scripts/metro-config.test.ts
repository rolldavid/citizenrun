import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LEFT_OUT_NAMES, WEB_MOTION } from './eslint/left-out-names.ts';
import { repoRoot } from './lib/repo-root.ts';

// apps/mobile/metro.config.cjs resolves the `locales` re-export of zod's entry modules to a module
// that exports English alone, which keeps every zod locale out of the web bundle (D-164). It also
// resolves each `@citizenrun/shared/api/<name>` request that babel.config.cjs writes to the one
// generated file that defines the name, so the web bundle carries only the operations it calls, and
// each `<entry>/root/<name>` request to the module that defines the name: the shared package's, the
// card package's, the list package's, uuid's, a feature's or the presenters'. The plural rules the
// entry installs for Hermes stay out of the web build, and so does what web-build/left-out.cjs lists.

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
const RULES = join(repoRoot(), 'packages/rules/src');
const FEATURES = join(APP, 'src/features');
const WEB_BUILD = join(APP, 'web-build');
const { LEFT_OUT, REPLACED, REPLACED_FOR } = fromApp('./web-build/left-out.cjs') as {
  LEFT_OUT: string[];
  REPLACED: Record<string, string>;
  REPLACED_FOR: Record<string, Record<string, string>>;
};

/** The names a feature's index exports as values, read from its text. */
function valueNames(index: string): string[] {
  return [...index.matchAll(/^export \{([^}]*)\}/gm)].flatMap((match) =>
    (match[1] ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '' && !name.startsWith('type ')),
  );
}

/** The modules of a folder, as text: tests are not built, so what they import is left out. */
function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => readFileSync(join(folder, file), 'utf8'));
}

/** The app's own modules. */
function appSources(): string[] {
  return ['app', 'src'].flatMap((folder) => sourcesIn(join(APP, folder)));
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

/** The names imported from a package beside or without its default export. */
function importedNames(sources: readonly string[], entry: string): string[] {
  const from = new RegExp(`import (?!type )([^;]*?) from '${entry}'`, 'g');
  const names = sources.flatMap((source) =>
    [...source.matchAll(from)].flatMap((match) =>
      (match[1] ?? '')
        .split(/[{},]/)
        .map((name) => (name.trim().split(/\s+as\s+/)[0] ?? '').trim())
        .filter((name) => name !== '' && !name.startsWith('type ')),
    ),
  );
  return [...new Set(names)];
}

/** The names imported from the module of this name, wherever the importing file stands. */
function importedNamesFrom(sources: readonly string[], module: string): string[] {
  const from = new RegExp(`^import \\{([^}]*)\\} from ['"][^'"]*/${module}['"]`, 'gm');
  const names = sources.flatMap((source) =>
    [...source.matchAll(from)].flatMap((match) =>
      (match[1] ?? '').split(',').map((name) => name.trim()),
    ),
  );
  return [...new Set(names)].filter((name) => name !== '');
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

/** The folder of an installed package; the web version of React Native is reached from the app too. */
function packageFolder(name: string): string {
  return dirname(fromApp.resolve(`${name}/package.json`));
}

/** The file of a module web-build/left-out.cjs names by its path under `node_modules/`. */
function installed(module: string): string {
  const [name = '', ...rest] = module.split('/');
  return join(packageFolder(name), ...rest);
}

/**
 * The names a package's entry passes on from the modules in `gone`, also through another index of its
 * own, as `animation/index.js` passes on what its folders hold.
 */
function passedOnFrom(index: string, gone: ReadonlySet<string>): string[] {
  const text = readFileSync(index, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...text.matchAll(/^(?:import|export) \{([^}]*)\} from ['"](\.[^'"]+)['"]/gm)].flatMap(
    ([, clause = '', request = '']) => {
      const names = clause
        .replace(/\/\/.*$/gm, '')
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name !== '');
      const file = [request, `${request}.js`, `${request}/index.js`]
        .map((path) => join(dirname(index), path))
        .find((path) => path.endsWith('.js') && existsSync(path));
      if (file === undefined) return [];
      if (gone.has(file)) return names;
      if (!file.endsWith('/index.js')) return [];
      const deeper = passedOnFrom(file, gone);
      return names.filter((name) => deeper.includes(name));
    },
  );
}

describe('what the web build leaves out', () => {
  const REANIMATED = packageFolder('react-native-reanimated');
  const ROUTER_BUILD = join(packageFolder('expo-router'), 'build');
  const WEB_ENTRY = join(packageFolder('react-native-web'), 'dist/index.js');

  /** The answer of the configuration when Metro finds `filePath`. */
  function answer(filePath: string, platform: string, origin = join(APP, 'app/_layout.tsx')) {
    const context = contextFrom(origin);
    vi.mocked(context.resolveRequest).mockReturnValue({ type: 'sourceFile', filePath });
    return resolveRequest()(context, './some-module', platform);
  }

  it('is an empty module or a small one of ours on the web, and itself on a phone', () => {
    for (const module of LEFT_OUT) {
      const filePath = installed(module);
      expect(existsSync(filePath), module).toBe(true);
      expect(answer(filePath, 'web'), module).toEqual({ type: 'empty' });
      for (const platform of ['ios', 'android']) {
        expect(answer(filePath, platform), module).toEqual({ type: 'sourceFile', filePath });
      }
    }
    for (const [module, ours] of Object.entries(REPLACED)) {
      const filePath = installed(module);
      expect(existsSync(filePath), module).toBe(true);
      const replacement = join(WEB_BUILD, ours);
      expect(existsSync(replacement), ours).toBe(true);
      expect(answer(filePath, 'web'), module).toEqual({
        type: 'sourceFile',
        filePath: replacement,
      });
      for (const platform of ['ios', 'android']) {
        expect(answer(filePath, platform), module).toEqual({ type: 'sourceFile', filePath });
      }
    }
  });

  it('leaves every other module of a package as Metro finds it', () => {
    for (const filePath of [
      join(ZOD, 'v4/core/schemas.js'),
      join(ROUTER_BUILD, 'layouts/Stack.js'),
    ]) {
      expect(answer(filePath, 'web')).toEqual({ type: 'sourceFile', filePath });
    }
  });

  it('is nothing the app or a package it bundles imports', () => {
    const gone = new Set([...LEFT_OUT, ...Object.keys(REPLACED)].map(installed));
    const sources = [...appSources(), ...[CARDS, SHARED, RULES].flatMap(sourcesIn)];
    const entries: [keyof typeof LEFT_OUT_NAMES, string][] = [
      [
        'react-native-svg',
        join(packageFolder('react-native-svg'), 'lib/module/ReactNativeSVG.web.js'),
      ],
    ];
    for (const [entry, index] of entries) {
      const names = passedOnFrom(index, gone);
      // The lint row that refuses these names, and a namespace that holds them, reads this list.
      expect(names.sort(), entry).toEqual([...LEFT_OUT_NAMES[entry]].sort());
      const imported = importedNames(sources, entry);
      expect(imported.length, entry).toBeGreaterThan(5);
      expect(
        names.filter((name) => imported.includes(name)),
        entry,
      ).toEqual([]);
    }
    const members =
      /\bAnimated\.(?:FlatList|SectionList)\b|\b(?:from|to)JSONSchema\b|~standard|\bz\.(?:compile|memoizer|core)\b|\bStack\.Toolbar\b|\bLink\.(?:Preview|Menu)\b/;
    expect(sources.filter((source) => members.test(source))).toEqual([]);
  });

  it('has no part of the router the app asks for', () => {
    const sources = [...appSources(), ...[CARDS, SHARED, RULES].flatMap(sourcesIn)];
    // The router's own tab bar stands in every tabs navigator that brings none.
    const tabs = sources
      .filter((source) => importedNames([source], 'expo-router').includes('Tabs'))
      .flatMap((source) => source.match(/<Tabs\b(?!\.)[^]*?>\n/g) ?? []);
    expect(tabs).toHaveLength(1);
    expect(tabs.filter((opening) => !opening.includes('tabBar='))).toEqual([]);
    const imported = importedNames(sources, 'expo-router');
    expect(imported).toContain('Tabs');
    expect(imported.filter((name) => /Sitemap/.test(name))).toEqual([]);
    const inner = /from '(expo-router\/(?!_ctx'|head')[^']*)'/;
    expect(sources.filter((source) => inner.test(source))).toEqual([]);
  });

  it('has in its own motion every value the app imports of the packages it stands for', () => {
    const text = readFileSync(join(WEB_BUILD, 'motion.tsx'), 'utf8');
    const held = [
      ...[...text.matchAll(/^export (?:function|const|enum) (\w+)/gm)].map(([, name]) => name),
      ...(/^export default /m.test(text) ? ['default'] : []),
    ];
    const sources = [...appSources(), ...[CARDS, SHARED, RULES].flatMap(sourcesIn)];
    for (const [entry, { values }] of Object.entries(WEB_MOTION)) {
      expect(
        values.filter((name) => !held.includes(name)),
        entry,
      ).toEqual([]);
      const imported = importedNames(sources, entry).map((name) =>
        name === 'Animated' ? 'default' : name,
      );
      expect(imported.length, entry).toBeGreaterThan(2);
      expect(
        imported.filter((name) => !values.some((value) => value === name)),
        entry,
      ).toEqual([]);
    }
  });

  it('holds no header a navigator of the app draws', () => {
    const layouts = readdirSync(join(APP, 'app'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('_layout.tsx'))
      .map((file) => [file, readFileSync(join(APP, 'app', file), 'utf8')] as const);
    const navigators = layouts.flatMap(([file, text]) =>
      [...text.matchAll(/<(?:Stack|Tabs)(?=[\s>/])[^>]*?(?:\/?>|=> <)/g)].map(
        (match) => [file, match.index, text] as const,
      ),
    );
    expect(navigators.length).toBeGreaterThan(5);
    for (const [file, index, text] of navigators) {
      expect(text.slice(index, index + 300), file).toContain('headerShown: false');
    }
    expect(appSources().filter((source) => source.includes('headerShown: true'))).toEqual([]);
  });

  it('says so when a header is drawn all the same', async () => {
    const { Header } = (await import(join(WEB_BUILD, 'router-header.js'))) as {
      Header: () => null;
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(Header()).toBeNull();
    expect(errors).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('headerShown'));
    errors.mockRestore();
  });

  it('has no height for the tab bar of the router, and says so when that is drawn', async () => {
    const bar = (await import(join(WEB_BUILD, 'router-tab-bar.js'))) as {
      BottomTabBar: () => null;
      getTabBarHeight: () => number;
    };
    expect(bar.getTabBarHeight()).toBe(0);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(bar.BottomTabBar()).toBeNull();
    expect(errors).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('tabBar'));
    errors.mockRestore();
  });

  it('fits the installed worklets: the check the web build does not run passes', () => {
    const check = fromApp(join(REANIMATED, 'scripts/validate-worklets-version.js')) as (
      version: string,
    ) => { ok: boolean };
    const { version } = fromApp('react-native-reanimated/package.json') as { version: string };
    expect(check(version)).toEqual({ ok: true });
  });

  it('gives the router every part of React Native it reads', () => {
    const ours = join(WEB_BUILD, 'router-react-native.js');
    const origin = join(ROUTER_BUILD, 'ExpoRoot.js');
    expect(answer(WEB_ENTRY, 'web', origin)).toEqual({ type: 'sourceFile', filePath: ours });
    expect(answer(WEB_ENTRY, 'web')).toEqual({ type: 'sourceFile', filePath: WEB_ENTRY });
    const read = new Set(
      readdirSync(ROUTER_BUILD, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.js'))
        .flatMap((file) => [
          ...readFileSync(join(ROUTER_BUILD, file), 'utf8').matchAll(
            /\b_reactnative\(\)\.([A-Za-z\d]+)/g,
          ),
        ])
        .map((match) => match[1] ?? ''),
    );
    const namesOf = (file: string): string[] =>
      [...readFileSync(file, 'utf8').matchAll(/^export \{ (?:default as )?(\w+) \} from/gm)].map(
        (match) => match[1] ?? '',
      );
    const onTheWeb = namesOf(WEB_ENTRY).filter((name) => read.has(name));
    expect(onTheWeb.length).toBeGreaterThan(10);
    expect(namesOf(ours).sort()).toEqual(onTheWeb.sort());
  });

  it('stands aside for one package alone', () => {
    for (const [asking, replaced] of Object.entries(REPLACED_FOR)) {
      const origin = join(packageFolder(asking), 'dist/index.js');
      for (const [module, ours] of Object.entries(replaced)) {
        const filePath = installed(module);
        expect(existsSync(filePath), module).toBe(true);
        expect(answer(filePath, 'web', origin)).toEqual({
          type: 'sourceFile',
          filePath: join(WEB_BUILD, ours),
        });
        expect(answer(filePath, 'ios', origin)).toEqual({ type: 'sourceFile', filePath });
        // Everything else animates with the real one.
        expect(answer(filePath, 'web', join(APP, 'app/_layout.tsx'))).toEqual({
          type: 'sourceFile',
          filePath,
        });
      }
    }
  });

  it('gives the navigators of the web every part of Animated they read', async () => {
    const SCREENS = join(packageFolder('react-native-screens'), 'lib/module');
    // The app draws neither the stack drawn in JavaScript nor a header (the case below the lists).
    const undrawn = /\/react-navigation\/stack\/|\/elements\/Header\/|\.native\.js$/;
    const files = [
      ...readdirSync(ROUTER_BUILD, { recursive: true, encoding: 'utf8' })
        .map((file) => join(ROUTER_BUILD, file))
        .filter((file) => file.endsWith('.js') && !undrawn.test(file)),
      join(SCREENS, 'components/Screen.web.js'),
    ];
    const read = new Set(
      files.flatMap((file) =>
        [
          ...readFileSync(file, 'utf8')
            .replace(/\/\/.*$/gm, '')
            .matchAll(/\bAnimated\.([A-Za-z]+)/g),
        ].map((match) => match[1] ?? ''),
      ),
    );
    expect([...read].sort()).toEqual(
      expect.arrayContaining(['Value', 'View', 'createAnimatedComponent', 'parallel', 'timing']),
    );
    const { Animated: ours } = (await import(join(WEB_BUILD, 'router-animated.js'))) as {
      Animated: Record<string, unknown>;
    };
    expect([...read].filter((name) => ours[name] === undefined)).toEqual([]);
  });

  it('gives the lists of the web every part of Animated they read, and no list has a header that sticks', async () => {
    const LIST = join(packageFolder('@shopify/flash-list'), 'dist');
    const read = new Set(
      readdirSync(join(LIST, 'recyclerview'), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.js') && !/__tests__|\.test\./.test(file))
        .flatMap((file) => [
          ...readFileSync(join(LIST, 'recyclerview', file), 'utf8').matchAll(
            /\bAnimated\.([A-Za-z]+)/g,
          ),
        ])
        .map((match) => match[1] ?? ''),
    );
    expect([...read].sort()).toEqual([
      'ScrollView',
      'Value',
      'View',
      'createAnimatedComponent',
      'event',
    ]);
    const ours = readFileSync(join(WEB_BUILD, 'list-animated.cjs'), 'utf8');
    const { Animated: shared } = (await import(join(WEB_BUILD, 'router-animated.js'))) as {
      Animated: Record<string, unknown>;
    };
    expect(
      [...read].filter((name) => shared[name] === undefined && !ours.includes(`${name}: `)),
    ).toEqual([]);
    const lists = appSources().filter((source) => source.includes('@shopify/flash-list'));
    expect(lists.length).toBeGreaterThan(0);
    expect(lists.filter((source) => source.includes('stickyHeader'))).toEqual([]);
  });

  it('ends an animation of the router as it starts, and lets the value it moved be drawn', async () => {
    type Moving = { start: (done?: (end: { finished: boolean }) => void) => void };
    const { Animated: ours } = (await import(join(WEB_BUILD, 'router-animated.js'))) as {
      Animated: {
        Value: new (value: number) => { __getValue: () => number };
        timing: (value: object, to: { toValue: number }) => Moving;
        spring: (value: object, to: { toValue: number }) => Moving;
        parallel: (animations: Moving[]) => Moving;
        createAnimatedComponent: (component: unknown) => (props: object) => {
          type: unknown;
          props: object;
        };
      };
    };
    const [first, second] = [new ours.Value(0), new ours.Value(0)];
    const done = vi.fn();
    ours
      .parallel([ours.timing(first, { toValue: 1 }), ours.spring(second, { toValue: 4 })])
      .start(done);
    expect(done).toHaveBeenCalledExactlyOnceWith({ finished: true });
    expect([first.__getValue(), second.__getValue()]).toEqual([1, 4]);
    const Drawn = ours.createAnimatedComponent('view');
    expect(
      Drawn({ id: 'a', style: [{ opacity: first }, { transform: [{ translateY: second }] }] }),
    ).toMatchObject({
      type: 'view',
      props: { id: 'a', style: [{ opacity: 1 }, { transform: [{ translateY: 4 }] }] },
    });
  });

  it('writes a transform as the drawing package does, and holds all the web reads of its module', async () => {
    const SVG = join(packageFolder('react-native-svg'), 'lib/module');
    type Write = { stringifyTransformArrayProps: (steps: unknown) => string };
    const theirs = (await import(join(SVG, 'lib/extract/extractTransform.js'))) as Write;
    const ours = (await import(join(WEB_BUILD, 'svg-transform.js'))) as Write;
    const steps = [
      [{ translateX: 4 }, { translateY: -2.5 }, { scale: 2 }],
      [{ rotate: '45deg' }, { rotate: '1.5rad' }, { skewX: '10deg' }, { skewY: '0.2rad' }],
      [{ scaleX: 2 }, { scaleY: 0.5 }, { matrix: [1, 0, 0, 1, 5, 6] }, { perspective: 100 }],
      [],
      undefined,
    ];
    for (const step of steps) {
      expect(ours.stringifyTransformArrayProps(step)).toBe(
        theirs.stringifyTransformArrayProps(step),
      );
    }
    const web = readdirSync(join(SVG, 'web'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.js'))
      .map((file) => readFileSync(join(SVG, 'web', file), 'utf8'));
    expect(importedNamesFrom(web, 'extractTransform')).toEqual(['stringifyTransformArrayProps']);
  });

  it('starts the web app with the first catalogs, and finds the file of each other one', () => {
    const I18N = join(SHARED, 'i18n');
    const origin = join(I18N, 'index.app.ts');
    const catalogs = join(I18N, 'app-catalogs.ts');
    expect(answer(catalogs, 'web', origin)).toEqual({
      type: 'sourceFile',
      filePath: join(I18N, 'first-catalogs.ts'),
    });
    for (const platform of ['ios', 'android']) {
      expect(answer(catalogs, platform, origin)).toEqual({
        type: 'sourceFile',
        filePath: catalogs,
      });
    }
    const context = contextFrom(join(APP, 'src/lib/i18n.ts'));
    vi.mocked(context.resolveRequest).mockReturnValue(ROOT_INDEX);
    expect(resolveRequest()(context, '@citizenrun/shared/words/office', 'web')).toEqual({
      type: 'sourceFile',
      filePath: join(I18N, 'words/office.ts'),
    });
  });

  it('resolves every value the app imports from react-i18next to a file of its own', () => {
    const resolve = resolveRequest();
    const index = join(packageFolder('react-i18next'), 'dist/es/index.js');
    const names = importedValues(appSources(), 'react-i18next');
    expect(names).toContain('useTranslation');
    for (const name of names) {
      const context = contextFrom(join(APP, 'src/lib/i18n.ts'));
      vi.mocked(context.resolveRequest).mockReturnValue({ type: 'sourceFile', filePath: index });
      const { filePath } = resolve(context, `react-i18next/root/${name}`, 'web');
      expect(filePath, name).not.toBe(index);
      expect(readFileSync(filePath ?? '', 'utf8'), name).toMatch(definition(name));
      // An import, and not a `require`: that one has another file, and a second i18next with it.
      const [asked] = vi.mocked(context.resolveRequest).mock.calls[0] ?? [];
      expect(asked, name).toMatchObject({ isESMImport: true });
    }
  });
});
