# Playwright & Cypress Viewer for VS Code

Inspect `playwright.config.*` and `cypress.config.*` files in VS Code without executing TypeScript or JavaScript, launching browsers, or making any network requests. End-to-end test configs often ship with `trace: 'on'` or `video: 'on'` causing heavy CI artifact bloat, `retries: 0` without CI flake protection, `workers: 1` serial bottlenecks, `ignoreHTTPSErrors: true` or `chromeWebSecurity: false`, missing `forbidOnly`, or hardcoded credentials in `env`. This extension parses Playwright and Cypress configs statically in plain JavaScript with zero cloud calls.

![Playwright & Cypress Viewer showing browser projects and devices matrix, retries, timeouts, parallel workers, trace and video capture matrix, baseURL and static findings](images/screenshot.png)

## What it opens

- `playwright.config.ts`, `playwright.config.js`, `playwright.config.mts`, `playwright.config.mjs` and `playwright.config.cjs`.
- `cypress.config.ts`, `cypress.config.js`, `cypress.config.mjs` and `cypress.config.cjs`.
- Any matching file via the Command Palette or Explorer context menu (Open in Playwright & Cypress Viewer).
- Nothing to install, no Playwright or Cypress CLI invoked, no code execution, no cloud or network calls.

## The free part

- E2E config summary bar: shows framework (`Playwright` or `Cypress`), `baseURL`, retries, workers, reporter, line count, and counts for browser projects, timeouts, capture settings and static findings.
- Browser projects and devices matrix: lists every Playwright project (`name`, `devices[...]`, viewport, `dependencies`, `testMatch`) or Cypress suite (`e2e`, `component`, `specPattern`, viewport).
- Capture and execution audit: inspects `trace`, `video`, `screenshot`, timeouts, retries, workers, `webServer` and environment variables.
- Dedicated tabs for Projects & Browsers, Retries, Timeouts & Capture, and Static Findings.

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown E2E reliability, CI artifact and security audit for one file or a folder, compare two `playwright.config.*` or `cypress.config.*` files in Markdown, or export Markdown and CSV browser project and capture matrices locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reading a multi-project `playwright.config.ts` or `cypress.config.ts` in plain text makes it easy to miss a serial worker bottleneck, an unconditional `video: 'on'` setting, or a hardcoded secret inside `env`. A local inspector puts browser projects, capture policies, timeouts, retries and findings on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-playwright-cypress-config-viewer/](https://vscode.zovo.one/extensions/zovo-playwright-cypress-config-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
