// The transforms react-native-svg writes from an array, as `[{ translateX: 4 }, { scale: 2 }]`, in the
// place of its own module: beside this one function that module holds a matrix and a parser of the
// whole transform grammar, which no page of the web build runs and every page would load.
// scripts/metro-config.test.ts checks that both write the same.

/** An angle in degrees, given as `90deg` or `1.5rad`. */
function degrees(angle) {
  if (angle.endsWith('rad')) return parseFloat(angle) * (180 / Math.PI);
  return angle.endsWith('deg') ? parseFloat(angle) : undefined;
}

const STEP = {
  translateX: (value) => `translate(${value}, 0)`,
  translateY: (value) => `translate(0, ${value})`,
  rotate: (value) => `rotate(${degrees(value)})`,
  scale: (value) => `scale(${value})`,
  scaleX: (value) => `scale(${value}, 1)`,
  scaleY: (value) => `scale(1, ${value})`,
  skewX: (value) => `skewX(${degrees(value)})`,
  skewY: (value) => `skewY(${degrees(value)})`,
  matrix: (value) => `matrix(${value.join(', ')})`,
};

export function stringifyTransformArrayProps(steps) {
  if (!steps) return '';
  return steps
    .map((step) => {
      const [name, value] = Object.entries(step)[0];
      return STEP[name]?.(value) ?? '';
    })
    .join(' ');
}
