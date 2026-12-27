import { describe, expect, it } from 'vitest';
import {
  EMAIL,
  ORGANISATION_WORDS,
  PHONE,
  PO_BOX,
  STREET_ADDRESS,
  looksLikePersonName,
  looksPersonal,
} from './personal-data.ts';

describe('personal-data patterns', () => {
  it('finds street addresses', () => {
    for (const s of ['123 Main St', '4500 N. Oak Avenue', '12 West Elm Street Apt 4']) {
      expect(STREET_ADDRESS.test(s), s).toBe(true);
      expect(looksPersonal(s), s).toBe(true);
    }
  });

  it('finds post office boxes', () => {
    for (const s of ['PO Box 45', 'P.O. Box 9']) {
      expect(PO_BOX.test(s), s).toBe(true);
      expect(looksPersonal(s), s).toBe(true);
    }
  });

  it('finds phone numbers', () => {
    for (const s of ['(919) 555-0134', '919.555.0134', '+1 919 555 0134', '919-555-0100']) {
      expect(PHONE.test(s), s).toBe(true);
      expect(looksPersonal(s), s).toBe(true);
    }
  });

  it('finds a phone number right after a word, and leaves an id with letters alone', () => {
    for (const s of [
      'Ward Alderperson919-555-0100 Council',
      'Mobile919.555.0100',
      'Tel919 555 0100',
    ]) {
      expect(looksPersonal(s), s).toBe(true);
    }
    for (const s of ['DOC9195550100', 'R2024-110-2026', 'HB919-2026', 'Resolution2026-11-0312']) {
      expect(looksPersonal(s), s).toBe(false);
    }
  });

  it('finds email addresses, one cut off at its end too', () => {
    for (const s of ['jane@example.test', 'Trustee jane@example.t']) {
      expect(EMAIL.test(s), s).toBe(true);
      expect(looksPersonal(s), s).toBe(true);
    }
    expect(looksPersonal('Meeting @ 7.30 p.m.')).toBe(false);
    for (const s of [
      'https://teams.example.test/l/meetup-join/19:meeting_x@thread.v2/0',
      'https://cdn.example.test/lib@3.x/map.js',
      'Rally@7p.m. at the hall',
      'Wreaths@T.H. on Saturday',
    ]) {
      expect(EMAIL.test(s), s).toBe(false);
    }
  });

  it('reads a long text without an address quickly', () => {
    const started = performance.now();
    expect(EMAIL.test('a'.repeat(100_000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('leaves civic text alone', () => {
    for (const s of [
      'Wake County Board of Commissioners',
      'City Council Place 2',
      'RCW 29A.24.050',
      '2027-11-02',
      'Robert "Bob" Smith',
      'District 12',
      '555-0100',
    ]) {
      expect(looksPersonal(s), s).toBe(false);
    }
  });

  it('is not stateful', () => {
    for (const s of [
      '123 Main St',
      'PO Box 45',
      '919-555-0100',
      'jane@example.test',
      'District 12',
    ]) {
      expect(looksPersonal(s)).toBe(looksPersonal(s));
    }
    for (const pattern of [STREET_ADDRESS, PO_BOX, PHONE, EMAIL]) {
      expect(pattern.global, pattern.source).toBe(false);
    }
  });
});

describe('looksLikePersonName (D-1060 item 2)', () => {
  it('finds a LAST, FIRST name of two or three alphabetic tokens', () => {
    for (const s of [
      'SMITH, JOHN',
      'Smith, John Q.',
      "O'NEIL, MARY-KATE",
      'DOE , JANE',
      'Fixture,Person',
    ]) {
      expect(looksLikePersonName(s), s).toBe(true);
    }
  });

  it('leaves an organisation word, another shape or a token with digits alone', () => {
    for (const s of [
      'SMITH CONSULTING, LLC',
      'FIXTURE MEDIA GROUP, LLC',
      'SMITH, INC.',
      'FIXTURE, PAC',
      'SMITH JOHN',
      'SMITH, JOHN, JR',
      'SMITH,',
      ', JOHN',
      'SMITH, JOHN A B',
      'FIXTURE, PERSON 1',
      'Fixture Media LLC',
    ]) {
      expect(looksLikePersonName(s), s).toBe(false);
    }
  });

  it("reads the capture tools' organisation words", () => {
    expect([...ORGANISATION_WORDS]).toEqual(
      expect.arrayContaining(['INC', 'LLC', 'COMMITTEE', 'PARTY', 'CAMPAIGN']),
    );
    expect(looksPersonal('SMITH, JOHN')).toBe(false);
  });
});
