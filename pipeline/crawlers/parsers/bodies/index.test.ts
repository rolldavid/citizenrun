import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { looksPersonal } from '@citizenrun/shared';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { readBodyPage, readByCode } from './index.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const TODAY = '2026-12-27';

async function readFixturePage(filename: string) {
  const { bytes, meta } = await readSavedSample(join(FIXTURES, filename));
  const html = Buffer.from(bytes).toString('utf8');
  return {
    meta,
    html,
    read: readBodyPage({
      url: meta.url,
      html,
      role: 'members',
      today: TODAY,
    }),
  };
}

describe('New York school board own-page reader (real PII-redacted fixtures)', () => {
  it.each([
    {
      file: 'ny-hilton-parentsquare-icons.html',
      label: 'Hilton CSD (ParentSquare Smart Sites icon-link cards)',
      expectedSeats: 7,
      expectedBasis: 'complete_odd_board' as const,
      expectedPresident: 'Mark Hilburger',
      expectedVice: 'Stephanie Sloan',
      sampleTermEnd: '2028',
    },
    {
      file: 'ny-brighton-parentsquare-directory.html',
      label: 'Brighton CSD (ParentSquare Smart Sites directory cards)',
      expectedSeats: 7,
      expectedBasis: 'stated_and_matched' as const,
      expectedPresident: 'Christina Lee',
      expectedVice: 'Susan Gasparino',
      sampleTermEnd: '2027',
    },
    {
      file: 'ny-east-irondequoit-parentsquare-lightbox.html',
      label: 'East Irondequoit CSD (ParentSquare Smart Sites lightbox button cards)',
      expectedSeats: 9,
      expectedBasis: 'stated_and_matched' as const,
      expectedPresident: 'Stacey Beaumont',
      expectedVice: 'Jeffrey Petrie',
      sampleTermEnd: '2027-06-30',
    },
    {
      file: 'ny-fairport-parentsquare-columns.html',
      label: 'Fairport CSD (ParentSquare Smart Sites multi-column rich-text)',
      expectedSeats: 7,
      expectedBasis: 'stated_and_matched' as const,
      expectedPresident: 'Mary Caitlin Wight',
      expectedVice: 'Erica Belois-Pacer',
      sampleTermEnd: '2027-06',
    },
    {
      file: 'ny-tuckahoe-edlio-board.html',
      label: 'Tuckahoe UFSD (Edlio)',
      expectedSeats: 5,
      expectedBasis: 'stated_and_matched' as const,
      expectedPresident: 'Allison Halloran',
      expectedVice: null,
      sampleTermEnd: '2027',
    },
    {
      file: 'ny-hamburg-sharpschool-board.html',
      label: 'Hamburg CSD (SharpSchool / CivicLive)',
      expectedSeats: 7,
      expectedBasis: 'complete_odd_board' as const,
      expectedPresident: 'Jessica Reyna',
      expectedVice: 'Mary Odden',
      sampleTermEnd: '2028',
    },
    {
      file: 'ny-saratoga-wordpress-board.html',
      label: 'Saratoga Springs City SD (WordPress)',
      expectedSeats: 9,
      expectedBasis: 'stated_and_matched' as const,
      expectedPresident: 'Natalya Lakhtakia',
      expectedVice: 'Leigh Wilton',
      sampleTermEnd: '2028',
    },
  ])(
    'reads $label cleanly with members, roles, term ends, same-page board size, and zero PII',
    async ({
      file,
      expectedSeats,
      expectedBasis,
      expectedPresident,
      expectedVice,
      sampleTermEnd,
    }) => {
      const { html, read } = await readFixturePage(file);
      expect(looksPersonal(html)).toBe(false);
      expect(readByCode(read)).toBe(true);
      expect(read.family).toBe('district_cms');
      expect(read.members).toHaveLength(expectedSeats);
      expect(read.verifiedBoardSize).not.toBeNull();
      expect(read.verifiedBoardSize?.size).toBe(expectedSeats);
      expect(read.verifiedBoardSize?.basis).toBe(expectedBasis);

      const president = read.members.find((m) => m.name.full === expectedPresident);
      expect(president).toBeDefined();
      expect(president?.title).toMatch(/president/i);
      expect(president?.termEnd).toBe(sampleTermEnd);

      if (expectedVice !== null) {
        const vice = read.members.find((m) => m.name.full === expectedVice);
        expect(vice).toBeDefined();
        expect(vice?.title).toMatch(/vice\s+president/i);
      }

      // Every member carries a term end, grounded contact-free quote, and zero staff/student roles.
      for (const member of read.members) {
        expect(member.termEnd).not.toBeNull();
        expect(looksPersonal(member.quote)).toBe(false);
        expect(member.quote).not.toMatch(/@|\[email|phone/i);
        if (member.termQuote !== null) {
          expect(looksPersonal(member.termQuote)).toBe(false);
        }
        expect(member.title ?? '').not.toMatch(
          /\b(?:superintendent|clerk|treasurer|student|ex[- ]?officio)\b/i,
        );
      }
    },
  );

  it('refuses a school board page whose stated size disagrees with the parsed roster count', () => {
    const mismatchHtml = `<!doctype html><html><head><title>Fixture CSD - Board of Education</title></head><body>
      <main>
        <h1>Board of Education</h1>
        <p>The Board of Education consists of nine members elected at large.</p>
        <p>Alice Fixture, President — Term Ends: 2028</p>
        <p>Robert Sample, Vice President — Term Ends: 2027</p>
        <p>Carol Placeholder, Trustee — Term Ends: 2029</p>
        <p>David Specimen, Trustee — Term Ends: 2028</p>
        <p>Eve Template, Trustee — Term Ends: 2029</p>
      </main>
    </body></html>`;

    const read = readBodyPage({
      url: 'https://fixture-csd.example.test/board-of-education',
      html: mismatchHtml,
      role: 'members',
      today: TODAY,
    });
    expect(read.members).toEqual([]);
    expect(read.verifiedBoardSize).toBeNull();
    expect(readByCode(read)).toBe(false);
  });
});
