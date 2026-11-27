// The vault: a sealed pool of solver-verified courts, several per station.
// The server deals one court per station for each match, chosen with
// cryptographic randomness at the moment the match begins, then mirrors/rotates
// it and shuffles its beam colours. Dealt courts are remembered on disk so the
// same court is not seen twice until a station's pool is exhausted.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { randomInt } from 'node:crypto';
import { symmetry, recolour } from '../shared/level.js';
import { STATIONS } from '../shared/ladder.js';

export class Vault {
  constructor(vaultPath, statePath) {
    if (!existsSync(vaultPath)) {
      throw new Error(`No vault found at ${vaultPath}. Run "npm run forge" to create one.`);
    }
    const data = JSON.parse(gunzipSync(readFileSync(vaultPath)).toString());
    this.slots = data.slots;
    this.created = data.created;
    if (this.slots.length < STATIONS || this.slots.some((s) => !s.length)) {
      throw new Error('Vault is incomplete. Run "npm run forge".');
    }
    this.statePath = statePath;
    this.used = this.slots.map(() => []);
    if (statePath && existsSync(statePath)) {
      try {
        const st = JSON.parse(readFileSync(statePath, 'utf8'));
        if (st.created === this.created && Array.isArray(st.used)) this.used = this.slots.map((_, i) => st.used[i] || []);
      } catch {
        /* a broken state file only costs us repeat-avoidance */
      }
    }
  }

  get size() {
    return this.slots.reduce((a, s) => a + s.length, 0);
  }

  _save() {
    if (!this.statePath) return;
    try {
      writeFileSync(this.statePath, JSON.stringify({ created: this.created, used: this.used }));
    } catch {
      /* non-fatal */
    }
  }

  /** Deal one fresh court for a station (0-based). */
  deal(station) {
    const pool = this.slots[station];
    if (this.used[station].length >= pool.length) this.used[station] = [];
    const free = pool.map((_, i) => i).filter((i) => !this.used[station].includes(i));
    const pick = free[randomInt(free.length)];
    this.used[station].push(pick);
    this._save();
    const perm = [0, 1, 2];
    for (let i = 2; i > 0; i--) {
      const j = randomInt(i + 1);
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    const level = recolour(symmetry(pool[pick], randomInt(8)), perm);
    const meta = level.meta;
    const clean = { ...level };
    delete clean.meta;
    return { level: clean, meta };
  }

  /** A whole climb: one court per station. */
  dealLadder() {
    return this.slots.map((_, s) => this.deal(s));
  }
}
