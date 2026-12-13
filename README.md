# Seha Login Test Flow

Internal utility to automate Seha login flows with Playwright, extract the auth token, and optionally write it into another local project environment file.

## Overview

![Seha Token Grabber Overview](public/Seha-token-grabber-overview.gif)

[Seha Token Grabber Overview Video (MOV)](public/Seha-token-grabber-overview.mov)

## What This Project Does

This app provides a UI to manage multiple login profiles and run a scripted browser flow per profile.

For each user profile, it can:

1. Open the Seha login page.
2. Optionally detect if already logged in and perform logout first.
3. Execute a fixed step sequence (login, OTP, account selection, menu navigation, service click).
4. Read auth data from localStorage (inside a target iframe).
5. Parse and return the token.
6. Save that token to your clipboard and, if configured, to another project file:
   environments/.env.development.local

## Tech Stack

- Next.js 16 (Pages Router)
- React 19
- TypeScript
- Playwright (Chromium)
- Tailwind CSS v4 + shadcn/ui components

## Setup (Fresh Clone)

Prerequisites:

- Node.js 18+
- npm
- Desktop environment (the flow launches a visible browser window)
- Internet access on first setup (to download Chromium)

Run these commands once after cloning:

```bash
git clone <repo-url> seha-login-test-flow
cd seha-login-test-flow
npm install
npm run dev
```

Open:

http://localhost:3001

Important note about Playwright and Chromium:

- `playwright` is the automation library.
- `chromium` is the browser binary that Playwright controls.
- This project needs both; `npm install` usually installs both because `postinstall` runs `npx playwright install chromium`.
- If Chromium is missing or lifecycle scripts were skipped, run:

```bash
npx playwright install chromium
```

## How The UI Works

### 1) Project tabs

Profiles are grouped by project tab.

- Add, rename, and delete project tabs from the top bar.
- Each tab has its own users and optional local path setting.
- If old single-project data exists, it is migrated automatically to a default tab named "Project Name".

### 2) Project path

Per tab, you can set a local project path (absolute path on your machine). After a successful run, token write-back uses this path.

This field is optional.

Target file:

environments/.env.development.local

Written key:

VITE_DEV_TOKEN=<token>

### 3) Per-tab run configuration

Each project tab also stores its own run configuration:

- Environment dropdown (DEV, QA, STAGING, PROD)
  - Switching environment rewrites the domain in the iframe URL pattern (devclan.io → qaclan.io → leanstg.io → seha.sa), e.g. `pal.devclan.io` becomes `pal.qaclan.io`. A custom host with no known environment domain is left as is.
  - Users are separate per environment: users added under DEV are not shown under QA until you add them there.
- Service name input (default: خدمات مركز التأمين الصحي الوطني)
- Iframe URL pattern input (default: eligibility-engine.devclan.io)
- Close test window after run toggle

Service name notes:

- This value is the submenu option text clicked after hovering Services (الخدمات) in the side menu.
- If this value is empty, the flow is expected to fail at service selection.

Iframe URL pattern notes:

- This value is used to locate the embedded iframe where token localStorage is read.
- It should be a partial match of the iframe src (for example: eligibility-engine.devclan.io).
- If this value is empty, token extraction is expected to fail.

### 4) User profiles

Each profile contains:

- Display label
- Optional category
- Username
- Password
- Accordion name (Arabic text supported)
- Account name (Arabic text supported)
- Optional business flag (`Seha Business User`)

Actions per profile card:

- Run flow
- Edit
- Delete
- Copy token
- Retry saving token to env file

### 5) Import and export

- Export downloads current tab users as JSON.
- Import expects a JSON array of user profiles.
- Missing user ids in import are auto-generated.

## Runtime Flow Details

The executable flow template is defined in flows.config.ts and bound to user-specific values.

Main behavior:

1. Navigate to login URL.
2. Check auth state by probing a logout selector.
3. If logged in and configured, execute logout steps and reload login page.
4. Fill username/password.
5. Submit login.
6. Enter OTP (default in template: 1234).
7. If profile is marked as business user, click Business tab first (`.ant-tabs-tab[data-node-key="2"]`).
8. Select accordion and account using per-user names.
9. Handle modal/popup dismiss logic when visible.
10. Hover side menu and click target service item text from the per-tab Service Name input.
11. Extract token from localStorage key persist:auth.

Token source configuration:

- Storage context: iframe whose src contains the configured Iframe URL pattern (default: eligibility-engine.devclan.io)
- localStorage key: persist:auth
- JSON path: token

Extraction retries up to 10 attempts with delay, then returns a descriptive error.

## API Endpoints

### POST /api/run-flow

Runs the Playwright flow for one user and streams progress using Server-Sent Events style data lines.

Request body:

```json
{
  "user": {
    "id": "user-id",
    "label": "Display name",
    "username": "1110201888",
    "password": "Pass@123",
    "accordionName": "حساب مجمع طبي",
    "accountName": "مقدم خدمة التحقق من التغطية",
    "category": "optional",
    "isBusiness": true
  },
  "baseUrl": "https://seha.devclan.io",
  "closeWindowAfterRun": true,
  "serviceName": "خدمات مركز التأمين الصحي الوطني",
  "iframeUrlPattern": "eligibility-engine.devclan.io"
}
```

Notes:

- `serviceName` is optional in payload; if omitted, default is used.
- `iframeUrlPattern` is optional in payload; if omitted, default is used.
- `closeWindowAfterRun=false` keeps browser open after completion.
- Endpoint still accepts legacy body shape (user fields at root), but UI uses the wrapped payload above.

Event payloads:

- Step event:

```json
{ "type": "step", "index": 3, "total": 14, "label": "Submit login" }
```

- Success event:

```json
{ "type": "done", "token": "..." }
```

- Error event:

```json
{ "type": "error", "error": "..." }
```

### POST /api/write-env

Writes or updates VITE_DEV_TOKEN in:

<projectPath>/environments/.env.development.local

Request body:

```json
{
  "projectPath": "/absolute/path/to/target/project",
  "token": "..."
}
```

Response:

```json
{ "success": true }
```

or

```json
{ "success": false, "error": "..." }
```

## Local Storage Keys Used By This App

- token-grabber-projects
  Stores project tab metadata, active tab, and project paths.
- token-grabber-users:<ProjectName>:<ENV>
  Stores users for each project tab and environment (DEV, QA, STAGING, PROD).
- token-grabber-users:<ProjectName>
  Legacy key (migrated into the project's currently selected environment).
- token-grabber-users
  Legacy key (migrated into project-aware storage).

## Project Structure

- pages/index.tsx
  Main UI: projects, users, run state, import/export, clipboard, env save feedback.
- pages/api/run-flow.ts
  Validates request, runs flow, streams step/progress events.
- pages/api/write-env.ts
  Writes token into target .env file.
- lib/playwright-engine.ts
  Playwright browser automation engine and token extraction logic.
- flows.config.ts
  Flow template, selectors, step definitions, and per-user flow builder.

## Notes and Caveats

- The flow depends on exact CSS/text selectors from the target Seha UI; if that UI changes, selectors must be updated.
- Browser launches in headed mode (headless: false), so visible browser interaction is expected.
- Credentials and profile data are stored in browser localStorage in plain text for convenience.
- This tool is intended for internal dev/test workflows, not production auth handling.

## Scripts

- npm run dev - start local dev server
- npm run build - build production bundle
- npm run start - run production server
