"use strict";

const months = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const categories = ["Rechnung", "Bescheid", "Quittung", "Vertrag", "Schreiben", "Sonstige"];
const statuses = {
  open: "Offen",
  paid: "✓ Bezahlt",
  archive: "Zur Ablage"
};
const themes = {
  Türkis: "#3ce5df",
  Blau: "#78b4ff",
  Grün: "#81ed8a",
  Orange: "#ffb46d",
  Rot: "#ff8792"
};
const mimeByExt = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif",
  avif: "image/avif", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff"
};
const allowedMime = new Set(Object.values(mimeByExt));
const fileLimit = 25 * 1024 * 1024;
const screen = document.querySelector("#screen");
const message = document.querySelector("#message");
const options = document.querySelector("#options");
const currency = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const textOrder = new Intl.Collator("de", { numeric: true });
const today = new Date();
const yearMin = 1;
const yearMax = 9999;

let db;
let entries = [];
let appearance = "Türkis";
let year = today.getFullYear();
let month = today.getMonth() + 1;
let view = "year";
let previousView = "year";
let selected = null;
let retainedFiles = [];
let pickedFiles = [];
let previewUrls = [];
let busy = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function withStore(name, mode, action) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(name, mode);
    const request = action(transaction.objectStore(name));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error ?? new Error("Speichern abgebrochen."));
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("filelog-v1", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("entries", { keyPath: "id" });
      request.result.createObjectStore("settings");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function say(text, failure = false) {
  message.hidden = !text;
  message.textContent = text;
  message.classList.toggle("failure", failure);
}

function setView(next) {
  say("");
  view = next;
  render();
  window.scrollTo(0, 0);
  screen.querySelector("h1")?.focus({ preventScroll: true });
}

function monthPrefix() {
  return String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0");
}

function defaultDate() {
  const day = month === today.getMonth() + 1 && year === today.getFullYear() ? today.getDate() : 1;
  return monthPrefix() + "-" + String(day).padStart(2, "0");
}

function showDate(date) {
  const [y, m, d] = date.split("-");
  return d + "." + m + "." + y;
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function typeLabel(entry) {
  return entry.customType || entry.category;
}

function statusBadge(status) {
  return '<span class="status ' + status + '">' + statuses[status] + "</span>";
}

function amountLabel(amount) {
  return amount === null ? "" : currency.format(amount / 100);
}

function sortEntries(left, right) {
  return left.date.localeCompare(right.date) || textOrder.compare(left.title, right.title) || left.id.localeCompare(right.id);
}

function toolbar(title, back) {
  return `<div class="bar"><h1 tabindex="-1">${escapeHtml(title)}</h1>
    <button class="action back-label" data-action="${back}" type="button">‹ Zurück</button></div>`;
}

function renderYear() {
  const counts = Array.from({ length: 12 }, () => ({ total: 0, open: 0, paid: 0 }));
  for (const entry of entries) {
    if (Number(entry.date.slice(0, 4)) !== year) continue;
    const tally = counts[Number(entry.date.slice(5, 7)) - 1];
    tally.total++;
    if (entry.status !== "archive") tally[entry.status]++;
  }

  return `<div class="bar">
    <h1 tabindex="-1">${year}</h1>
    <div class="arrows">
      <button class="icon" data-action="previous-year" type="button" aria-label="Vorheriges Jahr" ${year === yearMin ? "disabled" : ""}>‹</button>
      <button class="icon" data-action="next-year" type="button" aria-label="Nächstes Jahr" ${year === yearMax ? "disabled" : ""}>›</button>
    </div></div><div class="months">${months.map((name, index) => {
      const current = year === today.getFullYear() && index === today.getMonth();
      const { total, open, paid } = counts[index];
      const summary = total ? `<span class="summary"><span class="dot" aria-hidden="true"></span>
        ${total === 1 ? "1 Eintrag" : total + " Einträge"}
        ${open ? '<span class="open">' + open + " offen</span>" : ""}
        ${paid ? '<span class="paid">✓ ' + paid + " bezahlt</span>" : ""}</span>` : "";
      return `<button class="month ${current ? "active" : ""} ${total ? "" : "empty"}" data-month="${index + 1}" type="button"${current ? ' aria-current="date"' : ""}>
        <span class="month-name">${name}</span>${summary}</button>`;
    }).join("")}</div>`;
}

function renderMonth() {
  const list = entries.filter(entry => entry.date.startsWith(monthPrefix())).sort(sortEntries);
  const items = list.map((entry, index) => `<button class="entry" data-id="${escapeHtml(entry.id)}" type="button">
    <span class="position">${String(index + 1).padStart(3, "0")}</span>
    <span><span class="entry-title">${escapeHtml(entry.title)}</span>
    <span class="meta">${showDate(entry.date)} · ${escapeHtml(typeLabel(entry))}</span>
    <span class="entry-bottom"><span>${amountLabel(entry.amount)}</span>${statusBadge(entry.status)}</span></span></button>`).join("");
  return toolbar(months[month - 1] + " " + year, "year") +
    `<div class="list">${items || '<p class="panel quiet">Für diesen Monat sind noch keine Dokumente abgelegt.</p>'}</div>
    <button class="action primary wide after" data-action="new" type="button">+ Eintrag hinzufügen</button>`;
}

function renderDetail() {
  const entry = entries.find(item => item.id === selected);
  const files = entry.files.map(file => {
    const url = URL.createObjectURL(file.blob);
    previewUrls.push(url);
    const inlineImages = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"];
    const label = escapeHtml(file.name);
    const preview = inlineImages.includes(file.blob.type)
      ? `<figure class="preview"><a href="${url}" target="_blank" rel="noopener" aria-label="${label} öffnen"><img src="${url}" alt="${label}"></a></figure>` : "";
    return `${preview}<a class="attachment" href="${url}" target="_blank" rel="noopener">${label} öffnen ↗</a>`;
  }).join("");

  const payment = entry.status === "archive" ? "" :
    `<button class="action wide ${entry.status === "paid" ? "" : "primary"}" data-action="payment" type="button">
    ${entry.status === "paid" ? "Als offen markieren" : "✓ Als bezahlt markieren"}</button>`;
  return toolbar(entry.title, "month") + `<div class="stack">
    <section class="panel stack">
      <div class="meta">${escapeHtml(typeLabel(entry))} · ${showDate(entry.date)}</div>
      <div>${statusBadge(entry.status)} ${amountLabel(entry.amount)}</div>
      ${entry.due ? '<div>Fällig am ' + showDate(entry.due) + "</div>" : ""}
      ${entry.paidDate ? '<div>Als bezahlt markiert am ' + showDate(entry.paidDate) + "</div>" : ""}
    </section>
    ${files ? '<section class="panel"><h2>Anhänge</h2>' + files + "</section>" : ""}
    ${payment}
    <button class="action wide" data-action="edit" type="button">Bearbeiten</button>
    <button class="action danger wide" data-action="delete" type="button">Eintrag löschen</button>
  </div>`;
}

function renderForm() {
  const entry = entries.find(item => item.id === selected);
  const category = entry?.category ?? "Rechnung";
  const status = entry?.status ?? "open";
  const typeOptions = categories.map(type => `<option${type === category ? " selected" : ""}>${type}</option>`).join("");
  const statusOptions = Object.keys(statuses).map(key =>
    `<option value="${key}"${key === status ? " selected" : ""}>${statuses[key].replace("✓ ", "")}</option>`).join("");
  const accept = "image/*,.pdf,application/pdf";
  return toolbar(entry ? "Eintrag bearbeiten" : "Neuer Eintrag", entry ? "detail" : "month") +
    `<form id="entry-form">
      <label>Titel<input name="title" maxlength="120" required value="${escapeHtml(entry?.title)}" placeholder="z. B. Zahnarztrechnung"></label>
      <label>Dokumentart<select name="category">${typeOptions}</select></label>
      <label id="custom-type" ${category === "Sonstige" ? "" : "hidden"}>Eigene Dokumentart
        <input name="customType" maxlength="60" value="${escapeHtml(entry?.customType)}" placeholder="z. B. Kostenvoranschlag"></label>
      <label>Dokumentdatum<input name="date" type="date" min="0001-01-01" max="9999-12-31" required value="${entry?.date ?? defaultDate()}"></label>
      <label>Zahlungsstatus<select name="status">${statusOptions}</select></label>
      <div class="pair">
        <label>Betrag in € <input name="amount" inputmode="decimal" maxlength="14" value="${entry?.amount != null ? (entry.amount / 100).toFixed(2).replace(".", ",") : ""}" placeholder="Optional"></label>
        <label>Fällig am <input name="due" type="date" min="0001-01-01" max="9999-12-31" value="${entry?.due ?? ""}"></label>
      </div>
      <section class="panel stack">
        <h2>Anhänge</h2>
        <div class="pair">
          <button class="action" data-action="camera" type="button">Foto aufnehmen</button>
          <button class="action" data-action="choose" type="button">Fotos oder PDFs wählen</button>
        </div>
        <input id="camera" type="file" accept="image/*" capture="environment" hidden>
        <input id="choose" type="file" accept="${accept}" multiple hidden>
        <div id="files" class="stack"></div>
      </section>
      <button class="action primary wide" type="submit">Speichern</button>
    </form>`;
}

function renderOptions() {
  return toolbar("Optionen", "close-options") + `<div class="stack">
    <section class="panel"><h2>Akzentfarbe</h2><div class="swatches">
      ${Object.entries(themes).map(([name, color]) => `<button class="action swatch" type="button" data-theme="${name}"
      style="--swatch:${color}" aria-pressed="${name === appearance}"><span class="dot" aria-hidden="true"></span>${name}</button>`).join("")}</div></section>
    <section class="panel stack"><h2>Datensicherung</h2><p class="quiet">Deine Dokumente bleiben in diesem Browser. Die Sicherung enthält auch alle Anhänge.</p>
      <button class="action" data-action="export" type="button">Sicherung exportieren</button>
      <button class="action" data-action="import" type="button">Sicherung importieren</button>
      <input id="import" type="file" accept=".json,application/json" hidden></section>
    <button class="action wide" data-action="info" type="button">Info</button></div>`;
}

function renderFiles() {
  const list = document.querySelector("#files");
  if (!list) return;
  const groups = [["retained", retainedFiles], ["picked", pickedFiles]];
  list.innerHTML = groups.flatMap(([group, files]) => files.map((file, index) =>
    `<button class="action" data-remove="${group}" data-index="${index}" type="button"
    aria-label="${escapeHtml(file.name)} entfernen">${escapeHtml(file.name)} · Entfernen</button>`
  )).join("");
}

function render() {
  for (const url of previewUrls) URL.revokeObjectURL(url);
  previewUrls = [];
  options.hidden = ["form", "options", "info"].includes(view);
  const layouts = {
    year: renderYear, month: renderMonth, detail: renderDetail, form: renderForm, options: renderOptions,
    info: () => toolbar("Info", "options") + '<section class="panel stack"><div class="brand">File<span class="accent">Log</span></div><div>Version 1.0</div><small class="meta">created by Robert Molnar</small></section>'
  };
  screen.innerHTML = layouts[view]();
  if (view === "form") renderFiles();
}

function beginForm(entry) {
  selected = entry?.id ?? null;
  retainedFiles = [...(entry?.files ?? [])];
  pickedFiles = [];
  setView("form");
}

function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, "0")).join("-");
}

async function persist(entry) {
  await withStore("entries", "readwrite", store => store.put(entry));
  entries = await withStore("entries", "readonly", store => store.getAll());
}

function parseAmount(value) {
  if (!value) return null;
  if (!/^\d{1,9}([,.]\d{1,2})?$/.test(value)) throw new Error("Gib den Betrag zum Beispiel als 86,40 ein.");
  const [euros, cents = ""] = value.split(/[,.]/);
  return Number(euros) * 100 + Number(cents.padEnd(2, "0"));
}

async function saveEntry(form) {
  const fields = Object.fromEntries(new FormData(form));
  const old = entries.find(entry => entry.id === selected);
  const title = fields.title.trim();
  if (!title) throw new Error("Gib einen Titel ein.");
  if (!validDate(fields.date) || (fields.due && !validDate(fields.due))) throw new Error("Prüfe das Dokumentdatum und die Fälligkeit.");
  const entry = {
    id: old?.id ?? crypto.randomUUID(), title, date: fields.date,
    category: fields.category, customType: fields.category === "Sonstige" ? fields.customType.trim() : "",
    status: fields.status, amount: parseAmount(fields.amount.trim()), due: fields.due,
    paidDate: fields.status === "paid" ? old?.paidDate || localDate() : "",
    files: [...retainedFiles, ...pickedFiles]
  };
  const oldMonth = monthPrefix();
  await persist(entry);
  selected = entry.id;
  year = Number(entry.date.slice(0, 4));
  month = Number(entry.date.slice(5, 7));
  retainedFiles = [];
  pickedFiles = [];
  setView("detail");
  if (entry.date.slice(0, 7) !== oldMonth) say("Gespeichert in " + months[month - 1] + " " + year + ".");
}

function chooseFiles(input) {
  const errors = [];
  for (const file of input.files) {
    const mime = mimeByExt[file.name.split(".").pop().toLowerCase()];
    const type = mime ?? (allowedMime.has(file.type) ? file.type : "");
    if (!type || file.size === 0 || file.size > fileLimit) {
      errors.push(file.name);
      continue;
    }
    pickedFiles.push({ name: file.name, blob: file.slice(0, file.size, type) });
  }
  input.value = "";
  renderFiles();
  say(errors.length ? "Datei nicht übernommen. Zulässig sind Fotos und PDFs bis 25 MB je Datei. " + errors.join(", ") : "", Boolean(errors.length));
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function exportBackup() {
  const snapshot = await withStore("entries", "readonly", store => store.getAll());
  const documents = [];
  for (const entry of snapshot) {
    const files = [];
    for (const file of entry.files) files.push({ name: file.name, data: await readAsDataUrl(file.blob) });
    documents.push({ ...entry, files });
  }
  const blob = new Blob([JSON.stringify({ format: "FileLog", version: 1, entries: documents })], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "FileLog-Sicherung-" + localDate() + ".json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  say("Die Sicherungsdatei wurde erstellt.");
}

function parseBackupFile(file) {
  if (!file || typeof file.name !== "string" || !file.name || file.name.length > 255 || typeof file.data !== "string") {
    throw new Error("Ein Anhang in der Sicherung ist ungültig.");
  }
  const header = /^data:([\w/+.-]+);base64,/.exec(file.data);
  if (!header || !allowedMime.has(header[1]) || file.data.length - header[0].length > Math.ceil(fileLimit / 3) * 4) {
    throw new Error("Ein Anhang in der Sicherung hat ein ungültiges Format oder ist zu groß.");
  }
  const decoded = atob(file.data.slice(header[0].length));
  if (decoded.length === 0 || decoded.length > fileLimit) throw new Error("Ein Anhang in der Sicherung hat eine ungültige Größe.");
  const bytes = Uint8Array.from(decoded, character => character.charCodeAt(0));
  return { name: file.name, blob: new Blob([bytes], { type: header[1] }) };
}

function parseBackupEntry(entry) {
  if (!entry || typeof entry.id !== "string" || !/^[a-f0-9-]{36}$/.test(entry.id) ||
      typeof entry.title !== "string" || !entry.title.trim() || entry.title.length > 120 ||
      !validDate(entry.date) || !categories.includes(entry.category) ||
      typeof entry.customType !== "string" || entry.customType.length > 60 ||
      !Object.hasOwn(statuses, entry.status) ||
      (entry.due !== "" && !validDate(entry.due)) || (entry.paidDate !== "" && !validDate(entry.paidDate)) ||
      (entry.amount !== null && (!Number.isSafeInteger(entry.amount) || entry.amount < 0 || entry.amount >= 100_000_000_000)) ||
      !Array.isArray(entry.files)) {
    throw new Error("Die Sicherung enthält einen ungültigen Eintrag.");
  }
  return {
    id: entry.id, title: entry.title, date: entry.date, category: entry.category,
    customType: entry.customType, status: entry.status, due: entry.due, paidDate: entry.paidDate,
    amount: entry.amount, files: entry.files.map(parseBackupFile)
  };
}

async function importBackup(file) {
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    throw new Error("Diese Datei ist keine lesbare FileLog-Sicherung.");
  }
  if (backup?.format !== "FileLog" || backup.version !== 1 || !Array.isArray(backup.entries)) {
    throw new Error("Diese Datei ist keine FileLog-Sicherung der Version 1.");
  }
  const ids = new Set();
  const documents = backup.entries.map(entry => {
    const parsed = parseBackupEntry(entry);
    if (ids.has(parsed.id)) throw new Error("Die Sicherung enthält doppelte Einträge.");
    ids.add(parsed.id);
    return parsed;
  });
  if (!documents.length) {
    say("Diese Sicherung enthält keine Einträge.");
    return;
  }
  if (!confirm(documents.length + " Einträge aus der Sicherung prüfen und neue Einträge hinzufügen? Vorhandene Einträge bleiben erhalten.")) return;

  let added = 0;
  await withStore("entries", "readwrite", store => {
    for (const item of documents) {
      const request = store.getKey(item.id);
      request.onsuccess = () => {
        if (request.result === undefined) {
          store.add(item);
          added++;
        }
      };
    }
  });
  entries = await withStore("entries", "readonly", store => store.getAll());
  say(added + " hinzugefügt · " + (documents.length - added) + " bereits vorhanden.");
}

async function guarded(action) {
  if (busy) return;
  busy = true;
  screen.setAttribute("aria-busy", "true");
  say("");
  try {
    await action();
  } catch (error) {
    const storageFull = error.name === "QuotaExceededError";
    say(storageFull ? "Der Gerätespeicher für FileLog ist voll." : (error.message || "Die Aktion ist fehlgeschlagen."), true);
  } finally {
    busy = false;
    screen.setAttribute("aria-busy", "false");
  }
}

const actions = {
  year: () => setView("year"),
  month: () => setView("month"),
  detail: () => setView("detail"),
  options: () => setView("options"),
  info: () => setView("info"),
  "close-options": () => setView(previousView),
  "previous-year": () => { year--; render(); screen.querySelector('[data-action="previous-year"]:not(:disabled)')?.focus(); },
  "next-year": () => { year++; render(); screen.querySelector('[data-action="next-year"]:not(:disabled)')?.focus(); },
  new: () => beginForm(),
  edit: () => beginForm(entries.find(entry => entry.id === selected)),
  camera: () => document.querySelector("#camera").click(),
  choose: () => document.querySelector("#choose").click(),
  import: () => document.querySelector("#import").click(),
  export: () => guarded(exportBackup),
  payment: () => guarded(async () => {
    const entry = entries.find(item => item.id === selected);
    const paid = entry.status === "open";
    await persist({ ...entry, status: paid ? "paid" : "open", paidDate: paid ? localDate() : "" });
    render();
  }),
  delete: () => {
    if (!confirm("Diesen Eintrag samt Anhängen löschen?")) return;
    guarded(async () => {
      await withStore("entries", "readwrite", store => store.delete(selected));
      entries = await withStore("entries", "readonly", store => store.getAll());
      selected = null;
      setView("month");
    });
  }
};

options.disabled = true;
options.addEventListener("click", () => {
  if (busy) return;
  previousView = view;
  setView("options");
});

screen.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button || busy) return;
  const { action, theme, month: targetMonth, id, remove, index } = button.dataset;
  if (action) actions[action]();
  else if (targetMonth) {
    month = Number(targetMonth);
    setView("month");
  } else if (id) {
    selected = id;
    setView("detail");
  } else if (theme) {
    guarded(async () => {
      await withStore("settings", "readwrite", store => store.put(theme, "appearance"));
      appearance = theme;
      document.documentElement.style.setProperty("--accent", themes[appearance]);
      render();
      screen.querySelector('[aria-pressed="true"]')?.focus();
    });
  } else if (remove) {
    (remove === "retained" ? retainedFiles : pickedFiles).splice(Number(index), 1);
    renderFiles();
  }
});

screen.addEventListener("change", event => {
  const input = event.target;
  if (busy) return;
  if (input.name === "category") document.querySelector("#custom-type").hidden = input.value !== "Sonstige";
  if (input.id === "camera" || input.id === "choose") chooseFiles(input);
  if (input.id === "import" && input.files[0]) {
    const file = input.files[0];
    input.value = "";
    guarded(() => importBackup(file));
  }
});

screen.addEventListener("submit", event => {
  event.preventDefault();
  guarded(() => saveEntry(event.target));
});

async function start() {
  try {
    db = await connect();
    const [documents, storedTheme] = await Promise.all([
      withStore("entries", "readonly", store => store.getAll()),
      withStore("settings", "readonly", store => store.get("appearance"))
    ]);
    entries = documents;
    if (Object.hasOwn(themes, storedTheme)) appearance = storedTheme;
    document.documentElement.style.setProperty("--accent", themes[appearance]);
    options.disabled = false;
    render();
  } catch {
    screen.innerHTML = '<p class="panel">Der lokale Speicher konnte nicht geöffnet werden. Öffne FileLog in einem regulären Browserfenster.</p>';
  } finally {
    screen.setAttribute("aria-busy", "false");
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(error => console.warn("FileLog Offline-Modus:", error));
  }
}

start();
