# tutorial-fixer

Tutorials keep getting readers long after their code stops working, and nobody re-checks them. **tutorial-fixer** takes a DEV (dev.to) article, finds out whether its code still type checks against today's npm package versions, says which package update broke it — and repairs the code block.

It is for DevRel teams and technical writers with years of published tutorials, and for the people who keep sending readers to them.

What it does, in one line: **check** (does the code still type check against the publish-date and current versions of its packages?), **batch** (the same for a whole author or a list of URLs), **fix** (repair the broken blocks with an open model and re-verify every repair in Docker), **site** (build the results page).

![The tutorial-fixer Check page showing the billing article result: verdict Wrong when published, 5 of 5 blocks checked, package versions then and now, and three real problems with their lines](docs/images/check-result.png)

## The local app

```bash
npx tsx src/cli.ts app
```

Starts a small web app on `http://127.0.0.1:8787` (it prints the address and takes the next free port if 8787 is taken). It listens on 127.0.0.1 only, uses no framework and no extra dependencies, and rejects requests whose Host or Origin is not its own address. Reloading the page reconnects to a running check or repair. A Docker status chip sits in the top bar; checks need Docker, and Repair needs `FIREWORKS_API_KEY` in `.env` (if it is missing, checks still work and Repair says what to set up).

- **Check** (`/`) — paste a dev.to article link and press Check; "Try an example" fills in the billing article. Live progress shows the real steps (fetch article, read code blocks, find versions, install publish-date copy, install current copy, type check, compare). The result shows the verdict, blocks checked, package versions then and now, and each real problem with its line — with type disagreements and missing context listed separately as not counted. If a saved report exists it is shown at once with "Saved result from <date>" and a "Run again" button. If there are real problems, **Repair** runs block by block with live status (asking the model, re-checking, passed, or needs a human), then shows before/after diffs, "Copy fixed block" for each repair, and "Download updated article" (the full Markdown with only the repaired blocks changed).
- **Find** (`/find`) — search DEV by tag, optional words in the title, a "published before" date, and how many to check (5 by default, 15 at most). Matches are articles with JavaScript or TypeScript code that imports npm packages. Select some and "Check selected" runs them two at a time with live status in each row; finished rows link to their full result; real problems sort first.
- **Library** (`/library`) — every check saved on this machine: title, author, publish date, verdict, number of problems and repairs. Filter by verdict, search by title.
- **Results** (`/results`) — the same numbers and charts as the site page, from the same saved data.

The app never publishes or edits anything on DEV.

## How it works

```mermaid
flowchart TD
    A[DEV article URL] --> B[Fetch body_markdown + published_at from the DEV API]
    B --> C[Extract fenced JS/TS/JSX/TSX/JSON/shell blocks]
    C --> D[Place each block at its file path, or check it as a standalone snippet]
    D --> E[Collect packages from install commands, package.json blocks and imports]
    E --> F[Resolve each package: newest stable on published_at = THEN, latest stable = NOW]
    F --> G[Docker: npm install --ignore-scripts in THEN and NOW copies]
    G --> H[Docker, network off: tsc --noEmit on both copies]
    H --> I{Compare errors}
    I -->|only in NOW, involves a package| J[Broken by updates: move one package at a time to find the culprit]
    I -->|in both copies| K[Article error: wrong when published]
    I -->|none| L[No break found]
    J --> M[fix: model repairs the block, Docker re-checks against NOW, max 3 attempts]
    M --> N[fixed/slug.md + fixed/slug.json]
```

## One real example: the billing article

Article: <https://dev.to/sholajegede/add-billing-to-your-saas-in-under-10-minutes-with-kinde-20md> (published 2025-07-20).

`check` found three problems: a truncated install package (not on npm) and two API mismatches that were already wrong when published. `fix` repaired all three; each repair type checks with current versions (the code is not run).

**1. Install command** — the package name was cut off:

```diff
-npm install @kinde-oss/kinde-auth-reac
+npm install @kinde-oss/kinde-auth-react
```

**2. Access-token getter** — `getAccessTokenRaw` is in neither the types nor the JavaScript of `@kinde-oss/kinde-auth-react`; the context exposes `getAccessToken`:

```diff
-const { getAccessTokenRaw, isAuthenticated } = useKindeAuth();
+const { getAccessToken, isAuthenticated } = useKindeAuth();
...
-    const token = await getAccessTokenRaw();
+    const token = await getAccessToken();
...
-}, [getAccessTokenRaw, isAuthenticated]);
+}, [getAccessToken, isAuthenticated]);
```

**3. `PortalLink` import** — the package root doesn't export `PortalLink` (our check finds the same error with the publish-date version too, so this was wrong when published); it is exported from the `/components` subpath:

```diff
-import { PortalLink } from "@kinde-oss/kinde-auth-react";
+import { PortalLink } from "@kinde-oss/kinde-auth-react/components";
```

The full article with only these blocks changed is in `examples/fixed/add-billing-to-your-saas-in-under-10-minutes-with-kinde-20md.md`, and the per-block record (before, after, reason, attempts, model, tokens, seconds) is in the matching `.json`. Copies of the reports and fixes for all my articles with real problems are in `examples/`.

In the app, the `getAccessTokenRaw` repair looks like this — the saved error, a sentence built from the saved error and the diff, and the before/after diff on a dark panel:

![The repair diff for the billing article's getAccessTokenRaw error: removed lines marked with a minus sign and added lines marked with a plus sign, changing getAccessTokenRaw to getAccessToken](docs/images/repair-diff.png)

## Results so far

All numbers below are computed from the saved JSON (the tool writes them to `reports/`; copies of my articles' reports are in `examples/reports/`) — the `site` command reads them, nothing is typed by hand.

**My articles (49 scanned from `sholajegede`):** 21 got a verdict — 14 no break found, 6 article errors, 1 broken by updates; 28 could not check (prose or shell-only articles with nothing that imports a package, plus one whose check stopped on an npm registry timeout). Seven articles have real problems: 1 broken by updates (lottie-react removed its default export and `LottieRefCurrentProps`), and 6 with errors that were wrong when published — the billing article has three (the truncated install package; `getAccessTokenRaw`, which is in neither the types nor the JavaScript of `@kinde-oss/kinde-auth-react`; and `PortalLink` imported from the root, which doesn't export it); free trials has two (`getKindeWebhookDecodedEvent`, not exported by `@kinde/webhooks`, and `isExistingUser`, not in the Kinde event type or its JavaScript); How Kinde Billing Works has two (`PortalLink` and `getAccessTokenRaw`); RBAC has JSX in a `.ts` file; the WhatsApp article uses `KindeUser.phone` and the side-project article uses `KindeUser.user_metadata`, neither of which is in the package's types or JavaScript. Type disagreements — extra props like `planInterest`/`pricingTableKey`, extra object keys like `requestBody`, a `KindeOrganization.name`, a Mastra `AgentConfig` model type — are kept in the reports but not counted as problems: the package's types can be incomplete.

**15 older tutorials by other writers, 2021–2024:** checked, 4 broken by updates. They were chosen from the DEV API by popularity and by packages with major releases since: tag searches for `zod`, `prisma`, `openai`, `langchain`, `reactrouter`, `nextjs` and `express`, filtered to 2021–2024, ranked by reactions, and kept only if the article's code actually imports the package — two per package family plus one spare.

**Repairs:** 7 blocks repaired across the four articles the fix stage was run on, 2 left for a human (the model could not produce a repair that passed re-checking). Every repair is type checked against the current versions in Docker before it is accepted.

![The Results page in the local app: 49 articles scanned, 21 got a verdict, 7 have real problems, 15 older tutorials checked with 4 broken by updates, 7 blocks repaired, 2 left for a human, and verdict bars for both groups](docs/images/results.png)

## Setup

- **Node.js 22 or newer** (uses the built-in `fetch`).
- **Docker**, or **Colima** on macOS (`colima start`). The tool stops with a clear error if the Docker daemon is not reachable — it never falls back to running installs or type checks on your machine.
- **A Fireworks API key** for the `fix` command only, in `.env`:

  ```
  FIREWORKS_API_KEY=...
  ```

  Copy `.env.example` to `.env` and fill it in. The key is only sent to `https://api.fireworks.ai/inference/v1` with model `auto`; it is never printed, logged or passed into Docker. `check`, `batch` and `site` do not need it.

```bash
npm install
npm test        # 168 unit tests, no Docker needed
npm run typecheck
```

## Commands

### `npx tsx src/cli.ts check <dev.to article URL>`

Fetches the article, resolves versions, installs and type checks THEN and NOW copies in Docker, and writes `reports/<slug>.json`.

```
tutorial-fixer — How to Implement RBAC in a Next.js 16 App With Kinde: A Step-by-Step Guide
https://dev.to/sholajegede/how-to-implement-rbac-in-a-nextjs-16-app-with-kinde-a-step-by-step-guide-1ic1 · published 2026-04-14 · by @sholajegede

Verdict: ARTICLE ERROR — problems in the article itself (no update break found)
Coverage: 10 of 10 code blocks checked

Article errors (1):
  [mislabelled-file] block #5: layout.ts contains JSX but is named .ts; checked as layout.tsx

THEN copy: install ok · tsc passed
NOW copy: install ok · tsc passed

Packages: 2 total, 2 changed since publish
  @kinde-oss/kinde-auth-nextjs  2.12.0 → 2.13.3
  next  16.2.3 → 16.5.3
```

Verdicts: **no break found**, **broken by updates** (an error appears only under today's versions; the tool then moves one package at a time to name the culprit), **article error** (an error a reader would hit, present in both copies), **could not check**. Missing context (files the article never shows, duplicate declarations from before/after variants, pseudo-code, untyped packages) is listed separately and left out of the verdict.

### `npx tsx src/cli.ts batch <dev.to username>`

Checks every article by that author that has JS/TS code or an install command. Two articles at a time, one shared npm cache volume, resumable (state in `.work/batch-<username>.state.json`), one failed article never stops the run. Writes `reports/summary.json`.

```
article                                      date       verdict          coverage culprit          secs
-------------------------------------------- ---------- ---------------- -------- -------------- ----
how-to-add-free-trials-to-your-saas-witho…  2026-05-14 article-error    6/6                       87
i-wanted-to-learn-faster-so-i-built-a-voi…  2025-07-31 broken           4/4      lottie-react   165.6
...
Totals: 49/49 checked · {"could-not-check":28,"no-break-found":14,"article-error":6,"broken-by-updates":1}
```

`npx tsx src/cli.ts batch --urls <file>` does the same for a list of URLs (one per line) and writes `reports/summary-<file>.json`. The 15 older tutorials were run this way: `.work/older-tutorials.txt` → `reports/summary-older-tutorials.json`.

### `npx tsx src/cli.ts fix <dev.to article URL>`

Reuses the saved report when it came from the current pipeline (otherwise runs `check` first). For each block with an update break or a real article error it sends the block, the exact errors, both package versions and the relevant type declarations from the installed NOW package to the model. When a method or export is missing, the model also gets the package's real names, closest first, with any `@deprecated` notes — and a repair that picks a deprecated name when a non-deprecated name is at least as close is rejected. The prompt also says whether each error was there at publish time or appears only with today's versions. The model returns the corrected block and a one-sentence reason; the fix is rejected if it adds `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`, a new `any`, a cast that hides the error, or deletes code without replacing it. Accepted only if a Docker re-check against NOW shows the errors gone and no new ones anywhere in the article; up to 3 attempts, then the block is marked "needs a human" and left alone.

```
Model answering: deepseek-v4p1-flash-1214-ultrafast
tutorial-fixer fix — Add Billing to Your SaaS in Under 10 Minutes (With Kinde)
https://dev.to/sholajegede/add-billing-to-your-saas-in-under-10-minutes-with-kinde-20md · published 2025-07-20 · model: deepseek-v4p1-flash-1214-ultrafast

Found: 3 blocks with problems
Fixed: 3 (type checks with current versions)
Needs a human: 0

✔ block #1 — fixed (1 attempt, 80.9s)
✔ block #5 — fixed (1 attempt, 90.9s)
✔ block #7 — fixed (1 attempt, 120.1s)
```

Writes `fixed/<slug>.md` (the full article with only the fixed blocks changed) and `fixed/<slug>.json`.

### `npx tsx src/cli.ts site`

Builds the static results page from the saved JSON into `site/index.html` (plus `site.css`, `site.js`) and copies my reports and fixes into `examples/`. It never includes titles, links, names or code from other writers — those appear as totals only.

```
site: /…/tutorial-fixer/site/index.html
numbers: scanned 49, tested 21, problems 7, older checked 15, older broken 4, repaired 7, left for human 2
```

Open `site/index.html` in a browser. When `reports/` exists it also refreshes `examples/` (the saved reports and fixes for my articles with problems, plus `examples/summary.json` with the totals and verdict counts). On a fresh clone `reports/` and `fixed/` are not committed — `site` then builds the same page and the same numbers from `examples/` alone, without touching it.

## Reproducing the billing result

```bash
npx tsx src/cli.ts check https://dev.to/sholajegede/add-billing-to-your-saas-in-under-10-minutes-with-kinde-20md
npx tsx src/cli.ts fix   https://dev.to/sholajegede/add-billing-to-your-saas-in-under-10-minutes-with-kinde-20md
```

Expected: `check` reports `article-error`, 5 of 5 blocks checked, with three problems — the unknown package `@kinde-oss/kinde-auth-reac` and two `TS2305`/`TS2339` errors in `snippets/snippet-5.tsx` and `snippet-7.tsx`. `fix` reports 3 found, 3 fixed (needs a human: 0) and writes `fixed/add-billing-…md` and `.json`. The saved copies are in `examples/reports/` and `examples/fixed/`.

## Safety

- Article content is untrusted. Shell commands from an article are never executed — only package names are read out of them.
- Every install and type check runs in Docker (`node:22`), with `npm install --ignore-scripts` and no host secrets.
- The type check runs with the network off (`--network none`); the install is the only networked step, inside Docker.
- The Fireworks key stays in the host process; it is never passed into Docker.
- All article content is HTML-escaped before it reaches the results page.

## Limits

- **JavaScript and TypeScript only** — JS, TS, JSX, TSX, plus JSON and shell blocks for install commands and `package.json` dependencies. Other languages are ignored.
- **DEV only** — articles come from the public DEV API.
- **Type checks only** — the code is never run. "Type checks with current versions" is not the same as "works".
- Type checks use the current TypeScript compiler for both THEN and NOW copies, and add a few packages the article may not list (TypeScript, `@types/node`, and for JSX: `react`, `react-dom`, `@types/react`, `@types/react-dom`); these are reported separately as infra and never blamed as breaks.
- Packages without bundled types cannot break the type check unless the article's code imports them from a typed version.

## Built with

Built with **Claude Code through Fireworks Nexus on open models**. The `fix` stage's repairs are made by **deepseek-v4p1-flash-1214-ultrafast** — the model Fireworks' `auto` router selected when asked (the tool prints the answering model on every run).

## License

MIT — see [LICENSE](LICENSE). Copyright (c) 2026 Shola Jegede.
