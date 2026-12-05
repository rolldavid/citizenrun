import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  learnBoilerplate,
  lineSha256,
  normaliseLine,
  stripBoilerplate,
  textLines,
} from './boilerplate.ts';

const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

const FOOTER = 'Zz Fixture Town Hall, open weekdays';
const PAIR = 'Only on two pages';

function texts(): string[] {
  return [
    `Agenda one\n${FOOTER}\n${PAIR}`,
    `Agenda two\n${FOOTER}\n${PAIR}`,
    `Agenda three\n${FOOTER}`,
    `Agenda four\n${FOOTER}`,
    `Agenda five\n${FOOTER}`,
    'Agenda six without the footer',
  ];
}

describe('learnBoilerplate', () => {
  it('a shared footer is learned', () => {
    const learned = learnBoilerplate(texts());
    expect(learned.has(sha(FOOTER))).toBe(true);
    expect(learned.has(sha(PAIR))).toBe(false);
    expect(learned.has(sha('Agenda one'))).toBe(false);
    expect(learned.size).toBe(1);
  });

  it('three texts learn nothing', () => {
    expect(learnBoilerplate([FOOTER, FOOTER, FOOTER]).size).toBe(0);
    expect(learnBoilerplate([]).size).toBe(0);
  });

  it('a line on exactly half of the texts is learned', () => {
    const learned = learnBoilerplate([`a\n${PAIR}`, `b\n${PAIR}`, 'c', 'd']);
    expect([...learned]).toEqual([sha(PAIR)]);
  });

  it('counts a line once per text, however often it repeats there', () => {
    const repeated = `${PAIR}\n${PAIR}\n${PAIR}`;
    expect(learnBoilerplate([repeated, 'b', 'c', 'd', 'e']).size).toBe(0);
  });

  it('compares lines after NFC and whitespace collapse', () => {
    const composed = 'Café  hours\t9 to 5';
    const decomposed = '  Café hours 9   to 5 ';
    const learned = learnBoilerplate([composed, decomposed, 'x', 'y']);
    expect([...learned]).toEqual([sha('Café hours 9 to 5')]);
  });
});

describe('stripBoilerplate', () => {
  it('drops the learned lines and keeps the rest, normalised and in order', () => {
    const learned = learnBoilerplate(texts());
    expect(stripBoilerplate(`  Agenda   one \n\n${FOOTER}\nNew item`, learned)).toBe(
      'Agenda one\nNew item',
    );
  });

  it('keeps every line with an empty set', () => {
    expect(stripBoilerplate('a\r\nb\fc', new Set())).toBe('a\nb\nc');
  });
});

describe('line helpers', () => {
  it('normalise and hash a line as UTF-8', () => {
    expect(normaliseLine(' a   b ')).toBe('a b');
    expect(textLines('a\n\n  \nb')).toEqual(['a', 'b']);
    expect(lineSha256('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
