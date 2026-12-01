export const calendar = {
  events: {
    opens: 'Filing opens: {{office}}, {{place}}',
    deadline: 'Filing deadline: {{office}}, {{place}}',
    petition: 'Petitions due: {{office}}, {{place}}',
    election: 'Election day: {{office}}, {{place}}',
  },
  closesAt: 'Closes at {{time}}.',
  closingTimeNotKnown: 'Closing time not known yet.',
  feedName: '{{appName}} filing dates',
} as const;
