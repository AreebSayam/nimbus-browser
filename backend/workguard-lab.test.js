'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkGuardLab } = require('./workguard-lab');

test('WorkGuard Recovery Lab passes all isolated, non-destructive continuity checks', async () => {
  const report = await runWorkGuardLab();
  assert.equal(report.status, 'passed');
  assert.equal(report.passed, report.total);
  assert.ok(report.total >= 5);
  assert.ok(report.results.every((result) => result.passed));
});

test('WorkGuard Recovery Lab returns a machine-readable identifier and timestamp', async () => {
  const report = await runWorkGuardLab();
  assert.match(report.id, /^[0-9a-f-]{36}$/i);
  assert.ok(Number.isFinite(Date.parse(report.ranAt)));
  assert.equal(report.environment, 'isolated-local-simulation');
});
