import { describe, expect, it } from 'vitest';
import {
  inIraRecorderTitle,
  ksKrodaRegisterTitle,
  meMccaOfficerTitle,
  msMschcaClerkTitle,
  neNecaaAttorneyTitle,
  neNsaSheriffTitle,
  njCoanjOfficerTitle,
} from './officer-titles.ts';

describe('county row-officer title mappers', () => {
  it('maps New Jersey COANJ officers including Registrar of Deeds spelling', () => {
    expect(njCoanjOfficerTitle('Fixture County', 'Sheriff')).toBe('Fixture County Sheriff');
    expect(njCoanjOfficerTitle('Fixture', 'Surrogate')).toBe('Fixture County Surrogate');
    expect(njCoanjOfficerTitle('Fixture County', 'Register of Deeds and Mortgages')).toBe(
      'Fixture County Registrar of Deeds',
    );
    expect(njCoanjOfficerTitle('Fixture County', 'Treasurer')).toBeNull();
    expect(njCoanjOfficerTitle('   ', 'Sheriff')).toBeNull();
  });

  it('maps Kansas, Indiana, Mississippi, and Nebraska county row officers', () => {
    expect(ksKrodaRegisterTitle('Fixture County', 'Register of Deeds')).toBe(
      'Fixture County Register of Deeds',
    );
    expect(ksKrodaRegisterTitle('Fixture County', 'Sheriff')).toBeNull();

    expect(inIraRecorderTitle('Fixture County', 'County Recorder')).toBe('Fixture County Recorder');
    expect(inIraRecorderTitle('Fixture', 'Recorder')).toBe('Fixture County Recorder');
    expect(inIraRecorderTitle('Fixture County', 'Clerk')).toBeNull();

    expect(msMschcaClerkTitle('Fixture County', 'Chancery Clerk')).toBe(
      'Fixture County Chancery Clerk',
    );
    expect(msMschcaClerkTitle('Fixture County', 'Circuit Clerk')).toBeNull();

    expect(neNecaaAttorneyTitle('Fixture County', 'County Attorney')).toBe(
      'Fixture County Attorney',
    );
    expect(neNecaaAttorneyTitle('Fixture County', 'Sheriff')).toBeNull();

    expect(neNsaSheriffTitle('Fixture County', 'Sheriff')).toBe('Fixture County Sheriff');
    expect(neNsaSheriffTitle('Fixture', 'County Sheriff')).toBe('Fixture County Sheriff');
    expect(neNsaSheriffTitle('Fixture County', 'Treasurer')).toBeNull();
  });

  it('maps Maine MCCA non-commissioner officers including Northern/Southern registry seats while rejecting District Attorney', () => {
    expect(meMccaOfficerTitle('Fixture County', 'Sheriff', null)).toBe('Fixture County Sheriff');
    expect(meMccaOfficerTitle('Fixture County', 'County Treasurer', null)).toBe(
      'Fixture County Treasurer',
    );
    expect(meMccaOfficerTitle('Fixture County', 'Register of Probate', null)).toBe(
      'Fixture County Register of Probate',
    );
    expect(meMccaOfficerTitle('Fixture County', 'Judge of Probate', null)).toBe(
      'Fixture County Judge of Probate',
    );
    expect(meMccaOfficerTitle('Fixture County', 'Register of Deeds', null)).toBe(
      'Fixture County Register of Deeds',
    );
    expect(meMccaOfficerTitle('Fixture County', 'Register of Deeds', 'North')).toBe(
      'Fixture County Register of Deeds, Northern District',
    );
    expect(meMccaOfficerTitle('Fixture County', 'Register of Deeds', 'South')).toBe(
      'Fixture County Register of Deeds, Southern District',
    );
    expect(meMccaOfficerTitle('Fixture County', 'District Attorney', null)).toBeNull();
    expect(meMccaOfficerTitle('Androscoggin County', 'District Attorney', null)).toBeNull();
    expect(meMccaOfficerTitle('York County', 'District Attorney', null)).toBe(
      'District Attorney, Prosecutorial District 1',
    );
    expect(meMccaOfficerTitle('Cumberland County', 'District Attorney', null)).toBe(
      'District Attorney, Prosecutorial District 2',
    );
    expect(meMccaOfficerTitle('Oxford County', 'District Attorney', null)).toBe(
      'District Attorney, Prosecutorial District 3',
    );
    expect(meMccaOfficerTitle('Kennebec County', 'District Attorney', null)).toBe(
      'District Attorney, Prosecutorial District 4',
    );
    expect(meMccaOfficerTitle('Penobscot County', 'District Attorney', null)).toBe(
      'District Attorney, Prosecutorial District 5',
    );
    expect(meMccaOfficerTitle('Sagadahoc County', 'District Attorney', null)).toBe(
      'District Attorney, Prosecutorial District 6',
    );
    expect(meMccaOfficerTitle('Hancock County', 'District Attorney', null)).toBe(
      'District Attorney, Prosecutorial District 7',
    );
    expect(meMccaOfficerTitle('Aroostook County', 'District Attorney', null)).toBe(
      'District Attorney, Prosecutorial District 8',
    );
    expect(meMccaOfficerTitle('Fixture County', 'County Commissioner', 'District 1')).toBeNull();
    expect(meMccaOfficerTitle('Fixture County', 'Sheriff', 'District 1')).toBeNull();
  });
});
