import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { filterContactPoints } from '../contacts/filter.ts';
import type { ContactFilterEdition } from '../contacts/filter.ts';
import {
  NcesSchoolContactLayoutError,
  matchNcesSchoolContacts,
  readNcesSchoolContactRows,
} from './nces-school-contacts.ts';
import type { NcesCensusSchoolUnit } from './nces-school-contacts.ts';

const CHECKED_AT = '2026-12-25';

const SAMPLE_CSV = [
  'LEAID,ST,LEA_NAME,PHONE,MSTREET1,MCITY,MSTATE,MZIP,LSTREET1,LCITY,LSTATE,LZIP,SY_STATUS,UPDATED_STATUS',
  '3704720,NC,Wake County Schools,(919) 555-3101,PO Box 28041,Raleigh,NC,27611,5625 Dillard Dr,Cary,NC,27518,1,1',
  '5307710,WA,Seattle Public Schools,206-555-3102,PO Box 34165,Seattle,WA,98124,2445 3rd Ave S,Seattle,WA,98134,1,1',
  '3700001,NC,Closed School District,919-555-3199,PO Box 10,Raleigh,NC,27601,100 Main St,Raleigh,NC,27601,2,2',
  '3700002,NC,Missing Phone District,-1,412 Elm St,Raleigh,NC,27601,412 Elm St,Raleigh,NC,27601,1,1',
  '3700003,NC,Juvenile Court District,919-555-3188,PO Box 55,Raleigh,NC,27601,,,NC,,1,1',
  '3700004,NC,Home Residence School District,919-555-3177,PO Box 66,Raleigh,NC,27601,,,NC,,1,1',
].join('\n');

const SCHOOL_UNITS: readonly NcesCensusSchoolUnit[] = [
  {
    pid6: '345001',
    leaid: '3704720',
    unit_name: 'Wake County Public School System',
    state: 'NC',
    website: 'https://www.wcpss.net/',
  },
  {
    pid6: '485002',
    leaid: '5307710',
    unit_name: 'Seattle School District 1',
    state: 'WA',
    website: 'https://www.seattleschools.org/',
  },
  {
    pid6: '345003',
    leaid: '3700002',
    unit_name: 'Elm School District',
    state: 'NC',
    website: 'https://elmschools.example.org/',
  },
  {
    pid6: '345004',
    leaid: '3700003',
    unit_name: 'Juvenile Judge District',
    state: 'NC',
    website: null,
  },
  {
    pid6: '345005',
    leaid: '3700004',
    unit_name: 'Residence School District',
    state: 'NC',
    website: null,
  },
];

describe('nces-school-contacts', () => {
  it('throws layout error when required columns are missing', async () => {
    const badCsv = 'LEAID,ST,LEA_NAME\n3704720,NC,Wake County Schools\n';
    await expect(readNcesSchoolContactRows(Readable.from([badCsv]))).rejects.toThrow(
      NcesSchoolContactLayoutError,
    );
  });

  it('streams operational NCES LEAs, joins strictly by LEAID, refuses private/withheld/bare streets, and passes live contactPointSet', async () => {
    const rows = await readNcesSchoolContactRows(Readable.from([SAMPLE_CSV]));
    // Closed district (SY_STATUS=2) skipped at parse.
    expect(rows).toHaveLength(5);

    const result = matchNcesSchoolContacts(rows, SCHOOL_UNITS, { checkedAt: CHECKED_AT });
    expect(result.matchedDistricts).toBe(5);
    expect(result.refusedByReason['missing_phone']).toBe(1);
    expect(result.refusedByReason['no_public_building']).toBe(1);
    expect(result.refusedByReason['office_withheld']).toBe(1);
    expect(result.refusedByReason['home_line']).toBe(1);

    // Wake and Seattle each emit 1 phone + 1 PO Box mailing address = 4 valid contacts.
    expect(result.contacts).toHaveLength(4);
    expect(result.phoneObservations).toHaveLength(2);

    const edition: ContactFilterEdition = {
      today: CHECKED_AT,
      jurisdictions: [
        ...SCHOOL_UNITS.map((u) => ({
          source_key: `census:${u.pid6}`,
          name: u.unit_name,
          kind: 'school_district' as const,
          state: u.state ?? 'US',
          parent_key: null,
          website: u.website ?? null,
        })),
        {
          source_key: 'census:340001',
          name: 'Raleigh city',
          kind: 'city',
          state: 'NC',
          parent_key: null,
          website: 'https://raleighnc.gov/',
        },
        {
          source_key: 'census:480001',
          name: 'Seattle city',
          kind: 'city',
          state: 'WA',
          parent_key: null,
          website: 'https://seattle.gov/',
        },
      ],
      offices: [],
      people: [],
      officeholders: [],
      results: [],
      electorContests: [],
    };
    const filtered = filterContactPoints(result.contacts, edition);
    expect(filtered.refusedByReason).toEqual({});
    expect(filtered.refusedCount).toBe(0);
    expect(filtered.kept).toHaveLength(result.contacts.length);
  });
});
