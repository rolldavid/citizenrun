import { describe, expect, it } from 'vitest';
import { filingRowLooksPersonal } from './filings.ts';
import type { BFiling } from './filings.ts';
import { personalFields, personalHits } from './personal-scan.ts';

// Every value is made up: example hosts and 555 numbers only.
const TEN_DIGITS = 'https://example.test/pages/9195550100';
const WITH_EMAIL = 'https://example.test/clerk?to=fixture@example.test';

/** The fields hit in a row holding `value` in `field`. */
const fields = (file: string, row: Record<string, unknown>) => personalFields(file, row);

describe('personalHits', () => {
  it('judges the address of an official page for an email address only', () => {
    for (const file of [
      'finance_report_deadlines',
      'legislative_committees',
      'office_pay_years',
      'campaign_links',
    ]) {
      expect(fields(file, { source_url: TEN_DIGITS }), file).toEqual([]);
      expect(fields(file, { source_url: WITH_EMAIL }), file).toEqual(['source_url']);
    }
    expect(fields('legislative_committees', { website: TEN_DIGITS })).toEqual([]);
    expect(fields('legislative_committees', { website: WITH_EMAIL })).toEqual(['website']);
  });

  it('finds an email address whose signs are escaped', () => {
    for (const url of [
      'https://example.test/?to=fixture%40example.test',
      'https://example.test/?to=fixture%2540example%252Etest',
      'https://example.test/?to=fixture%252525252540example.test',
      // The wide sign, as it stands and escaped.
      'https://example.test/?to=fixture\uff20example.test',
      'https://example.test/?to=fixture%EF%BC%A0example.test',
      'https://example.test/?to=fixture%25EF%25BC%25A0example.test',
    ]) {
      expect(fields('office_pay_years', { source_url: url }), url).toEqual(['source_url']);
    }
  });

  it('finds a phone number written in the address of an official page', () => {
    for (const path of [
      'p/919-555-0100',
      'p/919-555-0100-clerk',
      '?tel=919.555.0100',
      '?tel=(919)555-0100',
      '?tel=%28919%29%20555-0100',
      '?tel=919%20555%200100',
      '?tel=919+555+0100',
      '?tel=919%252D555%252D0100',
      '?tel=919%E2%80%93555%E2%80%930100',
      '?tel=919\u2212555\u22120100',
      'call-919_555_0100',
      'tel919-555-0100',
      '919/555-0100',
      '?tel=919-5550100',
      '?tel=919555-0100',
      '?tel=(919)5550100',
      '+1-919-555-0100',
      '+1919-555-0100',
      '1-919-555-0100',
      '1.919.555.0100',
      '?tel=+19195550100',
      '?tel=%2B19195550100',
      '1-9195550100',
      '919/555/0100',
      '?tel=919,555,0100',
      '?tel=919%2C555%2C0100',
      '?tel=919:555:0100',
      '?tel=919%C2%A0555%C2%A00100',
      '?tel=919\u00a0555\u00a00100',
      // An id beside the number hides nothing.
      'View.ashx?GUID=9F8B6A2C-4512-4367-8901-234567890123&tel=919-555-0100',
    ]) {
      const url = `https://example.test/${path}`;
      expect(fields('office_pay_years', { source_url: url }), path).toEqual(['source_url']);
    }
  });

  it('takes no document id for a phone number, whatever its digits', () => {
    // A fixed sequence (mulberry32), so a failure is the same on every run.
    let state = 1;
    const digit = () => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 28).toString(16);
    };
    const run = (length: number) => Array.from({ length }, digit).join('');
    const taken = Array.from({ length: 20_000 }, () => {
      const id = `${run(8)}-${run(4)}-4${run(3)}-a${run(3)}-${run(12)}`;
      return `https://example.test/View.ashx?M=F&GUID=${id}`;
    }).filter((url) => fields('office_pay_years', { source_url: url }).length > 0);
    expect(taken).toEqual([]);
  });

  it('takes no date, number or id in the address of an official page for a phone number', () => {
    for (const path of [
      'pages/9195550100',
      'pages/19195550100',
      'minutes/2026-12-2512',
      'files/123-456-78901',
      'files/234-567-89012',
      'files/1234-567-8901',
      'AgendaCenter/ViewFile/Agenda/_12252026-2345',
      'agenda/20261225-1900',
      'packets/202612-2512',
      'news/2026/12/25/2345678901',
      'uploads/2026-12-25-1900-agenda.pdf',
      'DocumentCenter/View/2345/Budget-2026-2027',
      'people/550e8400-e29b-41d4-a716-446655440000',
      'people/9f8b6a2c-4512-4367-8901-234567890123',
      'map?ll=35.7795897,-78.6381787&z=234.5678901',
      'clip.php?view_id=2&clip_id=2345&meta_id=678901',
      'Directory.aspx?EID=234&DID=5678',
      'ordinances/304-22-1201',
      'case/26-234-5678',
      'zip/27601-2345',
      'PVA%20Directory%202022-2026.pdf',
      'files/202022-2026',
      'View.ashx?M=F&ID=1234567&GUID=0B7F2A35-A345-4678-9123-4567890ABCDE',
      'View.ashx?GUID=%7B0b7f2a35-a919-4555-9010-0123456789ab%7D',
      'files/550e8400-e29b-4919-a555-010012345678.pdf',
    ]) {
      const url = `https://example.test/${path}`;
      expect(fields('office_pay_years', { source_url: url }), path).toEqual([]);
    }
  });

  it('judges a page field that holds no address of a page as any other text', () => {
    for (const value of ['919-555-0100', 'http://example.test/9195550100', 'tel:9195550100']) {
      expect(fields('office_pay_years', { source_url: value }), value).toEqual(['source_url']);
    }
  });

  it('keeps the looser rule from every address that is not an official page', () => {
    // A campaign's own address and page, a person's site, a photo, a filing and any other field.
    expect(fields('campaign_links', { url: TEN_DIGITS })).toEqual(['url']);
    expect(
      fields('campaign_links', { source_kind: 'campaign_site', source_url: TEN_DIGITS }),
    ).toEqual(['source_url']);
    expect(fields('filings', { raw: { source_url: TEN_DIGITS } })).toEqual(['raw.source_url']);
    expect(fields('finance_report_deadlines', { website: TEN_DIGITS })).toEqual(['website']);
    const whole = (row: Record<string, unknown>) =>
      personalHits('people', row, { everyString: true }).map((hit) => hit.field);
    expect(whole({ website: TEN_DIGITS })).toEqual(['website']);
    expect(whole({ photo: { source_url: TEN_DIGITS } })).toEqual(['photo']);
    expect(whole({ name: TEN_DIGITS })).toEqual(['name']);
  });

  it('reads every string of a whole-row file, nested ones included, and names where it stands', () => {
    const row = {
      quote: 'Call 919-555-0100',
      field_meta: { due_on: { source_url: TEN_DIGITS, quote: 'Write to PO Box 12' } },
    };
    expect(personalHits('finance_report_deadlines', row)).toEqual([
      { field: 'quote', path: ['quote'] },
      { field: 'field_meta', path: ['field_meta', 'due_on', 'quote'] },
    ]);
  });

  it('reads the name fields of the files of people, and the whole row when asked', () => {
    const row = { source_key: 'fixture:1', name: 'Fixture PO Box 12', bio: 'fixture@example.test' };
    expect(fields('people', row)).toEqual(['name']);
    expect(personalHits('people', row, { everyString: true })).toHaveLength(2);
    expect(fields('person_aliases', { alias: 'Fixture 919-555-0100' })).toEqual(['alias']);
    expect(fields('officeholders', { seat_label: '12 Main Street' })).toEqual(['seat_label']);
  });

  it('names each candidate with a hit once', () => {
    const candidates = [
      { name: 'Fixture 12 Main Street' },
      { name: 'Fixture One', source_url: WITH_EMAIL },
      { name: 'Fixture 919-555-0100' },
    ];
    for (const file of ['results', 'elector_contests']) {
      expect(fields(file, { candidates })).toEqual(['candidates.name', 'candidates.name']);
    }
  });

  it('reads a filing as filingRowLooksPersonal does', () => {
    const key = 'ZZ|zz-fixture|2027-11-02|Mayor|Fixture Person';
    const plain: BFiling = {
      source_key: key,
      filing_key: key,
      source: 'zz-fixture',
      state: 'ZZ',
      election_kind: 'general',
      office_hint: null,
      raw: {
        name: 'Fixture Person',
        first_name: null,
        middle_name: null,
        last_name: null,
        suffix: null,
        office_text: 'Mayor',
        district_text: null,
        jurisdiction_text: null,
        party: null,
        filed_on: null,
        status: 'filed',
        election_date: '2027-11-02',
        source_url: 'https://example.test/list',
      },
    };
    expect(fields('filings', plain)).toEqual([]);
    expect(filingRowLooksPersonal(plain)).toBe(false);
    const row = { ...plain, raw: { ...plain.raw, jurisdiction_text: '123 Main Street' } };
    expect(fields('filings', row)).toEqual(['raw.jurisdiction_text']);
    expect(filingRowLooksPersonal(row)).toBe(true);
  });

  it('scans no other file', () => {
    expect(fields('offices', { where_to_file: '123 Main Street' })).toEqual([]);
  });
});
