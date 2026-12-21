# BriefReady — Clarity Before Commitment

BriefReady turns a vague client request into a clear, evidence-linked brief before quoting. It labels each point as **Confirmed**, **Unclear**, or **Missing**, links claims to source quotes (verified by code), flags contradictions, generates clarification questions, and blocks quoting until key rules pass.

## What this build includes (Round 2)
- **A1 Multi-Format Input**: paste text + upload `.txt`, `.pdf`, `.docx` (max 10 MB / 30 pages) with specific errors for empty/unsupported/oversize/locked/scanned/corrupted files.
- **A2 Requirement Extraction** (rule-based): deliverables, pages/screens, features, content, constraints, dates, budgets, responsibilities, done criteria.
- **A3 Smart Classification**: Confirmed / Unclear / Missing with downgrade tie-break; unknowns shown as “To Be Confirmed”.
- **A4 Evidence-Linked Analysis (Evidence Verifier)**: exact normalized quote match + fuzzy >= 0.90; numeric tokens must match; unverified evidence can never be Confirmed.
- **A5 Editable Brief & Export**: edit items, approve, save Baseline Snapshot (embedded in export, re-importable), export real Markdown / PDF / DOCX files, plus a standalone Baseline Snapshot JSON download. Export is blocked (403) until a human approves the brief.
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
1. Paste a client request (or upload a file) and click **Analyse request**.
2. Review items (Confirmed/Unclear/Missing) and click **Show in source** to see evidence.
3. Edit items if needed. Approve the brief to save a Baseline Snapshot.
4. Enter prices for confirmed deliverables and run **Quote Readiness Gate** (R1-R3).
5. Approve first, then export Markdown/PDF/DOCX or download the snapshot JSON. Export before approval is blocked.
6. For a new client message, paste it into Scope creep check and compare against the approved/imported snapshot.

## Changes from the Round 1 plan (disclosed)
- Extraction is a deterministic rule engine, not a hosted AI model API. This keeps quotes verifiable and the product offline-capable; it is disclosed here and should be stated in the Round 2 PDF.
- Stack is vanilla JS + Express + a local JSON store, not React/TypeScript + FastAPI + SQLite, to keep one deployable Node service.
- Added beyond the plan: role/domain profiles (freelancer/client + business type) that tailor questions and missing-item prompts. No facts are invented by profiles.

## Notes / limitations
- **Engine is rule-based/deterministic (no external AI API).** This is disclosed intentionally per the plan’s alignment note.
- PDF/DOCX extraction works for text-based files; scanned/image-only PDFs are rejected with a clear error. Page (PDF) and paragraph (DOCX/TXT) offsets are preserved in parse metadata. DOCX page count is estimated at ~500 words/page for the 30-page limit.
- PDF export is a real PDF (pdfkit); DOCX export is a real .docx (docx package).
- Storage is a local JSON file (`data/store.json`) for demo; snapshot is also embedded in exports so scope checks survive resets.
- Not built (by design): email/chat import, payments, project tracking, multi-user accounts, price estimation.

## AI assistance disclosure
Claude (Anthropic), ChatGPT (OpenAI) and Muse (Meta AI) were used for drafting/review and code assistance. The team reviewed and tested the output. No client data was used; examples are illustrative.

## Project structure
- `server/index.js` — Express API + static serving
- `server/engine/` — parse, extract/classify, evidence verifier, contradictions, questions, gate, scope creep, definition-of-done
- `public/` — three-panel dashboard UI
- `tests/run.js` — rule/acceptance checks
