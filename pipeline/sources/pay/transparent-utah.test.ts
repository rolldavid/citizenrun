import { describe, expect, it } from 'vitest';
import {
  TRANSPARENT_UTAH_LICENSE,
  TRANSPARENT_UTAH_URL,
  TransparentUtahHeaderError,
  classifyUtahElectedOffice,
  parseTransparentUtahCsv,
  parseTransparentUtahJson,
  toUtahRegisterRecords,
} from './transparent-utah.ts';

describe('classifyUtahElectedOffice', () => {
  it('accepts all 12 elected local office categories', () => {
    expect(classifyUtahElectedOffice('Mayor', 'city')).toBe('mayor');
    expect(classifyUtahElectedOffice('Council Member', 'city')).toBe('council_member');
    expect(classifyUtahElectedOffice('City Councilmember', 'city')).toBe('council_member');
    expect(classifyUtahElectedOffice('County Commissioner', 'county')).toBe('county_commissioner');
    expect(classifyUtahElectedOffice('County Sheriff', 'county')).toBe('sheriff');
    expect(classifyUtahElectedOffice('Sheriff', 'county')).toBe('sheriff');
    expect(classifyUtahElectedOffice('County Clerk', 'county')).toBe('clerk');
    expect(classifyUtahElectedOffice('Clerk/Auditor', 'county')).toBe('clerk');
    expect(classifyUtahElectedOffice('County Auditor', 'county')).toBe('auditor');
    expect(classifyUtahElectedOffice('County Treasurer', 'county')).toBe('treasurer');
    expect(classifyUtahElectedOffice('County Assessor', 'county')).toBe('assessor');
    expect(classifyUtahElectedOffice('County Recorder', 'county')).toBe('recorder');
    expect(classifyUtahElectedOffice('County Attorney', 'county')).toBe('attorney');
    expect(classifyUtahElectedOffice('District Attorney', 'county')).toBe('attorney');
    expect(classifyUtahElectedOffice('County Surveyor', 'county')).toBe('surveyor');
    expect(classifyUtahElectedOffice('School Board Member', 'school_district')).toBe(
      'school_board',
    );
    expect(classifyUtahElectedOffice('Board of Education', 'school_district')).toBe('school_board');
  });

  it('strictly rejects appointed staff, deputies, managers, and clerical roles', () => {
    const rejected = [
      ['Deputy Sheriff', 'county'],
      ['Undersheriff', 'county'],
      ['Deputy County Attorney', 'county'],
      ['Assistant Attorney', 'county'],
      ['City Attorney', 'city'],
      ['City Manager', 'city'],
      ['County Manager', 'county'],
      ['City Recorder', 'city'],
      ['Deputy Clerk', 'county'],
      ['Accounting Clerk', 'city'],
      ['Utility Billing Clerk', 'city'],
      ['Court Clerk', 'county'],
      ['Internal Auditor', 'county'],
      ['Deputy Treasurer', 'county'],
      ['Deputy Assessor', 'county'],
      ['Real Property Appraiser', 'county'],
      ['Land Surveyor', 'county'],
      ['Chief of Staff to Mayor', 'city'],
      ['Deputy Mayor', 'city'],
      ['Council Staff Analyst', 'city'],
      ['Superintendent', 'school_district'],
      ['High School Principal', 'school_district'],
      ['Student Board Member', 'school_district'],
      ['Police Chief', 'city'],
      ['Public Works Director', 'city'],
    ] as const;

    for (const [title, kind] of rejected) {
      expect(classifyUtahElectedOffice(title, kind)).toBeNull();
    }
  });
});

describe('parseTransparentUtahCsv', () => {
  it('keeps elected offices, rejects appointed staff, and strips all personal/ID/contact columns', () => {
    const csv = [
      'Fiscal Year,Entity Name,Entity Type,County,Employee ID,Employee Name,Email,Phone,Position Title,Wages,Benefits',
      '2025,Salt Lake City,City,Salt Lake,EMP-1001,Erin Example,erin@slc.gov,801-555-0100,Mayor,$178500.00,$42100.00',
      '2025,Salt Lake City,City,Salt Lake,EMP-1002,Alex Member,alex@slc.gov,801-555-0101,Council Member,$42000.00,$15000.00',
      '2025,Salt Lake City,City,Salt Lake,EMP-1003,Pat Manager,pat@slc.gov,801-555-0102,City Manager,$215000.00,$55000.00',
      '2025,Utah County,County,Utah,EMP-2001,Sam Comm,sam@utahcounty.gov,801-555-0103,County Commissioner,$125000.00,$38000.00',
      '2025,Utah County,County,Utah,EMP-2002,Mike Sheriff,mike@utahcounty.gov,801-555-0104,County Sheriff,$165000.00,$51000.00',
      '2025,Utah County,County,Utah,EMP-2003,Joe Dep,joe@utahcounty.gov,801-555-0105,Deputy Sheriff,$95000.00,$35000.00',
      '2025,Utah County,County,Utah,EMP-2004,Kim Att,kim@utahcounty.gov,801-555-0106,County Attorney,$182000.00,$48000.00',
      '2025,Alpine School District,School District,Utah,EMP-3001,Lee Board,lee@alpine.edu,801-555-0107,School Board Member,$12000.00,$3500.00',
      '2025,Alpine School District,School District,Utah,EMP-3002,Ray Supt,ray@alpine.edu,801-555-0108,Superintendent,$240000.00,$60000.00',
      '2025,Town of Boulder,Town,Garfield,EMP-4001,Unpaid Mayor,,,Mayor,$0.00,$0.00',
      '2025,Davis County,County,Davis,EMP-5001,Leaked Row,,,Mayor contact@davis.gov,$90000.00,$10000.00',
    ].join('\n');

    const result = parseTransparentUtahCsv(csv);

    expect(result.skippedAppointedOrStaff).toBe(3);
    expect(result.skippedZeroOrInvalid).toBe(1);
    expect(result.droppedContact).toBe(1);
    expect(result.records).toHaveLength(6);

    expect(result.records[0]).toMatchObject({
      state: 'UT',
      fiscalYear: 2025,
      entityName: 'Salt Lake City',
      entityKind: 'city',
      county: 'Salt Lake',
      office: 'mayor',
      officeLabel: 'Mayor',
      wagesCents: 17_850_000,
      benefitsCents: 4_210_000,
      totalCompensationCents: 22_060_000,
      license: TRANSPARENT_UTAH_LICENSE,
      sourceUrl: TRANSPARENT_UTAH_URL,
    });
    expect(result.records[0]?.quote).toContain('CC BY 4.0');

    // Zero-PII verification across all output records.
    const serialized = JSON.stringify(result.records);
    for (const forbidden of [
      'EMP-1001',
      'EMP-2001',
      'Erin Example',
      'Alex Member',
      'Sam Comm',
      'Mike Sheriff',
      'erin@slc.gov',
      '801-555-0100',
      'contact@davis.gov',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    const registerRows = toUtahRegisterRecords(result.records);
    expect(registerRows).toHaveLength(6);
    expect(registerRows[0]).toMatchObject({
      year: 2025,
      unit: { name: 'Salt Lake City', county: 'Salt Lake', kind: 'city' },
      position: 'Mayor',
      rate: null,
      paid_cents: 17_850_000,
    });
  });

  it('throws TransparentUtahHeaderError when Position Title is missing', () => {
    expect(() =>
      parseTransparentUtahCsv('Fiscal Year,Entity Name,Wages\n2025,Provo,50000'),
    ).toThrow(TransparentUtahHeaderError);
  });
});

describe('parseTransparentUtahJson', () => {
  it('parses JSON export objects while stripping personal name, ID, and contact properties', () => {
    const jsonRows = [
      {
        fiscal_year: 2025,
        entity_name: 'Cache County',
        entity_type: 'County',
        employee_id: '991234',
        employee_name: 'Private Person',
        email: 'private@cachecounty.gov',
        title: 'County Auditor',
        wages: 112_500,
        benefits: 32_000,
      },
      {
        fiscal_year: 2025,
        entity_name: 'Cache County',
        entity_type: 'County',
        employee_id: '991235',
        employee_name: 'Staff Person',
        title: 'Deputy Auditor',
        wages: 78_000,
        benefits: 25_000,
      },
    ];

    const result = parseTransparentUtahJson(jsonRows);
    expect(result.skippedAppointedOrStaff).toBe(1);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      fiscalYear: 2025,
      entityName: 'Cache County',
      county: 'Cache County',
      office: 'auditor',
      wagesCents: 11_250_000,
      benefitsCents: 3_200_000,
      license: 'CC BY 4.0',
    });

    const serialized = JSON.stringify(result.records);
    expect(serialized).not.toContain('991234');
    expect(serialized).not.toContain('Private Person');
    expect(serialized).not.toContain('private@cachecounty.gov');
  });
});
