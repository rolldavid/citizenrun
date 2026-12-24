import { createHash } from 'node:crypto';
import {
  ISSUE_IDS,
  LEGAL_VERSIONS,
  PHOTO_MAX_BYTES,
  civicId,
  looksPersonal,
} from '@citizenrun/shared';
import { incomingUploadKey } from '@citizenrun/shared/storage';
import { marker } from '@citizenrun/shared/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { lookupDistrictsAtPoint } from '../sql/point-lookup.ts';
import {
  candidacyFilings,
  comments,
  people,
  posts,
  pushTokens,
  sessions,
  userDistricts,
  users,
} from '../schema/index.ts';
import {
  FIXTURE_FIELD_MAP,
  FIXTURE_POINT,
  fixtureSquareWkt,
  getTestDb,
  insertCandidacy,
  insertConsent,
  insertConsents,
  insertDataBundle,
  insertDataExport,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertFieldReport,
  insertFilingTrack,
  insertFollow,
  insertForm,
  insertNotification,
  insertOffice,
  insertOfficeScoreSnapshot,
  insertPerson,
  insertPushTicket,
  insertPushToken,
  insertSearchLogRow,
  insertSearchSynonym,
  insertTileVersion,
  insertUnmatchedFiling,
  insertUpload,
  insertUser,
  makeConsent,
  resetDb,
  setUserDistricts,
  setUserIssues,
  insertDonorEntity,
  insertDonorEntityName,
  insertEntityGroup,
  insertEntityLink,
  insertFinanceFilerLink,
  insertMoneyComparison,
  insertMoneyFiler,
  insertMoneyFiling,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  makeDonorEntity,
  makeDonorEntityName,
  makeEntityGroup,
  makeEntityLink,
  makeFinanceFilerLink,
  makeMoneyComparison,
  makeMoneyFiler,
  makeMoneyFiling,
  makeMoneyPersonCycle,
  makeMoneyReceipt,
  makeMoneyScope,
  insertLabelChange,
  insertRecordHold,
  insertRecordNotice,
  insertRecordOverride,
  insertRecordReport,
  makeLabelChange,
  makeRecordHold,
  makeRecordNotice,
  makeRecordOverride,
  makeRecordReport,
  getTestObject,
  insertAiSpend,
  insertBannedIdentity,
  insertComment,
  insertCopyrightStrike,
  insertLegalHold,
  insertLike,
  insertMediaHashBlock,
  insertModerationFlag,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertRemovalRequest,
  insertReport,
  insertRepost,
  insertSuppression,
  makePost,
  FIXTURE_BLURHASH,
  insertClaim,
  insertHelpOffer,
  insertPersonMerge,
  insertSurveyCount,
  makeClaim,
  makeHelpOffer,
  makePersonMerge,
  makeSurveyCount,
} from './index.ts';
import { uuidFloorAt } from './ids.ts';
import { nextSequence } from './sequence.ts';

const NOW = new Date('2026-06-15T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

// The Postgres error under a Drizzle query error: the first error in the cause chain with a code.
function databaseError(error: unknown): { code?: unknown; constraint?: unknown } | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    if ('code' in current && typeof current.code === 'string') {
      return current;
    }
    current = 'cause' in current ? current.cause : null;
  }
  return null;
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (error: unknown) => error,
  );
}

describe('the account factories', () => {
  it('insertUser writes a valid user with a verified email identity', async () => {
    const user = await insertUser(getTestDb(), {}, { now: NOW });
    expect(user.handle?.startsWith('test_')).toBe(true);
    expect(user.email).toContain(marker());
    expect(user.email?.endsWith('@example.test')).toBe(true);
    expect(user).toMatchObject({
      status: 'active',
      role: 'user',
      ageMethod: 'none',
      ageResult: null,
      ageSourceTier: null,
      onboardingStep: 'done',
    });
    expect(user.createdAt.getTime()).toBe(NOW.getTime() - 30 * DAY_MS);
    expect(user.ageCheckedAt?.getTime()).toBe(user.createdAt.getTime());
    expect(user.onboardedAt?.getTime()).toBe(user.createdAt.getTime() + 50_000);
    const identities = await getTestDb().execute<{
      provider: string;
      subject: string;
      email_verified: boolean;
    }>(
      sql`select provider, subject, email_verified from auth_identities where user_id = ${user.id}`,
      'objects',
    );
    expect(identities).toEqual([
      { provider: 'email', subject: user.email?.toLowerCase(), email_verified: true },
    ]);
  });

  it('newAccount makes a user one day old', async () => {
    const user = await insertUser(getTestDb(), { newAccount: true }, { now: NOW });
    expect(user.createdAt.getTime()).toBe(NOW.getTime() - DAY_MS);
  });

  it('insertUser with email null inserts no identity', async () => {
    const user = await insertUser(getTestDb(), { email: null });
    expect(user.email).toBeNull();
    const [found] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from auth_identities where user_id = ${user.id}`,
      'objects',
    );
    expect(found?.n).toBe(0);
  });

  it('insertConsents writes the three agreements at the current versions', async () => {
    const user = await insertUser(getTestDb());
    const rows = await insertConsents(getTestDb(), user.id);
    expect(
      rows.map((row) => ({ kind: row.kind, version: row.version, granted: row.granted })),
    ).toEqual([
      { kind: 'terms', version: LEGAL_VERSIONS.terms, granted: true },
      { kind: 'content_policy', version: LEGAL_VERSIONS.content_policy, granted: true },
      { kind: 'privacy_policy', version: LEGAL_VERSIONS.privacy_policy, granted: true },
    ]);
  });

  it('a consent of a kind no longer asked is still stored, with its own version', async () => {
    const user = await insertUser(getTestDb());
    expect(() => makeConsent({ userId: user.id, kind: 'ai_screening' })).toThrow(RangeError);
    const row = await insertConsent(getTestDb(), {
      userId: user.id,
      kind: 'ai_screening',
      version: '2026-11-25',
      granted: false,
    });
    expect(row).toMatchObject({ kind: 'ai_screening', version: '2026-11-25', granted: false });
  });

  it('an override of terms writes that version', async () => {
    const user = await insertUser(getTestDb());
    const rows = await insertConsents(getTestDb(), user.id, { terms: '2020-01-01' });
    expect(rows.find((row) => row.kind === 'terms')?.version).toBe('2020-01-01');
    expect(rows.find((row) => row.kind === 'content_policy')?.version).toBe(
      LEGAL_VERSIONS.content_policy,
    );
  });

  it('setUserIssues defaults to the first three issues, and replaces earlier picks', async () => {
    const user = await insertUser(getTestDb());
    const picked = async (): Promise<{ issue_id: string; starred: boolean }[]> =>
      getTestDb().execute<{ issue_id: string; starred: boolean }>(
        sql`select issue_id, starred from user_issues where user_id = ${user.id} order by issue_id`,
        'objects',
      );
    await setUserIssues(getTestDb(), user.id);
    expect(await picked()).toEqual(
      ISSUE_IDS.slice(0, 3)
        .map((id) => ({ issue_id: id, starred: false }))
        .sort((a, b) => (a.issue_id < b.issue_id ? -1 : 1)),
    );
    await setUserIssues(getTestDb(), user.id, [{ issueId: 'transit', starred: true }]);
    expect(await picked()).toEqual([{ issue_id: 'transit', starred: true }]);
  });

  it('insertUpload builds the key through L-object-keys', async () => {
    const upload = await insertUpload(getTestDb());
    expect(upload.key).toBe(incomingUploadKey(upload.userId, upload.id, 'image/jpeg'));
    expect(upload.maxBytes).toBe(PHOTO_MAX_BYTES);
    expect(upload).toMatchObject({
      kind: 'photo',
      purpose: 'avatar',
      platform: 'ios',
      contentType: 'image/jpeg',
      declaredBytes: 500_000,
      consumedAt: null,
      objectDeletedAt: null,
    });
    const [owner] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from users where id = ${upload.userId}`,
      'objects',
    );
    expect(owner?.n).toBe(1);
  });

  it('insertDataExport ready has a key and an expiry 24 hours after ready_at', async () => {
    const queued = await insertDataExport(getTestDb(), {}, { now: NOW });
    expect(queued).toMatchObject({ status: 'queued', objectKey: null, readyAt: null });
    const ready = await insertDataExport(getTestDb(), { status: 'ready' }, { now: NOW });
    expect(ready.objectKey).toBe(`exports/${ready.userId}/${ready.id}.json`);
    expect(ready.readyAt?.getTime()).toBe(NOW.getTime());
    expect(ready.expiresAt?.getTime()).toBe(NOW.getTime() + DAY_MS);
  });

  it('the factory sequence restarts after resetDb', async () => {
    const handles = async (): Promise<(string | null)[]> => {
      const first = await insertUser(getTestDb());
      const second = await insertUser(getTestDb());
      return [first.handle, second.handle];
    };
    const firstRun = await handles();
    await resetDb();
    expect(await handles()).toEqual(firstRun);
  });

  it('a check constraint refuses a stand-in', async () => {
    expect(databaseError(await failure(insertUser(getTestDb(), { handle: 'ab' })))).toMatchObject({
      code: '23514',
      constraint: 'users_handle_check',
    });
    const user = await insertUser(getTestDb());
    expect(
      databaseError(
        await failure(
          insertUpload(getTestDb(), {
            userId: user.id,
            contentType: 'image/heic',
            key: `incoming/${user.id}/fixture.heic`,
          }),
        ),
      ),
    ).toMatchObject({ code: '23514', constraint: 'uploads_content_type_check' });
  });
});

describe('the civic factories', () => {
  it('insertDistrict builds parts, display and hashes', async () => {
    const district = await insertDistrict(getTestDb());
    expect(district.geometryQuality).toBe('exact');
    expect(district.geomHash).toMatch(/^[0-9a-f]{64}$/);
    expect(district.outlineBbox).toHaveLength(4);
    expect(district.outlineBbox?.every((value) => Number.isFinite(value))).toBe(true);
    expect('geom' in district).toBe(false);
    expect('labelPoint' in district).toBe(false);
    const [row] = await getTestDb().execute<{
      parts: number;
      band3: number;
      inside: boolean;
      hash: boolean;
    }>(
      sql`select (select count(*)::int from district_parts where district_id = d.id) as parts,
                 (select count(*)::int from district_display
                   where district_id = d.id and zoom_band = 3) as band3,
                 st_within(d.label_point, st_geomfromtext(${fixtureSquareWkt(0)}, 4326)) as inside,
                 d.geom_hash = encode(sha256(st_asbinary(d.geom)), 'hex') as hash
          from districts d where d.id = ${district.id}`,
      'objects',
    );
    expect(row).toEqual({ parts: 1, band3: 1, inside: true, hash: true });
  });

  it('the first district contains the default fixture point', async () => {
    const first = await insertDistrict(getTestDb());
    expect((await lookupDistrictsAtPoint(getTestDb(), FIXTURE_POINT)).map((row) => row.id)).toEqual(
      [first.id],
    );
    await resetDb();
    await insertUser(getTestDb());
    const office = await insertOffice(getTestDb());
    expect((await lookupDistrictsAtPoint(getTestDb(), FIXTURE_POINT)).map((row) => row.id)).toEqual(
      [office.districtId],
    );
  });

  it('an approximate district has no geometry', async () => {
    const district = await insertDistrict(getTestDb(), { geometryQuality: 'county_approx' });
    expect(district).toMatchObject({ geomHash: null, outlineBbox: null });
    const [row] = await getTestDb().execute<{
      geom: boolean;
      label: boolean;
      parts: number;
      display: number;
    }>(
      sql`select d.geom is null as geom, d.label_point is null as label,
                 (select count(*)::int from district_parts where district_id = d.id) as parts,
                 (select count(*)::int from district_display where district_id = d.id) as display
          from districts d where d.id = ${district.id}`,
      'objects',
    );
    expect(row).toEqual({ geom: true, label: true, parts: 0, display: 0 });
  });

  it('insertFilingTrack recomputes the headline deadline', async () => {
    const track = await insertFilingTrack(getTestDb(), {}, { now: NOW });
    expect(track).toMatchObject({
      track: 'nonpartisan',
      opensOn: '2026-08-14',
      closesOn: '2026-08-28',
      closesTime: null,
      basis: 'computed',
      sourceUrl: 'https://example.test/fixture-source',
      quote: 'Fixture quote.',
      confidence: 'medium',
    });
    const [election] = await getTestDb().execute<{
      source_key: string;
      election_date: string;
      opens: string;
      deadline: string;
      basis: string;
    }>(
      sql`select source_key, election_date::text as election_date, filing_opens::text as opens,
                 filing_deadline::text as deadline, deadline_basis as basis
          from elections where id = ${track.electionId}`,
      'objects',
    );
    expect(election).toMatchObject({
      election_date: '2026-10-13',
      opens: '2026-08-14',
      deadline: '2026-08-28',
      basis: 'computed',
    });
    expect(track.sourceKey).toBe(`${election?.source_key ?? ''}|nonpartisan`);
  });

  it('civic ids derive from the source key', async () => {
    const office = await insertOffice(getTestDb(), { sourceKey: 'fixture:offices:x' });
    expect(office.id).toBe(civicId('offices', 'fixture:offices:x'));
    const district = await insertDistrict(getTestDb());
    expect(district.sourceKey).toMatch(/^fixture:districts:\d+$/);
    expect(district.id).toBe(civicId('districts', district.sourceKey));
  });

  it('facts default to null', async () => {
    const office = await insertOffice(getTestDb());
    const operational = new Set([
      'id',
      'sourceKey',
      'slug',
      'tileId',
      'jurisdictionId',
      'districtId',
      'officeTypeId',
      'state',
      'title',
      'placeholder',
      'seats',
      // Says that `seats` is a stated number: true for every row that does not say otherwise (D-1111).
      'seatsKnown',
      'fieldMeta',
      'overrides',
      'changedAt',
      'updatedAt',
      'createdAt',
    ]);
    const facts = Object.entries(office).filter(([name]) => !operational.has(name));
    expect(facts.length).toBeGreaterThan(40);
    expect(facts.filter(([, value]) => value !== null)).toEqual([]);
    expect(office).toMatchObject({
      state: 'ZZ',
      placeholder: false,
      seats: 1,
      seatsKnown: true,
      fieldMeta: {},
      overrides: {},
      officeTypeId: 'attorney-general',
    });
  });

  it('the district ordinal restarts after resetDb', async () => {
    const western = async (): Promise<number[]> => {
      const made = [await insertDistrict(getTestDb()), await insertDistrict(getTestDb())];
      const found: number[] = [];
      for (const district of made) {
        const [row] = await getTestDb().execute<{ west: number }>(
          sql`select round(st_xmin(geom)::numeric, 3)::float8 as west from districts
              where id = ${district.id}`,
          'objects',
        );
        found.push(row?.west ?? Number.NaN);
      }
      return found;
    };
    expect(await western()).toEqual([-40, -39.98]);
    await resetDb();
    expect(await western()).toEqual([-40, -39.98]);
  });
});

describe('the remaining civic factories', () => {
  it('insertCandidacy writes its first filing row', async () => {
    const person = await insertPerson(getTestDb());
    const election = await insertElection(getTestDb(), {}, { now: NOW });
    const candidacy = await insertCandidacy(
      getTestDb(),
      { personId: person.id, electionId: election.id },
      { now: NOW },
    );
    expect(candidacy.filingKey).toMatch(
      new RegExp(`^ZZ\\|fixture\\|${election.electionDate}\\|fixture office\\|Fixture Person\\d+$`),
    );
    expect(candidacy.id).toBe(civicId('candidacies', candidacy.filingKey));
    expect(candidacy).toMatchObject({
      source: 'fixture',
      status: 'filed',
      rawName: person.name,
      firstName: person.firstName,
      lastName: person.lastName,
      party: null,
      filedOn: null,
      sourceUrl: null,
      matchConfidence: null,
      statusHistory: [],
      overrides: {},
    });
    const filings = await getTestDb()
      .select()
      .from(candidacyFilings)
      .where(eq(candidacyFilings.candidacyId, candidacy.id));
    expect(filings).toHaveLength(1);
    expect(filings[0]).toMatchObject({
      filingKey: candidacy.filingKey,
      source: 'fixture',
      status: 'filed',
      goneAt: null,
    });
  });

  it('insertUnmatchedFiling holds only allow-listed fields', async () => {
    const row = await insertUnmatchedFiling(getTestDb(), {}, { now: NOW });
    expect(Object.keys(row.raw).sort()).toEqual(
      [
        'name',
        'first_name',
        'middle_name',
        'last_name',
        'suffix',
        'office_text',
        'district_text',
        'jurisdiction_text',
        'party',
        'filed_on',
        'status',
        'election_date',
        'source_url',
      ].sort(),
    );
    for (const value of Object.values(row.raw)) {
      expect(value === null || typeof value === 'string').toBe(true);
      if (typeof value === 'string') {
        expect(looksPersonal(value), value).toBe(false);
      }
    }
    expect(row.raw).toMatchObject({
      first_name: 'Fixture',
      last_name: 'Unmatched',
      election_date: '2026-06-15',
      source_url: 'https://example.test/fixture-list',
    });
    expect(row.filingKey).toMatch(
      /^ZZ\|fixture\|2026-06-15\|fixture office\|Fixture Unmatched \d+$/,
    );
    expect(row.id).toBe(civicId('unmatched_filings', row.filingKey));
    expect(row).toMatchObject({ kind: 'filing', source: 'fixture', state: 'ZZ', decidedBy: null });
  });

  it('insertFieldReport carries the marker in its message', async () => {
    const report = await insertFieldReport(getTestDb(), {}, { now: NOW });
    expect(report.message).toBe(`Fixture note ${marker()}`);
    expect(report).toMatchObject({
      field: null,
      sourceUrl: null,
      status: 'open',
      exportedAt: null,
      decidedBy: null,
      decidedAt: null,
    });
    expect(report.userId).not.toBeNull();
  });

  it('two bundles of one test have different versions', async () => {
    const first = await insertDataBundle(getTestDb(), {}, { now: NOW });
    const second = await insertDataBundle(getTestDb(), {}, { now: NOW });
    expect(first.version).not.toBe(second.version);
    for (const bundle of [first, second]) {
      expect(bundle.version).toMatch(/^20260615T12\d{4}Z-full$/);
      expect(bundle).toMatchObject({ kind: 'full', status: 'loaded', stats: null });
      expect(bundle.loadedAt?.getTime()).toBe(NOW.getTime());
    }
  });

  it("setUserDistricts replaces the user's rows", async () => {
    const user = await insertUser(getTestDb(), {}, { now: NOW });
    const [byDefault] = await setUserDistricts(getTestDb(), user.id);
    expect(byDefault?.userId).toBe(user.id);
    const one = await insertDistrict(getTestDb());
    const two = await insertDistrict(getTestDb());

    await setUserDistricts(getTestDb(), user.id, [one.id, two.id]);

    const stored = await getTestDb()
      .select({ districtId: userDistricts.districtId })
      .from(userDistricts)
      .where(eq(userDistricts.userId, user.id));
    expect(stored.map((row) => row.districtId).sort()).toEqual([one.id, two.id].sort());
    await setUserDistricts(getTestDb(), user.id, []);
    expect(
      await getTestDb().select().from(userDistricts).where(eq(userDistricts.userId, user.id)),
    ).toEqual([]);
  });

  it('insertFollow of an office', async () => {
    const follow = await insertFollow(getTestDb(), {}, { now: NOW });
    expect(follow.targetType).toBe('office');
    const [office] = await getTestDb().execute<{ id: string }>(
      sql`select id from offices where id = ${follow.targetId}`,
      'objects',
    );
    expect(office?.id).toBe(follow.targetId);
    const [follower] = await getTestDb()
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, follow.followerId));
    expect(follower?.status).toBe('active');
  });
});

describe('the search, snapshot and tile version factories', () => {
  it('insert valid rows with no override', async () => {
    const synonym = await insertSearchSynonym(getTestDb());
    expect(synonym.term).toMatch(/^fixture\d+$/);
    expect(synonym.expandsTo).toEqual(['fixture']);

    const logged = await insertSearchLogRow(getTestDb());
    expect(logged).toMatchObject({
      query: 'fixture query',
      resultCount: null,
      powerScores: null,
      resultOfficeIds: null,
      clickedOfficeId: null,
    });
    expect(logged.createdAt).toBeInstanceOf(Date);
    const dated = await insertSearchLogRow(getTestDb(), { createdAt: NOW });
    expect(dated.createdAt.getTime()).toBe(NOW.getTime());
    expect(dated.id).toBeGreaterThan(logged.id);

    const snapshot = await insertOfficeScoreSnapshot(getTestDb(), {}, { now: NOW });
    expect(snapshot).toMatchObject({
      takenOn: '2026-06-15',
      ease: null,
      easeInputs: null,
      votesToWin: null,
    });
    const [election] = await getTestDb().execute<{ office_id: string }>(
      sql`select office_id::text as office_id from elections where id = ${snapshot.electionId}`,
      'objects',
    );
    expect(election?.office_id).toBe(snapshot.officeId);

    const tileVersion = await insertTileVersion(getTestDb());
    expect(tileVersion.version).toBe(tileVersion.id.replaceAll('-', '').slice(0, 12));
    expect(tileVersion).toMatchObject({
      status: 'warming',
      bundleId: null,
      activatedAt: null,
      retiredAt: null,
    });
  });

  it('a snapshot of a given office gets an election of that office', async () => {
    const office = await insertOffice(getTestDb());
    const snapshot = await insertOfficeScoreSnapshot(getTestDb(), { officeId: office.id });
    expect(snapshot.officeId).toBe(office.id);
    const election = await insertElection(getTestDb(), {
      officeId: office.id,
      electionDate: '2030-11-05',
    });
    const second = await insertOfficeScoreSnapshot(getTestDb(), { electionId: election.id });
    expect(second).toMatchObject({ officeId: office.id, electionId: election.id });
  });

  it('tile versions made one after another never share a version', async () => {
    const made = [];
    for (let index = 0; index < 20; index += 1) {
      made.push(await insertTileVersion(getTestDb()));
    }
    expect(new Set(made.map((row) => row.version)).size).toBe(made.length);
  });
});

describe('the run and notification factories', () => {
  async function count(table: string): Promise<number> {
    const rows = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(table)}`,
      'objects',
    );
    return rows[0]?.n ?? 0;
  }

  it('insertDeclaration writes a private declaration with its parents', async () => {
    const declaration = await insertDeclaration(getTestDb(), {}, { now: NOW });
    expect(declaration).toMatchObject({
      isPublic: false,
      ballotLine: null,
      planState: {},
      nameInAlerts: false,
      electionId: null,
      candidacyId: null,
      announcedAt: null,
      hiddenAt: null,
      endedAt: null,
    });
    expect(declaration.createdAt.getTime()).toBe(NOW.getTime());
    expect(await count('declarations')).toBe(1);
    expect(await count('users')).toBe(1);
    expect(await count('offices')).toBe(1);
    const [user] = await getTestDb()
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, declaration.userId));
    expect(user?.id).toBe(declaration.userId);
  });

  it('insertDeclaration with public true sets announced_at', async () => {
    const createdAt = new Date(NOW.getTime() - DAY_MS);
    const declaration = await insertDeclaration(getTestDb(), { public: true, createdAt });
    expect(declaration.isPublic).toBe(true);
    expect(declaration.announcedAt?.getTime()).toBe(createdAt.getTime());
    expect(declaration.createdAt.getTime()).toBe(createdAt.getTime());
  });

  it('insertForm writes a link-only fixture form keyed by civicId', async () => {
    const form = await insertForm(getTestDb(), {}, { now: NOW });
    expect(form.sourceKey).toBe('fixture:forms:1');
    expect(form.id).toBe(civicId('forms', 'fixture:forms:1'));
    expect(form).toMatchObject({
      state: 'ZZ',
      kind: 'declaration',
      title: 'Fixture Form 1',
      status: 'link_only',
      sourceUrl: 'https://example.test/fixture-form.pdf',
      fieldMap: null,
      checkByHand: false,
      officeTypeId: null,
      jurisdictionId: null,
      ballotLine: null,
    });
    expect(form.sha256).toBe(createHash('sha256').update('fixture-form-1').digest('hex'));
    expect(form.objectKey).toBe(`civic/forms/${form.sha256}.pdf`);
    expect(form.checkedAt.getTime()).toBe(NOW.getTime());

    const fillable = await insertForm(getTestDb(), { status: 'fillable' });
    expect(fillable.status).toBe('fillable');
    expect(fillable.fieldMap).toEqual(FIXTURE_FIELD_MAP);
  });

  it('insertNotification pins changed deadlines and claim prompts', async () => {
    const user = await insertUser(getTestDb());
    const pinned: Record<string, boolean> = {};
    for (const type of ['deadline_changed', 'claim_prompt', 'deadline_reminder']) {
      const row = await insertNotification(getTestDb(), {
        userId: user.id,
        type,
        target: { type: 'election', id: civicId('elections', 'fixture:elections:1') },
      });
      pinned[type] = row.pinned;
      expect(row).toMatchObject({
        actorId: null,
        groupKey: null,
        dedupeKey: null,
        readAt: null,
        pushedAt: null,
      });
    }
    expect(pinned).toEqual({
      deadline_changed: true,
      claim_prompt: true,
      deadline_reminder: false,
    });
  });

  it('insertPushToken carries the marker and a session', async () => {
    const token = await insertPushToken(getTestDb(), {}, { now: NOW });
    expect(token.token).toMatch(/^ExponentPushToken\[PRIVMARK[0-9a-f]{12}\d+\]$/);
    expect(token.token).toContain(marker());
    expect(token).toMatchObject({ platform: 'ios', timezone: 'America/Chicago' });
    expect(token.lastSeenAt.getTime()).toBe(NOW.getTime());
    const [session] = await getTestDb()
      .select({ userId: sessions.userId })
      .from(sessions)
      .where(eq(sessions.id, token.sessionId));
    expect(session?.userId).toBe(token.userId);
  });

  it('insertPushTicket creates its token on demand', async () => {
    const ticket = await insertPushTicket(getTestDb(), {}, { now: NOW });
    expect(ticket.ticketId).toMatch(/^fixture-ticket-\d+$/);
    expect(ticket.notificationId).toBeNull();
    expect(ticket.sentAt.getTime()).toBe(NOW.getTime());
    const tokens = await getTestDb().select({ token: pushTokens.token }).from(pushTokens);
    expect(tokens).toEqual([{ token: ticket.token }]);
  });

  it('the factory sequence restarts after resetDb', async () => {
    const body = async (): Promise<string[]> => {
      const ticket = await insertPushTicket(getTestDb());
      const form = await insertForm(getTestDb());
      return [ticket.ticketId, form.sourceKey];
    };
    const firstRun = await body();
    await resetDb();
    expect(await body()).toEqual(firstRun);
  });
});

const FUNDING_TABLES = [
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'money_filings',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'record_reports',
  'record_holds',
  'record_overrides',
  'label_changes',
  'record_notices',
] as const;

async function fundingRowCount(): Promise<number> {
  let total = 0;
  for (const table of FUNDING_TABLES) {
    const [found] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(table)}`,
      'objects',
    );
    total += found?.n ?? 0;
  }
  return total;
}

describe('the funding factories', () => {
  it('each insert writes a complete row with only defaults', async () => {
    const db = getTestDb();
    const ctx = { now: NOW };
    const group = await insertEntityGroup(db, {}, ctx);
    expect(group).toMatchObject({ reviewedOn: '2026-06-15', retiredAt: null });
    expect(group.sourceKey).toMatch(/^group:fixture-group-[0-9]+$/);
    expect(group.name).toMatch(/^FIXTURE GROUP [0-9]+$/);
    expect(group.id).toBe(civicId('entity_groups', group.sourceKey));

    const entity = await insertDonorEntity(db);
    expect(entity.fecCommitteeId).toMatch(/^C999999[0-9]{2}$/);
    expect(entity).toMatchObject({
      entityType: 'fec_committee',
      scope: 'federal',
      sourceKey: `fec:${entity.fecCommitteeId ?? ''}`,
      fecCommitteeType: 'Q',
      fecDesignation: 'U',
      isLobbyistRegistrant: false,
      isConduit: false,
      isPlatform: false,
      isMajor: false,
      displayName: null,
      groupId: null,
      fieldMeta: {},
    });
    expect(entity.nameAsFiled).toMatch(/^FIXTURE COMMITTEE [0-9]+$/);
    expect(entity.id).toBe(civicId('donor_entities', entity.sourceKey));

    const organisation = await insertDonorEntity(db, { kind: 'organisation' });
    expect(organisation).toMatchObject({
      entityType: 'organisation',
      fecCommitteeId: null,
      fecCommitteeType: null,
      isConduit: null,
      isMajor: null,
    });
    expect(organisation.sourceKey).toMatch(/^org:fixture-org-[0-9]+$/);

    const name = await insertDonorEntityName(db);
    const [named] = await db.execute<{ name_as_filed: string }>(
      sql`select name_as_filed from donor_entities where id = ${name.entityId}`,
      'objects',
    );
    expect(name).toMatchObject({ spelling: named?.name_as_filed, source: 'fec_master' });

    const link = await insertEntityLink(db, {}, ctx);
    expect(link).toMatchObject({ linkType: 'connected_org', cycle: null, amountCents: null });
    expect(link.sourceKey).toMatch(/^fec:C999999[0-9]{2}\|connected_org\|fec:C999999[0-9]{2}\|$/);
    expect(link.sourceUrl).toMatch(/^https:\/\/www\.fec\.gov\/data\/committee\/C999999[0-9]{2}\/$/);

    const scope = await insertMoneyScope(db, {}, ctx);
    expect(scope).toMatchObject({
      scope: 'federal',
      sourceKey: 'federal',
      topicLinesLive: false,
      cycles: [2024, 2026],
      currentCycle: 2026,
      windowRule: 'fec_period',
      officialHosts: null,
      totalsAsFiled: false,
      periods: [
        { cycle: 2024, summary_through: null, spending_through: null },
        { cycle: 2026, summary_through: null, spending_through: null },
      ],
      ruleM: {
        direct_cents: 50000000,
        independent_cents: 100000000,
        earmarked_cents: 100000000,
        window: 'current_or_previous_cycle',
        kept_for: 'cycle_and_next',
        excluded: ['party', 'candidate', 'leadership_pac', 'platform'],
      },
    });
    expect(scope.checkedAt.getTime()).toBe(NOW.getTime());

    const filer = await insertMoneyFiler(db);
    expect(filer).toMatchObject({ cycle: 2026, line23Status: 'no_report', fileNumbers: [] });
    expect(filer.sourceKey).toMatch(/^fec:C999999[0-9]{2}\|2026$/);

    const filing = await insertMoneyFiling(db);
    expect(filing).toMatchObject({ filerCommitteeId: 'C99999901', form: 'F3X', amends: null });
    expect(filing.fileNumber).toBeGreaterThan(90000000);

    const financeLink = await insertFinanceFilerLink(db);
    expect(financeLink).toMatchObject({
      scope: 'federal',
      cycle: 2026,
      filerKind: 'fec_candidate',
      method: 'congress_legislators',
      reviewedOn: null,
    });
    expect(financeLink.fecCandidateId).toMatch(/^H9ZZ[0-9]{5}$/);
    expect(financeLink.sourceKey).toMatch(/^fixture:people:[0-9]+\|H9ZZ[0-9]{5}\|2026$/);

    const receipt = await insertMoneyReceipt(db, {}, ctx);
    expect(receipt).toMatchObject({
      scope: 'federal',
      cycle: 2026,
      channel: 'direct',
      recipientKind: 'campaign',
      amountNetCents: 100000,
      grossCents: 100000,
      voidsCents: 0,
      refundsCents: 0,
      count: 1,
      countKind: 'contributions',
      smallGroup: false,
      builtFrom: 'bulk_pas2',
      earmarkText: false,
      matchedByName: false,
      through: '2026-06-15',
      sourceFiles: [90000001],
      filerStatus: 'complete',
    });
    expect(receipt.recipientCommitteeId).toMatch(/^C999998[0-9]{2}$/);
    expect(receipt.sourceKey).toBe(
      `fec:2026:${receipt.recipientCommitteeId ?? ''}:${receipt.committeeId ?? ''}:direct`,
    );
    expect(receipt.sourceUrl).toBe(
      `https://www.fec.gov/data/committee/${receipt.committeeId ?? ''}/?cycle=2026`,
    );
    expect(receipt.id).toBe(civicId('money_receipts', receipt.sourceKey));

    const personCycle = await insertMoneyPersonCycle(db);
    expect(personCycle).toMatchObject({
      scope: 'federal',
      cycle: 2026,
      windowFirstCycle: 2026,
      role: 'officeholder',
      linkedCommittees: [],
      candidateIds: [],
      candidateIdsChecked: false,
      campaignReportFiled: false,
      coverage: 'no_committee_link',
      totalReceiptsCents: null,
      platformTotals: [],
    });
    expect(personCycle.sourceKey).toMatch(/\|federal\|2026$/);

    const comparison = await insertMoneyComparison(db);
    expect(comparison).toMatchObject({
      cycle: 2026,
      channel: 'earmarked_through',
      campaignGroup: 'house',
      campaignsCount: 0,
      medianCents: null,
    });
    expect(comparison.sourceKey).toMatch(/^fec:C999999[0-9]{2}\|2026\|earmarked_through\|house$/);

    const report = await insertRecordReport(db, {}, ctx);
    expect(report).toMatchObject({
      channel: 'app',
      targetType: 'money_row',
      targetKey: 'fec:2026:C99999801:C99999901:direct',
      sourceUrl: 'https://www.fec.gov/data/committee/C99999901/?cycle=2026',
      sourceHost: 'www.fec.gov',
      reason: 'wrong_value',
      status: 'open',
      electionWindow: false,
      removalRequestId: null,
      sourceCheck: null,
      resolution: null,
      decidedAt: null,
      decidedBy: null,
    });
    expect(report.targetId).not.toBeNull();
    expect(report.dueAt.getTime()).toBe(NOW.getTime() + 7 * DAY_MS);
    const [reporter] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from users where id = ${report.reporterId}`,
      'objects',
    );
    expect(reporter?.n).toBe(1);

    const hold = await insertRecordHold(db);
    expect(hold).toMatchObject({
      targetType: 'money_row',
      targetKey: 'fec:2026:C99999801:C99999901:direct',
      status: 'active',
      placedBy: 'admin',
      reportId: null,
      placedByUser: null,
      releasedAt: null,
    });

    const override = await insertRecordOverride(db, {
      targetKey: 'fec:2026:C99999802:C99999902:direct',
    });
    expect(override).toMatchObject({
      targetType: 'money_row',
      action: 'withdraw',
      value: { target_type: 'money_row', action: 'withdraw' },
      sourceUrl: null,
      status: 'active',
      retiredAt: null,
    });

    const change = await insertLabelChange(db, {}, ctx);
    const [changed] = await db.execute<{ source_key: string }>(
      sql`select source_key from donor_entities where id = ${change.entityId}`,
      'objects',
    );
    expect(change).toMatchObject({
      bundleKind: 'money',
      subjectType: 'entity_display_name',
      subjectKey: changed?.source_key,
      oldValue: null,
      reason: 'owner_review',
      changedOn: '2026-06-15',
    });
    expect(change.newValue).toEqual({
      display_name: expect.stringMatching(/^Fixture Display [0-9]+$/) as string,
    });
    expect(change.sourceKey).toBe(`entity_display_name|${changed?.source_key ?? ''}|2026-06-15|1`);
    expect(change.id).toBe(civicId('label_changes', change.sourceKey));

    const notice = await insertRecordNotice(db);
    expect(notice).toMatchObject({
      kind: 'body_go_live',
      addressee: 'clerk',
      delivery: 'no_address',
      contactRef: null,
      sentAt: null,
      sentBy: null,
    });
    expect(notice.bodyId).not.toBeNull();
  });

  it('insertRecordReport carries the marker in its note', async () => {
    const report = await insertRecordReport(getTestDb());
    expect(report.note).toBe(`Fixture record report ${marker()}`);
  });

  it('a dispute row created at a given time takes an id of that time', () => {
    const createdAt = new Date('2026-06-15T12:00:00.000Z');
    const ids = [
      makeRecordReport({ createdAt }).id,
      makeRecordHold({ createdAt }).id,
      makeRecordOverride({ createdAt }).id,
      makeRecordNotice({ createdAt }).id,
    ];
    for (const id of ids) {
      expect(id.slice(0, 13)).toBe(uuidFloorAt(createdAt).slice(0, 13));
    }
  });

  it('each make writes nothing', async () => {
    const made = [
      makeEntityGroup(),
      makeDonorEntity(),
      makeDonorEntity({ kind: 'organisation' }),
      makeDonorEntityName(),
      makeEntityLink(),
      makeMoneyScope(),
      makeMoneyFiler(),
      makeMoneyFiling(),
      makeFinanceFilerLink(),
      makeMoneyReceipt(),
      makeMoneyPersonCycle(),
      makeMoneyComparison(),
      makeRecordReport(),
      makeRecordHold(),
      makeRecordOverride(),
      makeLabelChange(),
      makeRecordNotice(),
    ];
    expect(made).toHaveLength(17);
    expect(await fundingRowCount()).toBe(0);
    expect(made[1]).toMatchObject({ entityType: 'fec_committee', fecDesignation: 'U' });
  });

  it('a committee id takes a two-digit sequence', () => {
    while (nextSequence() < 98) {
      // advance the factory sequence to 98
    }
    expect(makeDonorEntity().fecCommitteeId).toBe('C99999999');
    expect(() => makeDonorEntity()).toThrow(RangeError);
  });
});

describe('the social and moderation factories', () => {
  type Counters = {
    likeCount: number;
    commentCount: number;
    repostCount: number;
    rankedLikeCount: number;
    rankedCommentCount: number;
    rankedRepostCount: number;
  };

  async function countersOf(postId: string): Promise<Counters> {
    const [row] = await getTestDb()
      .select({
        likeCount: posts.likeCount,
        commentCount: posts.commentCount,
        repostCount: posts.repostCount,
        rankedLikeCount: posts.rankedLikeCount,
        rankedCommentCount: posts.rankedCommentCount,
        rankedRepostCount: posts.rankedRepostCount,
      })
      .from(posts)
      .where(eq(posts.id, postId));
    if (row === undefined) {
      throw new Error('No such post.');
    }
    return row;
  }

  const ZERO: Counters = {
    likeCount: 0,
    commentCount: 0,
    repostCount: 0,
    rankedLikeCount: 0,
    rankedCommentCount: 0,
    rankedRepostCount: 0,
  };

  it('insertPost writes a live fixture post with its author', async () => {
    const db = getTestDb();
    const post = await insertPost(db);
    expect(post.kind).toBe('post');
    expect(post.status).toBe('live');
    expect(post.caption).toContain(marker());
    expect(post.repostOf).toBeNull();
    expect(post.removedAt).toBeNull();
    expect(await countersOf(post.id)).toEqual(ZERO);
    const [author] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, post.authorId));
    expect(author?.id).toBe(post.authorId);
    const removed = await insertPost(db, { status: 'removed' }, { now: NOW });
    expect(removed.removedAt?.getTime()).toBe(NOW.getTime());
    expect(() => makePost({ repostOf: post.id })).toThrow('use insertRepost');
  });

  it('insertPost with a shared office writes an office share', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const share = await insertPost(db, { sharedOfficeId: office.id });
    expect(share.kind).toBe('repost');
    expect(share.sharedOfficeId).toBe(office.id);
    expect(share.repostOf).toBeNull();
    expect(share.caption).toBeNull();
    const [moved] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from posts
          where like_count + comment_count + repost_count
              + ranked_like_count + ranked_comment_count + ranked_repost_count > 0`,
      'objects',
    );
    expect(moved?.n).toBe(0);
  });

  it("insertRepost moves the original's counters", async () => {
    const db = getTestDb();
    const original = await insertPost(db);
    const repost = await insertRepost(db, { original });
    expect(repost.kind).toBe('repost');
    expect(repost.repostOf).toBe(original.id);
    expect(repost.caption).toBeNull();
    expect(await countersOf(original.id)).toEqual({
      ...ZERO,
      repostCount: 1,
      rankedRepostCount: 1,
    });

    const newcomer = await insertUser(db, { newAccount: true });
    await insertRepost(db, { original: original.id, authorId: newcomer.id });
    expect(await countersOf(original.id)).toEqual({
      ...ZERO,
      repostCount: 2,
      rankedRepostCount: 1,
    });

    await insertRepost(db, { original, status: 'held' });
    expect(await countersOf(original.id)).toEqual({
      ...ZERO,
      repostCount: 2,
      rankedRepostCount: 1,
    });
    expect(await countersOf(repost.id)).toEqual(ZERO);
  });

  it('insertLike moves the counters once', async () => {
    const db = getTestDb();
    const post = await insertPost(db);
    const liker = await insertUser(db);
    const like = await insertLike(db, { userId: liker.id, postId: post.id });
    expect(like.userId).toBe(liker.id);
    expect(await countersOf(post.id)).toEqual({ ...ZERO, likeCount: 1, rankedLikeCount: 1 });
    await insertLike(db, { userId: liker.id, postId: post.id });
    expect(await countersOf(post.id)).toEqual({ ...ZERO, likeCount: 1, rankedLikeCount: 1 });
    const newcomer = await insertUser(db, { newAccount: true });
    await insertLike(db, { userId: newcomer.id, postId: post.id });
    expect(await countersOf(post.id)).toEqual({ ...ZERO, likeCount: 2, rankedLikeCount: 1 });
  });

  it('insertComment moves the counters only when live', async () => {
    const db = getTestDb();
    const post = await insertPost(db);
    const live = await insertComment(db, { postId: post.id });
    expect(live.status).toBe('live');
    expect(live.body).toContain(marker());
    expect(live.parentId).toBeNull();
    expect(await countersOf(post.id)).toEqual({ ...ZERO, commentCount: 1, rankedCommentCount: 1 });
    await insertComment(db, { postId: post.id, status: 'pending' });
    expect(await countersOf(post.id)).toEqual({ ...ZERO, commentCount: 1, rankedCommentCount: 1 });
    const newcomer = await insertUser(db, { newAccount: true });
    await insertComment(db, { postId: post.id, authorId: newcomer.id });
    expect(await countersOf(post.id)).toEqual({ ...ZERO, commentCount: 2, rankedCommentCount: 1 });
    const [stored] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(comments)
      .where(eq(comments.postId, post.id));
    expect(stored?.n).toBe(3);
  });

  it('insertPostMedia takes the next position and the fixed keys', async () => {
    const db = getTestDb();
    const post = await insertPost(db);
    const first = await insertPostMedia(db, { postId: post.id });
    const second = await insertPostMedia(db, { postId: post.id });
    expect([first.position, second.position]).toEqual([0, 1]);
    expect(first.kind).toBe('image');
    expect(first.objectKey).toBe(`posts/${post.id}/${first.id}/1080.jpg`);
    expect(first.thumbKey).toBe(`posts/${post.id}/${first.id}/320.jpg`);
    expect(first.posterKey).toBeNull();
    expect([first.width, first.height, first.blurhash]).toEqual([1080, 1350, FIXTURE_BLURHASH]);
    expect(first.durationMs).toBeNull();
    expect(first.uploadId).toBeNull();

    const video = await insertPostMedia(db, { kind: 'video' });
    expect(video.position).toBe(0);
    expect(video.objectKey).toBe(`posts/${video.postId}/${video.id}/720.mp4`);
    expect(video.thumbKey).toBe(`posts/${video.postId}/${video.id}/320.jpg`);
    expect(video.posterKey).toBe(`posts/${video.postId}/${video.id}/poster.jpg`);
    expect([video.width, video.height, video.durationMs]).toEqual([720, 1280, 10_000]);

    const unfinished = await insertPostMedia(db, { unfinished: true });
    expect([
      unfinished.width,
      unfinished.height,
      unfinished.blurhash,
      unfinished.durationMs,
    ]).toEqual([null, null, null, null]);

    const stored = await insertPostMedia(db, { withObject: true });
    const jpegMagic = [0xff, 0xd8, 0xff];
    const object = await getTestObject('media', stored.objectKey);
    expect([...(object ?? new Uint8Array()).slice(0, 3)]).toEqual(jpegMagic);
    const thumb = await getTestObject('media', stored.thumbKey ?? '');
    expect([...(thumb ?? new Uint8Array()).slice(0, 3)]).toEqual(jpegMagic);

    await expect(insertPostMedia(db, { kind: 'video', withObject: true })).rejects.toThrow(
      'withObject supports images only',
    );
  });

  it('insertPostTag tags an office, a person or a user made on demand', async () => {
    const db = getTestDb();
    const office = await insertPostTag(db);
    expect(office.targetType).toBe('office');
    const person = await insertPostTag(db, { targetType: 'person' });
    expect(person.targetType).toBe('person');
    const user = await insertPostTag(db, { targetType: 'user' });
    const [tagged] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, user.targetId));
    expect(tagged?.id).toBe(user.targetId);
  });

  it('insertReport and the private fields', async () => {
    const db = getTestDb();
    const report = await insertReport(db);
    expect(report.note).toContain(marker());
    expect([report.targetType, report.reason, report.status]).toEqual(['post', 'spam', 'open']);
    expect(report.decidedAt).toBeNull();
    const dismissed = await insertReport(db, { status: 'dismissed' }, { now: NOW });
    expect(dismissed.decidedAt?.getTime()).toBe(NOW.getTime());
    const request = await insertRemovalRequest(db);
    expect(request.requesterName).toContain(marker());
    expect(request.requesterContact).toContain(marker());
    expect(request.requesterContact?.endsWith('@example.test')).toBe(true);
    expect(request.number).toBeGreaterThan(0);
  });

  it('compliance factories write valid rows', async () => {
    const db = getTestDb();
    const ctx = { now: NOW };
    const hold = await insertLegalHold(db, {}, ctx);
    const [heldPost] = await db
      .select({ authorId: posts.authorId })
      .from(posts)
      .where(eq(posts.id, hold.targetId));
    expect(hold.userId).toBe(heldPost?.authorId);
    expect(hold.expiresAt.getTime()).toBe(NOW.getTime() + 365 * DAY_MS);
    expect(hold.objectKeys).toEqual([]);

    const flag = await insertModerationFlag(db, { resolution: 'released' }, ctx);
    expect([flag.targetType, flag.field, flag.verdict]).toEqual(['post', 'caption', 'hold']);
    expect(flag.resolvedAt?.getTime()).toBe(NOW.getTime());

    const block = await insertMediaHashBlock(db);
    expect(block.sha256).toMatch(/^[0-9a-f]{64}$/);
    await insertSuppression(db);
    const strike = await insertCopyrightStrike(db, {}, ctx);
    expect(strike.upheldAt.getTime()).toBe(NOW.getTime());
    await insertBannedIdentity(db);

    const spend = await insertAiSpend(db, {}, ctx);
    expect(spend.month).toBe('2026-06-01');
    expect([spend.costMicroUsd, spend.settledAt]).toEqual([null, null]);
    const settled = await insertAiSpend(db, { settled: true }, ctx);
    expect(settled.costMicroUsd).toBe(settled.reservedMicroUsd);
    expect(settled.settledAt?.getTime()).toBe(NOW.getTime());

    const urgent = await insertRemovalRequest(db, { kind: 'intimate_image' }, ctx);
    expect(urgent.dueAt.getTime() - NOW.getTime()).toBe(2 * DAY_MS);
  });

  it('the factory sequence restarts after resetDb', async () => {
    const body = async (): Promise<string[]> => {
      const strike = await insertCopyrightStrike(getTestDb());
      const suppression = await insertSuppression(getTestDb());
      const banned = await insertBannedIdentity(getTestDb());
      return [strike.noticeRef, suppression.targetKey, banned.identityHash];
    };
    const firstRun = await body();
    await resetDb();
    expect(await body()).toEqual(firstRun);
  });
});

describe('the candidate factories', () => {
  async function candidateRowCount(): Promise<number> {
    const [counted] = await getTestDb().execute<{ n: number }>(
      sql`select ((select count(*) from claims) + (select count(*) from help_offers)
                + (select count(*) from person_merges) + (select count(*) from survey_counts)
                + (select count(*) from users) + (select count(*) from people))::int as n`,
      'objects',
    );
    return counted?.n ?? -1;
  }

  it('insertClaim writes a complete pending claim with its user and person', async () => {
    const db = getTestDb();
    const claim = await insertClaim(db, {}, { now: NOW });
    expect(claim).toMatchObject({
      website: 'https://campaign.example.test',
      code: 'FIXT-2345',
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
    });
    expect(claim.evidence).toBe(`Fixture evidence ${marker()}`);
    expect(claim.senderEmail).toBe(`press.${marker()}@campaign.example.test`);
    const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, claim.userId));
    expect(user?.id).toBe(claim.userId);
    const [person] = await db
      .select({ id: people.id })
      .from(people)
      .where(eq(people.id, claim.personId));
    expect(person?.id).toBe(claim.personId);
  });

  it('a claim created at a given time takes an id of that time', async () => {
    const createdAt = new Date('2026-06-01T08:09:10.123Z');
    const claim = await insertClaim(getTestDb(), { createdAt }, { now: NOW });
    expect(Number.parseInt(claim.id.replaceAll('-', '').slice(0, 12), 16)).toBe(
      createdAt.getTime(),
    );
    expect(claim.createdAt.getTime()).toBe(createdAt.getTime());
  });

  it('insertHelpOffer writes a standing offer between two distinct users', async () => {
    const offer = await insertHelpOffer(getTestDb(), {}, { now: NOW });
    expect(offer.userId).not.toBe(offer.candidateUserId);
    expect([offer.withdrawnAt, offer.notifiedAt]).toEqual([null, null]);
    const found = await getTestDb()
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, [offer.userId, offer.candidateUserId]));
    expect(found).toHaveLength(2);
  });

  it('insertPersonMerge writes a merge of two distinct people with nothing moved', async () => {
    const merge = await insertPersonMerge(getTestDb());
    expect(merge.kind).toBe('merge');
    expect(merge.fromPersonId).not.toBe(merge.toPersonId);
    expect(merge.adminId).toBeNull();
    expect(merge.moved).toEqual({
      candidacy_ids: [],
      officeholder_ids: [],
      aliases: [],
      follower_ids: [],
      tag_post_ids: [],
      claim_id: null,
    });
    const found = await getTestDb()
      .select({ id: people.id })
      .from(people)
      .where(inArray(people.id, [merge.fromPersonId, merge.toPersonId]));
    expect(found).toHaveLength(2);
  });

  it("insertSurveyCount writes one yes in the month of the context's time", async () => {
    const count = await insertSurveyCount(getTestDb(), {}, { now: NOW });
    expect(count).toMatchObject({
      month: '2026-06-01',
      question: 'filed_using_app',
      answer: 'yes',
      n: 1,
    });
    expect(makeSurveyCount({}, { now: new Date('2026-12-31T23:59:59.000Z') }).month).toBe(
      '2026-12-01',
    );
  });

  it('each make writes nothing', async () => {
    const made = [makeClaim(), makeHelpOffer(), makePersonMerge(), makeSurveyCount()];
    expect(made).toHaveLength(4);
    expect(made[0]).toMatchObject({ status: 'pending', code: 'FIXT-2345' });
    expect(await candidateRowCount()).toBe(0);
  });
});
