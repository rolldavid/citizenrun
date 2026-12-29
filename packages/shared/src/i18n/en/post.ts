// What is left of posts: the page of an address that no longer shows one, what the server still
// writes for it, and the words a shared post keeps inside a conversation.
export const post = {
  card: {
    moreTags_one: 'and {{count}} more tag',
    moreTags_other: 'and {{count}} more tags',
  },
  state: {
    processing: 'Processing',
    held: 'Being reviewed. Only you can see this for now.',
    removed: 'This post was removed for breaking the content policy.',
    failed: 'We could not process this post.',
  },
  comments: {
    viewAll_one: 'View {{count, number}} comment',
    viewAll_other: 'View all {{count, number}} comments',
  },
  menu: {
    delete: 'Delete post',
    removeTag: 'Remove my tag',
  },
  repost: {
    action: 'Repost',
    title: 'Repost to your followers?',
    noteLabel: 'Add a line (optional)',
    confirm: 'Repost',
  },
  media: {
    alt: 'Photo by {{name}}',
    videoAlt: 'Video by {{name}}',
  },
  notFound: {
    title: 'This post is not available.',
  },
  publicPage: {
    title: 'Post by @{{handle}} | {{appName}}',
    description: 'A post by @{{handle}} on {{appName}}.',
    mediaAlt: 'Photo posted by @{{handle}}',
    videoAlt: 'Video posted by @{{handle}}',
  },
} as const;
