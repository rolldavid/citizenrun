import { BUNDLE_SCHEMA_REVISION, BUNDLE_SCHEMA_VERSION, civicId, newId } from '@citizenrun/shared';
import type { BundleManifest, LogFields, Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  getTestDb,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertForm,
  insertJurisdiction,
  insertOffice,
  insertUser,
} from '../testing/index.ts';
import { detectDeadlineChanges, detectGovernmentEnds } from './change-events.ts';

// PIPE-loader-change-events rule 1 against the database: factory rows (ZZ) as the live side, and
// staged rows written straight into staging.bundle_rows, copied from the live rows and then moved.

const NOW = new Date('2027-01-15T06:00:00Z');
const CTX = { now: NOW };
const SHA_1 = '1'.repeat(64);
const SHA_2 = '2'.repeat(64);

type File = 'offices' | 'elections' | 'filing_tracks' | 'forms' | 'jurisdictions';

function manifest(files: readonly File[], kind: BundleManifest['kind'] = 'full'): BundleManifest {
  return {
    format: 'citizenrun-bundle',
    kind,
    version: '20270115T060000Z-full',
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: BUNDLE_SCHEMA_REVISION,
    created_at: '2027-01-15T06:00:00.000Z',
    git_sha: 'a'.repeat(40),
    geometry_version: null,
    tiger_vintage: null,
    states: ['ZZ'],
    files: files.map((name) => ({
      name,
      state: null,
      path: `${name}.ndjson.gz`,
      sha256: '0'.repeat(64),
      bytes: 0,
      rows: 0,
    })),
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
}

const FULL = manifest(['offices', 'elections', 'filing_tracks']);

/** Copies every live office, election and track into staging, as an unchanged bundle would carry them. */
async function stageLive(bundleId: string): Promise<void> {
  const db = getTestDb();
  const b = sql`${bundleId}::uuid`;
  await db.execute(
    sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
        select ${b}, 'offices', row_number() over (order by o.id), o.id, o.source_key,
               jsonb_build_object('filing_fee_cents', o.filing_fee_cents,
                 'signatures_required', o.signatures_required, 'where_to_file', o.where_to_file,
                 'eligibility', o.eligibility)
        from offices o`,
  );
  await db.execute(
    sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
        select ${b}, 'elections', row_number() over (order by e.id), e.id, e.source_key,
               jsonb_build_object('election_date', e.election_date::text)
        from elections e`,
  );
  await db.execute(
    sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
        select ${b}, 'filing_tracks', row_number() over (order by t.id), t.id, t.source_key,
               jsonb_build_object('track', t.track, 'opens_on', t.opens_on::text,
                 'closes_on', t.closes_on::text, 'closes_time', to_char(t.closes_time, 'HH24:MI'),
                 'petition_opens', t.petition_opens::text, 'petition_due', t.petition_due::text,
                 'fee_cents', t.fee_cents, 'signatures', t.signatures, 'where_to_file', t.where_to_file)
        from filing_tracks t`,
  );
}

/** Sets one field of a staged row. */
async function move(
  bundleId: string,
  file: File,
  sourceKey: string,
  field: string,
  value: unknown,
): Promise<void> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`with up as (
          update staging.bundle_rows set data = jsonb_set(data, array[${field}::text], ${JSON.stringify(value)}::jsonb)
          where bundle_id = ${bundleId}::uuid and file = ${file} and source_key = ${sourceKey}
          returning 1)
        select count(*)::int as n from up`,
    'objects',
  );
  expect(row?.n, `${file} ${sourceKey}`).toBe(1);
}

async function unstage(bundleId: string, file: File, sourceKey: string): Promise<void> {
  await getTestDb().execute(
    sql`delete from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid and file = ${file} and source_key = ${sourceKey}`,
  );
}

type StagedForm = {
  key: string;
  state: string;
  officeTypeId: string | null;
  jurisdictionKey: string | null;
  ballotLine: string | null;
  sha256: string;
};

async function stageForms(bundleId: string, forms: readonly StagedForm[]): Promise<void> {
  let line = 0;
  for (const form of forms) {
    line += 1;
    const data = {
      state: form.state,
      office_type_id: form.officeTypeId,
      jurisdiction_key: form.jurisdictionKey,
      ballot_line: form.ballotLine,
      status: 'link_only',
      sha256: form.sha256,
    };
    await getTestDb().execute(
      sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
          values (${bundleId}::uuid, 'forms', ${line}, ${civicId('forms', form.key)}::uuid, ${form.key},
                  ${JSON.stringify(data)}::jsonb)`,
    );
  }
}

/** An office with one general election (120 days on) and its nonpartisan track (closing 74 days on). */
async function declaredOffice(options: { partisan?: boolean } = {}) {
  const db = getTestDb();
  const office = await insertOffice(db, { partisan: options.partisan ?? null });
  const election = await insertElection(db, { officeId: office.id }, CTX);
  const track = await insertFilingTrack(db, { electionId: election.id }, CTX);
  return { office, election, track };
}

function recordingLog(): { log: Logger; lines: [string, LogFields | undefined][] } {
  const lines: [string, LogFields | undefined][] = [];
  const write = (event: string, fields?: LogFields): void => {
    lines.push([event, fields]);
  };
  const log: Logger = { debug: write, info: write, warn: write, error: write, child: () => log };
  return { log, lines };
}

describe('deadline-change detection', () => {
  it('a moved closing date on a declared office', async () => {
    const db = getTestDb();
    const { office, election, track } = await declaredOffice();
    const declaration = await insertDeclaration(
      db,
      { officeId: office.id, electionId: election.id },
      CTX,
    );
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'filing_tracks', track.sourceKey, 'closes_on', '2027-04-07');
    const { log, lines } = recordingLog();
    const notices = await detectDeadlineChanges(db, bundleId, FULL, NOW, log);
    expect(notices).toEqual([
      {
        declarationId: declaration.id,
        officeId: office.id,
        electionId: election.id,
        changes: [
          {
            field: 'closes_on',
            old: track.closesOn,
            new: '2027-04-07',
            formId: null,
            places: [{ at: 'nonpartisan', old: track.closesOn, new: '2027-04-07' }],
          },
        ],
      },
    ]);
    expect(lines).toEqual([['bundle.deadline_changes', { bundleId, declarations: 1, notices: 1 }]]);
  });

  it('private and public declarations are both compared; an ended declaration is not', async () => {
    const db = getTestDb();
    const { office, election, track } = await declaredOffice();
    const hidden = await insertDeclaration(db, { officeId: office.id }, CTX);
    const shown = await insertDeclaration(db, { officeId: office.id, public: true }, CTX);
    await insertDeclaration(db, { officeId: office.id, endedAt: NOW }, CTX);
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'filing_tracks', track.sourceKey, 'signatures', 25);
    const notices = await detectDeadlineChanges(db, bundleId, FULL, NOW);
    expect(notices.map((notice) => notice.declarationId).sort()).toEqual(
      [hidden.id, shown.id].sort(),
    );
    for (const notice of notices) {
      expect(notice.electionId).toBe(election.id);
      expect(notice.changes).toEqual([
        {
          field: 'signatures',
          old: null,
          new: 25,
          formId: null,
          places: [{ at: 'nonpartisan', old: null, new: 25 }],
        },
      ]);
    }
  });

  it('an office the bundle does not carry is not compared', async () => {
    const db = getTestDb();
    const { office, track } = await declaredOffice();
    await insertDeclaration(db, { officeId: office.id }, CTX);
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'filing_tracks', track.sourceKey, 'closes_on', '2027-04-07');
    await unstage(bundleId, 'offices', office.sourceKey);
    const { log, lines } = recordingLog();
    expect(await detectDeadlineChanges(db, bundleId, FULL, NOW, log)).toEqual([]);
    expect(lines).toEqual([['bundle.deadline_changes', { bundleId, declarations: 0, notices: 0 }]]);
  });

  it('the ballot line selects the track', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { partisan: true });
    const primary = await insertElection(
      db,
      { officeId: office.id, kind: 'primary', party: 'zz', electionDate: '2027-05-04' },
      CTX,
    );
    const general = await insertElection(
      db,
      { officeId: office.id, kind: 'general', electionDate: '2027-11-02' },
      CTX,
    );
    const party = await insertFilingTrack(
      db,
      { electionId: primary.id, track: 'party_primary' },
      CTX,
    );
    const independent = await insertFilingTrack(
      db,
      { electionId: general.id, track: 'independent', petitionDue: '2027-06-01' },
      CTX,
    );
    const nonpartisan = await insertFilingTrack(
      db,
      { electionId: general.id, track: 'nonpartisan' },
      CTX,
    );
    const zz = await insertDeclaration(
      db,
      { officeId: office.id, electionId: primary.id, ballotLine: 'party:zz' },
      CTX,
    );
    const alone = await insertDeclaration(
      db,
      { officeId: office.id, electionId: general.id, ballotLine: 'independent' },
      CTX,
    );
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'filing_tracks', party.sourceKey, 'closes_on', '2027-04-06');
    await move(bundleId, 'filing_tracks', independent.sourceKey, 'petition_due', '2027-06-15');
    await move(bundleId, 'filing_tracks', nonpartisan.sourceKey, 'opens_on', '2027-03-20');
    const notices = await detectDeadlineChanges(db, bundleId, FULL, NOW);
    const byDeclaration = new Map(notices.map((notice) => [notice.declarationId, notice]));
    expect(byDeclaration.get(zz.id)).toEqual({
      declarationId: zz.id,
      officeId: office.id,
      electionId: primary.id,
      changes: [
        {
          field: 'closes_on',
          old: party.closesOn,
          new: '2027-04-06',
          formId: null,
          places: [{ at: 'party_primary', old: party.closesOn, new: '2027-04-06' }],
        },
      ],
    });
    expect(byDeclaration.get(alone.id)).toEqual({
      declarationId: alone.id,
      officeId: office.id,
      electionId: general.id,
      changes: [
        {
          field: 'petition_due',
          old: '2027-06-01',
          new: '2027-06-15',
          formId: null,
          places: [{ at: 'independent', old: '2027-06-01', new: '2027-06-15' }],
        },
      ],
    });
    expect(notices).toHaveLength(2);
  });

  it('a declaration with no stored election compares the election its ballot line selects', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { partisan: true });
    // The primary closes first, so it is the office's next fileable election; the independent
    // line selects the general.
    await insertElection(
      db,
      {
        officeId: office.id,
        kind: 'primary',
        party: 'zz',
        electionDate: '2027-05-04',
        filingDeadline: '2027-02-15',
      },
      CTX,
    );
    const general = await insertElection(
      db,
      {
        officeId: office.id,
        kind: 'general',
        electionDate: '2027-11-02',
        filingDeadline: '2027-08-01',
      },
      CTX,
    );
    const independent = await insertFilingTrack(
      db,
      { electionId: general.id, track: 'independent', petitionDue: '2027-06-01' },
      CTX,
    );
    const declaration = await insertDeclaration(
      db,
      { officeId: office.id, ballotLine: 'independent' },
      CTX,
    );
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'filing_tracks', independent.sourceKey, 'petition_due', '2027-06-15');
    expect(await detectDeadlineChanges(db, bundleId, FULL, NOW)).toEqual([
      {
        declarationId: declaration.id,
        officeId: office.id,
        electionId: general.id,
        changes: [
          {
            field: 'petition_due',
            old: '2027-06-01',
            new: '2027-06-15',
            formId: null,
            places: [{ at: 'independent', old: '2027-06-01', new: '2027-06-15' }],
          },
        ],
      },
    ]);
  });

  it('a declaration with no stored election uses the next fileable election', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const past = await insertElection(
      db,
      { officeId: office.id, kind: 'general', electionDate: '2026-12-15' },
      CTX,
    );
    const pastTrack = await insertFilingTrack(
      db,
      { electionId: past.id, opensOn: '2026-11-01', closesOn: '2026-11-15' },
      CTX,
    );
    const next = await insertElection(
      db,
      { officeId: office.id, kind: 'special', electionDate: '2027-05-15' },
      CTX,
    );
    const nextTrack = await insertFilingTrack(db, { electionId: next.id }, CTX);
    const declaration = await insertDeclaration(db, { officeId: office.id }, CTX);
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'filing_tracks', pastTrack.sourceKey, 'closes_on', '2026-11-20');
    await move(bundleId, 'filing_tracks', nextTrack.sourceKey, 'closes_time', '17:00');
    expect(await detectDeadlineChanges(db, bundleId, FULL, NOW)).toEqual([
      {
        declarationId: declaration.id,
        officeId: office.id,
        electionId: next.id,
        changes: [
          {
            field: 'closes_time',
            old: null,
            new: '17:00',
            formId: null,
            places: [{ at: 'nonpartisan', old: null, new: '17:00' }],
          },
        ],
      },
    ]);
  });

  it('a stored election an earlier load retired is not announced again', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    // The first load moved the election's date: the old row was retired and its tracks removed,
    // and the row under the new date carries the track.
    const retired = await insertElection(
      db,
      { officeId: office.id, kind: 'general', electionDate: '2027-11-02', retiredAt: NOW },
      CTX,
    );
    const current = await insertElection(
      db,
      { officeId: office.id, kind: 'general', electionDate: '2027-11-09' },
      CTX,
    );
    await insertFilingTrack(db, { electionId: current.id }, CTX);
    const declaration = await insertDeclaration(
      db,
      { officeId: office.id, electionId: retired.id },
      CTX,
    );

    // A later full bundle carries the same data as the live rows, and not the retired election.
    const unchanged = newId();
    await stageLive(unchanged);
    await unstage(unchanged, 'elections', retired.sourceKey);
    expect(await detectDeadlineChanges(db, unchanged, FULL, NOW)).toEqual([]);

    // A change to the election the declaration moves to is still announced.
    const moved = newId();
    await stageLive(moved);
    await unstage(moved, 'elections', retired.sourceKey);
    await move(moved, 'elections', current.sourceKey, 'election_date', '2027-11-16');
    expect(await detectDeadlineChanges(db, moved, FULL, NOW)).toEqual([
      {
        declarationId: declaration.id,
        officeId: office.id,
        electionId: current.id,
        changes: [
          {
            field: 'election_date',
            old: '2027-11-09',
            new: '2027-11-16',
            formId: null,
            places: [{ at: 'election', old: '2027-11-09', new: '2027-11-16' }],
          },
        ],
      },
    ]);
  });

  it('a runoff is never the compared election', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const runoff = await insertElection(
      db,
      { officeId: office.id, kind: 'primary_runoff', electionDate: '2027-02-14' },
      CTX,
    );
    const general = await insertElection(
      db,
      { officeId: office.id, kind: 'general', electionDate: '2027-06-01' },
      CTX,
    );
    const track = await insertFilingTrack(
      db,
      { electionId: general.id, opensOn: '2027-03-01', closesOn: '2027-03-16' },
      CTX,
    );
    const declaration = await insertDeclaration(db, { officeId: office.id }, CTX);
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'elections', runoff.sourceKey, 'election_date', '2027-02-21');
    await move(bundleId, 'filing_tracks', track.sourceKey, 'closes_on', '2027-03-23');
    expect(await detectDeadlineChanges(db, bundleId, FULL, NOW)).toEqual([
      {
        declarationId: declaration.id,
        officeId: office.id,
        electionId: general.id,
        changes: [
          {
            field: 'closes_on',
            old: '2027-03-16',
            new: '2027-03-23',
            formId: null,
            places: [{ at: 'nonpartisan', old: '2027-03-16', new: '2027-03-23' }],
          },
        ],
      },
    ]);
  });

  it('forms apply by state, office type, jurisdiction and ballot line', async () => {
    const db = getTestDb();
    const [first, second] = await db.execute<{ id: string }>(
      sql`select id from office_types order by id limit 2`,
      'objects',
    );
    if (first === undefined || second === undefined) {
      throw new Error('Two office types are needed.');
    }
    const home = await insertJurisdiction(db);
    const away = await insertJurisdiction(db);
    const office = await insertOffice(db, { jurisdictionId: home.id, officeTypeId: first.id });
    const election = await insertElection(db, { officeId: office.id }, CTX);
    await insertFilingTrack(db, { electionId: election.id }, CTX);
    const declaration = await insertDeclaration(
      db,
      { officeId: office.id, electionId: election.id },
      CTX,
    );
    const form = (
      i: number,
      state: string,
      officeTypeId: string | null,
      jurisdiction: { id: string; sourceKey: string } | null,
      ballotLine: string | null,
    ): StagedForm & { jurisdictionId: string | null } => ({
      key: `ZZ|https://example.test/fixture-form-${String(i)}.pdf`,
      state,
      officeTypeId,
      jurisdictionKey: jurisdiction?.sourceKey ?? null,
      jurisdictionId: jurisdiction?.id ?? null,
      ballotLine,
      sha256: SHA_2,
    });
    // One mismatch each, then the one form that applies.
    const forms = [
      form(0, 'ZY', null, null, null),
      form(1, 'ZZ', second.id, null, null),
      form(2, 'ZZ', null, away, null),
      form(3, 'ZZ', null, null, 'independent'),
      form(4, 'ZZ', first.id, home, null),
    ];
    for (const form of forms) {
      await insertForm(
        db,
        {
          id: civicId('forms', form.key),
          sourceKey: form.key,
          state: form.state,
          officeTypeId: form.officeTypeId,
          jurisdictionId: form.jurisdictionId,
          ballotLine: form.ballotLine,
          sha256: SHA_1,
        },
        CTX,
      );
    }
    const bundleId = newId();
    await stageLive(bundleId);
    await stageForms(bundleId, forms);
    const withForms = manifest(['offices', 'elections', 'filing_tracks', 'forms']);
    expect(await detectDeadlineChanges(db, bundleId, withForms, NOW)).toEqual([
      {
        declarationId: declaration.id,
        officeId: office.id,
        electionId: election.id,
        changes: [
          {
            field: 'form_status',
            old: null,
            new: null,
            formId: civicId('forms', forms[4]?.key ?? ''),
          },
        ],
      },
    ]);
  });

  it('no forms file means no form comparison', async () => {
    const db = getTestDb();
    const { office, election } = await declaredOffice();
    await insertDeclaration(db, { officeId: office.id, electionId: election.id }, CTX);
    await insertForm(db, { sha256: SHA_1 }, CTX);
    const bundleId = newId();
    await stageLive(bundleId);
    // The live form is absent from staging: with a forms file it would read as deleted.
    expect(
      await detectDeadlineChanges(
        db,
        bundleId,
        manifest(['offices', 'elections', 'filing_tracks', 'forms']),
        NOW,
      ),
    ).toHaveLength(1);
    expect(await detectDeadlineChanges(db, bundleId, FULL, NOW)).toEqual([]);
  });

  /** A declared office of a government with its own row, live and staged, whose track the bundle moves. */
  async function endingOffice(live: string | null, staged: string | null) {
    const db = getTestDb();
    const place = await insertJurisdiction(db, { endedOn: live });
    const office = await insertOffice(db, { jurisdictionId: place.id });
    const election = await insertElection(db, { officeId: office.id }, CTX);
    const track = await insertFilingTrack(db, { electionId: election.id }, CTX);
    await insertDeclaration(db, { officeId: office.id, electionId: election.id }, CTX);
    const bundleId = newId();
    await stageLive(bundleId);
    await db.execute(
      sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
          values (${bundleId}::uuid, 'jurisdictions', 1, ${place.id}::uuid, ${place.sourceKey},
                  ${JSON.stringify({ ended_on: staged })}::jsonb)`,
    );
    await move(bundleId, 'filing_tracks', track.sourceKey, 'closes_on', '2027-04-07');
    return { bundleId, election };
  }

  it.each([
    ['ended before and still in the edition', '2027-01-10', '2027-01-10'],
    ['ended by the edition that is loading', null, '2027-01-14'],
    ['ends before the election', null, '2027-03-01'],
  ])('a government that %s raises no notice', async (_name, live, staged) => {
    const { bundleId } = await endingOffice(live, staged);
    expect(await detectDeadlineChanges(getTestDb(), bundleId, FULL, NOW)).toEqual([]);
  });

  it.each([
    ['ends after the election', null, '2027-12-31'],
    ['no longer ends', '2027-01-10', null],
  ])('a government that %s raises its notice', async (_name, live, staged) => {
    const { bundleId, election } = await endingOffice(live, staged);
    const notices = await detectDeadlineChanges(getTestDb(), bundleId, FULL, NOW);
    expect(notices).toMatchObject([
      { electionId: election.id, changes: [{ field: 'closes_on', new: '2027-04-07' }] },
    ]);
  });

  describe('a first last day of a government', () => {
    const DAY = '2027-12-31';
    const PLACES = manifest(['offices', 'jurisdictions']);

    /** A run for an office of a government, live with `live` as its last day and staged with `staged`. */
    async function run(options: {
      live?: string | null;
      staged: string | null;
      sourceUrl?: string | null;
      endedAt?: Date | null;
    }) {
      const db = getTestDb();
      const place = await insertJurisdiction(db, { endedOn: options.live ?? null });
      const office = await insertOffice(db, { jurisdictionId: place.id });
      const declaration = await insertDeclaration(
        db,
        { officeId: office.id, endedAt: options.endedAt ?? null },
        CTX,
      );
      const bundleId = newId();
      const { sourceUrl = 'https://laws.example.test/order' } = options;
      await db.execute(
        sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
            values (${bundleId}::uuid, 'jurisdictions', 1, ${place.id}::uuid, ${place.sourceKey},
                    ${JSON.stringify({
                      ended_on: options.staged,
                      field_meta: sourceUrl === null ? {} : { ended_on: { source_url: sourceUrl } },
                    })}::jsonb)`,
      );
      return { bundleId, office, declaration };
    }

    it('is found once per open run, whether or not the edition still lists the office', async () => {
      const db = getTestDb();
      const { bundleId, office, declaration } = await run({ staged: DAY });
      const second = await insertDeclaration(db, { officeId: office.id }, CTX);
      await insertDeclaration(db, {}, CTX); // for an office of another government
      const { log, lines } = recordingLog();
      const found = await detectGovernmentEnds(db, bundleId, PLACES, log);
      expect(found).toEqual(
        [declaration.id, second.id]
          .sort()
          .map((id) => ({ declarationId: id, officeId: office.id })),
      );
      expect(lines).toEqual([['bundle.government_ends', { bundleId, notices: 2 }]]);
    });

    it.each([
      ['a day already on file', { live: '2027-12-01', staged: DAY }],
      ['no day', { staged: null }],
      ['a day without a source', { staged: DAY, sourceUrl: null }],
      ['a day with an empty source', { staged: DAY, sourceUrl: '' }],
      ['a run that ended', { staged: DAY, endedAt: NOW }],
    ])('is not %s', async (_name, options) => {
      const { bundleId } = await run(options);
      expect(await detectGovernmentEnds(getTestDb(), bundleId, PLACES)).toEqual([]);
    });

    it('is read from a full edition that carries the governments only', async () => {
      const { bundleId } = await run({ staged: DAY });
      const db = getTestDb();
      expect(await detectGovernmentEnds(db, bundleId, FULL)).toEqual([]);
      expect(await detectGovernmentEnds(db, bundleId, manifest([], 'filings'))).toEqual([]);
    });
  });

  it('a filings-only manifest returns nothing', async () => {
    const db = getTestDb();
    const { office, track } = await declaredOffice();
    await insertDeclaration(db, { officeId: office.id }, CTX);
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'filing_tracks', track.sourceKey, 'closes_on', '2027-04-07');
    expect(await detectDeadlineChanges(db, bundleId, manifest([], 'filings'), NOW)).toEqual([]);
    expect(await detectDeadlineChanges(db, bundleId, manifest(['elections']), NOW)).toEqual([]);
  });

  it('the notice carries no ballot line', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { partisan: true });
    const primary = await insertElection(
      db,
      { officeId: office.id, kind: 'primary', party: 'zz' },
      CTX,
    );
    const track = await insertFilingTrack(
      db,
      { electionId: primary.id, track: 'party_primary' },
      CTX,
    );
    const user = await insertUser(db, {}, CTX);
    await insertDeclaration(
      db,
      { userId: user.id, officeId: office.id, electionId: primary.id, ballotLine: 'party:zz' },
      CTX,
    );
    const bundleId = newId();
    await stageLive(bundleId);
    await move(bundleId, 'filing_tracks', track.sourceKey, 'fee_cents', 12_500);
    const notices = await detectDeadlineChanges(db, bundleId, FULL, NOW);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.changes).toEqual([
      {
        field: 'fee_cents',
        old: null,
        new: 12_500,
        formId: null,
        places: [{ at: 'party_primary', old: null, new: 12_500 }],
      },
    ]);
    expect(JSON.stringify(notices)).not.toContain('party:');
  });
});
