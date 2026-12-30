const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { URL } = require('node:url');
const { getDefaultConfig } = require('expo/metro-config');
const { LEFT_OUT, REPLACED, REPLACED_FOR } = require('./web-build/left-out.cjs');

const config = getDefaultConfig(__dirname);

// zod's entry modules (`zod/v4/core/index.js`, `zod/v4/classic/external.js`) re-export all of its
// locales, about 40 KB gzipped that no screen reads. Their import resolves to a module that exports
// English alone, the one locale zod registers by default (D-164).
const ZOD_LOCALES_REQUEST = '../locales/index.js';
const ZOD_ENTRY_FOLDER = /[\\/]node_modules[\\/]zod[\\/]v4[\\/](?:core|classic|mini)[\\/][^\\/]+$/;
const ZOD_LOCALES = path.join(__dirname, 'src', 'lib', 'zod-locales.ts');

// The app's entry installs Intl.PluralRules for Hermes, which has none. Every browser the app runs
// in has its own, with the same answers for English, the one language the installed data holds, so
// the web build leaves the polyfill and its data out: about 25 KB gzipped of every page's first load.
const PLURAL_RULES_REQUEST = /^@formatjs\/intl-pluralrules\//;

// babel.config.cjs turns each value imported by name from the generated API client's entry into the
// request `@citizenrun/shared/api/<name>`. It resolves to the one generated file that defines the
// name, read from the client's files at each resolution so a regenerated client is never stale; a
// name no file defines, or more than one defines, resolves to the entry (D-164).
const API_ENTRY = '@citizenrun/shared/api';
const API_NAME_REQUEST = /^@citizenrun\/shared\/api\/([A-Za-z_$][\w$]*)$/;

function apiFileDefining(apiFolder, name) {
  const definition = new RegExp(
    `^export (?:async function|function|const|let|class) ${name.replace(/\$/g, '\\$')}\\b`,
    'm',
  );
  const files = [];
  for (const entry of fs.readdirSync(apiFolder, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const folder = path.join(apiFolder, entry.name);
    for (const file of fs.readdirSync(folder)) {
      const filePath = path.join(folder, file);
      if (file.endsWith('.ts') && definition.test(fs.readFileSync(filePath, 'utf8'))) {
        files.push(filePath);
      }
    }
  }
  return files.length === 1 ? files[0] : null;
}

// A value imported by name from an entry babel.config.cjs splits (a package's, a feature's index,
// the presenters') arrives as `<entry>/root/<name>` and resolves to the module that
// exports it, found by following the entry's re-exports, so a screen's first load carries the
// modules it reads and not the whole entry (D-448). A name found nowhere, or in more than one
// module, resolves to the entry.
const ROOT_NAME_REQUEST =
  /^(@[a-z]+\/[a-z-]+(?:\/[a-z]+)?|@\/[a-z]+\/[a-z-]+|react-i18next)\/root\/([A-Za-z_$][\w$]*)$/;
// A function of uuid arrives as `uuid/root/<name>`: the file of that name beside the entry, whose
// default export it is. A name with no file is an error, as an import of it would be.
const UUID_NAME_REQUEST = /^uuid\/root\/([A-Za-z\d]+)$/;
const DECLARED =
  /^export (?:async function\*?|function\*?|const|let|class|enum) ([A-Za-z_$][\w$]*)/gm;
const NAMED = /^export \{([^}]*)\}(?: from ['"]([^'"]+)['"])?/gm;
const IMPORTED = /^import \{([^}]*)\} from ['"]([^'"]+)['"]/gm;
const STAR = /^export \* from ['"]([^'"]+)['"]/gm;

const exportsByFile = new Map();

/** The file a relative request names: our packages write the extension, the app and others do not. */
function moduleFile(folder, request) {
  const filePath = path.resolve(folder, request);
  const written = ['', '.ts', '.tsx', '.js'].map((extension) => `${filePath}${extension}`);
  return written.find((candidate) => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile());
}

/** What one module exports: the names it defines, those it passes on, and the modules it opens. */
function exportsOf(filePath) {
  const { mtimeMs } = fs.statSync(filePath);
  const known = exportsByFile.get(filePath);
  if (known && known.mtimeMs === mtimeMs) {
    return known;
  }
  const source = fs.readFileSync(filePath, 'utf8');
  const from = (request) =>
    request?.startsWith('.') ? moduleFile(path.dirname(filePath), request) : undefined;
  const own = new Set([...source.matchAll(DECLARED)].map((match) => match[1]));
  const passed = new Map();
  // A name the module imports and exports again is defined where it was imported from.
  const imported = new Map();
  for (const [, clause, request] of source.matchAll(IMPORTED)) {
    for (const part of clause.replace(/\/\/.*$/gm, '').split(',')) {
      const name = part.trim();
      if (name !== '' && !/\s/.test(name)) {
        imported.set(name, request);
      }
    }
  }
  for (const [, clause, request] of source.matchAll(NAMED)) {
    for (const part of clause.replace(/\/\/.*$/gm, '').split(',')) {
      const [name, alias] = part.trim().split(/\s+as\s+/);
      if (name === '' || name.startsWith('type ')) {
        continue;
      }
      // A renamed export, or one of another package, exists under that name in this module alone.
      const next = from(request ?? imported.get(name));
      if (alias !== undefined || next === undefined) {
        own.add(alias ?? name);
      } else {
        passed.set(name, next);
      }
    }
  }
  const stars = [...source.matchAll(STAR)]
    .map((match) => from(match[1]))
    .filter((next) => next !== undefined);
  const found = { mtimeMs, own, passed, stars };
  exportsByFile.set(filePath, found);
  return found;
}

/** The modules that define `name` among those `filePath` exports. */
function modulesDefining(filePath, name, seen = new Set()) {
  if (seen.has(filePath)) {
    return [];
  }
  seen.add(filePath);
  const { own, passed, stars } = exportsOf(filePath);
  if (own.has(name)) {
    return [filePath];
  }
  const next = passed.get(name);
  return next === undefined
    ? stars.flatMap((star) => modulesDefining(star, name, seen))
    : modulesDefining(next, name, seen);
}

// The web build leaves out what web-build/left-out.cjs lists, and gives the router the parts of
// `react-native` it reads instead of the whole.
const WEB_BUILD = path.join(__dirname, 'web-build');
const ROUTER_MODULE = /[\\/]node_modules[\\/]expo-router[\\/]build[\\/]/;
const REACT_NATIVE = 'react-native-web/dist/index.js';
const PACKAGE_PATH = /^.*[\\/]node_modules[\\/]/;
const leftOut = new Set(LEFT_OUT);

/** What stands in the web build for a module of a package: nothing, a small module, or itself. */
function inWebBuild(resolution, origin) {
  if (resolution.type !== 'sourceFile' || !PACKAGE_PATH.test(resolution.filePath)) {
    return resolution;
  }
  const name = resolution.filePath.replace(PACKAGE_PATH, '').split(path.sep).join('/');
  if (leftOut.has(name)) {
    return { type: 'empty' };
  }
  const [scope, bare] = origin.replace(PACKAGE_PATH, '').split(/[\\/]/);
  const asking = scope.startsWith('@') ? `${scope}/${bare}` : scope;
  const replacement =
    name === REACT_NATIVE && ROUTER_MODULE.test(origin)
      ? 'router-react-native.js'
      : (REPLACED_FOR[asking]?.[name] ?? REPLACED[name]);
  return replacement === undefined
    ? resolution
    : { type: 'sourceFile', filePath: path.join(WEB_BUILD, replacement) };
}

// The web app starts with few catalogs, and each of the others arrives with the code that draws it:
// babel.config.cjs writes `@citizenrun/shared/words/<catalog>` into that code. The phones hold all.
const APP_CATALOGS = /[\\/]packages[\\/]shared[\\/]src[\\/]i18n[\\/]app-catalogs\.ts$/;
const WORDS_REQUEST = /^@citizenrun\/shared\/words\/([a-z][A-Za-z]*)$/;

const upstreamResolve = config.resolver.resolveRequest;

function resolveUpstream(context, moduleName, platform) {
  return upstreamResolve
    ? upstreamResolve(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
}

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === ZOD_LOCALES_REQUEST && ZOD_ENTRY_FOLDER.test(context.originModulePath)) {
    return { type: 'sourceFile', filePath: ZOD_LOCALES };
  }
  if (platform === 'web' && PLURAL_RULES_REQUEST.test(moduleName)) {
    return { type: 'empty' };
  }
  const apiName = API_NAME_REQUEST.exec(moduleName);
  if (apiName) {
    const entry = resolveUpstream(context, API_ENTRY, platform);
    const filePath =
      entry.type === 'sourceFile'
        ? apiFileDefining(path.dirname(entry.filePath), apiName[1])
        : null;
    return filePath ? { type: 'sourceFile', filePath } : entry;
  }
  const rootName = ROOT_NAME_REQUEST.exec(moduleName);
  if (rootName) {
    const [, rootEntry, name] = rootName;
    // react-i18next keeps other files for `require`, which bring a second i18next: the request that
    // Babel wrote was an import.
    const asked = rootEntry === 'react-i18next' ? { ...context, isESMImport: true } : context;
    const entry = resolveUpstream(asked, rootEntry, platform);
    const files = entry.type === 'sourceFile' ? modulesDefining(entry.filePath, name) : [];
    return files.length === 1 ? { type: 'sourceFile', filePath: files[0] } : entry;
  }
  const uuidName = UUID_NAME_REQUEST.exec(moduleName);
  if (uuidName) {
    const entry = resolveUpstream(context, 'uuid', platform);
    const filePath =
      entry.type === 'sourceFile'
        ? moduleFile(path.dirname(entry.filePath), `./${uuidName[1]}.js`)
        : undefined;
    return filePath
      ? { type: 'sourceFile', filePath }
      : resolveUpstream(context, moduleName, platform);
  }
  const words = WORDS_REQUEST.exec(moduleName);
  if (words) {
    const entry = resolveUpstream(context, '@citizenrun/shared', platform);
    return {
      type: 'sourceFile',
      filePath: path.join(path.dirname(entry.filePath), 'i18n', 'words', `${words[1]}.ts`),
    };
  }
  const resolution = resolveUpstream(context, moduleName, platform);
  if (platform === 'web' && APP_CATALOGS.test(resolution.filePath ?? '')) {
    return {
      ...resolution,
      filePath: path.join(path.dirname(resolution.filePath), 'first-catalogs.ts'),
    };
  }
  return platform === 'web' ? inWebBuild(resolution, context.originModulePath) : resolution;
};

// The web app and the API share one origin in development: these paths go to the local API.
const FORWARDED_PREFIXES = ['/v1/', '/og/', '/m/', '/map/', '/tiles/', '/.well-known/'];
const FORWARDED_PATHS = ['/healthz', '/readyz'];

function isForwarded(url) {
  const path = (url ?? '').split('?')[0];
  return (
    FORWARDED_PATHS.includes(path) || FORWARDED_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}

function forward(req, res) {
  const target = new URL(process.env.DEV_API_ORIGIN || 'http://localhost:8080');
  const transport = target.protocol === 'https:' ? https : http;
  const upstream = transport.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: target.host },
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
}

const defaultEnhance = config.server?.enhanceMiddleware;

config.server = {
  ...config.server,
  enhanceMiddleware: (metroMiddleware, server) => {
    const inner = defaultEnhance ? defaultEnhance(metroMiddleware, server) : metroMiddleware;
    return (req, res, next) => {
      if (isForwarded(req.url)) {
        forward(req, res);
        return;
      }
      inner(req, res, next);
    };
  },
};

module.exports = config;
