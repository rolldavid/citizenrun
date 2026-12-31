import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { mascCouncilFact, mascOfficials } from '../../sources/state-local-rosters/sc-masc.ts';
import { directoryHolderOf, placeDirectoryRows } from '../s09-local.ts';
import { bodyOfficeOf } from './bodies.ts';
import { municipalCouncilTargets, municipalMayorSeats } from './municipal-mayors.ts';

const TODAY = '2026-12-26';
const CHECKED_AT = `${TODAY}T03:21:00Z`;
const REPO_ROOT = resolve(import.meta.dirname, '../../..');

type ScTownFixture = {
  readonly place: string;
  readonly name: string;
  readonly countyName: string;
  readonly countyGeoid: string;
  readonly templateName: string;
  readonly seats?: number;
  readonly placeholder?: boolean;
  readonly titleSuffix?: string;
};

function buildScModel(towns: readonly ScTownFixture[]) {
  const units = [];
  const refs = [];
  const offices = [];
  const records = new Map<string, ReturnType<typeof office>>();
  const countiesSeen = new Set<string>();

  for (const [idx, town] of towns.entries()) {
    const countyKey = `census:sc-county-${town.countyGeoid}`;
    if (!countiesSeen.has(town.countyGeoid)) {
      countiesSeen.add(town.countyGeoid);
      units.push(
        jurisdiction(countyKey, {
          kind: 'county',
          state: 'SC',
          census_active: true,
          name: town.countyName,
        }),
      );
      refs.push(
        officeRef(`sc-county-ref-${town.countyGeoid}`, {
          jurisdiction_kind: 'county',
          jurisdiction_key: countyKey,
          district_key: `tiger:county:${town.countyGeoid}`,
          county_geoid: town.countyGeoid,
        }),
      );
    }

    const cityKey = `census:sc-muni-${String(idx + 1)}`;
    const slugBase = town.name.toLowerCase().replace(/[^a-z0-9]+/gu, '-');
    const districtKey = `tiger:place:${town.place}`;
    const city = jurisdiction(cityKey, {
      kind: 'city',
      state: 'SC',
      census_active: true,
      name: town.name,
    });
    const mayorOffice = office(`sc-${slugBase}-mayor`, {
      office_type_id: 'mayor',
      title: `${town.name} Mayor`,
      jurisdiction_key: cityKey,
      district_key: districtKey,
      seats: 1,
      placeholder: false,
    });
    const councilSeats = town.seats ?? 1;
    const councilPlaceholder = town.placeholder ?? true;
    const councilOffice = office(`sc-${slugBase}-council`, {
      office_type_id: 'city-council',
      title: `${town.name} ${town.titleSuffix ?? 'Municipal Council'}`,
      jurisdiction_key: cityKey,
      district_key: districtKey,
      seats: councilSeats,
      placeholder: councilPlaceholder,
    });

    units.push(city);
    offices.push(bodyOfficeOf(mayorOffice), bodyOfficeOf(councilOffice));
    records.set(mayorOffice.slug, mayorOffice);
    records.set(councilOffice.slug, councilOffice);
    refs.push(
      officeRef(mayorOffice.slug, {
        jurisdiction_kind: 'city',
        jurisdiction_key: cityKey,
        district_key: districtKey,
        template_key: 'mayor',
        office_type_id: 'mayor',
        county_geoid: town.countyGeoid,
        seats: 1,
      }),
      officeRef(councilOffice.slug, {
        jurisdiction_kind: 'city',
        jurisdiction_key: cityKey,
        district_key: districtKey,
        template_key: town.templateName,
        office_type_id: 'city-council',
        county_geoid: town.countyGeoid,
        seats: councilSeats,
      }),
    );
  }

  return { units, refs, offices, records };
}

function mascHtml(opts: {
  readonly kind: 'City' | 'Town';
  readonly city: string;
  readonly county: string;
  readonly electionDate: string;
  readonly method?: string;
  readonly mayor: string;
  readonly councilmembers: readonly string[];
}): string {
  const memberRows = [
    `<tr><td><strong>Mayor</strong></td><td>${opts.mayor}</td></tr>`,
    ...opts.councilmembers.map(
      (name) => `<tr><td><strong>Councilmember</strong></td><td>${name}</td></tr>`,
    ),
  ].join('');
  return (
    `<h1 class="title">${opts.kind} of ${opts.city}</h1>` +
    `<div><div class="views-label-name">County</div><div class="field-content">${opts.county}</div></div>` +
    `<div class="field--name-regular-election-date"><div class="field__label">Election Date</div>` +
    `<div class="field__item">${opts.electionDate}</div></div>` +
    `<div class="field--name-method-of-representation"><div class="field__label">Method of Representation</div>` +
    `<div class="field__item">${opts.method ?? 'At large'}</div></div>` +
    `<h2>Municipal Officials</h2><div class="content"><table><tbody>${memberRows}</tbody></table></div>`
  );
}

describe('South Carolina municipalCouncilTargets and municipalMayorSeats', () => {
  it('accepts city-council-placeholder and month-keyed odd/even keys with seats >= 1 regardless of placeholder flag', () => {
    const model = buildScModel([
      {
        place: '4500100',
        name: 'Placeholder town',
        countyName: 'Greenville County',
        countyGeoid: '45045',
        templateName: 'city-council-placeholder',
        seats: 1,
        placeholder: true,
      },
      {
        place: '4500200',
        name: 'Mauldin city',
        countyName: 'Greenville County',
        countyGeoid: '45045',
        templateName: 'city-council-odd-november-9',
        seats: 6,
        placeholder: false,
      },
      {
        place: '4500300',
        name: 'Orangeburg city',
        countyName: 'Orangeburg County',
        countyGeoid: '45075',
        templateName: 'city-council-odd-april',
        seats: 6,
        placeholder: false,
      },
      {
        place: '4500400',
        name: 'Cordova town',
        countyName: 'Orangeburg County',
        countyGeoid: '45075',
        templateName: 'city-council-odd-november-4yr',
        seats: 4,
        placeholder: false,
      },
      {
        place: '4500500',
        name: 'Donalds town',
        countyName: 'Abbeville County',
        countyGeoid: '45001',
        templateName: 'city-council-even-november-1',
        seats: 1,
        placeholder: true,
      },
      {
        place: '4500600',
        name: 'Ridgeway town',
        countyName: 'Fairfield County',
        countyGeoid: '45039',
        templateName: 'city-council-even-april-1',
        seats: 4,
        placeholder: false,
      },
      // Should be rejected: seats < 1
      {
        place: '4500700',
        name: 'Zero Seats town',
        countyName: 'Abbeville County',
        countyGeoid: '45001',
        templateName: 'city-council-odd-november-1',
        seats: 0,
        placeholder: false,
      },
      // Should be rejected: custom city council template key & title
      {
        place: '4500800',
        name: 'Charleston city',
        countyName: 'Charleston County',
        countyGeoid: '45019',
        templateName: 'charleston-council',
        seats: 12,
        placeholder: false,
        titleSuffix: 'City Council, District 1',
      },
      // Should be rejected: non-month suffix under city-council-odd-*
      {
        place: '4500900',
        name: 'Bad Key town',
        countyName: 'Charleston County',
        countyGeoid: '45019',
        templateName: 'city-council-odd-unknown',
        seats: 4,
        placeholder: false,
      },
    ]);

    const targets = municipalCouncilTargets(model, 'SC');
    expect(targets.map((t) => [t.city, t.seats, t.placeholder])).toEqual([
      ['Placeholder', 1, true],
      ['Mauldin', 6, false],
      ['Orangeburg', 6, false],
      ['Cordova', 4, false],
      ['Donalds', 1, true],
      ['Ridgeway', 4, false],
    ]);
  });

  it('matches every schedule-keyed and placeholder council template in data/templates/sc/municipal.yaml', () => {
    const raw = readFileSync(resolve(REPO_ROOT, 'data/templates/sc/municipal.yaml'), 'utf8');
    const doc = parse(raw) as {
      government_types: readonly {
        offices: readonly {
          key: string;
          office_type: string;
          title: string;
          placeholder?: boolean;
          applies_to?: { name_pattern?: string } | null;
        }[];
      }[];
    };
    const offices = doc.government_types[0]?.offices ?? [];
    const councilTemplates = offices.filter(
      (entry) => entry.office_type === 'city-council' && entry.key.startsWith('city-council-'),
    );

    const fixtures: ScTownFixture[] = [];
    let oddTowns = 0;
    let evenTowns = 0;
    let placeCounter = 4510000;

    for (const template of councilTemplates) {
      const pattern = template.applies_to?.name_pattern;
      if (pattern) {
        const names = pattern.replace(/^\^\(/u, '').replace(/\)\$$/u, '').split('|');
        for (const name of names) {
          placeCounter += 1;
          if (template.key.startsWith('city-council-odd-')) oddTowns += 1;
          if (template.key.startsWith('city-council-even-')) evenTowns += 1;
          fixtures.push({
            place: String(placeCounter),
            name,
            countyName: 'Richland County',
            countyGeoid: '45079',
            templateName: template.key,
            seats: 1,
            placeholder: template.placeholder ?? false,
          });
        }
      } else {
        placeCounter += 1;
        fixtures.push({
          place: String(placeCounter),
          name: 'Fallback town',
          countyName: 'Richland County',
          countyGeoid: '45079',
          templateName: template.key,
          seats: 1,
          placeholder: template.placeholder ?? false,
        });
      }
    }

    const model = buildScModel(fixtures);
    const targets = municipalCouncilTargets(model, 'SC');

    expect(oddTowns).toBe(183);
    expect(evenTowns).toBe(41);
    expect(targets).toHaveLength(fixtures.length);
  });

  it('places SC odd-year councilmembers for both placeholder and sized councils without overflowing seat limits', () => {
    const councilmembers = [
      'Avery Brooks',
      'Jordan Ellis',
      'Morgan Vance',
      'Taylor Reed',
      'Casey Quinn',
      'Riley Sutton',
    ];
    const html = mascHtml({
      kind: 'City',
      city: 'Mauldin',
      county: 'Greenville County',
      electionDate: '1st Tuesday after 1st Monday in November of odd years',
      mayor: 'Terry Merritt',
      councilmembers,
    });
    const url = 'https://www.masc.sc/municipality/mauldin';
    const target = {
      kind: 'city' as const,
      county: 'Greenville County',
      city: 'Mauldin',
      place: '4545115',
    };
    const parsed = mascOfficials(html, target, url, TODAY);
    const rows = parsed.map(directoryHolderOf).filter((row) => row !== null);
    expect(rows).toHaveLength(7);

    // 1. Placeholder council under city-council-odd-november-9 places all 6 councilmembers + mayor.
    const placeholderModel = buildScModel([
      {
        place: target.place,
        name: 'Mauldin city',
        countyName: 'Greenville County',
        countyGeoid: '45045',
        templateName: 'city-council-odd-november-9',
        seats: 1,
        placeholder: true,
      },
    ]);
    const placeholderPlaced = placeDirectoryRows({
      ...placeholderModel,
      rows,
      today: TODAY,
      checkedAt: CHECKED_AT,
    });
    expect(placeholderPlaced.holdings).toHaveLength(7);
    expect(
      placeholderPlaced.holdings
        .filter((h) => h.officeKey === 'sc-mauldin-city-council')
        .map((h) => h.name),
    ).toEqual(councilmembers);

    // 2. Sized non-placeholder council (seats: 6, placeholder: false) places all 6 councilmembers + mayor.
    const sizedModel = buildScModel([
      {
        place: target.place,
        name: 'Mauldin city',
        countyName: 'Greenville County',
        countyGeoid: '45045',
        templateName: 'city-council-odd-november-9',
        seats: 6,
        placeholder: false,
      },
    ]);
    const sizedSeats = municipalMayorSeats({ ...sizedModel, rows, today: TODAY });
    expect(sizedSeats.size).toBe(7);

    // 3. Sized non-placeholder council with fewer seats than named councilmembers refuses the overfull council.
    const undersizedModel = buildScModel([
      {
        place: target.place,
        name: 'Mauldin city',
        countyName: 'Greenville County',
        countyGeoid: '45045',
        templateName: 'city-council-odd-november-9',
        seats: 4,
        placeholder: false,
      },
    ]);
    const undersizedSeats = municipalMayorSeats({ ...undersizedModel, rows, today: TODAY });
    expect([...undersizedSeats.values()].map((p) => p.slug)).toEqual(['sc-mauldin-city-mayor']);
  });

  it('leaves even-year towns (Donalds, Hanahan, Ridgeway) cleanly empty without inventing seats or throwing', () => {
    const evenTowns = [
      {
        place: '4520590',
        name: 'Donalds town',
        city: 'Donalds',
        kind: 'town' as const,
        headingKind: 'Town' as const,
        countyName: 'Abbeville County',
        countyGeoid: '45001',
        templateName: 'city-council-even-november-1',
        electionDate: '1st Tuesday after 1st Monday in November of even years',
        url: 'https://www.masc.sc/municipality/donalds',
      },
      {
        place: '4532065',
        name: 'Hanahan city',
        city: 'Hanahan',
        kind: 'city' as const,
        headingKind: 'City' as const,
        countyName: 'Berkeley County',
        countyGeoid: '45015',
        templateName: 'city-council-even-november-1',
        electionDate: '1st Tuesday after 1st Monday in November of even years',
        url: 'https://www.masc.sc/municipality/hanahan',
      },
      {
        place: '4560280',
        name: 'Ridgeway town',
        city: 'Ridgeway',
        kind: 'town' as const,
        headingKind: 'Town' as const,
        countyName: 'Fairfield County',
        countyGeoid: '45039',
        templateName: 'city-council-even-april-1',
        electionDate: '2nd Tuesday in April of even years',
        url: 'https://www.masc.sc/municipality/ridgeway',
      },
    ] as const;

    const model = buildScModel(
      evenTowns.map((town) => ({
        place: town.place,
        name: town.name,
        countyName: town.countyName,
        countyGeoid: town.countyGeoid,
        templateName: town.templateName,
        seats: 1,
        placeholder: true,
      })),
    );

    // All three are recognized as council targets under their month-keyed even-year templates.
    expect(municipalCouncilTargets(model, 'SC').map((t) => t.city)).toEqual([
      'Donalds',
      'Hanahan',
      'Ridgeway',
    ]);

    // Even-year November towns emit MASC mayor + councilmember rows (subject to certified-result
    // fallback), while even-year April towns (Ridgeway) emit one evidence-only row and withhold
    // councilmember facts.
    const rows = evenTowns.flatMap((town) => {
      const html = mascHtml({
        kind: town.headingKind,
        city: town.city,
        county: town.countyName,
        electionDate: town.electionDate,
        mayor: 'Alex Sample',
        councilmembers: ['Pat Example', 'Sam Holder'],
      });
      const parsed = mascOfficials(
        html,
        {
          kind: town.kind,
          county: town.countyName,
          city: town.city,
          place: town.place,
        },
        town.url,
        TODAY,
      );
      if (town.electionDate.includes('April')) {
        expect(parsed).toHaveLength(1);
        expect(parsed[0]).toMatchObject({ holder: null, officeTitle: null });
        expect(
          mascCouncilFact(
            {
              kind: town.kind,
              county: town.countyName,
              city: town.city,
              place: town.place,
            },
            town.url,
            'Pat Example',
            town.electionDate,
            'At large',
            TODAY,
          ),
        ).toBeNull();
      } else {
        expect(parsed).toHaveLength(3);
        expect(parsed[0]).toMatchObject({ officeTitle: 'Mayor' });
        expect(
          mascCouncilFact(
            {
              kind: town.kind,
              county: town.countyName,
              city: town.city,
              place: town.place,
            },
            town.url,
            'Pat Example',
            town.electionDate,
            'At large',
            TODAY,
          ),
        ).toMatchObject({ officeTitle: 'Councilmember' });
      }
      return parsed.map(directoryHolderOf).filter((row) => row !== null);
    });

    expect(rows).toHaveLength(7);
    const mayorSeats = municipalMayorSeats({ ...model, rows, today: TODAY });
    expect([...new Set([...mayorSeats.values()].map((p) => p.slug))].sort()).toEqual([
      'sc-donalds-town-council',
      'sc-donalds-town-mayor',
      'sc-hanahan-city-council',
      'sc-hanahan-city-mayor',
    ]);
    const placed = placeDirectoryRows({
      ...model,
      rows,
      today: TODAY,
      checkedAt: CHECKED_AT,
    });
    // Even-year April town (Ridgeway) produces no holdings; even-year November towns place without
    // inventing seats beyond their model.
    expect(placed.holdings.filter((h) => h.officeKey.includes('ridgeway'))).toEqual([]);
  });
});
