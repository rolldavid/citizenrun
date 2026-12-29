/**
 * Every id and id base of the office page (SCR-office-slug). A derived id joins its base to its
 * part with a hyphen and is written nowhere else.
 */
export const OFFICE_TEST_IDS = {
  screen: 'office.screen',
  loading: 'office.loading',
  /** Block 1, where a card's transition lands: the hero while the office loads, then the hero itself. */
  hero: 'office.hero',
  /** The hero drawn in that block. */
  heroSurface: 'office.hero-surface',
  /** What stands in that block while the office loads. */
  heroLoading: 'office.hero-loading',
  /** The first facts, over the hero's edge. */
  firstFacts: 'office.first-facts',
  /** The bar's share action, on the hero. */
  share: 'office.share',
  /** The hero's tile of the votes it takes, which leads to what winning takes. */
  heroVotes: 'office.hero-votes',
  /** The open seat under the hero's tiles, or a holder nothing below names. */
  heroHolder: 'office.hero-holder',
  /** The hero's deadline tile, whose count follows the clock. */
  heroDeadlineLive: 'office.hero-deadline-live',
  /** Base: one id per kind of notice. */
  notice: 'office.notice',
  noticeClerk: 'office.notice-clerk',
  noticeSuccessor: 'office.notice-successor',
  /** Base: one row per section in the last card, with what the section does not know. */
  missing: 'office.missing',
  /** The way to tell a source. */
  tellSource: 'office.tell-source',
  /** The card that names everything the page does not know, last on the page. */
  stillCollecting: 'office.still-collecting',
  dealLine: 'office.deal-line',
  /** Base: one id per issue. */
  issue: 'office.issue',
  issueList: 'office.toggle-issues',
  miniMap: 'office.mini-map',
  results: 'office.results',
  resultsShare: 'office.results-share',
  resultShare: 'office.result-share',
  turnoutNotKnown: 'office.turnout-not-known',
  whereToVote: 'office.where-to-vote',
  resultPeople: 'office.result-people',
  /** The seat under the year of a past result, and in the sheet its row opens. */
  resultSeat: 'office.result-seat',
  resultSheetSeat: 'office.result-sheet-seat',
  stateResults: 'office.state-results',
  stateResultsOpen: 'office.state-results-open',
  stateResultsSource: 'office.state-results-source',
  stateResultsNotKnown: 'office.state-results-not-known',
  nextStates: 'office.next-states',
  nextStatesOpen: 'office.next-states-open',
  nextStatesSource: 'office.next-states-source',
  lean: 'office.lean',
  leanPrimaryDecides: 'office.lean-primary-decides',
  holderEntrenched: 'office.holder-entrenched',
  holdersNotKnown: 'office.holders-not-known',
  unnamedSeats: 'office.unnamed-seats',
  holdersShowAll: 'office.holders-show-all',
  holderGaps: 'office.holder-gaps',
  holderSources: 'office.holder-sources',
  seatsNotKnown: 'office.seats-not-known',
  /** Base of one id per winner who does not hold the office yet, from 1. */
  incoming: 'office.incoming',
  incomingSource: 'office.incoming-source',
  /** The closed line of who held it before; and the base of one id per person, from 1. */
  pastHolders: 'office.past-holders',
  pastHolder: 'office.past-holder',
  pastMore: 'office.past-more',
  pastSources: 'office.past-sources',
  payLaw: 'office.pay-law',
  payYears: 'office.pay-years',
  officialLink: 'office.official-link',
  /** Around the official contact points; and the base of one id per row, by its kind and place. */
  contact: 'office.contact',
  /** Base: the button of a row, by the row's part of the id. */
  contactOpen: 'office.contact-open',
  /** Base: the source line of a row, or alone the one line for them all. */
  contactSource: 'office.contact-source',
  contactShowAll: 'office.contact-show-all',
  contactNotKnown: 'office.contact-not-known',
  /** The election office in Filing; and the base of its parts (`-source`, `-call`, `-open`). */
  electionOffice: 'office.election-office',
  meterEase: 'office.meter-ease',
  meterImpact: 'office.meter-impact',
  easeInputs: 'office.ease-inputs',
  impactInputs: 'office.impact-inputs',
  easeInputsSources: 'office.ease-inputs-sources',
  impactInputsSources: 'office.impact-inputs-sources',
  /** Base: one id per assumption of the effort estimate, by its key. */
  effortAssumption: 'office.effort-assumption',
  /** Base: one id per field, by its camelCase name. */
  field: 'office.field',
  /** Base: one id per source row of a section, and the deadline's. */
  sourceLink: 'office.source-link',
  /** Base: one id per source row of the sources section. */
  sourcesOpen: 'office.sources-open',
  sourcesSheet: 'office.sources-sheet',
  /** Base: one id per wash panel that opens its figure's footing. */
  proofOpen: 'office.proof-open',
  /** Around the words that say how complete the record is, in the head of the sources section. */
  recordMark: 'office.record-mark',
  /** Base: one id per power. */
  power: 'office.power',
  /** Base: one id per person who holds the office. */
  holder: 'office.holder',
  holderLeaving: 'office.holder-leaving',
  /** The source of a role that was not confirmed for long, under its row; with the person's id. */
  holderRole: 'office.holder-role',
  /** The row of a person who filed; every such row has this id. */
  candidateRow: 'office.candidate-row',
  /** The `more` button of a filed candidate's row; every such row has this id. */
  candidateMenu: 'office.candidate-menu',
  /** The menu that button opens. */
  candidateMenuItems: 'office.candidate-menu-items',
  /** Around the people of the last ballot, while its result is not known. */
  lastBallot: 'office.last-ballot',
  /** The row of a person of that ballot; every such row has this id. */
  lastBallotRow: 'office.last-ballot-row',
  lastBallotShowAll: 'office.last-ballot-show-all',
  lastBallotSource: 'office.last-ballot-source',
  runningShowAll: 'office.running-show-all',
  /** Around the people who say they are running: their head, their rows and "Show all". */
  declaredRunners: 'office.declared-runners',
  /** The funding line under a person's row; every such line on the page has this id. */
  fundingPointer: 'office.funding-pointer',
  /** The voting-record line under a person's row; every such line on the page has this id. */
  recordPointer: 'office.record-pointer',
  /** The votes and the money under a listed person's row; every one on the page has this id. */
  trackRecord: 'office.track-record',
  /** Outside spending in the race; and the base of its parts, one per person by place. */
  raceOutside: 'office.race-outside',
  /** Everyone in the race side by side; and the base of its parts, one per person by place. */
  raceMoney: 'office.race-money',
  /** What the last races for the seat cost. */
  seatMoney: 'office.seat-money',
  /** Base: one id per declared runner, by its place in the list. */
  declaredRunner: 'office.declared-runner',
  declaredShowAll: 'office.declared-show-all',
  /** The `more` button of a declared runner's row; every such row has this id. */
  runnerMenu: 'office.runner-menu',
  /** The menu that button opens. */
  runnerMenuItems: 'office.runner-menu-items',
  /** Around the posts that tag the office: their head, their grid and "Show more". */
  posts: 'office.posts',
  postGrid: 'office.post-grid',
  postsMore: 'office.posts-more',
  stepsOpen: 'office.steps-open',
  stepsSheet: 'office.steps-sheet',
  /** The next step onto the ballot, under the filing tiles. */
  runNextStep: 'office.run-next-step',
  /** Base: one id per step of the steps sheet, by its place from 1. */
  runStep: 'office.run-step',
  /** Around the reports due after filing: their head and their rows. */
  afterFiling: 'office.after-filing',
  afterFilingShowAll: 'office.after-filing-show-all',
  /** In Filing, that the deadline is not known, and whom to ask. */
  deadlineNotKnown: 'office.deadline-not-known',
  /** Base: one id per report due after filing, by its place from 1. */
  obligation: 'office.obligation',
  /** Around the holder's record in the Impact panel. */
  impactRecord: 'office.impact-record',
  reportOpen: 'office.report-open',
  reportSheet: 'office.report-sheet',
  reportField: 'office.report-field',
  reportMessage: 'office.report-message',
  reportLink: 'office.report-link',
  reportSend: 'office.report-send',
  reportClose: 'office.report-close',
  actions: 'office.actions',
  runButton: 'office.run-button',
  followButton: 'office.follow-button',
  bookmarkButton: 'office.bookmark-button',
  actionCard: 'office.action-card',
  /** Where filing stands on the action card, which leads to the filing section. */
  actionCardFiling: 'office.action-card-filing',
  notFoundAction: 'office.not-found-action',
  /** Around text that follows the clock. */
  deadlineLive: 'office.deadline-live',
  /** Around text that follows the clock. */
  actionCardDaysLive: 'office.action-card-days-live',
} as const;
