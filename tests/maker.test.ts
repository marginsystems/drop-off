import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('the start screen says who built the game and links there', () => {
  const start = page.slice(page.indexOf('id="intro-overlay"'), page.indexOf('id="touch-controls"'));
  const [, tag, text] = start.match(/<a id="maker"([^>]*)>([^<]*)<\/a>/) ?? [];
  assert.equal(text, 'Built by Mergestorm');
  assert.ok(tag.includes('href="https://mergestorm.ai/?utm_source=drop-off-thalassophobia&amp;utm_medium=game&amp;utm_campaign=built-by"'));
  assert.ok(tag.includes('target="_blank"') && tag.includes('rel="noopener"'));
});
