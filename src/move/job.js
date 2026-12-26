import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { pack, get } from '../shared/bson.js';
import { examine } from './check.js';
import { Problem, sameIdentity, scrub } from '../shared/connection.js';
import { missingNow, sourceNames } from './added.js';
import { applyValidator, buildIndexes, copyItem, prepareTarget, Stopped, withRetry } from './copy.js';
import { nsOf, pool } from '../shared/inventory.js';
import { Sync, sourceTime } from './sync.js';
import { verify, verifyRows } from './verify.js';

export const ACTIVE = new Set(['copying', 'indexing', 'syncing', 'finishing', 'pausing']);

export class Job {
  constructor({ store, source, target, state }) {
    Object.assign(this, { store, source, target, state, stop: false, tailDone: false, finishRequested: false, print: () => {}, lastSave: 0, done: Promise.resolve() });
  }

  /** Validate the choices again and create a job. Collections are only replaced if named in confirmReplace. `seen` is every collection there was to choose from. */
  static async create({ store, source, target, items, live, clash, confirmReplace = [], maxMBps = 0, verifyAfter = null, seen = null }) {
    if (!items.length) throw new Problem('Nothing is selected', '', 'Choose at least one collection.');
    const { checks, plan } = await examine({ source, target, items, live, clash });
    const blocker = checks.find((c) => c.level === 'block');
    if (blocker) throw new Problem(blocker.title, blocker.detail, blocker.fix);
    const replacing = plan.filter((p) => p.action === 'replace').map((p) => p.to);
    if (plan.some((p) => p.action === 'ask')) throw new Problem('Some names already exist on the target', '', 'Choose whether to skip or replace them.');
    if (replacing.some((ns) => !confirmReplace.includes(ns))) {
      throw new Problem('Replacing needs your confirmation', `These would be deleted on the target first: ${replacing.join(', ')}`, 'Review the list and confirm.');
    }
    const actions = new Map(plan.map((p) => [nsOf(p), p.action]));
    const chosen = items.filter((c) => actions.get(nsOf(c)) !== 'skip');
    if (!chosen.length) throw new Problem('Everything selected would be skipped', 'All of it already exists on the target.', 'Choose replace, or select something else.');
    const picked = new Set(items.map(nsOf));
    const leftOut = (seen ?? await sourceNames(source.client)).filter((ns) => !picked.has(ns));
    const keep = (info) => ({ type: info.type, setName: info.setName, hosts: info.hosts, label: info.label, version: info.version });
    const state = {
      id: `${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}-${randomUUID().slice(0, 6)}`,
      createdAt: Date.now(), status: 'copying', live, maxMBps: Number(maxMBps) || 0, verifyAfter, source: keep(source.info), target: keep(target.info),
      skipped: items.filter((c) => actions.get(nsOf(c)) === 'skip').map(nsOf), leftOut,
      items: chosen.map((c) => ({
        db: c.db, toDb: c.toDb ?? c.db, name: c.name, type: c.type, total: c.count, size: c.size, copied: 0, inexact: 0, lastId: null,
        phase: 'pending', owned: false, replace: actions.get(nsOf(c)) === 'replace',
        live: live && c.type === 'collection', indexCount: c.indexes.length,
        // Every normal collection has an _id index, except very old ones created with autoIndexId: false.
        hasIdIndex: get(c.options, 'autoIndexId') !== false,
        spec: pack({ options: c.options, indexes: c.indexes }),
      })),
      token: null, appliedOffset: 0, deferred: [], changesSeen: 0, changesApplied: 0, caughtUpAt: null, log: [], error: null, verify: null,
    };
    const job = new Job({ store, source, target, state });
    job.save();
    return job;
  }

  static resume({ store, source, target, id }) {
    const state = store.load(id);
    if (state.status === 'copied') throw new Problem('This move is already complete');
    if (state.error?.fatal) throw new Problem(state.error.title, state.error.detail, state.error.fix);
    for (const [side, now] of [['source', source], ['target', target]]) {
      if (!sameIdentity(state[side], now.info)) {
        throw new Problem(`This is a different ${side} than the one the move started with`, `It started with ${state[side].label}; you're connected to ${now.info.label}.`, `Connect to the original ${side}.`);
      }
    }
    if (!target.info.writable) throw new Problem('The target is read-only', '', 'Connect to the primary.');
    return new Job({ store, source, target, state });
  }

  log(message) {
    const clean = scrub(scrub(message, this.source.uri), this.target.uri);
    this.state.log.push({ at: Date.now(), message: clean });
    this.print(clean);
    if (this.state.log.length > 200) this.state.log.shift();
  }

  save() { this.lastSave = Date.now(); this.store.save(this.state); }
  saveSoon() { if (Date.now() - this.lastSave > 1000) this.save(); }
  /** Wait as long as needed to stay under the speed limit, which can change at any time. */
  async throttle(bytes) {
    const limit = this.state.maxMBps * 1e6;
    if (!limit) return;
    const start = Math.max(Date.now(), this.nextSlot ?? 0);
    this.nextSlot = start + (bytes / limit) * 1000;
    while (Date.now() < start && this.state.maxMBps) { this.checkStop(); await sleep(Math.min(250, start - Date.now())); }
  }

  checkStop() { if (this.stop) throw new Stopped(); }
  setStatus(status, message) { this.state.status = status; if (message) this.log(message); this.save(); }
  /** For the last word on something. A full disk mustn't turn that into an error nobody handles. */
  trySave() { try { this.save(); } catch (err) { this.print(`The progress couldn't be saved: ${err.message}`, true); } }
  note(status, message) { this.state.status = status; this.log(message); this.trySave(); }

  start() {
    this.state.error = null;
    this.note('copying', 'Started'); // If this can't be saved, the copy stops at its next step and says so.
    this.done = this.run();
    return this;
  }

  async run() {
    try {
      const failure = await this.work().then(() => null, (err) => err);
      this.tailDone = true;
      this.stop ||= Boolean(failure);
      await Promise.allSettled([this.tailing, this.copying]);
      if (failure) throw failure;
      this.state.finishedAt = Date.now();
      this.setStatus('copied', 'Copy finished');
      if (this.state.verifyAfter) this.startVerify(this.state.verifyAfter);
    } catch (err) {
      if (err instanceof Stopped) this.note('paused', 'Paused');
      else {
        const clean = (text) => scrub(scrub(text, this.source.uri), this.target.uri);
        this.state.error = { title: clean(err.title ?? 'The copy stopped because of an error'), detail: clean(err.title ? err.detail : err.message), fix: err.fix ?? 'Fix the cause, then resume. Finished work is kept.', fatal: Boolean(err.fatal) };
        this.note('failed', this.state.error.title);
        this.print([this.state.error.detail, this.state.error.fix].filter(Boolean).join(' ') || 'It can be resumed', true);
      }
    }
  }

  async work() {
    const { state } = this;
    const data = state.items.filter((it) => it.type !== 'view');
    let sync = null;
    if (state.live && state.items.some((it) => it.live)) {
      sync = new Sync(this);
      await new Promise((ready, fail) => {
        this.tailing = sync.tail(ready);
        this.tailing.catch((err) => { this.tailError ??= err; fail(err); });
      });
    }
    // A failure while following changes must stop the copy too.
    const guard = (promise) => (this.tailing ? Promise.race([promise, this.tailing.then(() => promise)]) : promise);

    const failures = [];
    this.copying = pool(data.filter((it) => ['pending', 'copying'].includes(it.phase)), 4, async (item) => {
      if (failures.length) return;
      try { await copyItem(this, item); } catch (err) { failures.push(this.named(err, item)); }
    });
    await guard(this.copying);
    if (failures.length) throw failures.find((f) => !(f instanceof Stopped)) ?? failures[0];

    this.setStatus('indexing', 'Data copied, building indexes');
    if (sync) await guard(sync.catchUp());
    for (const item of data.filter((it) => it.phase === 'copied')) {
      for (let attempt = 1; ; attempt++) {
        this.checkStop();
        try { await guard(withRetry(this, () => buildIndexes(this, item))); break; } catch (err) {
          // While changes are in flight, the copy can briefly break a unique rule that the source never broke.
          if (!sync || err.code !== 11000) throw this.named(err, item);
          if (await guard(withRetry(this, () => sync.setAside(item, err)))) continue;
          if (attempt >= 6) throw this.named(err, item);
          await guard(sync.catchUp());
        }
      }
      item.phase = 'indexed';
      this.save();
    }

    if (sync) {
      this.setStatus('syncing', 'Keeping the target in sync');
      while (!this.finishRequested) {
        await guard(sync.catchUp({ patience: 1000 }).then((ok) => { if (ok) { state.caughtUpAt = Date.now(); this.saveSoon(); } }));
        await sleep(200);
      }
      this.setStatus('finishing', 'Copying the last changes');
      const until = await withRetry(this, () => sourceTime(this.source.client, state.items.find((it) => it.live)));
      if (!await guard(sync.catchUp({ until, strict: true, patience: 10 * 60 * 1000 }))) {
        throw new Problem('The last changes didn\'t finish copying in 10 minutes', 'Something may still be writing to the source.', 'Stop your app from writing, resume, then finish again.');
      }
      this.tailDone = true;
      await this.tailing;
    }

    for (const item of state.items.filter((it) => it.phase !== 'done')) {
      this.checkStop();
      try {
        await withRetry(this, () => (item.type === 'view' ? prepareTarget(this, item) : applyValidator(this, item)));
      } catch (err) { throw this.named(err, item); }
      item.phase = 'done';
      this.save();
    }
  }

  named(err, item) {
    if (err instanceof Stopped || err instanceof Problem) return err;
    const missing = err.code === 13;
    return new Problem(missing ? `Not allowed to copy ${nsOf(item)}` : `${nsOf(item)} couldn't be copied`, err.message,
      missing ? 'Give the user the missing role, then resume.' : 'Fix the cause, then resume. Finished work is kept.');
  }

  async pause() {
    if (!ACTIVE.has(this.state.status)) return;
    this.state.status = 'pausing';
    this.stop = true;
    await this.done;
  }

  finish() {
    if (this.state.status !== 'syncing') throw new Problem('Live sync isn\'t running');
    this.finishRequested = true;
  }

  /** What finishing now would leave behind on the source. */
  missing() {
    if (this.state.status !== 'syncing') throw new Problem('Live sync isn\'t running');
    return missingNow(this);
  }

  startVerify(mode) {
    if (this.state.status !== 'copied') throw new Problem('Finish the copy before verifying');
    if (this.state.verify?.status === 'running') return;
    this.state.verify = { status: 'running', mode, items: verifyRows(this.state.items, mode) };
    this.print(mode === 'quick' ? 'Checking the counts on both sides' : 'Comparing both sides');
    this.verifying = verify(this, mode).then(
      (report) => { this.state.verify = { status: 'done', mode, report }; this.print(report.ok ? 'Verified: both sides match' : 'The two sides differ. Open the report to see where.', !report.ok); this.trySave(); },
      (err) => { this.state.verify = { status: 'failed', mode, error: scrub(scrub(err.message, this.source.uri), this.target.uri) }; this.print(`Verifying didn't finish: ${this.state.verify.error}`, true); this.trySave(); },
    );
  }

  /** What the browser is allowed to see. */
  view() {
    const { token, appliedOffset, deferred, leftOut, items, ...rest } = this.state;
    return { ...rest, waiting: deferred.length, items: items.map(({ spec, lastId, ...it }) => it) };
  }
}
