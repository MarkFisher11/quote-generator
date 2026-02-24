# Quote Generator Plan

## Iteration 1 (Current)

### Goal
Build a first working version of a professional quote generator that runs as both:
- A web app (browser)
- A desktop app (Electron wrapper around the same web app)

### Confirmed Requirements
- Optional header page
- Cover page
- Contents page
- Body sections (unlimited), each with heading and optional image with resize control
- Price page with unlimited lines and automatic calculations (no VAT)
- Terms page
- Reusable text blocks that can be inserted and edited
- CRM-like storage for company/client/contact data with optional fields
- Save/load full quote templates from sidebar
- Placeholder replacement (e.g. `[Client]`, `[Company]`, `[Quote No]`, `[Component]`)
- AI integration using user OpenAI API key (draft + rewrite)
- Export to Word and PDF
- Word output should keep a real TOC field that can be updated in Microsoft Word after manual edits

### Implementation Approach
- Backend: Python Flask app for data persistence, Word export, and AI proxy calls
- Frontend: Vanilla JS single-page app with professional UI and modular panels
- Desktop: Electron app that launches/hosts the same web app and adds native PDF export

### Why This Approach
- One shared UI and data model reduces duplicate work across web and desktop
- Python `python-docx` enables proper `.docx` generation with heading styles and TOC field
- Electron allows local desktop packaging plus PDF export without changing the quote builder UI

### Progress Log
- [x] Requirement clarification completed
- [x] Project folders created
- [x] Backend scaffold and endpoints
- [x] Frontend quote builder implementation
- [x] Desktop wrapper wiring
- [x] Integration test and polish

### What Was Built
- Created Flask backend:
  - `GET /api/health`
  - `GET /api/state`
  - `POST /api/state`
  - `POST /api/export/docx`
  - `POST /api/ai`
- Implemented DOCX generation with:
  - Optional header page
  - Cover page
  - Contents page containing a real Word TOC field (`TOC \\o "1-3" \\h \\z \\u`)
  - Unlimited body sections (Heading styles for TOC)
  - Optional section images with size control
  - Pricing table with automatic totals (no VAT)
  - Terms/conditions page
  - Placeholder replacement
- Added legacy `.doc` export endpoint by converting generated `.docx` via `textutil`
- Added Word import endpoint (`/api/import/word`) to extract text from `.doc/.docx` files
- Added UI support to import Word text into:
  - Existing quote sections
  - New text blocks
  - New quote sections
- Added dedicated Preview button to open a full quote preview before export
- Added header page text field and Word import for header page content
- Added dedicated AI Assistant view in navigation for easier access
- Added VAT wording mode on totals: `Exclusive of VAT` or `Plus VAT`
- Added VAT-aware default terms text so the terms page matches selected VAT wording when custom terms are blank
- Upgraded AI integration with chat workflow:
  - Added backend endpoint `POST /api/ai/chat`
  - Added model preset dropdown with editable model field
  - Added chat transcript area, message input, and send action
  - Added ability to apply last AI answer directly to a selected section
- Built frontend quote studio with:
  - Quote setup form and placeholder map preview
  - Unlimited body sections with image upload
  - Unlimited pricing rows with line totals and grand total
  - Terms + assumptions editor
  - CRM (companies + clients, all optional fields)
  - Text block library (insert/edit/delete)
  - Full quote template save/load/delete
  - Sidebar template picker for quick load
  - JSON export/import for local file backup
  - AI draft/rewrite actions per section
- Wired desktop app (Electron):
  - Spawns backend automatically
  - Loads same web app UI
  - Adds native PDF save via `printToPDF`

### Verification Notes
- Python compile checks passed for backend files.
- JS syntax checks passed for frontend and Electron files.
- Backend endpoints were tested:
  - Health check returned `{\"ok\":true}`
  - State endpoint returned expected schema
  - DOCX export endpoint returned HTTP 200 and generated a valid `.docx`
  - DOC export endpoint returned HTTP 200 and generated a valid `.doc`
  - Word import endpoint returned HTTP 200 for both `.docx` and `.doc` sample files
- Additional checks:
  - Header page custom text appears correctly in exported DOCX
  - Total line and default terms VAT wording align for `Plus VAT`
- New `POST /api/ai/chat` endpoint validated on a test port:
  - Missing API key returns explicit error
  - Empty messages returns explicit error
- Added TLS certificate fallback handling for OpenAI calls:
  - Supports `QUOTE_GENERATOR_CA_BUNDLE`
  - Uses `certifi` when installed
  - Falls back to `/etc/ssl/cert.pem` on macOS
  - Returns clearer SSL guidance message in UI errors
- Removed `temperature` from OpenAI Responses payloads to avoid model compatibility errors (`Unsupported parameter: temperature`)
- Sample exported DOCX confirmed:
  - Placeholder replacement works
  - Body headings and pricing render correctly
  - Terms and assumptions render correctly
  - TOC field placeholder is present for Word updates
- Desktop GUI launch was not fully exercised in this terminal session (no visual UI test here), but Electron main/preload scripts passed syntax checks.
