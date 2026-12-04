import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VA_INDEX_URL, VA_LIST_PATH, listPageUrls } from './pages.ts';

const INDEX = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'va-elections-index.html'),
  'utf8',
);

const LIST = 'https://www.elections.virginia.gov/casting-a-ballot/candidate-list/';

describe('the Virginia list pages', () => {
  it('never lists a spreadsheet link', () => {
    // The saved index links a spreadsheet beside the HTML lists.
    expect(INDEX).toMatch(/href="[^"]+\.xlsx"/u);
    const pages = listPageUrls(INDEX, VA_INDEX_URL, '2026-12-04');
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      const url = new URL(page.url);
      expect(url.protocol).toBe('https:');
      expect(url.hostname).toBe('www.elections.virginia.gov');
      expect(url.pathname.startsWith(VA_LIST_PATH)).toBe(true);
      expect(url.pathname).not.toMatch(/\.(?:csv|xls|xlsx|json)$/iu);
    }
  });

  it('keeps only this year and next', () => {
    expect(listPageUrls(INDEX, VA_INDEX_URL, '2026-12-04')).toEqual([
      {
        url: `${LIST}november-3-2026-gen-elect-all-offices/`,
        label: '2026 November All Offices Candidate List',
      },
      {
        url: `${LIST}november-3-2026-gen-elect-federal-offices/`,
        label: '2026 November Federal Offices Candidate List',
      },
      {
        url: `${LIST}november-3-2026-gen-elect-local-offices/`,
        label: '2026 November Local Offices Candidate List',
      },
    ]);
    // The year before: 2026 is "next year". Two years on: nothing on the saved index names that year.
    expect(listPageUrls(INDEX, VA_INDEX_URL, '2025-06-01')).toHaveLength(3);
    expect(listPageUrls(INDEX, VA_INDEX_URL, '2028-01-01')).toEqual([]);
  });

  it('leaves out a ballot question list, a download query, another host and a link naming no election', () => {
    const html = [
      `<a href="${LIST}november-2026-proposed-constitutional-amendments/">2026 November Proposed Constitutional Amendments and Local Referendums</a>`,
      `<a href="${LIST}june-2027-primary/?format=csv">2027 June Democratic Primary</a>`,
      `<a href="https://elsewhere.example.test${VA_LIST_PATH}june-2027/">2027 June Primary</a>`,
      `<a href="http://www.elections.virginia.gov${VA_LIST_PATH}june-2027-http/">2027 June Primary</a>`,
      `<a href="${LIST}">Candidates &amp; Referendums</a>`,
      `<a href="${LIST}previous/">Previous Candidate Lists</a>`,
      `<a href="/casting-a-ballot/candidate-list/june-2027-primary/#top">2027 June Democratic Primary</a>`,
      `<a href="${LIST}june-2027-primary/">2027 June Democratic Primary</a>`,
      `<a href="${LIST}june-2027.XLSX">2027 June Democratic Primary</a>`,
    ].join('\n');
    expect(listPageUrls(html, VA_INDEX_URL, '2026-12-04')).toEqual([
      { url: `${LIST}june-2027-primary/`, label: '2027 June Democratic Primary' },
    ]);
  });
});
