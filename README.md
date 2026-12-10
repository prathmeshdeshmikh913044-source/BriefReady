# BriefReady by Team Parallax

This release uses the latest standalone frontend’s fixed “trust.” headline, the animated book opening, and the server-connected marketplace and briefing workflows. Start the Node server and open the local URL. Opening the HTML directly from Downloads bypasses the API.

## Windows and VS Code

Use Node.js 24 LTS (including npm). Save the ZIP in Downloads. From PowerShell, extract into a new folder, then open that folder in VS Code.

```powershell
Expand-Archive -LiteralPath "$HOME\Downloads\BriefReady-Final-Full-Stack.zip" -DestinationPath "$HOME\Downloads\BriefReady-Final-Full-Stack"
Set-Location "$HOME\Downloads\BriefReady-Final-Full-Stack"
Get-Item .\package.json, .\local.cjs
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

In `.env`, set `GEMINI_API_KEY` to your Gemini API key. This release uses `GEMINI_MODEL=gemini-3.5-flash-lite` for lower latency and `GEMINI_FALLBACK_MODEL=gemini-3.1-flash-lite` for a transient provider failure. Both models must be available to the same Google API project. Run `node configure-fast.cjs` once to update those two model settings in your existing .env while keeping your API key, Google OAuth and database settings. A successful fallback records the model used in the project. Leave the fallback empty to retry the primary model. Keep your real .env private.

After saving .env, run from the folder containing package.json:

```powershell
npm.cmd start
```

Open **http://localhost:3000**. The public overview and animated opening book are the first view for a fresh tab. There are no npm dependencies to install. The first API request creates `data/briefready.sqlite` and initializes the schema. Keep the data folder between runs. Stop with Ctrl+C. On future runs enter the same extracted folder and use the same start command. The .cmd suffix works in PowerShell even where npm.ps1 is blocked.

## Try the workflow

1. Choose Freelancer and create an account, or enter as a guest freelancer. Guest ownership belongs to that browser session. Enter a request in Paste and choose Analyze & Review. This sends the request to Gemini; review its result before sharing. Open saved projects from Profile → Saved Projects. Save as Draft stores the request in the account database. Analyzing a saved draft or accepted marketplace brief updates that same project. The Local shop, Pottery workshop and Hinglish buttons load prepared examples directly into Verify. Continuing an unchanged prepared example uses its saved result. Editing its original message and analyzing sends the new text to Gemini.
2. Use Verify to inspect a quote. Click a finding to see its recorded passage. Reply evidence is labeled separately. Missing fields display To be confirmed. Ticking a checklist item tracks work and does not change the evidence label. The confirmed count is the number of saved findings labeled Confirmed divided by all saved findings, including exclusions.
3. In Questions, select Publish to client on the questions to share. Each selection saves immediately. Create an invite and copy the full private link. A client can also paste the token from the invite parameter. A project ID alone grants no access. Invites expire in seven days. Revoking an invite prevents further joins; existing memberships persist.
4. Open the invitation in a separate browser profile or private window. Join as a client account or client guest. An email-limited invitation needs a matching signed-in email; an unrestricted invite supports a guest. A client may register first and join later from Questions. The server returns only shared questions and any explicitly published brief.
5. Submit a specific answer, or paste a follow-up in the freelancer's Merge Reply box. Each change links to a source message. A reply that settles nothing is still recorded. Refresh the freelancer's page to see changes made in another browser.
6. Edit and save the Final Brief. Copy, TXT and Markdown use the saved text. Explicitly publish it with the existing send-for-approval control to share a version with the client. When a later answer changes a decision, an untouched generated line updates; a manually rewritten line is retained and a separately labeled decision line is appended if needed.

**Another device on the same LAN:** Set APP_ORIGIN to the exact address reachable by both devices, e.g. http://192.168.1.20:3000, and restart. Open that identical URL on both devices. Localhost only reaches the current device. Allow the server on the Windows private network if required. Use HTTPS for internet hosting. Google OAuth requires a registered origin and callback; use localhost for local Google sign-in.

## Providers and durable storage

**Google sign-in.** In Google Cloud, configure the OAuth consent screen and a Web application OAuth client. For local development register http://localhost:3000 as the JavaScript origin and http://localhost:3000/api/auth/callback as the exact authorized redirect URI. Add test users if the consent screen is in testing. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the server .env, then restart. For a hosted domain set APP_ORIGIN to its HTTPS origin, register that origin and its /api/auth/callback URI, and configure the same variables on the host. The server exchanges the authorization code, obtains the verified Google profile, and creates its own session. Existing email/password users can link their matching verified Google identity from Settings after signing in with their password. No mobile OTP control was present. Do not enter a Google password in BriefReady's email form.

**Local database.** Uses Node's built-in SQLite driver. No database account is required. Accounts, password hashes, opaque session hashes, memberships, invite hashes and rate-limit counters have separate tables. A versioned project row contains stable finding/question IDs, original and reply sources, answers, settings and brief edits. A revision-checked SQL write commits each reply with its evidence, decisions and question states. A stale write returns 409. Server errors do not log request bodies, model output or API keys.

**Vercel preparation, not deployed.** Use Node 24.x and the project root as the Vercel root. Use the Other framework preset with public as the static output directory. api/handler.js is the function entry. vercel.json routes /api requests and includes lib/schema.sql. Create a Turso/libSQL database and a read/write database token. Set TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, APP_ORIGIN, GEMINI_API_KEY and GEMINI_MODEL, GEMINI_FALLBACK_MODEL, and OAuth variables if using Google. The app creates the tables from lib/schema.sql on first use. Schema creation requires write privileges. Local SQLite is deliberately refused on Vercel because function disks are ephemeral. Turso/Vercel and Google OAuth need a live integration test with your credentials before deployment.

## What the server checks

- Plain text input is limited to 8,000 UTF-16 code units. Structured Gemini output is parsed and checked before saving. Unknown labels, invalid shapes, duplicate questions and unsupported quotes fail the analysis.
- Evidence uses zero-based UTF-16 offsets with an exclusive end. A unique verbatim quote can recover a bad offset. A repeated quote requires an explicit matching range. Clause-level cues and a separate Gemini meaning check guard against treating conditional scope, negation or unrelated passages as a commitment. These checks can still make semantic mistakes; freelancer review remains part of the workflow.
- Questions are ranked, tied to findings and capped at seven, with fewer than five when there are fewer distinct unresolved decisions. Unapproved suggestions do not become deliverables. A direct answer targets its question ID. Free-form changes must be grounded in non-overlapping reply passages, and ambiguous matches stay open.
- Rate limits use database counters. Analysis is capped at ten requests per minute per connection IP as seen by the server and per user. Shared proxies can share an IP limit. Each analysis or reply operation has a shared 40-second Gemini budget, with at most 14 seconds per extraction/reply attempt and 10 seconds per verification attempt. Transient failures can retry once per stage after a short randomized delay, respecting a provider Retry-After header when it fits the remaining budget. A transient provider failure uses the configured fallback on the second attempt. No project result is saved until exact quote and independent semantic checks pass. Invalid output, missing keys, quota errors and access errors are reported for correction.
- Email passwords use salted scrypt hashes. Sessions expire after seven days and use HttpOnly, SameSite cookies (Secure on HTTPS). Only a freelancer owner can modify project scope. Client access requires membership. Invite tokens are random and only their hashes are stored. Browser storage is used for typing recovery, history and preferences. The explicit Save as Draft action writes to the database.
- The existing attachment UI records file names and external links. It does not upload file bytes. The existing approval and scope-change controls are retained. No additional Round 3 feature was introduced.

## Smoke tests

```powershell
npm.cmd test
```

The Node test starts the real local.cjs HTTP server on port 31387 with a temporary database, isolated sessions and a test-only Gemini transport. It checks account access, evidence, invitations, replay handling, tentative/rejected replies, failure recovery and saved brief contents. The fixture is injected only by the test process. A normal npm.cmd start always calls the real provider or returns a configuration error.

The browser smoke tests use independent Chromium sessions and injected provider fixtures. One covers the brief and invitation workflow. The second covers the marketplace from desktop freelancer and mobile-width client signup through profile discovery, request, counter-offer, acceptance, linked brief analysis and cross-account chat. Hosted Turso, live Gemini and live Google OAuth require the user's environment credentials and a deployment check.

## Source and scope

The input was BriefReady-Corrected.html plus the Round 1 presentation and official statement. The standalone HTML contained no imported local server or API modules. public/index.html preserves the interface, original intro and event model. public/utilities.css contains the original Tailwind 3 utilities precompiled for local use, with the license beside it. The existing Google Fonts request is retained.

- local.cjs, package.json and .env.example provide the Windows entry point and configuration.
- api/handler.js and lib/router.cjs handle same-origin requests.
- lib/gemini.cjs validates extraction, reply matching and evidence.
- lib/auth.cjs, lib/db.cjs, lib/schema.sql, lib/projects.cjs and lib/common.cjs handle authentication, role-aware storage and updates.
- test/ contains isolated development checks. The original 15-case evaluation CSV is included for the live audit.
- The supplied documents did not identify features 23 and 59 by number. No feature was added based on those numbers. AI assistance was used for backend integration and smoke tests.

### Existing controls and their connections

| Control | Original HTML handler | Integrated operation |
| --- | --- | --- |
| Analyze & Review | handleAnalyzeReview, analyzeCustomText | POST /api/analyze with the original message and a retry identifier |
| Save & Settle / Submit answer | settle-question, client-submit-one | Project answer action with a stable question ID |
| Merge Reply | mergeBulkReply | Project merge action, returning changed finding IDs |
| Publish / share / join | publish-selected-questions, create-client-invite, loadLocalProjectByCode | Owner-only publish patches, expiring invitations and authenticated membership |
| Final Brief | renderStep4, formatBriefDocument | Saved brief edit and published snapshot; copy and export read the saved document |

### Optional browser smoke test

The browser smoke runner is separate from the base app. If Python 3 and the Python Playwright package are installed, install Playwright's Chromium (`py -m playwright install chromium`) and run `py test/browser_smoke.py` from this folder. It launches its own server on port 3189 and uses an isolated temporary database. Alternatively set BRIEFREADY_CHROMIUM to a local Chromium executable. No provider credentials are required for this test.

## Marketplace walkthrough

1. Create a freelancer account. Open **Rate and Limit**, set availability, and save the profile. Published profiles are discoverable by other signed-in users, with account email and phone omitted.
2. In a separate browser session, create a client account. Find the freelancer, send a request, and negotiate. Only the recipient of the latest offer can accept it. Acceptance adds a shared project and chat to both accounts.
3. Open the project brief as the freelancer, analyze the saved request, then publish selected questions. The client can answer and review the published brief in the same project. Brief attachments support PDF, PNG, JPEG and WebP files up to 2 MB, plus web links. Chat attachments use web links after acceptance.
4. Complete the milestones, then have both parties mark the project complete. The client can leave one project review and the freelancer can reply once. The client may record a payment made outside BriefReady. The earnings page uses those recorded payments. There is no payment processor or escrow in this build.
5. Messages, notifications, blocking and reports persist in the database. Reports are recorded for operator review. The app does not claim phone verification. A Google-verified email badge comes from the account’s Google credential.

Existing local users and briefs can be kept by stopping the server and moving the existing `data/` into this project, along with the local `.env`. On first start the schema adds the marketplace and attachment tables. Real accounts start with their own records. The optional demo has a separate marketplace dataset with clearly labeled sample people, jobs and reviews. Do not publish `.env` or `data/`.

The marketplace uses one revision-checked SQLite/Turso state document for its negotiation, project and messaging records. This keeps acceptance and milestone changes consistent for a small deployment. Larger deployments should move the marketplace to per-entity tables with paginated reads.

## Optional tests

Run `npm.cmd test` for API and database regression tests. For Chromium tests with the Python Playwright package, run `py test/browser_smoke.py` and `py test/marketplace_browser.py`. Set `BRIEFREADY_CHROMIUM` to an existing Chromium executable if necessary. The normal application has no npm dependencies to install.

The startup log must include `fast-analysis-v3`. A 60-second extraction timeout identifies an older running backend. Stop that process and start this folder. The 40-second budget covers Gemini calls, including verification and retries. Database and network overhead may add time. The release was tested with simulated provider errors and a real 14-second stalled fetch. Live Gemini latency and model access require your API credentials.


## Instant examples and full workspace demo

- The landing page and login dialog offer Freelancer demo and Client demo. These work without a Google login or Gemini API key.
- The demo toolbar switches between both roles in the same private example workspace. Questions, approvals, chat and project progress use the normal backend and persist through refresh. Exit demo returns to the account that was signed in before the demo.
- Each private demo contains three prepared briefs, a source-backed exclusion, editable questions, suggested sample answers, an example PDF download, a pending scope change, published brief version, requests and counteroffers, an active project, a completed project, messages, sample earnings, ratings and notifications.
- In Questions, choose Use example answer or the suggested answer chip, then Save & Settle / Submit answer. Exact prepared answers settle immediately. An acknowledgement or a different reply is saved for review. Custom live AI analysis is available after changing the original message.
- Reset example data starts a fresh demo workspace. Previous demo access expires after 24 hours. Expiry ends access and does not delete its database records. Operators should include expired demo records in their data-retention cleanup.
- Real account directories omit demo identities. Demo users can act only on accounts in their own example marketplace. Authorization still applies to project membership and files.
- Examples loaded within a normal freelancer account become labeled example projects in that account. They do not silently invite a real client.

Run `npm.cmd test` for the backend tests. Run `py test/demo_browser.py` for the instant examples and role menus at desktop and phone widths. Browser tests require Python Playwright and Chromium, as described above.

## Deployment checks still required

Configure Turso database URL/token for persistent Vercel storage, the deployed APP_ORIGIN, and the Google OAuth callback for that HTTPS origin. Test live Gemini and Google OAuth using your own provider configuration, then check the hosted site in a private window and on a phone. The included tests simulate Google/Gemini. Example mode uses actual database writes without external AI calls.

Payments in this release are records of payments made outside BriefReady. Live payment collection and mobile-number OTP sign-in are not implemented.
