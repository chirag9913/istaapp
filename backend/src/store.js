import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Tiny JSON-file store (single-process server).
 * For Render: mount a persistent disk and set DATA_FILE=/var/data/db.json,
 * or swap this class for Postgres later — the server only uses this interface.
 */
export class JsonStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { users: {} };
    this.writeQueue = Promise.resolve();
  }

  async init() {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.users) this.data = parsed;
    } catch {
      this.data = { users: {} };
    }
    return this;
  }

  getUser(deviceId) {
    return this.data.users[deviceId] ?? null;
  }

  allUsers() {
    return Object.values(this.data.users);
  }

  async saveUser(user) {
    this.data.users[user.deviceId] = user;
    await this.persist();
  }

  async deleteUser(deviceId) {
    delete this.data.users[deviceId];
    await this.persist();
  }

  persist() {
    const snapshot = JSON.stringify(this.data, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      await writeFile(tmp, snapshot, 'utf8');
      await rename(tmp, this.filePath);
    });
    return this.writeQueue;
  }
}
