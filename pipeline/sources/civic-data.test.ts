import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { buildTarGz, s09Context } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CIVIC_DATA_TARBALL_URL,
  classifyTermEnd,
  loadCivicDataLeads,
  normalizeMunicipalityFromJurisdiction,
  parseCivicDataJurisdiction,
  parseCivicDataMembership,
  parseCivicDataOrganization,
  parseCivicDataPerson,
  parseCivicDataPost,
  parseCivicDataTarGz,
} from './civic-data.ts';

const ABINGTON_JUR = `
id: ocd-jurisdiction/country:us/state:ma/place:abington/government
name: Town of Abington
state: ma
division_id: ocd-division/country:us/state:ma/place:abington
classification: government
government_form: open town meeting
website: http://www.abingtonma.gov
site_intelligence:
  officials_directory_url: https://www.abingtonma.gov/page/town-clerk
  cms_platform: eCode360
sources:
- url: https://www.census.gov/data/datasets/2022/econ/gus/public-use-files.html
  retrieved: '2026-08-17'
`;

const PLANNING_ORG = `
id: ocd-organization/3d57277c-8c83-52d6-8803-563a69aa1ef5
name: Planning Board
jurisdiction_id: ocd-jurisdiction/country:us/state:ma/place:abington/government
status: active
sources:
- url: https://www.abingtonma.gov/page/planning-board
  retrieved: '2026-09-20'
`;

const PLANNING_POST = `
id: abington-ma/planning-board-member
organization_id: ocd-organization/3d57277c-8c83-52d6-8803-563a69aa1ef5
title: Planning Board Member
seats: 5
sources:
- url: https://www.abingtonma.gov/page/planning-board
  retrieved: '2026-09-20'
`;

const MODERATOR_ORG = `
id: ocd-organization/eef0d415-298f-5bf0-a186-d83316301502
name: Moderator
jurisdiction_id: ocd-jurisdiction/country:us/state:ma/place:abington/government
status: active
sources:
- url: https://www.abingtonma.gov/page/moderator
  retrieved: '2026-09-08'
`;

const MODERATOR_POST = `
id: abington-ma/moderator
organization_id: ocd-organization/eef0d415-298f-5bf0-a186-d83316301502
title: Moderator
seats: 1
sources:
- url: https://www.abingtonma.gov/page/moderator
  retrieved: '2026-09-08'
`;

const UNKNOWN_POST = `
id: abington-ma/library-trustee
organization_id: ocd-organization/3d57277c-8c83-52d6-8803-563a69aa1ef5
title: Library Trustee
seats: 6
sources:
- url: https://ecode360.com/34424196
  retrieved: '2026-08-19'
`;

const PERSON_WITH_PII = `
id: ocd-person/3fe68bd9-55e6-52cc-afd7-173b19ea20ad
name: Bruce Hughes
image: https://example.test/photo.jpg
contact:
  email: bruce.personal@example.org
  phone: 781-555-0142
  profile_url: https://www.abingtonma.gov/people/bruce
addresses:
- classification: district
  address: 14 Elm Street, Abington, MA 02351
  phone: 781-555-0199
candidacies:
- contest_id: c1
  election_id: e1
  jurisdiction_id: ocd-jurisdiction/country:us/state:ma/place:abington/government
  office_id: abington-ma/planning-board-member
  party: null
  ballot_name: Bruce Hughes
verification:
  status: machine-extracted
  reviewed_on: '2026-09-20'
sources:
- url: https://www.abingtonma.gov/page/planning-board
  retrieved: '2026-09-20'
`;

const PERSON_MODERATOR = `
id: ocd-person/0412f118-1e4c-5b8f-b65e-1ce3cd1c2e81
name: Shawn P. Reilly
candidacies: []
verification:
  status: machine-extracted
sources:
- url: https://www.abingtonma.gov/page/moderator
  retrieved: '2026-09-08'
`;

const PLANNING_MEMBERSHIP = `
id: abington-ma-planning-board-member-bruce-hughes
person_id: ocd-person/3fe68bd9-55e6-52cc-afd7-173b19ea20ad
organization_id: ocd-organization/3d57277c-8c83-52d6-8803-563a69aa1ef5
post_id: abington-ma/planning-board-member
role: Planning Board Member
how_seated: elected
start: '2025'
end: '2028'
sources:
- url: https://www.abingtonma.gov/page/planning-board
  note: Town official Planning Board page, term expires 2028 printed on roster
  retrieved: '2026-09-20'
`;

const DERIVED_MEMBERSHIP = `
id: abington-ma-moderator-shawn-p-reilly
person_id: ocd-person/0412f118-1e4c-5b8f-b65e-1ce3cd1c2e81
organization_id: ocd-organization/eef0d415-298f-5bf0-a186-d83316301502
post_id: abington-ma/moderator
role: Town Moderator
how_seated: elected
end: '2029'
sources:
- url: https://www.abingtonma.gov/page/moderator
  note: 'PRINTED+DERIVED: re-elected 2026-04-25; term length 3 years. End derived as 2029.'
  retrieved: '2026-09-08'
`;

describe('civic-data YAML parsers', () => {
  it('normalizes municipality names and unit kinds', () => {
    expect(normalizeMunicipalityFromJurisdiction('Town of Abington')).toEqual({
      municipalityName: 'Abington',
      unitKind: 'town',
    });
    expect(normalizeMunicipalityFromJurisdiction('City of Boston')).toEqual({
      municipalityName: 'Boston',
      unitKind: 'city',
    });
    expect(normalizeMunicipalityFromJurisdiction('Agawam Town')).toEqual({
      municipalityName: 'Agawam',
      unitKind: 'town',
    });
    expect(normalizeMunicipalityFromJurisdiction('Worcester City')).toEqual({
      municipalityName: 'Worcester',
      unitKind: 'city',
    });
    expect(normalizeMunicipalityFromJurisdiction('Cambridge')).toEqual({
      municipalityName: 'Cambridge',
      unitKind: 'municipality',
    });
  });

  it('drops all person contact, address, phone, email, image, and candidacy fields at parse', () => {
    const person = parseCivicDataPerson(PERSON_WITH_PII, 'ma', 'municipal');
    expect(person).toEqual({
      id: 'ocd-person/3fe68bd9-55e6-52cc-afd7-173b19ea20ad',
      state: 'MA',
      tier: 'municipal',
      name: 'Bruce Hughes',
      verificationStatus: 'machine-extracted',
    });
    const serialized = JSON.stringify(person);
    expect(serialized).not.toMatch(/email|phone|781-555|Elm Street|02351|photo\.jpg|contest_id/iu);
  });

  it('classifies printed vs derived term-end years accurately', () => {
    const printed = parseCivicDataMembership(PLANNING_MEMBERSHIP, 'ma', 'municipal');
    expect(printed?.termEndYear).toBe(2028);
    expect(printed?.termEndSource).toBe('printed');
    expect(printed?.termEndDerived).toBe(false);

    const derived = parseCivicDataMembership(DERIVED_MEMBERSHIP, 'ma', 'municipal');
    expect(derived?.termEndYear).toBe(2029);
    expect(derived?.termEndSource).toBe('derived');
    expect(derived?.termEndDerived).toBe(true);

    expect(classifyTermEnd(null, [])).toEqual({
      termEndYear: null,
      termEndSource: null,
      termEndDerived: false,
    });
    expect(
      classifyTermEnd('2028-05-01', [
        {
          url: 'https://www.actonma.gov/board',
          note: 'Inferred from 3-year cycle',
          retrieved: null,
        },
      ]),
    ).toEqual({
      termEndYear: 2028,
      termEndSource: 'derived',
      termEndDerived: true,
    });
  });

  it('parses jurisdiction, organization, and post records with https URL normalization', () => {
    const jur = parseCivicDataJurisdiction(ABINGTON_JUR, 'ma', 'municipal');
    expect(jur?.municipalityName).toBe('Abington');
    expect(jur?.unitKind).toBe('town');
    expect(jur?.website).toBe('https://www.abingtonma.gov');
    expect(jur?.officialsDirectoryUrl).toBe('https://www.abingtonma.gov/page/town-clerk');

    const org = parseCivicDataOrganization(PLANNING_ORG, 'ma', 'municipal');
    expect(org?.name).toBe('Planning Board');

    const post = parseCivicDataPost(PLANNING_POST, 'ma', 'municipal');
    expect(post?.seats).toBe(5);
  });
});

describe('civic-data tarball extraction and loader', () => {
  const sampleArchiveEntries = [
    {
      path: 'Civic-Data-abc/data/us/ma/jurisdictions/municipal/abington-government.yaml',
      body: ABINGTON_JUR,
    },
    {
      path: 'Civic-Data-abc/data/us/ma/organizations/municipal/abington-ma-planning.yaml',
      body: PLANNING_ORG,
    },
    {
      path: 'Civic-Data-abc/data/us/ma/organizations/municipal/abington-ma-moderator.yaml',
      body: MODERATOR_ORG,
    },
    {
      path: 'Civic-Data-abc/data/us/ma/posts/municipal/abington-ma-planning.yaml',
      body: PLANNING_POST,
    },
    {
      path: 'Civic-Data-abc/data/us/ma/posts/municipal/abington-ma-moderator.yaml',
      body: MODERATOR_POST,
    },
    {
      path: 'Civic-Data-abc/data/us/ma/posts/municipal/abington-ma-library.yaml',
      body: UNKNOWN_POST,
    },
    { path: 'Civic-Data-abc/data/us/ma/people/municipal/bruce-hughes.yaml', body: PERSON_WITH_PII },
    {
      path: 'Civic-Data-abc/data/us/ma/people/municipal/shawn-reilly.yaml',
      body: PERSON_MODERATOR,
    },
    {
      path: 'Civic-Data-abc/data/us/ma/memberships/municipal/abington-planning-bruce.yaml',
      body: PLANNING_MEMBERSHIP,
    },
    {
      path: 'Civic-Data-abc/data/us/ma/memberships/municipal/abington-moderator-shawn.yaml',
      body: DERIVED_MEMBERSHIP,
    },
    // Unrelated state should be skipped when filtering to MA.
    {
      path: 'Civic-Data-abc/data/us/vt/jurisdictions/municipal/stow-government.yaml',
      body: ABINGTON_JUR.replace(/state: ma/g, 'state: vt').replace(/abington/g, 'stowe'),
    },
  ];

  it('cross-links MA municipal leads and post summaries while filtering out other states', async () => {
    const tarGz = buildTarGz(sampleArchiveEntries);
    const parsed = await parseCivicDataTarGz(Readable.from([tarGz]), {
      state: 'MA',
      tiers: ['municipal'],
    });

    expect(parsed.state).toBe('MA');
    expect(parsed.invalid).toBe(0);
    expect(parsed.jurisdictions).toHaveLength(1);
    expect(parsed.leads).toHaveLength(2);

    const moderatorLead = parsed.leads.find((l) => l.postId === 'abington-ma/moderator');
    expect(moderatorLead).toMatchObject({
      municipalityName: 'Abington',
      unitKind: 'town',
      postTitle: 'Moderator',
      personName: 'Shawn P. Reilly',
      howSeated: 'elected',
      termEnd: '2029',
      termEndYear: 2029,
      termEndSource: 'derived',
      termEndDerived: true,
    });

    const planningLead = parsed.leads.find((l) => l.postId === 'abington-ma/planning-board-member');
    expect(planningLead).toMatchObject({
      municipalityName: 'Abington',
      postTitle: 'Planning Board Member',
      postSeats: 5,
      personName: 'Bruce Hughes',
      howSeated: 'elected',
      termEnd: '2028',
      termEndYear: 2028,
      termEndSource: 'printed',
      termEndDerived: false,
    });

    const libraryPost = parsed.posts.find((p) => p.postId === 'abington-ma/library-trustee');
    expect(libraryPost?.selectionMode).toBe('unknown');
    expect(libraryPost?.membershipCount).toBe(0);

    const planningPost = parsed.posts.find((p) => p.postId === 'abington-ma/planning-board-member');
    expect(planningPost?.selectionMode).toBe('elected');
    expect(planningPost?.seats).toBe(5);
  });

  it('streams the archive in memory, stores ONLY sanitized MA leads with zero contacts or non-MA folders, and supports memoization and 304 caching', async () => {
    const sha = 'b'.repeat(40);
    const texasAuditLeak = [
      'county,official,email,phone,address',
      'Harris,Test Audit Official,tx.personal@gmail.com,713-555-0199,"100 Main St, Houston, TX 77002"',
      'Dallas,Second Official,second.user@yahoo.com,(214) 555-0144,"200 Oak Ave, Dallas, TX 75201"',
    ].join('\n');
    const maNoteWithContacts = `
id: abington-ma-planning-board-member-bruce-hughes
person_id: ocd-person/3fe68bd9-55e6-52cc-afd7-173b19ea20ad
organization_id: ocd-organization/3d57277c-8c83-52d6-8803-563a69aa1ef5
post_id: abington-ma/planning-board-member
role: Planning Board Member
how_seated: elected
start: '2025'
end: '2028'
sources:
- url: https://www.abingtonma.gov/page/planning-board
  note: Town roster; contact clerk@gmail.com or 781-555-0188 at 500 Gliniewicz Way
  retrieved: '2026-09-20'
- url: mailto:leaked.person@hotmail.com
  note: direct email link
`;
    const entriesWithContactsAndTexas = [
      ...sampleArchiveEntries.filter((e) => !e.path.endsWith('abington-planning-bruce.yaml')),
      {
        path: 'Civic-Data-abc/data/us/ma/memberships/municipal/abington-planning-bruce.yaml',
        body: maNoteWithContacts,
      },
      {
        path: 'Civic-Data-abc/data/us/tx/audit/officials-contacts.csv',
        body: texasAuditLeak,
      },
      {
        path: 'Civic-Data-abc/data/us/tx/people/municipal/houston-mayor.yaml',
        body: PERSON_WITH_PII.replace(/Bruce Hughes/gu, 'Texas Person').replace(
          /bruce\.personal@example\.org/gu,
          'tx.mayor@gmail.com',
        ),
      },
    ];
    const tarGz = buildTarGz(entriesWithContactsAndTexas, { comment: sha });
    const bucket = createMemoryBucket();
    let streams = 0;
    let returnNotModified = false;
    const seenRequests: FetchRequest[] = [];
    const fetchSpy = vi.fn(() => Promise.reject(new Error('must stream, never fetch')));
    const downloadSpy = vi.fn(() =>
      Promise.reject(new Error('must stream in memory, never download raw archive to bucket')),
    );
    const fetcher: Fetcher = {
      fetch: fetchSpy,
      download: downloadSpy,
      async stream(req, consume): Promise<StreamResult> {
        seenRequests.push(req);
        if (req.url !== CIVIC_DATA_TARBALL_URL) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        streams += 1;
        if (returnNotModified) {
          return { kind: 'not_modified', finalUrl: req.url };
        }
        const meta: StreamMeta = {
          status: 200,
          contentType: 'application/gzip',
          etag: '"etag-v1"',
          lastModified: 'Sun, 27 Dec 2026 00:00:00 GMT',
          contentRange: null,
          contentLength: tarGz.byteLength,
        };
        const outcome = await consume(Readable.from([tarGz]), meta);
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: tarGz.byteLength,
          aborted: outcome === 'abort',
        };
      },
    };
    const ctx = s09Context(bucket, fetcher, { now: '2026-12-27T12:00:00Z' });

    const first = await loadCivicDataLeads(ctx, { state: 'MA', tiers: ['municipal'] });
    const second = await loadCivicDataLeads(ctx, { state: 'MA', tiers: ['municipal'] });
    expect(streams).toBe(1);
    expect(second).toBe(first);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(seenRequests[0]?.transientStream).toBe(true);
    expect(first.commit).toBe(sha);
    expect(first.leads).toHaveLength(2);
    expect(first.posts).toHaveLength(3);

    // Inspect EVERY object written to the bucket: zero raw tarballs, zero emails, zero phones,
    // zero street addresses, and zero Texas/non-MA folder data.
    const storedKeys = bucket.keys();
    expect(storedKeys.some((k) => k.endsWith('.tar.gz'))).toBe(false);
    expect(storedKeys.some((k) => k.endsWith('ma-municipal-leads.json.gz'))).toBe(true);

    const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u;
    const phoneRe = /(?:\(\d{3}\)|\b\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/u;
    for (const key of storedKeys) {
      const raw = await bucket.getBytes(key);
      expect(raw).not.toBeNull();
      if (raw === null) continue;
      const text = key.endsWith('.gz')
        ? gunzipSync(Buffer.from(raw)).toString('utf8')
        : Buffer.from(raw).toString('utf8');
      expect(text, `email leak in ${key}`).not.toMatch(emailRe);
      expect(text, `phone leak in ${key}`).not.toMatch(phoneRe);
      expect(text, `address leak in ${key}`).not.toMatch(
        /Elm Street|Main St|Oak Ave|Gliniewicz Way/iu,
      );
      expect(text, `non-MA leak in ${key}`).not.toMatch(
        /Harris|Houston|Dallas|Texas Person|stowe/iu,
      );
    }

    // Subsequent run receiving 304 Not Modified serves the sanitized snapshot from the bucket.
    returnNotModified = true;
    const nextCtx = s09Context(bucket, fetcher, {
      runId: 'next-run',
      now: '2026-12-28T12:00:00Z',
    });
    const cached = await loadCivicDataLeads(nextCtx, { state: 'MA', tiers: ['municipal'] });
    expect(streams).toBe(2);
    expect(seenRequests[1]?.conditional).toEqual({
      etag: '"etag-v1"',
      lastModified: 'Sun, 27 Dec 2026 00:00:00 GMT',
    });
    expect(cached.commit).toBe(sha);
    expect(cached.leads).toHaveLength(2);
  });
});
