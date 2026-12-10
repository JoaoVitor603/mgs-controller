'use strict';
// Estatísticas diárias guardadas em arquivo (compartilhado entre janelas do VS Code).
const fs = require('fs');

const empty = () => ({ activeMs: 0, searchMs: 0, idleMs: 0, alerts: 0, episodes: 0, longestIdleMs: 0 });
const dayKey = (d = new Date()) => d.toLocaleDateString('sv-SE'); // YYYY-MM-DD

class StatsStore {
  constructor(file) {
    this.file = file;
    this.pending = empty();
    this.cache = this.load();
  }

  load() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return { days: {} }; }
  }

  add(field, value) { this.pending[field] += value; }
  max(field, value) { this.pending[field] = Math.max(this.pending[field], value); }

  hasPending() {
    const p = this.pending;
    return p.activeMs || p.searchMs || p.idleMs || p.alerts || p.episodes || p.longestIdleMs;
  }

  flush() {
    if (!this.hasPending()) return;
    const data = this.load();
    data.days = data.days || {};
    const key = dayKey();
    const d = Object.assign(empty(), data.days[key]);
    const p = this.pending;
    d.activeMs += p.activeMs; d.searchMs = Math.max(0, d.searchMs + p.searchMs); d.idleMs = Math.max(0, d.idleMs + p.idleMs); d.alerts += p.alerts; d.episodes += p.episodes;
    d.longestIdleMs = Math.max(d.longestIdleMs, p.longestIdleMs);
    data.days[key] = d;
    const keys = Object.keys(data.days).sort();
    while (keys.length > 60) delete data.days[keys.shift()];
    try { fs.writeFileSync(this.file, JSON.stringify(data, null, 1)); } catch { /* ignore */ }
    this.cache = data;
    this.pending = empty();
  }

  refresh() { this.cache = this.load(); }

  today() {
    const d = Object.assign(empty(), (this.cache.days || {})[dayKey()]);
    const p = this.pending;
    return {
      activeMs: d.activeMs + p.activeMs,
      searchMs: Math.max(0, d.searchMs + p.searchMs),
      idleMs: Math.max(0, d.idleMs + p.idleMs),
      alerts: d.alerts + p.alerts,
      episodes: d.episodes + p.episodes,
      longestIdleMs: Math.max(d.longestIdleMs, p.longestIdleMs),
    };
  }

  resetToday() {
    const data = this.load();
    data.days = data.days || {};
    delete data.days[dayKey()];
    this.pending = empty();
    try { fs.writeFileSync(this.file, JSON.stringify(data, null, 1)); } catch { /* ignore */ }
    this.cache = data;
  }
}

module.exports = { StatsStore };
