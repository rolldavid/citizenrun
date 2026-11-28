import type { Rule } from 'eslint';
import {
  child,
  children,
  field,
  keyOf,
  lastName,
  memberName,
  nameOf,
  numberValue,
  parentOf,
  report,
  stringValue,
  templateParts,
  text,
  unwrap,
} from '../ast.ts';
import type { AstNode, Listener } from '../ast.ts';
import { matchesAny, repoRelative, TEST_GLOBS } from '../paths.ts';

const INCLUDE = ['apps/mobile/app/**', 'apps/mobile/src/**', 'packages/cards/src/**'];
const CARDS = ['packages/cards/src/**'];
/** The token files, where visual values are defined, and the spike screens. */
const EXCLUDE = [
  'apps/mobile/src/ui/tokens.ts',
  'apps/mobile/src/ui/motion.ts',
  'apps/mobile/src/ui/typography.ts',
  'packages/cards/src/canvas.ts',
  'packages/shared/src/design/**',
  'apps/mobile/app/dev/spikes/**',
  'apps/mobile/src/platform/auth/provider-art.ts',
  ...TEST_GLOBS,
];

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOR_FUNCTION = /^\s*(?:rgba?|hsla?|hwb|oklch|oklab|color)\(/i;
const COLOR_KEY = /^(?:color|fill|stroke|stopColor|floodColor)$|Color$/;

/** The CSS named colors; `transparent` and `currentColor` are not among them and stay allowed. */
const CSS_COLOR_NAMES: ReadonlySet<string> = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet ' +
    'brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue ' +
    'darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange ' +
    'darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise ' +
    'darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen ' +
    'fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred ' +
    'indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen ' +
    'lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta ' +
    'maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin ' +
    'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen ' +
    'paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple ' +
    'red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
    'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet ' +
    'wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);

const SIZE_EXACT: ReadonlySet<string> = new Set([
  'gap',
  'rowGap',
  'columnGap',
  'top',
  'right',
  'bottom',
  'left',
  'start',
  'end',
  'width',
  'height',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'opacity',
  'shadowRadius',
  'elevation',
]);
const SIZE_PATTERN =
  /^(?:margin|padding|inset)|^(?:min|max)[A-Z]|^border\w*Radius$|^border\w*Width$/;

const CANVAS_KEYS: ReadonlySet<string> = new Set(['fontSize', 'strokeWidth', 'rx', 'ry']);
const TIMING_KEYS: ReadonlySet<string> = new Set(['duration', 'delay']);
const SPRING_KEYS: ReadonlySet<string> = new Set(['damping', 'stiffness', 'mass']);
const TRANSITION_KEYS: ReadonlySet<string> = new Set([
  'transitionDuration',
  'transitionDelay',
  'animationDuration',
  'animationDelay',
]);
const TIME_STRING = /^\s*-?(?:\d+\.?\d*|\.\d+)\s*m?s\s*$/;
const EASING_MODULES: ReadonlySet<string> = new Set(['react-native-reanimated', 'react-native']);
/** Style properties whose string value is a shadow or a blur, wherever the object sits. */
const SHADOW_STRING_KEYS: ReadonlySet<string> = new Set(['boxShadow', 'box-shadow']);
const BLUR_STRING_KEYS: ReadonlySet<string> = new Set([
  'backdropFilter',
  'backdrop-filter',
  'WebkitBackdropFilter',
  '-webkit-backdrop-filter',
]);
const FILTER_KEYS: ReadonlySet<string> = new Set(['filter', ...BLUR_STRING_KEYS]);
/** The functions of a style `filter` written as objects. */
const FILTER_OBJECT_KEYS: ReadonlySet<string> = new Set([
  'blur',
  'brightness',
  'contrast',
  'grayscale',
  'hueRotate',
  'invert',
  'saturate',
  'sepia',
]);
/** Shadow numbers that mean nothing but a shadow, wherever the object sits. */
const SHADOW_NUMBER_KEYS: ReadonlySet<string> = new Set([
  'shadowOpacity',
  'shadowRadius',
  'textShadowRadius',
]);
const SHADOW_OFFSET_KEYS: ReadonlySet<string> = new Set(['shadowOffset', 'textShadowOffset']);
/** The numbers of one `boxShadow` layer object. */
const BOX_SHADOW_LAYER_KEYS: ReadonlySet<string> = new Set([
  'offsetX',
  'offsetY',
  'blurRadius',
  'spreadDistance',
]);
/** A layer key no other style object uses. */
const BOX_SHADOW_ONLY_KEYS: ReadonlySet<string> = new Set(['blurRadius', 'spreadDistance']);
/** The CSS custom properties of DS-css that carry a shadow, a gradient or a blur. */
const CUSTOM_SHADOW = /^--.*shadow/i;
const CUSTOM_GRADIENT = /^--.*(?:gradient|glow)/i;
const CUSTOM_BLUR = /^--.*blur/i;
const TIMING_FUNCTION_KEYS: ReadonlySet<string> = new Set([
  'transitionTimingFunction',
  'animationTimingFunction',
]);
/** A CSS filter function: a literal blur or another filter written out. */
const FILTER_FUNCTION =
  /\b(?:blur|drop-shadow|brightness|contrast|grayscale|hue-rotate|invert|saturate|sepia)\(/i;
const CSS_GRADIENT = /\b(?:repeating-)?(?:linear|radial|conic)-gradient\(/i;
const CSS_CURVE = /\bcubic-bezier\(/i;
/** Easing builders that take a curve's numbers. */
const CURVE_CALLS: ReadonlySet<string> = new Set(['bezier', 'bezierFn', 'cubicBezier']);
/** A stop at the start of a gradient, or a stop with no alpha left, is no value of its own. */
const ZERO_STRING = /^\s*-?0*(?:\.0*)?%?\s*$/;
const STOP_ELEMENTS: ReadonlySet<string> = new Set(['Stop', 'stop']);
const STOP_NUMBER_KEYS: ReadonlySet<string> = new Set(['offset', 'stopOpacity']);
/** Containers a style value may sit in between its property and the style call or attribute. */
const STYLE_PATH: ReadonlySet<string> = new Set([
  'ObjectExpression',
  'Property',
  'ArrayExpression',
  'ConditionalExpression',
  'LogicalExpression',
  'SpreadElement',
  'TSAsExpression',
  'TSSatisfiesExpression',
]);

function isSizeKey(key: string): boolean {
  return SIZE_EXACT.has(key) || SIZE_PATTERN.test(key);
}

/** True for a numeric literal other than 0, or its negation. */
function isNumberLiteral(expression: AstNode | null): boolean {
  const node = unwrap(expression);
  if (node === null) {
    return false;
  }
  if (node.type === 'UnaryExpression' && text(node, 'operator') === '-') {
    return isNumberLiteral(child(node, 'argument'));
  }
  const value = numberValue(node);
  return value !== null && value !== 0;
}

/** A numeric literal, or a conditional with one as a branch. */
function holdsNumberLiteral(expression: AstNode | null): boolean {
  const node = unwrap(expression);
  if (node?.type === 'ConditionalExpression') {
    return (
      holdsNumberLiteral(child(node, 'consequent')) || holdsNumberLiteral(child(node, 'alternate'))
    );
  }
  return isNumberLiteral(node);
}

function isStyleSheetCreate(node: AstNode): boolean {
  if (node.type !== 'CallExpression') {
    return false;
  }
  const callee = child(node, 'callee');
  return (
    callee?.type === 'MemberExpression' &&
    memberName(callee) === 'create' &&
    lastName(child(callee, 'object')) === 'StyleSheet'
  );
}

/** True when a property sits inside a `StyleSheet.create` argument or a JSX style attribute. */
function inStyle(property: AstNode): boolean {
  let current: AstNode = property;
  let parent = parentOf(current);
  while (parent !== null && STYLE_PATH.has(parent.type)) {
    current = parent;
    parent = parentOf(current);
  }
  if (parent === null) {
    return false;
  }
  if (isStyleSheetCreate(parent)) {
    return children(parent, 'arguments').includes(current);
  }
  if (parent.type === 'JSXExpressionContainer') {
    const attribute = parentOf(parent);
    const key = attribute?.type === 'JSXAttribute' ? keyOf(attribute) : null;
    return key !== null && (key === 'style' || key.endsWith('Style'));
  }
  return false;
}

function isColorString(value: string): boolean {
  return HEX_COLOR.test(value) || COLOR_FUNCTION.test(value);
}

/** The value of a JSX attribute: its literal, or the expression in its container. */
function attributeValue(node: AstNode): AstNode | null {
  const value = child(node, 'value');
  return value?.type === 'JSXExpressionContainer' ? child(value, 'expression') : value;
}

function optionsArgument(call: AstNode, index: number): AstNode[] {
  const options = unwrap(children(call, 'arguments')[index] ?? null);
  return options?.type === 'ObjectExpression' ? children(options, 'properties') : [];
}

/** True for a string literal or a template literal, with or without expressions. */
function isStringLike(expression: AstNode | null): boolean {
  const node = unwrap(expression);
  return node?.type === 'TemplateLiteral' || stringValue(node) !== null;
}

/** Every static part of a string or template literal. */
function literalText(node: AstNode): string | null {
  if (node.type === 'TemplateLiteral') {
    return templateParts(node).join(' ');
  }
  return stringValue(node);
}

/** The value of a stop's `offset` or `stopOpacity` written as a literal other than zero. */
function isLiteralStopValue(expression: AstNode | null): boolean {
  const node = unwrap(expression);
  if (node?.type === 'ConditionalExpression') {
    return (
      isLiteralStopValue(child(node, 'consequent')) || isLiteralStopValue(child(node, 'alternate'))
    );
  }
  if (isNumberLiteral(node)) {
    return true;
  }
  const value = stringValue(node);
  return value !== null && !ZERO_STRING.test(value);
}

/** The name of a JSX element: `Stop` for `<Stop>` and for `<Svg.Stop>`. */
function elementName(opening: AstNode | null): string | null {
  const name = opening === null ? null : child(opening, 'name');
  if (name?.type === 'JSXMemberExpression') {
    return nameOf(child(name, 'property'));
  }
  return nameOf(name);
}

/** True when a JSX attribute sits on a gradient stop. */
function onStop(attribute: AstNode): boolean {
  const opening = parentOf(attribute);
  return opening?.type === 'JSXOpeningElement' && STOP_ELEMENTS.has(elementName(opening) ?? '');
}

/** The JSX attribute whose value a literal is, directly or in an expression container. */
function attributeOfValue(node: AstNode): AstNode | null {
  let parent = parentOf(node);
  if (parent?.type === 'JSXExpressionContainer') {
    parent = parentOf(parent);
  }
  return parent?.type === 'JSXAttribute' ? parent : null;
}

/** True for a literal that is a stop's color: the gradient check reports it, not the color one. */
function isStopColorValue(node: AstNode): boolean {
  const attribute = attributeOfValue(node);
  return attribute !== null && keyOf(attribute) === 'stopColor' && onStop(attribute);
}

/** The key of the property whose value holds this node, through any arrays and objects between. */
function enclosingKeys(property: AstNode): string[] {
  const keys: string[] = [];
  let current = parentOf(property);
  while (current !== null && STYLE_PATH.has(current.type)) {
    if (current.type === 'Property') {
      const key = keyOf(current);
      if (key !== null) {
        keys.push(key);
      }
    }
    current = parentOf(current);
  }
  return keys;
}

/** The keys of the object a property belongs to. */
function siblingKeys(property: AstNode): string[] {
  const object = parentOf(property);
  return object === null
    ? []
    : children(object, 'properties')
        .map(keyOf)
        .filter((key): key is string => key !== null);
}

/**
 * Colors, sizes, canvas sizes, motion values, shadows, gradient stops, blur and easing curves come
 * from tokens (D-293, D-903).
 */
export const tokensOnly: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: { description: 'Visual values come from the design tokens.' },
    schema: [],
    messages: {
      color: 'Colors come from the active theme and the tokens; do not write a color literal.',
      size: 'Sizes come from the tokens; do not write a bare number for {{name}}.',
      canvas: 'Canvas sizes come from the canvas tokens; do not write a bare number for {{name}}.',
      motion: 'Motion uses the presets in the motion module; do not write a bare {{name}}.',
      easing: 'Motion uses the presets in the motion module; do not import Easing.',
      shadow: 'Shadows come from the shadow and elevation tokens; do not write a literal {{name}}.',
      gradient:
        'Gradients come from the gradient and glow tokens; do not write a literal {{name}}.',
      blur: 'Blur comes from the blur tokens; do not write a literal {{name}}.',
      curve: 'Easing curves come from the motion tokens; do not write a literal {{name}}.',
    },
  },
  create(context) {
    const rel = repoRelative(context.filename);
    if (!matchesAny(rel, INCLUDE) || matchesAny(rel, EXCLUDE)) {
      return {};
    }
    const isCards = matchesAny(rel, CARDS);

    const checkKeyed = (node: AstNode, key: string, value: AstNode | null): void => {
      if (COLOR_KEY.test(key)) {
        const color = stringValue(unwrap(value));
        if (color !== null && CSS_COLOR_NAMES.has(color.trim().toLowerCase())) {
          report(context, node, 'color');
        }
      }
      if (TRANSITION_KEYS.has(key)) {
        const inner = unwrap(value);
        const time = stringValue(inner);
        if (isNumberLiteral(inner) || (time !== null && TIME_STRING.test(time))) {
          report(context, node, 'motion', { name: key });
        }
      }
      if (TIMING_FUNCTION_KEYS.has(key) && isStringLike(value)) {
        report(context, node, 'curve', { name: key });
      }
    };

    /** A shadow, blur or gradient written into an object property; true when it reported. */
    const checkSurface = (node: AstNode, key: string, value: AstNode | null): boolean => {
      if (isStringLike(value)) {
        if (SHADOW_STRING_KEYS.has(key) || CUSTOM_SHADOW.test(key)) {
          report(context, node, 'shadow', { name: key });
          return true;
        }
        if (BLUR_STRING_KEYS.has(key) || CUSTOM_BLUR.test(key)) {
          report(context, node, 'blur', { name: key });
          return true;
        }
        if (CUSTOM_GRADIENT.test(key)) {
          report(context, node, 'gradient', { name: key });
          return true;
        }
        if (key === 'filter') {
          const inner = unwrap(value);
          const written = inner === null ? null : literalText(inner);
          if (inStyle(node) || (written !== null && FILTER_FUNCTION.test(written))) {
            report(context, node, 'blur', { name: key });
            return true;
          }
        }
        return false;
      }
      if (!holdsNumberLiteral(value)) {
        return false;
      }
      const outer = enclosingKeys(node);
      const inShadowOffset = outer[0] !== undefined && SHADOW_OFFSET_KEYS.has(outer[0]);
      const shadowNumber =
        SHADOW_NUMBER_KEYS.has(key) ||
        BOX_SHADOW_ONLY_KEYS.has(key) ||
        ((key === 'width' || key === 'height') && inShadowOffset) ||
        (BOX_SHADOW_LAYER_KEYS.has(key) && outer.some((name) => SHADOW_STRING_KEYS.has(name))) ||
        (key === 'elevation' &&
          (inStyle(node) || siblingKeys(node).some((name) => name.startsWith('shadow'))));
      if (shadowNumber) {
        report(context, node, 'shadow', { name: key });
        return true;
      }
      if (FILTER_OBJECT_KEYS.has(key) && outer[0] !== undefined && FILTER_KEYS.has(outer[0])) {
        report(context, node, 'blur', { name: key });
        return true;
      }
      return false;
    };

    /** A color, a gradient, a blur or a curve written out in a string. */
    const checkString = (node: AstNode, written: string, first: string): void => {
      if (isColorString(first)) {
        if (!isStopColorValue(node)) {
          report(context, node, 'color');
        }
      } else if (CSS_GRADIENT.test(written)) {
        report(context, node, 'gradient', { name: 'gradient' });
      } else if (CSS_CURVE.test(written)) {
        report(context, node, 'curve', { name: 'curve' });
      } else if (FILTER_FUNCTION.test(written) && /\bblur\(/i.test(written)) {
        // A blur in any string, such as a style string or a class written out by hand.
        const property = parentOf(node);
        const key = property?.type === 'Property' ? keyOf(property) : null;
        if (key === null || !FILTER_KEYS.has(key)) {
          report(context, node, 'blur', { name: 'blur' });
        }
      }
    };

    const listener: Listener = {
      Literal(node: AstNode) {
        const value = field(node, 'value');
        if (typeof value === 'string') {
          checkString(node, value, value);
        }
      },
      TemplateLiteral(node: AstNode) {
        const parts = templateParts(node);
        checkString(node, parts.join(' '), parts[0] ?? '');
      },
      Property(node: AstNode) {
        const key = keyOf(node);
        if (key === null || parentOf(node)?.type !== 'ObjectExpression') {
          return;
        }
        const value = child(node, 'value');
        checkKeyed(node, key, value);
        if (checkSurface(node, key, value)) {
          return;
        }
        if (isSizeKey(key) && holdsNumberLiteral(value) && inStyle(node)) {
          report(context, node, 'size', { name: key });
        }
      },
      JSXAttribute(node: AstNode) {
        const key = keyOf(node);
        if (key === null) {
          return;
        }
        const value = attributeValue(node);
        if (onStop(node)) {
          if (STOP_NUMBER_KEYS.has(key) && isLiteralStopValue(value)) {
            report(context, node, 'gradient', { name: key });
          }
          const written = stringValue(unwrap(value));
          if (key === 'stopColor' && isStringLike(value) && written !== 'currentColor') {
            report(context, node, 'gradient', { name: key });
          }
          return;
        }
        checkKeyed(node, key, value);
        if (isCards && CANVAS_KEYS.has(key) && isNumberLiteral(value)) {
          report(context, node, 'canvas', { name: key });
        }
      },
      CallExpression(node: AstNode) {
        const callee = child(node, 'callee');
        const name = lastName(callee);
        const isAnimatedTiming =
          callee?.type === 'MemberExpression' &&
          name === 'timing' &&
          lastName(child(callee, 'object')) === 'Animated';
        if (name === 'withTiming' || isAnimatedTiming) {
          for (const property of optionsArgument(node, 1)) {
            const key = keyOf(property);
            if (key !== null && TIMING_KEYS.has(key) && isNumberLiteral(child(property, 'value'))) {
              report(context, property, 'motion', { name: key });
            }
          }
        } else if (name === 'withSpring') {
          for (const property of optionsArgument(node, 1)) {
            const key = keyOf(property);
            if (key !== null && SPRING_KEYS.has(key) && isNumberLiteral(child(property, 'value'))) {
              report(context, property, 'motion', { name: key });
            }
          }
        } else if (
          name === 'withDelay' &&
          isNumberLiteral(children(node, 'arguments')[0] ?? null)
        ) {
          report(context, node, 'motion', { name: 'delay' });
        } else if (
          name !== null &&
          CURVE_CALLS.has(name) &&
          children(node, 'arguments').some(
            (argument) => numberValue(unwrap(argument)) !== null || isNumberLiteral(argument),
          )
        ) {
          report(context, node, 'curve', { name });
        }
      },
      ImportDeclaration(node: AstNode) {
        const source = stringValue(child(node, 'source'));
        if (source === null || !EASING_MODULES.has(source)) {
          return;
        }
        for (const specifier of children(node, 'specifiers')) {
          if (specifier.type !== 'ImportSpecifier') {
            continue;
          }
          const imported = child(specifier, 'imported');
          if ((nameOf(imported) ?? stringValue(imported)) === 'Easing') {
            report(context, specifier, 'easing');
          }
        }
      },
    };
    return listener;
  },
};
