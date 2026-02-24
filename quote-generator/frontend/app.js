const LOCAL_STATE_KEY = "fls-quote-studio-state-v1";
const AI_MODEL_PRESETS = [
  { value: "gpt-5-mini", label: "gpt-5-mini" },
  { value: "gpt-5", label: "gpt-5" },
  { value: "gpt-4.1-mini", label: "gpt-4.1-mini" },
  { value: "gpt-4.1", label: "gpt-4.1" },
  { value: "gpt-4o-mini", label: "gpt-4o-mini" },
  { value: "gpt-4o", label: "gpt-4o" },
  { value: "o4-mini", label: "o4-mini" },
];
const MARK_FISHER_COMPANY_NAME = "Fisher Leak Systems";
const DEFAULT_AI_GUIDANCE = [
  "Tone: polished UK business English, concise and professional.",
  "Prioritise: clear scope, deliverables, assumptions, exclusions, and timeline.",
  "Avoid vague language and repetition.",
  "Make text client-ready with minimal editing needed.",
].join("\n");

const dom = {
  navTabs: document.getElementById("navTabs"),
  saveBtn: document.getElementById("saveBtn"),
  previewBtn: document.getElementById("previewBtn"),
  exportDocBtn: document.getElementById("exportDocBtn"),
  exportDocxBtn: document.getElementById("exportDocxBtn"),
  exportPdfBtn: document.getElementById("exportPdfBtn"),
  storageMode: document.getElementById("storageMode"),
  statusText: document.getElementById("statusText"),
  backendBadge: document.getElementById("backendBadge"),
  desktopBadge: document.getElementById("desktopBadge"),
  topbarTitle: document.getElementById("topbarTitle"),
  toast: document.getElementById("toast"),
  builderView: document.getElementById("view-builder"),
  aiView: document.getElementById("view-ai"),
  crmView: document.getElementById("view-crm"),
  templatesView: document.getElementById("view-templates"),
  settingsView: document.getElementById("view-settings"),
  sidebarTemplateSelect: document.getElementById("sidebarTemplateSelect"),
  sidebarLoadTemplateBtn: document.getElementById("sidebarLoadTemplateBtn"),
  modalRoot: document.getElementById("modalRoot"),
};

const uiState = {
  activeView: "builder",
  saveTimer: null,
  toastTimer: null,
  aiBusySectionId: "",
  aiReviewBusy: false,
  backendBuild: "",
  aiMessage: "",
  modal: null,
  crmCompanySearch: "",
  crmClientSearch: "",
};

let backendAvailable = false;
let appState = createDefaultState();

const isDesktop = Boolean(window.quoteDesktop && typeof window.quoteDesktop.exportPdf === "function");

void init();

async function init() {
  bindGlobalEvents();
  await hydrateState();
  renderAll();
  setStatus("Ready");
}

function bindGlobalEvents() {
  dom.navTabs.addEventListener("click", onNavClick);
  dom.saveBtn.addEventListener("click", () => {
    void saveState(true);
  });

  dom.previewBtn.addEventListener("click", () => {
    openPreview();
  });

  dom.exportDocBtn.addEventListener("click", () => {
    void exportDoc();
  });

  dom.exportDocxBtn.addEventListener("click", () => {
    void exportDocx();
  });

  dom.exportPdfBtn.addEventListener("click", () => {
    void exportPdf();
  });

  dom.sidebarLoadTemplateBtn.addEventListener("click", () => {
    const templateId = dom.sidebarTemplateSelect.value;
    if (!templateId) {
      showToast("Choose a template first.", true);
      return;
    }
    loadQuoteTemplate(templateId);
  });

  document.body.addEventListener("click", onBodyClick);
  document.body.addEventListener("change", onBodyChange);
  document.body.addEventListener("keydown", onBodyKeydown);
}

async function hydrateState() {
  setStatus("Loading state");
  const health = await pingBackend();
  backendAvailable = health.ok;
  uiState.backendBuild = health.build || "";

  dom.backendBadge.textContent = backendAvailable
    ? `Backend: connected${uiState.backendBuild ? ` (${uiState.backendBuild})` : ""}`
    : "Backend: local mode";
  dom.desktopBadge.textContent = isDesktop ? "Mode: desktop" : "Mode: web";
  dom.storageMode.textContent = backendAvailable ? "Server JSON" : "Browser localStorage";

  if (backendAvailable) {
    try {
      const response = await fetch("/api/state", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = await response.json();
      appState = normalizeState(payload);
      return;
    } catch (error) {
      showToast(`Failed to load server state: ${String(error)}`, true);
    }
  }

  const localRaw = window.localStorage.getItem(LOCAL_STATE_KEY);
  if (localRaw) {
    try {
      appState = normalizeState(JSON.parse(localRaw));
      return;
    } catch (error) {
      showToast("Local data was unreadable. Loaded defaults instead.", true);
    }
  }

  appState = createDefaultState();
}

function onNavClick(event) {
  const button = event.target.closest(".nav-btn");
  if (!button) {
    return;
  }
  const view = button.dataset.view;
  if (!view || view === uiState.activeView) {
    return;
  }

  uiState.activeView = view;
  renderAll();
}

function onBodyClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) {
    return;
  }

  const action = button.dataset.action;
  if (!action) {
    return;
  }

  switch (action) {
    case "add-section":
      appState.activeQuote.sections.push(createEmptySection());
      touchState();
      break;
    case "remove-section": {
      const sectionId = button.dataset.sectionId;
      appState.activeQuote.sections = appState.activeQuote.sections.filter((section) => section.id !== sectionId);
      if (appState.activeQuote.sections.length === 0) {
        appState.activeQuote.sections.push(createEmptySection());
      }
      touchState();
      break;
    }
    case "add-price":
      appState.activeQuote.priceItems.push(createEmptyPriceItem());
      touchState();
      break;
    case "remove-price": {
      const priceId = button.dataset.priceId;
      appState.activeQuote.priceItems = appState.activeQuote.priceItems.filter((item) => item.id !== priceId);
      if (appState.activeQuote.priceItems.length === 0) {
        appState.activeQuote.priceItems.push(createEmptyPriceItem());
      }
      touchState();
      break;
    }
    case "add-custom-placeholder":
      appState.activeQuote.customPlaceholders.push(createEmptyCustomPlaceholder());
      touchState();
      break;
    case "remove-custom-placeholder": {
      const placeholderId = button.dataset.placeholderId;
      appState.activeQuote.customPlaceholders = appState.activeQuote.customPlaceholders.filter((row) => row.id !== placeholderId);
      touchState();
      break;
    }
    case "reset-terms-default":
      appState.activeQuote.termsText = getDefaultTermsText(appState.activeQuote.vatMode);
      touchState();
      showToast("Terms reset to default.");
      break;
    case "clear-company-logo":
      appState.activeQuote.companyLogoData = "";
      touchState();
      break;
    case "add-assumption":
      appState.activeQuote.assumptions.push("");
      touchState();
      break;
    case "remove-assumption": {
      const index = Number(button.dataset.index);
      if (Number.isInteger(index)) {
        appState.activeQuote.assumptions.splice(index, 1);
        touchState();
      }
      break;
    }
    case "add-company":
      openCrmEntityModal("company", null);
      break;
    case "remove-company": {
      const companyId = button.dataset.companyId;
      appState.crm.companies = appState.crm.companies.filter((company) => company.id !== companyId);
      if (appState.activeQuote.companyId === companyId) {
        appState.activeQuote.companyId = "";
      }
      touchState();
      break;
    }
    case "add-client":
      openCrmEntityModal("client", null);
      break;
    case "remove-client": {
      const clientId = button.dataset.clientId;
      appState.crm.clients = appState.crm.clients.filter((client) => client.id !== clientId);
      if (appState.activeQuote.clientId === clientId) {
        appState.activeQuote.clientId = "";
      }
      touchState();
      break;
    }
    case "add-text-block":
      appState.textBlocks.push(createEmptyTextBlock());
      touchState();
      break;
    case "remove-text-block": {
      const blockId = button.dataset.blockId;
      appState.textBlocks = appState.textBlocks.filter((block) => block.id !== blockId);
      touchState();
      break;
    }
    case "insert-block": {
      const blockId = button.dataset.blockId || document.getElementById("insertBlockSelect")?.value || "";
      const selected = appState.textBlocks.find((block) => block.id === blockId);
      if (!selected) {
        showToast("Choose a text block first.", true);
        return;
      }
      appState.activeQuote.sections.push({
        id: uid("sec"),
        heading: selected.heading,
        body: selected.body,
        imageData: "",
        imageWidthPercent: 65,
      });
      touchState();
      break;
    }
    case "save-template": {
      const name = (appState.settings.newTemplateName || "").trim();
      if (!name) {
        showToast("Template name is required.", true);
        return;
      }
      appState.quoteTemplates.push({
        id: uid("tpl"),
        name,
        quote: deepClone(appState.activeQuote),
      });
      appState.settings.newTemplateName = "";
      touchState();
      break;
    }
    case "load-template": {
      const templateId = button.dataset.templateId;
      loadQuoteTemplate(templateId);
      break;
    }
    case "remove-template": {
      const templateId = button.dataset.templateId;
      appState.quoteTemplates = appState.quoteTemplates.filter((template) => template.id !== templateId);
      touchState();
      break;
    }
    case "new-quote":
      appState.activeQuote = createEmptyQuote(appState.settings);
      appState.settings.aiReviewResult = null;
      appState.settings.aiTargetSectionId = "";
      touchState();
      break;
    case "export-json":
      exportStateJson();
      break;
    case "import-json": {
      const input = document.getElementById("importStateInput");
      if (input) {
        input.click();
      }
      break;
    }
    case "ai-draft-section": {
      const sectionId = button.dataset.sectionId || "";
      void runAiForSection(sectionId, "draft");
      break;
    }
    case "ai-rewrite-section": {
      const sectionId = button.dataset.sectionId || "";
      void runAiForSection(sectionId, "rewrite");
      break;
    }
    case "ai-send-message":
      void sendAiChatMessage();
      break;
    case "ai-review-quote":
      void runAiQuoteReview();
      break;
    case "ai-apply-review-section": {
      const index = Number(button.dataset.reviewIndex);
      applyReviewSectionUpdate(index);
      break;
    }
    case "ai-apply-all-review-sections":
      applyAllReviewSectionUpdates();
      break;
    case "ai-apply-review-terms":
      applyReviewTermsUpdate();
      break;
    case "ai-apply-review-assumptions":
      applyReviewAssumptions();
      break;
    case "ai-clear-chat":
      appState.settings.aiChatMessages = [];
      touchState();
      break;
    case "ai-apply-last-answer":
      applyLastAiAnswerToSection();
      break;
    case "edit-company":
      openCrmEntityModal("company", button.dataset.companyId || "");
      break;
    case "edit-client":
      openCrmEntityModal("client", button.dataset.clientId || "");
      break;
    case "modal-close":
    case "modal-cancel":
      closeModal();
      break;
    case "modal-save":
      saveActiveModal();
      break;
    case "open-text-popout": {
      const field = String(button.dataset.textField || "").trim();
      const label = String(button.dataset.textLabel || "").trim();
      if (!field) {
        showToast("Cannot open editor for this field.", true);
        return;
      }
      openTextEditorModal(field, label || "Text Editor");
      break;
    }
    case "open-section-popout": {
      const sectionId = String(button.dataset.sectionId || "").trim();
      const field = String(button.dataset.sectionField || "body").trim();
      const label = String(button.dataset.textLabel || "").trim();
      if (!sectionId) {
        showToast("Cannot open section editor.", true);
        return;
      }
      openSectionFieldModal(sectionId, field, label || "Section Text");
      break;
    }
    case "open-block-popout": {
      const blockId = String(button.dataset.blockId || "").trim();
      const field = String(button.dataset.blockField || "body").trim();
      const label = String(button.dataset.textLabel || "").trim();
      if (!blockId) {
        showToast("Cannot open text block editor.", true);
        return;
      }
      openTextBlockFieldModal(blockId, field, label || "Text Block");
      break;
    }
    case "clear-company-search":
      uiState.crmCompanySearch = "";
      renderCrmView();
      break;
    case "clear-client-search":
      uiState.crmClientSearch = "";
      renderCrmView();
      break;
    default:
      break;
  }
}

async function onBodyChange(event) {
  const target = event.target;

  if (!(target instanceof HTMLElement)) {
    return;
  }

  if (target.matches("[data-bind]")) {
    const path = target.dataset.bind;
    if (!path) {
      return;
    }

    const previousVatMode = appState.activeQuote.vatMode || "exclusive";
    const previousDefaultTerms = getDefaultTermsText(previousVatMode);
    const currentTerms = String(appState.activeQuote.termsText || "").trim();
    let value;
    if (target instanceof HTMLInputElement && target.type === "checkbox") {
      value = target.checked;
    } else if (target instanceof HTMLInputElement && (target.type === "number" || target.type === "range")) {
      value = toNumber(target.value);
    } else {
      value = target.value;
    }

    setByPath(appState, path, value);
    if (path === "activeQuote.vatMode") {
      const nextVatMode = String(value || "exclusive");
      if (!currentTerms || currentTerms === previousDefaultTerms) {
        appState.activeQuote.termsText = getDefaultTermsText(nextVatMode);
      }
    }
    touchState();
    return;
  }

  if (target.matches("[data-crm-search]")) {
    const scope = target.dataset.crmSearch;
    if (scope === "company") {
      uiState.crmCompanySearch = target.value || "";
      renderCrmView();
    } else if (scope === "client") {
      uiState.crmClientSearch = target.value || "";
      renderCrmView();
    }
    return;
  }

  if (target.matches("[data-modal-field]")) {
    if (!uiState.modal || !uiState.modal.draft) {
      return;
    }
    const field = String(target.dataset.modalField || "").trim();
    if (!field) {
      return;
    }
    uiState.modal.draft[field] = target.value;
    return;
  }

  if (target.matches("[data-ai-model-preset]")) {
    const selectedModel = target.value || "gpt-4.1-mini";
    appState.settings.openaiModel = selectedModel;
    touchState();
    return;
  }

  if (target.matches("[data-section-field]")) {
    const sectionId = target.dataset.sectionId;
    const field = target.dataset.sectionField;
    const section = appState.activeQuote.sections.find((row) => row.id === sectionId);
    if (section && field) {
      section[field] = target instanceof HTMLInputElement && target.type === "range" ? toNumber(target.value) : target.value;
      touchState();
    }
    return;
  }

  if (target.matches("[data-price-field]")) {
    const priceId = target.dataset.priceId;
    const field = target.dataset.priceField;
    const item = appState.activeQuote.priceItems.find((row) => row.id === priceId);
    if (item && field) {
      item[field] = target instanceof HTMLInputElement && target.type === "number" ? toNumber(target.value) : target.value;
      touchState();
    }
    return;
  }

  if (target.matches("[data-custom-placeholder-field]")) {
    const placeholderId = target.dataset.placeholderId;
    const field = target.dataset.customPlaceholderField;
    const row = appState.activeQuote.customPlaceholders.find((entry) => entry.id === placeholderId);
    if (row && field) {
      row[field] = target.value;
      touchState();
    }
    return;
  }

  if (target.matches("[data-assumption-index]")) {
    const index = Number(target.dataset.assumptionIndex);
    if (Number.isInteger(index)) {
      appState.activeQuote.assumptions[index] = target.value;
      touchState();
    }
    return;
  }

  if (target.matches("[data-company-field]")) {
    const companyId = target.dataset.companyId;
    const field = target.dataset.companyField;
    const company = appState.crm.companies.find((entry) => entry.id === companyId);
    if (company && field) {
      company[field] = target.value;
      touchState();
    }
    return;
  }

  if (target.matches("[data-client-field]")) {
    const clientId = target.dataset.clientId;
    const field = target.dataset.clientField;
    const client = appState.crm.clients.find((entry) => entry.id === clientId);
    if (client && field) {
      client[field] = target.value;
      touchState();
    }
    return;
  }

  if (target.matches("[data-block-field]")) {
    const blockId = target.dataset.blockId;
    const field = target.dataset.blockField;
    const block = appState.textBlocks.find((entry) => entry.id === blockId);
    if (block && field) {
      block[field] = target.value;
      touchState();
    }
    return;
  }

  if (target.matches("#sidebarTemplateSelect")) {
    appState.settings.sidebarTemplateId = target.value;
    scheduleSave();
    return;
  }

  if (target.matches("#importStateInput") && target instanceof HTMLInputElement) {
    const file = target.files && target.files[0];
    if (file) {
      await importStateJson(file);
      target.value = "";
    }
    return;
  }

  if (target.matches("[data-section-word]") && target instanceof HTMLInputElement) {
    const sectionId = target.dataset.sectionWord;
    const file = target.files && target.files[0];
    const section = appState.activeQuote.sections.find((entry) => entry.id === sectionId);
    if (section && file) {
      await applyWordDocumentToSection(section, file);
      target.value = "";
    }
    return;
  }

  if (target.matches("[data-word-upload-target]") && target instanceof HTMLInputElement) {
    const targetMode = target.dataset.wordUploadTarget || "text-block";
    const file = target.files && target.files[0];
    if (file) {
      if (targetMode === "section") {
        await importWordAsSection(file);
      } else if (targetMode === "header-page") {
        await importWordAsHeaderPage(file);
      } else {
        await importWordAsTextBlock(file);
      }
      target.value = "";
    }
    return;
  }

  if (target.matches("[data-company-logo-upload]") && target instanceof HTMLInputElement) {
    const file = target.files && target.files[0];
    if (file) {
      appState.activeQuote.companyLogoData = await fileToDataUrl(file);
      touchState();
      showToast(`Logo loaded from ${file.name}.`);
      target.value = "";
    }
    return;
  }

  if (target.matches("[data-section-image]") && target instanceof HTMLInputElement) {
    const sectionId = target.dataset.sectionImage;
    const file = target.files && target.files[0];
    const section = appState.activeQuote.sections.find((entry) => entry.id === sectionId);
    if (!section) {
      return;
    }
    if (!file) {
      return;
    }

    section.imageData = await fileToDataUrl(file);
    touchState();
  }
}

function onBodyKeydown(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }

  if (uiState.modal && event.key === "Escape") {
    event.preventDefault();
    closeModal();
    return;
  }

  if (uiState.modal && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    if (target.matches("[data-modal-field]") && uiState.modal?.draft) {
      const field = String(target.dataset.modalField || "").trim();
      if (field) {
        uiState.modal.draft[field] = target.value;
      }
    }
    saveActiveModal();
    return;
  }

  if (target.matches("#aiChatInput") && event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void sendAiChatMessage();
  }
}

function touchState() {
  renderAll();
  scheduleSave();
}

function scheduleSave() {
  setStatus("Unsaved changes");
  if (uiState.saveTimer) {
    window.clearTimeout(uiState.saveTimer);
  }
  uiState.saveTimer = window.setTimeout(() => {
    void saveState(false);
  }, 900);
}

async function saveState(manual) {
  if (uiState.saveTimer) {
    window.clearTimeout(uiState.saveTimer);
    uiState.saveTimer = null;
  }

  setStatus(manual ? "Saving" : "Auto-saving");

  try {
    if (backendAvailable) {
      const response = await fetch("/api/state", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(appState),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
    } else {
      window.localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify(appState));
    }
    setStatus("Saved");
    if (manual) {
      showToast("Saved.");
    }
  } catch (error) {
    setStatus("Save failed");
    showToast(`Save failed: ${String(error)}`, true);
  }
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 90000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const payload = await response.json().catch(() => ({}));
    return { response, payload };
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

async function exportDocx() {
  if (!backendAvailable) {
    showToast("Word export requires backend mode. Start the Flask app first.", true);
    return;
  }

  setStatus("Generating Word file");

  try {
    const payload = { quote: buildExportQuote() };
    const response = await fetch("/api/export/docx", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorPayload = await response.json().catch(() => ({}));
      throw new Error(errorPayload.error || `HTTP ${response.status}`);
    }

    const blob = await response.blob();
    const filename = getDownloadFileName(response, `quotation-${safeFilePart(appState.activeQuote.quoteNo || "draft")}.docx`);
    downloadBlob(blob, filename);
    setStatus("Word file exported");
    showToast("Word export complete.");
  } catch (error) {
    setStatus("Word export failed");
    showToast(`Word export failed: ${String(error)}`, true);
  }
}

async function exportDoc() {
  if (!backendAvailable) {
    showToast("Word export requires backend mode. Start the Flask app first.", true);
    return;
  }

  setStatus("Generating DOC file");

  try {
    const payload = { quote: buildExportQuote() };
    const response = await fetch("/api/export/doc", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorPayload = await response.json().catch(() => ({}));
      throw new Error(errorPayload.error || `HTTP ${response.status}`);
    }

    const blob = await response.blob();
    const filename = getDownloadFileName(response, `quotation-${safeFilePart(appState.activeQuote.quoteNo || "draft")}.doc`);
    downloadBlob(blob, filename);
    setStatus("DOC file exported");
    showToast("DOC export complete.");
  } catch (error) {
    setStatus("DOC export failed");
    showToast(`DOC export failed: ${String(error)}`, true);
  }
}

async function exportPdf() {
  const quote = buildExportQuote();
  const html = buildPrintableHtml(quote);
  const suggestedName = `quotation-${safeFilePart(quote.quoteNo || "draft")}.pdf`;

  if (isDesktop) {
    try {
      const result = await window.quoteDesktop.exportPdf({ html, suggestedName });
      if (result?.ok) {
        setStatus("PDF exported");
        showToast("PDF saved.");
      } else if (!result?.canceled) {
        throw new Error(result?.error || "Unknown desktop PDF export error.");
      }
      return;
    } catch (error) {
      showToast(`Desktop PDF export failed: ${String(error)}`, true);
    }
  }

  const printWindow = window.open("", "quote-print-window");
  if (!printWindow) {
    showToast("Could not open print window. Check pop-up settings.", true);
    return;
  }

  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();

  setStatus("Opened print dialog for PDF");
  showToast("Use 'Save as PDF' in the print dialog.");
}

function openPreview() {
  const quote = buildExportQuote();
  const html = buildPrintableHtml(quote);
  const previewWindow = window.open("", "quote-preview-window");
  if (!previewWindow) {
    showToast("Could not open preview window. Check pop-up settings.", true);
    return;
  }

  previewWindow.document.write(html);
  previewWindow.document.close();
  previewWindow.focus();
  setStatus("Preview opened");
}

async function applyWordDocumentToSection(section, file) {
  try {
    setStatus("Importing Word text");
    const payload = await importWordText(file);
    section.body = payload.text;
    if (!section.heading || section.heading.trim() === "" || section.heading === "TECHNICAL DETAILS") {
      section.heading = payload.heading || section.heading;
    }
    touchState();
    showToast(`Imported text from ${payload.sourceFile || file.name}.`);
  } catch (error) {
    showToast(`Word import failed: ${String(error)}`, true);
    setStatus("Word import failed");
  }
}

async function importWordAsTextBlock(file) {
  try {
    setStatus("Importing Word text");
    const payload = await importWordText(file);
    appState.textBlocks.push({
      id: uid("txt"),
      name: cleanFileStem(payload.sourceFile || file.name),
      category: "imported",
      heading: payload.heading || "IMPORTED SECTION",
      body: payload.text,
    });
    touchState();
    showToast(`Created text block from ${payload.sourceFile || file.name}.`);
  } catch (error) {
    showToast(`Word import failed: ${String(error)}`, true);
    setStatus("Word import failed");
  }
}

async function importWordAsSection(file) {
  try {
    setStatus("Importing Word text");
    const payload = await importWordText(file);
    uiState.activeView = "builder";
    appState.activeQuote.sections.push({
      id: uid("sec"),
      heading: payload.heading || "IMPORTED SECTION",
      body: payload.text,
      imageData: "",
      imageWidthPercent: 65,
    });
    touchState();
    showToast(`Added section from ${payload.sourceFile || file.name}.`);
  } catch (error) {
    showToast(`Word import failed: ${String(error)}`, true);
    setStatus("Word import failed");
  }
}

async function importWordAsHeaderPage(file) {
  try {
    setStatus("Importing Word text");
    const payload = await importWordText(file);
    appState.activeQuote.headerPageText = payload.text;
    touchState();
    showToast(`Header page text imported from ${payload.sourceFile || file.name}.`);
  } catch (error) {
    showToast(`Word import failed: ${String(error)}`, true);
    setStatus("Word import failed");
  }
}

async function importWordText(file) {
  if (!backendAvailable) {
    throw new Error("Word import requires backend mode. Start the Flask app first.");
  }

  const extension = getFileExtension(file.name);
  if (!["doc", "docx"].includes(extension)) {
    throw new Error("Unsupported file type. Please select a .doc or .docx file.");
  }

  const formData = new FormData();
  formData.append("file", file, file.name);

  const response = await fetch("/api/import/word", {
    method: "POST",
    body: formData,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }
  return payload;
}

async function runAiForSection(sectionId, mode) {
  const section = appState.activeQuote.sections.find((entry) => entry.id === sectionId);
  if (!section) {
    showToast("Section not found.", true);
    return;
  }

  if (!backendAvailable) {
    showToast("AI requires backend mode.", true);
    return;
  }

  const apiKey = (appState.settings.openaiApiKey || "").trim();
  if (!apiKey) {
    showToast("Add your OpenAI API key in Settings.", true);
    uiState.activeView = "settings";
    renderAll();
    return;
  }

  uiState.aiBusySectionId = sectionId;
  uiState.aiMessage = mode === "draft" ? "Drafting section..." : "Rewriting section...";
  renderAll();

  try {
    const { response, payload } = await fetchJsonWithTimeout(
      "/api/ai",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          apiKey,
          model: appState.settings.openaiModel || "gpt-4.1-mini",
          mode,
          prompt: appState.settings.aiPrompt || "",
          sectionHeading: section.heading,
          sectionBody: section.body,
          context: {
            quoteNo: appState.activeQuote.quoteNo,
            component: appState.activeQuote.component,
            project: appState.activeQuote.project,
            client: buildPlaceholderMap(appState.activeQuote).Client,
            company: buildPlaceholderMap(appState.activeQuote).Company,
          },
        }),
      },
      70000
    );
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || `HTTP ${response.status}`);
    }

    section.body = payload.text;
    showToast(mode === "draft" ? "Section drafted." : "Section rewritten.");
    touchState();
  } catch (error) {
    showToast(`AI request failed: ${String(error)}`, true);
  } finally {
    uiState.aiBusySectionId = "";
    uiState.aiMessage = "";
    renderAll();
  }
}

function shouldRunStructuredReviewPrompt(message) {
  const normalized = String(message || "").toLowerCase().trim();
  if (!normalized) {
    return false;
  }
  return /\breview\b.*\bquote\b/.test(normalized) || /\bquote\b.*\breview\b/.test(normalized);
}

function normalizeAiReviewResult(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const toTextList = (value, max = 30) =>
    (Array.isArray(value) ? value : [])
      .map((item) => String(item || "").trim())
      .filter(Boolean)
      .slice(0, max);

  const sectionUpdates = (Array.isArray(raw.section_updates) ? raw.section_updates : [])
    .map((entry) => {
      if (!entry || typeof entry !== "object") {
        return null;
      }
      const body = String(entry.body || "").trim();
      if (!body) {
        return null;
      }
      return {
        section_id: String(entry.section_id || "").trim(),
        heading: String(entry.heading || "").trim(),
        body,
        reason: String(entry.reason || "").trim(),
      };
    })
    .filter(Boolean)
    .slice(0, 50);

  return {
    summary: String(raw.summary || "").trim(),
    recommendations: toTextList(raw.recommendations),
    section_updates: sectionUpdates,
    terms_update: String(raw.terms_update || "").trim(),
    assumptions_additions: toTextList(raw.assumptions_additions),
    pricing_feedback: toTextList(raw.pricing_feedback),
  };
}

function formatAiReviewAsChatMessage(review) {
  const normalized = normalizeAiReviewResult(review);
  if (!normalized) {
    return "I could not parse the review output. Please click Review Quote again.";
  }

  const lines = [];
  if (normalized.summary) {
    lines.push("Quote review summary:");
    lines.push(normalized.summary);
  }
  if (normalized.recommendations.length > 0) {
    lines.push("");
    lines.push("Recommendations:");
    normalized.recommendations.forEach((item, index) => {
      lines.push(`${index + 1}. ${item}`);
    });
  }
  if (normalized.pricing_feedback.length > 0) {
    lines.push("");
    lines.push("Pricing feedback:");
    normalized.pricing_feedback.forEach((item, index) => {
      lines.push(`${index + 1}. ${item}`);
    });
  }
  if (normalized.section_updates.length > 0) {
    lines.push("");
    lines.push(`Section updates ready to apply: ${normalized.section_updates.length}`);
    normalized.section_updates.slice(0, 8).forEach((update, index) => {
      const name = update.heading || update.section_id || "Section";
      const reason = update.reason ? ` - ${update.reason}` : "";
      lines.push(`${index + 1}. ${name}${reason}`);
    });
  }
  if (normalized.terms_update) {
    lines.push("");
    lines.push("A terms update is ready. Use 'Apply Terms Update' in AI Controls.");
  }
  if (normalized.assumptions_additions.length > 0) {
    lines.push("Assumption additions are ready. Use 'Apply Assumptions Additions' in AI Controls.");
  }

  return lines.join("\n").trim() || "Review complete. Open AI Controls to apply recommendations.";
}

async function runAiQuoteReview(options = {}) {
  const { silentToast = false, throwOnError = false } = options;

  if (uiState.aiReviewBusy) {
    const error = new Error("AI quote review is already running.");
    if (!silentToast) {
      showToast(error.message, true);
    }
    if (throwOnError) {
      throw error;
    }
    return null;
  }

  if (!backendAvailable) {
    const error = new Error("AI review requires backend mode.");
    if (!silentToast) {
      showToast(error.message, true);
    }
    if (throwOnError) {
      throw error;
    }
    return null;
  }

  const apiKey = (appState.settings.openaiApiKey || "").trim();
  if (!apiKey) {
    const error = new Error("Add your OpenAI API key in AI Assistant.");
    if (!silentToast) {
      showToast(error.message, true);
    }
    if (throwOnError) {
      throw error;
    }
    return null;
  }

  const model = (appState.settings.openaiModel || "gpt-4.1-mini").trim();
  if (!model) {
    const error = new Error("Select an AI model first.");
    if (!silentToast) {
      showToast(error.message, true);
    }
    if (throwOnError) {
      throw error;
    }
    return null;
  }

  uiState.aiReviewBusy = true;
  uiState.aiMessage = `Reviewing quote (${model})...`;
  renderAll();

  try {
    const { response, payload } = await fetchJsonWithTimeout(
      "/api/ai/review",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          apiKey,
          model,
          promptGuidance: appState.settings.aiPrompt || "",
          context: buildAiContext(),
        }),
      },
      95000
    );
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || `HTTP ${response.status}`);
    }

    const review = normalizeAiReviewResult(payload.review);
    if (!review) {
      throw new Error("AI review returned no structured output.");
    }

    const modelUsed = String(payload.modelUsed || model).trim() || model;
    const usedFallback = Boolean(payload.fallbackUsed) || modelUsed !== model;

    appState.settings.aiReviewResult = review;
    appState.settings.openaiModel = modelUsed;
    uiState.aiMessage = usedFallback ? `Review complete (${modelUsed}, fallback)` : `Review complete (${modelUsed})`;
    touchState();
    if (!silentToast) {
      showToast(usedFallback ? `AI review completed with fallback model ${modelUsed}.` : "AI review completed.");
    }
    return review;
  } catch (error) {
    uiState.aiMessage = "AI review failed";
    renderAll();
    if (!silentToast) {
      showToast(`AI review failed: ${String(error)}`, true);
    }
    if (throwOnError) {
      throw error;
    }
    return null;
  } finally {
    uiState.aiReviewBusy = false;
    renderAll();
  }
}

function findSectionForReviewUpdate(update) {
  const sectionId = String(update?.section_id || "").trim();
  if (sectionId) {
    const byId = appState.activeQuote.sections.find((entry) => entry.id === sectionId);
    if (byId) {
      return byId;
    }
  }

  const heading = String(update?.heading || "").trim().toLowerCase();
  if (heading) {
    const byHeading = appState.activeQuote.sections.find((entry) => String(entry.heading || "").trim().toLowerCase() === heading);
    if (byHeading) {
      return byHeading;
    }
  }

  return null;
}

function upsertSectionFromReviewUpdate(update) {
  const body = String(update?.body || "").trim();
  if (!body) {
    return null;
  }

  const existingSection = findSectionForReviewUpdate(update);
  if (existingSection) {
    const updatedHeading = String(update?.heading || "").trim();
    if (updatedHeading) {
      existingSection.heading = updatedHeading;
    }
    existingSection.body = body;
    return { section: existingSection, created: false };
  }

  const newSection = createEmptySection();
  const newHeading = String(update?.heading || "").trim();
  newSection.heading = newHeading || "AI RECOMMENDED UPDATE";
  newSection.body = body;
  appState.activeQuote.sections.push(newSection);
  return { section: newSection, created: true };
}

function applyReviewSectionUpdate(index) {
  if (!Number.isInteger(index) || index < 0) {
    showToast("Invalid review update selection.", true);
    return;
  }

  const review = normalizeAiReviewResult(appState.settings.aiReviewResult);
  if (!review || review.section_updates.length === 0) {
    showToast("No AI review section updates available.", true);
    return;
  }

  const update = review.section_updates[index];
  if (!update) {
    showToast("Selected review update not found.", true);
    return;
  }

  const result = upsertSectionFromReviewUpdate(update);
  if (!result) {
    showToast("Selected review update has no section body text.", true);
    return;
  }

  appState.settings.aiTargetSectionId = result.section.id;
  touchState();
  showToast(result.created ? "Created a new section from AI review." : "Applied AI review update to section.");
}

function applyAllReviewSectionUpdates() {
  const review = normalizeAiReviewResult(appState.settings.aiReviewResult);
  if (!review || review.section_updates.length === 0) {
    showToast("No AI review section updates available.", true);
    return;
  }

  let applied = 0;
  let created = 0;
  for (const update of review.section_updates) {
    const result = upsertSectionFromReviewUpdate(update);
    if (!result) {
      continue;
    }
    applied += 1;
    if (result.created) {
      created += 1;
    }
  }

  if (applied === 0) {
    showToast("No valid section updates were returned.", true);
    return;
  }

  touchState();
  showToast(`Applied ${applied} section update(s)${created > 0 ? `, created ${created} new section(s)` : ""}.`);
}

function applyReviewTermsUpdate() {
  const review = normalizeAiReviewResult(appState.settings.aiReviewResult);
  const termsUpdate = String(review?.terms_update || "").trim();
  if (!termsUpdate) {
    showToast("No terms update available in the latest AI review.", true);
    return;
  }

  appState.activeQuote.termsText = termsUpdate;
  touchState();
  showToast("Applied AI terms update.");
}

function applyReviewAssumptions() {
  const review = normalizeAiReviewResult(appState.settings.aiReviewResult);
  const additions = Array.isArray(review?.assumptions_additions) ? review.assumptions_additions : [];
  if (additions.length === 0) {
    showToast("No assumption additions available in the latest AI review.", true);
    return;
  }

  const existing = Array.isArray(appState.activeQuote.assumptions) ? [...appState.activeQuote.assumptions] : [];
  const seen = new Set(existing.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean));
  let added = 0;

  for (const line of additions) {
    const clean = String(line || "").trim();
    if (!clean) {
      continue;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    existing.push(clean);
    seen.add(key);
    added += 1;
  }

  if (added === 0) {
    showToast("All suggested assumptions are already present.");
    return;
  }

  appState.activeQuote.assumptions = existing;
  touchState();
  showToast(`Added ${added} assumption(s) from AI review.`);
}

async function sendAiChatMessage() {
  if (uiState.aiReviewBusy) {
    showToast("AI review is still running. Please wait.", true);
    return;
  }

  const draftInput = document.getElementById("aiChatInput");
  const liveDraft = draftInput instanceof HTMLTextAreaElement ? draftInput.value : appState.settings.aiChatDraft;
  const draft = String(liveDraft || "").trim();
  if (!draft) {
    showToast("Write a message first.", true);
    return;
  }

  if (!backendAvailable) {
    showToast("AI chat requires backend mode.", true);
    return;
  }

  const apiKey = (appState.settings.openaiApiKey || "").trim();
  if (!apiKey) {
    showToast("Add your OpenAI API key in AI Assistant.", true);
    return;
  }

  const model = (appState.settings.openaiModel || "gpt-4.1-mini").trim();
  if (!model) {
    showToast("Select an AI model first.", true);
    return;
  }

  const history = Array.isArray(appState.settings.aiChatMessages) ? [...appState.settings.aiChatMessages] : [];
  history.push({
    role: "user",
    content: draft,
    createdAt: new Date().toISOString(),
  });
  appState.settings.aiChatMessages = history;
  appState.settings.aiChatDraft = "";
  uiState.aiMessage = "Thinking...";
  touchState();

  if (shouldRunStructuredReviewPrompt(draft)) {
    const pendingReviewMessage = {
      id: uid("chat"),
      role: "assistant",
      content: "Reviewing this quote now. Please wait...",
      createdAt: new Date().toISOString(),
    };
    appState.settings.aiChatMessages.push(pendingReviewMessage);
    touchState();

    try {
      const review = await runAiQuoteReview({ silentToast: true, throwOnError: true });
      pendingReviewMessage.content = formatAiReviewAsChatMessage(review);
      pendingReviewMessage.createdAt = new Date().toISOString();
      uiState.aiMessage = "Review complete";
      touchState();
    } catch (error) {
      pendingReviewMessage.content = `Review failed: ${String(error)}\nTry model gpt-5-mini for faster response.`;
      pendingReviewMessage.createdAt = new Date().toISOString();
      uiState.aiMessage = "AI chat failed";
      touchState();
      showToast(`AI chat failed: ${String(error)}`, true);
    }
    return;
  }

  try {
    const { response, payload } = await fetchJsonWithTimeout(
      "/api/ai/chat",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          apiKey,
          model,
          promptGuidance: appState.settings.aiPrompt || "",
          messages: history.map((item) => ({
            role: item.role,
            content: item.content,
          })),
          context: buildAiContext(),
        }),
      },
      80000
    );
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || `HTTP ${response.status}`);
    }

    appState.settings.aiChatMessages.push({
      role: "assistant",
      content: payload.text || "",
      createdAt: new Date().toISOString(),
    });
    uiState.aiMessage = "Reply received";
    touchState();
  } catch (error) {
    uiState.aiMessage = "AI chat failed";
    touchState();
    showToast(`AI chat failed: ${String(error)}`, true);
  }
}

function applyLastAiAnswerToSection() {
  const messages = Array.isArray(appState.settings.aiChatMessages) ? appState.settings.aiChatMessages : [];
  const lastAssistantMessage = [...messages].reverse().find((message) => message.role === "assistant" && String(message.content || "").trim());
  if (!lastAssistantMessage) {
    showToast("No assistant answer found yet.", true);
    return;
  }

  const targetSectionId = appState.settings.aiTargetSectionId || "";
  if (!targetSectionId) {
    showToast("Choose a target section first.", true);
    return;
  }

  const section = appState.activeQuote.sections.find((item) => item.id === targetSectionId);
  if (!section) {
    showToast("Selected section no longer exists.", true);
    return;
  }

  section.body = String(lastAssistantMessage.content || "");
  uiState.activeView = "builder";
  touchState();
  showToast("Applied last AI answer to section body.");
}

function buildAiContext() {
  const quote = appState.activeQuote || {};
  const placeholders = buildPlaceholderMap(quote);
  const selectedCompany = appState.crm.companies.find((company) => company.id === quote.companyId) || null;
  const selectedClient = appState.crm.clients.find((client) => client.id === quote.clientId) || null;

  const sections = Array.isArray(quote.sections)
    ? quote.sections.map((section, index) => ({
        id: section.id || "",
        index: index + 1,
        heading: section.heading || "",
        body: section.body || "",
        hasImage: Boolean(section.imageData),
        imageWidthPercent: toNumber(section.imageWidthPercent || 65),
      }))
    : [];

  const priceItems = Array.isArray(quote.priceItems)
    ? quote.priceItems.map((item, index) => {
        const quantity = toNumber(item.quantity);
        const unitPrice = toNumber(item.unitPrice);
        return {
          id: item.id || "",
          index: index + 1,
          description: item.description || "",
          quantity,
          unitPrice,
          lineTotal: quantity * unitPrice,
        };
      })
    : [];

  return {
    appContext: {
      appName: "FLS Quote Studio",
      objective: "Generate client-ready engineering quotations with minimal manual editing.",
    },
    quote: {
      id: quote.id || "",
      quoteName: quote.quoteName || "",
      includeHeaderPage: Boolean(quote.includeHeaderPage),
      quoteNo: quote.quoteNo || "",
      quoteDate: quote.quoteDate || "",
      reference: quote.reference || "",
      component: quote.component || "",
      project: quote.project || "",
      vatMode: quote.vatMode || "exclusive",
      vatLabel: getVatSummaryLabel(quote.vatMode),
      preparedBy: quote.preparedBy || "",
      preparedByEmail: quote.preparedByEmail || "",
      preparedByPhone: quote.preparedByPhone || "",
      senderCompanyName: quote.senderCompanyName || "",
    },
    parties: {
      company: selectedCompany,
      client: selectedClient,
      manualClientName: quote.manualClientName || "",
      manualCompanyName: quote.manualCompanyName || "",
      manualAddress: quote.manualAddress || "",
    },
    narrative: {
      headerPageText: quote.headerPageText || "",
      coverNote: quote.coverNote || "",
      introText: quote.introText || "",
      footerNote: quote.footerNote || "",
    },
    sections,
    pricing: {
      items: priceItems,
      subtotal: computeGrandTotal(priceItems),
      optionalExtrasText: quote.optionalExtrasText || "",
    },
    commercial: {
      termsText: quote.termsText || "",
      assumptions: Array.isArray(quote.assumptions) ? quote.assumptions.map((line) => String(line || "").trim()).filter(Boolean) : [],
    },
    customPlaceholders: Array.isArray(quote.customPlaceholders)
      ? quote.customPlaceholders.map((entry) => ({
          key: String(entry?.key || ""),
          value: String(entry?.value || ""),
        }))
      : [],
    placeholders,
  };
}

function exportStateJson() {
  const name = `quote-studio-state-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([JSON.stringify(appState, null, 2)], { type: "application/json" });
  downloadBlob(blob, name);
  showToast("Data exported.");
}

async function importStateJson(file) {
  try {
    const raw = await file.text();
    const parsed = JSON.parse(raw);
    appState = normalizeState(parsed);
    renderAll();
    await saveState(true);
    showToast("Data imported.");
  } catch (error) {
    showToast(`Import failed: ${String(error)}`, true);
  }
}

function loadQuoteTemplate(templateId) {
  const template = appState.quoteTemplates.find((entry) => entry.id === templateId);
  if (!template) {
    showToast("Template not found.", true);
    return;
  }

  appState.activeQuote = normalizeQuote(deepClone(template.quote), appState.settings);
  appState.activeQuote.id = uid("quote");
  appState.settings.sidebarTemplateId = templateId;
  appState.settings.aiReviewResult = null;
  appState.settings.aiTargetSectionId = "";
  showToast(`Loaded template: ${template.name}`);
  touchState();
}

function renderAll() {
  renderNavigation();
  renderTopbar();
  renderBuilderView();
  renderAiView();
  renderCrmView();
  renderTemplatesView();
  renderSettingsView();
  renderSidebarTemplatePicker();
  renderModalLayer();
}

function renderNavigation() {
  dom.navTabs.querySelectorAll(".nav-btn").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === uiState.activeView);
  });

  document.querySelectorAll(".view").forEach((view) => {
    view.classList.remove("active");
  });

  const active = document.getElementById(`view-${uiState.activeView}`);
  if (active) {
    active.classList.add("active");
  }
}

function renderTopbar() {
  const titles = {
    builder: "Quote Builder",
    ai: "AI Assistant",
    crm: "CRM",
    templates: "Templates",
    settings: "Settings",
  };
  dom.topbarTitle.textContent = titles[uiState.activeView] || "Quote Studio";
}

function renderBuilderView() {
  const quote = appState.activeQuote;
  const placeholders = buildPlaceholderMap(quote);
  const sectionCount = quote.sections.length;
  const priceLines = quote.priceItems.length;
  const total = computeGrandTotal(quote.priceItems);
  const termsTextForEditor = quote.termsText || getDefaultTermsText(quote.vatMode);
  const logoPreviewHtml = quote.companyLogoData
    ? `
      <div class="item" style="margin-top:8px;">
        <div class="item-head">
          <strong>First Page Logo Preview</strong>
          <button class="small-btn danger" data-action="clear-company-logo">Remove Logo</button>
        </div>
        <img class="image-preview" src="${quote.companyLogoData}" alt="Company logo preview" />
      </div>
    `
    : "";

  dom.builderView.innerHTML = `
    <div class="page-grid two-col">
      <div class="page-grid">
        <section class="card">
          <div class="item-head">
            <h3>Quote Setup</h3>
            <div class="row-actions">
              <button class="small-btn" data-action="new-quote">New Quote</button>
            </div>
          </div>
          <p class="helper">Core data used to fill placeholders and drive exports.</p>
          <div class="fields">
            <div class="field">
              <label>Quote Name</label>
              <input type="text" data-bind="activeQuote.quoteName" value="${escapeHtml(quote.quoteName)}" />
            </div>
            <div class="field">
              <label>Quote No</label>
              <input type="text" data-bind="activeQuote.quoteNo" value="${escapeHtml(quote.quoteNo)}" />
            </div>
            <div class="field">
              <label>Quote Date</label>
              <input type="date" data-bind="activeQuote.quoteDate" value="${escapeHtml(quote.quoteDate)}" />
            </div>
            <div class="field">
              <label>Reference</label>
              <input type="text" data-bind="activeQuote.reference" value="${escapeHtml(quote.reference)}" />
            </div>
            <div class="field">
              <label>Component</label>
              <input type="text" data-bind="activeQuote.component" value="${escapeHtml(quote.component)}" />
            </div>
            <div class="field">
              <label>Project</label>
              <input type="text" data-bind="activeQuote.project" value="${escapeHtml(quote.project)}" />
            </div>
            <div class="field">
              <label>Use Saved Client Company</label>
              <select data-bind="activeQuote.companyId">
                <option value="">None</option>
                ${appState.crm.companies
                  .map(
                    (company) =>
                      `<option value="${escapeHtml(company.id)}" ${company.id === quote.companyId ? "selected" : ""}>${escapeHtml(company.name || "Unnamed company")}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="field">
              <label>Use Saved Client</label>
              <select data-bind="activeQuote.clientId">
                <option value="">None</option>
                ${appState.crm.clients
                  .map((client) => {
                    const label = [client.firstName, client.lastName].filter(Boolean).join(" ") || "Unnamed client";
                    return `<option value="${escapeHtml(client.id)}" ${client.id === quote.clientId ? "selected" : ""}>${escapeHtml(label)}</option>`;
                  })
                  .join("")}
              </select>
            </div>
            <div class="field">
              <label>Manual Client Name</label>
              <input type="text" data-bind="activeQuote.manualClientName" value="${escapeHtml(quote.manualClientName)}" />
            </div>
            <div class="field">
              <label>Client Company Name</label>
              <input type="text" data-bind="activeQuote.manualCompanyName" value="${escapeHtml(quote.manualCompanyName)}" />
            </div>
            <div class="field">
              <label>Your Company Name (sign-off)</label>
              <input type="text" data-bind="activeQuote.senderCompanyName" value="${escapeHtml(quote.senderCompanyName || "")}" />
            </div>
            <div class="field">
              <label>Prepared By</label>
              <input type="text" data-bind="activeQuote.preparedBy" value="${escapeHtml(quote.preparedBy)}" />
            </div>
            <div class="field">
              <label>Prepared By Email</label>
              <input type="text" data-bind="activeQuote.preparedByEmail" value="${escapeHtml(quote.preparedByEmail)}" />
            </div>
            <div class="field">
              <label>Prepared By Phone</label>
              <input type="text" data-bind="activeQuote.preparedByPhone" value="${escapeHtml(quote.preparedByPhone)}" />
            </div>
          </div>
          <p class="helper">Professional rule: if Prepared By includes <strong>Mark Fisher</strong>, sign-off company is forced to <strong>Fisher Leak Systems</strong>.</p>
          <div class="fields">
            <div class="field">
              <label>Manual Address</label>
              <textarea data-bind="activeQuote.manualAddress">${escapeHtml(quote.manualAddress)}</textarea>
            </div>
            <div class="field">
              <div class="item-head field-head">
                <label>Header Page Text</label>
                <button class="small-btn" data-action="open-text-popout" data-text-field="headerPageText" data-text-label="Header Page Text">Pop Out</button>
              </div>
              <textarea data-bind="activeQuote.headerPageText">${escapeHtml(quote.headerPageText || "")}</textarea>
            </div>
            <div class="field">
              <label>Cover Note</label>
              <textarea data-bind="activeQuote.coverNote">${escapeHtml(quote.coverNote)}</textarea>
            </div>
            <div class="field">
              <div class="item-head field-head">
                <label>Intro Text</label>
                <button class="small-btn" data-action="open-text-popout" data-text-field="introText" data-text-label="Intro Text">Pop Out</button>
              </div>
              <textarea data-bind="activeQuote.introText">${escapeHtml(quote.introText)}</textarea>
            </div>
          </div>
          <div class="field">
            <label>Import Header Page Text From Word (.doc/.docx)</label>
            <input
              type="file"
              accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              data-word-upload-target="header-page"
            />
          </div>
          <div class="fields">
            <div class="field">
              <label>Company Logo For First Page</label>
              <input type="file" accept="image/*" data-company-logo-upload />
            </div>
            <div class="field">
              <label>Logo Width (%)</label>
              <input type="range" min="10" max="70" data-bind="activeQuote.companyLogoWidthPercent" value="${escapeHtml(String(toNumber(quote.companyLogoWidthPercent || 28)))}" />
            </div>
          </div>
          ${logoPreviewHtml}
          <div class="field">
            <label>
              <input type="checkbox" data-bind="activeQuote.includeHeaderPage" ${quote.includeHeaderPage ? "checked" : ""} />
              Include header page
            </label>
          </div>
        </section>

        <section class="card">
          <div class="item-head">
            <h3>Body Sections</h3>
            <div class="row-actions">
              <button class="small-btn" data-action="add-section">Add section</button>
            </div>
          </div>
          <p class="helper">Each section heading feeds the Word contents page. Add unlimited sections and optional images.</p>
          <div class="inline-actions">
            <select id="insertBlockSelect">
              <option value="">Insert from text block...</option>
              ${appState.textBlocks.map((block) => `<option value="${escapeHtml(block.id)}">${escapeHtml(block.name)}</option>`).join("")}
            </select>
            <button class="small-btn success" data-action="insert-block">Insert block as section</button>
          </div>

          <div class="section-list">
            ${quote.sections.map((section, index) => renderSectionItem(section, index + 1)).join("")}
          </div>
        </section>

        <section class="card">
          <div class="item-head">
            <h3>Pricing</h3>
            <div class="row-actions">
              <button class="small-btn" data-action="add-price">Add line</button>
            </div>
          </div>
          <p class="helper">No VAT included. Total is calculated automatically.</p>
          <div class="price-list">
            ${quote.priceItems.map((item, index) => renderPriceItem(item, index + 1)).join("")}
          </div>
          <div class="field">
            <label>VAT Label For Final Total</label>
            <select data-bind="activeQuote.vatMode">
              <option value="exclusive" ${quote.vatMode !== "plus" ? "selected" : ""}>Exclusive of VAT</option>
              <option value="plus" ${quote.vatMode === "plus" ? "selected" : ""}>Plus VAT</option>
            </select>
          </div>
          <p class="metric"><strong>Total project costs (${escapeHtml(getVatSummaryLabel(quote.vatMode))}):</strong> ${formatCurrency(total)}</p>
          <div class="field">
            <label>Optional Extras</label>
            <textarea data-bind="activeQuote.optionalExtrasText">${escapeHtml(quote.optionalExtrasText)}</textarea>
          </div>
        </section>

        <section class="card">
          <div class="item-head">
            <h3>Terms and Assumptions</h3>
            <div class="row-actions">
              <button class="small-btn" data-action="reset-terms-default">Reset Terms To Default</button>
            </div>
          </div>
          <p class="helper">Edit terms directly. Use reset to restore the standard wording for the selected VAT mode.</p>
          <div class="field">
            <label>Terms Text</label>
            <textarea data-bind="activeQuote.termsText">${escapeHtml(termsTextForEditor)}</textarea>
          </div>
          <div class="field">
            <label>Footer Note</label>
            <textarea data-bind="activeQuote.footerNote">${escapeHtml(quote.footerNote)}</textarea>
          </div>
          <div class="item-head">
            <strong>Assumptions / Conditions</strong>
            <button class="small-btn" data-action="add-assumption">Add line</button>
          </div>
          <div class="assumption-list">
            ${quote.assumptions.length === 0
              ? `<div class="empty">No assumptions added.</div>`
              : quote.assumptions
                  .map(
                    (line, index) => `
                  <div class="item">
                    <div class="fields">
                      <div class="field">
                        <label>Condition ${index + 1}</label>
                        <input type="text" data-assumption-index="${index}" value="${escapeHtml(line)}" />
                      </div>
                    </div>
                    <div class="row-actions">
                      <button class="small-btn danger" data-action="remove-assumption" data-index="${index}">Remove</button>
                    </div>
                  </div>`
                  )
                  .join("")}
          </div>
        </section>
      </div>

      <div class="page-grid">
        <section class="card">
          <h3>Placeholder Map</h3>
          <p class="helper">All placeholders like <code>[Client]</code> are resolved during export.</p>
          <table class="info-table">
            <thead>
              <tr>
                <th>Placeholder</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              ${Object.entries(placeholders)
                .map(
                  ([key, value]) => `
                <tr>
                  <td>[${escapeHtml(key)}]</td>
                  <td>${escapeHtml(value || "")}</td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </section>

        <section class="card">
          <div class="item-head">
            <h3>Custom Placeholders</h3>
            <button class="small-btn" data-action="add-custom-placeholder">Add</button>
          </div>
          <div class="placeholder-list">
            ${quote.customPlaceholders.length === 0
              ? `<div class="empty">No custom placeholders yet.</div>`
              : quote.customPlaceholders
                  .map(
                    (entry) => `
                  <div class="item">
                    <div class="fields">
                      <div class="field">
                        <label>Key</label>
                        <input type="text" data-custom-placeholder-field="key" data-placeholder-id="${escapeHtml(entry.id)}" value="${escapeHtml(entry.key)}" />
                      </div>
                      <div class="field">
                        <label>Value</label>
                        <input type="text" data-custom-placeholder-field="value" data-placeholder-id="${escapeHtml(entry.id)}" value="${escapeHtml(entry.value)}" />
                      </div>
                    </div>
                    <div class="row-actions">
                      <button class="small-btn danger" data-action="remove-custom-placeholder" data-placeholder-id="${escapeHtml(entry.id)}">Remove</button>
                    </div>
                  </div>`
                  )
                  .join("")}
          </div>
        </section>

        <section class="card">
          <h3>AI Assistant</h3>
          <p class="helper">Use the new <strong>AI Assistant</strong> tab for prompt setup and section actions.</p>
          <p class="metric">Status: <strong>${escapeHtml(uiState.aiMessage || "Idle")}</strong></p>
        </section>

        <section class="card">
          <h3>Summary</h3>
          <p class="metric"><strong>${sectionCount}</strong> body sections</p>
          <p class="metric"><strong>${priceLines}</strong> price lines</p>
          <p class="metric"><strong>${formatCurrency(total)}</strong> total project costs (${escapeHtml(getVatSummaryLabel(quote.vatMode))})</p>
        </section>
      </div>
    </div>
  `;
}

function renderSectionItem(section, index) {
  const widthPercent = Math.min(Math.max(toNumber(section.imageWidthPercent || 65), 20), 100);
  const imagePreview = section.imageData
    ? `<img class="image-preview section-image-preview" src="${section.imageData}" alt="Section image ${index}" style="width:${widthPercent}%;" />`
    : "";

  const aiBusy = uiState.aiBusySectionId === section.id;

  return `
    <article class="item">
      <div class="item-head">
        <strong>Section ${index}</strong>
        <div class="row-actions">
          <button class="small-btn" data-action="ai-draft-section" data-section-id="${escapeHtml(section.id)}" ${aiBusy ? "disabled" : ""}>AI Draft</button>
          <button class="small-btn warn" data-action="ai-rewrite-section" data-section-id="${escapeHtml(section.id)}" ${aiBusy ? "disabled" : ""}>AI Rewrite</button>
          <button class="small-btn danger" data-action="remove-section" data-section-id="${escapeHtml(section.id)}">Remove</button>
        </div>
      </div>
      <div class="fields">
        <div class="field">
          <label>Heading</label>
          <input type="text" data-section-id="${escapeHtml(section.id)}" data-section-field="heading" value="${escapeHtml(section.heading)}" />
        </div>
        <div class="field">
          <label>Image Width (${Math.round(widthPercent)}%)</label>
          <input type="range" min="20" max="100" data-section-id="${escapeHtml(section.id)}" data-section-field="imageWidthPercent" value="${Number(widthPercent)}" />
        </div>
      </div>
      <div class="field">
        <div class="item-head field-head">
          <label>Body</label>
          <button
            class="small-btn"
            data-action="open-section-popout"
            data-section-id="${escapeHtml(section.id)}"
            data-section-field="body"
            data-text-label="Section ${index} Body"
          >
            Pop Out
          </button>
        </div>
        <textarea data-section-id="${escapeHtml(section.id)}" data-section-field="body">${escapeHtml(section.body)}</textarea>
      </div>
      <div class="field">
        <label>Import Body From Word (.doc/.docx)</label>
        <input
          type="file"
          accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          data-section-word="${escapeHtml(section.id)}"
        />
      </div>
      <div class="field">
        <label>Image</label>
        <input type="file" accept="image/*" data-section-image="${escapeHtml(section.id)}" />
      </div>
      ${imagePreview}
    </article>
  `;
}

function renderPriceItem(item, index) {
  const qty = toNumber(item.quantity);
  const unitPrice = toNumber(item.unitPrice);
  const lineTotal = qty * unitPrice;

  return `
    <article class="item">
      <div class="item-head">
        <strong>Line ${index}</strong>
        <button class="small-btn danger" data-action="remove-price" data-price-id="${escapeHtml(item.id)}">Remove</button>
      </div>
      <div class="fields">
        <div class="field">
          <label>Quantity</label>
          <input type="number" step="0.01" data-price-id="${escapeHtml(item.id)}" data-price-field="quantity" value="${escapeHtml(String(item.quantity ?? ""))}" />
        </div>
        <div class="field">
          <label>Unit Price</label>
          <input type="number" step="0.01" data-price-id="${escapeHtml(item.id)}" data-price-field="unitPrice" value="${escapeHtml(String(item.unitPrice ?? ""))}" />
        </div>
        <div class="field">
          <label>Line Total</label>
          <input type="text" value="${formatCurrency(lineTotal)}" disabled />
        </div>
      </div>
      <div class="field">
        <label>Description</label>
        <textarea data-price-id="${escapeHtml(item.id)}" data-price-field="description">${escapeHtml(item.description || "")}</textarea>
      </div>
    </article>
  `;
}

function renderAiComparison(currentText, suggestedText, options = {}) {
  const currentLabel = options.currentLabel || "Current text";
  const suggestedLabel = options.suggestedLabel || "AI suggestion";
  const safeCurrent = String(currentText || "").trim() || "(No current text)";
  const safeSuggested = String(suggestedText || "").trim() || "(No suggested text)";

  return `
    <div class="ai-compare">
      <div class="ai-compare-col">
        <p class="ai-compare-label">${escapeHtml(currentLabel)}</p>
        <div class="ai-compare-body">${escapeHtml(safeCurrent).replace(/\n/g, "<br>")}</div>
      </div>
      <div class="ai-compare-col ai-compare-col-suggested">
        <p class="ai-compare-label">${escapeHtml(suggestedLabel)}</p>
        <div class="ai-compare-body ai-compare-body-suggested">${escapeHtml(safeSuggested).replace(/\n/g, "<br>")}</div>
      </div>
    </div>
  `;
}

function renderAiView() {
  const sections = appState.activeQuote.sections || [];
  const currentModel = appState.settings.openaiModel || "gpt-4.1-mini";
  const modelValues = AI_MODEL_PRESETS.map((model) => model.value);
  const messages = Array.isArray(appState.settings.aiChatMessages) ? appState.settings.aiChatMessages : [];
  const selectedTargetSection = appState.settings.aiTargetSectionId || "";
  const review = normalizeAiReviewResult(appState.settings.aiReviewResult);
  const aiReviewBusy = uiState.aiReviewBusy === true;
  const hasSectionUpdates = Boolean(review && review.section_updates.length > 0);
  const hasTermsUpdate = Boolean(review && review.terms_update);
  const hasAssumptionUpdates = Boolean(review && review.assumptions_additions.length > 0);

  const modelOptionsHtml = [
    ...AI_MODEL_PRESETS.map((model) => {
      const selected = model.value === currentModel ? "selected" : "";
      return `<option value="${escapeHtml(model.value)}" ${selected}>${escapeHtml(model.label)}</option>`;
    }),
    !modelValues.includes(currentModel)
      ? `<option value="${escapeHtml(currentModel)}" selected>${escapeHtml(currentModel)} (custom)</option>`
      : "",
  ].join("");

  const recommendationsHtml =
    review && review.recommendations.length > 0
      ? `<ul>${review.recommendations.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`
      : `<div class="empty">No recommendations generated yet.</div>`;

  const pricingFeedbackHtml =
    review && review.pricing_feedback.length > 0
      ? `<ul>${review.pricing_feedback.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`
      : `<div class="empty">No pricing feedback generated yet.</div>`;

  const assumptionsHtml =
    review && review.assumptions_additions.length > 0
      ? `<ul>${review.assumptions_additions.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`
      : `<div class="empty">No assumption additions generated yet.</div>`;

  const sectionUpdatesHtml =
    review && review.section_updates.length > 0
      ? `<div class="section-list">
          ${review.section_updates
            .map((update, index) => {
              const heading = update.heading || update.section_id || `Update ${index + 1}`;
              const reasonHtml = update.reason ? `<p class="helper"><strong>Why:</strong> ${escapeHtml(update.reason)}</p>` : "";
              const currentSection = findSectionForReviewUpdate(update);
              const currentBody = currentSection ? currentSection.body : "";
              const comparisonHtml = renderAiComparison(currentBody, update.body, {
                currentLabel: currentSection ? "Current section text" : "Current text (new section will be created)",
                suggestedLabel: "AI suggested rewrite (preview in red)",
              });
              return `
                <article class="item">
                  <div class="item-head">
                    <strong>${escapeHtml(heading)}</strong>
                    <button class="small-btn success" data-action="ai-apply-review-section" data-review-index="${index}">Apply</button>
                  </div>
                  ${reasonHtml}
                  ${comparisonHtml}
                </article>
              `;
            })
            .join("")}
        </div>`
      : `<div class="empty">No section rewrites generated yet.</div>`;

  dom.aiView.innerHTML = `
    <div class="page-grid two-col">
      <section class="card">
        <h3>AI Controls</h3>
        <p class="helper">Select a model, write guidance, then run Review Quote for concrete recommendations and one-click updates.</p>
        <div class="fields">
          <div class="field">
            <label>Model Preset</label>
            <select data-ai-model-preset>
              ${modelOptionsHtml}
            </select>
          </div>
          <div class="field">
            <label>API Key (stored locally)</label>
            <input type="password" data-bind="settings.openaiApiKey" value="${escapeHtml(appState.settings.openaiApiKey || "")}" autocomplete="off" />
          </div>
        </div>
        <div class="fields">
          <div class="field">
            <label>Selected Model (editable)</label>
            <input type="text" data-bind="settings.openaiModel" value="${escapeHtml(currentModel)}" />
          </div>
          <div class="field">
            <label>Apply AI Answer To Section</label>
            <select data-bind="settings.aiTargetSectionId">
              <option value="">Choose section...</option>
              ${sections
                .map((section, index) => {
                  const selected = section.id === selectedTargetSection ? "selected" : "";
                  const label = `${index + 1}. ${section.heading || "Section"}`;
                  return `<option value="${escapeHtml(section.id)}" ${selected}>${escapeHtml(label)}</option>`;
                })
                .join("")}
            </select>
          </div>
        </div>
        <div class="field">
          <label>Prompt Guidance</label>
          <textarea data-bind="settings.aiPrompt">${escapeHtml(appState.settings.aiPrompt || "")}</textarea>
        </div>
        <p class="metric">Status: <strong>${escapeHtml(uiState.aiMessage || "Idle")}</strong></p>
        <div class="row-actions">
          <button class="small-btn success" data-action="ai-review-quote" ${aiReviewBusy ? "disabled" : ""}>${aiReviewBusy ? "Reviewing..." : "Review Quote"}</button>
          <button class="small-btn success" data-action="ai-apply-last-answer" ${aiReviewBusy ? "disabled" : ""}>Apply Last AI Answer To Section</button>
          <button class="small-btn" data-action="ai-apply-all-review-sections" ${hasSectionUpdates && !aiReviewBusy ? "" : "disabled"}>Apply All Section Updates</button>
          <button class="small-btn" data-action="ai-apply-review-terms" ${hasTermsUpdate && !aiReviewBusy ? "" : "disabled"}>Apply Terms Update</button>
          <button class="small-btn" data-action="ai-apply-review-assumptions" ${hasAssumptionUpdates && !aiReviewBusy ? "" : "disabled"}>Apply Assumptions Additions</button>
        </div>

        <div class="item" style="margin-top:12px;">
          <div class="item-head">
            <strong>Review Summary</strong>
          </div>
          ${review && review.summary
            ? `<p class="chat-body">${escapeHtml(review.summary).replace(/\n/g, "<br>")}</p>`
            : `<div class="empty">${aiReviewBusy ? "AI is reviewing your quote now..." : "Run Review Quote to generate a full quote assessment."}</div>`}
        </div>

        <div class="item" style="margin-top:10px;">
          <div class="item-head">
            <strong>Recommendations</strong>
          </div>
          ${recommendationsHtml}
        </div>

        <div class="item" style="margin-top:10px;">
          <div class="item-head">
            <strong>Section Rewrites</strong>
          </div>
          ${sectionUpdatesHtml}
        </div>

        <div class="item" style="margin-top:10px;">
          <div class="item-head">
            <strong>Pricing Feedback</strong>
          </div>
          ${pricingFeedbackHtml}
        </div>

        <div class="item" style="margin-top:10px;">
          <div class="item-head">
            <strong>Assumptions Additions</strong>
          </div>
          ${assumptionsHtml}
        </div>

        <div class="item" style="margin-top:10px;">
          <div class="item-head">
            <strong>Terms Update Draft</strong>
          </div>
          ${review && review.terms_update
            ? renderAiComparison(appState.activeQuote.termsText || getDefaultTermsText(appState.activeQuote.vatMode), review.terms_update, {
                currentLabel: "Current terms",
                suggestedLabel: "AI terms suggestion (preview in red)",
              })
            : `<div class="empty">No terms update generated yet.</div>`}
        </div>
      </section>

      <section class="card">
        <h3>AI Chat</h3>
        <p class="helper">Chat with AI like ChatGPT. Tip: send "review quote" to trigger a full structured quote review.</p>
        <div class="chat-thread" id="aiChatThread">
          ${messages.length === 0
            ? `<div class="empty">No messages yet. Ask AI to draft a section, rewrite terms, or improve tone.</div>`
            : messages.map((message) => renderAiChatMessage(message)).join("")}
        </div>
        <div class="field">
          <label>Message</label>
          <textarea id="aiChatInput" data-bind="settings.aiChatDraft" placeholder="Ask AI for quote content help...">${escapeHtml(appState.settings.aiChatDraft || "")}</textarea>
        </div>
        <div class="row-actions">
          <button class="small-btn success" data-action="ai-send-message" ${aiReviewBusy ? "disabled" : ""}>Send Message</button>
          <button class="small-btn" data-action="ai-clear-chat" ${aiReviewBusy ? "disabled" : ""}>Clear Chat</button>
        </div>
      </section>
    </div>
  `;

  const thread = dom.aiView.querySelector("#aiChatThread");
  if (thread) {
    thread.scrollTop = thread.scrollHeight;
  }
}

function renderAiChatMessage(message) {
  const role = String(message?.role || "assistant").toLowerCase();
  const safeRole = role === "user" ? "user" : "assistant";
  const label = safeRole === "user" ? "You" : "AI";
  const content = escapeHtml(String(message?.content || "")).replace(/\n/g, "<br>");
  const timestamp = formatChatTimestamp(message?.createdAt);

  return `
    <article class="chat-message ${safeRole}">
      <div class="chat-meta">
        <strong>${label}</strong>
        <span>${escapeHtml(timestamp)}</span>
      </div>
      <div class="chat-body">${content || "<em>(empty)</em>"}</div>
    </article>
  `;
}

function renderCrmView() {
  const companySearch = String(uiState.crmCompanySearch || "").trim().toLowerCase();
  const clientSearch = String(uiState.crmClientSearch || "").trim().toLowerCase();

  const companies = appState.crm.companies
    .map((company, index) => ({ company, index: index + 1 }))
    .filter(({ company, index }) =>
      crmEntityMatchesSearch(companySearch, [
        index,
        company.name,
        company.email,
        company.phone,
        company.website,
        company.address1,
        company.address2,
        company.city,
        company.state,
        company.postcode,
        company.country,
        company.notes,
      ])
    );

  const clients = appState.crm.clients
    .map((client, index) => ({ client, index: index + 1 }))
    .filter(({ client, index }) =>
      crmEntityMatchesSearch(clientSearch, [
        index,
        client.firstName,
        client.lastName,
        client.jobTitle,
        client.department,
        client.email,
        client.phone,
        client.mobile,
        client.companyName,
        client.address1,
        client.address2,
        client.city,
        client.state,
        client.postcode,
        client.country,
        client.notes,
      ])
    );

  dom.crmView.innerHTML = `
    <div class="page-grid two-col">
      <section class="card">
        <div class="item-head">
          <h3>Companies</h3>
          <button class="small-btn" data-action="add-company">Add company</button>
        </div>
        <p class="helper">Search, then edit in a popup form. List stays clean when saved.</p>
        <div class="inline-actions">
          <input
            type="search"
            placeholder="Search companies..."
            data-crm-search="company"
            value="${escapeHtml(uiState.crmCompanySearch || "")}"
          />
          <button class="small-btn" data-action="clear-company-search">Clear</button>
        </div>
        <p class="helper">${companies.length} of ${appState.crm.companies.length} shown.</p>
        <div class="crm-record-list">
          ${appState.crm.companies.length === 0
            ? `<div class="empty">No companies yet.</div>`
            : companies.length === 0
              ? `<div class="empty">No companies matched your search.</div>`
              : companies.map(({ company, index }) => renderCompanyListItem(company, index)).join("")}
        </div>
      </section>

      <section class="card">
        <div class="item-head">
          <h3>Clients</h3>
          <button class="small-btn" data-action="add-client">Add client</button>
        </div>
        <p class="helper">Store client contacts in popup forms and quickly find them later.</p>
        <div class="inline-actions">
          <input
            type="search"
            placeholder="Search clients..."
            data-crm-search="client"
            value="${escapeHtml(uiState.crmClientSearch || "")}"
          />
          <button class="small-btn" data-action="clear-client-search">Clear</button>
        </div>
        <p class="helper">${clients.length} of ${appState.crm.clients.length} shown.</p>
        <div class="crm-record-list">
          ${appState.crm.clients.length === 0
            ? `<div class="empty">No clients yet.</div>`
            : clients.length === 0
              ? `<div class="empty">No clients matched your search.</div>`
              : clients.map(({ client, index }) => renderClientListItem(client, index)).join("")}
        </div>
      </section>
    </div>
  `;
}

function crmEntityMatchesSearch(searchTerm, values) {
  if (!searchTerm) {
    return true;
  }
  return values.some((value) => String(value || "").toLowerCase().includes(searchTerm));
}

function renderCompanyListItem(company, index) {
  const title = String(company.name || "").trim() || `Company ${index}`;
  const contact = [company.email, company.phone].map((value) => String(value || "").trim()).filter(Boolean).join(" | ");
  const location = [company.city, company.state, company.country].map((value) => String(value || "").trim()).filter(Boolean).join(", ");
  const preview = [contact, location].filter(Boolean).join(" | ");

  return `
    <article class="crm-record-item">
      <div class="item-head">
        <div>
          <strong class="crm-record-title">${escapeHtml(title)}</strong>
          <p class="crm-record-meta">${escapeHtml(preview || "No contact details yet.")}</p>
        </div>
        <div class="row-actions">
          <button class="small-btn" data-action="edit-company" data-company-id="${escapeHtml(company.id)}">Edit</button>
          <button class="small-btn danger" data-action="remove-company" data-company-id="${escapeHtml(company.id)}">Remove</button>
        </div>
      </div>
    </article>
  `;
}

function renderClientListItem(client, index) {
  const fullName = [client.firstName, client.lastName].map((value) => String(value || "").trim()).filter(Boolean).join(" ");
  const title = fullName || `Client ${index}`;
  const contact = [client.email, client.phone || client.mobile].map((value) => String(value || "").trim()).filter(Boolean).join(" | ");
  const secondary = [client.companyName, client.jobTitle].map((value) => String(value || "").trim()).filter(Boolean).join(" | ");
  const preview = [secondary, contact].filter(Boolean).join(" | ");

  return `
    <article class="crm-record-item">
      <div class="item-head">
        <div>
          <strong class="crm-record-title">${escapeHtml(title)}</strong>
          <p class="crm-record-meta">${escapeHtml(preview || "No client details yet.")}</p>
        </div>
        <div class="row-actions">
          <button class="small-btn" data-action="edit-client" data-client-id="${escapeHtml(client.id)}">Edit</button>
          <button class="small-btn danger" data-action="remove-client" data-client-id="${escapeHtml(client.id)}">Remove</button>
        </div>
      </div>
    </article>
  `;
}

function openCrmEntityModal(entityType, entityId) {
  const isCompany = entityType === "company";
  const collection = isCompany ? appState.crm.companies : appState.crm.clients;
  const emptyEntity = isCompany ? createEmptyCompany() : createEmptyClient();
  const existing = entityId ? collection.find((entry) => entry.id === entityId) : null;

  if (entityId && !existing) {
    showToast(`${isCompany ? "Company" : "Client"} not found.`, true);
    return;
  }

  uiState.modal = {
    type: entityType,
    mode: existing ? "edit" : "create",
    entityId: existing ? existing.id : emptyEntity.id,
    draft: deepClone(existing || emptyEntity),
  };
  renderModalLayer();
}

function openTextEditorModal(field, label) {
  uiState.modal = {
    type: "text",
    mode: "edit",
    field,
    label,
    draft: {
      value: String(appState.activeQuote[field] || ""),
    },
  };
  renderModalLayer();
}

function openSectionFieldModal(sectionId, field, label) {
  const section = appState.activeQuote.sections.find((entry) => entry.id === sectionId);
  if (!section) {
    showToast("Section not found.", true);
    return;
  }

  uiState.modal = {
    type: "section-field",
    mode: "edit",
    sectionId,
    field,
    label,
    draft: {
      value: String(section[field] || ""),
    },
  };
  renderModalLayer();
}

function openTextBlockFieldModal(blockId, field, label) {
  const block = appState.textBlocks.find((entry) => entry.id === blockId);
  if (!block) {
    showToast("Text block not found.", true);
    return;
  }

  uiState.modal = {
    type: "text-block-field",
    mode: "edit",
    blockId,
    field,
    label,
    draft: {
      value: String(block[field] || ""),
    },
  };
  renderModalLayer();
}

function closeModal() {
  if (!uiState.modal) {
    return;
  }
  uiState.modal = null;
  renderModalLayer();
}

function saveActiveModal() {
  const modal = uiState.modal;
  if (!modal) {
    return;
  }

  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement && activeElement.matches("[data-modal-field]") && modal.draft) {
    const field = String(activeElement.dataset.modalField || "").trim();
    if (field) {
      modal.draft[field] = activeElement.value;
    }
  }

  if (modal.type === "company") {
    const draft = { ...createEmptyCompany(), ...(modal.draft || {}) };
    draft.id = draft.id || uid("company");
    if (!String(draft.name || "").trim()) {
      draft.name = "Unnamed company";
    }

    if (modal.mode === "edit") {
      const index = appState.crm.companies.findIndex((entry) => entry.id === modal.entityId);
      if (index >= 0) {
        appState.crm.companies[index] = draft;
      } else {
        appState.crm.companies.push(draft);
      }
    } else {
      appState.crm.companies.push(draft);
    }

    uiState.modal = null;
    touchState();
    showToast("Company saved.");
    return;
  }

  if (modal.type === "client") {
    const draft = { ...createEmptyClient(), ...(modal.draft || {}) };
    draft.id = draft.id || uid("client");
    if (!String(draft.firstName || "").trim() && !String(draft.lastName || "").trim()) {
      draft.firstName = "Unnamed";
      draft.lastName = "Client";
    }

    if (modal.mode === "edit") {
      const index = appState.crm.clients.findIndex((entry) => entry.id === modal.entityId);
      if (index >= 0) {
        appState.crm.clients[index] = draft;
      } else {
        appState.crm.clients.push(draft);
      }
    } else {
      appState.crm.clients.push(draft);
    }

    uiState.modal = null;
    touchState();
    showToast("Client saved.");
    return;
  }

  if (modal.type === "text") {
    const field = String(modal.field || "").trim();
    if (!field) {
      showToast("Unable to save text editor changes.", true);
      return;
    }
    appState.activeQuote[field] = String(modal.draft?.value || "");
    uiState.modal = null;
    touchState();
    showToast("Text updated.");
    return;
  }

  if (modal.type === "section-field") {
    const section = appState.activeQuote.sections.find((entry) => entry.id === modal.sectionId);
    const field = String(modal.field || "").trim();
    if (!section || !field) {
      showToast("Section no longer exists.", true);
      return;
    }
    section[field] = String(modal.draft?.value || "");
    uiState.modal = null;
    touchState();
    showToast("Section text updated.");
    return;
  }

  if (modal.type === "text-block-field") {
    const block = appState.textBlocks.find((entry) => entry.id === modal.blockId);
    const field = String(modal.field || "").trim();
    if (!block || !field) {
      showToast("Text block no longer exists.", true);
      return;
    }
    block[field] = String(modal.draft?.value || "");
    uiState.modal = null;
    touchState();
    showToast("Text block updated.");
  }
}

function renderModalLayer() {
  if (!dom.modalRoot) {
    return;
  }

  const modal = uiState.modal;
  if (!modal) {
    dom.modalRoot.classList.remove("active");
    dom.modalRoot.innerHTML = "";
    return;
  }

  const title = modal.type === "company"
    ? `${modal.mode === "create" ? "Add" : "Edit"} Company`
    : modal.type === "client"
      ? `${modal.mode === "create" ? "Add" : "Edit"} Client`
      : modal.label || "Text Editor";

  dom.modalRoot.classList.add("active");
  dom.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-action="modal-close"></div>
    <section class="modal-card" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        <button class="small-btn" data-action="modal-close">Close</button>
      </div>
      <div class="modal-body">
        ${renderModalBody(modal)}
      </div>
      <div class="modal-actions">
        <button class="small-btn" data-action="modal-cancel">Cancel</button>
        <button class="small-btn success" data-action="modal-save">Save</button>
      </div>
    </section>
  `;
}

function renderModalBody(modal) {
  if (modal.type === "company") {
    const draft = modal.draft || {};
    return `
      <div class="fields">
        <div class="field"><label>Name</label><input type="text" data-modal-field="name" value="${escapeHtml(draft.name || "")}" /></div>
        <div class="field"><label>Email</label><input type="text" data-modal-field="email" value="${escapeHtml(draft.email || "")}" /></div>
        <div class="field"><label>Phone</label><input type="text" data-modal-field="phone" value="${escapeHtml(draft.phone || "")}" /></div>
        <div class="field"><label>Website</label><input type="text" data-modal-field="website" value="${escapeHtml(draft.website || "")}" /></div>
        <div class="field"><label>Address 1</label><input type="text" data-modal-field="address1" value="${escapeHtml(draft.address1 || "")}" /></div>
        <div class="field"><label>Address 2</label><input type="text" data-modal-field="address2" value="${escapeHtml(draft.address2 || "")}" /></div>
        <div class="field"><label>City</label><input type="text" data-modal-field="city" value="${escapeHtml(draft.city || "")}" /></div>
        <div class="field"><label>State/County</label><input type="text" data-modal-field="state" value="${escapeHtml(draft.state || "")}" /></div>
        <div class="field"><label>Postcode</label><input type="text" data-modal-field="postcode" value="${escapeHtml(draft.postcode || "")}" /></div>
        <div class="field"><label>Country</label><input type="text" data-modal-field="country" value="${escapeHtml(draft.country || "")}" /></div>
      </div>
      <div class="field">
        <label>Notes</label>
        <textarea data-modal-field="notes">${escapeHtml(draft.notes || "")}</textarea>
      </div>
    `;
  }

  if (modal.type === "client") {
    const draft = modal.draft || {};
    return `
      <div class="fields">
        <div class="field"><label>First Name</label><input type="text" data-modal-field="firstName" value="${escapeHtml(draft.firstName || "")}" /></div>
        <div class="field"><label>Last Name</label><input type="text" data-modal-field="lastName" value="${escapeHtml(draft.lastName || "")}" /></div>
        <div class="field"><label>Job Title</label><input type="text" data-modal-field="jobTitle" value="${escapeHtml(draft.jobTitle || "")}" /></div>
        <div class="field"><label>Department</label><input type="text" data-modal-field="department" value="${escapeHtml(draft.department || "")}" /></div>
        <div class="field"><label>Email</label><input type="text" data-modal-field="email" value="${escapeHtml(draft.email || "")}" /></div>
        <div class="field"><label>Phone</label><input type="text" data-modal-field="phone" value="${escapeHtml(draft.phone || "")}" /></div>
        <div class="field"><label>Mobile</label><input type="text" data-modal-field="mobile" value="${escapeHtml(draft.mobile || "")}" /></div>
        <div class="field"><label>Company Name</label><input type="text" data-modal-field="companyName" value="${escapeHtml(draft.companyName || "")}" /></div>
        <div class="field"><label>Address 1</label><input type="text" data-modal-field="address1" value="${escapeHtml(draft.address1 || "")}" /></div>
        <div class="field"><label>Address 2</label><input type="text" data-modal-field="address2" value="${escapeHtml(draft.address2 || "")}" /></div>
        <div class="field"><label>City</label><input type="text" data-modal-field="city" value="${escapeHtml(draft.city || "")}" /></div>
        <div class="field"><label>State/County</label><input type="text" data-modal-field="state" value="${escapeHtml(draft.state || "")}" /></div>
        <div class="field"><label>Postcode</label><input type="text" data-modal-field="postcode" value="${escapeHtml(draft.postcode || "")}" /></div>
        <div class="field"><label>Country</label><input type="text" data-modal-field="country" value="${escapeHtml(draft.country || "")}" /></div>
      </div>
      <div class="field">
        <label>Notes</label>
        <textarea data-modal-field="notes">${escapeHtml(draft.notes || "")}</textarea>
      </div>
    `;
  }

  if (modal.type === "text" || modal.type === "section-field" || modal.type === "text-block-field") {
    return `
      <div class="field">
        <label>${escapeHtml(modal.label || "Text")}</label>
        <textarea class="modal-textarea-large" data-modal-field="value">${escapeHtml(modal.draft?.value || "")}</textarea>
        <p class="helper">Click Save or use Ctrl/Cmd + Enter.</p>
      </div>
    `;
  }

  return `<div class="empty">No editor available for this record.</div>`;
}

function renderTemplatesView() {
  dom.templatesView.innerHTML = `
    <div class="page-grid two-col">
      <section class="card">
        <div class="item-head">
          <h3>Text Blocks</h3>
          <button class="small-btn" data-action="add-text-block">Add text block</button>
        </div>
        <p class="helper">Reusable section text for pressure tests, laser marking, documentation, and more.</p>
        <div class="item">
          <p class="helper">Import text directly from Word documents.</p>
          <div class="two-stack">
            <div class="field">
              <label>Import as text block</label>
              <input
                type="file"
                accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                data-word-upload-target="text-block"
              />
            </div>
            <div class="field">
              <label>Import as quote section</label>
              <input
                type="file"
                accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                data-word-upload-target="section"
              />
            </div>
          </div>
        </div>
        <div class="template-list">
          ${appState.textBlocks.length === 0
            ? `<div class="empty">No text blocks defined.</div>`
            : appState.textBlocks.map((block, index) => renderTextBlock(block, index + 1)).join("")}
        </div>
      </section>

      <section class="card">
        <h3>Quote Templates</h3>
        <p class="helper">Save the full current quote as a reusable template. Templates also appear in the sidebar.</p>
        <div class="inline-actions">
          <input type="text" data-bind="settings.newTemplateName" placeholder="Template name" value="${escapeHtml(appState.settings.newTemplateName || "")}" />
          <button class="small-btn success" data-action="save-template">Save current quote</button>
        </div>

        <div class="template-list">
          ${appState.quoteTemplates.length === 0
            ? `<div class="empty">No quote templates yet.</div>`
            : appState.quoteTemplates
                .map(
                  (template) => `
                <article class="item">
                  <div class="item-head">
                    <strong>${escapeHtml(template.name)}</strong>
                    <div class="row-actions">
                      <button class="small-btn" data-action="load-template" data-template-id="${escapeHtml(template.id)}">Load</button>
                      <button class="small-btn danger" data-action="remove-template" data-template-id="${escapeHtml(template.id)}">Delete</button>
                    </div>
                  </div>
                </article>`
                )
                .join("")}
        </div>
      </section>
    </div>
  `;
}

function renderTextBlock(block, index) {
  return `
    <article class="item">
      <div class="item-head">
        <strong>Block ${index}</strong>
        <div class="row-actions">
          <button class="small-btn success" data-action="insert-block" data-block-id="${escapeHtml(block.id)}">Insert</button>
          <button class="small-btn danger" data-action="remove-text-block" data-block-id="${escapeHtml(block.id)}">Remove</button>
        </div>
      </div>
      <div class="fields">
        <div class="field">
          <label>Name</label>
          <input type="text" data-block-id="${escapeHtml(block.id)}" data-block-field="name" value="${escapeHtml(block.name)}" />
        </div>
        <div class="field">
          <label>Category</label>
          <input type="text" data-block-id="${escapeHtml(block.id)}" data-block-field="category" value="${escapeHtml(block.category)}" />
        </div>
        <div class="field">
          <label>Heading</label>
          <input type="text" data-block-id="${escapeHtml(block.id)}" data-block-field="heading" value="${escapeHtml(block.heading)}" />
        </div>
      </div>
      <div class="field">
        <div class="item-head field-head">
          <label>Body</label>
          <button
            class="small-btn"
            data-action="open-block-popout"
            data-block-id="${escapeHtml(block.id)}"
            data-block-field="body"
            data-text-label="${escapeHtml(block.name || `Block ${index}`)} Body"
          >
            Pop Out
          </button>
        </div>
        <textarea data-block-id="${escapeHtml(block.id)}" data-block-field="body">${escapeHtml(block.body)}</textarea>
      </div>
    </article>
  `;
}

function renderSettingsView() {
  const placeholderSuggestions = [
    "[Client]",
    "[Client Company]",
    "[Company]",
    "[Sender Company]",
    "[Address]",
    "[Quote No]",
    "[Component]",
    "[Reference]",
    "[Project]",
    "[Date]",
    "[Prepared By]",
    "[Prepared By Email]",
    "[Prepared By Phone]",
  ];

  dom.settingsView.innerHTML = `
    <div class="page-grid two-col">
      <section class="card">
        <h3>OpenAI Integration</h3>
        <p class="helper">Your API key is stored in your local app state so you can draft and rewrite quote sections.</p>
        <div class="fields">
          <div class="field">
            <label>OpenAI API Key</label>
            <input type="password" data-bind="settings.openaiApiKey" value="${escapeHtml(appState.settings.openaiApiKey || "")}" autocomplete="off" />
          </div>
          <div class="field">
            <label>Model</label>
            <input type="text" data-bind="settings.openaiModel" value="${escapeHtml(appState.settings.openaiModel || "gpt-4.1-mini")}" />
          </div>
        </div>

        <h3>Default Sender Details</h3>
        <div class="fields">
          <div class="field">
            <label>Prepared By</label>
            <input type="text" data-bind="settings.defaultPreparedBy" value="${escapeHtml(appState.settings.defaultPreparedBy || "")}" />
          </div>
          <div class="field">
            <label>Prepared By Email</label>
            <input type="text" data-bind="settings.defaultPreparedByEmail" value="${escapeHtml(appState.settings.defaultPreparedByEmail || "")}" />
          </div>
          <div class="field">
            <label>Prepared By Phone</label>
            <input type="text" data-bind="settings.defaultPreparedByPhone" value="${escapeHtml(appState.settings.defaultPreparedByPhone || "")}" />
          </div>
          <div class="field">
            <label>Default Sender Company</label>
            <input type="text" data-bind="settings.defaultCompanyName" value="${escapeHtml(appState.settings.defaultCompanyName || "")}" />
          </div>
        </div>
      </section>

      <section class="card">
        <h3>Data Management</h3>
        <p class="helper">Export or import all CRM, template, and quote data as a local JSON file.</p>
        <div class="inline-actions">
          <button class="small-btn" data-action="export-json">Export data JSON</button>
          <button class="small-btn" data-action="import-json">Import data JSON</button>
          <input id="importStateInput" type="file" accept="application/json" style="display:none" />
        </div>

        <h3>Suggested Placeholders</h3>
        <p class="helper">You can use these in text blocks and quote body text.</p>
        <div class="item">
          ${placeholderSuggestions.map((placeholder) => `<code>${escapeHtml(placeholder)}</code>`).join(" ")}
        </div>
      </section>
    </div>
  `;
}

function renderSidebarTemplatePicker() {
  const selectedId = appState.settings.sidebarTemplateId || "";
  dom.sidebarTemplateSelect.innerHTML = `
    <option value="">Choose template...</option>
    ${appState.quoteTemplates
      .map(
        (template) => `<option value="${escapeHtml(template.id)}" ${template.id === selectedId ? "selected" : ""}>${escapeHtml(template.name)}</option>`
      )
      .join("")}
  `;
}

function buildExportQuote() {
  const quote = deepClone(appState.activeQuote);
  const placeholders = buildPlaceholderMap(appState.activeQuote);

  quote.placeholderMap = placeholders;
  quote.clientName = placeholders.Client || "";
  quote.companyName = placeholders.Company || "";
  quote.senderCompanyName = placeholders["Sender Company"] || "";
  quote.address = placeholders.Address || "";
  quote.preparedBy = placeholders["Prepared By"] || "";
  quote.preparedByEmail = placeholders["Prepared By Email"] || "";
  quote.preparedByPhone = placeholders["Prepared By Phone"] || "";
  if (Array.isArray(quote.sections) && quote.sections.length > 0) {
    quote.sections = quote.sections.filter((section) => !isDuplicateHeaderSection(section, quote));
  }

  return quote;
}

function normalizeTextForComparison(text) {
  return String(text || "")
    .replace(/\u2028|\u2029/g, "\n")
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isDuplicateHeaderSection(section, quote) {
  if (!quote.includeHeaderPage || !String(quote.headerPageText || "").trim()) {
    return false;
  }
  if (!section || typeof section !== "object") {
    return false;
  }

  const heading = normalizeTextForComparison(section.heading || "");
  const body = normalizeTextForComparison(section.body || "");
  const headerBody = normalizeTextForComparison(quote.headerPageText || "");

  if (!body) {
    return false;
  }
  if (headerBody && body === headerBody) {
    return true;
  }
  if (heading === "header text" || heading === "header page text" || heading === "cover letter") {
    return body.includes("quotation no") || body.includes("yours sincerely");
  }

  return false;
}

function buildPlaceholderMap(quote) {
  const selectedCompany = appState.crm.companies.find((company) => company.id === quote.companyId);
  const selectedClient = appState.crm.clients.find((client) => client.id === quote.clientId);

  const clientName =
    quote.manualClientName ||
    [selectedClient?.firstName, selectedClient?.lastName].filter(Boolean).join(" ") ||
    "";

  const clientCompanyName = quote.manualCompanyName || selectedCompany?.name || selectedClient?.companyName || "";

  const address = quote.manualAddress || composeAddress(selectedClient || selectedCompany || {});

  const preparedBy = quote.preparedBy || appState.settings.defaultPreparedBy || "";
  const preparedByEmail = quote.preparedByEmail || appState.settings.defaultPreparedByEmail || "";
  const preparedByPhone = quote.preparedByPhone || appState.settings.defaultPreparedByPhone || "";
  let senderCompanyName = quote.senderCompanyName || appState.settings.defaultCompanyName || "";

  if (String(preparedBy || "").trim().toLowerCase().includes("mark fisher")) {
    senderCompanyName = MARK_FISHER_COMPANY_NAME;
  }
  if (!senderCompanyName) {
    senderCompanyName = clientCompanyName;
  }

  const map = {
    Client: clientName,
    Company: clientCompanyName,
    "Client Company": clientCompanyName,
    "Sender Company": senderCompanyName,
    Address: address,
    "Quote No": quote.quoteNo || "",
    Component: quote.component || "",
    Reference: quote.reference || quote.component || "",
    Project: quote.project || "",
    Date: formatDisplayDate(quote.quoteDate),
    "Prepared By": preparedBy,
    "Prepared By Email": preparedByEmail,
    "Prepared By Phone": preparedByPhone,
  };

  for (const pair of quote.customPlaceholders) {
    if (!pair || !pair.key) {
      continue;
    }
    map[pair.key] = pair.value || "";
  }

  return map;
}

function buildPrintableHtml(quote) {
  const placeholders = quote.placeholderMap || buildPlaceholderMap(quote);
  const sections = quote.sections || [];
  const priceItems = quote.priceItems || [];
  const vatLabel = getVatSummaryLabel(quote.vatMode);
  const preparedBy = placeholders["Prepared By"] || "";
  const clientCompany = placeholders["Client Company"] || placeholders.Company || "";
  const senderCompany = placeholders["Sender Company"] || placeholders.Company || "";
  const logoData = quote.companyLogoData || "";
  const logoWidthPercent = Math.min(Math.max(toNumber(quote.companyLogoWidthPercent || 28), 10), 70);
  const headerLogoHtml = logoData ? `<p><img class="brand-logo" src="${logoData}" alt="Company logo" style="width:${logoWidthPercent}%;" /></p>` : "";
  const coverLogoHtml = !quote.includeHeaderPage && logoData
    ? `<p><img class="cover-logo" src="${logoData}" alt="Company logo" style="width:${logoWidthPercent}%;" /></p>`
    : "";

  const termsText = replacePlaceholders(quote.termsText || getDefaultTermsText(quote.vatMode), placeholders);
  const customHeaderPageText = String(quote.headerPageText || "").replace(/\u2028|\u2029/g, "\n").trim();
  const autoHeaderText = replacePlaceholders(quote.introText || "", placeholders);
  const renderedCustomHeaderText = replacePlaceholders(customHeaderPageText, placeholders);
  const renderGeneratedHeader = customHeaderPageText.length === 0;

  const total = computeGrandTotal(priceItems);

  return `
    <!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>Quotation ${escapeHtml(quote.quoteNo || "")}</title>
        <style>
          body { font-family: Arial, sans-serif; color: #18263c; margin: 28px; }
          h1, h2, h3 { margin: 0 0 10px; }
          h1 { font-size: 28px; text-align: center; margin-top: 32px; }
          h2 { font-size: 21px; margin-top: 26px; border-bottom: 1px solid #d5deee; padding-bottom: 6px; }
          p { margin: 0 0 8px; line-height: 1.45; }
          .muted { color: #4f607e; }
          .page-break { page-break-before: always; }
          .cover { text-align: center; margin-top: 120px; }
          .price-table { width: 100%; border-collapse: collapse; margin-top: 12px; }
          .price-table th, .price-table td { border: 1px solid #cad5eb; padding: 8px; text-align: left; }
          .price-table th { background: #eef3fc; }
          .total { text-align: right; margin-top: 12px; font-weight: bold; }
          .section-image { max-width: 100%; margin: 10px auto 0; border: 1px solid #d5deee; display: block; height: auto; }
          .brand-logo { display:block; margin: 0 0 14px auto; max-width: 100%; height: auto; }
          .cover-logo { display:block; margin: 0 auto 20px; max-width: 100%; height: auto; }
          @media print { body { margin: 0.45in; } }
        </style>
      </head>
      <body>
        ${quote.includeHeaderPage
          ? `
            ${headerLogoHtml}
            ${
              renderGeneratedHeader
                ? `
                  <p>${escapeHtml(replacePlaceholders("[Client]", placeholders))}</p>
                  <p>${escapeHtml(clientCompany)}</p>
                  <p>${escapeHtml(replacePlaceholders("[Address]", placeholders)).replace(/\n/g, "<br>")}</p>
                  <p>${escapeHtml(formatDisplayDate(quote.quoteDate))}</p>
                  <p><strong>Reference:</strong> ${escapeHtml(replacePlaceholders("[Reference]", placeholders))}</p>
                  <p>${escapeHtml(autoHeaderText).replace(/\n/g, "<br>")}</p>
                `
                : `<p>${escapeHtml(renderedCustomHeaderText).replace(/\n/g, "<br>")}</p>`
            }
            <div class="page-break"></div>
          `
          : ""}

        <div class="cover">
          ${coverLogoHtml}
          <h1>QUOTATION</h1>
          <p>No. ${escapeHtml(replacePlaceholders("[Quote No]", placeholders))}</p>
          <p>${escapeHtml(replacePlaceholders("[Component]", placeholders))}</p>
          <p>${escapeHtml(clientCompany)}</p>
        </div>

        <div class="page-break"></div>
        <h2>Contents</h2>
        <p class="muted">Preview only: this contents list is static. DOCX export includes an updateable Word TOC field.</p>
        <ul>
          ${sections.map((section) => `<li>${escapeHtml(replacePlaceholders(section.heading || "Section", placeholders))}</li>`).join("")}
          <li>Prices</li>
          <li>Terms and Conditions</li>
        </ul>

        <div class="page-break"></div>

        ${sections
          .map(
            (section) => `
            <h2>${escapeHtml(replacePlaceholders(section.heading || "Section", placeholders))}</h2>
            <p>${escapeHtml(replacePlaceholders(section.body || "", placeholders)).replace(/\n/g, "<br>")}</p>
            ${
              section.imageData
                ? (() => {
                    const sectionImageWidth = Math.min(Math.max(toNumber(section.imageWidthPercent || 65), 20), 100);
                    return `<img class="section-image" src="${section.imageData}" alt="Section image" style="width:${sectionImageWidth}%;" />`;
                  })()
                : ""
            }
          `
          )
          .join("")}

        <h2>Prices</h2>
        <table class="price-table">
          <thead>
            <tr>
              <th>Qty</th>
              <th>Description</th>
              <th>Unit Price</th>
              <th>Line Total</th>
            </tr>
          </thead>
          <tbody>
            ${priceItems
              .map((item) => {
                const qty = toNumber(item.quantity);
                const unit = toNumber(item.unitPrice);
                return `<tr>
                  <td>${escapeHtml(String(item.quantity || ""))}</td>
                  <td>${escapeHtml(replacePlaceholders(item.description || "", placeholders))}</td>
                  <td>${escapeHtml(formatCurrency(unit))}</td>
                  <td>${escapeHtml(formatCurrency(qty * unit))}</td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
        <p class="total">TOTAL PROJECT COSTS (${escapeHtml(vatLabel)}): ${escapeHtml(formatCurrency(total))}</p>

        <div class="page-break"></div>
        <h2>Terms and Conditions</h2>
        <p>${escapeHtml(termsText).replace(/\n/g, "<br>")}</p>

        ${quote.assumptions && quote.assumptions.length > 0
          ? `<h3>Conditions</h3>
             <ul>${quote.assumptions.map((line) => `<li>${escapeHtml(replacePlaceholders(line, placeholders))}</li>`).join("")}</ul>`
          : ""}

        <p style="margin-top:20px; margin-bottom:4px;">Yours sincerely,</p>
        <p style="margin:0 0 12px;">${escapeHtml(preparedBy)}</p>
        <p style="margin:0;">${escapeHtml(senderCompany)}</p>
      </body>
    </html>
  `;
}

function replacePlaceholders(text, placeholders) {
  if (!text) {
    return "";
  }

  return String(text).replace(/\[([^\]]+)\]/g, (match, token) => {
    const key = token.trim();
    const value = placeholders[key];
    return value == null || value === "" ? match : String(value);
  });
}

function composeAddress(row) {
  const parts = [row.address1, row.address2, row.city, row.state, row.postcode, row.country]
    .map((part) => (part || "").trim())
    .filter(Boolean);
  return parts.join("\n");
}

function computeGrandTotal(items) {
  return items.reduce((sum, item) => sum + toNumber(item.quantity) * toNumber(item.unitPrice), 0);
}

function formatCurrency(value) {
  const number = toNumber(value);
  return `£${number.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getVatSummaryLabel(vatMode) {
  return vatMode === "plus" ? "Plus VAT" : "Exclusive of VAT";
}

function getDefaultTermsText(vatMode) {
  const priceLine = vatMode === "plus" ? "Prices: Plus VAT - ex works" : "Prices: Exclusive of VAT - ex works";
  return [
    "Validity: 60 days from date of issue",
    priceLine,
    "Delivery: 18 working weeks from receipt of stage payment",
    "Payment: 50% on receipt of order, 40% on pass-off at our works, balance 10% in 30 days",
  ].join("\n");
}

function toNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const clean = String(value || "")
    .replace(/,/g, "")
    .replace(/£/g, "")
    .trim();
  const parsed = Number(clean);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDisplayDate(isoDate) {
  if (!isoDate) {
    return new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
  }

  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return isoDate;
  }

  return parsed.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatChatTimestamp(raw) {
  if (!raw) {
    return "";
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }
  return parsed.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function createDefaultState() {
  return {
    settings: {
      openaiApiKey: "",
      openaiModel: "gpt-4.1-mini",
      aiPrompt: DEFAULT_AI_GUIDANCE,
      aiChatDraft: "",
      aiChatMessages: [],
      aiReviewResult: null,
      aiTargetSectionId: "",
      defaultPreparedBy: "",
      defaultPreparedByEmail: "",
      defaultPreparedByPhone: "",
      defaultCompanyName: "",
      newTemplateName: "",
      sidebarTemplateId: "",
    },
    crm: {
      companies: [],
      clients: [],
    },
    textBlocks: [
      {
        id: uid("txt"),
        name: "Pressure Test Proposal",
        category: "pressure-test",
        heading: "PROPOSAL",
        body: "To design and manufacture a pressure test system to test your [Component]. This system will be based on our standard FLS3000 unit and dedicated fixture tooling.",
      },
      {
        id: uid("txt"),
        name: "Laser Marking",
        category: "laser-marking",
        heading: "LASER MARKING",
        body: "The system includes integrated laser marking with recipe control and traceability for each [Component].",
      },
      {
        id: uid("txt"),
        name: "Documentation",
        category: "documentation",
        heading: "DOCUMENTATION",
        body: "This system is supplied with a PDF manual including operating instructions, circuit diagrams, component drawings, and calibration procedure.",
      },
    ],
    quoteTemplates: [],
    activeQuote: createEmptyQuote({}),
  };
}

function createEmptyQuote(settings) {
  return {
    id: uid("quote"),
    quoteName: "New quotation",
    includeHeaderPage: true,
    quoteNo: "",
    quoteDate: "",
    reference: "",
    component: "",
    project: "",
    clientId: "",
    companyId: "",
    manualClientName: "",
    manualCompanyName: "",
    senderCompanyName: settings.defaultCompanyName || "",
    manualAddress: "",
    preparedBy: settings.defaultPreparedBy || "",
    preparedByEmail: settings.defaultPreparedByEmail || "",
    preparedByPhone: settings.defaultPreparedByPhone || "",
    vatMode: "exclusive",
    headerPageText: "",
    coverNote: "",
    companyLogoData: "",
    companyLogoWidthPercent: 28,
    introText:
      "Following your recent enquiry I am pleased to supply our Quotation No. [Quote No] for the design and manufacture of a stand-alone pressure test system to test your [Component].",
    sections: [createEmptySection()],
    priceItems: [createEmptyPriceItem()],
    optionalExtrasText: "",
    termsText: getDefaultTermsText("exclusive"),
    assumptions: [],
    footerNote: "I trust that the enclosed information meets with your approval. Please contact us for any further assistance.",
    customPlaceholders: [],
  };
}

function createEmptySection() {
  return {
    id: uid("sec"),
    heading: "TECHNICAL DETAILS",
    body: "",
    imageData: "",
    imageWidthPercent: 65,
  };
}

function createEmptyPriceItem() {
  return {
    id: uid("price"),
    quantity: 1,
    description: "",
    unitPrice: 0,
  };
}

function createEmptyCustomPlaceholder() {
  return {
    id: uid("ph"),
    key: "",
    value: "",
  };
}

function createEmptyCompany() {
  return {
    id: uid("company"),
    name: "",
    email: "",
    phone: "",
    website: "",
    address1: "",
    address2: "",
    city: "",
    state: "",
    postcode: "",
    country: "",
    notes: "",
  };
}

function createEmptyClient() {
  return {
    id: uid("client"),
    firstName: "",
    lastName: "",
    jobTitle: "",
    department: "",
    email: "",
    phone: "",
    mobile: "",
    companyName: "",
    address1: "",
    address2: "",
    city: "",
    state: "",
    postcode: "",
    country: "",
    notes: "",
  };
}

function createEmptyTextBlock() {
  return {
    id: uid("txt"),
    name: "New block",
    category: "general",
    heading: "NEW SECTION",
    body: "",
  };
}

function normalizeState(raw) {
  const base = createDefaultState();
  const merged = deepMerge(base, raw || {});

  merged.crm.companies = Array.isArray(merged.crm.companies)
    ? merged.crm.companies.map((company) => ({ ...createEmptyCompany(), ...company, id: company.id || uid("company") }))
    : [];

  merged.crm.clients = Array.isArray(merged.crm.clients)
    ? merged.crm.clients.map((client) => ({ ...createEmptyClient(), ...client, id: client.id || uid("client") }))
    : [];

  merged.textBlocks = Array.isArray(merged.textBlocks)
    ? merged.textBlocks.map((block) => ({ ...createEmptyTextBlock(), ...block, id: block.id || uid("txt") }))
    : [];

  merged.quoteTemplates = Array.isArray(merged.quoteTemplates)
    ? merged.quoteTemplates
        .map((template) => {
          if (!template || typeof template !== "object") {
            return null;
          }
          return {
            id: template.id || uid("tpl"),
            name: template.name || "Unnamed template",
            quote: normalizeQuote(template.quote || createEmptyQuote(merged.settings), merged.settings),
          };
        })
        .filter(Boolean)
    : [];

  merged.settings.aiChatMessages = Array.isArray(merged.settings.aiChatMessages)
    ? merged.settings.aiChatMessages
        .map((message) => {
          if (!message || typeof message !== "object") {
            return null;
          }
          const role = String(message.role || "").toLowerCase();
          const safeRole = role === "user" ? "user" : "assistant";
          const content = String(message.content || "").trim();
          if (!content) {
            return null;
          }
          return {
            role: safeRole,
            content,
            createdAt: message.createdAt || new Date().toISOString(),
          };
        })
        .filter(Boolean)
    : [];
  merged.settings.aiChatDraft = String(merged.settings.aiChatDraft || "");
  merged.settings.aiPrompt = String(merged.settings.aiPrompt || "").trim() || DEFAULT_AI_GUIDANCE;
  merged.settings.aiTargetSectionId = String(merged.settings.aiTargetSectionId || "");
  merged.settings.aiReviewResult = normalizeAiReviewResult(merged.settings.aiReviewResult);

  merged.activeQuote = normalizeQuote(merged.activeQuote || createEmptyQuote(merged.settings), merged.settings);
  return merged;
}

function normalizeQuote(rawQuote, settings) {
  const quote = { ...createEmptyQuote(settings), ...(rawQuote || {}) };
  quote.id = quote.id || uid("quote");
  quote.sections = Array.isArray(quote.sections)
    ? quote.sections.map((section) => ({ ...createEmptySection(), ...section, id: section.id || uid("sec") }))
    : [createEmptySection()];
  quote.priceItems = Array.isArray(quote.priceItems)
    ? quote.priceItems.map((item) => ({ ...createEmptyPriceItem(), ...item, id: item.id || uid("price") }))
    : [createEmptyPriceItem()];
  quote.customPlaceholders = Array.isArray(quote.customPlaceholders)
    ? quote.customPlaceholders.map((entry) => ({ ...createEmptyCustomPlaceholder(), ...entry, id: entry.id || uid("ph") }))
    : [];
  quote.assumptions = Array.isArray(quote.assumptions) ? quote.assumptions.map((line) => String(line || "")) : [];
  quote.termsText = String(quote.termsText || "").trim() || getDefaultTermsText(quote.vatMode || "exclusive");
  return quote;
}

function deepMerge(base, override) {
  if (Array.isArray(base)) {
    return Array.isArray(override) ? override : base;
  }

  if (isObject(base) && isObject(override)) {
    const result = { ...base };
    for (const [key, value] of Object.entries(override)) {
      result[key] = deepMerge(base[key], value);
    }
    return result;
  }

  return override === undefined ? base : override;
}

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setByPath(target, path, value) {
  const keys = path.split(".");
  let current = target;
  for (let index = 0; index < keys.length - 1; index += 1) {
    const key = keys[index];
    if (!isObject(current[key])) {
      current[key] = {};
    }
    current = current[key];
  }
  current[keys[keys.length - 1]] = value;
}

async function pingBackend() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (!response.ok) {
      return { ok: false, build: "" };
    }
    const payload = await response.json().catch(() => ({}));
    return {
      ok: true,
      build: String(payload?.build || "").trim(),
    };
  } catch {
    return { ok: false, build: "" };
  }
}

function setStatus(text) {
  dom.statusText.textContent = text;
}

function showToast(message, isError = false) {
  dom.toast.textContent = message;
  dom.toast.style.background = isError ? "#7e1f1f" : "#0d1e3d";
  dom.toast.classList.add("show");
  if (uiState.toastTimer) {
    window.clearTimeout(uiState.toastTimer);
  }
  uiState.toastTimer = window.setTimeout(() => {
    dom.toast.classList.remove("show");
  }, 2600);
}

function uid(prefix) {
  return `${prefix}_${Math.random().toString(16).slice(2, 10)}`;
}

function deepClone(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

async function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Unable to read image file."));
    reader.readAsDataURL(file);
  });
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeFilePart(value) {
  return String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "draft";
}

function getFileExtension(fileName) {
  const parts = String(fileName || "").toLowerCase().split(".");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

function cleanFileStem(fileName) {
  const name = String(fileName || "").replace(/\.[^.]+$/, "");
  return name.trim() || "Imported text";
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function getDownloadFileName(response, fallback) {
  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  return match ? match[1] : fallback;
}
