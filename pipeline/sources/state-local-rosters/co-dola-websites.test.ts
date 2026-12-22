import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CO_DOLA_LGINFO_URL,
  CO_DOLA_WEBSITES,
  parseCoDolaUnit,
  parseCoDolaWebsites,
  readCoDolaWebsites,
} from './co-dola-websites.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const SOURCE = { sourceUrl: CO_DOLA_LGINFO_URL, readOn: '2026-12-21' };

const SAMPLE_CSV = [
  '"LG_ID","DLGNAME","ABBREV_NAME","LGTYPE_ID","TYPENAME","TYPE_CATEGORY","STATUTE","LGSTATUS_ID","DESCRIPTION","URL","PREV_NAME"',
  '"62015","Frederick-Firestone Fire Protection District","Frederick-Firestone F.P.D.",8,"Fire Protection Districts","Independent Local District","32-1-103",1,"Active","www.fffd.us",NA',
  '"62023","Grover, Town of","Town of Grover",5,"Statutory Towns","Municipality","31-1-203",1,"Active",NA,NA',
  '"60015","Woodland Park, City of","City of Woodland Park",2,"Home Rule Municipalities","Municipality","31-1-202",1,"Active","www.city-woodlandpark.org/",NA',
  '"60020","Milliken, Town of","Town of Milliken",5,"Statutory Towns","Municipality","31-1-203",1,"Active","www.millikenco.gov",NA',
  '"16001","Denver, City And County of","Denver",1,"City & County Of Denver","Municipality","Constitution Art. XX",1,"Active","www.denvergov.org/",NA',
  '"24001","Central City","Central City",3,"Territorial Charter Municipalities","Municipality","Territorial",1,"Active","centralcity.colorado.gov",NA',
  '"58000","Sedgwick County","Sedgwick County",0,"Counties","County","30-11-101",1,"Active","sedgwickcounty.colorado.gov",NA',
  '"60900","Cripple Creek-Victor RE-1 School District","Cripple Creek-Victor RE-1",99,"School Districts","School","22-30-103",1,"Active","http://ccvschools.com",NA',
  '"60950","Denver Language School","Denver Language School",98,"Charter Schools","School","22-30.5-101",1,"Active","www.denverlanguageschool.org",NA',
  '"60999","Old Town, Town of","Old Town",5,"Statutory Towns","Municipality","31-1-203",2,"Inactive","www.oldtownco.gov",NA',
].join('\n');

describe('parseCoDolaUnit', () => {
  it('parses counties, cities, towns, consolidated city-counties and public school districts', () => {
    expect(parseCoDolaUnit('Sedgwick County', 'Counties', 'County')).toEqual({
      state: 'CO',
      name: 'Sedgwick',
      kind: 'county',
      county: null,
    });
    expect(
      parseCoDolaUnit('Woodland Park, City of', 'Home Rule Municipalities', 'Municipality'),
    ).toEqual({
      state: 'CO',
      name: 'Woodland Park',
      kind: 'city',
      county: null,
    });
    expect(parseCoDolaUnit('Milliken, Town of', 'Statutory Towns', 'Municipality')).toEqual({
      state: 'CO',
      name: 'Milliken',
      kind: 'town',
      county: null,
    });
    expect(
      parseCoDolaUnit('Denver, City And County of', 'City & County Of Denver', 'Municipality'),
    ).toEqual({
      state: 'CO',
      name: 'Denver',
      kind: 'city',
      county: null,
    });
    expect(
      parseCoDolaUnit('Central City', 'Territorial Charter Municipalities', 'Municipality'),
    ).toEqual({
      state: 'CO',
      name: 'Central City',
      kind: 'city',
      county: null,
    });
    expect(
      parseCoDolaUnit('Cripple Creek-Victor RE-1 School District', 'School Districts', 'School'),
    ).toEqual({
      state: 'CO',
      name: 'Cripple Creek-Victor RE-1 School District',
      kind: 'school_district',
      county: null,
    });
  });

  it('skips special districts and individual charter schools', () => {
    expect(
      parseCoDolaUnit(
        'Frederick-Firestone Fire Protection District',
        'Fire Protection Districts',
        'Independent Local District',
      ),
    ).toBeNull();
    expect(parseCoDolaUnit('Denver Language School', 'Charter Schools', 'School')).toBeNull();
  });
});

describe('parseCoDolaWebsites', () => {
  it('parses active counties, municipalities and school districts with https URLs and skips NA/inactive/special districts', () => {
    const parsed = parseCoDolaWebsites(SAMPLE_CSV, SOURCE);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.unread).toEqual([]);
    expect(parsed.rows).toHaveLength(6);
    expect(parsed.rows.map((r) => [r.unit.name, r.unit.kind, r.unitSite])).toEqual([
      ['Woodland Park', 'city', 'https://www.city-woodlandpark.org/'],
      ['Milliken', 'town', 'https://www.millikenco.gov'],
      ['Denver', 'city', 'https://www.denvergov.org/'],
      ['Central City', 'city', 'https://centralcity.colorado.gov'],
      ['Sedgwick', 'county', 'https://sedgwickcounty.colorado.gov'],
      ['Cripple Creek-Victor RE-1 School District', 'school_district', 'https://ccvschools.com'],
    ]);
    for (const row of parsed.rows) {
      expect(row.directory).toBe(CO_DOLA_WEBSITES.key);
      expect(row.holder).toBeNull();
      expect(looksPersonal(JSON.stringify(row))).toBe(false);
    }
  });

  it('returns null when required CSV columns are missing', () => {
    expect(parseCoDolaWebsites('LG_ID,DLGNAME\n60015,Woodland Park', SOURCE)).toBeNull();
  });
});

describe('readCoDolaWebsites', () => {
  it('fetches and parses lginfo.csv through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [CO_DOLA_LGINFO_URL]: { body: SAMPLE_CSV, contentType: 'text/csv' },
      }),
      now: NOW,
    });
    const result = await readCoDolaWebsites(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.directory).toBe(CO_DOLA_WEBSITES.key);
      expect(result.counts).toEqual({
        documents: 1,
        rows: 6,
        holders: 0,
        droppedContact: 0,
        unread: 0,
      });
    }
  });

  it('reports refused, deferred, format and not_found outcomes cleanly', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answer: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answer), now: NOW });
    expect(
      await readCoDolaWebsites(ctx({ [CO_DOLA_LGINFO_URL]: { kind: 'challenge', status: 403 } })),
    ).toEqual({
      kind: 'refused',
      directory: CO_DOLA_WEBSITES.key,
      url: CO_DOLA_LGINFO_URL,
      status: 403,
    });
    expect(
      await readCoDolaWebsites(
        ctx({ [CO_DOLA_LGINFO_URL]: { kind: 'disallowed', reason: 'daily_cap' } }),
      ),
    ).toEqual({ kind: 'deferred', directory: CO_DOLA_WEBSITES.key });
    expect(
      await readCoDolaWebsites(
        ctx({ [CO_DOLA_LGINFO_URL]: { body: 'BAD,HEADER\n1,2', contentType: 'text/csv' } }),
      ),
    ).toEqual({ kind: 'format', directory: CO_DOLA_WEBSITES.key, url: CO_DOLA_LGINFO_URL });
    expect(
      await readCoDolaWebsites(
        ctx({
          [CO_DOLA_LGINFO_URL]: {
            body: '"LG_ID","DLGNAME","TYPENAME","TYPE_CATEGORY","DESCRIPTION","URL"\n',
            contentType: 'text/csv',
          },
        }),
      ),
    ).toEqual({ kind: 'not_found', directory: CO_DOLA_WEBSITES.key, url: CO_DOLA_LGINFO_URL });
  });
});
