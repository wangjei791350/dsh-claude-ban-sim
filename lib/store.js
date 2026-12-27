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
  const clearedMarker = path.join(dir, '.cleared');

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

  function cleanupTemps() {
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch (error) {
      if (error && error.code === 'ENOENT') return;
      throw error;
    }
    for (const name of entries) {
      if (name.startsWith('state.json.') && name.endsWith('.tmp')) {
        try {
          fs.unlinkSync(path.join(dir, name));
        } catch (error) {
          if (!error || error.code !== 'ENOENT') throw error;
        }
      }
    }
  }

  function save(state) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      /* Windows ACLs are managed separately; best effort on POSIX. */
    }
    fs.renameSync(tmp, file);
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* best effort */
    }
    clearMarker();
  }

  function clear() {
    cleanupTemps();
    try {
      fs.unlinkSync(file);
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
  }

  /** An empty marker keeps detection off after a restart until the next real save. */
  function wasCleared() {
    try {
      fs.accessSync(clearedMarker);
      return true;
    } catch {
      return false;
    }
  }

  function markCleared() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(clearedMarker, '', { encoding: 'utf8', mode: 0o600 });
  }

  function clearMarker() {
    try {
      fs.unlinkSync(clearedMarker);
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
  }

  return { dir, file, load, save, clear, wasCleared, markCleared, clearMarker };
}
