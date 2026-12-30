// Names each hook of the app whose result is new at every drawing in the build:
//   pnpm exec tsx scripts/check-kept-hooks.ts
// The React Compiler keeps what a hook hands on between drawings, and where it cannot it says
// nothing. An effect or a list that hangs on such a result starts again each time it is drawn.
// Prints one line per hook that is new on the list, or no longer belongs on it, and exits 1.
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from './lib/repo-root.ts';

type Node = { type: string } & Record<string, unknown>;
type Babel = {
  transformSync(code: string, options: object): { ast?: Node | null } | null;
};

/** The hooks that were so when the check began, by file. None is added: a hook is repaired. */
const KNOWN: readonly string[] = [
  'src/features/messages/view-models/use-thread-view-model.ts useThreadViewModel',
  'src/features/method/view-models/use-how-we-count-view-model.ts useHowWeCountViewModel',
  'src/features/nudges/view-models/use-qr-popover.ts useQrPopover',
  'src/features/onboarding/view-models/use-avatar-photo.ts useAvatarPhoto',
  'src/features/onboarding/view-models/use-location-flow.ts useLocationFlow',
  'src/features/safety/data/use-unblock-user.ts useUnblockUser',
  'src/features/settings/components/use-settings-back.ts useSettingsBack',
  'src/features/system/view-models/guard-state.ts useGuardState',
  'src/features/system/view-models/use-adults-only-view-model.ts useAdultsOnlyViewModel',
  'src/features/system/view-models/use-system-update-view-model.ts useSystemUpdateViewModel',
  'src/ui/motion.ts useFade',
  'src/ui/motion.ts useOncePerItem',
  'src/ui/touch-action.ts useTouchAction',
];

const APP = join(repoRoot(), 'apps/mobile');
const fromApp = createRequire(join(APP, 'package.json'));
const fromPreset = createRequire(realpathSync(fromApp.resolve('babel-preset-expo')));
const babel = fromPreset('@babel/core') as Babel;
const compiler = fromPreset('babel-plugin-react-compiler') as unknown;

const HOOK = /^use[A-Z]/;
const DECLARES_A_HOOK = /\b(?:function|const)\s+use[A-Z]/;
const FUNCTIONS = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'ObjectMethod',
  'ClassMethod',
]);
/** How far a value is followed through the names it hangs on. */
const MOST_STEPS = 8;

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'type') === 'string';
const nodesOf = (value: unknown): Node[] =>
  (Array.isArray(value) ? (value as unknown[]) : [value]).filter(isNode);
const nameOf = (value: unknown): string | null =>
  isNode(value) && value.type === 'Identifier' ? String(value.name) : null;

/** Each node under one, its own functions' insides left out. */
function walk(node: Node, visit: (node: Node, tests: readonly Node[]) => void): void {
  const step = (at: Node, tests: readonly Node[]): void => {
    visit(at, tests);
    if (at !== node && FUNCTIONS.has(at.type)) return;
    for (const [key, value] of Object.entries(at)) {
      if (key === 'loc' || key.endsWith('Comments')) continue;
      const under = at.type === 'IfStatement' && key === 'consequent' ? [...tests, at] : tests;
      for (const child of nodesOf(value)) step(child, under);
    }
  };
  step(node, []);
}

/** The names a kept value hangs on: each `cache[3] !== name` of the test that keeps it. */
function heldTo(test: unknown): string[] {
  return nodesOf(test).flatMap((node) => {
    if (node.type === 'LogicalExpression') return [...heldTo(node.left), ...heldTo(node.right)];
    const [left] = nodesOf(node.left);
    const isCache = left?.type === 'MemberExpression' && left.computed === true;
    const name = nameOf(node.right);
    return node.type === 'BinaryExpression' && isCache && name !== null ? [name] : [];
  });
}

/** What of a hook's result is new at every drawing; null where nothing is. */
function newEachTime(hook: Node): string | null {
  const values = new Map<string, unknown>();
  const kept = new Map<string, string[]>();
  const returned: unknown[] = [];
  walk(hook, (node, tests) => {
    if (node === hook) return;
    if (node.type === 'FunctionDeclaration') values.set(nameOf(node.id) ?? '', node);
    if (node.type === 'VariableDeclarator') {
      const name = nameOf(node.id);
      if (name !== null && isNode(node.init)) values.set(name, node.init);
    }
    if (node.type === 'AssignmentExpression') {
      const name = nameOf(node.left);
      const test = tests.at(-1)?.test;
      if (name !== null) kept.set(name, [...(kept.get(name) ?? []), ...heldTo(test)]);
    }
    if (node.type === 'ReturnStatement') returned.push(node.argument);
  });
  if (isNode(hook.body) && hook.body.type !== 'BlockStatement') returned.push(hook.body);

  const isNew = (value: unknown, called: string, steps: number): string | null => {
    if (!isNode(value) || steps > MOST_STEPS) return null;
    if (value.type === 'TSAsExpression') return isNew(value.expression, called, steps);
    if (FUNCTIONS.has(value.type)) return called;
    if (value.type === 'ArrayExpression' || value.type === 'ObjectExpression') return called;
    const name = nameOf(value);
    if (name === null) return null;
    const holds = kept.get(name);
    if (holds === undefined) return isNew(values.get(name), name, steps + 1);
    for (const held of holds) {
      const cause = isNew({ type: 'Identifier', name: held }, held, steps + 1);
      if (cause !== null) return cause;
    }
    return null;
  };
  for (const value of returned) {
    const cause = isNew(value, 'the result', 0);
    if (cause !== null) return cause;
  }
  return null;
}

/** The hooks a file declares whose result is new at every drawing, each with what makes it so. */
export function hooksNewEachTime(code: string, file: string): { hook: string; cause: string }[] {
  if (!DECLARES_A_HOOK.test(code)) return [];
  const ast = babel.transformSync(code, {
    filename: join(APP, file),
    configFile: false,
    babelrc: false,
    ast: true,
    code: false,
    parserOpts: { plugins: ['typescript', ...(file.endsWith('x') ? ['jsx'] : [])] },
    // As the preset gives it to the compiler for a release.
    plugins: [[compiler, { target: '19', panicThreshold: 'none' }]],
  })?.ast;
  const found: { hook: string; cause: string }[] = [];
  const look = (name: string | null, value: unknown): void => {
    if (name === null || !HOOK.test(name) || !isNode(value) || !FUNCTIONS.has(value.type)) return;
    const cause = newEachTime(value);
    if (cause !== null) found.push({ hook: name, cause });
  };
  if (!isNode(ast)) return [];
  walk(ast, (node) => {
    if (node.type === 'FunctionDeclaration') look(nameOf(node.id), node);
    if (node.type === 'VariableDeclarator') look(nameOf(node.id), node.init);
  });
  return found;
}

/** Every module of the app, without its tests and fixtures. */
function modules(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return /^(?:__|test$|testing$)/.test(entry.name) ? [] : modules(path);
    return /\.tsx?$/.test(entry.name) && !/\.(?:test|fixtures|d)\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

/** What is wrong with the list, given the hooks a build has. */
export function complaints(
  found: ReadonlyMap<string, string>,
  known: readonly string[] = KNOWN,
): string[] {
  return [
    ...[...found]
      .filter(([hook]) => !known.includes(hook))
      .map(
        ([hook, cause]) =>
          `${hook}: ${cause} is new at every drawing in the build. Declare it before what calls ` +
          'it, take a function that calls itself out of the hook, or keep it with useMemo.',
      ),
    ...known
      .filter((hook) => !found.has(hook))
      .map((hook) => `${hook}: is kept now, or gone. Take it off the list of the check.`),
  ];
}

function main(): void {
  const found = new Map<string, string>();
  let read = 0;
  for (const path of modules(join(APP, 'src'))) {
    const file = relative(APP, path);
    read += 1;
    for (const { hook, cause } of hooksNewEachTime(readFileSync(path, 'utf8'), file)) {
      found.set(`${file} ${hook}`, cause);
    }
  }
  const wrong = complaints(found);
  for (const line of wrong) console.error(line);
  if (wrong.length > 0) process.exitCode = 1;
  else console.log(`check-kept-hooks: ${String(read)} modules, no hook that is new on the list`);
}

if (
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
