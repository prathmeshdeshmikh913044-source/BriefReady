# BriefReady verification

Tests ran locally with temporary SQLite databases. Google and Gemini responses in the provider tests were simulated. Prepared examples ran without a Gemini key.

| Workflow | Result and coverage |
| --- | --- |
| Prepared examples | Local shop, Pottery workshop and Hinglish request load saved findings, exact source evidence, questions and briefs without sending /api/analyze. Continuing an unchanged example avoids that endpoint. |
| Custom message | Editing an example sends the custom text to /api/analyze. An unavailable provider leaves that text in the input. |
| Both demo roles | Client and freelancer share sample projects. Switching roles and refresh preserve data. Exit restores the previous signed-in account. Reset creates fresh sample records. |
| Role menus | Freelancer dashboard, projects, requests, messages, earnings and rate/limit/reviews, plus client directory, requests, messages and projects, opened in Chromium at 1440 px and 390 px. |
| Reply updates | Prepared answers update their matching finding and retain exact reply evidence. Other findings stay unchanged. Acknowledgements settle nothing. |
| Brief and files | Manual edits, publishing, client approval, saved versions, clipboard, Markdown download, example PDF download and membership checks pass. |
| Marketplace | Profile, directory, request, counteroffer, accept, shared brief, chat, milestones, two-party completion, recorded payment, reviews/replies and authorization pass. |
| Isolation | Separate demos cannot read each other's projects. Real directories omit demo profiles. Demo marketplace changes do not modify real projects. |
| Provider resilience | Simulated 503 fallback and a real 14-second stalled fetch abort/recovery pass. |
| Authentication | Email/password and guest sessions use the actual server/database. Google OAuth tests use a simulated Google provider. |

Commands used were npm test, and the Python Playwright scripts test/browser_smoke.py, test/marketplace_browser.py and test/demo_browser.py with BRIEFREADY_CHROMIUM set to a local Chromium executable.

Deployment verification remains pending. Configure hosted Turso, production APP_ORIGIN and the Google callback, then test live Google sign-in and Gemini on the hosted URL. The CSV's 15 inputs were not independently labeled or measured with the live model in this run.

Live payment collection and mobile OTP login are not implemented. Demo earnings use labeled sample payment records.
