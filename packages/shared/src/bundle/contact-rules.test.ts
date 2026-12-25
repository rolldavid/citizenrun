import { describe, expect, it } from 'vitest';
import {
  NAMING_SOURCES,
  OFFICIAL_FORMS,
  PRIVATE_FORMS,
  PUBLISHED_FORMS,
  WRONG_WEBSITE_FORMS,
} from './contact-forms.fixtures.ts';
import {
  OFFICIAL_BUT_REFUSED,
  OFFICIAL_ROWS,
  PRIVATE_ROWS,
  readRow,
} from './contact-rows.fixtures.ts';
import type { RowCase } from './contact-rows.fixtures.ts';

const said = (row: RowCase): string => {
  const read = readRow(row);
  return `${typeof read === 'string' ? read : 'taken'} | ${row[0]}: ${JSON.stringify(row[1])}`;
};

describe('the rules of a contact point', () => {
  it('let no private row through', () => {
    expect(PRIVATE_ROWS.length).toBeGreaterThan(1150);
    expect(PRIVATE_ROWS.filter((row) => typeof readRow(row) !== 'string').map(said)).toEqual([]);
  });

  it('take the official rows, and write their values again', () => {
    expect(OFFICIAL_ROWS.length).toBeGreaterThan(450);
    expect(OFFICIAL_ROWS.filter((row) => typeof readRow(row) === 'string').map(said)).toEqual([]);
  });

  it('refuse the official rows whose proof or desk is missing, for the known reason', () => {
    expect(OFFICIAL_BUT_REFUSED.map(([, row]) => said(row))).toEqual(
      OFFICIAL_BUT_REFUSED.map(
        ([reason, row]) => `${reason} | ${row[0]}: ${JSON.stringify(row[1])}`,
      ),
    );
  });
});

describe('the forms of what a source writes', () => {
  it('let no private row through', () => {
    expect(PRIVATE_FORMS.length).toBeGreaterThan(400);
    expect(PRIVATE_FORMS.filter((row) => typeof readRow(row) !== 'string').map(said)).toEqual([]);
  });

  it('take what an office’s page publishes as the office’s', () => {
    const rows = [...PUBLISHED_FORMS, ...OFFICIAL_FORMS];
    expect(rows.filter((row) => typeof readRow(row) === 'string').map(said)).toEqual([]);
  });

  it('cannot tell a wrong website on file whose name has no word of a campaign', () => {
    expect(WRONG_WEBSITE_FORMS).toHaveLength(8);
    expect(WRONG_WEBSITE_FORMS.filter((row) => typeof readRow(row) === 'string')).toEqual([]);
  });

  it('never show an address of a source that says something of a person', () => {
    const pages = NAMING_SOURCES.map((row) => {
      const read = readRow(row);
      return typeof read === 'string' ? read : read.source_page;
    });
    expect(new Set(pages)).toEqual(
      new Set(['https://www.town.example.test/', 'https://town.example.test/contact']),
    );
  });
});
