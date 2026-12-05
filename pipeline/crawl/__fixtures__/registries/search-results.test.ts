// The legislatures whose bill search or calendars sit behind a search form are watched on the
// public GET pages that answer a fixed query (D-982, D-696): the Texas filed-bill reports, the Maine
// bill directory and the Rhode Island session calendars. Each saved answer is a result list, not
// the empty form, and a new entry on it changes the page's change hash.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractHtmlText } from '../../../crawlers/text-html.ts';
import { readYamlFile } from '../../../lib/yaml.ts';
import { changeHash } from '../../change.ts';
import { CrawlRegistryFileSchema, REGISTRY_FILES, crawlRegistriesDir } from '../../registry-schema.ts';
import type { CrawlRegistryEntry, WatchedPage } from '../../registry-schema.ts';

const FIXTURES = join(import.meta.dirname, '..', 'search-results');

async function legislature(key: string): Promise<CrawlRegistryEntry> {
  const entries = await readYamlFile(
    join(crawlRegistriesDir(), REGISTRY_FILES.legislature),
    CrawlRegistryFileSchema,
  );
  const entry = entries.find((candidate) => candidate.key === key);
  if (entry === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return entry;
}

function fixtureText(file: string): string {
  return extractHtmlText(readFileSync(join(FIXTURES, file), 'utf8'));
}

function fixtureHtml(file: string): string {
  return readFileSync(join(FIXTURES, file), 'utf8');
}

const MAINE_BLOCKS = [1, 201, 401, 601, 801, 1001, 1201, 1401];

const CASES: readonly {
  readonly key: string;
  readonly pages: readonly WatchedPage[];
  readonly fixture: string;
  readonly listed: readonly string[];
  readonly added: { readonly after: string; readonly html: string; readonly text: string };
}[] = [
  {
    key: 'legislature-tx',
    pages: [
      {
        url: 'https://capitol.texas.gov/Reports/Report.aspx?LegSess=90R&ID=housefiled',
        page_kind: 'site',
      },
      {
        url: 'https://capitol.texas.gov/Reports/Report.aspx?LegSess=90R&ID=senatefiled',
        page_kind: 'site',
      },
    ],
    fixture: 'tx-filed-house-bills.html',
    listed: ['Filed House Bills', '90th Legislature Regular Session', 'HB 101', 'HB 102'],
    added: {
      after: '<div class="bill-search-results">',
      html: '<div class="row"><div class="bill-search-result-label">HB 103</div><div class="bill-search-result-data">11/09/2026 H Filed</div></div>',
      text: 'HB 103',
    },
  },
  {
    key: 'legislature-me',
    pages: MAINE_BLOCKS.map((from) => ({
      url: `https://legislature.maine.gov/bills/billdirectory_ps.asp?snum=133&ldFrom=${String(from)}`,
      page_kind: 'site' as const,
    })),
    fixture: 'me-bill-directory.html',
    listed: ['Bill Directory, LD 1 to 200', 'LD 1, SP 8', 'An Act to Provide Emergency Heating Relief'],
    added: {
      after: '<table id="search-results">',
      html: '<tr><td>2.</td><td>LD 2, HP 1, 133rd Legislature</td><td>An Act Concerning Zz Fixtures</td></tr>',
      text: 'LD 2, HP 1',
    },
  },
  {
    key: 'legislature-ri',
    pages: [
      { url: 'https://status.rilegislature.gov/calendars.aspx', page_kind: 'calendar' },
      {
        url: 'https://status.rilegislature.gov/legislative_committee_calendar.aspx',
        page_kind: 'calendar',
      },
      { url: 'https://status.rilegislature.gov/agendas.aspx', page_kind: 'agenda' },
      {
        url: 'https://status.rilegislature.gov/commission_board_calendar.aspx',
        page_kind: 'calendar',
      },
    ],
    fixture: 'ri-commission-calendar.html',
    listed: ['Legislative Commission/Task Force Calendar', 'Wednesday, December 9, 2026', 'State Holiday Commission'],
    added: {
      after: '<table id="rilinContent_tblAgenda" class="leg_committee_table" cellspacing="0" cellpadding="0" width="100%">',
      html: '<tr><td><b>Friday, December 18, 2026</b></td><td>Zz Fixture Study Commission</td><td>1:00 PM</td></tr>',
      text: 'Zz Fixture Study Commission',
    },
  },
];

describe('legislature search forms watched as fixed-query result pages', () => {
  for (const item of CASES) {
    it(`${item.key} watches its result pages over GET, with no form body`, async () => {
      const entry = await legislature(item.key);
      for (const page of item.pages) {
        expect(entry.pages, page.url).toContainEqual(page);
        expect(new URL(page.url).protocol).toBe('https:');
      }
      // The registry cap leaves room for the site's own page beside the named pages.
      expect(entry.pages.length).toBeLessThanOrEqual(11);
    });

    it(`${item.key}: the saved answer lists the entries, not an empty search form`, () => {
      const text = fixtureText(item.fixture);
      for (const listed of item.listed) {
        expect(text, listed).toContain(listed);
      }
      expect(fixtureHtml(item.fixture)).not.toMatch(/<input|<select|captcha/i);
    });

    it(`${item.key}: a new entry on the result page changes its change hash`, () => {
      const html = fixtureHtml(item.fixture);
      expect(html).toContain(item.added.after);
      const next = html.replace(item.added.after, `${item.added.after}${item.added.html}`);
      const before = fixtureText(item.fixture);
      const after = extractHtmlText(next);
      expect(before).not.toContain(item.added.text);
      expect(after).toContain(item.added.text);
      expect(changeHash(after, new Set())).not.toBe(changeHash(before, new Set()));
      expect(changeHash(extractHtmlText(html), new Set())).toBe(changeHash(before, new Set()));
    });
  }

  it('records the Maine disclaimer as the legislature terms, which limit only liability', async () => {
    const entry = await legislature('legislature-me');
    expect(entry.terms).toEqual({
      url: 'https://legislature.maine.gov/disclaimer.htm',
      read_on: '2026-12-05',
      decision: 'allow',
    });
  });
});
