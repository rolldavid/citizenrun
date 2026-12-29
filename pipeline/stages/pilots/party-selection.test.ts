// Every party seat the app says is filled at a caucus or a meeting, with the section whose own words
// name that way of filling that seat. A seat with no such section carries no selection.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { readYamlFile } from '../../lib/yaml.ts';
import { PartyCommitteeSchema } from '../../templates/schema.ts';
import { repoRoot } from '../shared/repo.ts';

const FragmentSchema = z.looseObject({ party_committee: PartyCommitteeSchema.optional() });
const TEMPLATES = join(repoRoot(), 'data', 'templates');

const CAUCUS_OR_MEETING = [
  ['co', 'county-assembly-delegate', 'caucus', 'C.R.S. 1-3-102(1)(a)(I)'],
  ['co', 'precinct-committeeperson', 'caucus', 'C.R.S. 1-3-102(1)(a)(I)'],
  ['ia', 'county-chair', 'party_meeting', 'Iowa Code § 43.100(1)'],
  ['ia', 'county-convention-delegate', 'caucus', 'Iowa Code § 43.4(1)'],
  ['ia', 'precinct-committee-member', 'caucus', 'Iowa Code § 43.4(1)'],
  ['id', 'county-chair', 'party_meeting', 'Idaho Code § 34-502'],
  ['il', 'county-chair', 'party_meeting', '10 ILCS 5/7-9(a)'],
  ['me', 'county-committee-member', 'party_meeting', '21-A M.R.S. §321(2)(F)'],
  ['mn', 'convention-delegate', 'caucus', 'Minn. Stat. 202A.14, subd. 2(g) to (k)'],
  ['mn', 'precinct-chair', 'caucus', 'Minn. Stat. 202A.14, subd. 2(g) to (k)'],
  ['nh', 'county-committee-member', 'party_meeting', 'RSA 667:22'],
  ['nj', 'county-chair', 'party_meeting', 'N.J.S.A. 19:5-3'],
  ['nm', 'convention-delegate', 'party_meeting', 'NMSA 1978, § 1-7-3(H)'],
  ['nv', 'convention-delegate', 'party_meeting', 'NRS 293.168(2)'],
  ['oh', 'county-chair', 'party_meeting', 'R.C. 3517.04'],
  ['sc', 'county-chairman', 'party_meeting', 'S.C. Code § 7-9-80'],
  ['sc', 'state-committee-member', 'party_meeting', 'S.C. Code § 7-9-80'],
  ['ut', 'convention-delegate', 'party_meeting', 'Utah Code 20A-1-102(14)'],
  ['ut', 'county-party-officer', 'party_meeting', 'Utah Code 20A-1-102(14)'],
  ['vt', 'county-committee-member', 'party_meeting', '17 V.S.A. § 2305(a)(2)'],
  ['vt', 'town-committee-member', 'caucus', '17 V.S.A. § 2304(a)(1)'],
  ['wi', 'committeeman-committeewoman', 'party_meeting', 'Wis. Stat. 8.17(5)(b)'],
  ['wi', 'county-committee-officer', 'party_meeting', 'Wis. Stat. 8.17(5)(b)'],
];

const NONE_STATED = [
  'de county-committee-member',
  'ga county-executive-committee-member',
  'hi county-committee-officer',
  'ky county-executive-committee-member',
  'me municipal-committee-member',
  'ms county-executive-committee-member',
  'nc county-executive-committee',
  'nd precinct-committeeman',
  'ne county-convention-delegate',
  'nm county-central-committee-member',
  'nv county-central-committee-member',
  'ok county-central-committee-chair',
  'ok county-central-committee-member',
  'tn county-chair',
  'va party-chair',
];

it('says how a party seat is filled only where a section names it', async () => {
  const names = await readdir(TEMPLATES, { recursive: true });
  const files = names.filter((name) => /^[a-z]{2}(\/party)?\.yaml$/u.test(name)).sort();
  const said: string[][] = [];
  const none: string[] = [];
  let states = 0;
  for (const file of files) {
    const block = (await readYamlFile(join(TEMPLATES, file), FragmentSchema)).party_committee;
    if (block === undefined || block.selection.value === 'none') continue;
    states += 1;
    for (const entry of block.offices) {
      const own = entry.selection === undefined ? block.selection : entry.selection;
      const state = file.slice(0, 2);
      if (own === null) none.push(`${state} ${entry.key}`);
      else if (own.value !== 'primary_ballot') {
        said.push([state, entry.key, own.value, own.citation]);
      }
    }
  }
  expect(states).toBeGreaterThan(45);
  expect(said.sort((a, b) => (a.join(' ') < b.join(' ') ? -1 : 1))).toEqual(CAUCUS_OR_MEETING);
  expect(none.sort()).toEqual(NONE_STATED);
});
