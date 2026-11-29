import fs from 'node:fs';
import path from 'node:path';
import { buildSeed } from './seed.js';

// Tiny JSON-file database. Node is single-threaded and every mutation below is
// fully synchronous, so two requests can never interleave in the middle of a write.
export class Store {
  constructor(file = null) {
    this.file = file;
    this.data = null;
    this.load();
  }

  load() {
    if (this.file && fs.existsSync(this.file)) {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return;
    }
    this.data = buildSeed();
    this.save();
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file); // atomic replace: no half-written file on crash
  }

  nextId() {
    const id = `PR-2026-${this.data.counter}`;
    this.data.counter += 1;
    return id;
  }

  list() {
    return this.data.requests;
  }

  get(id) {
    return this.data.requests.find((r) => r.id === id) ?? null;
  }

  history(id) {
    return this.data.history.filter((h) => h.requestId === id);
  }

  insert(request, entry) {
    this.data.requests.push(request);
    this.addHistory(request.id, entry);
    this.save();
  }

  update(request, entry) {
    const i = this.data.requests.findIndex((r) => r.id === request.id);
    this.data.requests[i] = request;
    this.addHistory(request.id, entry);
    this.save();
  }

  addHistory(requestId, entry) {
    this.data.history.push({ id: `H-${this.data.historyCounter}`, requestId, ...entry });
    this.data.historyCounter += 1;
  }
}
