import type { HarnessContext } from './global-setup.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The run's template database, run id and stamp, from the harness's global setup. */
    harness: HarnessContext;
  }
}

export { getTestDb, getTestDatabaseUrl, createTestBoss } from './worker.ts';
export { resetDb } from './setup.ts';
export { KeyLogDatabases } from './key-log.ts';
export { noJobs } from './no-jobs.ts';
export { setFeedOpen } from '../feed-gate.ts';
export { itWithFeedOpen, withFeedOpen } from './feed-open.ts';
export {
  getTestBucket,
  resetStorage,
  putTestObject,
  getTestObject,
  listTestKeys,
} from './storage.ts';
export { readTestObject, testDataBucketClient, testMediaStore } from './bundle-io.ts';
export { ringWkbHex, sha256Hex, squareWkbHex } from './wkb.ts';
export {
  fixtureEnqueue,
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureSurname,
  fixtureJobs,
  fixturePhotoRecord,
  fixtureVersion,
  loadFixture,
  snapshotCivic,
  writeFixtureBundle,
  zzBundle,
  zzContactPoint,
  zzGeometry,
  zzPhotoJpeg,
} from './bundle-fixtures.ts';
export type {
  FixtureAsset,
  FixtureBundleInput,
  FixtureFilingInput,
  FixtureRows,
  LoadFixtureOptions,
} from './bundle-fixtures.ts';
export { GATE_FAULTS, HOLD_FAULTS } from './bundle-faults.ts';
export type { GateFault, HoldFault } from './bundle-faults.ts';
export { fetchPresignedGet } from './presigned-get.ts';
export { buildPolicyForm, uploadWithPolicy } from './upload-with-policy.ts';
export { seedUsersStep } from '../seed/steps/010-users.ts';
export { runSeed, SEED_STEPS, ensureSeedQueues } from '../seed/index.ts';
export { restorePowersAfterEach } from './keep-powers.ts';
export { SEED_USER_IDS } from '../seed/ids.ts';
export { captureLogs } from './logs.ts';
export { saveExchange, type ExchangeRequest, type ExchangeResponse } from './evidence.ts';
export type { CapturedLine } from './logs.ts';
export { idAt, uuidFloorAt } from './ids.ts';
export { registerScanValue, registerScanSource, scanForLeaks, PrivacyLeakError } from './scan.ts';
export { KEEP_TABLES } from './keep-tables.ts';
export {
  fakeBytes,
  fakeHash,
  fakePackage,
  fakeProof,
  fakeSealed,
  fakeSignatureChecks,
} from './signature-checks.ts';
export type { FakeEntry } from './signature-checks.ts';
export * from './factories/index.ts';
export { captureOsEvents, userOfEvent } from './os-events.ts';
export { insertChatCopy, insertChatDevice, insertChatQueue } from './protected.ts';
export type { OsEventCapture } from './os-events.ts';
export { monthPartitionName } from '../sql/partitions.ts';
export type { MonthPartitionParent } from '../sql/partitions.ts';
export * from './factories-money.ts';
export * from './money-lobbying.ts';
export * from './money-categories.ts';
export * from './factories-records.ts';
export { insertMoneyLoads, insertVoteLoads } from './alert-loads.ts';
export {
  MONEY_GATE_CASES,
  baseMoneyRows,
  buildMoneyFixture,
  corruptFile,
  putMoneyFixture,
  withChange,
} from '../bundle/__fixtures__/money/build.ts';
export type { MoneyFixtureOptions, MoneyFixtureRows } from '../bundle/__fixtures__/money/build.ts';
export {
  MONEY_LIVE_TABLES,
  MONEY_LOAD_NOW,
  insertMoneyWorld,
} from '../bundle/__fixtures__/money/world.ts';
export type { InsertedMoneyWorld } from '../bundle/__fixtures__/money/world.ts';
export {
  FIXTURE_HOUSE,
  RECORDS_GATE_CASES,
  baseClaimKey,
  baseRecordsRows,
  bodyRow,
  buildRecordsFixture,
  corruptFile as corruptRecordsFile,
  measureKeyOf,
  putRecordsFixture,
  removeRecordsRows,
  replaceRecordsRow,
  rollCallKeyOf,
  withRecordsChange,
} from '../bundle/__fixtures__/records/build.ts';
export type {
  RecordsFixtureOptions,
  RecordsFixtureRows,
  RecordsGateCase,
} from '../bundle/__fixtures__/records/build.ts';
export {
  RECORDS_LIVE_TABLES,
  RECORDS_LOAD_NOW,
  insertRecordsWorld,
  snapshotRecords,
} from '../bundle/__fixtures__/records/world.ts';
export type { InsertedRecordsWorld } from '../bundle/__fixtures__/records/world.ts';
export type { BucketKind } from './names.ts';
export {
  TILE_WORLD_BOXES,
  TILE_WORLD_TODAY,
  insertTileWorld,
  type TileWorld,
  type TileWorldDistrictKey,
  type TileWorldOfficeKey,
} from './tile-world.ts';
export {
  FEATURE_TABLES,
  RECORDS_LIVE_MARKER,
  captureStatements,
  isRecordsLiveStatement,
  statementsNamingFeatureTables,
} from './statement-capture.ts';
export {
  RECORD_MARKER,
  clearRecordTables,
  insertRecordSurfaceFixture,
} from './record-surface-fixture.ts';
export type { RecordSurfaceFixture } from './record-surface-fixture.ts';
export {
  MONEY_MARKER_CENTS,
  MONEY_MARKER_NAME,
  clearMoneyTables,
  insertMoneySurfaceFixture,
} from './money-surface-fixture.ts';
export type { MoneySurfaceFixture } from './money-surface-fixture.ts';
export * from './m16-bundles.ts';
export { fixtureFiling, stageFilings, zzElection } from '../bundle/match.fixtures.ts';
export type {
  FixtureFilingOverrides,
  ZzElection,
  ZzElectionOptions,
} from '../bundle/match.fixtures.ts';
export { holdersNotKnownByKind } from '../sql/holders-not-known.ts';
export type { HoldersNotKnownRow } from '../sql/holders-not-known.ts';
