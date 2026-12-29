// What is left of posts: the page of an address that no longer shows one, what the server still
// writes for it, and the words a shared post keeps inside a conversation.
export const post = {
  menu: {
    delete: 'Delete post',
    removeTag: 'Remove my tag',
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
