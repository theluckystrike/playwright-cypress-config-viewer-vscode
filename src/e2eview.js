'use strict';
// Offline static parser and reliability auditor for playwright.config.* and cypress.config.*.
// Plain JavaScript only: zero code execution, zero Playwright/Cypress CLI, zero network or cloud calls.

const SECRET_KEY_RE = /(?:^|_)(secret|secret_key|api_key|token|password|pass|private_key|auth_token|jwt_secret|access_key|client_secret)$/i;

function isPlaceholderSecret(val) {
  const s = String(val || '').trim();
  return !s || /^process\.env\./.test(s) || /^\$\{?[A-Z0-9_]+\}?$/.test(s) || /^(changeme|placeholder|example|your[-_])/i.test(s);
}

function unquote(v) {
  const s = String(v || '').trim().replace(/,$/, '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) || (s.startsWith('`') && s.endsWith('`'))) {
    return s.slice(1, -1);
  }
  return s;
}

function stripLineComment(raw) {
  let inS = false, inD = false, inT = false, esc = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === "'" && !inD && !inT) { inS = !inS; continue; }
    if (ch === '"' && !inS && !inT) { inD = !inD; continue; }
    if (ch === '`' && !inS && !inD) { inT = !inT; continue; }
    if (!inS && !inD && !inT && ch === '/' && raw[i + 1] === '/') {
      return raw.slice(0, i).trim();
    }
  }
  return raw.trim();
}

function extractBalancedBlock(text, openIdx, openCh, closeCh) {
  let depth = 0;
  let inS = false, inD = false, inT = false, esc = false;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === "'" && !inD && !inT) { inS = !inS; continue; }
    if (ch === '"' && !inS && !inT) { inD = !inD; continue; }
    if (ch === '`' && !inS && !inD) { inT = !inT; continue; }
    if (inS || inD || inT) continue;
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  return '';
}

function lineOfOffset(text, idx) {
  if (idx < 0) return 1;
  return text.slice(0, idx).split(/\r?\n/).length;
}

function parsePlaywrightConfig(text, fileName) {
  const lines = text.split(/\r?\n/);
  const meta = {
    framework: 'Playwright',
    baseURL: '(not set)',
    retries: '(default: 0)',
    workers: '(auto)',
    reporter: '(default)',
  };

  const projects = [];
  const timeouts = [];
  const captures = [];
  const envVars = [];
  const findings = [];
  const rawRows = [];

  let hasForbidOnly = false;
  let hasRetries = false;
  let hasBaseUrl = false;

  // 1. Parse projects: [ { ... }, ... ]
  const projMatch = text.match(/\bprojects\s*:\s*\[/);
  if (projMatch) {
    const arrStart = projMatch.index + projMatch[0].length - 1;
    const arrBlock = extractBalancedBlock(text, arrStart, '[', ']');
    let cursor = 1;
    while (cursor < arrBlock.length) {
      const objStart = arrBlock.indexOf('{', cursor);
      if (objStart < 0) break;
      const obj = extractBalancedBlock(arrBlock, objStart, '{', '}');
      if (!obj) break;
      const line = lineOfOffset(text, arrStart + objStart);
      const nameM = obj.match(/\bname\s*:\s*(['"`])([^'"`]+)\1/);
      const devM = obj.match(/devices\[(['"`])([^'"`]+)\1\]/);
      const brM = obj.match(/\bbrowserName\s*:\s*(['"`])([^'"`]+)\1/);
      const chanM = obj.match(/\bchannel\s*:\s*(['"`])([^'"`]+)\1/);
      const matchM = obj.match(/\btestMatch\s*:\s*([^,\n}]+)/);
      const depM = obj.match(/\bdependencies\s*:\s*(\[[^\]]*\])/);
      const vpM = obj.match(/\bviewport\s*:\s*\{([^}]+)\}/);

      const pName = nameM ? nameM[2] : `project-${projects.length + 1}`;
      const device = devM ? devM[2] : (brM ? brM[2] : (chanM ? chanM[2] : 'default'));
      const viewport = vpM ? vpM[1].replace(/\s+/g, ' ').trim() : '(device default)';
      const extra = [
        matchM ? `testMatch=${unquote(matchM[1])}` : '',
        depM ? `deps=${depM[1].replace(/\s+/g, ' ')}` : '',
      ].filter(Boolean).join('; ') || 'standard';

      projects.push({ line, name: pName, target: device, viewport, extra });
      rawRows.push({
        line,
        section: 'projects',
        kind: 'project',
        name: `projects.${pName}`,
        signature: `${device} · ${viewport}${extra !== 'standard' ? ` · ${extra}` : ''}`,
        badge: 'project',
        raw: obj.replace(/\s+/g, ' ').slice(0, 180),
      });
      cursor = objStart + obj.length;
    }
  }

  // 2. Scan line-by-line for key Playwright settings
  let inEnv = false;
  let envDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const clean = stripLineComment(lines[i]);
    if (!clean) continue;

    if (/\benv\s*:\s*\{/.test(clean) || /\bextraHTTPHeaders\s*:\s*\{/.test(clean)) {
      inEnv = true;
      envDepth = (clean.match(/\{/g) || []).length - (clean.match(/\}/g) || []).length;
      continue;
    }
    if (inEnv) {
      const kv = clean.match(/^(['"`]?[A-Za-z0-9_.-]+['"`]?)\s*:\s*(.+?)(?:,|$)/);
      if (kv) {
        const k = unquote(kv[1]);
        const rawV = unquote(kv[2]);
        const isSecret = SECRET_KEY_RE.test(k) && !isPlaceholderSecret(rawV);
        const disp = isSecret ? `${rawV.slice(0, 4)}*** (literal)` : rawV;
        envVars.push({ line: lineNo, scope: 'config', key: k, value: disp, secret: isSecret });
        rawRows.push({ line: lineNo, section: 'env', kind: 'env', name: `env.${k}`, signature: disp, badge: 'env', raw: isSecret ? `${k}: "<redacted>"` : clean });
        if (isSecret) {
          findings.push({
            severity: 'error',
            category: 'secrets',
            rule: 'plaintext-config-secret',
            line: lineNo,
            target: `env.${k}`,
            message: `Secret "${k}" appears hardcoded in ${fileName}; read it from process.env instead.`,
          });
        }
      }
      envDepth += (clean.match(/\{/g) || []).length - (clean.match(/\}/g) || []).length;
      if (envDepth <= 0) inEnv = false;
      continue;
    }

    const kv = clean.match(/^(baseURL|retries|workers|fullyParallel|forbidOnly|timeout|actionTimeout|navigationTimeout|globalTimeout|trace|video|screenshot|reporter|testDir|ignoreHTTPSErrors|command|url)\s*:\s*(.+?)(?:,|$)/);
    if (!kv) continue;
    const key = kv[1];
    const val = unquote(kv[2].replace(/,\s*$/, ''));

    if (key === 'baseURL') {
      hasBaseUrl = true;
      meta.baseURL = val;
      rawRows.push({ line: lineNo, section: 'use', kind: 'config', name: 'use.baseURL', signature: val, badge: 'baseURL', raw: clean });
    } else if (key === 'retries') {
      hasRetries = true;
      meta.retries = val;
      timeouts.push({ line: lineNo, name: 'retries', value: val, category: 'retries' });
      rawRows.push({ line: lineNo, section: 'execution', kind: 'timeout', name: 'retries', signature: val, badge: 'retries', raw: clean });
      if (val === '0') {
        findings.push({
          severity: 'warning',
          category: 'reliability',
          rule: 'zero-retries',
          line: lineNo,
          target: 'retries',
          message: 'retries is set to 0 unconditionally; consider enabling retries on CI (e.g. process.env.CI ? 2 : 0).',
        });
      }
    } else if (key === 'workers') {
      meta.workers = val;
      timeouts.push({ line: lineNo, name: 'workers', value: val, category: 'parallelism' });
      rawRows.push({ line: lineNo, section: 'execution', kind: 'timeout', name: 'workers', signature: val, badge: 'workers', raw: clean });
      if (val === '1') {
        findings.push({
          severity: 'warning',
          category: 'performance',
          rule: 'serial-workers-bottleneck',
          line: lineNo,
          target: 'workers',
          message: 'workers is pinned to 1 unconditionally; tests run serially and may bottleneck CI duration.',
        });
      }
    } else if (key === 'forbidOnly') {
      hasForbidOnly = true;
      rawRows.push({ line: lineNo, section: 'execution', kind: 'config', name: 'forbidOnly', signature: val, badge: 'ci', raw: clean });
    } else if (key === 'fullyParallel' || key === 'testDir' || key === 'command' || key === 'url') {
      rawRows.push({ line: lineNo, section: 'core', kind: 'config', name: key, signature: val, badge: 'core', raw: clean });
    } else if (key === 'reporter') {
      meta.reporter = val;
      rawRows.push({ line: lineNo, section: 'reporting', kind: 'config', name: 'reporter', signature: val, badge: 'reporter', raw: clean });
    } else if (/timeout$/i.test(key)) {
      timeouts.push({ line: lineNo, name: key, value: val, category: 'timeout' });
      rawRows.push({ line: lineNo, section: 'timeouts', kind: 'timeout', name: key, signature: `${val} ms`, badge: 'timeout', raw: clean });
      const ms = Number(val.replace(/_/g, ''));
      if (!Number.isNaN(ms) && ms > 120000 && key !== 'globalTimeout') {
        findings.push({
          severity: 'warning',
          category: 'performance',
          rule: 'excessive-timeout',
          line: lineNo,
          target: key,
          message: `${key} is ${ms}ms (>120s); long timeouts hide hangs and slow CI feedback.`,
        });
      }
    } else if (key === 'trace' || key === 'video' || key === 'screenshot') {
      captures.push({ line: lineNo, name: key, mode: val });
      rawRows.push({ line: lineNo, section: 'capture', kind: 'capture', name: `use.${key}`, signature: val, badge: 'capture', raw: clean });
      if ((key === 'trace' || key === 'video') && val === 'on') {
        findings.push({
          severity: 'warning',
          category: 'ci-artifacts',
          rule: `unconditional-${key}-capture`,
          line: lineNo,
          target: `use.${key}`,
          message: `${key}: 'on' records every passing test and inflates CI storage; prefer 'on-first-retry' or 'retain-on-failure'.`,
        });
      }
    } else if (key === 'ignoreHTTPSErrors') {
      rawRows.push({ line: lineNo, section: 'security', kind: 'config', name: 'use.ignoreHTTPSErrors', signature: val, badge: 'tls', raw: clean });
      if (val === 'true') {
        findings.push({
          severity: 'error',
          category: 'security',
          rule: 'ignore-https-errors',
          line: lineNo,
          target: 'use.ignoreHTTPSErrors',
          message: 'ignoreHTTPSErrors is set to true; TLS certificate verification is disabled.',
        });
      }
    }
  }

  if (!hasForbidOnly) {
    findings.push({
      severity: 'warning',
      category: 'reliability',
      rule: 'missing-forbid-only',
      line: 1,
      target: 'forbidOnly',
      message: 'forbidOnly is not set; accidental test.only() calls can pass CI silently.',
    });
  }
  if (!hasBaseUrl) {
    findings.push({
      severity: 'warning',
      category: 'config',
      rule: 'missing-base-url',
      line: 1,
      target: 'use.baseURL',
      message: 'No baseURL configured; relative page.goto("/") calls require an explicit baseURL.',
    });
  }
  if (!hasRetries) {
    findings.push({
      severity: 'warning',
      category: 'reliability',
      rule: 'missing-retries-policy',
      line: 1,
      target: 'retries',
      message: 'retries is not explicitly configured; declare a CI retry policy.',
    });
  }

  return finalizeResult(fileName, lines.length, meta, projects, timeouts, captures, envVars, findings, rawRows, 'Playwright');
}

function parseCypressConfig(text, fileName) {
  const lines = text.split(/\r?\n/);
  const meta = {
    framework: 'Cypress',
    baseURL: '(not set)',
    retries: '(default: 0)',
    workers: '(runner-managed)',
    reporter: 'spec (default)',
  };

  const projects = [];
  const timeouts = [];
  const captures = [];
  const envVars = [];
  const findings = [];
  const rawRows = [];

  let hasBaseUrl = false;
  let inEnv = false;
  let envDepth = 0;
  let curSuite = null;
  let vpW = '1000', vpH = '660';

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const clean = stripLineComment(lines[i]);
    if (!clean) continue;

    if (/^e2e\s*:\s*\{/.test(clean)) {
      curSuite = { line: lineNo, name: 'e2e', target: 'Cypress E2E', viewport: `${vpW}x${vpH}`, extra: 'default specs' };
      projects.push(curSuite);
      rawRows.push({ line: lineNo, section: 'e2e', kind: 'project', name: 'suite.e2e', signature: 'Cypress E2E testing suite', badge: 'e2e', raw: clean });
      continue;
    }
    if (/^component\s*:\s*\{/.test(clean)) {
      curSuite = { line: lineNo, name: 'component', target: 'Cypress Component', viewport: `${vpW}x${vpH}`, extra: 'component specs' };
      projects.push(curSuite);
      rawRows.push({ line: lineNo, section: 'component', kind: 'project', name: 'suite.component', signature: 'Cypress Component testing suite', badge: 'component', raw: clean });
      continue;
    }

    if (/^env\s*:\s*\{/.test(clean)) {
      inEnv = true;
      envDepth = (clean.match(/\{/g) || []).length - (clean.match(/\}/g) || []).length;
      continue;
    }
    if (inEnv) {
      const kv = clean.match(/^(['"`]?[A-Za-z0-9_.-]+['"`]?)\s*:\s*(.+?)(?:,|$)/);
      if (kv) {
        const k = unquote(kv[1]);
        const rawV = unquote(kv[2]);
        const isSecret = SECRET_KEY_RE.test(k) && !isPlaceholderSecret(rawV);
        const disp = isSecret ? `${rawV.slice(0, 4)}*** (literal)` : rawV;
        envVars.push({ line: lineNo, scope: 'cypress.env', key: k, value: disp, secret: isSecret });
        rawRows.push({ line: lineNo, section: 'env', kind: 'env', name: `env.${k}`, signature: disp, badge: 'env', raw: isSecret ? `${k}: "<redacted>"` : clean });
        if (isSecret) {
          findings.push({
            severity: 'error',
            category: 'secrets',
            rule: 'plaintext-config-secret',
            line: lineNo,
            target: `env.${k}`,
            message: `Secret "${k}" is hardcoded in cypress.config env; inject it via CYPRESS_${k} instead.`,
          });
        }
      }
      envDepth += (clean.match(/\{/g) || []).length - (clean.match(/\}/g) || []).length;
      if (envDepth <= 0) inEnv = false;
      continue;
    }

    const kv = clean.match(/^(baseUrl|specPattern|viewportWidth|viewportHeight|defaultCommandTimeout|pageLoadTimeout|requestTimeout|responseTimeout|execTimeout|retries|runMode|openMode|video|screenshotOnRunFailure|trashAssetsBeforeRuns|chromeWebSecurity|reporter)\s*:\s*(.+?)(?:,|$)/);
    if (!kv) continue;
    const key = kv[1];
    const val = unquote(kv[2].replace(/,\s*$/, ''));

    if (key === 'baseUrl') {
      hasBaseUrl = true;
      meta.baseURL = val;
      rawRows.push({ line: lineNo, section: 'e2e', kind: 'config', name: 'baseUrl', signature: val, badge: 'baseUrl', raw: clean });
    } else if (key === 'specPattern') {
      if (curSuite) curSuite.extra = `specPattern=${val}`;
      rawRows.push({ line: lineNo, section: curSuite ? curSuite.name : 'core', kind: 'project', name: 'specPattern', signature: val, badge: 'specs', raw: clean });
    } else if (key === 'viewportWidth') {
      vpW = val;
      for (const p of projects) p.viewport = `${vpW}x${vpH}`;
      rawRows.push({ line: lineNo, section: 'viewport', kind: 'config', name: 'viewportWidth', signature: `${val}px`, badge: 'viewport', raw: clean });
    } else if (key === 'viewportHeight') {
      vpH = val;
      for (const p of projects) p.viewport = `${vpW}x${vpH}`;
      rawRows.push({ line: lineNo, section: 'viewport', kind: 'config', name: 'viewportHeight', signature: `${val}px`, badge: 'viewport', raw: clean });
    } else if (key === 'retries' || key === 'runMode' || key === 'openMode') {
      if (key === 'runMode' || (key === 'retries' && !val.startsWith('{'))) meta.retries = val;
      timeouts.push({ line: lineNo, name: key, value: val, category: 'retries' });
      rawRows.push({ line: lineNo, section: 'retries', kind: 'timeout', name: key, signature: val, badge: 'retries', raw: clean });
      if ((key === 'runMode' || key === 'retries') && val === '0') {
        findings.push({
          severity: 'warning',
          category: 'reliability',
          rule: 'zero-retries',
          line: lineNo,
          target: key,
          message: `Cypress ${key} is 0; transient network or DOM flakes will fail CI runs immediately.`,
        });
      }
    } else if (/Timeout$/.test(key)) {
      timeouts.push({ line: lineNo, name: key, value: val, category: 'timeout' });
      rawRows.push({ line: lineNo, section: 'timeouts', kind: 'timeout', name: key, signature: `${val} ms`, badge: 'timeout', raw: clean });
      const ms = Number(val.replace(/_/g, ''));
      if (!Number.isNaN(ms) && ms > 120000) {
        findings.push({
          severity: 'warning',
          category: 'performance',
          rule: 'excessive-timeout',
          line: lineNo,
          target: key,
          message: `${key} is ${ms}ms (>120s); overly long timeouts hide hangs in CI.`,
        });
      }
    } else if (key === 'video' || key === 'screenshotOnRunFailure' || key === 'trashAssetsBeforeRuns') {
      captures.push({ line: lineNo, name: key, mode: val });
      rawRows.push({ line: lineNo, section: 'capture', kind: 'capture', name: key, signature: val, badge: 'capture', raw: clean });
      if (key === 'video' && val === 'true') {
        findings.push({
          severity: 'warning',
          category: 'ci-artifacts',
          rule: 'unconditional-video-capture',
          line: lineNo,
          target: 'video',
          message: 'video: true records every spec even on pass and slows CI runs; disable or retain only on failure.',
        });
      }
    } else if (key === 'chromeWebSecurity') {
      rawRows.push({ line: lineNo, section: 'security', kind: 'config', name: 'chromeWebSecurity', signature: val, badge: 'security', raw: clean });
      if (val === 'false') {
        findings.push({
          severity: 'error',
          category: 'security',
          rule: 'chrome-web-security-disabled',
          line: lineNo,
          target: 'chromeWebSecurity',
          message: 'chromeWebSecurity is set to false; same-origin security checks are disabled in Chromium.',
        });
      }
    } else if (key === 'reporter') {
      meta.reporter = val;
      rawRows.push({ line: lineNo, section: 'reporting', kind: 'config', name: 'reporter', signature: val, badge: 'reporter', raw: clean });
    }
  }

  if (!hasBaseUrl) {
    findings.push({
      severity: 'warning',
      category: 'config',
      rule: 'missing-base-url',
      line: 1,
      target: 'e2e.baseUrl',
      message: 'No baseUrl configured in Cypress config.',
    });
  }

  return finalizeResult(fileName, lines.length, meta, projects, timeouts, captures, envVars, findings, rawRows, 'Cypress');
}

function finalizeResult(fileName, totalLines, meta, projects, timeouts, captures, envVars, findings, rawRows, frameworkLabel) {
  const rows = rawRows.map((r, idx) => {
    const rowFindings = findings.filter((f) => f.line === r.line && (f.line !== 1 || idx === 0));
    const errCount = rowFindings.filter((f) => f.severity === 'error').length;
    const warnCount = rowFindings.filter((f) => f.severity === 'warning').length;
    return {
      index: idx + 1,
      line: r.line,
      name: r.name,
      kind: r.kind,
      section: r.section,
      signature: r.signature,
      badge: r.badge,
      risk: errCount > 0 ? `${errCount} error${errCount > 1 ? 's' : ''}` : (warnCount > 0 ? `${warnCount} warning${warnCount > 1 ? 's' : ''}` : 'ok'),
      errorCount: errCount,
      warningCount: warnCount,
      raw: r.raw,
      findings: rowFindings,
      attrs: [
        { key: 'Framework', value: frameworkLabel },
        { key: 'Section', value: r.section },
        { key: 'Setting', value: r.name },
        { key: 'Value', value: r.signature },
        { key: 'Line', value: String(r.line) },
      ],
    };
  });

  return {
    fileName,
    totalLines,
    meta,
    projects,
    timeouts,
    captures,
    envVars,
    findings,
    rows,
    stats: {
      rowCount: rows.length,
      projectCount: projects.length,
      timeoutCount: timeouts.length,
      captureCount: captures.length,
      envCount: envVars.length,
      findingErrors: findings.filter((f) => f.severity === 'error').length,
      findingWarnings: findings.filter((f) => f.severity === 'warning').length,
    },
  };
}

function parseE2eConfig(input, fileName = 'playwright.config.ts') {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const isCypress = /^cypress\./i.test(fileName) || (/\bdefineConfig\b/.test(text) && /\be2e\s*:\s*\{/.test(text) && !/\bprojects\s*:\s*\[/.test(text));
  return isCypress ? parseCypressConfig(text, fileName) : parsePlaywrightConfig(text, fileName);
}

function buildAuditMarkdown(entries) {
  const lines = [
    '# Playwright & Cypress E2E Reliability, Artifact & Security Audit',
    '',
    'Generated offline by Playwright & Cypress Viewer (zero code execution or cloud calls).',
    '',
    '## Summary',
    '',
    '| File | Framework | Base URL | Projects | Retries | Workers | Errors | Warnings |',
    '| --- | --- | --- | ---: | --- | --- | ---: | ---: |',
  ];
  for (const item of entries) {
    const p = item.parsed;
    lines.push(`| ${item.fileName} | ${p.meta.framework} | \`${p.meta.baseURL}\` | ${p.stats.projectCount} | ${p.meta.retries} | ${p.meta.workers} | ${p.stats.findingErrors} | ${p.stats.findingWarnings} |`);
  }
  lines.push('');

  for (const item of entries) {
    const p = item.parsed;
    lines.push(`## ${item.fileName}`, '');
    if (!p.findings.length) {
      lines.push('No static reliability, CI artifact or security findings detected.', '');
      continue;
    }
    lines.push('| Severity | Category | Rule | Line | Target | Finding |', '| --- | --- | --- | ---: | --- | --- |');
    for (const f of p.findings) {
      lines.push(`| ${f.severity.toUpperCase()} | ${f.category} | \`${f.rule}\` | ${f.line} | \`${f.target}\` | ${f.message} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const lines = [
    `# E2E Config Diff: ${leftName} vs ${rightName}`,
    '',
    '## Overview',
    '',
    `| Field | ${leftName} | ${rightName} |`,
    '| --- | --- | --- |',
    `| Framework | ${left.meta.framework} | ${right.meta.framework} |`,
    `| Base URL | \`${left.meta.baseURL}\` | \`${right.meta.baseURL}\` |`,
    `| Projects | ${left.stats.projectCount} | ${right.stats.projectCount} |`,
    `| Retries | ${left.meta.retries} | ${right.meta.retries} |`,
    `| Workers | ${left.meta.workers} | ${right.meta.workers} |`,
    `| Errors / Warnings | ${left.stats.findingErrors} / ${left.stats.findingWarnings} | ${right.stats.findingErrors} / ${right.stats.findingWarnings} |`,
    '',
  ];

  const lMap = new Map(left.rows.map((r) => [r.name, r.signature]));
  const rMap = new Map(right.rows.map((r) => [r.name, r.signature]));
  const keys = Array.from(new Set([...lMap.keys(), ...rMap.keys()])).sort();
  const changed = [];
  for (const k of keys) {
    const lv = lMap.has(k) ? lMap.get(k) : '(missing)';
    const rv = rMap.has(k) ? rMap.get(k) : '(missing)';
    if (lv !== rv) changed.push({ key: k, left: lv, right: rv });
  }

  lines.push('## Configuration Changes', '');
  if (!changed.length) {
    lines.push('No differences found across parsed configuration entries.');
  } else {
    lines.push(`| Setting | ${leftName} | ${rightName} |`, '| --- | --- | --- |');
    for (const c of changed) {
      lines.push(`| \`${c.key}\` | \`${c.left}\` | \`${c.right}\` |`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildMatrixCsv(parsed) {
  const lines = ['Category,Name,ValueOrTarget,Detail,Line'];
  for (const pr of parsed.projects) {
    lines.push(['project', pr.name, pr.target, `viewport=${pr.viewport}; ${pr.extra}`, pr.line].map(csvCell).join(','));
  }
  for (const t of parsed.timeouts) {
    lines.push(['execution', t.name, t.value, t.category, t.line].map(csvCell).join(','));
  }
  for (const c of parsed.captures) {
    lines.push(['capture', c.name, c.mode, 'artifact-policy', c.line].map(csvCell).join(','));
  }
  for (const e of parsed.envVars) {
    lines.push(['env', e.key, e.value, e.secret ? 'plaintext-secret' : 'plain', e.line].map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}

function buildMatrixMarkdown(parsed, fileName) {
  const lines = [
    `# Browser, Timeout & Capture Matrix: ${fileName}`,
    '',
    `- Framework: \`${parsed.meta.framework}\``,
    `- Base URL: \`${parsed.meta.baseURL}\``,
    `- Retries: \`${parsed.meta.retries}\``,
    `- Workers: \`${parsed.meta.workers}\``,
    `- Reporter: \`${parsed.meta.reporter}\``,
    '',
    '## Browser Projects & Suites',
    '',
    '| Name | Browser / Device | Viewport | Details | Line |',
    '| --- | --- | --- | --- | ---: |',
  ];
  for (const pr of parsed.projects) {
    lines.push(`| \`${pr.name}\` | ${pr.target} | ${pr.viewport} | ${pr.extra} | ${pr.line} |`);
  }
  if (!parsed.projects.length) lines.push('| (none) | - | - | - | - |');

  lines.push('', '## Retries, Workers & Timeouts', '', '| Setting | Category | Value | Line |', '| --- | --- | --- | ---: |');
  for (const t of parsed.timeouts) {
    lines.push(`| \`${t.name}\` | ${t.category} | \`${t.value}\` | ${t.line} |`);
  }
  if (!parsed.timeouts.length) lines.push('| (none) | - | - | - |');

  lines.push('', '## Trace, Video & Screenshot Capture', '', '| Setting | Policy | Line |', '| --- | --- | ---: |');
  for (const c of parsed.captures) {
    lines.push(`| \`${c.name}\` | \`${c.mode}\` | ${c.line} |`);
  }
  if (!parsed.captures.length) lines.push('| (none) | - | - |');
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  parseE2eConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildMatrixCsv,
  buildMatrixMarkdown,
};
