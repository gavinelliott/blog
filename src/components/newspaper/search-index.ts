import { createHash } from 'node:crypto';
import { getCollection } from 'astro:content';

const posts = (await getCollection('blog')).sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

export const searchItems = posts.map(post => ({
  title: post.data.title,
  url: `/blog/${post.id}/`,
  description: post.data.description,
  date: post.data.pubDate.toISOString().slice(0, 10),
  label: post.data.pubDate.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }),
}));

export type SearchItem = typeof searchItems[number];
export const searchIndex = JSON.stringify(searchItems);
export const searchRevision = createHash('sha256').update(searchIndex).digest('hex').slice(0, 12);
