// These are votes and other duties of members in the named bodies. A convention
// delegate, a vice chair and a meeting convener need independent authority.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readYamlFile } from '../../lib/yaml.ts';
import { PartyCommitteeSchema } from '../../templates/schema.ts';
import { repoRoot } from '../shared/repo.ts';

interface RoleSpec {
  readonly key: string;
  readonly placeholder?: true;
  readonly powers: readonly (readonly [
    power: string,
    relevance: number,
    section: string,
    mandate: string,
  ])[];
}

const statute: readonly (readonly [file: string, host: string, roles: readonly RoleSpec[]])[] = [
  [
    'co/party',
    'olls.info',
    [
      {
        key: 'precinct-committeeperson',
        powers: [['party-nominations', 3, '1-3-103', 'selecting a chairperson']],
      },
      {
        key: 'county-assembly-delegate',
        placeholder: true,
        powers: [
          [
            'party-nominations',
            3,
            '1-4-601(1)(a)',
            'Assemblies of the major political parties may make assembly designations',
          ],
        ],
      },
    ],
  ],
  [
    'ia/party',
    'www.legis.iowa.gov',
    [
      {
        key: 'precinct-committee-member',
        powers: [['party-nominations', 3, '43.100', 'shall elect the officers']],
      },
      {
        key: 'county-convention-delegate',
        placeholder: true,
        powers: [
          [
            'party-nominations',
            3,
            '43.97(1)',
            'Make nominations to fill vacancies on the general election ballot',
          ],
        ],
      },
    ],
  ],
  [
    'id/party',
    'legislature.idaho.gov',
    [
      {
        key: 'precinct-committeeman',
        powers: [
          ['party-nominations', 3, '34-502', 'chairman elected by the precinct committeemen'],
        ],
      },
    ],
  ],
  [
    'il/party',
    'ilga.gov',
    [
      {
        key: 'precinct-committeeperson',
        powers: [['party-nominations', 3, '7-9(a)', 'electing from its own number a chair']],
      },
      {
        key: 'ward-or-township-committeeperson',
        placeholder: true,
        powers: [
          ['party-nominations', 3, '7-8(d)', 'consist of the various township committeepersons'],
          [
            'party-nominations',
            3,
            '7-61',
            'nomination of candidates to be voted for at such special election',
          ],
        ],
      },
    ],
  ],
  [
    'la',
    'legis.la.gov',
    [
      {
        key: 'parish-executive-committee-at-large',
        powers: [
          [
            'party-nominations',
            3,
            '18:444(D)',
            'newly-elected members of the committee shall elect',
          ],
        ],
      },
    ],
  ],
  [
    'md/party',
    'mgaleg.maryland.gov',
    [
      {
        key: 'carroll-republican-central-committee',
        powers: [
          [
            'party-nominations',
            3,
            '4-202(b)(1)',
            'committee for each county shall select the chairman',
          ],
        ],
      },
      {
        key: 'county-central-committee-member',
        placeholder: true,
        powers: [
          [
            'party-nominations',
            3,
            '4-202(b)(1)',
            'committee for each county shall select the chairman',
          ],
        ],
      },
    ],
  ],
  [
    'mt/party',
    'mca.legmt.gov',
    [
      {
        key: 'precinct-committee-male',
        powers: [
          ['party-nominations', 3, '13-38-202', 'select a precinct resident to fill the vacancy'],
        ],
      },
      {
        key: 'precinct-committee-female',
        powers: [
          ['party-nominations', 3, '13-38-202', 'select a precinct resident to fill the vacancy'],
        ],
      },
    ],
  ],
  [
    'nc',
    'www.ncleg.gov',
    [
      {
        key: 'county-executive-committee',
        powers: [
          [
            'party-nominations',
            3,
            '115C-37(e)',
            'may be filled by the actions of the county executive committee',
          ],
        ],
      },
    ],
  ],
  [
    'oh/party',
    'codes.ohio.gov',
    [
      {
        key: 'county-central-committee-member',
        powers: [['party-nominations', 3, '3517.04', 'election of a chairman']],
      },
      {
        key: 'franklin-democratic-county-central-committee-member',
        powers: [['party-nominations', 3, '3517.04', 'election of a chairman']],
      },
    ],
  ],
  [
    'sc/party',
    'www.scstatehouse.gov',
    [
      {
        key: 'county-chairman',
        powers: [
          ['party-nominations', 3, '7-11-50', 'may nominate a nominee for the office'],
          ['party-nominations', 2, '7-9-70', 'set the date, time, and location'],
        ],
      },
      {
        key: 'state-committee-member',
        powers: [['party-nominations', 3, '7-9-90', 'state committee may fill the vacancy']],
      },
    ],
  ],
  [
    'sd/party',
    'sdlegislature.gov',
    [
      {
        key: 'precinct-committee-member',
        powers: [['party-nominations', 3, '12-5-14', 'electing a county chairperson']],
      },
      {
        key: 'state-convention-delegate',
        placeholder: true,
        powers: [
          [
            'party-nominations',
            3,
            '12-5-21',
            'delegates selected to participate in the state convention shall nominate candidates',
          ],
          ['party-nominations', 3, '12-5-22', 'Nominations by a state convention'],
        ],
      },
    ],
  ],
  [
    'tx/party',
    'tcss.legis.texas.gov',
    [
      {
        key: 'precinct-chair',
        powers: [
          [
            'party-nominations',
            3,
            '171.024',
            'county executive committee shall fill by appointment',
          ],
        ],
      },
      {
        key: 'county-chair',
        powers: [
          [
            'party-nominations',
            3,
            '171.024',
            'county executive committee shall fill by appointment',
          ],
          [
            'poll-worker-appointments',
            3,
            '32.006(a)',
            'county chair of a political party holding a primary election shall appoint',
          ],
        ],
      },
    ],
  ],
  [
    'wa',
    'app.leg.wa.gov',
    [
      {
        key: 'precinct-committee-officer',
        powers: [['party-nominations', 3, '29A.80.061', 'elected precinct committee officers']],
      },
    ],
  ],
  [
    'wi/party',
    'docs.legis.wisconsin.gov',
    [
      {
        key: 'committeeman-committeewoman',
        powers: [
          [
            'party-nominations',
            3,
            '8.17(5)',
            'elect the members of the congressional district committee',
          ],
        ],
      },
    ],
  ],
];

describe('party duties supported by state law', () => {
  it.each(statute)(
    '%s scopes the cited mandate to members who participate',
    async (file, host, roles) => {
      const { party_committee } = await readYamlFile(
        join(repoRoot(), 'data', 'templates', file + '.yaml'),
        z.object({ party_committee: PartyCommitteeSchema }),
      );
      const supported = party_committee.offices.filter((o) => o.powers.length > 0);
      expect(supported.map((o) => o.key)).toEqual(roles.map((r) => r.key));
      for (const [index, entry] of supported.entries()) {
        const spec = roles[index];
        expect(entry.placeholder === true, entry.key).toBe(spec?.placeholder === true);
        expect(entry.powers, entry.key).toMatchObject(
          (spec?.powers ?? []).map(([power, relevance, section, mandate]) => ({
            power,
            relevance,
            citation: expect.stringContaining(section),
            quote: expect.stringContaining(mandate),
          })),
        );
        for (const power of entry.powers) {
          expect(new URL(power.source_url).origin, entry.key).toBe('https://' + host);
        }
      }
    },
  );
});
