import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// The compiler lifts a callback that needs nothing of its component to the top of the module. Inside
// a worklet that callback is then no worklet: a phone ends the app when the worklet calls it, while
// a browser, which has one thread, runs it. Such a callback belongs in a worklet of its own at the
// top of the module.

type Node = { type: string; name?: string } & Record<string, unknown>;
type Babel = {
  transformSync: (code: string, options: Record<string, unknown>) => { code?: string } | null;
  parseSync: (code: string, options: Record<string, unknown>) => { program: { body: Node[] } };
  traverse: (ast: unknown, visitor: { CallExpression: (path: { node: Node }) => void }) => void;
};

const APP = join(repoRoot(), 'apps/mobile');
const fromApp = createRequire(join(APP, 'package.json'));
const fromPreset = createRequire(fromApp.resolve('babel-preset-expo'));
const babel = fromPreset('@babel/core') as Babel;

const LIFTED = /^_temp\d*$/;
const THREADED = /'worklet'|useAnimated|useDerivedValue|use\w+Gesture\(|scheduleOnUI/;

/** What the phone build makes of a module. */
function compile(code: string, filename: string): string {
  const result = babel.transformSync(code, {
    filename,
    cwd: APP,
    root: APP,
    configFile: join(APP, 'babel.config.cjs'),
    caller: {
      name: 'metro',
      bundler: 'metro',
      platform: 'ios',
      engine: 'hermes',
      isDev: false,
      supportsReactCompiler: true,
    },
  });
  return result?.code ?? '';
}

/** The lifted functions a worklet is handed: what it holds is the argument of the call that makes it. */
function liftedFromWorklets(code: string, filename: string): string[] {
  const ast = babel.parseSync(compile(code, filename), { configFile: false, babelrc: false });
  const lifted = new Set(
    ast.program.body
      .filter((node) => node.type === 'FunctionDeclaration')
      .map((node) => (node['id'] as Node).name ?? '')
      .filter((name) => LIFTED.test(name)),
  );
  const found: string[] = [];
  babel.traverse(ast, {
    CallExpression: ({ node }) => {
      if (!(node['callee'] as Node).type.includes('Function')) return;
      for (const argument of node['arguments'] as Node[]) {
        const held =
          argument.type === 'ObjectExpression'
            ? (argument['properties'] as Node[]).map((property) => property['value'] as Node)
            : argument.type === 'ArrayExpression'
              ? (argument['elements'] as Node[])
              : [];
        for (const value of held) {
          const name = value.name ?? '';
          if (lifted.has(name)) found.push(name);
        }
      }
    },
  });
  return found;
}

describe('worklets', () => {
  it('a callback that needs nothing of its component is lifted out of the worklet', () => {
    const sample = [
      "import { useSharedValue } from 'react-native-reanimated';",
      'export function useWidths(boxes: readonly { width: number }[]) {',
      '  const widths = useSharedValue<number[]>([]);',
      '  const take = () => {',
      "    'worklet';",
      '    widths.set(boxes.map((box) => box.width));',
      '  };',
      '  return take;',
      '}',
    ].join('\n');
    expect(liftedFromWorklets(sample, join(APP, 'src/ui/sample.ts'))).toHaveLength(1);
  });

  it('no worklet of the app calls one', { timeout: 60_000 }, () => {
    const files = globSync('src/**/*.{ts,tsx}', { cwd: APP })
      .filter((file) => !file.includes('.test.') && !file.includes('.fixtures.'))
      .map((file) => ({ file, code: readFileSync(join(APP, file), 'utf8') }))
      .filter(({ code }) => THREADED.test(code));
    expect(files.length).toBeGreaterThan(5);
    const broken = files.filter(
      ({ file, code }) => liftedFromWorklets(code, join(APP, file)).length > 0,
    );
    expect(broken.map(({ file }) => file)).toEqual([]);
  });
});
