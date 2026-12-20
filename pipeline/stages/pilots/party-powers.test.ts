// These are votes and other duties of members in the named bodies. A convention
// delegate, a vice chair and a meeting convener need independent authority.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readYamlFile } from '../../lib/yaml.ts';
import { PartyCommitteeSchema } from '../../templates/schema.ts';
import { repoRoot } from '../shared/repo.ts';

const statute = [
  ['co/party', ['precinct-committeeperson'], 'olls.info', '1-3-103', 'selecting a chairperson'],
  [
    'ia/party',
    ['precinct-committee-member'],
    'www.legis.iowa.gov',
    '43.100',
    'shall elect the officers',
  ],
  [
    'id/party',
    ['precinct-committeeman'],
    'legislature.idaho.gov',
    '34-502',
    'chairman elected by the precinct committeemen',
  ],
  [
    'il/party',
    ['precinct-committeeperson'],
    'ilga.gov',
    '7-9(a)',
    'electing from its own number a chair',
  ],
  [
    'la',
    ['parish-executive-committee-at-large'],
    'legis.la.gov',
    '18:444(D)',
    'newly-elected members of the committee shall elect',
  ],
  [
    'md/party',
    ['carroll-republican-central-committee'],
    'mgaleg.maryland.gov',
    '4-202(b)(1)',
    'committee for each county shall select the chairman',
  ],
  [
    'mt/party',
    ['precinct-committee-male', 'precinct-committee-female'],
    'mca.legmt.gov',
    '13-38-202',
    'select a precinct resident to fill the vacancy',
  ],
  [
    'nc',
    ['county-executive-committee'],
    'www.ncleg.gov',
    '115C-37(e)',
    'may be filled by the actions of the county executive committee',
  ],
  [
    'oh/party',
    ['county-central-committee-member', 'franklin-democratic-county-central-committee-member'],
    'codes.ohio.gov',
    '3517.04',
    'election of a chairman',
  ],
  [
    'sc/party',
    ['state-committee-member'],
    'www.scstatehouse.gov',
    '7-9-90',
    'state committee may fill the vacancy',
  ],
  [
    'sd/party',
    ['precinct-committee-member'],
    'sdlegislature.gov',
    '12-5-14',
    'electing a county chairperson',
  ],
  [
    'tx/party',
    ['precinct-chair', 'county-chair'],
    'tcss.legis.texas.gov',
    '171.024',
    'county executive committee shall fill by appointment',
  ],
  [
    'wa',
    ['precinct-committee-officer'],
    'app.leg.wa.gov',
    '29A.80.061',
    'elected precinct committee officers',
  ],
  [
    'wi/party',
    ['committeeman-committeewoman'],
    'docs.legis.wisconsin.gov',
    '8.17(5)',
    'elect the members of the congressional district committee',
  ],
] as const;

describe('party duties supported by state law', () => {
  it.each(statute)(
    '%s scopes the cited mandate to members who participate',
    async (file, roles, host, section, mandate) => {
      const { party_committee } = await readYamlFile(
        join(repoRoot(), 'data', 'templates', file + '.yaml'),
        z.object({ party_committee: PartyCommitteeSchema }),
      );
      const supported = party_committee.offices.filter((o) => o.powers.length > 0);
      expect(supported.map((o) => o.key)).toEqual(roles);
      for (const entry of supported) {
        expect(entry.placeholder).not.toBe(true);
        const [power, ...additional] = entry.powers;
        expect(power).toMatchObject({
          power: 'party-nominations',
          relevance: 3,
          citation: expect.stringContaining(section),
          quote: expect.stringContaining(mandate),
        });
        expect(new URL(power?.source_url ?? '').origin).toBe('https://' + host);
        if (file === 'tx/party' && entry.key === 'county-chair') {
          expect(additional).toMatchObject([
            {
              power: 'poll-worker-appointments',
              relevance: 3,
              citation: expect.stringContaining('32.006(a)'),
              quote: expect.stringContaining(
                'county chair of a political party holding a primary election shall appoint',
              ),
            },
          ]);
        } else expect(additional).toEqual([]);
      }
    },
  );
});
