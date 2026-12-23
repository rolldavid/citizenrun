// Each value imported, or exported again, by name from the generated API client's entry becomes a
// request of its own, `@citizenrun/shared/api/<name>`, which metro.config.cjs resolves to the one
// generated file that defines it. Metro bundles whole modules, so without this the entry brings
// every generated operation into the first chunk that imports one (D-164). Type imports, default
// and namespace imports stay on the entry.
const API_ENTRY = '@citizenrun/shared/api';

// The same for the shared package's own entry, whose modules every screen's first load would carry
// otherwise: a value imported from it becomes `@citizenrun/shared/root/<name>` (D-448). Only this
// app's builds do it. The admin web reads this file for its own build, and its Metro configuration
// does not know the request.
const ROOT_ENTRY = '@citizenrun/shared';

/** The folder the requests of an entry's names stand under; null for a module that is not split. */
function requestFolder(source, cwd) {
  if (source === API_ENTRY) {
    return API_ENTRY;
  }
  return source === ROOT_ENTRY && cwd === __dirname ? `${ROOT_ENTRY}/root` : null;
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
  return {
    name: 'split-named-imports',
    visitor: {
      ImportDeclaration(path, state) {
        splitDeclaration(path, state.cwd, (specifiers, source) =>
          t.importDeclaration(specifiers, t.stringLiteral(source)),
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

module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'], plugins: [splitNamedImports] };
};
