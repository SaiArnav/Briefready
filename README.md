# BriefReady — Clarity Before Commitment

BriefReady turns a vague client request into a clear, evidence-linked brief before quoting. It labels each point as **Confirmed**, **Unclear**, or **Missing**, links claims to source quotes (verified by code), flags contradictions, generates clarification questions, and blocks quoting until key rules pass.

## What this build includes (Round 2)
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

## Run locally
Requirements: Node.js 20+. All parsing/export is pure Node (pdfjs-dist, mammoth, pdfkit, docx) - no Python or system packages needed, so it deploys on any Node host (a `render.yaml` is included).

```bash
npm install
npm start
```
Open http://localhost:3000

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
- Regression suite: `npm test` — 42 tests (24 original + 16 hard-case/workflow regressions + 2 quick-win regressions).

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
- PDF export is a real PDF (pdfkit); DOCX export is a real .docx (docx package).
- Storage is a local JSON file (`data/store.json`) for demo; snapshot is also embedded in exports so scope checks survive resets.
- Not built (by design): email/chat import, payments, project tracking, price estimation. (Profile accounts with roles ARE built and disclosed above, beyond the original Round 2 plan.)

## Project structure
- `server/index.js` — Express API + static serving
- `server/engine/` — parse, extract/classify, evidence verifier, contradictions, questions, gate, scope creep, definition-of-done
- `public/` — three-panel dashboard UI
- `tests/run.js` — rule/acceptance checks
