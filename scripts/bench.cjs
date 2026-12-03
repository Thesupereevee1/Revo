#!/usr/bin/env node
// ============================================================
// bench.cjs — Micro-benchmarks for pure helpers + computation.
// Usage: node scripts/bench.cjs [srcRoot]
//   srcRoot defaults to ../src relative to this file.
// ============================================================
'use strict';

const path = require('path');

const srcRoot = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(__dirname, '..', 'src');

const helpers = require(path.join(srcRoot, 'helpers.js'));
const computation = require(path.join(srcRoot, 'computation.js'));

function bench(name, fn, iterations = 100000) {
  // warmup
  for (let i = 0; i < 1000; i++) fn();
  const start = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) fn();
  const end = process.hrtime.bigint();
  const ms = Number(end - start) / 1e6;
  const perOpNs = (Number(end - start) / iterations);
  console.log(`${name.padEnd(28)} ${ms.toFixed(3).padStart(10)} ms total  ${perOpNs.toFixed(1).padStart(8)} ns/op  (${iterations} iters)`);
  return ms;
}

console.log('Source root:', srcRoot);

bench('escapeHtml', () => helpers.escapeHtml('<script>alert("x&y")</script>'), 100000);
bench('formatNumber', () => helpers.formatNumber(1234567890), 100000);
bench('msToTime', () => helpers.msToTime(90000000), 100000);
bench('timeSince', () => helpers.timeSince(new Date(Date.now() - 3600000)), 50000);

// Computation on synthetic revisions
const revisions = [];
for (let i = 1; i <= 500; i++) {
  revisions.push({
    revno: i,
    docId: 'doc1',
    timestamp: 1000000 + i * 1000,
    uid: 'u' + (i % 3),
    type: i % 4 === 0 ? 'is' : 'as',
    character_count: i,
    start_i: i % 100,
    tab: null
  });
}

bench('computeTimeline(500)', () => computation.computeTimeline(revisions), 2000);
bench('computeSessions(500)', () => computation.computeSessions(revisions, { u0: 'A', u1: 'B', u2: 'C' }), 2000);
bench('detectPasteEvents(500)', () => computation.detectPasteEvents(revisions), 2000);
bench('getAverageInterval(500)', () => computation.getAverageInterval(revisions), 2000);
