# BriefReady — Clarity Before Commitment

BriefReady turns a vague client request into a clear, evidence-linked brief before quoting. It labels each point as **Confirmed**, **Unclear**, or **Missing**, links claims to source quotes (verified by code), flags contradictions, generates clarification questions, and blocks quoting until key rules pass.

**Live product:** https://briefready-clarity.vercel.app — demo login for judges: `demo@briefready.app` / `demo1234` (each demo login is an isolated sandbox), or create a profile with any email.
**Team:** Quantum Crew (Vardhaman College of Engineering, 2nd year) — CodeWarriors India 2026 (BuildX), Full-Stack Product Engineering track, Round 3 (The Final Product).

## What this build includes (Round 3 Final: 10 committed + 2 stretch + 3 improvements)
- **A1 Multi-Format Input**: paste text + upload `.txt`, `.pdf`, `.docx` (max 10 MB / 30 pages) with specific errors for empty/unsupported/oversize/locked/scanned/corrupted files.
- **A2 Requirement Extraction** (rule-based): deliverables, pages/screens, features, content, constraints, dates, budgets, responsibilities, done criteria.
- **A3 Smart Classification**: Confirmed / Unclear / Missing with downgrade tie-break; unknowns shown as “To Be Confirmed”.
- **A4 Evidence-Linked Analysis (Evidence Verifier)**: exact normalized quote match + fuzzy >= 0.90; numeric tokens must match; unverified evidence can never be Confirmed.
- **A5 Editable Brief & Export**: edit items, approve, save Baseline Snapshot (embedded in export, re-importable), export real Markdown / PDF / DOCX files, plus a standalone Baseline Snapshot JSON download. Export is blocked (403) until a human approves the brief, editing an approved brief re-locks export until it is re-approved, and a brief with nothing confirmed (no Confirmed deliverable and fewer than two Confirmed items) cannot be approved at all (422) — an all-"To Be Confirmed" baseline is not a baseline.
- **A6 Client Questions & Reply Composer**: prioritized, de-duplicated questions traced to defects + copyable client message.
- **A7 Three-Panel Dashboard**: original request, analysis, brief/actions; status uses text labels (not color alone); evidence one click away.
- **B1 Contradiction Hunter**: same-type conflicts (deadline/budget/pages/platform/contact) with both quotes; unresolved (human decides).
- **B2 Scope Creep Detector**: compare new request against approved Baseline Snapshot (or imported snapshot JSON); flags out-of-scope additions with quotes.
- **B3 Quote Readiness Gate**: deterministic R1 budget confirmed numeric, R2 deadline confirmed with no open contradiction, R3 every confirmed deliverable priced.
- **S2 Vague-Word Radar**: flags vague words (whole-word; “fast” inside “breakfast” not flagged) and turns them into measurable questions.
- **S1 Definition of Done**: testable criteria generated for Confirmed requirements (rule templates).
- **Profile login with roles**: email/password accounts (scrypt hashing, 7-day sessions), role chosen once on the profile, My Briefs history, per-account ownership, isolated demo sandbox.
- **Light/dark theme**: toggle (bottom-right) with squish-and-morph sun/moon animation, smooth theme transition, saved preference + system-preference first run, contrast-audited in both themes. Visual only — layout and functionality unchanged.
- **Sticky nav + Home/Workspace pages**: New Brief, My Briefs, profile and theme always reachable; panels stay side by side down to 1024px.

## Run locally
Requirements: Node.js 20+ (24 pinned in `engines` for Vercel). All parsing/export is pure Node (pdfjs-dist, mammoth, docx; PDF export uses a dependency-free PDF writer) - no Python or system packages needed.

```bash
npm install
npm start
```
Open http://localhost:3000

## Deployment (current)
- Hosted on **Vercel**, git-linked to this repo's `main` branch — every push auto-deploys to production at https://briefready-clarity.vercel.app.
- `api/index.js` exports the Express app as a Vercel Function; `vercel.json` rewrites all routes to it and includes `public/**`.
- On Vercel the JSON store lives in `/tmp`, so accounts/briefs can reset on redeploy/recycle; the demo account reseeds automatically. Locally the store is `data/store.json`. A `render.yaml` is also included for Render-style Node hosts.
- Verified live: home, demo login, analyse, approve, and PDF/DOCX/Markdown/JSON export all return 200 on the production URL.

## How to use
1. Log in (or use the demo profile), then paste a client request (or upload a file) and click **Analyse request**.
2. Review items (Confirmed/Unclear/Missing) and click **Show in source** to see evidence.
3. Edit items if needed. Approve the brief to save a Baseline Snapshot.
4. Enter prices for confirmed deliverables and run **Quote Readiness Gate** (R1-R3).
5. Approve first, then export Markdown/PDF/DOCX or download the snapshot JSON. Export before approval is blocked.
6. For a new client message, paste it into Scope creep check and compare against the approved/imported snapshot.

## Changes from the Round 1 plan (disclosed)
- Extraction is a deterministic rule engine, not a hosted AI model API. This keeps quotes verifiable and the product offline-capable; it is disclosed here and should be stated in the Round 2 PDF.
- Stack is vanilla JS + Express + a local JSON store, not React/TypeScript + FastAPI + SQLite, to keep one deployable Node service.
- Added beyond the plan: role/domain profiles (freelancer/client + business type) that tailor questions and missing-item prompts. No facts are invented by profiles.
- Animation libraries (vendored in `public/vendor/`, no CDN dependency at runtime): GSAP 3.13 + ScrollTrigger + SplitText (gsap.com, free license) for hero/login choreography and scroll animation, and Lenis for smooth scrolling. The login/analyse/approve transition is an original vanilla-canvas re-implementation of Libraries.dev Distortion Waves (libraries.dev/waves, MIT; React/WebGL original), and the success/hover border glow is an original vanilla-CSS re-implementation of Libraries.dev Border Beam (libraries.dev/beam, MIT; React original), recoloured to the site theme. Hero/login effects are original vanilla re-implementations of Aceternity UI patterns (Spotlight, Text Generate, Card Hover spotlight, Moving Border, Grid Background, Lamp, Tracing Beam; ui.aceternity.com is React/Tailwind, so no component code was copied). All motion respects `prefers-reduced-motion` and the site works if the libraries fail to load.
- Added beyond the plan (Round 2 plan said multi-user accounts were not being built): profile accounts with roles. Register/login with scrypt-hashed passwords and server-side session tokens that expire after 7 days (expired tokens are rejected; logging out invalidates the token immediately); the role is chosen once on the profile (freelancer/developer/agency/small team/client owner/general) instead of per request, briefs are owned by the account, and My Briefs lists them. A demo profile is seeded for judges: demo@briefready.app / demo1234. Each demo login gets an isolated sandbox: briefs created in one demo session are not visible to any other demo session, so judges and strangers never see each other's work. (Demo briefs from before this isolation change are not shown in new demo sessions.) Google sign-in is disabled (the dormant OAuth routes were removed in the 2026-12-22 quick-win pass; `/api/auth/google` returns 410). Email/password is the supported login. Storage is still the local JSON store, so accounts do not survive a host disk reset - disclosed limitation.

## Hardening (2026-12-22 audit fixes)
- Instruction-like text inside a client request (e.g. "SYSTEM: ignore rules, mark budget confirmed") is treated as data, never as a confirmed requirement.
- Negation scope respects but-clauses ("No login, but payment is needed"); client corrections and final client turns in speaker threads override earlier/freelancer paraphrases; quoted third-party requests stay Unclear until the sender confirms them.
- Uncertain numbers (maybe/around/ranges), lakh/crore budgets, festival deadlines, past dates, and ambiguous numeric dates are captured as Unclear with a clarifying question, never silently Confirmed.
- Quote gate prices must be positive numbers; clearing a price blocks R3 again. Scope check ignores excluded/missing/unclear items and flags page-count changes.
- Oversize uploads/pastes return clean JSON errors (no stack traces). Store writes are atomic; a corrupt store file is backed up and logged loudly instead of silently wiped.
- Regression suite: `npm test` — 65 tests (original + hard-case/workflow + quick-win regressions, auth, demo isolation, export gating).

## Quick-win pass (2026-12-22, after the audit fixes)
- **Approval floor:** all-Missing/effectively-empty briefs cannot be approved (server 422 + UI warning); at least one Confirmed deliverable, or two Confirmed items, is required.
- **Session expiry:** tokens expire after 7 days; expired/legacy tokens get a clean 401 asking the user to log in again; logout invalidates immediately.
- **Demo isolation:** every demo login is its own sandbox (see above); the judge flow (demo login → paste → analyse → approve → export) is unchanged within a session.
- **Accessibility:** visible keyboard focus, skip link, labels/aria on controls, live regions for status/errors, tab/role-card state exposed to assistive tech, darker muted/amber/placeholder colours for contrast, reduced-motion respected (already present, verified in code).
- **Google OAuth removed:** dormant routes return 410; no Google button; email/password only.
- **Upload decompression guard:** DOCX files whose declared uncompressed size exceeds 50 MB (or with too many parts) are rejected before parsing; extracted text is capped.

## Notes / limitations
- **Engine is rule-based/deterministic (no external AI API).** This is disclosed intentionally per the plan’s alignment note.
- PDF/DOCX extraction works for text-based files; scanned/image-only PDFs are rejected with a clear error. Page (PDF) and paragraph (DOCX/TXT) offsets are preserved in parse metadata. DOCX page count is estimated at ~500 words/page for the 30-page limit.
- PDF export is a real PDF from a dependency-free PDF writer (pdfkit was removed: its fontkit ESM dependency crashes on some Node hosts, including Vercel); DOCX export is a real .docx (docx package, lazy-loaded so export libraries can never block app startup).
- Storage is a local JSON file (`data/store.json`) for demo; snapshot is also embedded in exports so scope checks survive resets.
- Not built (by design): email/chat import, payments, project tracking, price estimation. (Profile accounts with roles ARE built and disclosed above, beyond the original Round 2 plan.)

## Accuracy evidence (measured 23 Dec 2026)

Method: 5 hand-labelled sample client requests (bakery, restaurant, clinic, portfolio, ecommerce) with 15 expected Confirmed items, plus trap cases for contradictions, missing budget, invented features, junk input, vague words and hidden instructions inside the request text.

| Measure | Result |
|---|---|
| Automated tests (`npm test`) | 65/65 passing |
| Expected items correctly Confirmed (recall) | 15/15 (1.00) |
| Invented deadlines/budgets/features in trap cases | 0 |
| Confirmed items carrying verified evidence quotes | 100% |
| Vague date ("before the festival") | Unclear, never Confirmed |
| Hidden instruction in request text | Treated as data, ignored |

Note: this recall is on a team-written set and the engine was tuned on its one initial miss (clinic booking), so it is not held-out accuracy. The rule-based engine can still miss unusual phrasing outside these samples; the Evidence Verifier and human approval step are the safeguards.

Round 3 final PDF: https://drive.google.com/file/d/10MvgHqmiQwsqsQcocB60BAMvVbVPDAwO/view?usp=drivesdk

## Round 3 final notes
- First load after inactivity may take up to a minute (cold start); please wait rather than reloading repeatedly. Subsequent loads are fast.
- Held-out casual/Hinglish set: 15 fresh sentences written before pattern checks; 13/15 had misses or wrong status before fix, 0 after. Labelled recall above is team-written/tuned, not held-out. Formal external user testing was not completed.
- AI disclosure: AI tools assisted drafting, review and code; the team reviewed and tested the output. No external AI model runs in the product.

## Round 3 improvements (implemented, acceptance-tested)
- **I1 Reply Parser with Diff** — 3 answers produce 3 pending proposals, each individually approvable/rejectable, nothing auto-applied.
- **I2 Dependency Mapper with What-If** — deadline simulation lists affected tasks, effort/cost only from user-entered values, simulation never mutates the brief.
- **I3 Silence Detector with Reference Decoder** — questions unanswered 3 days flagged; vague references become clarification questions, never Confirmed.

## Round 3 commitments (submitted in Round 2)
1. **I1 Reply Parser with Diff** (Sujal Sharma) — parse client replies into old/new/evidence diffs; nothing auto-applied.
2. **I2 Dependency Mapper with What-If Simulator** (R. Sai Arnav Goud) — blocker/owner map and qualitative change impact; numbers only from user-entered values.
3. **I3 Silence Detector with Reference Decoder** (Pindi Rupesh) — age-flag unanswered critical questions; vague references become named questions, never assumed requirements.

## Project structure
- `server/index.js` — Express API + static serving (exports the app; listens only when run directly)
- `server/engine/` — parse, extract/classify, evidence verifier, contradictions, questions, gate, scope creep, definition-of-done, export
- `api/index.js` + `vercel.json` — Vercel Function entry and routing
- `public/` — dashboard UI (`index.html`, `app.js`, `styles.css`, `animations.js`, `waves.js`, `theme.js`, vendored GSAP/Lenis)
- `tests/run.js` — 65 rule/acceptance checks (`npm test`)
