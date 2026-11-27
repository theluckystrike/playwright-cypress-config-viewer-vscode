'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseE2eConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildMatrixMarkdown,
  buildMatrixCsv,
} = require('../src/e2eview');
const { E2eViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

const pwSample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'playwright.config.ts'), 'utf8');
const cySample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'cypress.config.ts'), 'utf8');
const cleanSample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean.playwright.config.ts'), 'utf8');

test('parseE2eConfig parses playwright.config.ts projects, timeouts, capture and static findings', () => {
  const p = parseE2eConfig(pwSample, 'playwright.config.ts');
  assert.equal(p.meta.framework, 'Playwright');
  assert.equal(p.meta.baseURL, 'http://localhost:3000');
  assert.equal(p.projects.length, 3);
  assert.equal(p.captures.length, 3);
  assert.equal(p.envVars.length, 1);

  const rules = new Set(p.findings.map((f) => f.rule));
  assert.ok(rules.has('zero-retries'));
  assert.ok(rules.has('serial-workers-bottleneck'));
  assert.ok(rules.has('excessive-timeout'));
  assert.ok(rules.has('unconditional-trace-capture'));
  assert.ok(rules.has('unconditional-video-capture'));
  assert.ok(rules.has('ignore-https-errors'));
  assert.ok(rules.has('plaintext-config-secret'));
  assert.ok(rules.has('missing-forbid-only'));
});

test('parseE2eConfig parses cypress.config.ts suites, retries, video, security and env findings', () => {
  const p = parseE2eConfig(cySample, 'cypress.config.ts');
  assert.equal(p.meta.framework, 'Cypress');
  assert.equal(p.meta.baseURL, 'http://localhost:3000');
  assert.equal(p.projects.length, 1);
  assert.equal(p.envVars.length, 2);

  const rules = new Set(p.findings.map((f) => f.rule));
  assert.ok(rules.has('unconditional-video-capture'));
  assert.ok(rules.has('chrome-web-security-disabled'));
  assert.ok(rules.has('zero-retries'));
  assert.ok(rules.has('plaintext-config-secret'));
});

test('clean.playwright.config.ts produces zero static findings', () => {
  const p = parseE2eConfig(cleanSample, 'clean.playwright.config.ts');
  assert.equal(p.findings.length, 0);
  assert.equal(p.stats.findingErrors, 0);
  assert.equal(p.stats.findingWarnings, 0);
});

test('E2eViewModel filters by kind, findings and text', () => {
  const p = parseE2eConfig(pwSample, 'playwright.config.ts');
  const vm = new E2eViewModel(p, 'playwright.config.ts', pwSample.length);
  assert.equal(vm.totalCount(), p.rows.length);
  assert.equal(vm.setFilter({ kind: 'project' }), 3);
  assert.ok(vm.setFilter({ kind: 'findings' }) >= 3);
  assert.ok(vm.setFilter({ text: 'mobile-safari' }) >= 1);
  const d = vm.detail(1);
  assert.ok(d && d.name && Array.isArray(d.attrs));
});

test('audit, diff and matrix Markdown/CSV builders produce valid output', () => {
  const left = parseE2eConfig(pwSample, 'playwright.config.ts');
  const right = parseE2eConfig(cleanSample, 'clean.playwright.config.ts');
  const audit = buildAuditMarkdown([{ fileName: 'playwright.config.ts', parsed: left }]);
  assert.ok(audit.includes('# Playwright & Cypress E2E Reliability, Artifact & Security Audit'));
  assert.ok(audit.includes('ignore-https-errors'));

  const diff = buildDiffMarkdown('playwright.config.ts', left, 'clean.playwright.config.ts', right);
  assert.ok(diff.includes('Configuration Changes'));

  const md = buildMatrixMarkdown(left, 'playwright.config.ts');
  assert.ok(md.includes('## Browser Projects & Suites'));
  assert.ok(md.includes('Desktop Chrome'));

  const csv = buildMatrixCsv(left);
  assert.ok(csv.startsWith('Category,Name,ValueOrTarget,Detail,Line\n'));
  assert.ok(csv.includes('mobile-safari'));
});

test('editorHtml enforces strict CSP with nonce', () => {
  const c = csp('vscode-webview:', 'abc123');
  assert.ok(c.includes("default-src 'none'"));
  assert.ok(c.includes("script-src 'nonce-abc123'"));
  const html = editorHtml({ cspSource: 'vscode-webview:', script: 'v.js', styleUri: 'v.css', title: 'playwright.config.ts', nonce: 'abc123' });
  assert.ok(html.includes('nonce="abc123"'));
  assert.ok(html.includes('zovoE2eview.getPro'));
});
