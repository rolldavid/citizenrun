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
  /** Who holds the office and its next date, over the hero's edge. */
  now: 'office.now',
  /** The one row that names the holders of a board and leads to them. */
  heldBy: 'office.held-by',
  /** That the seat is open, or a holder no list names. */
  openSeat: 'office.open-seat',
  nextDate: 'office.next-date',
  /** Around the date while its count of days follows the clock. */
  nextDateLive: 'office.next-date-live',
  about: 'office.about',
  /** Base: one id per section link, by the part it opens. */
  detail: 'office.detail',
  /** The bar's share action, on the hero. */
  share: 'office.share',
  /** Base: one id per kind of notice. */
  notice: 'office.notice',
  noticeSuccessor: 'office.notice-successor',
  miniMap: 'office.mini-map',
  results: 'office.results',
  resultShare: 'office.result-share',
  whereToVote: 'office.where-to-vote',
  resultSheet: 'office.result-sheet',
  resultPeople: 'office.result-people',
  /** The seat under the year of a past result, and in the sheet its row opens. */
  resultSeat: 'office.result-seat',
  resultSheetSeat: 'office.result-sheet-seat',
  stateResults: 'office.state-results',
  stateResultsOpen: 'office.state-results-open',
  nextStates: 'office.next-states',
  nextStatesOpen: 'office.next-states-open',
  lean: 'office.lean',
  leanPrimaryDecides: 'office.lean-primary-decides',
  holdersNotKnown: 'office.holders-not-known',
  unnamedSeats: 'office.unnamed-seats',
  holdersShowAll: 'office.holders-show-all',
  /** Base of one id per winner who does not hold the office yet, from 1. */
  incoming: 'office.incoming',
  /** Who held it before; and the base of one id per person, from 1. */
  pastHolders: 'office.past-holders',
  pastHolder: 'office.past-holder',
  pastMore: 'office.past-more',
  payYears: 'office.pay-years',
  officialLink: 'office.official-link',
  /** Around the official contact points; and the base of one id per row, by its kind and place. */
  contact: 'office.contact',
  /** Base: the button of a row, by the row's part of the id. */
  contactOpen: 'office.contact-open',
  contactShowAll: 'office.contact-show-all',
  /** Base: one id per field, by its camelCase name. */
  field: 'office.field',
  /** Base: one id per power. */
  power: 'office.power',
  /** Base: one id per person who holds the office. */
  holder: 'office.holder',
  /** The row of a person who filed; every such row has this id. */
  candidateRow: 'office.candidate-row',
  /** Around the people of the last ballot, while its result is not known. */
  lastBallot: 'office.last-ballot',
  /** The row of a person of that ballot; every such row has this id. */
  lastBallotRow: 'office.last-ballot-row',
  lastBallotShowAll: 'office.last-ballot-show-all',
  runningShowAll: 'office.running-show-all',
  /** Around the people who say they are running: their head, their rows and "Show all". */
  declaredRunners: 'office.declared-runners',
  /** Outside spending in the race; and the base of its parts, one per person by place. */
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
  actions: 'office.actions',
  runButton: 'office.run-button',
  followButton: 'office.follow-button',
  bookmarkButton: 'office.bookmark-button',
  actionCard: 'office.action-card',
  notFoundAction: 'office.not-found-action',
} as const;
