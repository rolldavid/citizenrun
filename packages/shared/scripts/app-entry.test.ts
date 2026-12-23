import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Metro resolves `@citizenrun/shared` to src/index.app.ts on the web and native builds; Node, the
// tests and tsc outside the app read src/index.ts (D-960). A name the app entry leaves out would be
// undefined in the app, so the app and the cards package never import one from the root.

const PACKAGE = resolve(import.meta.dirname, '..');
const REPO = resolve(PACKAGE, '../..');
const FULL_ENTRY = join(PACKAGE, 'src/index.ts');
const APP_ENTRY = join(PACKAGE, 'src/index.app.ts');
const SCANNED = ['apps/mobile', 'packages/cards'];
// The store art's scripts run in Node and read the full root; Metro never builds them.
const NODE_ONLY = join(REPO, 'apps/mobile/store');
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'ios', 'android', 'web-build']);
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const ROOT_SPECIFIER = '@citizenrun/shared';

function entryNames(): { full: string[]; app: string[] } {
  const configPath = join(PACKAGE, 'tsconfig.json');
  const read = ts.readConfigFile(configPath, (path) => ts.sys.readFile(path));
  const config = ts.parseJsonConfigFileContent(read.config, ts.sys, PACKAGE);
  const program = ts.createProgram([FULL_ENTRY, APP_ENTRY], config.options);
  const checker = program.getTypeChecker();
  const namesOf = (entry: string): string[] => {
    const source = program.getSourceFile(entry);
    const symbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
    if (symbol === undefined) {
      throw new Error(`no module symbol for ${entry}`);
    }
    return checker
      .getExportsOfModule(symbol)
      .map((exported) => exported.name)
      .sort();
  };
  return { full: namesOf(FULL_ENTRY), app: namesOf(APP_ENTRY) };
}

function sourceFiles(folder: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIPPED_FOLDERS.has(entry.name)) {
      continue;
    }
    const path = join(folder, entry.name);
    if (path === NODE_ONLY) {
      continue;
    }
    if (entry.isDirectory()) {
      files.push(...sourceFiles(path));
    } else if (SOURCE_FILE.test(entry.name)) {
      files.push(path);
    }
  }
  return files;
}

function isRoot(specifier: ts.Expression | undefined): boolean {
  return (
    specifier !== undefined && ts.isStringLiteral(specifier) && specifier.text === ROOT_SPECIFIER
  );
}

/** Every name one file reads from the package root: named imports and re-exports, and `ns.name`. */
function rootNames(path: string): string[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const names: string[] = [];
  const namespaces = new Set<string>();
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && isRoot(statement.moduleSpecifier)) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        names.push(
          ...bindings.elements.map((element) => (element.propertyName ?? element.name).text),
        );
      } else if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        namespaces.add(bindings.name.text);
      }
    }
    if (ts.isExportDeclaration(statement) && isRoot(statement.moduleSpecifier)) {
      const clause = statement.exportClause;
      if (clause !== undefined && ts.isNamedExports(clause)) {
        names.push(
          ...clause.elements.map((element) => (element.propertyName ?? element.name).text),
        );
      }
    }
  }
  if (namespaces.size > 0) {
    const visit = (node: ts.Node): void => {
      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        namespaces.has(node.expression.text)
      ) {
        names.push(node.name.text);
      } else if (
        ts.isQualifiedName(node) &&
        ts.isIdentifier(node.left) &&
        namespaces.has(node.left.text)
      ) {
        names.push(node.right.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return names;
}

/** The package's modules `entry` loads when it runs, its type imports and `import()` calls aside. */
function loadedModules(entry: string): Set<string> {
  const loaded = new Set<string>();
  const waiting = [entry];
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    if (loaded.has(path)) {
      continue;
    }
    loaded.add(path);
    const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    });
    const source = ts.createSourceFile(path, outputText, ts.ScriptTarget.Latest);
    for (const statement of source.statements) {
      if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
        const specifier = statement.moduleSpecifier;
        if (specifier !== undefined && ts.isStringLiteral(specifier)) {
          if (specifier.text.startsWith('.')) {
            waiting.push(resolve(dirname(path), specifier.text));
          }
        }
      }
    }
  }
  return loaded;
}

describe('the app entry of @citizenrun/shared', () => {
  const { full, app } = entryNames();

  it('exports only names the full root exports', () => {
    expect(app.filter((name) => !full.includes(name))).toEqual([]);
  });

  it('loads none of the record and funding schemas, which the app reads as types', () => {
    const loaded = [...loadedModules(APP_ENTRY)].map((path) => relative(PACKAGE, path));
    expect(loaded).toContain('src/schemas/web.ts');
    for (const module of ['schemas/record.ts', 'schemas/funding.ts', 'bundle/money-schemas.ts']) {
      expect(loaded).not.toContain(`src/${module}`);
    }
  });

  it('is what Metro resolves on the web and native builds, and Node and tsc read the full root', () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as {
      exports: Record<string, unknown>;
    };
    expect(manifest.exports['.']).toEqual({
      'react-native': './src/index.app.ts',
      browser: './src/index.app.ts',
      types: './src/index.ts',
      default: './src/index.ts',
    });
  });

  it('no file Metro builds imports the Node-only store scripts', () => {
    const importers = sourceFiles(join(REPO, 'apps/mobile'))
      .filter((path) => !/\.test\.tsx?$/.test(path))
      .filter((path) =>
        ts
          .preProcessFile(readFileSync(path, 'utf8'), true, true)
          .importedFiles.some(
            ({ fileName }) =>
              fileName.startsWith('.') &&
              `${resolve(dirname(path), fileName)}${sep}`.startsWith(`${NODE_ONLY}${sep}`),
          ),
      );
    expect(importers.map((path) => relative(REPO, path))).toEqual([]);
  });

  it('holds every name the app and the cards package import from the root', () => {
    const omitted = new Set(full.filter((name) => !app.includes(name)));
    const read: string[] = [];
    const missing: string[] = [];
    for (const folder of SCANNED) {
      for (const path of sourceFiles(join(REPO, folder))) {
        for (const name of rootNames(path)) {
          read.push(name);
          if (omitted.has(name)) {
            missing.push(`${relative(REPO, path)}: ${name}`);
          }
        }
      }
    }
    // The scan finds the app's imports, so an empty list of missing names means something.
    expect(new Set(read).size).toBeGreaterThan(100);
    expect(missing).toEqual([]);
  });
}, 60_000);
