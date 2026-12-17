import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { it, expect } from 'vitest';
import config from './tina/config';
import { setup, assertDoc, format } from '../util';
import input from './in.md?raw';

it('has the expected output and writes the expected string', async () => {
  const { get, put } = await setup(__dirname, config);
  const result = await get();
  await expect(format(result)).toMatchFileSnapshot('node.json');
  expect(assertDoc(result).data.document._sys.title).toBe('Hello');
  await put(assertDoc(result).data.document._values);
  const written = await readFile(path.join(__dirname, 'out.md'), 'utf8');
  expect(written.trim()).toBe(input.trim());
});
