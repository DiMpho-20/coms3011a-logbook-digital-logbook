# Changes since the group submission

The group submitted Digital Logbook on **11 October 2026** (commit `79903cb`).
Everything below is work I (Dineo) did on my own after that date. The full detail
of each review is in [`docs/project/audits/`](docs/project/audits/).

## 25–26 November 2026: first review and clean-up

**Bugs fixed**
- The frontend tests failed on any day after the 15th of the month, because one test depended on the date.
- The frontend ignored the `VITE_API_URL` setting, so the API address couldn't be changed without editing code.
- Signing out only cleared the browser. A copied login token kept working for 7 days. Signing out now ends every session on the server too.
- The API accepted requests from any Cloudflare Pages site, not just ours. It now only allows a list of approved sites.
- Server errors could show internal details to users. They now show a plain "Internal server error".
- A public `/api/db-check` page revealed which database we use. It was removed.

**Improvements**
- Added security headers (helmet), a proper "not found" reply and one central error handler to the API.
- Project time totals are now added up in the database instead of loading every entry.
- The open work list now loads in pages instead of all at once.
- Split five very large page files into smaller pieces that are easier to read.
- Turned on TypeScript strict mode and stated the Node version the project needs.
- Added automatic checks on GitHub (type check, lint, tests and build on every push).
- Added a licence, rewrote the README and reorganised the documentation.

## 11 December 2026: my own hosting and a second review

**Hosting**
- Moved the app to my own accounts: Cloudflare Pages for the website, Render for the API and Neon for the database. The live site now runs the latest version.
- Added a security policy (CSP) to the website, and stopped the Docker image downloading packages from an unofficial mirror.

**Bugs fixed**
- **Email capitals:** `Name@Mail.com` and `name@mail.com` were treated as two different people. One inbox could end up with two accounts, and a capital letter could stop someone signing in.
- **Entries that wouldn't save:** a calculated field that divided by zero (for example Pages ÷ Hours with Hours at 0) blocked the whole entry. Now only that one value is left empty.
- **Email verification skipped:** with Brevo as the only email service, new accounts were verified automatically without an email.
- **Missing database indexes:** 11 indexes were planned in the schema but never created, so lists and statistics got slower as data grew.
- **Broken links showed a server error:** a link like `/projects/abc` now says "not found".
- **Saved statistics mix-up:** switching projects quickly could show the previous project's statistics.
- **Fresh setup broken:** copying the example settings file as-is stopped new local accounts from signing in.

**Improvements**
- Updated packages with known security problems (17 warnings down to 1).
- Added 45 tests for the fixes above. All 1,691 tests passed at that point.

**New look**
- Pink and clean design: pink buttons and highlights, a soft blush sidebar, mauve-grey text and rounder corners. It only changes colour values in the stylesheet, so the app is no slower.
- The landing and sign-in pages are now soft pink. Every 3D, glow and motion effect is kept.

## 12 December 2026: Continue with Google

- Added a **Continue with Google** button to the sign-in and sign-up pages. Google checks who the person is, so the app never sees a password for them.
- A Google sign-in links to an existing account with the same email, or creates a new one. Two-factor still applies if it is on.
- Turned on real verification emails (Brevo) on the live app, so new email-and-password accounts must confirm their address.
- After signing up, people now see a **Check your email** screen that names their address and reminds them to look in spam or junk.
- Verification links now expire after **7 minutes**. If a link runs out, signing in sends a fresh one.
- Fixed a two-factor bug: a code typed just as it changed over was refused. The previous code is now accepted too.
- Added 35 tests for Google sign-in, the check-your-email screen, the link expiry and two-factor timing.

## Known issues I haven't fixed yet

- The login token is kept in the browser's local storage, so a cross-site scripting bug could steal it.
- Background jobs (reminders, recurring entries) run inside the web server, so they would repeat if more than one server ran.
- The backend has 85 places that use the loose `any` type.
- An authenticator code can be reused within its 30-second window.
- No end-to-end or accessibility tests yet.
