import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changes, production, submit } from '../scripts/indexnow.mjs';
import { pageDigest } from '../scripts/search-pages.mjs';

const site = 'https://gavinelliott.co.uk';
const read = file => readFileSync('dist' + file, 'utf8');
const xml = read('/sitemap-0.xml');
const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
const pages = new Map(urls.map(url => [url, read(new URL(url).pathname + 'index.html')]));
const articles = urls.filter(url => url.startsWith(site + '/blog/'));
const links = html => [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map(m => m[1]);

test('sitemap paths match public pages, unique metadata and release fingerprints', () => {
  const manifest = JSON.parse(read('/search-pages.json'));
  assert.equal(pages.size, urls.length);
  assert.deepEqual(Object.keys(manifest.pages), urls.map(url => new URL(url).pathname));
  const titles = new Set();
  const descriptions = new Set();
  for (const [url, html] of pages) {
    assert.equal(new URL(url).origin, site);
    assert.equal(manifest.pages[new URL(url).pathname], pageDigest(html), url);
    assert.deepEqual([...html.matchAll(/rel="canonical" href="([^"]+)"/g)].map(m => m[1]), [url]);
    assert.doesNotMatch(html, /name="robots" content="[^"]*noindex/i, url);
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, url);
    titles.add(html.match(/<title>([^<]+)<\/title>/)[1]);
    descriptions.add(html.match(/<meta name="description" content="([^"]+)"/)[1]);
    for (const [image] of html.matchAll(/<img\b[^>]*>/g)) {
      assert.match(image, /\bwidth="[1-9]\d*"/, url + ' ' + image);
      assert.match(image, /\bheight="[1-9]\d*"/, url + ' ' + image);
      assert.match(image, /\balt="/, url + ' ' + image);
    }
  }
  assert.equal(titles.size, pages.size);
  assert.equal(descriptions.size, pages.size);
});

test('article sitemap dates match editorial metadata and each post receives related links', () => {
  const incoming = new Set();
  for (const url of articles) {
    const html = pages.get(url);
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
    const article = data['@graph'].find(item => item['@type'] === 'BlogPosting');
    assert.ok(xml.includes('<loc>' + url + '</loc><lastmod>' + article.dateModified + '</lastmod>'), url);
    const related = links(html.match(/<section class="related"[^>]*>([\s\S]+?)<\/section>/)?.[1] ?? '');
    assert.equal(new Set(related).size, 2, url);
    for (const path of related) {
      assert.ok(articles.includes(site + path) && site + path !== url, path);
      incoming.add(site + path);
    }
  }
  assert.deepEqual(articles.filter(url => !incoming.has(url)), []);
});

test('all internal links resolve and article links point directly to canonical paths', () => {
  const broken = new Set();
  for (const [url, html] of pages) {
    for (const href of links(html)) {
      const target = new URL(href, url);
      if (target.hostname === 'www.gavinelliott.co.uk') broken.add(href);
      if (target.origin !== site) continue;
      const path = decodeURIComponent(target.pathname);
      const destination = pages.get(site + target.pathname);
      if (!destination && !existsSync('dist' + path)) broken.add(url + ' -> ' + href);
      if (path.startsWith('/blog/') && !destination) broken.add(href);
      if (destination && target.hash && !destination.includes('id="' + decodeURIComponent(target.hash.slice(1)) + '"')) {
        broken.add(url + ' -> ' + href);
      }
    }
  }
  assert.deepEqual([...broken], []);
  assert.equal(read('/resources/product-development-wheel.pdf').slice(0,5), '%PDF-');
});

test('IndexNow only submits new, changed or removed public paths', async () => {
  const urls = changes({'/':'a', '/old/':'b','/kept/':'c'}, {'/':'d','/new/':'e','/kept/':'c'});
  assert.deepEqual(urls, [site+'/',site+'/old/',site+'/new/']);
  assert.deepEqual(changes({'/':'a'}, {'/':'a'}), []);
  assert.throws(() => changes({'/':'a'}, {}));
  assert.throws(() => changes({}, {'/':'a','//example.org/':'b'}));
  const calls = [];
  const mock = async (url, options) => {
    calls.push(url);
    if (url.endsWith('.txt')) return new Response(read(new URL(url).pathname));
    assert.deepEqual(JSON.parse(options.body).urlList, urls);
    return new Response('', {status:202});
  };
  await submit([], mock);
  await assert.rejects(submit(['https://example.org/'], mock));
  assert.equal(calls.length, 0);
  await submit([...urls, urls[0]], mock);
  assert.equal(calls.length, 2);
  await assert.rejects(submit(urls, async () => new Response('bad key')), /key mismatch/);
});

test('production waits for the matching live revision and saves only successful notifications', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'blog-indexnow-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateFile = join(dir, 'state.json');
  const env = { GITHUB_REF: 'refs/heads/master', GITHUB_SHA: 'release', BEFORE_SHA: 'previous' };
  const before = { revision: 'previous', pages: { '/': 'a', '/retired/': 'b' } };
  const after = { revision: 'release', pages: { '/': 'a', '/new/': 'c' } };
  let live = before;
  let status = 200;
  const batches = [];
  const request = async (url, options) => {
    if (url.startsWith(site + '/search-pages.json?')) return Response.json(live);
    if (url.endsWith('.txt')) return new Response(read(new URL(url).pathname));
    assert.equal(url, 'https://api.indexnow.org/indexnow');
    batches.push(JSON.parse(options.body).urlList);
    return new Response('', {status});
  };
  const opts = { env, request, stateFile, pause: async () => {} };
  await assert.rejects(production({...opts, env: {...env, GITHUB_REF:'refs/heads/preview'}}), /master/);
  await assert.rejects(production(opts), /did not become live/);
  assert.equal(existsSync(stateFile), false);
  assert.equal(batches.length, 0);
  await production({...opts, pause: async () => { live = after; }});
  await production(opts);
  assert.deepEqual(batches, [[site+'/retired/', site+'/new/']]);
  env.GITHUB_SHA = 'next';
  live = {revision:'next', pages:{'/':'d','/new/':'c'}};
  status = 429;
  await assert.rejects(production(opts), /IndexNow 429/);
  assert.deepEqual(JSON.parse(readFileSync(stateFile,'utf8')), after);
  status = 202;
  await production(opts);
  assert.deepEqual(batches.slice(1), [[site+'/'], [site+'/']]);
  assert.deepEqual(JSON.parse(readFileSync(stateFile,'utf8')), live);
});
