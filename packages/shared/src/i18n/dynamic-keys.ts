import { STATE_CODES } from '../constants/geo.ts';
import { FEED_REASON_LABEL_KEYS } from '../feed/reasons.ts';
import { cards } from './en/cards.ts';
import { funding } from './en/funding.ts';
import { method } from './en/method.ts';
import { record } from './en/record.ts';

/**
 * Catalog keys that code reaches only through a computed lookup, never as a literal `t('...')`
 * argument, each written as `<namespace>:<key>` with the reason. The catalog check counts them as
 * used.
 */
const ISSUE_SHORT = 'built from ISSUE_IDS';
const STATE_NAME = 'built from STATE_CODES (lower-case code)';
const EMAIL_STATUS = 'built from Me.emailStatus';
const OFFICE_TYPE_SHORT =
  "CARD-text-fold: the office type's short name drawn when an office title cannot be drawn";

const STORY_STATEMENT =
  "CARD-nationwide-story: the story's statement, one per office type, keyed by the type's id in camelCase";
const SPOTLIGHT_SENTENCE =
  "CARD-issue-spotlight: the title page's sentence, one per issue, keyed by the issue's id in camelCase";
const SPOTLIGHT_NEAR_SENTENCE =
  "CARD-issue-spotlight: the title page's sentence for the viewer's own districts, one per issue";

const EASE_NOTE = 'office:ease.note.<note in camelCase>, from ease_inputs[].note (L-ease-inputs)';
const EFFORT_ROW =
  "office:effort.<key> for each effort.assumptions[] row; filingFeeUnknown when the fee's value is null (L-ease-labels)";
const OFFICE_SORT = 'explore:sort.<OfficeSort in camelCase>, the sorts the office list query takes';
const IMPACT_LEVEL = 'common:impact.<ImpactLevel>, from impactLevel (L-impact-label)';
const REVEAL_SUMMARY =
  'onboarding:reveal.summaryOneOffice or summaryManyOffices, picked by the plural category of the office count (SCR-onboarding-reveal)';
const PERSON_LINE =
  "the line under a person's name, picked by whether they run for the office and whether a party is known";

const TEMPLATE = 'rendered by renderLine from RenderedLine.template';
const NESTED_PHRASE = 'nested phrase rendered by renderLine from a code in RenderedLine.values';
const ENUMERATED = 'keyed by the enumerated value the API sends';
const FEED_REASON_LABEL = 'returned by reasonLabelKey and translated from FeedReasonView.labelKey';
const NUDGE_TEXT = 'useNudge reads nudges:<slot>.text by its slot id';
const BAR_COPY = "read only through GET_APP_BAR, the announcement bar's one config file";

/** One entry per key of a catalog family: `<namespace>:<prefix>.<key>` for each key of the object. */
function family(
  namespace: string,
  prefix: string,
  keys: object,
  reason: string,
): { key: string; reason: string }[] {
  return Object.keys(keys).map((key) => ({ key: `${namespace}:${prefix}.${key}`, reason }));
}

/**
 * Strings the catalogs hold ahead of the screen that reads them. No code reads these yet: take a key
 * out of the list with its first reader, and delete the list when it is empty.
 */
const AWAITING_READER: readonly string[] = [
  'auth:methods.body',
  'auth:methods.or',
  'cards:thumb.captionYears_one',
  'cards:thumb.captionYears_other',
  'cards:thumb.filed',
  'common:ui.finished.run',
  'common:ui.finished.runPlain',
  'common:ui.finished.follow',
  'common:ui.finished.followOfficePlain',
  'common:ui.finished.followPersonPlain',
  'common:ui.finished.save',
  'common:ui.finished.gone',
  'common:ui.finished.messageRefused',
  'common:ui.finished.messageFailed',
  'common:ui.dailyLimit.visitorTitle',
  'common:ui.dailyLimit.visitorBody',
  'common:ui.dailyLimit.accountTitle',
  'common:ui.dailyLimit.accountBody',
  'common:ui.zip.unknown',
  'common:ui.zip.prompt',
  'common:ui.zip.clear',
  'explore:search.visitorPlaceholder',
  'explore:chips.all',
  'explore:results.place',
  'explore:results.zip',
  'explore:sort.button',
  'explore:filters.level',
  'explore:filters.show',
  'explore:filters.showOffices',
  'explore:filters.showCandidates',
  'explore:filters.showPosts',
  'explore:filters.dayJobHelp',
  'explore:filters.days_one',
  'explore:filters.days_other',
  'explore:visitor.zipCover_one',
  'explore:visitor.zipCover_other',
  'explore:visitor.zipBody',
  'explore:visitor.zipCenter',
  'explore:visitor.seeMine',
  'explore:visitor.listEnd',
  'explore:visitor.listEndBody',
  'explore:rateLimited',
  'feed:aside.days_one',
  'feed:aside.days_other',
  'feed:aside.today',
  'funding:ui.lead.ofTotal',
  'funding:ui.lead.donors_one',
  'funding:ui.lead.donors_other',
  'funding:ui.lead.largestFirst',
  'messages:pane.body',
  'office:lean.moreDemocratic',
  'office:lean.moreRepublican',
  'office:missing.tag',
  'office:missing.fields',
  'office:missing.tell',
  'office:missing.title',
  'office:missing.body',
  'office:actionCard.left_one',
  'office:actionCard.left_other',
  'office:actionCard.lastDay',
  'office:actionCard.closes',
  'office:actionCard.noSignatures',
  'onboarding:issues.continueWith',
  'onboarding:issues.showAll',
];

export const DYNAMIC_KEYS: readonly { key: string; reason: string }[] = [
  ...AWAITING_READER.map((key) => ({ key, reason: 'no reader yet; added ahead of its screen' })),
  { key: 'profile:person.runningLine', reason: PERSON_LINE },
  { key: 'profile:person.runningLinePlain', reason: PERSON_LINE },
  { key: 'profile:person.officeLine', reason: PERSON_LINE },
  { key: 'profile:person.officeLinePlain', reason: PERSON_LINE },
  { key: 'common:issueShort.rentHousing', reason: ISSUE_SHORT },
  { key: 'common:issueShort.utilityBills', reason: ISSUE_SHORT },
  { key: 'common:issueShort.dataCentersAi', reason: ISSUE_SHORT },
  { key: 'common:issueShort.climate', reason: ISSUE_SHORT },
  { key: 'common:issueShort.corporateSubsidies', reason: ISSUE_SHORT },
  { key: 'common:issueShort.propertyTaxes', reason: ISSUE_SHORT },
  { key: 'common:issueShort.wagesWorkers', reason: ISSUE_SHORT },
  { key: 'common:issueShort.policingJustice', reason: ISSUE_SHORT },
  { key: 'common:issueShort.healthcare', reason: ISSUE_SHORT },
  { key: 'common:issueShort.medicareForAll', reason: ISSUE_SHORT },
  { key: 'common:issueShort.schools', reason: ISSUE_SHORT },
  { key: 'common:issueShort.waterLand', reason: ISSUE_SHORT },
  { key: 'common:issueShort.transit', reason: ISSUE_SHORT },
  { key: 'common:issueShort.votingAccess', reason: ISSUE_SHORT },
  { key: 'common:issueShort.moneyInPolitics', reason: ISSUE_SHORT },
  { key: 'common:issueShort.nominations', reason: ISSUE_SHORT },
  { key: 'common:issueShort.publicMoney', reason: ISSUE_SHORT },
  { key: 'common:issueShort.defundIsrael', reason: ISSUE_SHORT },
  { key: 'common:issueShort.foreignWars', reason: ISSUE_SHORT },
  ...STATE_CODES.map((code) => ({
    key: `common:state.${code.toLowerCase()}`,
    reason: STATE_NAME,
  })),
  { key: 'settings:account.emailStatus.bounced', reason: EMAIL_STATUS },
  { key: 'settings:account.emailStatus.complained', reason: EMAIL_STATUS },
  { key: 'settings:account.emailStatus.disabled', reason: EMAIL_STATUS },
  { key: 'cards:officeType.usSenate', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.usHouse', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.governor', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.statewideExecutiveOther', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.attorneyGeneral', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.secretaryOfState', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.stateTreasurer', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.stateSenate', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.stateHouse', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.utilityCommission', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.oilGasLandCommission', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.insuranceCommissioner', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.laborCommissioner', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.stateEducationBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.universityRegent', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.stateAppellateJudge', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.countyCommission', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.countyExecutive', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.sheriff', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.districtAttorney', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.countyClerk', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.countyTreasurer', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.countyAssessor', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.boardOfReview', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.trialJudge', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.justiceOfThePeace', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.countyRowOther', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.schoolSuperintendent', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.mayor', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.cityCouncil', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.townshipBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.townshipOfficer', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.cityOfficer', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.schoolBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.communityCollegeBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.waterDistrictBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.soilWaterConservationBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.hospitalDistrictBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.transitBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.publicPowerBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.fireDistrictBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.specialDistrictOther', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.coopBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.pensionBoard', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.partyPrecinctCommittee', reason: OFFICE_TYPE_SHORT },
  { key: 'cards:officeType.partyCommittee', reason: OFFICE_TYPE_SHORT },
  ...family('cards', 'story', cards.story, STORY_STATEMENT),
  ...family('cards', 'spotlight', cards.spotlight, SPOTLIGHT_SENTENCE),
  ...family('cards', 'spotlightNear', cards.spotlightNear, SPOTLIGHT_NEAR_SENTENCE),
  { key: 'office:ease.note.leanApproximate', reason: EASE_NOTE },
  { key: 'office:ease.note.signaturesUnknown', reason: EASE_NOTE },
  { key: 'office:ease.note.feeUnknown', reason: EASE_NOTE },
  { key: 'office:ease.note.filingClosed', reason: EASE_NOTE },
  { key: 'office:ease.note.votesEstimated', reason: EASE_NOTE },
  { key: 'office:ease.note.primaryDecides', reason: EASE_NOTE },
  { key: 'office:ease.note.turnoutRegistered', reason: EASE_NOTE },
  { key: 'office:ease.note.turnoutAdults', reason: EASE_NOTE },
  { key: 'office:ease.note.turnoutTable', reason: EASE_NOTE },
  { key: 'office:ease.note.openSeatDerived', reason: EASE_NOTE },
  { key: 'office:ease.note.retentionOnly', reason: EASE_NOTE },
  { key: 'office:ease.note.benchmarkNational', reason: EASE_NOTE },
  { key: 'explore:sort.overall', reason: OFFICE_SORT },
  { key: 'explore:sort.payTerm', reason: OFFICE_SORT },
  { key: 'explore:sort.payHourly', reason: OFFICE_SORT },
  { key: 'office:effort.conversationsPerVote', reason: EFFORT_ROW },
  { key: 'office:effort.conversationsPerHour', reason: EFFORT_ROW },
  { key: 'office:effort.paperworkHours', reason: EFFORT_ROW },
  { key: 'office:effort.dollarsPerVote', reason: EFFORT_ROW },
  { key: 'office:effort.dollarsFloor', reason: EFFORT_ROW },
  { key: 'office:effort.filingFee', reason: EFFORT_ROW },
  { key: 'office:effort.filingFeeUnknown', reason: EFFORT_ROW },
  { key: 'office:effort.notarization', reason: EFFORT_ROW },
  { key: 'office:effort.requiredAds', reason: EFFORT_ROW },
  { key: 'common:impact.high', reason: IMPACT_LEVEL },
  { key: 'common:impact.medium', reason: IMPACT_LEVEL },
  { key: 'common:impact.low', reason: IMPACT_LEVEL },
  { key: 'onboarding:reveal.summaryOneOffice_one', reason: REVEAL_SUMMARY },
  { key: 'onboarding:reveal.summaryOneOffice_other', reason: REVEAL_SUMMARY },
  { key: 'onboarding:reveal.summaryManyOffices_one', reason: REVEAL_SUMMARY },
  { key: 'onboarding:reveal.summaryManyOffices_other', reason: REVEAL_SUMMARY },
  ...family('funding', 'money', funding.money, TEMPLATE),
  ...family('record', 'record', record.record, TEMPLATE),
  ...family('funding', 'fecKind', funding.fecKind, NESTED_PHRASE),
  ...family('funding', 'committeeKind', funding.committeeKind, NESTED_PHRASE),
  ...family('funding', 'electionIn', funding.electionIn, NESTED_PHRASE),
  ...family('funding', 'electionYear', funding.electionYear, NESTED_PHRASE),
  ...family('funding', 'purpose', funding.purpose, NESTED_PHRASE),
  { key: 'funding:windowOne', reason: NESTED_PHRASE },
  { key: 'funding:windowRange', reason: NESTED_PHRASE },
  ...family('record', 'changeReason', record.changeReason, NESTED_PHRASE),
  ...family('record', 'labelValue', record.labelValue, NESTED_PHRASE),
  ...family('funding', 'ui.designation', funding.ui.designation, ENUMERATED),
  ...family('funding', 'ui.orgType', funding.ui.orgType, ENUMERATED),
  ...family('funding', 'ui.connectedSource', funding.ui.connectedSource, ENUMERATED),
  ...family('funding', 'ui.channel', funding.ui.channel, ENUMERATED),
  ...family('funding', 'ui.status', funding.ui.status, ENUMERATED),
  ...family('funding', 'ui.spendStatus', funding.ui.spendStatus, ENUMERATED),
  ...family('record', 'ui.reason', record.ui.reason, ENUMERATED),
  ...family('record', 'ui.option', record.ui.option, ENUMERATED),
  ...family('record', 'ui.notCounted', record.ui.notCounted, ENUMERATED),
  ...family('record', 'ui.label', record.ui.label, ENUMERATED),
  ...family('record', 'ui.textBasis', record.ui.textBasis, ENUMERATED),
  ...family('record', 'ui.kind', record.ui.kind, ENUMERATED),
  ...family('record', 'ui.yesRelation', record.ui.yesRelation, ENUMERATED),
  ...family('record', 'ui.countedAs', record.ui.countedAs, ENUMERATED),
  ...family('record', 'ui.bodyCoverage', record.ui.bodyCoverage, ENUMERATED),
  ...family('record', 'ui.stage', record.ui.stage, ENUMERATED),
  ...family('method', 'channel', method.channel, ENUMERATED),
  ...family('method', 'channelSource', method.channelSource, ENUMERATED),
  ...family('method', 'statusName', method.statusName, ENUMERATED),
  ...family('method', 'statusMeaning', method.statusMeaning, ENUMERATED),
  ...family('method', 'statusShown', method.statusShown, ENUMERATED),
  { key: 'method:coverage.republican', reason: ENUMERATED },
  { key: 'method:coverage.democratic', reason: ENUMERATED },
  { key: 'method:coverage.both', reason: ENUMERATED },
  { key: 'method:coverage.neither', reason: ENUMERATED },
  ...FEED_REASON_LABEL_KEYS.map((key) => ({ key, reason: FEED_REASON_LABEL })),
  { key: 'nudges:after_run.text', reason: NUDGE_TEXT },
  { key: 'nudges:after_follow_office.text', reason: NUDGE_TEXT },
  { key: 'nudges:messages_inbox.text', reason: NUDGE_TEXT },
  { key: 'nudges:after_post.text', reason: NUDGE_TEXT },
  { key: 'nudges:activity_empty.text', reason: NUDGE_TEXT },
  { key: 'nudges:bar.text', reason: BAR_COPY },
  { key: 'nudges:bar.button', reason: BAR_COPY },
];
