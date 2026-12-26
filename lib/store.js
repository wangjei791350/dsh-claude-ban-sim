/** Local on-disk state for dsh-claude-ban-sim. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function resolveDataDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'claude-ban-sim');
}

export function createStore() {
  const dir = resolveDataDir();
  const file = path.join(dir, 'state.json');

  function load() {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        // Malformed state must never take the plugin down.
        return null;
      }
      return null;
    }
  }

  function save(state) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  function clear() {
    try {
      fs.unlinkSync(file);
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
  }

  return { dir, file, load, save, clear };
}
