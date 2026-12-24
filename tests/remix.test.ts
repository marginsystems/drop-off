import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { REMIX } from '../src/remix.config.ts';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const guide = read('REMIX.md');
const named = [...guide.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
// What a remixer makes, so it is not here yet.
const own = /^(dist\/|public\/phone\/remix\/|src\/world\/cat\.ts)/;

test('every file REMIX.md names exists', () => {
  const files = named.flatMap((text) => text.match(/\b(?:src|tests|tools|public)\/[\w./-]*/g) ?? []).filter((path) => !own.test(path));
  assert(files.length > 30, `found only ${files.length}`);
  for (const path of [...files, 'index.html', 'LICENSE', 'README.md'])
    assert(existsSync(new URL('../' + path, import.meta.url)), `${path} is missing`);
});

test('every config value REMIX.md names is in the config file', () => {
  const values = named.filter((text) => new RegExp(`^(${Object.keys(REMIX).join('|')})\\.\\w+$`).test(text));
  assert(values.length > 50, `found only ${values.length}`);
  for (const text of values) {
    const [group, key] = text.split('.');
    assert(key in REMIX[group as keyof typeof REMIX], `${text} is not in src/remix.config.ts`);
  }
});
