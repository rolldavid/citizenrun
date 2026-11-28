import { tokensOnly } from './tokens-only.ts';
import { ruleTester, testable } from '../rule-tester.ts';

const FEATURE = 'apps/mobile/src/features/x/a.tsx';
const TEMPLATE = 'packages/cards/src/templates/x.tsx';
const SHEET =
  'declare const StyleSheet: { create<T>(styles: T): T };\ndeclare const space: number[];\n';
/** A component file that draws a gradient with react-native-svg's elements. */
const COMPONENT = 'apps/mobile/src/ui/components/x.tsx';
const SVG =
  'declare const Stop: (props: object) => null;\ndeclare const LinearGradient: (props: object) => null;\ndeclare const token: { stops: [string, number][]; peak: number; fadeAt: number; color: string };\n';
const TOKENS =
  'declare const shadowLayers: object[];\ndeclare const blurToken: string;\ndeclare const curve: [number, number, number, number];\ndeclare const Easing: { bezier(...n: number[]): unknown };\n';

ruleTester().run('tokens-only', testable(tokensOnly), {
  valid: [
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { padding: 0 } });`,
    },
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { width: '50%' } });`,
    },
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { color: 'transparent' } });`,
    },
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { padding: (space[4] ?? 0) * 2 } });`,
    },
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { flex: 1 } });`,
    },
    // Shadows, gradient stops, blur and curves read from the tokens.
    {
      filename: COMPONENT,
      code: `${SHEET}${TOKENS}export const s = StyleSheet.create({ card: { boxShadow: shadowLayers } });`,
    },
    {
      filename: COMPONENT,
      code: `${TOKENS}export const layer = { boxShadow: shadowLayers.map((l) => l) };`,
    },
    {
      filename: COMPONENT,
      code: `${SVG}export const a = <LinearGradient>{token.stops.map(([stopColor, offset]) => <Stop key={offset} offset={offset} stopColor={stopColor} />)}</LinearGradient>;`,
    },
    {
      filename: COMPONENT,
      code: `${SVG}export const a = <><Stop offset={0} stopColor={token.color} stopOpacity={token.peak} /><Stop offset={token.fadeAt} stopColor={token.color} stopOpacity={0} /></>;`,
    },
    {
      filename: COMPONENT,
      code: `${SVG}export const a = <Stop offset="0%" stopColor="currentColor" />;`,
    },
    {
      filename: COMPONENT,
      code: `${SHEET}${TOKENS}export const s = StyleSheet.create({ bar: { backdropFilter: blurToken } });`,
    },
    {
      filename: COMPONENT,
      code: `${TOKENS}export const ease = Easing.bezier(...curve);`,
    },
    {
      filename: COMPONENT,
      code: "declare const isLine: unknown;\nexport const layer = { id: 'roads', filter: isLine };",
    },
    {
      filename: COMPONENT,
      code: "export const layer = { filter: ['match', ['id'], [1, 2, 3], true, false] };",
    },
    {
      filename: COMPONENT,
      code: "export const query = { filter: 'following', limit: { count: 3 } };",
    },
    {
      filename: COMPONENT,
      code: `${SHEET}export const s = StyleSheet.create({ card: { shadowOpacity: 0 } });`,
    },
    {
      filename: 'apps/mobile/src/ui/motion.ts',
      code: 'declare const Easing: { bezier(...n: number[]): unknown };\nexport const ease = Easing.bezier(0.2, 0.8, 0.2, 1);',
    },
    {
      filename: 'packages/shared/src/design/css.ts',
      code: "export const css = { '--shadow-card': '0 4px 12px rgba(17, 20, 51, 0.08)' };",
    },
    {
      filename: 'apps/mobile/src/ui/components/x.test.tsx',
      code: "export const probe = { boxShadow: '0 4px 12px black' };",
    },
    { filename: 'apps/mobile/src/ui/tokens.ts', code: "export const ink = { color: '#141412' };" },
    {
      filename: 'packages/shared/src/design/tokens.ts',
      code: "export const ink = { color: '#141412' };",
    },
    { filename: FEATURE, code: 'export const pageSize = { count: 12 };' },
    {
      filename: 'apps/mobile/src/platform/auth/provider-art.ts',
      code: "export const appleBlack = { color: '#000000' };",
    },
    { filename: 'apps/api/src/a.ts', code: "export const ink = { color: '#141412' };" },
    {
      filename: 'apps/mobile/src/features/x/a.test.tsx',
      code: "export const ink = { color: '#141412' };",
    },
  ],
  invalid: [
    // A shadow written out: a boxShadow string, a template, a layer object and the shadow props.
    {
      filename: COMPONENT,
      code: `${SHEET}export const s = StyleSheet.create({ card: { boxShadow: '0 4px 12px rgba(17, 20, 51, 0.08)' } });`,
      errors: [{ messageId: 'shadow' }],
    },
    {
      filename: COMPONENT,
      code: "declare const View: (props: object) => null;\nexport const a = <View style={{ boxShadow: '0 2px 6px currentColor' }} />;",
      errors: [{ messageId: 'shadow' }],
    },
    {
      filename: COMPONENT,
      code: 'declare const y: number;\nexport const card = { boxShadow: `0 ${y}px 12px` };',
      errors: [{ messageId: 'shadow' }],
    },
    {
      filename: COMPONENT,
      code: 'declare const ink: string;\nexport const card = { boxShadow: [{ offsetX: 0, offsetY: 4, blurRadius: 12, color: ink }] };',
      errors: [{ messageId: 'shadow' }, { messageId: 'shadow' }],
    },
    {
      filename: COMPONENT,
      code: `${SHEET}declare const ink: string;\nexport const s = StyleSheet.create({ card: { shadowColor: ink, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 8, elevation: 3 } });`,
      errors: [
        { messageId: 'shadow' },
        { messageId: 'shadow' },
        { messageId: 'shadow' },
        { messageId: 'shadow' },
      ],
    },
    {
      filename: COMPONENT,
      code: `${SHEET}export const s = StyleSheet.create({ card: { shadowColor: '#111433' } });`,
      errors: [{ messageId: 'color' }],
    },
    {
      filename: COMPONENT,
      code: 'declare const ink: string;\nexport const raised = { shadowColor: ink, elevation: 4 };',
      errors: [{ messageId: 'shadow' }],
    },
    // A gradient stop with a literal color, offset or alpha.
    {
      filename: COMPONENT,
      code: `${SVG}export const a = <LinearGradient><Stop offset={0} stopColor="#3F5BFF" /></LinearGradient>;`,
      errors: [{ messageId: 'gradient' }],
    },
    {
      filename: COMPONENT,
      code: `${SVG}export const a = <Stop offset={0} stopColor="white" />;`,
      errors: [{ messageId: 'gradient' }],
    },
    {
      filename: COMPONENT,
      code: `${SVG}export const a = <Stop offset={0.55} stopColor={token.color} />;`,
      errors: [{ messageId: 'gradient' }],
    },
    {
      filename: COMPONENT,
      code: `${SVG}export const a = <Stop offset="100%" stopColor={token.color} stopOpacity={0.4} />;`,
      errors: [{ messageId: 'gradient' }, { messageId: 'gradient' }],
    },
    {
      filename: TEMPLATE,
      code: `${SVG}export const a = <Stop offset={1} stopColor={token.color} />;`,
      errors: [{ messageId: 'gradient' }],
    },
    {
      filename: COMPONENT,
      code: "export const hero = { backgroundImage: 'linear-gradient(135deg, var(--a), var(--b))' };",
      errors: [{ messageId: 'gradient' }],
    },
    // A blur written out.
    {
      filename: COMPONENT,
      code: `${SHEET}export const s = StyleSheet.create({ bar: { backdropFilter: 'blur(20px)' } });`,
      errors: [{ messageId: 'blur' }],
    },
    {
      filename: COMPONENT,
      code: "export const bar = { filter: 'blur(8px)' };",
      errors: [{ messageId: 'blur' }],
    },
    {
      filename: COMPONENT,
      code: `${SHEET}export const s = StyleSheet.create({ glow: { filter: [{ blur: 24 }] } });`,
      errors: [{ messageId: 'blur' }],
    },
    // A curve written out.
    {
      filename: COMPONENT,
      code: `${TOKENS}export const ease = Easing.bezier(0.2, 0.8, 0.2, 1);`,
      errors: [{ messageId: 'curve' }],
    },
    {
      filename: COMPONENT,
      code: "export const rise = { transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };",
      errors: [{ messageId: 'curve' }, { messageId: 'curve' }],
    },
    {
      filename: COMPONENT,
      code: "export const rise = { transitionTimingFunction: 'ease-in-out' };",
      errors: [{ messageId: 'curve' }],
    },
    {
      filename: COMPONENT,
      code: 'declare function cubicBezier(...n: number[]): string;\nexport const rise = cubicBezier(0.2, 0.8, 0.2, 1);',
      errors: [{ messageId: 'curve' }],
    },
    {
      filename: 'apps/mobile/src/platform/auth/index.native.tsx',
      code: "export const appleBlack = { color: '#000000' };",
      errors: [{ messageId: 'color' }],
    },
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { color: '#141412' } });`,
      errors: [{ messageId: 'color' }],
    },
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { backgroundColor: 'rgb(0,0,0)' } });`,
      errors: [{ messageId: 'color' }],
    },
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { borderColor: 'red' } });`,
      errors: [{ messageId: 'color' }],
    },
    {
      filename: FEATURE,
      code: `${SHEET}export const s = StyleSheet.create({ box: { padding: 12 } });`,
      errors: [{ messageId: 'size' }],
    },
    {
      filename: FEATURE,
      code: 'declare const View: (props: object) => null;\ndeclare const wide: boolean;\nexport const a = <View style={{ marginTop: wide ? 8 : -4 }} />;',
      errors: [{ messageId: 'size' }],
    },
    {
      filename: FEATURE,
      code: 'declare function withTiming(v: number, o: object): number;\nexport const v = withTiming(1, { duration: 200 });',
      errors: [{ messageId: 'motion' }],
    },
    {
      filename: FEATURE,
      code: "import { Easing } from 'react-native-reanimated';\nexport { Easing };",
      errors: [{ messageId: 'easing' }],
    },
    {
      filename: TEMPLATE,
      code: 'declare const Label: (props: object) => null;\nexport const a = <Label fontSize={40} />;',
      errors: [{ messageId: 'canvas' }],
    },
    {
      filename: FEATURE,
      code: "export const fade = { transitionDuration: '300ms' };",
      errors: [{ messageId: 'motion' }],
    },
  ],
});
