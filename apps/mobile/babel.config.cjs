const fs = require('node:fs');
const path = require('node:path');

// Each value imported, or exported again, by name from the generated API client's entry becomes a
// request of its own, `@citizenrun/shared/api/<name>`, which metro.config.cjs resolves to the one
// generated file that defines it. Metro bundles whole modules, so without this the entry brings
// every generated operation into the first chunk that imports one (D-164). Type imports, default
// and namespace imports stay on the entry.
const API_ENTRY = '@citizenrun/shared/api';

// The same for each entry below, whose modules every screen's first load would carry otherwise: a
// value imported from one becomes `<entry>/root/<name>` (D-448). They are the shared package's own
// entry and its record and funding entries, the card package's, the list's, whose recycling hook
// most components read without a list, and in the app the index of each feature and of the
// presenters. Only this app's builds do it. The admin web reads this file for its own build, and
// its Metro configuration does not know the request.
const ROOT_ENTRY =
  /^(?:@citizenrun\/shared(?:\/(?:record|funding))?|@citizenrun\/cards|@shopify\/flash-list|react-i18next|@\/features\/[a-z-]+|@\/ui\/present)$/;

// uuid's entry gives each of its functions the name of a file whose default export it is, and the
// app reads one of them: `{ v7 }` becomes the default of `uuid/root/v7` (D-448).
const DEFAULTS_ENTRY = 'uuid';

/** The folder the requests of an entry's names stand under; null for a module that is not split. */
function requestFolder(source, cwd) {
  if (source === API_ENTRY) {
    return API_ENTRY;
  }
  const split = source === DEFAULTS_ENTRY || ROOT_ENTRY.test(source);
  return split && cwd === __dirname ? `${source}/root` : null;
}

/** The name a specifier reads from the entry; null for a type, a default or a namespace. */
function valueName(specifier) {
  const named = specifier.type === 'ImportSpecifier' || specifier.type === 'ExportSpecifier';
  if (!named || specifier.importKind === 'type' || specifier.exportKind === 'type') {
    return null;
  }
  const read = specifier.type === 'ImportSpecifier' ? specifier.imported : specifier.local;
  return read.type === 'Identifier' ? read.name : read.value;
}

/** Gives each value a declaration reads by name from a split entry a declaration of its own. */
function splitDeclaration(path, cwd, declare) {
  const { node } = path;
  const folder = node.source ? requestFolder(node.source.value, cwd) : null;
  if (folder === null || node.importKind === 'type' || node.exportKind === 'type') {
    return;
  }
  const kept = node.specifiers.filter((specifier) => valueName(specifier) === null);
  if (kept.length === node.specifiers.length) {
    return;
  }
  const declarations = node.specifiers
    .filter((specifier) => valueName(specifier) !== null)
    .map((specifier) => declare([specifier], `${folder}/${valueName(specifier)}`));
  if (kept.length > 0) {
    declarations.push(declare(kept, node.source.value));
  }
  path.replaceWithMultiple(declarations);
}

function splitNamedImports({ types: t }) {
  const fromDefault = (specifier) =>
    t.isImportSpecifier(specifier) ? t.importDefaultSpecifier(specifier.local) : specifier;
  return {
    name: 'split-named-imports',
    visitor: {
      ImportDeclaration(path, state) {
        const named = path.node.source.value !== DEFAULTS_ENTRY;
        splitDeclaration(path, state.cwd, (specifiers, source) =>
          t.importDeclaration(
            named ? specifiers : specifiers.map(fromDefault),
            t.stringLiteral(source),
          ),
        );
      },
      ExportNamedDeclaration(path, state) {
        splitDeclaration(path, state.cwd, (specifiers, source) =>
          t.exportNamedDeclaration(null, specifiers, t.stringLiteral(source)),
        );
      },
    },
  };
}

// The catalogs the web app does not hold from the start (packages/shared/src/i18n/first-catalogs.ts):
// a module that writes a key of one, as `office:hero.title`, or names one first for its hook, whose
// keys it may then write alone, gets an import of `@citizenrun/shared/words/<catalog>`, which
// metro.config.cjs resolves to the file that joins it. So each chunk brings the words its code draws, before it draws them. The phones' builds hold every
// catalog, and so does the admin web, which reads this file for its own build.
const WORDS_FOLDER = path.join(__dirname, '../../packages/shared/src/i18n/words');
const WORDS = new Set(fs.readdirSync(WORDS_FOLDER).map((file) => path.basename(file, '.ts')));
// The catalogs' own files, and what is said of their keys.
const WORDS_SOURCE = path.join('packages', 'shared', 'src', 'i18n');
const KEY = /^([a-z][A-Za-z]*):/;
const PACKAGE = /[\\/]node_modules[\\/]/;

function wordsWithTheirCode({ types: t }) {
  const isType = (path) => t.isTSLiteralType(path.parent) || t.isTSEnumMember(path.parent);
  const bare = (node) => (t.isTSAsExpression(node) ? bare(node.expression) : node);
  /** The first name of a list of catalogs, or the one name: the catalog of a key written alone. */
  const firstName = (node) => {
    const list = bare(node);
    const first = t.isArrayExpression(list) ? list.elements[0] : list;
    return t.isStringLiteral(first) ? first.value : null;
  };
  return {
    name: 'words-with-their-code',
    visitor: {
      Program(program, state) {
        const file = state.filename ?? '';
        if (state.cwd !== __dirname || PACKAGE.test(file) || file.includes(WORDS_SOURCE)) {
          return;
        }
        const read = new Set();
        const keep = (catalog) => {
          if (WORDS.has(catalog)) read.add(catalog);
        };
        const keepKey = (text) => keep(KEY.exec(text ?? '')?.[1]);
        program.traverse({
          StringLiteral(path) {
            if (!isType(path)) keepKey(path.node.value);
          },
          TemplateLiteral(path) {
            if (!isType(path)) keepKey(path.node.quasis[0]?.value.cooked);
          },
          CallExpression({ node }) {
            if (t.isIdentifier(node.callee, { name: 'useTranslation' })) {
              keep(firstName(node.arguments[0]));
            }
          },
          VariableDeclarator({ node }) {
            if (t.isIdentifier(node.id) && node.id.name.endsWith('NAMESPACES')) {
              keep(firstName(node.init));
            }
          },
          ObjectProperty({ node }) {
            if (t.isIdentifier(node.key, { name: 'ns' })) keep(firstName(node.value));
          },
        });
        for (const catalog of [...read].sort()) {
          program.unshiftContainer(
            'body',
            t.importDeclaration([], t.stringLiteral(`@citizenrun/shared/words/${catalog}`)),
          );
        }
      },
    },
  };
}

module.exports = function (api) {
  const isWeb = api.caller((caller) => caller?.platform === 'web');
  return {
    // A page has one thread, and its motion (web-build/motion.tsx) takes functions as they are.
    presets: [['babel-preset-expo', { web: { worklets: false } }]],
    plugins: [splitNamedImports, ...(isWeb ? [wordsWithTheirCode] : [])],
  };
};
