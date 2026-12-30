export { FakeClock } from './clock.ts';
export { LAUNCH_EASE_WEIGHTS } from './launch-ease-weights.ts';
export { TEST_ZONES, eachZone } from './zones.ts';
export { seededRandom } from './random.ts';
export * from './synthetic-gbdt.ts';
export { marker } from './marker.ts';
export { SlideDesignSchema, slideDesign, slideSticker } from './slide.ts';
export { TOKENS_REFERENCE } from './tokens-reference.ts';
export { EMAIL_MARK_CIRCLES } from '../design/email-mark.ts';
export { BALLOT_TRACK_CASES } from './ballot-track-cases.ts';
export type { BallotTrackCase } from './ballot-track-cases.ts';
export { CUT_LIST_READ } from './cut-list-read.ts';
export { NAME_PAIR_NICKNAMES, NAME_PAIRS } from '../names/__fixtures__/name-pairs.fixtures.ts';
export type { NamePairFixture } from '../names/__fixtures__/name-pairs.fixtures.ts';
export { OPEN_SEAT_CASES } from './open-seat-cases.ts';
export type { OpenSeatCase } from './open-seat-cases.ts';
// The app checks the frames about rooms by hand and has no schema of them outside its tests.
export { WS_ROOM_FRAME_TYPES, WsRoomFrameSchema } from '../schemas/realtime-rooms.ts';
export { SHARE_LONG_NOTE, sharedFixtures } from '../schemas/shares.fixtures.ts';
export type { SharedFixtureName } from '../schemas/shares.fixtures.ts';
// The server's sign-in view and the app's own form stand on the same lines.
export { signInMeasures } from '../design/css.ts';
