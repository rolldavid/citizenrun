import { describe, expect, it } from 'vitest';
import {
  cleanFiledNameInput,
  displayFiledName,
  joinNameColumns,
  nameFormatOf,
  nameParts,
} from './name-parts.ts';

describe('nameParts', () => {
  it('reads a last-first name with a middle initial and a suffix', () => {
    expect(nameParts('SMITH, JOHN A. JR.', 'last_first')).toEqual({
      first_name: 'JOHN',
      middle_name: 'A.',
      last_name: 'SMITH',
      suffix: 'jr',
    });
  });

  it('strips trailing honorifics on filed-order names without dropping generational suffixes', () => {
    expect(nameParts('Walker, Bradley Mark Mr.', 'last_first')).toEqual({
      first_name: 'Bradley',
      middle_name: 'Mark',
      last_name: 'Walker',
      suffix: null,
    });
    expect(nameParts('Walker, Bradley Mark Jr. Mr.', 'last_first')).toEqual({
      first_name: 'Bradley',
      middle_name: 'Mark',
      last_name: 'Walker',
      suffix: 'jr',
    });
    expect(nameParts('Walker, Bradley Mark Mr. III', 'last_first')).toEqual({
      first_name: 'Bradley',
      middle_name: 'Mark',
      last_name: 'Walker',
      suffix: 'iii',
    });
    expect(nameParts('Walker, Jr., Bradley Mark Dr.', 'last_first')).toEqual({
      first_name: 'Bradley',
      middle_name: 'Mark',
      last_name: 'Walker',
      suffix: 'jr',
    });
    expect(nameParts('Smith, Jane, Mrs.', 'last_first')).toEqual({
      first_name: 'Jane',
      middle_name: null,
      last_name: 'Smith',
      suffix: null,
    });
  });

  it('keeps a surname particle with the last name', () => {
    expect(nameParts('Maria de la Cruz', 'first_last')).toEqual({
      first_name: 'Maria',
      middle_name: null,
      last_name: 'de la Cruz',
      suffix: null,
    });
  });

  it('drops the quoted nickname, which is not a row field', () => {
    const parts = nameParts('JOHN "JACK" SMITH', 'first_last');
    expect(parts).toEqual({
      first_name: 'JOHN',
      middle_name: null,
      last_name: 'SMITH',
      suffix: null,
    });
    expect(Object.keys(parts)).not.toContain('nickname');
  });

  it('gives every part null for an empty name', () => {
    expect(nameParts('   ', 'first_last')).toEqual({
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
    });
  });
});

describe('joinNameColumns', () => {
  it('joins separate columns in the comma form, leaving empty parts out', () => {
    expect(joinNameColumns({ first: 'Ann', middle: null, last: 'Lee', suffix: 'jr' })).toBe(
      'Lee, Ann jr',
    );
    expect(joinNameColumns({ first: 'Ann', middle: ' ', last: 'Lee', suffix: '' })).toBe(
      'Lee, Ann',
    );
  });

  it('is null when every part is empty', () => {
    expect(joinNameColumns({ first: null, middle: '', last: ' ', suffix: null })).toBeNull();
  });

  it('round-trips through the last-first parse', () => {
    const joined = joinNameColumns({ first: 'Ann', middle: 'B.', last: 'Lee', suffix: 'jr' });
    expect(nameParts(joined ?? '', 'last_first')).toEqual({
      first_name: 'Ann',
      middle_name: 'B.',
      last_name: 'Lee',
      suffix: 'jr',
    });
  });
});

describe('nameFormatOf', () => {
  it('is last_first when every non-empty value holds a comma', () => {
    expect(nameFormatOf(['SMITH, JOHN', 'DOE, JANE', ''])).toBe('last_first');
  });

  it('is first_last when one value has no comma', () => {
    expect(nameFormatOf(['SMITH, JOHN', 'JANE DOE'])).toBe('first_last');
  });

  it('is first_last for no value', () => {
    expect(nameFormatOf([])).toBe('first_last');
  });
});

describe('displayFiledName', () => {
  it('reverses filed-order names with honorifics cleanly into display order', () => {
    expect(displayFiledName('Walker, Bradley Mark Mr.')).toBe('Bradley Mark Walker');
    expect(displayFiledName('Smith, Jane Ms.')).toBe('Jane Smith');
    expect(displayFiledName('Doe, Evelyn Marie Mrs.')).toBe('Evelyn Marie Doe');
    expect(displayFiledName('Patel, Anita Dr.')).toBe('Anita Patel');
    expect(displayFiledName('De La Cruz, Maria Mrs.')).toBe('Maria De La Cruz');
  });

  it('preserves generational suffixes when reversing filed-order names with honorifics', () => {
    expect(displayFiledName('Walker, Bradley Mark Jr. Mr.')).toBe('Bradley Mark Walker Jr.');
    expect(displayFiledName('Walker, Bradley Mark Mr. Jr.')).toBe('Bradley Mark Walker Jr.');
    expect(displayFiledName('Walker, Bradley Mark III Dr.')).toBe('Bradley Mark Walker III');
    expect(displayFiledName('Walker, Jr., Bradley Mark Mr.')).toBe('Bradley Mark Walker Jr.');
    expect(displayFiledName('SMITH, JOHN A. JR.')).toBe('JOHN A. SMITH Jr.');
  });

  it('keeps first-last names clean and strips trailing honorifics', () => {
    expect(displayFiledName('Bradley Mark Walker')).toBe('Bradley Mark Walker');
    expect(displayFiledName('Dr. Bradley Mark Walker III')).toBe('Bradley Mark Walker III');
    expect(cleanFiledNameInput('   ')).toBe('');
    expect(displayFiledName('   ')).toBe('');
  });
});
