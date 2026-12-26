import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import sitemap from '@astrojs/sitemap';

// Compare main content and metadata, excluding the rotating footer, search
// suggestions and Astro's build-specific CSS scope identifiers.
export function pageDigest(html) {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1];
  const metadata = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  if (!main || !metadata) throw new Error('Missing main content or structured data');
  const content = main.replace(/ data-astro-cid-[\w-]+/g, '').replace(/\s+/g, ' ');
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  if (!title || !description) throw new Error('Missing page title or description');
  return createHash('sha256').update(JSON.stringify([title, description, metadata, content])).digest('hex');
}

export function searchPages() {
  let dir;
  const pages = new Map();
  return [
    {
      name: 'collect-search-pages',
      hooks: { 'astro:build:done': context => { dir = context.dir; pages.clear(); } },
    },
    sitemap({
      filter(url) {
        const path = new URL(url).pathname;
        if (path === '/blog/' || path === '/blog') return false;
        return !path.startsWith('/work/') || ['/work/', '/work/roundtails/'].includes(path);
      },
      serialize(item) {
        const path = new URL(item.url).pathname;
        const html = readFileSync(new URL(path.slice(1) + 'index.html', dir), 'utf8');
        pages.set(path, pageDigest(html));
        // The same editorial dates used in BlogPosting, never the build time.
        const date = type => html.match(new RegExp('property="article:' + type + '_time" content="([^"]+)"'))?.[1];
        const lastmod = date('modified') ?? date('published');
        return lastmod ? { ...item, lastmod } : item;
      },
    }),
    {
      name: 'verify-search-pages',
      hooks: {
        'astro:build:done'() {
          const xml = readFileSync(new URL('sitemap-0.xml', dir), 'utf8');
          if (!pages.size || pages.size !== (xml.match(/<loc>/g) ?? []).length) {
            throw new Error('Incomplete sitemap');
          }
          // The release marker is read from the canonical domain after aliasing.
          const revision = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || 'local';
          writeFileSync(new URL('search-pages.json', dir), JSON.stringify({
            revision, pages: Object.fromEntries(pages),
          }));
        },
      },
    },
  ];
}
