import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import * as entry from './index.ts';
import { STATE_MODULES } from './states/index.ts';
import { akCountiesPart } from './states/ak/counties.ts';
import { akCourtsPart } from './states/ak/courts.ts';
import { akMunicipalPart } from './states/ak/municipal.ts';
import { akPartyPart } from './states/ak/party.ts';
import { akSchoolsPart } from './states/ak/schools.ts';
import { akSpecialDistrictsPart } from './states/ak/special-districts.ts';
import { akStatewidePart } from './states/ak/statewide.ts';
import { alCountiesPart } from './states/al/counties.ts';
import { alCourtsPart } from './states/al/courts.ts';
import { alMunicipalPart } from './states/al/municipal.ts';
import { alPartyPart } from './states/al/party.ts';
import { alSchoolsPart } from './states/al/schools.ts';
import { alSpecialDistrictsPart } from './states/al/special-districts.ts';
import { alStatewidePart } from './states/al/statewide.ts';
import { arCountiesPart } from './states/ar/counties.ts';
import { arCourtsPart } from './states/ar/courts.ts';
import { arMunicipalPart } from './states/ar/municipal.ts';
import { arPartyPart } from './states/ar/party.ts';
import { arSchoolsPart } from './states/ar/schools.ts';
import { arSpecialDistrictsPart } from './states/ar/special-districts.ts';
import { arStatewidePart } from './states/ar/statewide.ts';
import { azCountiesPart } from './states/az/counties.ts';
import { azCourtsPart } from './states/az/courts.ts';
import { azMunicipalPart } from './states/az/municipal.ts';
import { azPartyPart } from './states/az/party.ts';
import { azSchoolsPart } from './states/az/schools.ts';
import { azSpecialDistrictsPart } from './states/az/special-districts.ts';
import { azStatewidePart } from './states/az/statewide.ts';
import { coCountiesPart } from './states/co/counties.ts';
import { coCourtsPart } from './states/co/courts.ts';
import { coMunicipalPart } from './states/co/municipal.ts';
import { coPartyPart } from './states/co/party.ts';
import { coSchoolsPart } from './states/co/schools.ts';
import { coSpecialDistrictsPart } from './states/co/special-districts.ts';
import { coStatewidePart } from './states/co/statewide.ts';
import { ctCountiesPart } from './states/ct/counties.ts';
import { ctCourtsPart } from './states/ct/courts.ts';
import { ctMunicipalPart } from './states/ct/municipal.ts';
import { ctPartyPart } from './states/ct/party.ts';
import { ctSchoolsPart } from './states/ct/schools.ts';
import { ctSpecialDistrictsPart } from './states/ct/special-districts.ts';
import { ctStatewidePart } from './states/ct/statewide.ts';
import { deCountiesPart } from './states/de/counties.ts';
import { deCourtsPart } from './states/de/courts.ts';
import { deMunicipalPart } from './states/de/municipal.ts';
import { dePartyPart } from './states/de/party.ts';
import { deSchoolsPart } from './states/de/schools.ts';
import { deSpecialDistrictsPart } from './states/de/special-districts.ts';
import { deStatewidePart } from './states/de/statewide.ts';
import { dcCountiesPart } from './states/dc/counties.ts';
import { dcCourtsPart } from './states/dc/courts.ts';
import { dcMunicipalPart } from './states/dc/municipal.ts';
import { dcPartyPart } from './states/dc/party.ts';
import { dcSchoolsPart } from './states/dc/schools.ts';
import { dcSpecialDistrictsPart } from './states/dc/special-districts.ts';
import { dcStatewidePart } from './states/dc/statewide.ts';
import { flCountiesPart } from './states/fl/counties.ts';
import { flCourtsPart } from './states/fl/courts.ts';
import { flMunicipalPart } from './states/fl/municipal.ts';
import { flPartyPart } from './states/fl/party.ts';
import { flSchoolsPart } from './states/fl/schools.ts';
import { flSpecialDistrictsPart } from './states/fl/special-districts.ts';
import { flStatewidePart } from './states/fl/statewide.ts';
import { gaCountiesPart } from './states/ga/counties.ts';
import { gaCourtsPart } from './states/ga/courts.ts';
import { gaMunicipalPart } from './states/ga/municipal.ts';
import { gaPartyPart } from './states/ga/party.ts';
import { gaSchoolsPart } from './states/ga/schools.ts';
import { gaSpecialDistrictsPart } from './states/ga/special-districts.ts';
import { gaStatewidePart } from './states/ga/statewide.ts';
import { hiCountiesPart } from './states/hi/counties.ts';
import { hiCourtsPart } from './states/hi/courts.ts';
import { hiMunicipalPart } from './states/hi/municipal.ts';
import { hiPartyPart } from './states/hi/party.ts';
import { hiSchoolsPart } from './states/hi/schools.ts';
import { hiSpecialDistrictsPart } from './states/hi/special-districts.ts';
import { hiStatewidePart } from './states/hi/statewide.ts';
import { iaCountiesPart } from './states/ia/counties.ts';
import { iaCourtsPart } from './states/ia/courts.ts';
import { iaMunicipalPart } from './states/ia/municipal.ts';
import { iaPartyPart } from './states/ia/party.ts';
import { iaSchoolsPart } from './states/ia/schools.ts';
import { iaSpecialDistrictsPart } from './states/ia/special-districts.ts';
import { iaStatewidePart } from './states/ia/statewide.ts';
import { idCountiesPart } from './states/id/counties.ts';
import { idCourtsPart } from './states/id/courts.ts';
import { idMunicipalPart } from './states/id/municipal.ts';
import { idPartyPart } from './states/id/party.ts';
import { idSchoolsPart } from './states/id/schools.ts';
import { idSpecialDistrictsPart } from './states/id/special-districts.ts';
import { idStatewidePart } from './states/id/statewide.ts';
import { inCountiesPart } from './states/in/counties.ts';
import { inCourtsPart } from './states/in/courts.ts';
import { inMunicipalPart } from './states/in/municipal.ts';
import { inPartyPart } from './states/in/party.ts';
import { inSchoolsPart } from './states/in/schools.ts';
import { inSpecialDistrictsPart } from './states/in/special-districts.ts';
import { inStatewidePart } from './states/in/statewide.ts';
import { ksCountiesPart } from './states/ks/counties.ts';
import { ksCourtsPart } from './states/ks/courts.ts';
import { ksMunicipalPart } from './states/ks/municipal.ts';
import { ksPartyPart } from './states/ks/party.ts';
import { ksSchoolsPart } from './states/ks/schools.ts';
import { ksSpecialDistrictsPart } from './states/ks/special-districts.ts';
import { ksStatewidePart } from './states/ks/statewide.ts';
import { kyCountiesPart } from './states/ky/counties.ts';
import { kyCourtsPart } from './states/ky/courts.ts';
import { kyMunicipalPart } from './states/ky/municipal.ts';
import { kyPartyPart } from './states/ky/party.ts';
import { kySchoolsPart } from './states/ky/schools.ts';
import { kySpecialDistrictsPart } from './states/ky/special-districts.ts';
import { kyStatewidePart } from './states/ky/statewide.ts';
import { maCountiesPart } from './states/ma/counties.ts';
import { maCourtsPart } from './states/ma/courts.ts';
import { maMunicipalPart } from './states/ma/municipal.ts';
import { maPartyPart } from './states/ma/party.ts';
import { maSchoolsPart } from './states/ma/schools.ts';
import { maSpecialDistrictsPart } from './states/ma/special-districts.ts';
import { maStatewidePart } from './states/ma/statewide.ts';
import { mdCountiesPart } from './states/md/counties.ts';
import { mdCourtsPart } from './states/md/courts.ts';
import { mdMunicipalPart } from './states/md/municipal.ts';
import { mdPartyPart } from './states/md/party.ts';
import { mdSchoolsPart } from './states/md/schools.ts';
import { mdSpecialDistrictsPart } from './states/md/special-districts.ts';
import { mdStatewidePart } from './states/md/statewide.ts';
import { meCountiesPart } from './states/me/counties.ts';
import { meCourtsPart } from './states/me/courts.ts';
import { meMunicipalPart } from './states/me/municipal.ts';
import { mePartyPart } from './states/me/party.ts';
import { meSchoolsPart } from './states/me/schools.ts';
import { meSpecialDistrictsPart } from './states/me/special-districts.ts';
import { meStatewidePart } from './states/me/statewide.ts';
import { miCountiesPart } from './states/mi/counties.ts';
import { miCourtsPart } from './states/mi/courts.ts';
import { miMunicipalPart } from './states/mi/municipal.ts';
import { miPartyPart } from './states/mi/party.ts';
import { miSchoolsPart } from './states/mi/schools.ts';
import { miSpecialDistrictsPart } from './states/mi/special-districts.ts';
import { miStatewidePart } from './states/mi/statewide.ts';
import { mnCountiesPart } from './states/mn/counties.ts';
import { mnCourtsPart } from './states/mn/courts.ts';
import { mnMunicipalPart } from './states/mn/municipal.ts';
import { mnPartyPart } from './states/mn/party.ts';
import { mnSchoolsPart } from './states/mn/schools.ts';
import { mnSpecialDistrictsPart } from './states/mn/special-districts.ts';
import { mnStatewidePart } from './states/mn/statewide.ts';
import { moCountiesPart } from './states/mo/counties.ts';
import { moCourtsPart } from './states/mo/courts.ts';
import { moMunicipalPart } from './states/mo/municipal.ts';
import { moPartyPart } from './states/mo/party.ts';
import { moSchoolsPart } from './states/mo/schools.ts';
import { moSpecialDistrictsPart } from './states/mo/special-districts.ts';
import { moStatewidePart } from './states/mo/statewide.ts';
import { msCountiesPart } from './states/ms/counties.ts';
import { msCourtsPart } from './states/ms/courts.ts';
import { msMunicipalPart } from './states/ms/municipal.ts';
import { msPartyPart } from './states/ms/party.ts';
import { msSchoolsPart } from './states/ms/schools.ts';
import { msSpecialDistrictsPart } from './states/ms/special-districts.ts';
import { msStatewidePart } from './states/ms/statewide.ts';
import { mtCountiesPart } from './states/mt/counties.ts';
import { mtCourtsPart } from './states/mt/courts.ts';
import { mtMunicipalPart } from './states/mt/municipal.ts';
import { mtPartyPart } from './states/mt/party.ts';
import { mtSchoolsPart } from './states/mt/schools.ts';
import { mtSpecialDistrictsPart } from './states/mt/special-districts.ts';
import { mtStatewidePart } from './states/mt/statewide.ts';
import { ndCountiesPart } from './states/nd/counties.ts';
import { ndCourtsPart } from './states/nd/courts.ts';
import { ndMunicipalPart } from './states/nd/municipal.ts';
import { ndPartyPart } from './states/nd/party.ts';
import { ndSchoolsPart } from './states/nd/schools.ts';
import { ndSpecialDistrictsPart } from './states/nd/special-districts.ts';
import { ndStatewidePart } from './states/nd/statewide.ts';
import { neCountiesPart } from './states/ne/counties.ts';
import { neCourtsPart } from './states/ne/courts.ts';
import { neMunicipalPart } from './states/ne/municipal.ts';
import { nePartyPart } from './states/ne/party.ts';
import { neSchoolsPart } from './states/ne/schools.ts';
import { neSpecialDistrictsPart } from './states/ne/special-districts.ts';
import { neStatewidePart } from './states/ne/statewide.ts';
import { nhCountiesPart } from './states/nh/counties.ts';
import { nhCourtsPart } from './states/nh/courts.ts';
import { nhMunicipalPart } from './states/nh/municipal.ts';
import { nhPartyPart } from './states/nh/party.ts';
import { nhSchoolsPart } from './states/nh/schools.ts';
import { nhSpecialDistrictsPart } from './states/nh/special-districts.ts';
import { nhStatewidePart } from './states/nh/statewide.ts';
import { njCountiesPart } from './states/nj/counties.ts';
import { njCourtsPart } from './states/nj/courts.ts';
import { njMunicipalPart } from './states/nj/municipal.ts';
import { njPartyPart } from './states/nj/party.ts';
import { njSchoolsPart } from './states/nj/schools.ts';
import { njSpecialDistrictsPart } from './states/nj/special-districts.ts';
import { njStatewidePart } from './states/nj/statewide.ts';
import { nmCountiesPart } from './states/nm/counties.ts';
import { nmCourtsPart } from './states/nm/courts.ts';
import { nmMunicipalPart } from './states/nm/municipal.ts';
import { nmPartyPart } from './states/nm/party.ts';
import { nmSchoolsPart } from './states/nm/schools.ts';
import { nmSpecialDistrictsPart } from './states/nm/special-districts.ts';
import { nmStatewidePart } from './states/nm/statewide.ts';
import { nvCountiesPart } from './states/nv/counties.ts';
import { nvCourtsPart } from './states/nv/courts.ts';
import { nvMunicipalPart } from './states/nv/municipal.ts';
import { nvPartyPart } from './states/nv/party.ts';
import { nvSchoolsPart } from './states/nv/schools.ts';
import { nvSpecialDistrictsPart } from './states/nv/special-districts.ts';
import { nvStatewidePart } from './states/nv/statewide.ts';
import { nyCountiesPart } from './states/ny/counties.ts';
import { nyCourtsPart } from './states/ny/courts.ts';
import { nyMunicipalPart } from './states/ny/municipal.ts';
import { nyPartyPart } from './states/ny/party.ts';
import { nySchoolsPart } from './states/ny/schools.ts';
import { nySpecialDistrictsPart } from './states/ny/special-districts.ts';
import { nyStatewidePart } from './states/ny/statewide.ts';
import { okCountiesPart } from './states/ok/counties.ts';
import { okCourtsPart } from './states/ok/courts.ts';
import { okMunicipalPart } from './states/ok/municipal.ts';
import { okPartyPart } from './states/ok/party.ts';
import { okSchoolsPart } from './states/ok/schools.ts';
import { okSpecialDistrictsPart } from './states/ok/special-districts.ts';
import { okStatewidePart } from './states/ok/statewide.ts';
import { orCountiesPart } from './states/or/counties.ts';
import { orCourtsPart } from './states/or/courts.ts';
import { orMunicipalPart } from './states/or/municipal.ts';
import { orPartyPart } from './states/or/party.ts';
import { orSchoolsPart } from './states/or/schools.ts';
import { orSpecialDistrictsPart } from './states/or/special-districts.ts';
import { orStatewidePart } from './states/or/statewide.ts';
import { paCountiesPart } from './states/pa/counties.ts';
import { paCourtsPart } from './states/pa/courts.ts';
import { paMunicipalPart } from './states/pa/municipal.ts';
import { paPartyPart } from './states/pa/party.ts';
import { paSchoolsPart } from './states/pa/schools.ts';
import { paSpecialDistrictsPart } from './states/pa/special-districts.ts';
import { paStatewidePart } from './states/pa/statewide.ts';
import { riCountiesPart } from './states/ri/counties.ts';
import { riCourtsPart } from './states/ri/courts.ts';
import { riMunicipalPart } from './states/ri/municipal.ts';
import { riPartyPart } from './states/ri/party.ts';
import { riSchoolsPart } from './states/ri/schools.ts';
import { riSpecialDistrictsPart } from './states/ri/special-districts.ts';
import { riStatewidePart } from './states/ri/statewide.ts';
import { scCountiesPart } from './states/sc/counties.ts';
import { scCourtsPart } from './states/sc/courts.ts';
import { scMunicipalPart } from './states/sc/municipal.ts';
import { scPartyPart } from './states/sc/party.ts';
import { scSchoolsPart } from './states/sc/schools.ts';
import { scSpecialDistrictsPart } from './states/sc/special-districts.ts';
import { scStatewidePart } from './states/sc/statewide.ts';
import { sdCountiesPart } from './states/sd/counties.ts';
import { sdCourtsPart } from './states/sd/courts.ts';
import { sdMunicipalPart } from './states/sd/municipal.ts';
import { sdPartyPart } from './states/sd/party.ts';
import { sdSchoolsPart } from './states/sd/schools.ts';
import { sdSpecialDistrictsPart } from './states/sd/special-districts.ts';
import { sdStatewidePart } from './states/sd/statewide.ts';
import { tnCountiesPart } from './states/tn/counties.ts';
import { tnCourtsPart } from './states/tn/courts.ts';
import { tnMunicipalPart } from './states/tn/municipal.ts';
import { tnPartyPart } from './states/tn/party.ts';
import { tnSchoolsPart } from './states/tn/schools.ts';
import { tnSpecialDistrictsPart } from './states/tn/special-districts.ts';
import { tnStatewidePart } from './states/tn/statewide.ts';
import { txBaseRules } from './states/tx/base.ts';
import { txCountiesPart } from './states/tx/counties.ts';
import { txCourtsPart } from './states/tx/courts.ts';
import { txMunicipalPart } from './states/tx/municipal.ts';
import { txSchoolsPart } from './states/tx/schools.ts';
import { txSpecialDistrictsPart } from './states/tx/special-districts.ts';
import { txStatewidePart } from './states/tx/statewide.ts';
import { utCountiesPart } from './states/ut/counties.ts';
import { utCourtsPart } from './states/ut/courts.ts';
import { utMunicipalPart } from './states/ut/municipal.ts';
import { utPartyPart } from './states/ut/party.ts';
import { utSchoolsPart } from './states/ut/schools.ts';
import { utSpecialDistrictsPart } from './states/ut/special-districts.ts';
import { utStatewidePart } from './states/ut/statewide.ts';
import { vtCountiesPart } from './states/vt/counties.ts';
import { vtCourtsPart } from './states/vt/courts.ts';
import { vtMunicipalPart } from './states/vt/municipal.ts';
import { vtPartyPart } from './states/vt/party.ts';
import { vtSchoolsPart } from './states/vt/schools.ts';
import { vtSpecialDistrictsPart } from './states/vt/special-districts.ts';
import { vtStatewidePart } from './states/vt/statewide.ts';
import { wiCountiesPart } from './states/wi/counties.ts';
import { wiCourtsPart } from './states/wi/courts.ts';
import { wiMunicipalPart } from './states/wi/municipal.ts';
import { wiPartyPart } from './states/wi/party.ts';
import { wiSchoolsPart } from './states/wi/schools.ts';
import { wiSpecialDistrictsPart } from './states/wi/special-districts.ts';
import { wiStatewidePart } from './states/wi/statewide.ts';
import { wvCountiesPart } from './states/wv/counties.ts';
import { wvCourtsPart } from './states/wv/courts.ts';
import { wvMunicipalPart } from './states/wv/municipal.ts';
import { wvPartyPart } from './states/wv/party.ts';
import { wvSchoolsPart } from './states/wv/schools.ts';
import { wvSpecialDistrictsPart } from './states/wv/special-districts.ts';
import { wvStatewidePart } from './states/wv/statewide.ts';
import { wyCountiesPart } from './states/wy/counties.ts';
import { wyCourtsPart } from './states/wy/courts.ts';
import { wyMunicipalPart } from './states/wy/municipal.ts';
import { wyPartyPart } from './states/wy/party.ts';
import { wySchoolsPart } from './states/wy/schools.ts';
import { wySpecialDistrictsPart } from './states/wy/special-districts.ts';
import { wyStatewidePart } from './states/wy/statewide.ts';

describe('@citizenrun/rules', () => {
  it('the five pilot states have modules', async () => {
    await eachZone(() => {
      for (const state of ['LA', 'NC', 'TX', 'VA', 'WA']) {
        const rules = entry.rulesFor(state);
        expect(rules).not.toBeNull();
        expect(rules?.state).toBe(state);
        expect(STATE_MODULES.get(state)).toBe(rules);
      }
      expect(entry.rulesFor('ZZ')).toBeNull();
      expect(STATE_MODULES.size).toBe(51);
    });
  });

  it('rulesFor returns the Illinois, California and Ohio modules', async () => {
    await eachZone(() => {
      for (const state of ['IL', 'CA', 'OH']) {
        const rules = entry.rulesFor(state);
        expect(rules).not.toBeNull();
        expect(rules?.state).toBe(state);
        expect(STATE_MODULES.get(state)).toBe(rules);
        expect(rules?.schedules.length ?? 0).toBeGreaterThan(0);
        expect(rules?.trackSets.length ?? 0).toBeGreaterThan(0);
      }
      expect([...STATE_MODULES.keys()]).toEqual([
        'AK',
        'AL',
        'AR',
        'AZ',
        'CA',
        'CO',
        'CT',
        'DC',
        'DE',
        'FL',
        'GA',
        'HI',
        'IA',
        'ID',
        'IL',
        'IN',
        'KS',
        'KY',
        'LA',
        'MA',
        'MD',
        'ME',
        'MI',
        'MN',
        'MO',
        'MS',
        'MT',
        'NC',
        'ND',
        'NE',
        'NH',
        'NJ',
        'NM',
        'NV',
        'NY',
        'OH',
        'OK',
        'OR',
        'PA',
        'RI',
        'SC',
        'SD',
        'TN',
        'TX',
        'UT',
        'VA',
        'VT',
        'WA',
        'WI',
        'WV',
        'WY',
      ]);
    });
  });

  it('rulesFor returns NY', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('NY');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('NY');
      expect(STATE_MODULES.get('NY')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...nyStatewidePart.schedules,
        ...nyCountiesPart.schedules,
        ...nyMunicipalPart.schedules,
        ...nySchoolsPart.schedules,
        ...nySpecialDistrictsPart.schedules,
        ...nyCourtsPart.schedules,
        ...nyPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...nyStatewidePart.trackSets,
        ...nyCountiesPart.trackSets,
        ...nyMunicipalPart.trackSets,
        ...nySchoolsPart.trackSets,
        ...nySpecialDistrictsPart.trackSets,
        ...nyCourtsPart.trackSets,
        ...nyPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ny_primary_general');
      expect(rules?.trackSets).toContain('ny_partisan');
    });
  });

  it('rulesFor returns FL', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('FL');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('FL');
      expect(STATE_MODULES.get('FL')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...flStatewidePart.schedules,
        ...flCountiesPart.schedules,
        ...flMunicipalPart.schedules,
        ...flSchoolsPart.schedules,
        ...flSpecialDistrictsPart.schedules,
        ...flCourtsPart.schedules,
        ...flPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...flStatewidePart.trackSets,
        ...flCountiesPart.trackSets,
        ...flMunicipalPart.trackSets,
        ...flSchoolsPart.trackSets,
        ...flSpecialDistrictsPart.trackSets,
        ...flCourtsPart.trackSets,
        ...flPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('fl_biennial');
      expect(rules?.trackSets).toContain('fl_state');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns ND', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('ND');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('ND');
      expect(STATE_MODULES.get('ND')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...ndStatewidePart.schedules,
        ...ndCountiesPart.schedules,
        ...ndMunicipalPart.schedules,
        ...ndSchoolsPart.schedules,
        ...ndSpecialDistrictsPart.schedules,
        ...ndCourtsPart.schedules,
        ...ndPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...ndStatewidePart.trackSets,
        ...ndCountiesPart.trackSets,
        ...ndMunicipalPart.trackSets,
        ...ndSchoolsPart.trackSets,
        ...ndSpecialDistrictsPart.trackSets,
        ...ndCourtsPart.trackSets,
        ...ndPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('nd_biennial');
      expect(rules?.trackSets).toContain('nd_partisan');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns NE', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('NE');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('NE');
      expect(STATE_MODULES.get('NE')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...neStatewidePart.schedules,
        ...neCountiesPart.schedules,
        ...neMunicipalPart.schedules,
        ...neSchoolsPart.schedules,
        ...neSpecialDistrictsPart.schedules,
        ...neCourtsPart.schedules,
        ...nePartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...neStatewidePart.trackSets,
        ...neCountiesPart.trackSets,
        ...neMunicipalPart.trackSets,
        ...neSchoolsPart.trackSets,
        ...neSpecialDistrictsPart.trackSets,
        ...neCourtsPart.trackSets,
        ...nePartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ne_legislature');
      expect(rules?.trackSets).toContain('ne_county_partisan');
    });
  });

  it('rulesFor returns MO', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('MO');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('MO');
      expect(STATE_MODULES.get('MO')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...moStatewidePart.schedules,
        ...moCountiesPart.schedules,
        ...moMunicipalPart.schedules,
        ...moSchoolsPart.schedules,
        ...moSpecialDistrictsPart.schedules,
        ...moCourtsPart.schedules,
        ...moPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...moStatewidePart.trackSets,
        ...moCountiesPart.trackSets,
        ...moMunicipalPart.trackSets,
        ...moSchoolsPart.trackSets,
        ...moSpecialDistrictsPart.trackSets,
        ...moCourtsPart.trackSets,
        ...moPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('mo_primary');
      expect(rules?.trackSets).toContain('mo_partisan');
    });
  });

  it('rulesFor returns MI', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('MI');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('MI');
      expect(STATE_MODULES.get('MI')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...miStatewidePart.schedules,
        ...miCountiesPart.schedules,
        ...miMunicipalPart.schedules,
        ...miSchoolsPart.schedules,
        ...miSpecialDistrictsPart.schedules,
        ...miCourtsPart.schedules,
        ...miPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...miStatewidePart.trackSets,
        ...miCountiesPart.trackSets,
        ...miMunicipalPart.trackSets,
        ...miSchoolsPart.trackSets,
        ...miSpecialDistrictsPart.trackSets,
        ...miCourtsPart.trackSets,
        ...miPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('mi_gubernatorial');
      expect(rules?.trackSets).toContain('mi_partisan');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns MN', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('MN');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('MN');
      expect(STATE_MODULES.get('MN')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...mnStatewidePart.schedules,
        ...mnCountiesPart.schedules,
        ...mnMunicipalPart.schedules,
        ...mnSchoolsPart.schedules,
        ...mnSpecialDistrictsPart.schedules,
        ...mnCourtsPart.schedules,
        ...mnPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...mnStatewidePart.trackSets,
        ...mnCountiesPart.trackSets,
        ...mnMunicipalPart.trackSets,
        ...mnSchoolsPart.trackSets,
        ...mnSpecialDistrictsPart.trackSets,
        ...mnCourtsPart.trackSets,
        ...mnPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('mn_senate');
      expect(rules?.trackSets).toContain('mn_partisan');
    });
  });

  it('rulesFor returns ME', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('ME');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('ME');
      expect(STATE_MODULES.get('ME')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...meStatewidePart.schedules,
        ...meCountiesPart.schedules,
        ...meMunicipalPart.schedules,
        ...meSchoolsPart.schedules,
        ...meSpecialDistrictsPart.schedules,
        ...meCourtsPart.schedules,
        ...mePartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...meStatewidePart.trackSets,
        ...meCountiesPart.trackSets,
        ...meMunicipalPart.trackSets,
        ...meSchoolsPart.trackSets,
        ...meSpecialDistrictsPart.trackSets,
        ...meCourtsPart.trackSets,
        ...mePartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('me_primary_general');
      expect(rules?.trackSets).toContain('me_nomination');
    });
  });

  it('rulesFor returns MT', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('MT');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('MT');
      expect(STATE_MODULES.get('MT')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...mtStatewidePart.schedules,
        ...mtCountiesPart.schedules,
        ...mtMunicipalPart.schedules,
        ...mtSchoolsPart.schedules,
        ...mtSpecialDistrictsPart.schedules,
        ...mtCourtsPart.schedules,
        ...mtPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...mtStatewidePart.trackSets,
        ...mtCountiesPart.trackSets,
        ...mtMunicipalPart.trackSets,
        ...mtSchoolsPart.trackSets,
        ...mtSpecialDistrictsPart.trackSets,
        ...mtCourtsPart.trackSets,
        ...mtPartyPart.trackSets,
      ]);
      expect(rules?.trackSets).toContain('mt_partisan');
    });
  });

  it('rulesFor returns MS', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('MS');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('MS');
      expect(STATE_MODULES.get('MS')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...msStatewidePart.schedules,
        ...msCountiesPart.schedules,
        ...msMunicipalPart.schedules,
        ...msSchoolsPart.schedules,
        ...msSpecialDistrictsPart.schedules,
        ...msCourtsPart.schedules,
        ...msPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...msStatewidePart.trackSets,
        ...msCountiesPart.trackSets,
        ...msMunicipalPart.trackSets,
        ...msSchoolsPart.trackSets,
        ...msSpecialDistrictsPart.trackSets,
        ...msCourtsPart.trackSets,
        ...msPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ms_county_general');
      expect(rules?.trackSets).toContain('ms_partisan');
    });
  });

  it('rulesFor returns SD', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('SD');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('SD');
      expect(STATE_MODULES.get('SD')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...sdStatewidePart.schedules,
        ...sdCountiesPart.schedules,
        ...sdMunicipalPart.schedules,
        ...sdSchoolsPart.schedules,
        ...sdSpecialDistrictsPart.schedules,
        ...sdCourtsPart.schedules,
        ...sdPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...sdStatewidePart.trackSets,
        ...sdCountiesPart.trackSets,
        ...sdMunicipalPart.trackSets,
        ...sdSchoolsPart.trackSets,
        ...sdSpecialDistrictsPart.trackSets,
        ...sdCourtsPart.trackSets,
        ...sdPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('sd_primary_general');
      expect(rules?.trackSets).toContain('sd_convention');
    });
  });

  it('rulesFor returns TN', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('TN');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('TN');
      expect(STATE_MODULES.get('TN')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...tnStatewidePart.schedules,
        ...tnCountiesPart.schedules,
        ...tnMunicipalPart.schedules,
        ...tnSchoolsPart.schedules,
        ...tnSpecialDistrictsPart.schedules,
        ...tnCourtsPart.schedules,
        ...tnPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...tnStatewidePart.trackSets,
        ...tnCountiesPart.trackSets,
        ...tnMunicipalPart.trackSets,
        ...tnSchoolsPart.trackSets,
        ...tnSpecialDistrictsPart.trackSets,
        ...tnCourtsPart.trackSets,
        ...tnPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('tn_senate');
      expect(rules?.trackSets).toContain('tn_county_partisan');
    });
  });

  it('rulesFor returns UT', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('UT');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('UT');
      expect(STATE_MODULES.get('UT')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...utStatewidePart.schedules,
        ...utCountiesPart.schedules,
        ...utMunicipalPart.schedules,
        ...utSchoolsPart.schedules,
        ...utSpecialDistrictsPart.schedules,
        ...utCourtsPart.schedules,
        ...utPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...utStatewidePart.trackSets,
        ...utCountiesPart.trackSets,
        ...utMunicipalPart.trackSets,
        ...utSchoolsPart.trackSets,
        ...utSpecialDistrictsPart.trackSets,
        ...utCourtsPart.trackSets,
        ...utPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ut_legislature');
      expect(rules?.trackSets).toContain('ut_qpp');
    });
  });

  it('rulesFor returns WI', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('WI');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('WI');
      expect(STATE_MODULES.get('WI')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...wiStatewidePart.schedules,
        ...wiCountiesPart.schedules,
        ...wiMunicipalPart.schedules,
        ...wiSchoolsPart.schedules,
        ...wiSpecialDistrictsPart.schedules,
        ...wiCourtsPart.schedules,
        ...wiPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...wiStatewidePart.trackSets,
        ...wiCountiesPart.trackSets,
        ...wiMunicipalPart.trackSets,
        ...wiSchoolsPart.trackSets,
        ...wiSpecialDistrictsPart.trackSets,
        ...wiCourtsPart.trackSets,
        ...wiPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('wi_court_spring');
      expect(rules?.trackSets).toContain('wi_partisan');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns WV', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('WV');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('WV');
      expect(STATE_MODULES.get('WV')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...wvStatewidePart.schedules,
        ...wvCountiesPart.schedules,
        ...wvMunicipalPart.schedules,
        ...wvSchoolsPart.schedules,
        ...wvSpecialDistrictsPart.schedules,
        ...wvCourtsPart.schedules,
        ...wvPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...wvStatewidePart.trackSets,
        ...wvCountiesPart.trackSets,
        ...wvMunicipalPart.trackSets,
        ...wvSchoolsPart.trackSets,
        ...wvSpecialDistrictsPart.trackSets,
        ...wvCourtsPart.trackSets,
        ...wvPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('wv_senate');
      expect(rules?.trackSets).toContain('wv_county_partisan');
    });
  });

  it('rulesFor returns IN', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('IN');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('IN');
      expect(STATE_MODULES.get('IN')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...inStatewidePart.schedules,
        ...inCountiesPart.schedules,
        ...inMunicipalPart.schedules,
        ...inSchoolsPart.schedules,
        ...inSpecialDistrictsPart.schedules,
        ...inCourtsPart.schedules,
        ...inPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...inStatewidePart.trackSets,
        ...inCountiesPart.trackSets,
        ...inMunicipalPart.trackSets,
        ...inSchoolsPart.trackSets,
        ...inSpecialDistrictsPart.trackSets,
        ...inCourtsPart.trackSets,
        ...inPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('in_primary');
      expect(rules?.trackSets).toContain('in_partisan');
    });
  });

  it('rulesFor returns CO', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('CO');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('CO');
      expect(STATE_MODULES.get('CO')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...coStatewidePart.schedules,
        ...coCountiesPart.schedules,
        ...coMunicipalPart.schedules,
        ...coSchoolsPart.schedules,
        ...coSpecialDistrictsPart.schedules,
        ...coCourtsPart.schedules,
        ...coPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...coStatewidePart.trackSets,
        ...coCountiesPart.trackSets,
        ...coMunicipalPart.trackSets,
        ...coSchoolsPart.trackSets,
        ...coSpecialDistrictsPart.trackSets,
        ...coCourtsPart.trackSets,
        ...coPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('co_state_executive');
      expect(rules?.trackSets).toContain('co_major_party');
    });
  });

  it('rulesFor returns PA', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('PA');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('PA');
      expect(STATE_MODULES.get('PA')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...paStatewidePart.schedules,
        ...paCountiesPart.schedules,
        ...paMunicipalPart.schedules,
        ...paSchoolsPart.schedules,
        ...paSpecialDistrictsPart.schedules,
        ...paCourtsPart.schedules,
        ...paPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...paStatewidePart.trackSets,
        ...paCountiesPart.trackSets,
        ...paMunicipalPart.trackSets,
        ...paSchoolsPart.trackSets,
        ...paSpecialDistrictsPart.trackSets,
        ...paCourtsPart.trackSets,
        ...paPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('pa_primary_general');
      expect(rules?.trackSets).toContain('pa_partisan');
    });
  });

  it('rulesFor returns DC', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('DC');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('DC');
      expect(STATE_MODULES.get('DC')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...dcStatewidePart.schedules,
        ...dcCountiesPart.schedules,
        ...dcMunicipalPart.schedules,
        ...dcSchoolsPart.schedules,
        ...dcSpecialDistrictsPart.schedules,
        ...dcCourtsPart.schedules,
        ...dcPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...dcStatewidePart.trackSets,
        ...dcCountiesPart.trackSets,
        ...dcMunicipalPart.trackSets,
        ...dcSchoolsPart.trackSets,
        ...dcSpecialDistrictsPart.trackSets,
        ...dcCourtsPart.trackSets,
        ...dcPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('dc_council_ward');
      expect(rules?.trackSets).toContain('dc_muni_anc_petition');
    });
  });

  it('rulesFor returns HI', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('HI');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('HI');
      expect(STATE_MODULES.get('HI')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...hiStatewidePart.schedules,
        ...hiCountiesPart.schedules,
        ...hiMunicipalPart.schedules,
        ...hiSchoolsPart.schedules,
        ...hiSpecialDistrictsPart.schedules,
        ...hiCourtsPart.schedules,
        ...hiPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...hiStatewidePart.trackSets,
        ...hiCountiesPart.trackSets,
        ...hiMunicipalPart.trackSets,
        ...hiSchoolsPart.trackSets,
        ...hiSpecialDistrictsPart.trackSets,
        ...hiCourtsPart.trackSets,
        ...hiPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('hi_senate');
      expect(rules?.trackSets).toContain('hi_partisan');
    });
  });

  it('rulesFor returns ID', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('ID');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('ID');
      expect(STATE_MODULES.get('ID')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...idStatewidePart.schedules,
        ...idCountiesPart.schedules,
        ...idMunicipalPart.schedules,
        ...idSchoolsPart.schedules,
        ...idSpecialDistrictsPart.schedules,
        ...idCourtsPart.schedules,
        ...idPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...idStatewidePart.trackSets,
        ...idCountiesPart.trackSets,
        ...idMunicipalPart.trackSets,
        ...idSchoolsPart.trackSets,
        ...idSpecialDistrictsPart.trackSets,
        ...idCourtsPart.trackSets,
        ...idPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('id_legislature');
      expect(rules?.trackSets).toContain('id_partisan');
    });
  });

  it('rulesFor returns MA', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('MA');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('MA');
      expect(STATE_MODULES.get('MA')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...maStatewidePart.schedules,
        ...maCountiesPart.schedules,
        ...maMunicipalPart.schedules,
        ...maSchoolsPart.schedules,
        ...maSpecialDistrictsPart.schedules,
        ...maCourtsPart.schedules,
        ...maPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...maStatewidePart.trackSets,
        ...maCountiesPart.trackSets,
        ...maMunicipalPart.trackSets,
        ...maSchoolsPart.trackSets,
        ...maSpecialDistrictsPart.trackSets,
        ...maCourtsPart.trackSets,
        ...maPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ma_state_election');
      expect(rules?.trackSets).toContain('ma_partisan');
    });
  });

  it('rulesFor returns MD', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('MD');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('MD');
      expect(STATE_MODULES.get('MD')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...mdStatewidePart.schedules,
        ...mdCountiesPart.schedules,
        ...mdMunicipalPart.schedules,
        ...mdSchoolsPart.schedules,
        ...mdSpecialDistrictsPart.schedules,
        ...mdCourtsPart.schedules,
        ...mdPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...mdStatewidePart.trackSets,
        ...mdCountiesPart.trackSets,
        ...mdMunicipalPart.trackSets,
        ...mdSchoolsPart.trackSets,
        ...mdSpecialDistrictsPart.trackSets,
        ...mdCourtsPart.trackSets,
        ...mdPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('md_gubernatorial');
      expect(rules?.trackSets).toContain('md_partisan');
    });
  });

  it('rulesFor returns NM', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('NM');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('NM');
      expect(STATE_MODULES.get('NM')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...nmStatewidePart.schedules,
        ...nmCountiesPart.schedules,
        ...nmMunicipalPart.schedules,
        ...nmSchoolsPart.schedules,
        ...nmSpecialDistrictsPart.schedules,
        ...nmCourtsPart.schedules,
        ...nmPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...nmStatewidePart.trackSets,
        ...nmCountiesPart.trackSets,
        ...nmMunicipalPart.trackSets,
        ...nmSchoolsPart.trackSets,
        ...nmSpecialDistrictsPart.trackSets,
        ...nmCourtsPart.trackSets,
        ...nmPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('nm_legislature');
      expect(rules?.trackSets).toContain('nm_partisan');
    });
  });

  it('rulesFor returns GA', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('GA');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('GA');
      expect(STATE_MODULES.get('GA')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...gaStatewidePart.schedules,
        ...gaCountiesPart.schedules,
        ...gaMunicipalPart.schedules,
        ...gaSchoolsPart.schedules,
        ...gaSpecialDistrictsPart.schedules,
        ...gaCourtsPart.schedules,
        ...gaPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...gaStatewidePart.trackSets,
        ...gaCountiesPart.trackSets,
        ...gaMunicipalPart.trackSets,
        ...gaSchoolsPart.trackSets,
        ...gaSpecialDistrictsPart.trackSets,
        ...gaCourtsPart.trackSets,
        ...gaPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ga_psc');
      expect(rules?.trackSets).toContain('ga_partisan');
    });
  });

  it('rulesFor returns IA', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('IA');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('IA');
      expect(STATE_MODULES.get('IA')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...iaStatewidePart.schedules,
        ...iaCountiesPart.schedules,
        ...iaMunicipalPart.schedules,
        ...iaSchoolsPart.schedules,
        ...iaSpecialDistrictsPart.schedules,
        ...iaCourtsPart.schedules,
        ...iaPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...iaStatewidePart.trackSets,
        ...iaCountiesPart.trackSets,
        ...iaMunicipalPart.trackSets,
        ...iaSchoolsPart.trackSets,
        ...iaSpecialDistrictsPart.trackSets,
        ...iaCourtsPart.trackSets,
        ...iaPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ia_primary');
      expect(rules?.trackSets).toContain('ia_partisan');
    });
  });

  it('rulesFor returns NV', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('NV');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('NV');
      expect(STATE_MODULES.get('NV')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...nvStatewidePart.schedules,
        ...nvCountiesPart.schedules,
        ...nvMunicipalPart.schedules,
        ...nvSchoolsPart.schedules,
        ...nvSpecialDistrictsPart.schedules,
        ...nvCourtsPart.schedules,
        ...nvPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...nvStatewidePart.trackSets,
        ...nvCountiesPart.trackSets,
        ...nvMunicipalPart.trackSets,
        ...nvSchoolsPart.trackSets,
        ...nvSpecialDistrictsPart.trackSets,
        ...nvCourtsPart.trackSets,
        ...nvPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('nv_executive');
      expect(rules?.trackSets).toContain('nv_partisan');
    });
  });

  it('rulesFor returns AZ', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('AZ');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('AZ');
      expect(STATE_MODULES.get('AZ')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...azStatewidePart.schedules,
        ...azCountiesPart.schedules,
        ...azMunicipalPart.schedules,
        ...azSchoolsPart.schedules,
        ...azSpecialDistrictsPart.schedules,
        ...azCourtsPart.schedules,
        ...azPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...azStatewidePart.trackSets,
        ...azCountiesPart.trackSets,
        ...azMunicipalPart.trackSets,
        ...azSchoolsPart.trackSets,
        ...azSpecialDistrictsPart.trackSets,
        ...azCourtsPart.trackSets,
        ...azPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('az_state_executive');
      expect(rules?.trackSets).toContain('az_partisan');
    });
  });

  it('rulesFor returns RI', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('RI');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('RI');
      expect(STATE_MODULES.get('RI')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...riStatewidePart.schedules,
        ...riCountiesPart.schedules,
        ...riMunicipalPart.schedules,
        ...riSchoolsPart.schedules,
        ...riSpecialDistrictsPart.schedules,
        ...riCourtsPart.schedules,
        ...riPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...riStatewidePart.trackSets,
        ...riCountiesPart.trackSets,
        ...riMunicipalPart.trackSets,
        ...riSchoolsPart.trackSets,
        ...riSpecialDistrictsPart.trackSets,
        ...riCourtsPart.trackSets,
        ...riPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ri_statewide');
      expect(rules?.trackSets).toContain('ri_court_probate');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns SC', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('SC');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('SC');
      expect(STATE_MODULES.get('SC')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...scStatewidePart.schedules,
        ...scCountiesPart.schedules,
        ...scMunicipalPart.schedules,
        ...scSchoolsPart.schedules,
        ...scSpecialDistrictsPart.schedules,
        ...scCourtsPart.schedules,
        ...scPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...scStatewidePart.trackSets,
        ...scCountiesPart.trackSets,
        ...scMunicipalPart.trackSets,
        ...scSchoolsPart.trackSets,
        ...scSpecialDistrictsPart.trackSets,
        ...scCourtsPart.trackSets,
        ...scPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('sc_senate');
      expect(rules?.trackSets).toContain('sc_partisan');
    });
  });

  it('rulesFor returns NJ', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('NJ');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('NJ');
      expect(STATE_MODULES.get('NJ')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...njStatewidePart.schedules,
        ...njCountiesPart.schedules,
        ...njMunicipalPart.schedules,
        ...njSchoolsPart.schedules,
        ...njSpecialDistrictsPart.schedules,
        ...njCourtsPart.schedules,
        ...njPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...njStatewidePart.trackSets,
        ...njCountiesPart.trackSets,
        ...njMunicipalPart.trackSets,
        ...njSchoolsPart.trackSets,
        ...njSpecialDistrictsPart.trackSets,
        ...njCourtsPart.trackSets,
        ...njPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('nj_senate');
      expect(rules?.trackSets).toContain('nj_partisan');
    });
  });

  it('rulesFor returns AK', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('AK');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('AK');
      expect(STATE_MODULES.get('AK')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...akStatewidePart.schedules,
        ...akCountiesPart.schedules,
        ...akMunicipalPart.schedules,
        ...akSchoolsPart.schedules,
        ...akSpecialDistrictsPart.schedules,
        ...akCourtsPart.schedules,
        ...akPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...akStatewidePart.trackSets,
        ...akCountiesPart.trackSets,
        ...akMunicipalPart.trackSets,
        ...akSchoolsPart.trackSets,
        ...akSpecialDistrictsPart.trackSets,
        ...akCourtsPart.trackSets,
        ...akPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ak_legislature');
      expect(rules?.trackSets).toContain('ak_top_four');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns AL', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('AL');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('AL');
      expect(STATE_MODULES.get('AL')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...alStatewidePart.schedules,
        ...alCountiesPart.schedules,
        ...alMunicipalPart.schedules,
        ...alSchoolsPart.schedules,
        ...alSpecialDistrictsPart.schedules,
        ...alCourtsPart.schedules,
        ...alPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...alStatewidePart.trackSets,
        ...alCountiesPart.trackSets,
        ...alMunicipalPart.trackSets,
        ...alSchoolsPart.trackSets,
        ...alSpecialDistrictsPart.trackSets,
        ...alCourtsPart.trackSets,
        ...alPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('al_quadrennial');
      expect(rules?.trackSets).toContain('al_partisan');
    });
  });

  it('rulesFor returns AR', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('AR');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('AR');
      expect(STATE_MODULES.get('AR')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...arStatewidePart.schedules,
        ...arCountiesPart.schedules,
        ...arMunicipalPart.schedules,
        ...arSchoolsPart.schedules,
        ...arSpecialDistrictsPart.schedules,
        ...arCourtsPart.schedules,
        ...arPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...arStatewidePart.trackSets,
        ...arCountiesPart.trackSets,
        ...arMunicipalPart.trackSets,
        ...arSchoolsPart.trackSets,
        ...arSpecialDistrictsPart.trackSets,
        ...arCourtsPart.trackSets,
        ...arPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ar_preferential_primary');
      expect(rules?.trackSets).toContain('ar_party');
    });
  });

  it('rulesFor returns KS', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('KS');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('KS');
      expect(STATE_MODULES.get('KS')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...ksStatewidePart.schedules,
        ...ksCountiesPart.schedules,
        ...ksMunicipalPart.schedules,
        ...ksSchoolsPart.schedules,
        ...ksSpecialDistrictsPart.schedules,
        ...ksCourtsPart.schedules,
        ...ksPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...ksStatewidePart.trackSets,
        ...ksCountiesPart.trackSets,
        ...ksMunicipalPart.trackSets,
        ...ksSchoolsPart.trackSets,
        ...ksSpecialDistrictsPart.trackSets,
        ...ksCourtsPart.trackSets,
        ...ksPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ks_legislature');
      expect(rules?.trackSets).toContain('ks_partisan');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns KY', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('KY');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('KY');
      expect(STATE_MODULES.get('KY')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...kyStatewidePart.schedules,
        ...kyCountiesPart.schedules,
        ...kyMunicipalPart.schedules,
        ...kySchoolsPart.schedules,
        ...kySpecialDistrictsPart.schedules,
        ...kyCourtsPart.schedules,
        ...kyPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...kyStatewidePart.trackSets,
        ...kyCountiesPart.trackSets,
        ...kyMunicipalPart.trackSets,
        ...kySchoolsPart.trackSets,
        ...kySpecialDistrictsPart.trackSets,
        ...kyCourtsPart.trackSets,
        ...kyPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ky_statewide');
      expect(rules?.trackSets).toContain('ky_partisan');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns OK', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('OK');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('OK');
      expect(STATE_MODULES.get('OK')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...okStatewidePart.schedules,
        ...okCountiesPart.schedules,
        ...okMunicipalPart.schedules,
        ...okSchoolsPart.schedules,
        ...okSpecialDistrictsPart.schedules,
        ...okCourtsPart.schedules,
        ...okPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...okStatewidePart.trackSets,
        ...okCountiesPart.trackSets,
        ...okMunicipalPart.trackSets,
        ...okSchoolsPart.trackSets,
        ...okSpecialDistrictsPart.trackSets,
        ...okCourtsPart.trackSets,
        ...okPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ok_corporation_commission');
      expect(rules?.trackSets).toContain('ok_partisan');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns OR', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('OR');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('OR');
      expect(STATE_MODULES.get('OR')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...orStatewidePart.schedules,
        ...orCountiesPart.schedules,
        ...orMunicipalPart.schedules,
        ...orSchoolsPart.schedules,
        ...orSpecialDistrictsPart.schedules,
        ...orCourtsPart.schedules,
        ...orPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...orStatewidePart.trackSets,
        ...orCountiesPart.trackSets,
        ...orMunicipalPart.trackSets,
        ...orSchoolsPart.trackSets,
        ...orSpecialDistrictsPart.trackSets,
        ...orCourtsPart.trackSets,
        ...orPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('or_legislature');
      expect(rules?.trackSets).toContain('or_partisan');
    });
  });

  it('rulesFor returns TX', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('TX');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('TX');
      expect(STATE_MODULES.get('TX')).toBe(rules);
      // The base's ids, then the family parts' in the family order (the party family has no part).
      expect(rules?.schedules).toEqual([
        ...txBaseRules.schedules,
        ...txStatewidePart.schedules,
        ...txCountiesPart.schedules,
        ...txMunicipalPart.schedules,
        ...txSchoolsPart.schedules,
        ...txSpecialDistrictsPart.schedules,
        ...txCourtsPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...txBaseRules.trackSets,
        ...txStatewidePart.trackSets,
        ...txCountiesPart.trackSets,
        ...txMunicipalPart.trackSets,
        ...txSchoolsPart.trackSets,
        ...txSpecialDistrictsPart.trackSets,
        ...txCourtsPart.trackSets,
      ]);
      // The party-officer schedule and track set written first stand.
      expect(rules?.schedules).toContain('tx_party_primary');
      expect(rules?.trackSets).toContain('tx_party_office');
      expect(rules?.schedules).toContain('tx_district_may_even');
      expect(rules?.trackSets).toContain('tx_court_partisan');
    });
  });

  it('rulesFor returns VT', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('VT');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('VT');
      expect(STATE_MODULES.get('VT')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...vtStatewidePart.schedules,
        ...vtCountiesPart.schedules,
        ...vtMunicipalPart.schedules,
        ...vtSchoolsPart.schedules,
        ...vtSpecialDistrictsPart.schedules,
        ...vtCourtsPart.schedules,
        ...vtPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...vtStatewidePart.trackSets,
        ...vtCountiesPart.trackSets,
        ...vtMunicipalPart.trackSets,
        ...vtSchoolsPart.trackSets,
        ...vtSpecialDistrictsPart.trackSets,
        ...vtCourtsPart.trackSets,
        ...vtPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('vt_primary_general');
      expect(rules?.trackSets).toContain('vt_muni_australian');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns CT', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('CT');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('CT');
      expect(STATE_MODULES.get('CT')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...ctStatewidePart.schedules,
        ...ctCountiesPart.schedules,
        ...ctMunicipalPart.schedules,
        ...ctSchoolsPart.schedules,
        ...ctSpecialDistrictsPart.schedules,
        ...ctCourtsPart.schedules,
        ...ctPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...ctStatewidePart.trackSets,
        ...ctCountiesPart.trackSets,
        ...ctMunicipalPart.trackSets,
        ...ctSchoolsPart.trackSets,
        ...ctSpecialDistrictsPart.trackSets,
        ...ctCourtsPart.trackSets,
        ...ctPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('ct_state');
      expect(rules?.trackSets).toContain('ct_state_partisan');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns NH', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('NH');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('NH');
      expect(STATE_MODULES.get('NH')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...nhStatewidePart.schedules,
        ...nhCountiesPart.schedules,
        ...nhMunicipalPart.schedules,
        ...nhSchoolsPart.schedules,
        ...nhSpecialDistrictsPart.schedules,
        ...nhCourtsPart.schedules,
        ...nhPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...nhStatewidePart.trackSets,
        ...nhCountiesPart.trackSets,
        ...nhMunicipalPart.trackSets,
        ...nhSchoolsPart.trackSets,
        ...nhSpecialDistrictsPart.trackSets,
        ...nhCourtsPart.trackSets,
        ...nhPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('nh_state');
      expect(rules?.trackSets).toContain('nh_school_declaration');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns DE', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('DE');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('DE');
      expect(STATE_MODULES.get('DE')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...deStatewidePart.schedules,
        ...deCountiesPart.schedules,
        ...deMunicipalPart.schedules,
        ...deSchoolsPart.schedules,
        ...deSpecialDistrictsPart.schedules,
        ...deCourtsPart.schedules,
        ...dePartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...deStatewidePart.trackSets,
        ...deCountiesPart.trackSets,
        ...deMunicipalPart.trackSets,
        ...deSchoolsPart.trackSets,
        ...deSpecialDistrictsPart.trackSets,
        ...deCourtsPart.trackSets,
        ...dePartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('de_statewide');
      expect(rules?.trackSets).toContain('de_school_board');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('rulesFor returns WY', async () => {
    await eachZone(() => {
      const rules = entry.rulesFor('WY');
      expect(rules).not.toBeNull();
      expect(rules?.state).toBe('WY');
      expect(STATE_MODULES.get('WY')).toBe(rules);
      // The union of the seven family parts' ids (no base module), in the family order.
      expect(rules?.schedules).toEqual([
        ...wyStatewidePart.schedules,
        ...wyCountiesPart.schedules,
        ...wyMunicipalPart.schedules,
        ...wySchoolsPart.schedules,
        ...wySpecialDistrictsPart.schedules,
        ...wyCourtsPart.schedules,
        ...wyPartyPart.schedules,
      ]);
      expect(rules?.trackSets).toEqual([
        ...wyStatewidePart.trackSets,
        ...wyCountiesPart.trackSets,
        ...wyMunicipalPart.trackSets,
        ...wySchoolsPart.trackSets,
        ...wySpecialDistrictsPart.trackSets,
        ...wyCourtsPart.trackSets,
        ...wyPartyPart.trackSets,
      ]);
      expect(rules?.schedules).toContain('wy_primary_general');
      expect(rules?.trackSets).toContain('wy_partisan');
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it("rulesFor returns the wave's modules", async () => {
    await eachZone(() => {
      for (const state of ['GA', 'IA', 'NV', 'AZ', 'SC', 'NJ']) {
        const rules = entry.rulesFor(state);
        expect(rules, state).not.toBeNull();
        expect(rules?.state).toBe(state);
        expect(rules?.schedules.length ?? 0, state).toBeGreaterThan(0);
        expect(rules?.trackSets.length ?? 0, state).toBeGreaterThan(0);
      }
    });
  });

  it('rulesFor returns null for a code with no module', async () => {
    await eachZone(() => {
      expect(entry.rulesFor('PR')).toBeNull();
    });
  });

  it('the entry exports the interface', async () => {
    await eachZone(() => {
      for (const fn of [
        entry.rulesFor,
        entry.classifyTurnout,
        entry.evaluateFee,
        entry.evaluateSignatures,
        entry.novemberElectionDay,
        entry.federalHolidays,
        entry.roll,
        entry.selectVersion,
        entry.toDayNumber,
        entry.fromDayNumber,
        entry.addDays,
        entry.daysBefore,
        entry.weekdayOf,
        entry.nthWeekdayOfMonth,
        entry.firstWeekdayOnOrAfter,
        entry.firstWeekdayAfter,
        entry.isBusinessDay,
      ]) {
        expect(typeof fn).toBe('function');
      }
      expect(entry.MAJORITY_PRIMARY_STATES).toBeInstanceOf(Set);
      expect([
        entry.SUNDAY,
        entry.MONDAY,
        entry.TUESDAY,
        entry.WEDNESDAY,
        entry.THURSDAY,
        entry.FRIDAY,
        entry.SATURDAY,
      ]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });
  });

  it('the entry exports nothing from the test helpers', async () => {
    await eachZone(() => {
      const names = Object.keys(entry);
      for (const testOnly of ['runStateRulesSuite', 'fixtureOffice', 'zzRules', 'STATE_MODULES']) {
        expect(names).not.toContain(testOnly);
      }
    });
  });
});
