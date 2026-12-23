import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import type { PersonDetail, UserProfile, UserSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { RecordSectionModel } from '@/features/record';

import { fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { personDepthOf } from '@/lib/view-models/depth';

import {
  buildPerson,
  claimInputCheck,
  claimPendingFor,
  claimStateFor,
  claimedProfileFor,
  currentRace,
  helpTargetFor,
  mapOfficeSlug,
  messageHrefFor,
  outsideLinksFor,
  personFollowEvent,
  recordSectionInput,
  signInHrefFor,
} from './person.build';
import {
  personOfficeholder,
  personPartyConflict,
  personPositions,
  personPresident,
  personSupportLinks,
  personTermEnds,
  personUnclaimed,
} from './person.fixtures';

function fixturePerson(): PersonDetail {
  if (personOfficeholder.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return personOfficeholder.data.person;
}

const CAROL = fixturePerson();
const noop = (): void => undefined;

function build(over: Partial<PersonDetail>, seatPartisan: boolean | null) {
  return buildPerson({
    person: { ...CAROL, ...over },
    seatPartisan,
    openExternal: noop,
    onRefresh: noop,
  });
}

describe('buildPerson', () => {
  it('party only in a partisan office', () => {
    expect(build({ party: 'democratic' }, true).showParty).toBe(true);
    expect(build({ party: 'democratic' }, false).showParty).toBe(false);
    // The office's answer has not arrived, or never will.
    expect(build({ party: 'democratic' }, null).showParty).toBe(false);
    expect(build({ party: null }, true).showParty).toBe(false);
  });

  it('links', () => {
    const openExternal = vi.fn();
    const built = buildPerson({
      person: { ...CAROL, website: 'https://carolwynn.example', donateUrl: null },
      seatPartisan: true,
      openExternal,
      onRefresh: noop,
    });
    expect(built.links.donate).toBeNull();
    expect(built.links.volunteer).toBeNull();
    expect(openExternal).not.toHaveBeenCalled();
    built.links.website?.();
    expect(openExternal.mock.calls).toEqual([['https://carolwynn.example']]);

    expect(build({ website: null }, true).links.website).toBeNull();
  });

  it('the campaign links open their own pages when they are sent', () => {
    const openExternal = vi.fn();
    const built = buildPerson({
      person: {
        ...CAROL,
        donateUrl: 'https://carolwynn.example/give',
        volunteerUrl: 'https://carolwynn.example/help',
      },
      seatPartisan: true,
      openExternal,
      onRefresh: noop,
    });
    built.links.donate?.();
    built.links.volunteer?.();
    expect(openExternal.mock.calls).toEqual([
      ['https://carolwynn.example/give'],
      ['https://carolwynn.example/help'],
    ]);
  });

  it('seats link to their office pages in the order sent', () => {
    const built = build({}, true);
    expect(built.seats.map((each) => each.seat)).toEqual(CAROL.seats);
    expect(built.seats.map((each) => each.officeHref)).toEqual([
      '/office/county-treasurer-wren',
      '/office/deputy-treasurer-wren',
    ]);
    // A past seat sent first stays first: the order is the response's, never this page's.
    const [current, past] = CAROL.seats;
    if (current === undefined || past === undefined) {
      throw new Error('the fixture has two seats');
    }
    expect(build({ seats: [past, current] }, true).seats.map((each) => each.officeHref)).toEqual([
      '/office/deputy-treasurer-wren',
      '/office/county-treasurer-wren',
    ]);
  });

  it('no follow yet', () => {
    expect(build({}, true).onToggleFollow).toBeNull();
    expect(
      build({ viewer: { ...CAROL.viewer, following: true } }, false).onToggleFollow,
    ).toBeNull();
  });

  it('the placeholder of a claimed person is not drawn as unclaimed', () => {
    // The page leaves claimedBy out; the placeholder sets it to null while the profile stays claimed.
    const built = build({ claimed: true, claimedBy: null, origin: 'filing' }, true);
    expect(built.person.claimed).toBe(true);
    // "Created from public filings" is drawn only for a filing-made profile nobody has claimed.
    expect(built.person.origin === 'filing' && !built.person.claimed).toBe(false);
    expect(helpTargetFor(built.person)).toBeNull();
  });

  it('refresh is the one given', () => {
    const onRefresh = vi.fn();
    const built = buildPerson({
      person: CAROL,
      seatPartisan: null,
      openExternal: noop,
      onRefresh,
    });
    built.onRefresh();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  describe('the Record block', () => {
    const SHOWN: PersonDetail['record'] = {
      coverage: 'covered',
      countedVotes: 40,
      topicsWithCounts: 1,
    };
    const SECTION: RecordSectionModel = { status: 'loading' };

    function withRecord(over: Partial<PersonDetail>, help: object | null = null) {
      return buildPerson({
        person: { ...CAROL, record: SHOWN, ...over },
        seatPartisan: true,
        openExternal: noop,
        onRefresh: noop,
        help,
        recordSection: SECTION,
      });
    }

    it('record is null when the person has none', () => {
      expect(withRecord({ record: null }).record).toBeNull();
      expect(recordSectionInput({ ...CAROL, record: null }, null).shown).toBe(false);
    });

    it('a retired person has no record block', () => {
      expect(withRecord({ retiredAt: '2026-01-02T00:00:00.000Z' }).record).toBeNull();
      expect(
        recordSectionInput({ ...CAROL, record: SHOWN, retiredAt: '2026-01-02T00:00:00.000Z' }, null)
          .shown,
      ).toBe(false);
    });

    it('a roster-only person has none', () => {
      expect(withRecord({ rosterOnly: true }).record).toBeNull();
      expect(recordSectionInput({ ...CAROL, record: SHOWN, rosterOnly: true }, null).shown).toBe(
        false,
      );
    });

    it('soliciting gives the entry row', () => {
      const help = { available: true, offered: false };
      const built = withRecord({}, help);
      expect(built.soliciting).toBe(true);
      expect(built.record).toEqual({ href: '/c/carol-wynn/record', section: null });
      // The section is not asked for while the entry row stands.
      expect(recordSectionInput({ ...CAROL, record: SHOWN }, help).shown).toBe(false);
    });

    it('not soliciting gives the section', () => {
      const built = withRecord({});
      expect(built.soliciting).toBe(false);
      expect(built.record).toEqual({ href: '/c/carol-wynn/record', section: { model: SECTION } });
      const owner = { ...CAROL, record: SHOWN, viewer: { ...CAROL.viewer, isOwner: true } };
      expect(recordSectionInput(owner, null)).toEqual({
        personId: CAROL.id,
        slug: 'carol-wynn',
        personName: 'Carol Wynn',
        shown: true,
        focus: null,
        isOwner: true,
      });
      expect(recordSectionInput({ ...CAROL, record: SHOWN }, null).isOwner).toBe(false);
    });

    it("with no section given, the page reads the person's own", () => {
      const owner = { ...CAROL, record: SHOWN, viewer: { ...CAROL.viewer, isOwner: true } };
      const built = buildPerson({
        person: owner,
        seatPartisan: true,
        openExternal: noop,
        onRefresh: noop,
      });
      expect(built.record).toEqual({
        href: '/c/carol-wynn/record',
        section: {
          person: {
            personId: CAROL.id,
            slug: 'carol-wynn',
            personName: 'Carol Wynn',
            isOwner: true,
          },
        },
      });
    });

    it('nothing is asked for before the person is known', () => {
      expect(recordSectionInput(undefined, null)).toEqual({
        personId: null,
        slug: '',
        personName: '',
        shown: false,
        focus: null,
        isOwner: false,
      });
    });
  });
});

describe('seat district', () => {
  it('maps the office it is given and keeps the main page independent from the district', () => {
    const office = fixtureOfficeSummary({
      outline: { svg: 'M0 0 L1000 0 L1000 1000 Z', bbox: [0, 0, 20000, 20000] },
    });
    const open = vi.fn();
    const input = { person: CAROL, seatPartisan: null, openExternal: noop, onRefresh: noop };
    const seatMap = { office, meta: null, open };
    expect(buildPerson(input).where).toBeNull();
    // Someone who holds no seat and runs for one has a place too.
    expect(buildPerson({ ...input, person: { ...CAROL, seats: [] }, seatMap }).where?.status).toBe(
      'ready',
    );
    expect(buildPerson({ ...input, seatMap: { ...seatMap, office: null } }).where).toEqual({
      status: 'loading',
    });
    const where = buildPerson({ ...input, seatMap }).where;
    if (where?.status !== 'ready') throw new Error('Expected seat district');
    expect(where.map.district).toEqual(office.district);
    where.map.onOpen?.();
    expect(open).toHaveBeenCalledWith(office.slug);
  });

  it('the office mapped is the one run for, else the one held, else the last one run for', () => {
    const [seat] = CAROL.seats;
    if (personUnclaimed.status !== 'ready') throw new Error('the fixture is not a ready state');
    const [race] = personUnclaimed.data.person.candidacies;
    if (seat === undefined || race === undefined) throw new Error('the fixtures have both');
    const run = { ...race, office: { ...race.office, slug: 'run-for' } };
    const held = { ...seat, current: true, office: { ...seat.office, slug: 'held' } };
    const both = { ...CAROL, seats: [held], candidacies: [run] };
    const before = new Date('2027-05-01T12:00:00.000Z');
    const after = new Date('2028-01-10T12:00:00.000Z');
    expect(mapOfficeSlug(both, before)).toBe('run-for');
    expect(currentRace(both, before)).toBe(run);
    expect(mapOfficeSlug(both, after)).toBe('held');
    expect(currentRace(both, after)).toBeNull();
    expect(mapOfficeSlug({ ...both, seats: [] }, after)).toBe('run-for');
    expect(mapOfficeSlug({ ...both, seats: [{ ...held, current: false }] }, after)).toBe('run-for');
    expect(mapOfficeSlug({ ...both, seats: [], candidacies: [] }, before)).toBeNull();
  });
});

const OWNER_ID = '01890000-0000-7000-8000-0000000000e1';
const OWNER: UserSummary = {
  id: OWNER_ID,
  handle: 'test_dana',
  name: 'Dana Okafor',
  avatar: null,
  claimedPerson: { id: CAROL.id, slug: CAROL.slug },
  viewer: { following: false },
};

function person(
  over: Partial<PersonDetail> & { viewerOver?: Partial<PersonDetail['viewer']> } = {},
): PersonDetail {
  const { viewerOver, ...rest } = over;
  return { ...CAROL, ...rest, viewer: { ...CAROL.viewer, ...viewerOver } };
}

function ownerProfile(canMessage: boolean): UserProfile {
  return fixtureUserProfile({ id: OWNER_ID, handle: 'test_dana', canMessage });
}

const CLAIMS_ON = { claims: true, links: false, help: false };

describe('the person page decisions', () => {
  it('personFollowEvent reports follow only when it turns following on', () => {
    expect(personFollowEvent(person({ viewerOver: { following: false } }))).toBe('follow');
    expect(personFollowEvent(person({ viewerOver: { following: true } }))).toBeNull();
    expect(personFollowEvent(person({ viewerOver: { isOwner: true } }))).toBeNull();
  });

  it('claimStateFor returns null when tools.claims is false', () => {
    expect(
      claimStateFor(
        person({ tools: { ...CLAIMS_ON, claims: false }, viewerOver: { claimStatus: null } }),
      ),
    ).toBeNull();
  });

  it('claimStateFor returns null for the owner', () => {
    expect(claimStateFor(person({ tools: CLAIMS_ON, viewerOver: { isOwner: true } }))).toBeNull();
  });

  it('claimStateFor returns none when the viewer has no claim', () => {
    expect(claimStateFor(person({ tools: CLAIMS_ON, viewerOver: { claimStatus: null } }))).toEqual({
      status: 'none',
    });
  });

  it('claimStateFor passes pending, rejected and revoked through', () => {
    expect(
      claimStateFor(person({ tools: CLAIMS_ON, viewerOver: { claimStatus: 'pending' } })),
    ).toEqual({ status: 'pending' });
    expect(
      claimStateFor(person({ tools: CLAIMS_ON, viewerOver: { claimStatus: 'rejected' } })),
    ).toEqual({ status: 'rejected' });
    expect(
      claimStateFor(person({ tools: CLAIMS_ON, viewerOver: { claimStatus: 'revoked' } })),
    ).toEqual({ status: 'revoked' });
  });

  it("claimPendingFor reads the viewer's pending claim", () => {
    const pending = {
      code: 'K7QM-2XRP',
      senderEmail: 'press@campaign.example.test',
      sendTo: 'claims@example.test',
    };
    expect(claimPendingFor(person({ viewerOver: { pendingClaim: pending } }))).toEqual(pending);
    expect(claimPendingFor(person({ viewerOver: { pendingClaim: null } }))).toBeNull();
  });

  it('claimInputCheck refuses before sending', () => {
    expect(
      claimInputCheck({
        website: 'http://campaign.example.test',
        senderEmail: 'press@campaign.example.test',
      }),
    ).toEqual({ field: 'website', code: 'link_invalid' });
    expect(
      claimInputCheck({ website: 'https://campaign.example.test', senderEmail: 'press' }),
    ).toEqual({ field: 'senderEmail', code: 'invalid_request' });
    expect(
      claimInputCheck({
        website: 'https://www.campaign.example.test',
        senderEmail: 'press@other.example.test',
      }),
    ).toEqual({ field: 'senderEmail', code: 'claim_email_domain_mismatch' });
    expect(
      claimInputCheck({
        website: 'https://www.campaign.example.test',
        senderEmail: 'press@campaign.example.test',
      }),
    ).toBeNull();
    expect(
      claimInputCheck({
        website: 'https://www.campaign.example.test',
        senderEmail: 'team@mail.campaign.example.test',
      }),
    ).toBeNull();
  });

  it('helpTargetFor returns null when help is null', () => {
    expect(helpTargetFor(person({ help: null, claimedBy: OWNER }))).toBeNull();
  });

  it('helpTargetFor returns null when claimedBy is null', () => {
    expect(
      helpTargetFor(person({ help: { available: true, offered: false }, claimedBy: null })),
    ).toBeNull();
  });

  it("helpTargetFor returns the owner's user id and the offer state", () => {
    expect(
      helpTargetFor(
        person({ help: { available: true, offered: true }, claimedBy: { ...OWNER, id: 'u1' } }),
      ),
    ).toEqual({ candidateUserId: 'u1', offered: true });
  });

  it('outsideLinksFor keeps each url and each null', () => {
    expect(
      outsideLinksFor(
        person({
          website: 'https://example.test/okafor',
          donateUrl: null,
          volunteerUrl: 'https://example.test/okafor/volunteer',
        }),
      ),
    ).toEqual({
      website: 'https://example.test/okafor',
      donate: null,
      volunteer: 'https://example.test/okafor/volunteer',
    });
  });

  it('claimedProfileFor maps bio, link and linkDomain', () => {
    expect(
      claimedProfileFor(
        fixtureUserProfile({
          bio: 'Fixture bio.',
          link: 'https://example.test/dana',
          linkDomain: 'example.test',
        }),
      ),
    ).toEqual({
      bio: 'Fixture bio.',
      link: 'https://example.test/dana',
      linkDomain: 'example.test',
    });
  });

  it('claimedProfileFor returns null for null', () => {
    expect(claimedProfileFor(null)).toBeNull();
  });

  it("messageHref follows the owner's message setting", () => {
    const claimed = person({ claimed: true, claimedBy: { ...OWNER, id: 'u1' } });
    expect(messageHrefFor(claimed, ownerProfile(true))).toBe('/messages/to-u1');
    expect(messageHrefFor(claimed, ownerProfile(false))).toBeNull();
    expect(messageHrefFor(claimed, null)).toBeNull();
  });

  it("no Message on the owner's own view", () => {
    expect(
      messageHrefFor(
        person({ claimed: true, claimedBy: OWNER, viewerOver: { isOwner: true } }),
        ownerProfile(true),
      ),
    ).toBeNull();
  });

  it('no Message without a shown owner', () => {
    expect(
      messageHrefFor(person({ claimed: false, claimedBy: null }), ownerProfile(true)),
    ).toBeNull();
    expect(
      messageHrefFor(person({ claimed: true, claimedBy: null }), ownerProfile(true)),
    ).toBeNull();
  });

  it('signInHrefFor encodes the path', () => {
    expect(signInHrefFor('/c/dana-okafor')).toBe('/sign-in?next=%2Fc%2Fdana-okafor');
  });
});

describe('the depth facts', () => {
  it('the ready data carries depth equal to personDepthOf of the person', () => {
    for (const vm of [personPartyConflict, personTermEnds, personPresident, personOfficeholder]) {
      if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
      const { person } = vm.data;
      const built = buildPerson({
        person,
        seatPartisan: null,
        openExternal: noop,
        onRefresh: noop,
      });
      expect(built.depth).toEqual(personDepthOf(person));
    }
  });

  it("reads the next election from the current seat's office once it has loaded", () => {
    const seatOffice = fixtureOfficeSummary({
      nextElection: {
        id: '01890000-0000-7000-8000-000000000304',
        electionDate: '2027-04-06',
        kind: 'general',
        party: null,
      },
    });
    const built = buildPerson({
      person: CAROL,
      seatPartisan: true,
      seatOffice: { ...seatOffice, nextElectionDetail: null },
      openExternal: noop,
      onRefresh: noop,
    });
    expect(built.depth).toEqual(personDepthOf(CAROL, { ...seatOffice, nextElectionDetail: null }));
    expect(built.depth.nextElection.value).toBe('2027-04-06');
    expect(built.depth.party.partisan).toBe(true);
  });
});

describe('On your issues and the campaign links', () => {
  const POSITIONS = personPositionsFixtureData().person.positions;

  it("the person's positions on the viewer's issues, starred first", () => {
    const built = buildPerson({
      person: { ...CAROL, positions: POSITIONS },
      seatPartisan: true,
      openExternal: noop,
      onRefresh: noop,
      viewerIssues: [
        { issueId: 'rent-housing', starred: false },
        { issueId: 'property-taxes', starred: true },
      ],
    });
    expect(built.positions?.map((each) => each.issueId)).toEqual([
      'property-taxes',
      'rent-housing',
    ]);
    expect(build({ positions: null }, true).positions).toBeNull();
    expect(build({ positions: [] }, true).positions).toEqual([]);
  });

  it("the campaign's own links, null when it publishes none", () => {
    expect(build({}, true).support).toBeNull();
    const links = personSupportLinksFixtureData().person.campaignLinks;
    expect(build({ campaignLinks: links }, true).support).toMatchObject({
      site: { host: 'example.test' },
      donate: { url: 'https://example.test/fixture-campaign/carol-wynn/donate' },
      volunteer: { url: 'https://example.test/fixture-campaign/carol-wynn/volunteer' },
    });
  });
});

function personPositionsFixtureData() {
  if (personPositions.status !== 'ready') throw new Error('the fixture is not a ready state');
  return personPositions.data;
}

function personSupportLinksFixtureData() {
  if (personSupportLinks.status !== 'ready') throw new Error('the fixture is not a ready state');
  return personSupportLinks.data;
}
