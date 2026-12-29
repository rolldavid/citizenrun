// What is left of the feed: the reasons and labels the server still writes for installed apps, the
// sentence above the first offices, and the lines of an office's card.
export const feed = {
  offices: { setLocation: 'Set location' },
  card: {
    closesAtHour: 'Filing closes at {{time}}.',
    closesNoHour: 'Filing closes today, hour not known.',
  },
  suggestion: {
    coFollow: 'Followed by people you follow',
    declaredInDistrict: "Says they're running near you",
    postsInDistrict: 'Posts about offices near you',
    candidateInDistrict: 'Candidate near you',
    candidateOnIssue: 'Candidate for an office on your issues',
    similarOffice: 'Similar to your offices',
  },
  why: {
    explore: "Something different, so your feed doesn't narrow",
    suggestions: 'People and offices you might follow',
    setLocation: 'Add your location to see your own offices',
    followUser: 'You follow {{name}}',
    followPerson: 'You follow {{name}}',
    followOffice: 'You follow {{office}}',
    district: "It's in {{place}}, one of your districts",
    state: "It's in {{state}}",
    issue: 'It matches {{issue}}, one of your issues',
    deadline: 'A filing deadline for {{office}} is coming up',
    popular: 'Popular across the country',
  },
  landing: {
    title: 'See the offices you could run for.',
    promisePay: 'Get paid <n>{{pay}}</n> {{period}}.',
    promisePayHours_one: 'Get paid <n>{{pay}}</n> {{period}}, for about {{count}} hour a week.',
    promisePayHours_other: 'Get paid <n>{{pay}}</n> {{period}}, for about {{count}} hours a week.',
    promisePayImpact: 'Get paid <n>{{pay}}</n> {{period}}, to have {{impact}} impact on {{issue}}.',
    promiseFull_one:
      'Get paid <n>{{pay}}</n> {{period}}, for about {{count}} hour a week, to have {{impact}} impact on {{issue}}.',
    promiseFull_other:
      'Get paid <n>{{pay}}</n> {{period}}, for about {{count}} hours a week, to have {{impact}} impact on {{issue}}.',
    // Its last words stay together, so none stands alone on a line.
    promiseVotes: 'It takes about <n>{{votes}}</n> votes\u00a0to\u00a0win.',
    promiseSource: 'That is {{office}}, {{place}}.',
    promiseSources: '<src>See\u00a0pay\u00a0and\u00a0deadline\u00a0sources</src>.',
    promisePlain:
      'See what each office pays, what it decides and how many votes it takes. Then follow the people running, or run.',
  },
} as const;
