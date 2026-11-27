import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const digest = (value) => createHash('sha256').update(value).digest('hex');

export async function writeOnce(path, contents) {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, contents, { flag: 'wx', flush: true });
    try {
      // Publish completed records in one step, preserving an identical previous write.
      await link(temporary, path);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  } finally {
    await unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
}
