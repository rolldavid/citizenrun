import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import {
  ME_ADVANCED_SEARCH_URL,
  ME_DEFAULT_LEG_SESSION,
  ME_DO_ADVANCED_SEARCH_URL,
  ME_SEARCH_RESULTS_URL,
  MeSearchFormError,
  buildMeRollCallSearchForm,
  fetchMeDailyRollCallBills,
  formatMeSearchDate,
  mergeCookieHeader,
  parseMeSearchResultsHtml,
} from './me-rollcall-search.ts';
import type { MeHttpClient } from './me-rollcall-search.ts';

const FIXTURE = join(
  import.meta.dirname,
  '__fixtures__',
  'me-rollcall-search',
  'house-2026-04-08.html',
);

async function savedHtml(): Promise<string> {
  const { bytes } = await readSavedSample(FIXTURE);
  return Buffer.from(bytes).toString('utf8');
}

describe('Maine daily roll-call bills spare reader', () => {
  it('builds the full advanced search form with LegSession=17, chamber H/S, dates, and every empty/None field', () => {
    expect(formatMeSearchDate('2027-01-15')).toBe('01/15/2027');
    expect(() => formatMeSearchDate('01/15/2027')).toThrow(RangeError);

    const form = buildMeRollCallSearchForm({
      chamber: 'H',
      fromDate: '2027-01-15',
      toDate: '2027-01-15',
    });
    expect(form.get('LegSession')).toBe(ME_DEFAULT_LEG_SESSION);
    expect(form.get('LegSession')).toBe('17');
    expect(form.get('RollcallChamber')).toBe('H');
    expect(form.get('RollcallFromDate')).toBe('01/15/2027');
    expect(form.get('RollcallToDate')).toBe('01/15/2027');
    // Unselected dropdowns MUST send 'None' and empty text inputs '' so Maine accepts the POST.
    for (const selectField of [
      'PaperType',
      'LRType',
      'Sponsor',
      'Introducer',
      'Committee',
      'AmdFilingChamber',
      'Action',
      'ActionChamber',
      'GovernorAction',
      'FinalLawType',
    ]) {
      expect(form.get(selectField), selectField).toBe('None');
    }
    for (const textField of [
      'PaperNumberFrom',
      'PaperNumberTo',
      'LDNumberFrom',
      'LDNumberTo',
      'LRNumberFrom',
      'LRNumberTo',
      'Title',
      'Subject',
      'AmdFromFilingNumber',
      'AmdToFilingNumber',
      'RollcallNumber',
      'ActionFromDate',
      'ActionToDate',
      'Chapter',
    ]) {
      expect(form.get(textField), textField).toBe('');
    }
    expect(form.get('ClearFormVal')).toBe('No');

    const senateForm = buildMeRollCallSearchForm({
      legSession: '16',
      chamber: 'S',
      fromDate: '2026-04-07',
    });
    expect(senateForm.get('LegSession')).toBe('16');
    expect(senateForm.get('RollcallChamber')).toBe('S');
    expect(senateForm.get('RollcallFromDate')).toBe('04/07/2026');
    expect(senateForm.get('RollcallToDate')).toBe('04/07/2026');
  });

  it('parses the saved live searchresults.asp fixture (11 House bills on 2026-04-08)', async () => {
    const html = await savedHtml();
    const parsed = parseMeSearchResultsHtml(html, 'H');
    expect(parsed.totalResults).toBe(11);
    expect(parsed.bills).toHaveLength(11);
    expect(parsed.nextStartWith).toBeNull();
    expect(parsed.bills[0]).toEqual({
      billId: '280096138',
      ldNumber: 'LD 307',
      paperNumber: 'HP207',
      title: 'An Act Regarding Energy, Utilities and Technology',
      summaryUrl: 'https://legislature.maine.gov/LawMakerWeb/summary.asp?ID=280096138',
      chamber: 'H',
    });
    expect(parsed.bills.at(-1)?.ldNumber).toBe('LD 2242');
  });

  it('preserves cookies across form GET -> search POST -> searchresults GET and follows pagination', async () => {
    expect(mergeCookieHeader('A=1', ['ASPSESSIONID=XYZ; path=/; HttpOnly', 'B=2; Secure'])).toBe(
      'A=1; ASPSESSIONID=XYZ; B=2',
    );

    const html = await savedHtml();
    const calls: { url: string; method: string; cookie?: string; body?: string }[] = [];
    const client: MeHttpClient = (req) => {
      calls.push({
        url: req.url,
        method: req.method,
        ...(req.headers['cookie'] !== undefined ? { cookie: req.headers['cookie'] } : {}),
        ...(req.body !== undefined ? { body: req.body } : {}),
      });
      if (req.url === ME_ADVANCED_SEARCH_URL) {
        return Promise.resolve({
          status: 200,
          setCookies: ['ASPSESSIONIDTEST=COOKIE123; path=/'],
          body: '<form action="doadvancedsearch.asp"></form>',
        });
      }
      if (req.url === ME_DO_ADVANCED_SEARCH_URL) {
        return Promise.resolve({
          status: 302,
          location: 'searchresults.asp?StartWith=1',
          body: '',
        });
      }
      if (req.url === `${ME_SEARCH_RESULTS_URL}?StartWith=1`) {
        return Promise.resolve({
          status: 200,
          body: `${html}<a href="searchresults.asp?StartWith=12">Next Page</a>`,
        });
      }
      if (req.url === `${ME_SEARCH_RESULTS_URL}?StartWith=12`) {
        return Promise.resolve({
          status: 200,
          body: `<table>
            <tr><td>12.</td><td><b><a href="summary.asp?ID=280999999">LD 2250</a></b></td><td>(HP999)</td></tr>
            <tr><td></td><td colspan="2">An Act Regarding Testing</td></tr>
          </table>`,
        });
      }
      throw new Error(`unexpected URL ${req.url}`);
    };

    const bills = await fetchMeDailyRollCallBills(client, {
      legSession: '17',
      chamber: 'H',
      fromDate: '2027-01-15',
    });

    expect(bills).toHaveLength(12);
    expect(bills.at(-1)).toMatchObject({
      billId: '280999999',
      ldNumber: 'LD 2250',
      paperNumber: 'HP999',
      chamber: 'H',
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${ME_ADVANCED_SEARCH_URL}`,
      `POST ${ME_DO_ADVANCED_SEARCH_URL}`,
      `GET ${ME_SEARCH_RESULTS_URL}?StartWith=1`,
      `GET ${ME_SEARCH_RESULTS_URL}?StartWith=12`,
    ]);
    expect(calls[1]?.cookie).toBe('ASPSESSIONIDTEST=COOKIE123');
    expect(calls[2]?.cookie).toBe('ASPSESSIONIDTEST=COOKIE123');
    expect(calls[1]?.body).toContain('LegSession=17');
    expect(calls[1]?.body).toContain('RollcallChamber=H');
    expect(calls[1]?.body).toContain('AmdFilingChamber=None');
  });

  it('throws MeSearchFormError when Maine redirects with an error parameter', async () => {
    const client: MeHttpClient = (req) => {
      if (req.url === ME_ADVANCED_SEARCH_URL) {
        return Promise.resolve({ status: 200, body: '' });
      }
      return Promise.resolve({
        status: 302,
        location: 'advancedsearch.asp?error=Bad+form',
        body: '',
      });
    };
    await expect(
      fetchMeDailyRollCallBills(client, { chamber: 'S', fromDate: '2027-01-15' }),
    ).rejects.toThrow(MeSearchFormError);
  });
});
