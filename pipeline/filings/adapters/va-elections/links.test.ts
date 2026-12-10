import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { filingKey } from '../../filing-key.ts';
import { websiteUrl } from '../../links.ts';
import { FilingFormatError } from '../../types.ts';
import { vaParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { VA_COLUMNS, VA_CONTACT_COLUMNS, vaElections } from './adapter.ts';
import { parseVaLinks, vaLinks } from './links.ts';

const HEADER = ['PartUrl', 'PartLabel', ...VA_COLUMNS];
// The fixture's Campaign Website column was emptied when it was cut; each test fills it here.
const LIST = readFileSync(join(import.meta.dirname, '__fixtures__', 'va-elections-2026-12-04.csv'));

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'), { relax_column_count: true });
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[HEADER.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[HEADER.indexOf(column)] = value;
  return copy;
}

function body(records: readonly (readonly string[])[]): Uint8Array {
  const line = (fields: readonly string[]): string =>
    fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
  return new TextEncoder().encode([HEADER, ...records].map((r) => `${line(r)}\r\n`).join(''));
}

/** The fixture with fixture websites in its first three rows. */
function withWebsites(): string[][] {
  const sites = [
    'www.example.test',
    'http://campaign.example.test/home',
    'https://another.example.test/',
  ];
  return fixtureRecords().map((record, index) =>
    index < sites.length ? withField(record, 'Campaign Website', sites[index] ?? '') : record,
  );
}

describe('websiteUrl', () => {
  it('writes a bare host and an http URL as https, and drops the fragment', () => {
    expect(websiteUrl('www.example.test')).toEqual({
      kind: 'url',
      url: 'https://www.example.test/',
    });
    expect(websiteUrl('http://example.test/a#top')).toEqual({
      kind: 'url',
      url: 'https://example.test/a',
    });
    expect(websiteUrl('  ')).toEqual({ kind: 'empty' });
  });

  it('refuses an email or a mailto link and calls other text invalid', () => {
    expect(websiteUrl('fixture@example.test')).toEqual({ kind: 'refused' });
    expect(websiteUrl('mailto:someone@example.test')).toEqual({ kind: 'refused' });
    expect(websiteUrl('https://example.test/call-555-201-0100')).toEqual({ kind: 'refused' });
    expect(websiteUrl('ftp://example.test/')).toEqual({ kind: 'invalid' });
    expect(websiteUrl('none')).toEqual({ kind: 'invalid' });
  });
});

describe('the Virginia campaign websites', () => {
  it('gives each filled website under the filing key the adapter gives its row', () => {
    const raw = body(withWebsites());
    const result = parseVaLinks(raw, vaParseContext);
    expect(result.refused).toBe(0);
    expect(result.errors).toBe(0);
    expect(result.links.map((link) => link.url)).toEqual([
      'https://www.example.test/',
      'https://campaign.example.test/home',
      'https://another.example.test/',
    ]);
    const adapterKeys = new Set(
      vaElections.parse(raw, vaParseContext).rows.map((row) =>
        filingKey({
          state: 'VA',
          source: 'va-elections',
          electionDate: row.row.election_date,
          officeText: row.row.office_text,
          rawName: row.row.name,
        }),
      ),
    );
    for (const link of result.links) {
      expect(adapterKeys.has(link.filing_key)).toBe(true);
      expect(link.source_url.startsWith('https://www.elections.virginia.gov/')).toBe(true);
    }
    const [first] = fixtureRecords();
    expect(result.links[0]?.filing_key.endsWith(`|${field(first ?? [], 'Candidate Name')}`)).toBe(
      true,
    );
    expect(result.links[0]?.quote).toBe('www.example.test');
  });

  it('reads only the website column: other contact values change nothing and never appear', () => {
    const records = withWebsites();
    const before = parseVaLinks(body(records), vaParseContext);
    const changed = records.map((record) =>
      VA_CONTACT_COLUMNS.reduce(
        (acc, column) => withField(acc, column, '987 Other Rd, Elsewhere, ZZ 11111 555-0199'),
        record,
      ),
    );
    const after = parseVaLinks(body(changed), vaParseContext);
    expect(after).toEqual(before);
    for (const link of after.links) {
      expect(Object.keys(link).sort()).toEqual(['filing_key', 'quote', 'source_url', 'url']);
      expect(looksPersonal(link.url)).toBe(false);
      expect(looksPersonal(link.quote)).toBe(false);
    }
  });

  it('refuses an email in the website column', () => {
    const records = fixtureRecords().map((record, index) =>
      index === 0 ? withField(record, 'Campaign Website', 'fixture@example.test') : record,
    );
    const result = parseVaLinks(body(records), vaParseContext);
    expect(result.links).toEqual([]);
    expect(result.refused).toBe(1);
    expect(JSON.stringify(result)).not.toContain('@');
  });

  it('gives one link for a filing listed on two pages with the same website', () => {
    const [first] = withWebsites();
    const copy = withField(first ?? [], 'PartUrl', `${field(first ?? [], 'PartUrl')}copy/`);
    const result = parseVaLinks(body([first ?? [], copy]), vaParseContext);
    expect(result.links).toHaveLength(1);
  });

  it('refuses a body that is not the combined list', () => {
    expect(() => parseVaLinks(new TextEncoder().encode('a,b\n1,2\n'), vaParseContext)).toThrow(
      FilingFormatError,
    );
    expect(vaLinks.sourceKind).toBe('state_list');
  });
});
