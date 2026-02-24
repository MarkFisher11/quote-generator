from __future__ import annotations

import base64
import io
import re
import tempfile
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt

PLACEHOLDER_PATTERN = re.compile(r"\[([^\]]+)\]")
ALLOWED_IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "bmp", "gif", "tif", "tiff"}
MARK_FISHER_COMPANY_NAME = "Fisher Leak Systems"


DEFAULT_INTRO_TEXT = (
    "Following your recent enquiry, I am pleased to supply Quotation No. [Quote No] "
    "for the design and manufacture of a stand-alone system to test your [Component]."
)

def _safe_str(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _normalize_placeholder_map(source: Dict[str, Any]) -> Dict[str, str]:
    normalized: Dict[str, str] = {}
    for raw_key, raw_value in source.items():
        key = _safe_str(raw_key).strip()
        if not key:
            continue
        if key.startswith("[") and key.endswith("]"):
            key = key[1:-1]
        normalized[key.lower()] = _safe_str(raw_value).strip()
    return normalized


def replace_placeholders(text: str, placeholders: Dict[str, Any]) -> str:
    if not text:
        return ""
    normalized = _normalize_placeholder_map(placeholders)

    def replacer(match: re.Match[str]) -> str:
        token = match.group(1).strip().lower()
        return normalized.get(token, match.group(0))

    return PLACEHOLDER_PATTERN.sub(replacer, text)


def _slugify(value: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9_-]+", "-", value).strip("-")
    return slug or "quotation"


def _to_float(value: Any) -> float:
    if value in (None, ""):
        return 0.0
    if isinstance(value, (int, float)):
        return float(value)
    text = _safe_str(value).replace(",", "").replace("£", "").strip()
    try:
        return float(text)
    except ValueError:
        return 0.0


def _format_currency(value: float) -> str:
    return f"£{value:,.2f}"


def _vat_total_label(vat_mode: Any) -> str:
    return "Plus VAT" if _safe_str(vat_mode).strip().lower() == "plus" else "Exclusive of VAT"


def _default_terms_text(vat_mode: Any) -> str:
    price_line = "Prices: Plus VAT - ex works" if _vat_total_label(vat_mode) == "Plus VAT" else "Prices: Exclusive of VAT - ex works"
    return "\n".join(
        [
            "Validity: 60 days from date of issue",
            price_line,
            "Delivery: 18 working weeks from receipt of stage payment",
            "Payment: 50% on receipt of order, 40% on pass-off, balance 10% at 30 days",
        ]
    )


def _format_display_date(raw_value: str) -> str:
    value = (raw_value or "").strip()
    if not value:
        return datetime.now().strftime("%d %B %Y")

    for parser in (
        lambda v: datetime.fromisoformat(v),
        lambda v: datetime.strptime(v, "%Y-%m-%d"),
        lambda v: datetime.strptime(v, "%d/%m/%Y"),
        lambda v: datetime.strptime(v, "%d-%m-%Y"),
    ):
        try:
            return parser(value).strftime("%d %B %Y")
        except ValueError:
            continue
    return value


def _ensure_update_fields_on_open(doc: Document) -> None:
    settings_element = doc.settings.element
    update_fields_tag = qn("w:updateFields")
    if any(child.tag == update_fields_tag for child in settings_element):
        return

    update_fields = OxmlElement("w:updateFields")
    update_fields.set(qn("w:val"), "true")
    settings_element.append(update_fields)


def _add_toc_field(paragraph) -> None:
    # Build TOC field using begin/instr/separate/result/end runs so Word treats it as an updatable field.
    run_begin = paragraph.add_run()
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    fld_begin.set(qn("w:dirty"), "true")
    run_begin._r.append(fld_begin)

    run_instr = paragraph.add_run()
    instruction = OxmlElement("w:instrText")
    instruction.set(qn("xml:space"), "preserve")
    instruction.text = 'TOC \\o "1-3" \\h \\z \\u'
    run_instr._r.append(instruction)

    run_separate = paragraph.add_run()
    fld_separate = OxmlElement("w:fldChar")
    fld_separate.set(qn("w:fldCharType"), "separate")
    run_separate._r.append(fld_separate)

    # Placeholder result text shown before first field update.
    paragraph.add_run("Right-click and choose Update Field.")

    run_end = paragraph.add_run()
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run_end._r.append(fld_end)


def _add_paragraph_block(doc: Document, text: str, placeholders: Dict[str, Any]) -> None:
    resolved = replace_placeholders(text, placeholders)
    lines = resolved.splitlines() or [""]

    for line in lines:
        stripped = line.strip()
        if not stripped:
            doc.add_paragraph("")
            continue

        if stripped.startswith(("•", "-", "*")):
            bullet_text = stripped[1:].strip()
            doc.add_paragraph(bullet_text, style="List Bullet")
        else:
            doc.add_paragraph(stripped)


def _decode_image_data_url(data_url: str) -> Path | None:
    if not data_url or "," not in data_url:
        return None

    metadata, encoded = data_url.split(",", 1)
    if "base64" not in metadata:
        return None

    extension = "png"
    match = re.search(r"data:image/([A-Za-z0-9+.-]+)", metadata)
    if match:
        extension = match.group(1).lower().replace("jpeg", "jpg")
        extension = extension.replace("svg+xml", "png")
    if extension not in ALLOWED_IMAGE_EXTENSIONS:
        extension = "png"

    image_bytes = base64.b64decode(encoded)
    temp_file = tempfile.NamedTemporaryFile(delete=False, suffix=f".{extension}")
    temp_file.write(image_bytes)
    temp_file.close()
    return Path(temp_file.name)


def _compile_placeholder_map(quote: Dict[str, Any]) -> Dict[str, str]:
    explicit_map = quote.get("placeholderMap")
    if isinstance(explicit_map, dict) and explicit_map:
        normalized_explicit = _normalize_placeholder_map(explicit_map)
        prepared_by = _safe_str(normalized_explicit.get("prepared by", "")).strip()
        prepared_by_lc = prepared_by.lower()

        client_company = _safe_str(normalized_explicit.get("client company") or normalized_explicit.get("company")).strip()
        sender_company = _safe_str(normalized_explicit.get("sender company")).strip()

        if "mark fisher" in prepared_by_lc:
            sender_company = MARK_FISHER_COMPANY_NAME
        if not sender_company:
            sender_company = client_company

        normalized_explicit["company"] = client_company
        normalized_explicit["client company"] = client_company
        normalized_explicit["sender company"] = sender_company
        return normalized_explicit

    prepared_by = _safe_str(quote.get("preparedBy"))
    client_name = _safe_str(quote.get("clientName") or quote.get("manualClientName"))
    company_name = _safe_str(quote.get("companyName") or quote.get("manualCompanyName"))
    sender_company = _safe_str(quote.get("senderCompanyName"))
    if "mark fisher" in prepared_by.strip().lower():
        sender_company = MARK_FISHER_COMPANY_NAME
    if not sender_company:
        sender_company = company_name

    placeholders: Dict[str, str] = {
        "client": client_name,
        "company": company_name,
        "client company": company_name,
        "sender company": sender_company,
        "address": _safe_str(quote.get("address") or quote.get("manualAddress")),
        "quote no": _safe_str(quote.get("quoteNo")),
        "component": _safe_str(quote.get("component")),
        "reference": _safe_str(quote.get("reference")),
        "project": _safe_str(quote.get("project")),
        "prepared by": prepared_by,
        "prepared by email": _safe_str(quote.get("preparedByEmail")),
        "prepared by phone": _safe_str(quote.get("preparedByPhone")),
    }

    quote_date = _safe_str(quote.get("quoteDate"))
    placeholders["date"] = _format_display_date(quote_date)

    custom_pairs = quote.get("customPlaceholders")
    if isinstance(custom_pairs, list):
        for pair in custom_pairs:
            if not isinstance(pair, dict):
                continue
            key = _safe_str(pair.get("key")).strip()
            if not key:
                continue
            placeholders[key.lower()] = _safe_str(pair.get("value")).strip()

    return placeholders


def _set_document_theme(doc: Document) -> None:
    normal_style = doc.styles["Normal"]
    normal_style.font.name = "Calibri"
    normal_style.font.size = Pt(11)

    if "Title" in doc.styles:
        title_style = doc.styles["Title"]
        title_style.font.name = "Calibri"
        title_style.font.size = Pt(28)


def _render_company_logo(doc: Document, quote: Dict[str, Any], temporary_files: List[Path]) -> None:
    logo_data = _safe_str(quote.get("companyLogoData"))
    if not logo_data:
        return

    image_file = _decode_image_data_url(logo_data)
    if not image_file:
        return

    temporary_files.append(image_file)
    width_percent = _to_float(quote.get("companyLogoWidthPercent"))
    width_percent = min(max(width_percent or 28.0, 10.0), 70.0)
    width_inches = 6.2 * (width_percent / 100.0)

    paragraph = doc.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    logo_run = paragraph.add_run()
    try:
        logo_run.add_picture(str(image_file), width=Inches(width_inches))
    except Exception:
        return
    doc.add_paragraph("")


def _render_header_page(
    doc: Document,
    quote: Dict[str, Any],
    placeholders: Dict[str, Any],
    temporary_files: List[Path],
) -> None:
    _render_company_logo(doc, quote, temporary_files)

    header_page_text = _safe_str(quote.get("headerPageText")).strip()
    if header_page_text:
        # If custom header text exists, treat it as a full custom first page.
        _add_paragraph_block(doc, header_page_text, placeholders)
        doc.add_page_break()
        return

    for line in ["[Client]", "[Client Company]", "[Address]"]:
        text = replace_placeholders(line, placeholders)
        if text.strip() and not text.startswith("["):
            doc.add_paragraph(text)

    doc.add_paragraph("")

    quote_date = quote.get("quoteDate") or date.today().isoformat()
    doc.add_paragraph(_format_display_date(_safe_str(quote_date)))

    reference_value = replace_placeholders("[Reference]", placeholders)
    if reference_value == "[Reference]":
        reference_value = replace_placeholders("[Component]", placeholders)
    doc.add_paragraph(f"Reference: {reference_value}")

    doc.add_paragraph("")
    intro_text = quote.get("introText") or DEFAULT_INTRO_TEXT
    _add_paragraph_block(doc, intro_text, placeholders)

    doc.add_page_break()


def _render_cover_page(
    doc: Document,
    quote: Dict[str, Any],
    placeholders: Dict[str, Any],
    temporary_files: List[Path],
    include_logo: bool,
) -> None:
    if include_logo:
        _render_company_logo(doc, quote, temporary_files)

    title = doc.add_paragraph("QUOTATION")
    title.style = "Title"
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER

    quote_number = replace_placeholders("[Quote No]", placeholders)
    subtitle = doc.add_paragraph(f"No. {quote_number}")
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_paragraph("")
    component = doc.add_paragraph(replace_placeholders("[Component]", placeholders))
    component.alignment = WD_ALIGN_PARAGRAPH.CENTER

    cover_company = replace_placeholders("[Client Company]", placeholders)
    if cover_company == "[Client Company]":
        cover_company = replace_placeholders("[Company]", placeholders)
    company = doc.add_paragraph(cover_company)
    company.alignment = WD_ALIGN_PARAGRAPH.CENTER

    cover_note = replace_placeholders(_safe_str(quote.get("coverNote")), placeholders)
    if cover_note:
        doc.add_paragraph("")
        note_paragraph = doc.add_paragraph(cover_note)
        note_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER

    prepared_by = replace_placeholders("[Prepared By]", placeholders)
    prepared_by_email = replace_placeholders("[Prepared By Email]", placeholders)
    prepared_by_phone = replace_placeholders("[Prepared By Phone]", placeholders)

    contact_lines = [line for line in [prepared_by, prepared_by_email, prepared_by_phone] if line and not line.startswith("[")]
    if contact_lines:
        doc.add_paragraph("")
        for line in contact_lines:
            paragraph = doc.add_paragraph(line)
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_page_break()


def _render_contents_page(doc: Document) -> None:
    doc.add_heading("Contents", level=1)
    toc_paragraph = doc.add_paragraph()
    _add_toc_field(toc_paragraph)
    doc.add_page_break()


def _render_body_sections(
    doc: Document,
    sections: Iterable[Dict[str, Any]],
    placeholders: Dict[str, Any],
    temporary_files: List[Path],
) -> None:
    rendered_any = False
    for section in sections:
        if not isinstance(section, dict):
            continue
        heading = replace_placeholders(_safe_str(section.get("heading")) or "Section", placeholders)
        body = _safe_str(section.get("body"))

        doc.add_heading(heading, level=1)
        if body.strip():
            _add_paragraph_block(doc, body, placeholders)

        image_data = _safe_str(section.get("imageData"))
        if image_data:
            image_file = _decode_image_data_url(image_data)
            if image_file:
                temporary_files.append(image_file)
                width_percent = _to_float(section.get("imageWidthPercent"))
                width_percent = min(max(width_percent or 65.0, 20.0), 100.0)
                width_inches = 6.2 * (width_percent / 100.0)
                try:
                    doc.add_picture(str(image_file), width=Inches(width_inches))
                    if doc.paragraphs:
                        doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
                except Exception:
                    # If the image cannot be decoded by python-docx, skip without failing export.
                    pass

        doc.add_paragraph("")
        rendered_any = True

    if not rendered_any:
        doc.add_heading("Technical Details", level=1)
        doc.add_paragraph("Add body sections in the app to populate this quotation.")


def _render_pricing_page(doc: Document, quote: Dict[str, Any], placeholders: Dict[str, Any]) -> None:
    doc.add_heading("Prices", level=1)
    quote_no = replace_placeholders("[Quote No]", placeholders)
    doc.add_paragraph(f"Quotation No {quote_no}")

    table = doc.add_table(rows=1, cols=4)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER

    header_cells = table.rows[0].cells
    header_cells[0].text = "Qty"
    header_cells[1].text = "Description"
    header_cells[2].text = "Unit Price"
    header_cells[3].text = "Line Total"

    total = 0.0
    items = quote.get("priceItems") if isinstance(quote.get("priceItems"), list) else []
    for item in items:
        if not isinstance(item, dict):
            continue
        qty = _to_float(item.get("quantity"))
        qty = qty if qty else 0.0
        unit_price = _to_float(item.get("unitPrice"))
        line_total = qty * unit_price
        total += line_total

        row = table.add_row().cells
        row[0].text = _safe_str(int(qty) if qty.is_integer() else qty)
        row[1].text = replace_placeholders(_safe_str(item.get("description")), placeholders)
        row[2].text = _format_currency(unit_price)
        row[3].text = _format_currency(line_total)

    if not items:
        row = table.add_row().cells
        row[0].text = ""
        row[1].text = "No pricing lines added"
        row[2].text = ""
        row[3].text = ""

    doc.add_paragraph("")
    total_paragraph = doc.add_paragraph()
    total_paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    vat_label = _vat_total_label(quote.get("vatMode"))
    total_run = total_paragraph.add_run(f"TOTAL PROJECT COSTS ({vat_label}): {_format_currency(total)}")
    total_run.bold = True

    optional_extras = _safe_str(quote.get("optionalExtrasText"))
    if optional_extras.strip():
        doc.add_paragraph("")
        doc.add_heading("Optional Extras", level=2)
        _add_paragraph_block(doc, optional_extras, placeholders)

    doc.add_page_break()


def _render_terms_page(doc: Document, quote: Dict[str, Any], placeholders: Dict[str, Any]) -> None:
    doc.add_heading("Terms and Conditions", level=1)

    terms_text = _safe_str(quote.get("termsText")).strip() or _default_terms_text(quote.get("vatMode"))
    _add_paragraph_block(doc, terms_text, placeholders)

    assumptions = quote.get("assumptions")
    if isinstance(assumptions, list) and assumptions:
        doc.add_paragraph("")
        doc.add_paragraph("Conditions:")
        for assumption in assumptions:
            line = replace_placeholders(_safe_str(assumption), placeholders).strip()
            if line:
                doc.add_paragraph(line, style="List Bullet")

    footer_note = _safe_str(quote.get("footerNote"))
    if footer_note.strip():
        doc.add_paragraph("")
        _add_paragraph_block(doc, footer_note, placeholders)

    doc.add_paragraph("")
    signoff = replace_placeholders("Yours sincerely,\n[Prepared By]\n\n[Sender Company]", placeholders)
    _add_paragraph_block(doc, signoff, placeholders)


def build_quote_docx(quote: Dict[str, Any]) -> Tuple[bytes, str]:
    document = Document()
    _set_document_theme(document)
    _ensure_update_fields_on_open(document)

    placeholders = _compile_placeholder_map(quote)
    temp_files: List[Path] = []

    try:
        include_header_page = bool(quote.get("includeHeaderPage", True))
        if include_header_page:
            _render_header_page(document, quote, placeholders, temp_files)

        _render_cover_page(
            document,
            quote,
            placeholders,
            temp_files,
            include_logo=not include_header_page,
        )
        _render_contents_page(document)

        sections = quote.get("sections") if isinstance(quote.get("sections"), list) else []
        _render_body_sections(document, sections, placeholders, temp_files)
        _render_pricing_page(document, quote, placeholders)
        _render_terms_page(document, quote, placeholders)

        buffer = io.BytesIO()
        document.save(buffer)
        buffer.seek(0)

        quote_no = placeholders.get("quote no") or _safe_str(quote.get("quoteNo"))
        filename = f"quotation-{_slugify(quote_no or 'draft')}.docx"
        return buffer.getvalue(), filename
    finally:
        for temp_path in temp_files:
            try:
                temp_path.unlink(missing_ok=True)
            except OSError:
                pass
