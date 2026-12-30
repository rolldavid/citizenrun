// The controls of a first view the server writes (E-WEB-05) answer before the app is there: a small
// script in the page notes what is pressed, and the app does it on the same control of its own. What
// is typed stays in its field until the app has it. Nothing of it is kept, sent or logged.

/** The attributes of a first view that both sides read. */
export const FIRST_VIEW = {
  /** On a control: the test id of the app's own. */
  control: 'data-os-control',
  /** On a control of which only the last press of its group counts. */
  group: 'data-os-group',
  /** Set by a press: its place in the order of all of them. */
  pressed: 'data-os-pressed',
  /** Set by Enter in a field, in the same order; typing on takes it away. */
  entered: 'data-os-entered',
} as const;

/** The controls of Explore's first view: the test id each has in the app. */
export const EXPLORE_CONTROLS = {
  search: 'explore.search-field',
  sort: 'explore.sort-open',
  filters: 'explore.filter-open',
  topics: 'explore.topics-open',
  grid: 'explore.mode-grid',
  map: 'explore.mode-map',
  near: 'explore.zip-near',
  zip: 'explore.zip-field',
  zipGo: 'explore.zip-field-submit',
} as const;
