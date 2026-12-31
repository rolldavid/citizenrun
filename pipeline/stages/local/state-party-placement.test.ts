import { BJurisdictionSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import type { BodyOffice } from './bodies.ts';
import { directoryHolderOf, mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';

const TODAY = '2026-12-27';
const CHECKED_AT = `${TODAY}T12:00:00.000Z`;

function makeUnit(
  sourceKey: string,
  kind: BJurisdiction['kind'],
  name: string,
  state: string,
): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: sourceKey,
    kind,
    name,
    state,
    census_id: kind === 'party' || kind === 'state' ? null : sourceKey.slice('census:'.length),
    parent_key: null,
    population: null,
    website: null,
    timezone: 'America/New_York',
    budget_cents: null,
    budget_year: null,
    census_active: kind === 'party' || kind === 'state' ? null : true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  });
}

describe('state, legislative-district, municipal, and NH delegate party placement', () => {
  it('places TX, MA, IA, NJ, IL, RI, WV, TN, and NH party committees onto kind=party units without touching public offices', () => {
    const units: BJurisdiction[] = [
      // Public state jurisdictions — party committee posts must NEVER land here.
      makeUnit('state:TX', 'state', 'Texas', 'TX'),
      makeUnit('state:MA', 'state', 'Massachusetts', 'MA'),
      makeUnit('state:NH', 'state', 'New Hampshire', 'NH'),
      // State party units.
      makeUnit('party:TX:state:democratic', 'party', 'Texas Democratic Party', 'TX'),
      makeUnit('party:MA:state:democratic', 'party', 'Massachusetts Democratic Party', 'MA'),
      makeUnit('party:MA:state:republican', 'party', 'Massachusetts Republican Party', 'MA'),
      makeUnit('party:IA:state:democratic', 'party', 'Iowa Democratic Party', 'IA'),
      makeUnit('party:RI:state:democratic', 'party', 'Rhode Island Democratic Party', 'RI'),
      makeUnit('party:WV:state:democratic', 'party', 'West Virginia Democratic Party', 'WV'),
      makeUnit('party:TN:state:republican', 'party', 'Tennessee Republican Party', 'TN'),
      makeUnit('party:NH:state:democratic', 'party', 'New Hampshire Democratic Party', 'NH'),
      // Standalone SLDU party units (RI & WV).
      makeUnit(
        'party:RI:sldu:44005:democratic',
        'party',
        'Rhode Island State Senate District 5 Democratic Senatorial District Committee',
        'RI',
      ),
      makeUnit(
        'party:WV:sldu:54001:democratic',
        'party',
        'West Virginia State Senate District 1 Democratic Senatorial Executive Committee',
        'WV',
      ),
      // RI ward & town party units.
      makeUnit(
        'party:RI:ward:110001:w01:democratic',
        'party',
        'Cranston Ward 1 Democratic Ward Committee',
        'RI',
      ),
      makeUnit(
        'party:RI:muni:110002:democratic',
        'party',
        'Barrington Democratic Town Committee',
        'RI',
      ),
      // NJ county + municipal party units.
      makeUnit('party:NJ:34019:democratic', 'party', 'Hunterdon County Democratic Party', 'NJ'),
      makeUnit(
        'party:NJ:muni:340191:democratic',
        'party',
        'Flemington borough Democratic Municipal Committee',
        'NJ',
      ),
      // NH House-district delegate units (base + floterial).
      makeUnit(
        'party:NH:sldl:33001:republican',
        'party',
        'Belknap District 1 Republican Party',
        'NH',
      ),
      makeUnit(
        'party:NH:sldl:floterial:belknap-8:republican',
        'party',
        'Belknap District 8 Republican Party',
        'NH',
      ),
    ];

    const offices: BodyOffice[] = [
      // Public legislative seats — must NEVER receive party committee members.
      {
        slug: 'tx-state-senator-district-14',
        jurisdictionKey: 'state:TX',
        officeTypeId: 'state-senator',
        seats: 1,
        label: 'District 14',
      },
      {
        slug: 'nh-state-rep-belknap-1',
        jurisdictionKey: 'state:NH',
        officeTypeId: 'state-house',
        seats: 1,
        label: 'Belknap 1',
      },
      // TX state party offices.
      {
        slug: 'tx-dem-chair',
        jurisdictionKey: 'party:TX:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'tx-dem-sdec-statewide',
        jurisdictionKey: 'party:TX:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'tx-dem-sdec-sd14',
        jurisdictionKey: 'party:TX:state:democratic',
        officeTypeId: 'party-committee',
        seats: 2,
        label: null,
      },
      // MA state party offices.
      {
        slug: 'ma-dem-sc-first-middlesex',
        jurisdictionKey: 'party:MA:state:democratic',
        officeTypeId: 'party-committee',
        seats: 2,
        label: null,
      },
      {
        slug: 'ma-rep-chair',
        jurisdictionKey: 'party:MA:state:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-rep-sc-statewide',
        jurisdictionKey: 'party:MA:state:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-rep-sc-second-suffolk',
        jurisdictionKey: 'party:MA:state:republican',
        officeTypeId: 'party-committee',
        seats: 2,
        label: null,
      },
      // IA state party offices.
      {
        slug: 'ia-dem-chair',
        jurisdictionKey: 'party:IA:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ia-dem-scc-statewide',
        jurisdictionKey: 'party:IA:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      // RI state, SLDU, SLDL, ward, and town party offices.
      {
        slug: 'ri-dem-sc-statewide',
        jurisdictionKey: 'party:RI:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ri-dem-rep-dist-12',
        jurisdictionKey: 'party:RI:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ri-dem-sldu-5-member',
        jurisdictionKey: 'party:RI:sldu:44005:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ri-cranston-w01-dem-member',
        jurisdictionKey: 'party:RI:ward:110001:w01:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ri-barrington-dem-member',
        jurisdictionKey: 'party:RI:muni:110002:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      // WV state & standalone SLDU party offices.
      {
        slug: 'wv-dem-sec-sd1',
        jurisdictionKey: 'party:WV:state:democratic',
        officeTypeId: 'party-committee',
        seats: 4,
        label: null,
      },
      {
        slug: 'wv-dem-sldu-1-member',
        jurisdictionKey: 'party:WV:sldu:54001:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      // TN state party offices.
      {
        slug: 'tn-rep-sec-sd1',
        jurisdictionKey: 'party:TN:state:republican',
        officeTypeId: 'party-committee',
        seats: 2,
        label: null,
      },
      // NJ county State Committee & municipal chair offices.
      {
        slug: 'nj-hunterdon-dem-sc',
        jurisdictionKey: 'party:NJ:34019:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'nj-flemington-dem-chair',
        jurisdictionKey: 'party:NJ:muni:340191:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'nj-flemington-dem-member',
        jurisdictionKey: 'party:NJ:muni:340191:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      // NH state officer + base & floterial convention delegate offices.
      {
        slug: 'nh-dem-chair',
        jurisdictionKey: 'party:NH:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'nh-dem-officers',
        jurisdictionKey: 'party:NH:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'nh-belknap-1-rep-delegate',
        jurisdictionKey: 'party:NH:sldl:33001:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'nh-belknap-8-rep-delegate',
        jurisdictionKey: 'party:NH:sldl:floterial:belknap-8:republican',
        officeTypeId: 'party-committee',
        seats: 2,
        label: null,
      },
    ];

    const records = new Map<
      string,
      {
        readonly title: string;
        readonly placeholder: boolean;
        readonly district_key: string;
        readonly partisan: boolean;
      }
    >([
      [
        'tx-state-senator-district-14',
        {
          title: 'Texas State Senator, District 14',
          placeholder: false,
          district_key: 'tiger:sldu:48014',
          partisan: true,
        },
      ],
      [
        'nh-state-rep-belknap-1',
        {
          title: 'New Hampshire State Representative, Belknap 1',
          placeholder: false,
          district_key: 'tiger:sldl:33001',
          partisan: true,
        },
      ],
      [
        'tx-dem-chair',
        {
          title: 'Texas Democratic Party Chair',
          placeholder: true,
          district_key: 'parent_fallback:party:TX:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'tx-dem-sdec-statewide',
        {
          title: 'Texas Democratic Party State Executive Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:TX:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'tx-dem-sdec-sd14',
        {
          title:
            'Texas Democratic Party State Executive Committee Member, State Senate District 14',
          placeholder: false,
          district_key: 'parent_fallback:party:TX:state:democratic:sldu:48014',
          partisan: true,
        },
      ],
      [
        'ma-dem-sc-first-middlesex',
        {
          title: 'Massachusetts Democratic Party State Committee Member, First Middlesex',
          placeholder: false,
          district_key: 'parent_fallback:party:MA:state:democratic:sldu:25001',
          partisan: true,
        },
      ],
      [
        'ma-rep-chair',
        {
          title: 'Massachusetts Republican Party Chair',
          placeholder: true,
          district_key: 'parent_fallback:party:MA:state:republican:all',
          partisan: true,
        },
      ],
      [
        'ma-rep-sc-statewide',
        {
          title: 'Massachusetts Republican Party State Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:MA:state:republican:all',
          partisan: true,
        },
      ],
      [
        'ma-rep-sc-second-suffolk',
        {
          title: 'Massachusetts Republican Party State Committee Member, Second Suffolk',
          placeholder: false,
          district_key: 'parent_fallback:party:MA:state:republican:sldu:25002',
          partisan: true,
        },
      ],
      [
        'ia-dem-chair',
        {
          title: 'Iowa Democratic Party Chair',
          placeholder: true,
          district_key: 'parent_fallback:party:IA:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'ia-dem-scc-statewide',
        {
          title: 'Iowa Democratic Party State Central Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:IA:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'ri-dem-sc-statewide',
        {
          title: 'Rhode Island Democratic Party State Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:RI:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'ri-dem-rep-dist-12',
        {
          title:
            'Rhode Island Democratic Party Representative District Committee Member, State House District 12',
          placeholder: true,
          district_key: 'parent_fallback:party:RI:state:democratic:sldl:44012',
          partisan: true,
        },
      ],
      [
        'ri-dem-sldu-5-member',
        {
          title:
            'Rhode Island State Senate District 5 Democratic Senatorial District Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:RI:sldu:44005:democratic:all',
          partisan: true,
        },
      ],
      [
        'ri-cranston-w01-dem-member',
        {
          title: 'Cranston Ward 1 Democratic Ward Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:RI:ward:110001:w01:democratic:all',
          partisan: true,
        },
      ],
      [
        'ri-barrington-dem-member',
        {
          title: 'Barrington Democratic Town Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:RI:muni:110002:democratic:all',
          partisan: true,
        },
      ],
      [
        'wv-dem-sec-sd1',
        {
          title:
            'West Virginia Democratic Party State Executive Committee Member, State Senate District 1',
          placeholder: false,
          district_key: 'parent_fallback:party:WV:state:democratic:sldu:54001',
          partisan: true,
        },
      ],
      [
        'wv-dem-sldu-1-member',
        {
          title:
            'West Virginia State Senate District 1 Democratic Senatorial Executive Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:WV:sldu:54001:democratic:all',
          partisan: true,
        },
      ],
      [
        'tn-rep-sec-sd1',
        {
          title:
            'Tennessee Republican Party State Executive Committee Member, State Senate District 1',
          placeholder: false,
          district_key: 'parent_fallback:party:TN:state:republican:sldu:47001',
          partisan: true,
        },
      ],
      [
        'nj-hunterdon-dem-sc',
        {
          title: 'Hunterdon County Democratic Party State Committee Member',
          placeholder: true,
          district_key: 'county_approx:party:NJ:34019:democratic',
          partisan: true,
        },
      ],
      [
        'nj-flemington-dem-chair',
        {
          title: 'Flemington borough Democratic Municipal Committee Chair',
          placeholder: true,
          district_key: 'parent_fallback:party:NJ:muni:340191:democratic:all',
          partisan: true,
        },
      ],
      [
        'nj-flemington-dem-member',
        {
          title: 'Flemington borough Democratic Municipal Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:NJ:muni:340191:democratic:all',
          partisan: true,
        },
      ],
      [
        'nh-dem-chair',
        {
          title: 'New Hampshire Democratic Party Chair',
          placeholder: true,
          district_key: 'parent_fallback:party:NH:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'nh-dem-officers',
        {
          title: 'New Hampshire Democratic Party State Committee Officer',
          placeholder: true,
          district_key: 'parent_fallback:party:NH:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'nh-belknap-1-rep-delegate',
        {
          title: 'Belknap District 1 Republican Party State Convention Delegate',
          placeholder: true,
          district_key: 'parent_fallback:party:NH:sldl:33001:republican:all',
          partisan: true,
        },
      ],
      [
        'nh-belknap-8-rep-delegate',
        {
          title: 'Belknap District 8 Republican Party State Convention Delegate',
          placeholder: false,
          district_key: 'parent_fallback:party:NH:sldl:floterial:belknap-8:republican:all',
          partisan: true,
        },
      ],
    ]);

    const rawRows = [
      directoryRow({
        directory: 'tx-democratic-state-executive-committee',
        unit: { state: 'TX', kind: null, name: 'Texas Democratic Party', county: null },
        officeTitle: 'State Democratic Executive Committee Member, Senate District 14',
        seat: 'Senate District 14',
        holder: holderName('Alice Austin'),
        party: 'democratic',
        sourceUrl: 'https://www.texasdemocrats.org/governing-board',
        quote: 'Texas Democratic Party … Senate District 14 … Alice Austin',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'tx-democratic-state-executive-committee',
        unit: { state: 'TX', kind: null, name: 'Texas Democratic Party', county: null },
        officeTitle: 'State Democratic Executive Committee Member, Congressional District 1',
        seat: 'Congressional District 1',
        holder: holderName('Bob Tyler'),
        party: 'democratic',
        sourceUrl: 'https://www.texasdemocrats.org/governing-board',
        quote: 'Texas Democratic Party … Congressional District 1 … Bob Tyler',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'tx-democratic-state-executive-committee',
        unit: { state: 'TX', kind: null, name: 'Texas Democratic Party', county: null },
        officeTitle: 'DNC Member',
        seat: 'DNC Member',
        holder: holderName('Clara Houston'),
        party: 'democratic',
        sourceUrl: 'https://www.texasdemocrats.org/governing-board',
        quote: 'Texas Democratic Party … DNC Member … Clara Houston',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ma-democratic-state-committee',
        unit: {
          state: 'MA',
          kind: null,
          name: 'Massachusetts Democratic State Committee',
          county: null,
        },
        officeTitle: 'Party State Committee Man',
        seat: '1st Middlesex',
        holder: holderName('David Lowell'),
        party: 'democratic',
        sourceUrl:
          'https://electionstats.state.ma.us/elections/search/year_from:2024/year_to:2024/office_id:521',
        quote: '2024 Democratic Primary … First Middlesex … David Lowell',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ma-republican-state-committee',
        unit: {
          state: 'MA',
          kind: null,
          name: 'Massachusetts Republican State Committee',
          county: null,
        },
        officeTitle: 'Chair',
        seat: null,
        holder: holderName('Elena Beacon'),
        party: 'republican',
        sourceUrl: 'https://massgop.com/our-party/state-committee/',
        quote: 'State Committee Leadership … Chair … Elena Beacon',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ma-republican-state-committee',
        unit: {
          state: 'MA',
          kind: null,
          name: 'Massachusetts Republican State Committee',
          county: null,
        },
        officeTitle: 'State Committee Member',
        seat: '2nd Suffolk',
        holder: holderName('Frank Dorchester'),
        party: 'republican',
        sourceUrl: 'https://massgop.com/our-party/state-committee/',
        quote: 'State Committee … 2nd Suffolk … Frank Dorchester',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ia-democratic-state-central-committee',
        unit: { state: 'IA', kind: null, name: 'Iowa Democratic Party', county: null },
        officeTitle: 'State Central Committee Member',
        seat: 'CD 1',
        holder: holderName('Grace Desmoines'),
        party: 'democratic',
        sourceUrl: 'https://iowademocrats.org/state-central-committee/',
        quote: 'Iowa Democratic Party … CD 1 … Grace Desmoines',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ri-ev-party-committees',
        unit: { state: 'RI', kind: null, name: 'Rhode Island Democratic Party', county: null },
        officeTitle: 'State Committee Member, District 7',
        seat: 'District 7',
        holder: holderName('Henry Providence'),
        party: 'democratic',
        sourceUrl:
          'https://app.enhancedvoting.com/results/public/api/elections/RhodeIsland/RI2026StatewidePrimary/data',
        quote: 'RI BOE … DEM State Committeeman District 7 … Henry Providence',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ri-ev-party-committees',
        unit: { state: 'RI', kind: null, name: 'Rhode Island Democratic Party', county: null },
        officeTitle: 'Senatorial District Committee Member, District 5',
        seat: 'District 5',
        holder: holderName('Irene Senate'),
        party: 'democratic',
        sourceUrl:
          'https://app.enhancedvoting.com/results/public/api/elections/RhodeIsland/RI2026StatewidePrimary/data',
        quote: 'RI BOE … DEM Senatorial District Committee District 5 … Irene Senate',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ri-ev-party-committees',
        unit: { state: 'RI', kind: null, name: 'Rhode Island Democratic Party', county: null },
        officeTitle: 'Representative District Committee Member, District 12',
        seat: 'District 12',
        holder: holderName('Jack House'),
        party: 'democratic',
        sourceUrl:
          'https://app.enhancedvoting.com/results/public/api/elections/RhodeIsland/RI2026StatewidePrimary/data',
        quote: 'RI BOE … DEM Representative District Committee District 12 … Jack House',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ri-ev-party-committees',
        unit: { state: 'RI', kind: null, name: 'Cranston Democratic Committee', county: null },
        officeTitle: 'Ward Committee Member, Cranston Ward 1',
        seat: 'Cranston Ward 1',
        holder: holderName('Karen Cranston'),
        party: 'democratic',
        sourceUrl:
          'https://app.enhancedvoting.com/results/public/api/elections/RhodeIsland/RI2026StatewidePrimary/data',
        quote: 'RI BOE … DEM Ward Committee Cranston Ward 1 … Karen Cranston',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ri-ev-party-committees',
        unit: { state: 'RI', kind: null, name: 'Barrington Democratic Committee', county: null },
        officeTitle: 'Municipal Committee Member, Barrington',
        seat: 'Barrington',
        holder: holderName('Leo Barrington'),
        party: 'democratic',
        sourceUrl:
          'https://app.enhancedvoting.com/results/public/api/elections/RhodeIsland/RI2026StatewidePrimary/data',
        quote: 'RI BOE … DEM Town Committee Barrington … Leo Barrington',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'wv-democratic-state-executive-committee',
        unit: { state: 'WV', kind: null, name: 'West Virginia Democratic Party', county: null },
        officeTitle: 'State Executive Committee Member, District 1',
        seat: 'District 1 (Brooke County)',
        holder: holderName('Maria Wheeling'),
        party: 'democratic',
        sourceUrl: 'https://sos.wv.gov/media/511/download?inline',
        quote: 'WV SOS … STATE Brooke 1 … Maria Wheeling',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'wv-democratic-district-executive-committees',
        unit: {
          state: 'WV',
          kind: null,
          name: 'West Virginia Democratic Party',
          county: 'Brooke County',
        },
        officeTitle: 'Senatorial Executive Committee Member, District 1',
        seat: 'Senatorial District 1 — Brooke County',
        holder: holderName('Nathan Brooke'),
        party: 'democratic',
        sourceUrl: 'https://sos.wv.gov/media/519/download?inline',
        quote: 'WV SOS … SENATORIAL Brooke 1 … Nathan Brooke',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'tn-republican-state-executive-committee',
        unit: {
          state: 'TN',
          kind: null,
          name: 'Tennessee Republican Party State Executive Committee',
          county: null,
        },
        officeTitle: 'State Executive Committee Member',
        seat: 'Senate District 1',
        holder: holderName('Owen Bristol'),
        party: 'republican',
        sourceUrl: 'https://tngop.org/state-executive-committee',
        quote: 'TN GOP SEC … District 1 … Owen Bristol',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'nj-democratic-state-committee',
        unit: {
          state: 'NJ',
          kind: null,
          name: 'Hunterdon County Democratic Party',
          county: 'Hunterdon County',
        },
        officeTitle: 'Democratic State Committee Member, Hunterdon County',
        seat: 'Hunterdon County',
        holder: holderName('Paula Hunterdon'),
        party: 'democratic',
        sourceUrl: 'https://www.njdems.org/state-committee-members',
        quote: 'Hunterdon County … State Committee Member … Paula Hunterdon',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'nj-hunterdon-democratic-chairs',
        unit: {
          state: 'NJ',
          kind: null,
          name: 'Hunterdon County Democratic Party',
          county: 'Hunterdon County',
        },
        officeTitle: 'Municipal Chair, Flemington',
        seat: 'Flemington (Municipal Chair)',
        holder: holderName('Quinn Flemington'),
        party: 'democratic',
        sourceUrl: 'https://www.hcdems.com/municipal-chairs',
        quote: 'Hunterdon County Democrats … Flemington … Municipal Chair … Quinn Flemington',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'nh-democratic-officers',
        unit: { state: 'NH', kind: null, name: 'New Hampshire Democratic Party', county: null },
        officeTitle: 'Vice Chair',
        seat: 'Vice Chair',
        holder: holderName('Rachel Concord'),
        party: 'democratic',
        sourceUrl: 'https://nhdp.org/officers-staff/',
        quote: 'NHDP … Vice Chair … Rachel Concord',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'nh-sos-republican-delegates',
        unit: {
          state: 'NH',
          kind: null,
          name: 'Belknap District 1 Republican Party',
          county: 'Belknap County',
        },
        officeTitle: 'State Convention Delegate',
        seat: 'Belknap District 1',
        holder: holderName('Sam Laconia'),
        party: 'republican',
        sourceUrl:
          'https://mm.nh.gov/files/uploads/sos/docs/winners-republican-delegates-with-write-ins-2026.pdf',
        quote: 'NH SOS … Belknap District 1 … Sam Laconia … REP',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'nh-sos-republican-delegates',
        unit: {
          state: 'NH',
          kind: null,
          name: 'Belknap District 8 Republican Party',
          county: 'Belknap County',
        },
        officeTitle: 'State Convention Delegate',
        seat: 'Belknap District 8',
        holder: holderName('Tara Belmont'),
        party: 'republican',
        sourceUrl:
          'https://mm.nh.gov/files/uploads/sos/docs/winners-republican-delegates-with-write-ins-2026.pdf',
        quote: 'NH SOS … Belknap District 8 … Tara Belmont … REP',
        readOn: TODAY,
      }),
    ];

    const holders = rawRows
      .map((r) => directoryHolderOf(r))
      .filter((h): h is NonNullable<typeof h> => h !== null);
    expect(holders).toHaveLength(rawRows.length);

    const placed = placeDirectoryRows({
      rows: holders,
      units,
      offices,
      records,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['tx-dem-sdec-sd14', 'Alice Austin'],
      ['tx-dem-sdec-statewide', 'Bob Tyler'],
      ['tx-dem-sdec-statewide', 'Clara Houston'],
      ['ma-dem-sc-first-middlesex', 'David Lowell'],
      ['ma-rep-chair', 'Elena Beacon'],
      ['ma-rep-sc-second-suffolk', 'Frank Dorchester'],
      ['ia-dem-scc-statewide', 'Grace Desmoines'],
      ['ri-dem-sc-statewide', 'Henry Providence'],
      ['ri-dem-sldu-5-member', 'Irene Senate'],
      ['ri-dem-rep-dist-12', 'Jack House'],
      ['ri-cranston-w01-dem-member', 'Karen Cranston'],
      ['ri-barrington-dem-member', 'Leo Barrington'],
      ['wv-dem-sec-sd1', 'Maria Wheeling'],
      ['wv-dem-sldu-1-member', 'Nathan Brooke'],
      ['tn-rep-sec-sd1', 'Owen Bristol'],
      ['nj-hunterdon-dem-sc', 'Paula Hunterdon'],
      ['nj-flemington-dem-chair', 'Quinn Flemington'],
      ['nh-dem-officers', 'Rachel Concord'],
      ['nh-belknap-1-rep-delegate', 'Sam Laconia'],
      ['nh-belknap-8-rep-delegate', 'Tara Belmont'],
    ]);
    // Public offices received ZERO party holdings.
    expect(placed.holdings.some((h) => h.officeKey === 'tx-state-senator-district-14')).toBe(false);
    expect(placed.holdings.some((h) => h.officeKey === 'nh-state-rep-belknap-1')).toBe(false);
  });

  it('seats >45 members on unsized state executive/central committee and Cook County ward/township committeeperson bodies', () => {
    const sdecSlug = 'tx-texas-democratic-party-state-executive-committee-member';
    const cookSlug = 'il-cook-county-democratic-party-ward-or-township-committeeperson';
    const makeHolding = (officeKey: string, directory: string, idx: number) => ({
      kind: 'directory' as const,
      directory,
      officeKey,
      name: `Member${String(idx)} Sample${String(idx)}`,
      first: `Member${String(idx)}`,
      middle: null,
      last: `Sample${String(idx)}`,
      suffix: null,
      seatLabel: `District ${String(idx)}`,
      since: null,
      termEnd: null,
      website: null,
      proof: {
        source_url: 'https://www.texasdemocrats.org/governing-board',
        quote: `Member${String(idx)} Sample${String(idx)}`,
        confidence: 'medium' as const,
        checked_at: CHECKED_AT,
      },
      sinceProof: null,
      termEndProof: null,
    });

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        ...Array.from({ length: 121 }, (_, i) =>
          makeHolding(sdecSlug, 'tx-democratic-state-executive-committee', i + 1),
        ),
        ...Array.from({ length: 80 }, (_, i) =>
          makeHolding(cookSlug, 'il-cook-democratic-committeepersons', i + 1),
        ),
      ],
      seats: new Map([
        [sdecSlug, 1],
        [cookSlug, 1],
      ]),
      placeholderBodies: new Set([sdecSlug, cookSlug]),
      placeholderPartyBodies: new Set([sdecSlug, cookSlug]),
      derived: [],
    });

    expect(merged.officeholders.filter((h) => h.office_key === sdecSlug)).toHaveLength(121);
    expect(merged.officeholders.filter((h) => h.office_key === cookSlug)).toHaveLength(80);
  });

  it('places AL, CT, and WV state, county, and legislative-district party committee rows onto party units with zero public-office collisions', () => {
    const units: BJurisdiction[] = [
      // Public jurisdictions — party committee posts must NEVER land here.
      makeUnit('state:AL', 'state', 'Alabama', 'AL'),
      makeUnit('state:CT', 'state', 'Connecticut', 'CT'),
      makeUnit('state:WV', 'state', 'West Virginia', 'WV'),
      makeUnit('census:540010', 'county', 'Barbour County', 'WV'),
      // AL county & state party units.
      makeUnit('party:AL:01001:republican', 'party', 'Autauga County Republican Party', 'AL'),
      makeUnit('party:AL:01073:republican', 'party', 'Jefferson County Republican Party', 'AL'),
      makeUnit('party:AL:state:democratic', 'party', 'Alabama Democratic Party', 'AL'),
      // CT state party units.
      makeUnit('party:CT:state:republican', 'party', 'Connecticut Republican Party', 'CT'),
      makeUnit('party:CT:state:democratic', 'party', 'Connecticut Democratic Party', 'CT'),
      // WV county, state, and standalone SLDU party units.
      makeUnit('party:WV:54001:democratic', 'party', 'Barbour County Democratic Party', 'WV'),
      makeUnit('party:WV:state:democratic', 'party', 'West Virginia Democratic Party', 'WV'),
      makeUnit(
        'party:WV:sldu:54001:democratic',
        'party',
        'West Virginia State Senate District 1 Democratic Senatorial Executive Committee',
        'WV',
      ),
    ];

    const offices: BodyOffice[] = [
      // Public offices that must remain untouched.
      {
        slug: 'al-state-rep-dist-1',
        jurisdictionKey: 'state:AL',
        officeTypeId: 'state-house',
        seats: 1,
        label: 'District 1',
      },
      {
        slug: 'ct-state-senator-dist-1',
        jurisdictionKey: 'state:CT',
        officeTypeId: 'state-senator',
        seats: 1,
        label: 'District 1',
      },
      {
        slug: 'wv-barbour-county-commission',
        jurisdictionKey: 'census:540010',
        officeTypeId: 'county-board',
        seats: 3,
        label: null,
      },
      // AL party offices.
      {
        slug: 'al-autauga-rep-cec',
        jurisdictionKey: 'party:AL:01001:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'al-autauga-rep-sec',
        jurisdictionKey: 'party:AL:01001:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'al-jefferson-rep-cec',
        jurisdictionKey: 'party:AL:01073:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'al-jefferson-rep-sec',
        jurisdictionKey: 'party:AL:01073:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'al-dem-sec-hd1',
        jurisdictionKey: 'party:AL:state:democratic',
        officeTypeId: 'party-committee',
        seats: 2,
        label: null,
      },
      // CT party offices.
      {
        slug: 'ct-rep-chair',
        jurisdictionKey: 'party:CT:state:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ct-rep-scc-statewide',
        jurisdictionKey: 'party:CT:state:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ct-rep-scc-sd1',
        jurisdictionKey: 'party:CT:state:republican',
        officeTypeId: 'party-committee',
        seats: 2,
        label: null,
      },
      {
        slug: 'ct-dem-chair',
        jurisdictionKey: 'party:CT:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ct-dem-scc-sd36',
        jurisdictionKey: 'party:CT:state:democratic',
        officeTypeId: 'party-committee',
        seats: 2,
        label: null,
      },
      // WV party offices.
      {
        slug: 'wv-barbour-dem-cec',
        jurisdictionKey: 'party:WV:54001:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'wv-barbour-dem-sec',
        jurisdictionKey: 'party:WV:54001:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'wv-dem-sec-sd3',
        jurisdictionKey: 'party:WV:state:democratic',
        officeTypeId: 'party-committee',
        seats: 4,
        label: null,
      },
      {
        slug: 'wv-dem-cong',
        jurisdictionKey: 'party:WV:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'wv-dem-del-46',
        jurisdictionKey: 'party:WV:state:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'wv-dem-sldu-1-member',
        jurisdictionKey: 'party:WV:sldu:54001:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
    ];

    const records = new Map<
      string,
      {
        readonly title: string;
        readonly placeholder: boolean;
        readonly district_key: string;
        readonly partisan: boolean;
      }
    >([
      [
        'al-state-rep-dist-1',
        {
          title: 'Alabama State Representative, District 1',
          placeholder: false,
          district_key: 'tiger:sldl:01001',
          partisan: true,
        },
      ],
      [
        'ct-state-senator-dist-1',
        {
          title: 'Connecticut State Senator, District 1',
          placeholder: false,
          district_key: 'tiger:sldu:09001',
          partisan: true,
        },
      ],
      [
        'wv-barbour-county-commission',
        {
          title: 'Barbour County Commission',
          placeholder: false,
          district_key: 'tiger:county:54001',
          partisan: true,
        },
      ],
      [
        'al-autauga-rep-cec',
        {
          title: 'Autauga County Republican Party Executive Committee Member',
          placeholder: true,
          district_key: 'county_approx:party:AL:01001:republican',
          partisan: true,
        },
      ],
      [
        'al-autauga-rep-sec',
        {
          title: 'Autauga County Republican Party State Executive Committee Member',
          placeholder: true,
          district_key: 'county_approx:party:AL:01001:republican',
          partisan: true,
        },
      ],
      [
        'al-jefferson-rep-cec',
        {
          title: 'Jefferson County Republican Party Executive Committee Member',
          placeholder: true,
          district_key: 'county_approx:party:AL:01073:republican',
          partisan: true,
        },
      ],
      [
        'al-jefferson-rep-sec',
        {
          title: 'Jefferson County Republican Party State Executive Committee Member',
          placeholder: true,
          district_key: 'county_approx:party:AL:01073:republican',
          partisan: true,
        },
      ],
      [
        'al-dem-sec-hd1',
        {
          title:
            'Alabama Democratic Party State Executive Committee Member, State House District 1',
          placeholder: false,
          district_key: 'parent_fallback:party:AL:state:democratic:sldl:01001',
          partisan: true,
        },
      ],
      [
        'ct-rep-chair',
        {
          title: 'Connecticut Republican Party Chair',
          placeholder: true,
          district_key: 'parent_fallback:party:CT:state:republican:all',
          partisan: true,
        },
      ],
      [
        'ct-rep-scc-statewide',
        {
          title: 'Connecticut Republican Party State Central Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:CT:state:republican:all',
          partisan: true,
        },
      ],
      [
        'ct-rep-scc-sd1',
        {
          title:
            'Connecticut Republican Party State Central Committee Member, State Senate District 1',
          placeholder: false,
          district_key: 'parent_fallback:party:CT:state:republican:sldu:09001',
          partisan: true,
        },
      ],
      [
        'ct-dem-chair',
        {
          title: 'Connecticut Democratic Party Chair',
          placeholder: true,
          district_key: 'parent_fallback:party:CT:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'ct-dem-scc-sd36',
        {
          title:
            'Connecticut Democratic Party State Central Committee Member, State Senate District 36',
          placeholder: false,
          district_key: 'parent_fallback:party:CT:state:democratic:sldu:09036',
          partisan: true,
        },
      ],
      [
        'wv-barbour-dem-cec',
        {
          title: 'Barbour County Democratic Party Executive Committee Member',
          placeholder: true,
          district_key: 'county_approx:party:WV:54001:democratic',
          partisan: true,
        },
      ],
      [
        'wv-barbour-dem-sec',
        {
          title: 'Barbour County Democratic Party State Executive Committee Member',
          placeholder: true,
          district_key: 'county_approx:party:WV:54001:democratic',
          partisan: true,
        },
      ],
      [
        'wv-dem-sec-sd3',
        {
          title:
            'West Virginia Democratic Party State Executive Committee Member, State Senate District 3',
          placeholder: false,
          district_key: 'parent_fallback:party:WV:state:democratic:sldu:54003',
          partisan: true,
        },
      ],
      [
        'wv-dem-cong',
        {
          title: 'West Virginia Democratic Party Congressional Executive Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:WV:state:democratic:all',
          partisan: true,
        },
      ],
      [
        'wv-dem-del-46',
        {
          title:
            'West Virginia Democratic Party Delegate Executive Committee Member, State House District 46',
          placeholder: true,
          district_key: 'parent_fallback:party:WV:state:democratic:sldl:54046',
          partisan: true,
        },
      ],
      [
        'wv-dem-sldu-1-member',
        {
          title:
            'West Virginia State Senate District 1 Democratic Senatorial Executive Committee Member',
          placeholder: true,
          district_key: 'parent_fallback:party:WV:sldu:54001:democratic:all',
          partisan: true,
        },
      ],
    ]);

    const rawRows = [
      directoryRow({
        directory: 'al-republican-state-executive-committee',
        unit: {
          state: 'AL',
          kind: null,
          name: 'Autauga County Republican Party',
          county: 'Autauga County',
        },
        officeTitle: 'State Executive Committee Member',
        seat: 'Place 1',
        holder: holderName('Alice Autauga'),
        party: 'republican',
        sourceUrl: 'https://algop.org/qualified-2026-sec-candidates/',
        quote: 'Alabama Republican Party … Autauga County, Place 1 … Alice Autauga (unopposed)',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'al-republican-state-executive-committee',
        unit: {
          state: 'AL',
          kind: null,
          name: 'Jefferson County Republican Party',
          county: 'Jefferson County',
        },
        officeTitle: 'State Executive Committee Member',
        seat: 'District 3, Place 1',
        holder: holderName('Bob Birmingham'),
        party: 'republican',
        sourceUrl:
          'https://www.sos.alabama.gov/sites/default/files/election-data/2026-07/2026_Primary_Election.zip',
        quote:
          'Alabama Secretary of State 2026 Primary … Jefferson County, District 3, Place 1 … Bob Birmingham',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'al-democratic-state-executive-committee',
        unit: { state: 'AL', kind: null, name: 'Alabama Democratic Party', county: null },
        officeTitle: 'State Executive Committee Member, House District 1',
        seat: 'House District 1 (Female)',
        holder: holderName('Carol Florence'),
        party: 'democratic',
        sourceUrl:
          'https://www.sos.alabama.gov/sites/default/files/election-2026/2026%20Democratic%20Primary%20Election%20Results.xlsx',
        quote:
          'Alabama Secretary of State 2026 Democratic Primary … SDEC District 1 Female … Carol Florence',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ct-republican-state-central-committee',
        unit: { state: 'CT', kind: null, name: 'Connecticut Republican Party', county: null },
        officeTitle: 'State Party Chair',
        seat: 'Chair',
        holder: holderName('David Chair'),
        party: 'republican',
        sourceUrl: 'https://ct.gop/about-your-party/party-officers/',
        quote: 'Connecticut Republican Party … State Party Chair … David Chair',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ct-republican-state-central-committee',
        unit: { state: 'CT', kind: null, name: 'Connecticut Republican Party', county: null },
        officeTitle: 'Vice Chair',
        seat: 'Vice Chair',
        holder: holderName('Elena Vice'),
        party: 'republican',
        sourceUrl: 'https://ct.gop/about-your-party/party-officers/',
        quote: 'Connecticut Republican Party … Vice Chair … Elena Vice',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ct-republican-state-central-committee',
        unit: { state: 'CT', kind: null, name: 'Connecticut Republican Party', county: null },
        officeTitle: 'State Central Committee Member, Senate District 1',
        seat: 'Senate District 1',
        holder: holderName('Frank Hartford'),
        party: 'republican',
        sourceUrl: 'https://ct.gop/about-your-party/party-officers/',
        quote: 'Connecticut Republican State Central Committee … District 1 … Frank Hartford',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ct-democratic-state-central-committee',
        unit: { state: 'CT', kind: null, name: 'Connecticut Democratic Party', county: null },
        officeTitle: 'State Party Chair',
        seat: 'Chair',
        holder: holderName('Grace Danbury'),
        party: 'democratic',
        sourceUrl: 'https://www.ctdems.org/dscc',
        quote: 'Connecticut Democratic Party … State Party Chair … Grace Danbury',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ct-democratic-state-central-committee',
        unit: { state: 'CT', kind: null, name: 'Connecticut Democratic Party', county: null },
        officeTitle: 'State Central Committee Member, Senate District 36',
        seat: 'Senate District 36',
        holder: holderName('Henry Greenwich'),
        party: 'democratic',
        sourceUrl: 'https://www.ctdems.org/dscc',
        quote: 'Connecticut Democratic State Central Committee … District 36 … Henry Greenwich',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'wv-democratic-county-executive-committees',
        unit: {
          state: 'WV',
          kind: null,
          name: 'Barbour County Democratic Party',
          county: 'Barbour County',
        },
        officeTitle: 'County Executive Committee Member, North',
        seat: 'North',
        holder: holderName('Irene Philippi'),
        party: 'democratic',
        termStart: '2026-07-01',
        termEnd: '2030-06-30',
        sourceUrl: 'https://sos.wv.gov/media/517/download?inline',
        quote: 'West Virginia Secretary of State … COUNTY Barbour NORTH … Irene Philippi',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'wv-democratic-state-executive-committee',
        unit: { state: 'WV', kind: null, name: 'West Virginia Democratic Party', county: null },
        officeTitle: 'State Executive Committee Member, District 3',
        seat: 'District 3',
        holder: holderName('Jack Parkersburg'),
        party: 'democratic',
        termStart: '2026-07-01',
        termEnd: '2030-06-30',
        sourceUrl: 'https://sos.wv.gov/media/511/download?inline',
        quote: 'West Virginia Secretary of State … STATE 3 … Jack Parkersburg',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'wv-democratic-district-executive-committees',
        unit: {
          state: 'WV',
          kind: null,
          name: 'West Virginia Democratic Party',
          county: 'Berkeley County',
        },
        officeTitle: 'Congressional Executive Committee Member, District 2',
        seat: 'Congressional District 2 — Berkeley County',
        holder: holderName('Karen Martinsburg'),
        party: 'democratic',
        termStart: '2026-07-01',
        termEnd: '2030-06-30',
        sourceUrl: 'https://sos.wv.gov/media/515/download?inline',
        quote: 'West Virginia Secretary of State … CONGRESSIONAL Berkeley 2 … Karen Martinsburg',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'wv-democratic-district-executive-committees',
        unit: {
          state: 'WV',
          kind: null,
          name: 'West Virginia Democratic Party',
          county: 'Greenbrier County',
        },
        officeTitle: 'Delegate Executive Committee Member, District 46',
        seat: 'Delegate District 46 — Greenbrier County',
        holder: holderName('Liam Lewisburg'),
        party: 'democratic',
        termStart: '2026-07-01',
        termEnd: '2030-06-30',
        sourceUrl: 'https://sos.wv.gov/media/518/download?inline',
        quote: 'West Virginia Secretary of State … DELEGATE Greenbrier 46 … Liam Lewisburg',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'wv-democratic-district-executive-committees',
        unit: {
          state: 'WV',
          kind: null,
          name: 'West Virginia Democratic Party',
          county: 'Ohio County',
        },
        officeTitle: 'Senatorial Executive Committee Member, District 1',
        seat: 'Senatorial District 1 — Ohio County',
        holder: holderName('Mona Wheeling'),
        party: 'democratic',
        termStart: '2026-07-01',
        termEnd: '2030-06-30',
        sourceUrl: 'https://sos.wv.gov/media/519/download?inline',
        quote: 'West Virginia Secretary of State … SENATORIAL Ohio 1 … Mona Wheeling',
        readOn: TODAY,
      }),
    ];

    const holders = rawRows
      .map((r) => directoryHolderOf(r))
      .filter((h): h is NonNullable<typeof h> => h !== null);
    expect(holders).toHaveLength(rawRows.length);

    const placed = placeDirectoryRows({
      rows: holders,
      units,
      offices,
      records,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['al-autauga-rep-sec', 'Alice Autauga'],
      ['al-jefferson-rep-sec', 'Bob Birmingham'],
      ['al-dem-sec-hd1', 'Carol Florence'],
      ['ct-rep-chair', 'David Chair'],
      ['ct-rep-scc-statewide', 'Elena Vice'],
      ['ct-rep-scc-sd1', 'Frank Hartford'],
      ['ct-dem-chair', 'Grace Danbury'],
      ['ct-dem-scc-sd36', 'Henry Greenwich'],
      ['wv-barbour-dem-cec', 'Irene Philippi'],
      ['wv-dem-sec-sd3', 'Jack Parkersburg'],
      ['wv-dem-cong', 'Karen Martinsburg'],
      ['wv-dem-del-46', 'Liam Lewisburg'],
      ['wv-dem-sldu-1-member', 'Mona Wheeling'],
    ]);
    // Public offices received ZERO party holdings.
    expect(placed.holdings.some((h) => h.officeKey === 'al-state-rep-dist-1')).toBe(false);
    expect(placed.holdings.some((h) => h.officeKey === 'ct-state-senator-dist-1')).toBe(false);
    expect(placed.holdings.some((h) => h.officeKey === 'wv-barbour-county-commission')).toBe(false);
  });
});
