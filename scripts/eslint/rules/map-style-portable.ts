import type { Rule } from 'eslint';
import { MAP_FONTS } from '@citizenrun/shared';
import type { MapPortabilityRule } from '@citizenrun/shared';
import {
  child,
  children,
  keyOf,
  memberName,
  nameOf,
  parentOf,
  report,
  stringValue,
  templateParts,
  unwrap,
} from '../ast.ts';
import type { AstNode, Listener } from '../ast.ts';
import { matchesAny, repoRelative } from '../paths.ts';

/** The three files that write map style JSON in source (D-201, D-549). */
const INCLUDE = [
  'apps/mobile/src/features/explore/map/layers.ts',
  'apps/mobile/src/features/explore/map/expressions.ts',
  'packages/shared/src/map/base-style.ts',
];

type NodeKind = 'ArrayExpression' | 'Property' | 'Literal' | 'TemplateLiteral';
type Detector = { readonly kinds: readonly NodeKind[]; readonly test: (node: AstNode) => boolean };

const FONT_VALUES: readonly string[] = Object.values(MAP_FONTS);
const FONT_KEYS: readonly string[] = Object.keys(MAP_FONTS);

/** An array whose first element is the string `operator`. */
function operator(name: string): Detector {
  return {
    kinds: ['ArrayExpression'],
    test: (node) => stringValue(unwrap(children(node, 'elements')[0] ?? null)) === name,
  };
}

/** The key of a property of an object literal, or null for any other node. */
function objectKey(node: AstNode): string | null {
  return parentOf(node)?.type === 'ObjectExpression' ? keyOf(node) : null;
}

function valueOf(node: AstNode): AstNode | null {
  return unwrap(child(node, 'value'));
}

/** A property of an object literal keyed `name`. */
function keyed(name: string): Detector {
  return { kinds: ['Property'], test: (node) => objectKey(node) === name };
}

/** One allowed font: a MAP_FONTS value as a string, or `MAP_FONTS.regular`, `.bold` or `.italic`. */
function isMapFont(node: AstNode | null): boolean {
  const inner = unwrap(node);
  if (inner === null) {
    return false;
  }
  const text = stringValue(inner);
  if (text !== null) {
    return FONT_VALUES.includes(text);
  }
  if (inner.type !== 'MemberExpression') {
    return false;
  }
  const property = memberName(inner);
  return (
    nameOf(unwrap(child(inner, 'object'))) === 'MAP_FONTS' &&
    property !== null &&
    FONT_KEYS.includes(property)
  );
}

function hasBbox(node: AstNode): boolean {
  if (node.type === 'TemplateLiteral') {
    return templateParts(node).some((part) => part.includes('{bbox}'));
  }
  return stringValue(node)?.includes('{bbox}') === true;
}

const DETECTORS: Record<MapPortabilityRule, Detector> = {
  'global-state': operator('global-state'),
  'interpolate-hcl': operator('interpolate-hcl'),
  'interpolate-lab': operator('interpolate-lab'),
  'fill-layer-opacity': keyed('fill-layer-opacity'),
  'line-layer-opacity': keyed('line-layer-opacity'),
  '*-layer-blend': {
    kinds: ['Property'],
    test: (node) => objectKey(node)?.endsWith('-layer-blend') === true,
  },
  'icon-overlap': keyed('icon-overlap'),
  'text-overlap': keyed('text-overlap'),
  promoteId: keyed('promoteId'),
  projection: keyed('projection'),
  'text-font:stack': {
    kinds: ['Property'],
    test: (node) => {
      if (objectKey(node) !== 'text-font') {
        return false;
      }
      const value = valueOf(node);
      if (value?.type !== 'ArrayExpression') {
        return true;
      }
      const fonts = children(value, 'elements');
      return !(fonts.length === 1 && isMapFont(fonts[0] ?? null));
    },
  },
  '{bbox}': { kinds: ['Literal', 'TemplateLiteral'], test: hasBbox },
  'line-dasharray:expression': {
    kinds: ['Property'],
    test: (node) => {
      const value = valueOf(node);
      return (
        objectKey(node) === 'line-dasharray' &&
        value?.type === 'ArrayExpression' &&
        stringValue(unwrap(children(value, 'elements')[0] ?? null)) !== null
      );
    },
  },
  'line-cap:expression': {
    kinds: ['Property'],
    test: (node) => objectKey(node) === 'line-cap' && valueOf(node)?.type === 'ArrayExpression',
  },
};

const ENTRIES = Object.entries(DETECTORS) as readonly (readonly [MapPortabilityRule, Detector])[];

/** The two places that name the rejected features as data: the rule list and the data check. */
const SKIPPED = [
  'VariableDeclarator[id.name="MAP_PORTABILITY_RULES"]',
  'FunctionDeclaration[id.name="portabilityProblems"]',
] as const;

/** Style features one of the two map libraries does not draw the same way are rejected (D-201). */
export const mapStylePortable: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: { description: 'Map style code uses only features both map libraries share.' },
    schema: [],
    messages: {
      unportable:
        '{{feature}} is not drawn the same by both map libraries; use a shared feature instead.',
    },
  },
  create(context) {
    if (!matchesAny(repoRelative(context.filename), INCLUDE)) {
      return {};
    }
    let skipDepth = 0;
    const check = (kind: NodeKind) => (node: AstNode) => {
      if (skipDepth > 0) {
        return;
      }
      for (const [feature, detector] of ENTRIES) {
        if (detector.kinds.includes(kind) && detector.test(node)) {
          report(context, node, 'unportable', { feature });
        }
      }
    };
    const listener: Listener = {
      ArrayExpression: check('ArrayExpression'),
      Property: check('Property'),
      Literal: check('Literal'),
      TemplateLiteral: check('TemplateLiteral'),
    };
    for (const selector of SKIPPED) {
      listener[selector] = () => {
        skipDepth += 1;
      };
      listener[`${selector}:exit`] = () => {
        skipDepth -= 1;
      };
    }
    return listener;
  },
};
