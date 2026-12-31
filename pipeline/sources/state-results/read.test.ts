import { describe, expect, it } from 'vitest';
import {
  assertCertifiedElection,
  cleanCanvassContestTitle,
  decodeText,
  isCanvassTitleNoiseLine,
  isStrictCertifiedFlag,
  parseJsonPayload,
  prepareXmlPayload,
  stripBom,
} from './read.ts';
import { ResultsFormatError } from './types.ts';

describe('BOM stripping and structured payload helpers', () => {
  it('strips one or more leading UTF-8 BOMs from strings and decoded bytes', () => {
    expect(stripBom('\uFEFF{"ok":true}')).toBe('{"ok":true}');
    expect(stripBom('\uFEFF\uFEFF<?xml version="1.0"?><Report/>')).toBe(
      '<?xml version="1.0"?><Report/>',
    );
    expect(stripBom('plain text')).toBe('plain text');
    const bomBytes = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('hello', 'utf8')]);
    expect(decodeText(bomBytes)).toBe('hello');
  });

  it('parses BOM-prefixed JSON strings and bytes cleanly and rejects invalid JSON', () => {
    const bomJson = Buffer.from('\uFEFF{"Root":{"Certified":"T"}}', 'utf8');
    expect(parseJsonPayload('test-source', bomJson)).toEqual({
      Root: { Certified: 'T' },
    });
    expect(parseJsonPayload('test-source', '\uFEFF{"a":1}')).toEqual({ a: 1 });
    expect(() => parseJsonPayload('test-source', '\uFEFFnot-json')).toThrow(ResultsFormatError);
  });

  it('accepts BOM-prefixed XML declarations and rejects non-XML payloads', () => {
    const bomXml = Buffer.from(
      '\uFEFF<?xml version="1.0" encoding="utf-8"?><Report><Row/></Report>',
      'utf8',
    );
    expect(prepareXmlPayload('test-source', bomXml)).toBe(
      '<?xml version="1.0" encoding="utf-8"?><Report><Row/></Report>',
    );
    expect(() => prepareXmlPayload('test-source', '\uFEFF   ')).toThrow(ResultsFormatError);
    expect(() => prepareXmlPayload('test-source', '<html>not xml?')).not.toThrow();
    expect(() => prepareXmlPayload('test-source', 'plain text error')).toThrow(ResultsFormatError);
  });
});

describe('strict certification flag validation', () => {
  it('accepts explicit certified markers and rejects unofficial, empty, or wrong values', () => {
    expect(isStrictCertifiedFlag('T', ['T'])).toBe(true);
    expect(isStrictCertifiedFlag(' T ', ['T'])).toBe(true);
    expect(isStrictCertifiedFlag('F', ['T'])).toBe(false);
    expect(isStrictCertifiedFlag('true', ['T'])).toBe(false);
    expect(isStrictCertifiedFlag(true, ['T'])).toBe(false);
    expect(isStrictCertifiedFlag(true)).toBe(true);
    expect(isStrictCertifiedFlag(false)).toBe(false);
    expect(isStrictCertifiedFlag('Official')).toBe(true);
    expect(isStrictCertifiedFlag('Unofficial')).toBe(false);
    expect(isStrictCertifiedFlag('No')).toBe(false);
    expect(isStrictCertifiedFlag('')).toBe(false);
    expect(isStrictCertifiedFlag(null)).toBe(false);
    expect(isStrictCertifiedFlag(undefined)).toBe(false);
  });

  it('assertCertifiedElection enforces both the flag and expected election date', () => {
    expect(() => {
      assertCertifiedElection('in-results', {
        flag: 'T',
        accepted: ['T'],
        expectedDate: '2024-11-05',
        actualDate: '2024-11-05',
        label: 'Certified',
      });
    }).not.toThrow();

    expect(() => {
      assertCertifiedElection('in-results', {
        flag: 'F',
        accepted: ['T'],
        expectedDate: '2024-11-05',
        actualDate: '2024-11-05',
        label: 'Certified',
      });
    }).toThrow(ResultsFormatError);

    expect(() => {
      assertCertifiedElection('in-results', {
        flag: 'T',
        accepted: ['T'],
        expectedDate: '2024-11-05',
        actualDate: '2022-11-08',
        label: 'Certified',
      });
    }).toThrow(ResultsFormatError);
  });
});

describe('shared canvass contest title cleaner and clerk certificate privacy guard', () => {
  it('strips percent sums, report headers, turnout stats, and unresolved write-in lines without emptying real titles', () => {
    expect(cleanCanvassContestTitle('5530 of 24471 = 22.60% CITY OF CANTON FOR MAYOR')).toBe(
      'CITY OF CANTON FOR MAYOR',
    );
    expect(
      cleanCanvassContestTitle('Official Canvass - Precincts Reported: 12 of 12 - City Mayor'),
    ).toBe('City Mayor');
    expect(cleanCanvassContestTitle('Unresolved write-in votes 14 Town of Maple Supervisor')).toBe(
      'Town of Maple Supervisor',
    );
    expect(
      cleanCanvassContestTitle('Position 3 (Rural Fire Protection District) - Page 4 of 12'),
    ).toBe('Position 3 (Rural Fire Protection District)');
    expect(cleanCanvassContestTitle('Alderperson, Ward 2')).toBe('Alderperson, Ward 2');
  });

  it('strips county clerk certificate text completely so clerk names never leak into titles or logs', () => {
    const clerkName = 'Morgan Fixtureclerk';
    const embeddedCert = `State of Illinois County of Prairie I, ${clerkName}, County Clerk of Prairie County, do hereby certify that the foregoing is a true and correct abstract. CITY OF CANTON FOR MAYOR`;
    const cleaned = cleanCanvassContestTitle(embeddedCert);
    expect(cleaned).toBe('CITY OF CANTON FOR MAYOR');
    expect(cleaned).not.toContain(clerkName);

    const standaloneCert = `I, ${clerkName}, County Clerk, do hereby certify these official results`;
    expect(isCanvassTitleNoiseLine(standaloneCert)).toBe(true);
    expect(cleanCanvassContestTitle(standaloneCert)).toBe('');
    expect(cleanCanvassContestTitle(`County Clerk: ${clerkName}`)).toBe('');

    expect(isCanvassTitleNoiseLine('5530 of 24471 = 22.60%')).toBe(true);
    expect(isCanvassTitleNoiseLine('Unresolved write-in votes 12')).toBe(true);
    expect(isCanvassTitleNoiseLine('CITY OF CANTON FOR MAYOR')).toBe(false);
  });
});
