import { describe, expect, it } from 'vitest';
import { deskRefusal, onlyRegistersVoters } from './fvap-desks.ts';

describe('the name of a desk of the directory', () => {
  it('says that it only registers voters, or serves those who vote early', () => {
    for (const name of [
      'Alder County Board of Registrars',
      'Alder County Voter Registration Office',
      'Alder County Chief Deputy Registrar',
      'Alder County Absentee Office',
      'Alder County Absentee Elections Manager',
      'Alder County Early Voting Clerk - FPCA Submission',
      'Alder County Voter Registrar',
      'Alder Registrar of Voters',
      'Alder County Recorder',
    ]) {
      expect(onlyRegistersVoters(name), name).toBe(true);
      expect(deskRefusal({ state: 'GA', office_name: name }), name).toBe('registration_desk');
    }
  });

  it('joins both, or says nothing of it', () => {
    for (const name of [
      'Alder County Board of Elections and Voter Registration',
      'Alder County Elections and Registrar',
      'Alder County Clerk and Recorder',
      'Alder County Clerk, Registrar of Voters',
      'Alder County Circuit Court Clerk',
      'Alder County Probate/AEM',
      'Alder County Courthouse',
      'Alder',
    ]) {
      expect(onlyRegistersVoters(name), name).toBe(false);
    }
  });

  it('is measured by the filing rule where that names the desk', () => {
    const refusal = (state: string, office_name: string) => deskRefusal({ state, office_name });
    expect(refusal('VA', 'Alder General Registrar')).toBeNull();
    expect(refusal('SC', 'Alder Board of Voter Registration')).toBeNull();
    expect(refusal('MS', 'Alder County Registrar')).toBeNull();
    expect(refusal('CA', 'Alder Registrar of Voters')).toBeNull();
    expect(refusal('CA', 'Alder County Election Division')).toBeNull();
    expect(refusal('NV', 'Alder County Registrar of Voters')).toBeNull();
    expect(refusal('NJ', 'Alder County Clerk - FPCA')).toBeNull();
    expect(refusal('NJ', 'Alder County Board of Elections - FWAB')).toBe('other_desk');
    expect(refusal('LA', 'Alder Parish Registrar of Voters')).toBe('registration_desk');
    expect(refusal('AL', 'Alder County Circuit Clerk')).toBe('other_desk');
    expect(refusal('AL', 'Alder County Judge of Probate')).toBeNull();
  });
});
