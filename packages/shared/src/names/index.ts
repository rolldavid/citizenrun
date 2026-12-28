export { displayPersonName } from './display-name.ts';
export { nameKey, nameKeyReadings, namesShareKey, sourceKeyName } from './name-key.ts';
export { NAME_CREDENTIALS, NAME_PARTICLES, NAME_PREFIXES, parseName, readSuffix } from './parse.ts';
export type { NameParts, Suffix } from './parse.ts';
export { surnamesAgree } from './surnames.ts';
export { trigramSimilarity } from './trigram.ts';
export { nicknameHit } from './nickname.ts';
export type { NicknamePairs } from './nickname.ts';
export { middleConflict, suffixConflict } from './conflicts.ts';
export {
  AUTO_MATCH_MIN,
  LAST_NAME_QUEUE_MIN,
  QUEUE_MIN,
  decideFilingMatch,
  matchFeatures,
} from './match.ts';
export type { MatchCandidate, MatchDecision, MatchFeatures, QueueReason } from './match.ts';
export * from './matcher-model.ts';
export * from './matcher-floor.ts';
