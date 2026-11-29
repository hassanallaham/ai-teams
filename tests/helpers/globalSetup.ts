import fs from 'fs';
import path from 'path';

const TEST_DB_FILES = [
  './data/vitest-ai-teams.sqlite',
  './data/vitest-ai-teams.sqlite-wal',
  './data/vitest-ai-teams.sqlite-shm',
];

function cleanupTestDbFiles() {
  for (const rel of TEST_DB_FILES) {
    const abs = path.resolve(process.cwd(), rel);
    if (fs.existsSync(abs)) {
      fs.rmSync(abs, { force: true });
    }
  }
}

export async function setup() {
  cleanupTestDbFiles();
}

export async function teardown() {
  cleanupTestDbFiles();
}
