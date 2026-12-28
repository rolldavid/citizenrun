import { describe, expect, it } from 'vitest';
import { nameForms, nameMatch } from './person-name.ts';

describe('nameMatch', () => {
  it.each([
    ['Marla Quist', 'marla quist', 'whole'],
    ['Marla Quist', 'quist marla', 'whole'],
    ['Marla J. Quist', 'marla quist', 'words'],
    ['Marla Quist', 'quist', 'words'],
    // The last word may still be on its way.
    ['Marla Quistman', 'marla quist', 'begun'],
    ['Marla Quist', 'marla qu', 'begun'],
    ['Marla Quist', 'marla q', 'begun'],
    ['Marla J. Quist', 'quist j', 'begun'],
    ['Marla J. Quist', 'j quist', 'words'],
    ['Marla Q', 'marla q', 'whole'],
    ['Marla Quist', 'qu marla', null],
    ['Marla Quist', 'qu', null],
    ['Marla Marlow', 'marla marla', 'words'],
    ['Joe Quist', 'marla quist', null],
    ["Ána O'Dell-Reyes", 'ana odell reyes', 'whole'],
    ['Ana Odell Reyes', "ána o'dell-reyes", 'whole'],
    ['Ana Odell', "'", null],
    ['', 'ana', null],
    // Initials, with points, spaces or neither.
    ['JQ Veldane', 'J.Q. Veldane', 'whole'],
    ['J.Q. Veldane', 'jq veldane', 'whole'],
    ['J. Q. Veldane', 'JQ Veldane', 'whole'],
    ['J.Q. Veldane', 'j q vel', 'begun'],
    ['J.Q. Veldane', 'j. r. veldane', null],
    // A first name of two letters is no initials.
    ['A. L. Tarnwick', 'al tarnwick', null],
    ['A. L. Tarnwick', 'a l tarnwick', 'whole'],
    ['Al Tarnwick', 'al tarnwick', 'whole'],
    ['Al Tarnwick', 'a l tarnwick', null],
    // An apostrophe typed as a space.
    ["Marla O'Quist", 'marla o quist', 'whole'],
    ["Marla P. O'Quist", 'marla p o quist', 'whole'],
    ["Marla O'Quist", 'marla o qu', 'begun'],
    ["Marla O'Quist", 'marla o q', 'begun'],
    // The whole name beside a title or a place.
    ['Marla Quist', 'mayor marla quist', 'within'],
    ['Marla Quist', 'marla quist ohio', 'within'],
    ['J.Q. Veldane', 'senator jq veldane', 'within'],
    ['Marla J. Quist', 'mayor marla quist', null],
    ['Quist', 'mayor quist', null],
  ])('%s holds "%s": %s', (name, text, match) => {
    expect(nameMatch(name, text)).toBe(match);
  });
});

describe('nameForms', () => {
  it.each([
    ['marla quist', ['marla quist']],
    ['j q veldane', ['j q veldane', 'jq veldane']],
    ['jq veldane', ['jq veldane', 'j q veldane']],
    ['senator jq veldane oh', ['senator jq veldane oh', 'senator j q veldane oh']],
    ['ana de quist', ['ana de quist']],
    ['al quist', ['al quist']],
    ['a l quist', ['a l quist']],
    ['jq', ['jq']],
  ])('"%s" is looked for as %j', (text, forms) => {
    expect(nameForms(text)).toEqual(forms);
  });
});
