import ts from 'typescript';

/**
 * What the web build's own motion (apps/mobile/web-build/motion.tsx) holds of the two packages it
 * stands for, and where a source asks for more. TypeScript cannot say so: the app is checked against
 * the packages' own types, which phones run.
 */

export const MOTION_PACKAGES = ['react-native-reanimated', 'react-native-worklets'] as const;
/** The members read of these exports are read of an object of the module. */
const OBJECTS = ['default', 'Easing', 'ReduceMotion'] as const;
/** What makes a value that moves. */
const MAKERS = ['useSharedValue', 'makeMutable'];
const VALUE_MEMBERS = ['get', 'set', 'value'];
/** The animations of the library that a view is given as props. */
const VIEW_PROPS = [
  'entering',
  'exiting',
  'layout',
  'sharedTransitionTag',
  'sharedTransitionStyle',
];

export type HeldMotion = {
  names: ReadonlySet<string>;
  members: Readonly<Record<string, ReadonlySet<string>>>;
  /** What each motion takes as its settings. */
  settings: Readonly<Record<string, ReadonlySet<string>>>;
};

function parse(file: string, text: string): ts.SourceFile {
  const kind = file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}

const isExported = (node: ts.Statement): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword);

function keysOf(node: ts.Expression | undefined): Set<string> {
  const object = node !== undefined && ts.isAsExpression(node) ? node.expression : node;
  if (object === undefined || !ts.isObjectLiteralExpression(object)) return new Set();
  return new Set(
    object.properties.flatMap(({ name }) =>
      name !== undefined && ts.isIdentifier(name) ? [name.text] : [],
    ),
  );
}

/** Reads the module: its exports, the keys of its objects and the settings its motions take. */
export function heldMotion(text: string): HeldMotion {
  const names = new Set<string>();
  const objects = new Map<string, Set<string>>();
  const settings: Record<string, Set<string>> = {};
  let standard: string | null = null;
  for (const node of parse('motion.tsx', text).statements) {
    if (ts.isVariableStatement(node)) {
      for (const { name, initializer } of node.declarationList.declarations) {
        if (!ts.isIdentifier(name)) continue;
        objects.set(name.text, keysOf(initializer));
        if (isExported(node)) names.add(name.text);
      }
    } else if (ts.isFunctionDeclaration(node) && node.name !== undefined && isExported(node)) {
      names.add(node.name.text);
      const taken = node.parameters[1]?.name;
      if (taken !== undefined && ts.isObjectBindingPattern(taken)) {
        // Every motion of the app has chosen its form already, so this one is accepted and not read.
        settings[node.name.text] = new Set([
          'reduceMotion',
          ...taken.elements.flatMap(({ name }) => (ts.isIdentifier(name) ? [name.text] : [])),
        ]);
      }
    } else if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) {
      names.add('default');
      standard = node.expression.text;
    }
  }
  const members = Object.fromEntries(
    OBJECTS.map((name) => [
      name,
      objects.get(name === 'default' ? (standard ?? '') : name) ?? new Set<string>(),
    ]),
  );
  return { names, members, settings };
}

const isType = (clause: ts.ImportClause | undefined): boolean =>
  clause?.phaseModifier === ts.SyntaxKind.TypeKeyword;

const packageOf = (specifier: string): string | null =>
  MOTION_PACKAGES.find((name) => specifier === name || specifier.startsWith(`${name}/`)) ?? null;

/** Every place of a source that needs more of the two packages than the module holds. */
export function motionProblems(file: string, text: string, held: HeldMotion): string[] {
  if (!MOTION_PACKAGES.some((name) => text.includes(name))) return [];
  const source = parse(file, text);
  const problems: string[] = [];
  const say = (node: ts.Node, what: string): void => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    problems.push(`${file}:${String(line + 1)}: ${what}`);
  };
  /** The local name of each export that is imported, and the values that were made with one. */
  const locals = new Map<string, string>();
  const values = new Set<string>();

  const take = (node: ts.Node, name: string, local: string): void => {
    if (held.names.has(name)) locals.set(local, name);
    else say(node, `the motion of the web build has no ${name}`);
  };
  const readImport = (node: ts.ImportDeclaration | ts.ExportDeclaration): void => {
    const { moduleSpecifier } = node;
    if (moduleSpecifier === undefined || !ts.isStringLiteral(moduleSpecifier)) return;
    const from = packageOf(moduleSpecifier.text);
    if (from === null) return;
    const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
    if (ts.isImportDeclaration(node) ? isType(clause) : node.isTypeOnly) return;
    if (from !== moduleSpecifier.text) {
      say(node, `${moduleSpecifier.text} is no part of the web build: import from ${from}`);
      return;
    }
    if (clause?.name !== undefined) take(clause.name, 'default', clause.name.text);
    const bound = ts.isImportDeclaration(node) ? clause?.namedBindings : node.exportClause;
    if (bound === undefined) {
      if (ts.isExportDeclaration(node)) say(node, `name what is passed on of ${from}`);
    } else if (ts.isNamedImports(bound) || ts.isNamedExports(bound)) {
      for (const each of bound.elements) {
        if (!each.isTypeOnly) take(each, (each.propertyName ?? each.name).text, each.name.text);
      }
    } else say(node, `import by name from ${from}`);
  };

  const readCall = (node: ts.CallExpression): void => {
    const [first, second, third] = node.arguments;
    const isLoad =
      node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require');
    if (isLoad && first !== undefined && ts.isStringLiteral(first)) {
      const from = packageOf(first.text);
      if (from !== null) say(node, `import by name from ${from}`);
    }
    if (!ts.isIdentifier(node.expression)) return;
    const name = locals.get(node.expression.text);
    if (name === undefined) return;
    if (MAKERS.includes(name)) {
      const { parent } = node;
      if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
        values.add(parent.name.text);
      }
    }
    const settings = held.settings[name];
    if (settings !== undefined) {
      if (second === undefined) say(node, `${name} of the web build needs its settings`);
      for (const key of keysOf(second)) {
        if (!settings.has(key)) say(node, `${name} of the web build knows no ${key}`);
      }
    }
    if (name === 'withRepeat' && third !== undefined && third.kind !== ts.SyntaxKind.FalseKeyword) {
      say(node, 'withRepeat of the web build never turns back');
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) readImport(node);
    else if (ts.isCallExpression(node)) readCall(node);
    else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const member = node.name.text;
      const name = locals.get(node.expression.text);
      const members = name === undefined ? undefined : held.members[name];
      if (members !== undefined && !members.has(member)) {
        say(node, `the motion of the web build has no ${node.expression.text}.${member}`);
      }
      if (values.has(node.expression.text) && !VALUE_MEMBERS.includes(member)) {
        say(node, `a moving value of the web build has no ${member}`);
      }
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const { tagName } = node;
      const isMoving =
        ts.isPropertyAccessExpression(tagName) &&
        ts.isIdentifier(tagName.expression) &&
        locals.get(tagName.expression.text) === 'default';
      for (const prop of isMoving ? node.attributes.properties : []) {
        if (ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name)) {
          if (VIEW_PROPS.includes(prop.name.text)) {
            say(prop, `the views of the web build take no ${prop.name.text}`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return problems;
}
