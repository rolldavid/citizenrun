/** The ids of SCR-c-slug's parts. A seat's row adds its office's slug to `seat`. */
export const PERSON_TEST_IDS = {
  screen: 'person.screen',
  loading: 'person.loading',
  /** The screen of one section while its code is on the way. */
  alone: 'person.section-alone',
  header: 'person.header',
  hero: 'person.hero',
  heroLoading: 'person.hero-loading',
  /** The office held, the race and the date, over the hero's edge. */
  now: 'person.now',
  date: 'person.date',
  dateLoading: 'person.date-loading',
  /** Follow and Discuss, under the page or on a card beside it, and the line under them. */
  actionBar: 'person.action-bar',
  actionCard: 'person.action-card',
  discussNote: 'person.discuss-note',
  /** The bio and the small links under the top. */
  words: 'person.words',
  /** A folded part of the page, by its id. */
  part: 'person.part',
  /** The whole photo under the header, for a licence that keeps it there. */
  photo: 'person.photo',
  retiredNotice: 'person.notice-retired',
  notFoundAction: 'person.not-found-action',
  retry: 'person.screen-retry',
  seat: 'person.seat',
  fundingEntry: 'person.funding-entry',
  recordEntry: 'person.record-entry',
  /** What the page holds beside its parts at expanded, and under them elsewhere. */
  aside: 'person.aside',
  sectionRetry: 'person.section-retry',
  share: 'person.share',
  moreBar: 'person.more-bar',
  menu: 'person.menu',
  /** The place of Follow and Discuss while the page loads. */
  loadingActions: 'person.loading-actions',
  /** The lines of the page while it loads. */
  sectionLoading: 'person.section-loading',
  // The header's parts, named through C-CandidateHeader.
  website: 'person.website',
  // The office held and the race, each a row that leads to the office.
  office: 'person.office',
  race: 'person.race',
  /** What the person does inside the body they sit in, in the header. */
  duty: 'person.duty',
  /** What is known of the person beside the office: the group, a line by its kind, and its control. */
  about: 'person.about',
  aboutMore: 'person.about-more',
  // The actions. Donate and Volunteer open a small window each; the link in it leaves the app.
  follow: 'person.follow',
  helpButton: 'person.help-button',
  donateOpen: 'person.donate-open',
  donate: 'person.donate',
  donateDomain: 'person.donate-domain',
  volunteerOpen: 'person.volunteer-open',
  volunteer: 'person.volunteer',
  volunteerDomain: 'person.volunteer-domain',
  claim: 'person.claim',
  editProfile: 'person.edit-profile',
  editLinks: 'person.edit-links',
  changePhoto: 'person.change-photo',
  // The notices under the header.
  claimNotice: 'person.claim-notice',
  helpNotice: 'person.help-notice',
  photoPending: 'person.photo-pending',
  photoNotice: 'person.photo-notice',
  photoRetry: 'person.photo-retry',
  photoProgress: 'person.photo-progress',
  // The claim dialog.
  claimDialog: 'person.claim-dialog',
  claimWebsite: 'person.claim-website',
  claimEmail: 'person.claim-email',
  claimError: 'person.claim-error',
  claimCode: 'person.claim-code',
  claimCancel: 'person.claim-cancel',
  claimConfirm: 'person.claim-confirm',
  claimDone: 'person.claim-done',
  // The links sheet.
  linksSheet: 'person.links-sheet',
  linksWebsite: 'person.links-website',
  linksDonate: 'person.links-donate',
  linksVolunteer: 'person.links-volunteer',
  linksError: 'person.links-error',
  linksSave: 'person.links-save',
  // The filing timeline.
  timeline: 'person.timeline',
  candidacyOffice: 'person.candidacy-office',
  candidacyResults: 'person.candidacy-results',
  // "On your issues": the group, and a summary by its issue's id.
  positions: 'person.positions',
  position: 'person.position',
  // The campaign's own links: the block, and a link by its kind.
  support: 'person.support',
} as const;
