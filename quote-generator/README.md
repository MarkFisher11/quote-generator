# FLS Quote Studio

Professional quote generator that runs as:
- Web app (Flask)
- Desktop app (Electron wrapper)

## Features
- Optional header page
- Optional first-page company logo (upload image + width control)
- Header page text field with Word import (`.doc`, `.docx`)
- Cover page
- Contents page with Word TOC field
- Unlimited body sections with optional images
- Pricing table with automatic totals (no VAT)
- Terms and assumptions
- CRM storage for companies and clients (all fields optional)
- Reusable text blocks
- Import section/text-block content from Word files (`.doc`, `.docx`)
- Save/load full quote templates
- Placeholder replacement (for example `[Client]`, `[Company]`, `[Quote No]`, `[Component]`)
- OpenAI draft/rewrite integration
- Dedicated AI Assistant tab
- Chat-style AI conversation panel with send message and response history
- Model preset dropdown plus editable selected model field
- Apply last AI answer directly into a selected quote section
- Export to `.docx`
- Export to `.doc`
- Export to PDF (native in desktop app, print-to-PDF in web app)
- Dedicated quote preview action
- VAT wording control on final total (`Exclusive of VAT` or `Plus VAT`)
- Professional company rule: when `Prepared By` is `Mark Fisher`, exported company name is set to `Fisher Leak Systems`

## Run (Web)
```bash
cd "/Users/markfisher/Documents/New project"
python3 quote-generator/backend/app.py
```
Open: `http://127.0.0.1:5127`

## Run (Desktop)
```bash
cd "/Users/markfisher/Documents/New project/CRM"
npm start
```

The desktop app starts the Flask backend automatically and opens the UI.

## Word Contents Update
The exported `.docx` includes a real Word TOC field.
After opening in Word, update fields to refresh page numbers.

## AI SSL Troubleshooting (macOS)
If AI calls fail with certificate verification errors, install a CA bundle:

```bash
python3 -m pip install certifi
```

You can also point the backend to a custom CA bundle:

```bash
export QUOTE_GENERATOR_CA_BUNDLE="/path/to/cert-bundle.pem"
```
