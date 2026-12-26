import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { imageMetadata } from 'astro/assets/utils';

// Markdown images in public/ bypass Astro's asset pipeline. Read headers only.
export default function markdownImages() {
  const root = resolve('public');
  const dimensions = new Map();
  async function visit(node) {
    if (node.tagName === 'img') {
      const props = node.properties;
      if (!props.src?.startsWith('/images/') || props.width || props.height) return;
      const file = resolve(root, '.' + decodeURIComponent(props.src.split(/[?#]/)[0]));
      if (!file.startsWith(root + sep)) throw new Error('Invalid image path');
      if (!dimensions.has(file)) {
        dimensions.set(file, readFile(file).then(bytes => imageMetadata(bytes, file)));
      }
      const { width, height } = await dimensions.get(file);
      Object.assign(props, { width, height, decoding: 'async' });
    }
    if (node.children) await Promise.all(node.children.map(visit));
  }
  return visit;
}
