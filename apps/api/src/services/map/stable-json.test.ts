import { describe, expect, it } from 'vitest';
import { stableJson } from './stable-json.ts';

describe('stableJson', () => {
  it('sorts keys at every depth', () => {
    const text = stableJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: 2 } });
    expect(text).toBe(
      [
        '{',
        '  "a": {',
        '    "c": 2,',
        '    "d": [',
        '      {',
        '        "y": 2,',
        '        "z": 1',
        '      }',
        '    ]',
        '  },',
        '  "b": 1',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('sorts by plain code-unit order', () => {
    expect(Object.keys(JSON.parse(stableJson({ b: 1, B: 2, a: 3, _: 4 })) as object)).toEqual([
      'B',
      '_',
      'a',
      'b',
    ]);
  });

  it('keeps arrays in their order', () => {
    expect(stableJson([3, 1, 2])).toBe('[\n  3,\n  1,\n  2\n]\n');
  });

  it('drops undefined members', () => {
    expect(stableJson({ a: undefined, b: { c: undefined, d: 1 } })).toBe(
      '{\n  "b": {\n    "d": 1\n  }\n}\n',
    );
  });

  it('indents with two spaces and ends with one newline', () => {
    const text = stableJson({ a: [1] });
    expect(text).toBe('{\n  "a": [\n    1\n  ]\n}\n');
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
  });

  it('gives the same text for objects built in two key orders', () => {
    const first: Record<string, unknown> = {};
    first.layers = [{ id: 'x', paint: { 'fill-color': '#000000', 'fill-opacity': 1 } }];
    first.version = 8;
    const second: Record<string, unknown> = {};
    second.version = 8;
    second.layers = [{ paint: { 'fill-opacity': 1, 'fill-color': '#000000' }, id: 'x' }];
    expect(stableJson(first)).toBe(stableJson(second));
  });
});
