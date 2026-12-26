import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const site = 'https://gavinelliott.co.uk';
const key = '71660489d03d41b7b1d5035833006221';
const keyLocation = site + '/' + key + '.txt';

export function changes(before, after) {
  if (!after?.['/']) throw new Error('Missing homepage in release manifest');
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths].filter(path => before[path] !== after[path]).map(path => {
    if (!/^\/(?:[a-z0-9-]+\/)*$/.test(path)) throw new Error('Unexpected path ' + path);
    return site + path;
  });
}

export async function submit(urls, request = fetch) {
  const urlList = [...new Set(urls)];
  if (!urlList.length) return console.log('No public pages changed.');
  for (const url of urlList) {
    const parsed = new URL(url);
    if (parsed.origin !== site || parsed.username || parsed.password || parsed.hash || parsed.search) {
      throw new Error('Only canonical public URLs on ' + site + ' are allowed');
    }
  }
  const proof = await request(keyLocation, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!proof.ok || (await proof.text()).trim() !== key) throw new Error('Live IndexNow key mismatch');
  const response = await request('https://api.indexnow.org/indexnow', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: new URL(site).host, key, keyLocation, urlList }),
  });
  if (![200, 202].includes(response.status)) {
    throw new Error('IndexNow ' + response.status + ': ' + await response.text());
  }
  console.log('IndexNow HTTP', response.status, urlList.length, 'URLs', urlList);
}

export async function production({
  env = process.env, request = fetch, pause = wait, stateFile = '.indexnow-state.json',
} = {}) {
  const revision = env.GITHUB_SHA;
  if (!revision || env.GITHUB_REF !== 'refs/heads/master') throw new Error('Expected master release');
  let previous = await readFile(stateFile, 'utf8').then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  for (let attempt = 0; attempt < 50; attempt++) {
    let current;
    try {
      const response = await request(site + '/search-pages.json?release=' + revision, {
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
      });
      if (response.ok) current = await response.json();
    } catch (error) { console.warn('Checking deployment:', error.message); }
    // If the cache expired, capture the previous live release while Vercel builds.
    if (!previous && env.BEFORE_SHA && current?.revision === env.BEFORE_SHA && current.pages?.['/']) {
      previous = current;
    }
    if (current?.revision === revision) {
      if (!previous) console.log('No earlier release available. Seeding from the live sitemap.');
      await submit(changes(previous ? previous.pages : {}, current.pages), request);
      await writeFile(stateFile, JSON.stringify(current));
      return;
    }
    await pause(12000);
  }
  throw new Error('This revision did not become live. No URLs submitted.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] === '--production') await production();
  else if (args.length) await submit(args);
  else throw new Error('Supply the URLs to submit or use --production in the release workflow');
}
