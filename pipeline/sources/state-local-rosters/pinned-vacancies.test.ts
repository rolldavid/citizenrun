import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import { parseLongBeachOfficialsHtml } from './ca-longbeach-council.ts';
import { parseSacramentoCouncilHtml } from './ca-sacramento-council.ts';
import { parseAuroraCouncilHtml } from './co-aurora-council.ts';
import { parseDenverCouncilHtml } from './co-denver-council.ts';
import { parseMiamiOfficialsHtml } from './fl-miami-officials.ts';
import { parseCincinnatiCouncilPages } from './oh-cincinnati-council.ts';
import { parseTulsaCouncilHtml } from './ok-tulsa-council.ts';
import { parsePittsburghCouncilHtml } from './pa-pittsburgh-council.ts';
import { parseFairfaxSupervisorsHtml } from './va-fairfax-supervisors.ts';
import { isExplicitVacancyText } from './types.ts';

const READ_ON = '2026-12-27';
const CHECKED_AT = '2026-12-27T12:00:00.000Z';

const NAMES = [
  'Avery Sample',
  'Jordan Fixture',
  'Casey Example',
  'Morgan Model',
  'Taylor Proof',
  'Quinn Check',
  'Riley Demo',
  'Parker Test',
  'Devon Alpha',
  'Skyler Beta',
  'Rowan Gamma',
  'Emery Delta',
  'Finley Echo',
];

function nameAt(index: number): string {
  return NAMES[index] ?? 'Avery Sample';
}

describe('pinned council readers with explicit vacancies', () => {
  it('recognizes only explicit vacancy text and never empty or non-vacancy strings', () => {
    for (const yes of [
      'Vacant',
      'Vacancy',
      'Vacant Seat',
      'Seat Vacant',
      'Position Vacant',
      'Currently Vacant',
      'Unfilled Seat',
    ]) {
      expect(isExplicitVacancyText(yes), yes).toBe(true);
    }
    for (const no of ['', '   ', 'Acting', 'Interim', 'Open Meetings', 'Jane Doe', 'TBD', 'None']) {
      expect(isExplicitVacancyText(no), no).toBe(false);
    }
  });

  it('keeps sitting members and emits an explicit vacancy row across all nine council readers', () => {
    // 1. Long Beach (13 elected seats: Mayor, 9 districts, Attorney, Auditor, Prosecutor)
    const lbCards: readonly (readonly [string, string])[] = [
      ['Mayor', nameAt(0)],
      ...Array.from({ length: 9 }, (_, i): readonly [string, string] => [
        `${String(i + 1)}${i === 0 ? 'st' : i === 1 ? 'nd' : i === 2 ? 'rd' : 'th'} District`,
        i === 2 ? 'Vacant' : nameAt(i + 1),
      ]),
      ['City Attorney', nameAt(10)],
      ['City Auditor', nameAt(11)],
      ['City Prosecutor', nameAt(12)],
    ];
    const lbHtml = lbCards
      .map(
        ([role, name]) =>
          `<div class="official-details"><div class="official-title"><h3>${name}</h3><h4>${role}</h4></div></div>`,
      )
      .join('');
    const lb = parseLongBeachOfficialsHtml(lbHtml, {
      sourceUrl: 'https://www.longbeach.gov/officials/',
      readOn: READ_ON,
    });
    expect(lb?.rows).toHaveLength(13);
    expect(lb?.rows.filter((r) => r.holder !== null)).toHaveLength(12);
    expect(lb?.rows.filter((r) => r.vacant === true && r.holder === null)).toMatchObject([
      { seat: 'District 3', vacant: true, holder: null },
    ]);
    // Missing card (silence) is still refused.
    expect(
      parseLongBeachOfficialsHtml(lbHtml.replace('<h4>3rd District</h4>', ''), {
        sourceUrl: 'https://www.longbeach.gov/officials/',
        readOn: READ_ON,
      }),
    ).toBeNull();

    // 2. Sacramento (9 elected seats: Mayor + Districts 1-8)
    const sacHtml = [
      `<a href="/mayor-council/mayor">Mayor ${nameAt(0)}</a>`,
      ...Array.from(
        { length: 8 },
        (_, i) =>
          `<a href="/mayor-council/district-${String(i + 1)}">District ${String(i + 1)} - ${i === 3 ? 'Vacant' : nameAt(i + 1)}</a>`,
      ),
    ].join('');
    const sac = parseSacramentoCouncilHtml(sacHtml, {
      sourceUrl: 'https://www.cityofsacramento.gov/mayor-council',
      readOn: READ_ON,
    });
    expect(sac?.rows).toHaveLength(9);
    expect(sac?.rows.filter((r) => r.holder !== null)).toHaveLength(8);
    expect(sac?.rows.filter((r) => r.vacant === true)).toMatchObject([
      { seat: 'District 4', vacant: true, holder: null },
    ]);

    // 3. Aurora (11 seats: Mayor + Wards I-VI + 4 At-Large)
    const romans = ['I', 'II', 'III', 'IV', 'V', 'VI'];
    const aurHtml =
      `<h2>Mayor</h2><a class="imageButton" title="${nameAt(0)}"></a>` +
      `<h2>Wards</h2>` +
      romans
        .map(
          (r, i) =>
            `<a class="imageButton" title="${i === 1 ? 'Vacant' : nameAt(i + 1)} - Ward ${r}"></a>`,
        )
        .join('') +
      `<h2>At-Large</h2>` +
      Array.from(
        { length: 4 },
        (_, i) => `<a class="imageButton" title="${nameAt(i + 7)}"></a>`,
      ).join('');
    const aur = parseAuroraCouncilHtml(aurHtml, {
      sourceUrl: 'https://www.auroragov.org/city_hall/mayor___city_council/mayor___council_members',
      readOn: READ_ON,
    });
    expect(aur?.rows).toHaveLength(11);
    expect(aur?.rows.filter((r) => r.holder !== null)).toHaveLength(10);
    expect(aur?.rows.filter((r) => r.vacant === true)).toMatchObject([
      { seat: 'Ward 2', vacant: true, holder: null },
    ]);

    // 4. Denver (13 seats: Districts 1-11 + 2 At-Large)
    const denHtml = [
      ...Array.from({ length: 11 }, (_, i) => {
        const d = String(i + 1);
        const name = i === 0 ? 'Vacant Seat' : nameAt(i);
        return `<a href="/Council-Members-Websites-Info/district-${d}"><h2>${name}</h2><p>District ${d}</p></a>`;
      }),
      `<a href="/Council-Members-Websites-Info/at-large-1"><h2>${nameAt(11)}</h2><p>At-Large</p></a>`,
      `<a href="/Council-Members-Websites-Info/at-large-2"><h2>${nameAt(12)}</h2><p>At-Large</p></a>`,
    ].join('');
    const den = parseDenverCouncilHtml(denHtml, {
      sourceUrl: 'https://www.denvergov.org/Council-Members-Websites-Info',
      readOn: READ_ON,
    });
    expect(den?.rows).toHaveLength(13);
    expect(den?.rows.filter((r) => r.holder !== null)).toHaveLength(12);
    expect(den?.rows.filter((r) => r.vacant === true)).toMatchObject([
      { seat: 'District 1', vacant: true, holder: null },
    ]);

    // 5. Miami (6 seats: Mayor + Districts 1-5)
    const miaHtml = [
      `<h3>Mayor ${nameAt(0)}</h3>`,
      ...Array.from(
        { length: 5 },
        (_, i) =>
          `<h3>District ${String(i + 1)} Commissioner ${i === 4 ? 'Vacant' : nameAt(i + 1)}</h3>`,
      ),
    ].join('');
    const mia = parseMiamiOfficialsHtml(miaHtml, {
      sourceUrl: 'https://www.miami.gov/My-Government/City-Officials',
      readOn: READ_ON,
    });
    expect(mia?.rows).toHaveLength(6);
    expect(mia?.rows.filter((r) => r.holder !== null)).toHaveLength(5);
    expect(mia?.rows.filter((r) => r.vacant === true)).toMatchObject([
      { seat: 'District 5', vacant: true, holder: null },
    ]);

    // 6. Cincinnati (10 seats: Mayor + 9 At-Large)
    const cinciItems = [
      { x: 50, y: 600, width: 40, str: 'MAYOR' },
      { x: 50, y: 580, width: 80, str: nameAt(0) },
      { x: 50, y: 560, width: 60, str: 'COUNCIL MEMBERS' },
      ...Array.from({ length: 9 }, (_, i) => ({
        x: 50,
        y: 540 - i * 20,
        width: 80,
        str: i === 2 ? 'Vacant' : nameAt(i + 1),
      })),
    ];
    const cinci = parseCincinnatiCouncilPages([cinciItems], {
      sourceUrl: 'https://www.cincinnati-oh.gov/council/contact-us/council-list/',
      readOn: READ_ON,
    });
    expect(cinci?.rows).toHaveLength(10);
    expect(cinci?.rows.filter((r) => r.holder !== null)).toHaveLength(9);
    expect(cinci?.rows.filter((r) => r.vacant === true)).toMatchObject([
      { seat: 'At-Large', vacant: true, holder: null },
    ]);

    // 7. Tulsa (9 seats: Districts 1-9)
    const tulsaHtml = Array.from(
      { length: 9 },
      (_, i) => `<p>${i === 5 ? 'Vacant' : nameAt(i)}</p><p>District ${String(i + 1)}</p>`,
    ).join('');
    const tulsa = parseTulsaCouncilHtml(tulsaHtml, {
      sourceUrl: 'https://www.tulsacouncil.org/councilors',
      readOn: READ_ON,
    });
    expect(tulsa?.rows).toHaveLength(9);
    expect(tulsa?.rows.filter((r) => r.holder !== null)).toHaveLength(8);
    expect(tulsa?.rows.filter((r) => r.vacant === true)).toMatchObject([
      { seat: 'District 6', vacant: true, holder: null },
    ]);
    // Missing district card (only 8 districts) is still refused.
    expect(
      parseTulsaCouncilHtml(tulsaHtml.replace('<p>District 6</p>', ''), {
        sourceUrl: 'https://www.tulsacouncil.org/councilors',
        readOn: READ_ON,
      }),
    ).toBeNull();

    // 8. Pittsburgh (9 seats: Districts 1-9)
    const pghHtml = Array.from(
      { length: 9 },
      (_, i) =>
        `<h2 class="list-item-title">${i === 6 ? 'Vacant' : nameAt(i)}, District ${String(i + 1)}</h2>`,
    ).join('');
    const pgh = parsePittsburghCouncilHtml(pghHtml, {
      sourceUrl: 'https://www.pittsburghpa.gov/City-Government/The-City-Council/Districts',
      readOn: READ_ON,
    });
    expect(pgh?.rows).toHaveLength(9);
    expect(pgh?.rows.filter((r) => r.holder !== null)).toHaveLength(8);
    expect(pgh?.rows.filter((r) => r.vacant === true)).toMatchObject([
      { seat: 'District 7', vacant: true, holder: null },
    ]);

    // 9. Fairfax County (10 seats: Chairman + 9 magisterial districts)
    const fairfaxDistricts = [
      'Braddock District',
      'Dranesville District',
      'Franconia District',
      'Hunter Mill District',
      'Mason District',
      'Mount Vernon District',
      'Providence District',
      'Springfield District',
      'Sully District',
    ];
    const ffxHtml = [
      `<h2>${nameAt(0)}, Chairman</h2>`,
      ...fairfaxDistricts.map((d, i) => `<h2>${i === 0 ? 'Vacant' : nameAt(i + 1)}, ${d}</h2>`),
    ].join('');
    const ffx = parseFairfaxSupervisorsHtml(ffxHtml, {
      sourceUrl: 'https://www.fairfaxcounty.gov/boardofsupervisors/members-and-districts',
      readOn: READ_ON,
    });
    expect(ffx?.rows).toHaveLength(10);
    expect(ffx?.rows.filter((r) => r.holder !== null)).toHaveLength(9);
    expect(ffx?.rows.filter((r) => r.vacant === true)).toMatchObject([
      { seat: 'Braddock District', vacant: true, holder: null },
    ]);
  });

  it('emits dated VacancyRow records in placeDirectoryRows and prevents carried former holders from filling the vacant seat', () => {
    const unit = jurisdiction('census:990050', {
      state: 'OK',
      kind: 'city',
      name: 'Tulsa city',
      census_active: true,
    });
    const offices = Array.from({ length: 9 }, (_, i) =>
      office(`ok-tulsa-city-council-district-${String(i + 1)}`, {
        jurisdiction_key: unit.source_key,
        office_type_id: 'city-council',
        title: `Tulsa City Councilor, District ${String(i + 1)}`,
        district_key: `ward:4075000:district-${String(i + 1)}`,
        seats: 1,
        body_size: 9,
      }),
    );
    const refs = offices.map((o) =>
      officeRef(o.slug, {
        jurisdiction_key: unit.source_key,
        jurisdiction_kind: 'city',
        office_type_id: o.office_type_id,
        district_key: o.district_key,
        seats: 1,
        body_size: 9,
      }),
    );

    const tulsaHtml = Array.from(
      { length: 9 },
      (_, i) => `<p>${i === 2 ? 'Vacant' : nameAt(i)}</p><p>District ${String(i + 1)}</p>`,
    ).join('');
    const parsed = parseTulsaCouncilHtml(tulsaHtml, {
      sourceUrl: 'https://www.tulsacouncil.org/councilors',
      readOn: READ_ON,
    });
    expect(parsed).not.toBeNull();
    const storedRows = (parsed?.rows ?? []).map(directoryHolderOf).filter((r) => r !== null);
    expect(storedRows.filter((r) => r.vacant === true)).toHaveLength(1);

    const placed = placeDirectoryRows({
      rows: storedRows,
      units: [unit],
      offices: offices.map(bodyOfficeOf),
      refs,
      records: new Map(offices.map((o) => [o.slug, o])),
      checkedAt: CHECKED_AT,
      today: READ_ON,
    });
    expect(placed.holdings).toHaveLength(8);
    const vacantOfficeSlug = 'ok-tulsa-city-council-district-3';
    expect(placed.vacancies).toEqual([
      {
        office_key: vacantOfficeSlug,
        seat_label: 'District 3',
        start: null,
        end: null,
        source_url: 'https://www.tulsacouncil.org/councilors',
        checked_at: CHECKED_AT,
        quote: 'Vacant | District 3',
      },
    ]);

    // Reporting the same vacant seat from two different source URLs deduplicates to one VacancyRow.
    const dupVacancy = storedRows.find((r) => r.vacant === true);
    if (dupVacancy !== undefined) {
      const deduped = placeDirectoryRows({
        rows: [
          dupVacancy,
          { ...dupVacancy, source_url: 'https://www.tulsacouncil.org/councilors-mirror' },
        ],
        units: [unit],
        offices: offices.map(bodyOfficeOf),
        refs,
        records: new Map(offices.map((o) => [o.slug, o])),
        checkedAt: CHECKED_AT,
        today: READ_ON,
      });
      expect(deduped.vacancies).toHaveLength(1);
    }

    // A non-vacant holder:null row never emits a vacancy.
    const silentNull = placeDirectoryRows({
      rows: storedRows
        .filter((r) => r.vacant === true)
        .map((row) => {
          const copy = { ...row };
          delete copy.vacant;
          return copy;
        }),
      units: [unit],
      offices: offices.map(bodyOfficeOf),
      refs,
      records: new Map(offices.map((o) => [o.slug, o])),
      checkedAt: CHECKED_AT,
      today: READ_ON,
    });
    expect(silentNull.vacancies).toEqual([]);

    // Passing placed.vacancies into mergeRosters blocks a stale carried holder on District 3.
    const carriedFormer = {
      kind: 'directory' as const,
      carried: true as const,
      directory: 'ok-tulsa-councilors',
      officeKey: vacantOfficeSlug,
      name: 'Former Member',
      first: 'Former',
      last: 'Member',
      middle: null,
      suffix: null,
      seatLabel: 'District 3',
      since: null,
      termEnd: null,
      website: null,
      sinceProof: null,
      termEndProof: null,
      proof: {
        source_url: 'https://www.tulsacouncil.org/councilors',
        quote: 'Former Member | District 3',
        confidence: 'medium' as const,
        checked_at: '2026-12-20T12:00:00.000Z',
      },
    };
    const merged = mergeRosterHolders({
      state: 'OK',
      people: [],
      officeholders: [],
      holdings: [...placed.holdings, carriedFormer],
      seats: new Map(offices.map((o) => [o.slug, 1])),
      derived: [],
      vacancies: placed.vacancies,
    });
    expect(merged.officeholders).toHaveLength(8);
    expect(merged.officeholders.some((h) => h.office_key === vacantOfficeSlug)).toBe(false);
  });
});
