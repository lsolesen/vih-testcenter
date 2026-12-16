// js/tag-picker.js — Hurtig, søgbar og hierarkisk Tag-/Hold-vælger (v54: mapper øverst, fuld liste uden 120-klip, og over-tags følger altid med i søgeresultater!)
import { buildHierarchicalTagOptions, getNestedTagAncestors, normalizeNestedTagPath } from "./storage.js?v=70";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

let globalTagPickerCloseBound = false;

function ensureGlobalTagPickerClose() {
  if (globalTagPickerCloseBound || typeof document === "undefined") return;
  globalTagPickerCloseBound = true;
  document.addEventListener("pointerdown", (e) => {
    if (!e.target?.closest?.(".tag-picker-wrap")) {
      document.querySelectorAll(".tag-picker-menu:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".tag-picker-menu:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    }
  });
}

export function renderTagPickerHtml({
  id,
  value = "",
  allLabel = "🏟️ Alle hold / tags",
  activeStyle = true,
  minWidth = "175px"
} = {}) {
  const cleanVal = normalizeNestedTagPath(value);
  const labelTxt = cleanVal ? `🏷️ ${cleanVal}` : allLabel;
  const activeCss = cleanVal && activeStyle
    ? "font-weight:700;border-color:#0284c7;background:#f0f9ff;color:#0f1d2d;"
    : "font-weight:600;";

  return `
    <div class="tag-picker-wrap" data-tpwrap="${esc(id)}" style="position:relative;display:inline-flex;align-items:center;min-width:155px;max-width:215px;">
      <button
        type="button"
        id="${esc(id)}"
        class="select-input hub-sel-sm tag-picker-trigger"
        data-tptrig="${esc(id)}"
        title="${esc(cleanVal || allLabel)}"
        style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:5px;text-align:left;cursor:pointer;font-size:11.5px;${activeCss}"
      >
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(labelTxt)}</span>
        <span style="opacity:0.65;font-size:11px;flex-shrink:0;">▾</span>
      </button>
      <div class="athlete-dd-menu tag-picker-menu hidden" data-tpmenu="${esc(id)}" style="position:absolute;top:calc(100% + 4px);left:0;min-width:285px;max-width:360px;z-index:80;padding:0;overflow:hidden;">
        <div style="padding:7px 8px;background:#f8fafc;border-bottom:1px solid #e2e8f0;">
          <input
            type="search"
            class="compact-input tag-picker-search-inp"
            data-tpsearch="${esc(id)}"
            placeholder="Søg hold eller nested tag..."
            autocomplete="off"
            style="width:100%;height:30px;font-size:12px;"
          />
        </div>
        <div class="tag-picker-list" data-tplist="${esc(id)}" style="max-height:340px;overflow-y:auto;"></div>
      </div>
    </div>
  `;
}

export function wireTagPicker({
  container,
  id,
  tags = [],
  value = "",
  allLabel = "🏟️ Alle hold / tags",
  onChange
} = {}) {
  if (!container || !id) return;
  ensureGlobalTagPickerClose();

  const wrap = container.querySelector(`.tag-picker-wrap[data-tpwrap="${id}"]`);
  const trigger = wrap?.querySelector(`[data-tptrig="${id}"]`);
  const menu = wrap?.querySelector(`[data-tpmenu="${id}"]`);
  const searchInp = wrap?.querySelector(`[data-tpsearch="${id}"]`);
  const listBox = wrap?.querySelector(`[data-tplist="${id}"]`);
  if (!wrap || !trigger || !menu || !searchInp || !listBox) return;

  const currentNormLow = normalizeNestedTagPath(value).toLowerCase();
  let cachedOptions = null;

  const getOptions = () => {
    if (!cachedOptions) {
      const rawOpts = buildHierarchicalTagOptions(tags);
      // Læg hierarkiske grupper (over-tags + deres under-tags) øverst, så man straks ser sine mapper uden at scrolle forbi 100 gamle flade tags!
      const nestedRoots = new Set(
        rawOpts.filter((o) => o.isParent || o.depth > 0).map((o) => (o.segs?.[0] || "").toLowerCase())
      );
      const nestedPart = rawOpts.filter((o) => nestedRoots.has((o.segs?.[0] || "").toLowerCase()));
      const flatPart = rawOpts.filter((o) => !nestedRoots.has((o.segs?.[0] || "").toLowerCase()));
      cachedOptions = [...nestedPart, ...flatPart];
    }
    return cachedOptions;
  };

  const renderList = (rawQuery = "") => {
    const q = String(rawQuery || "").trim().toLowerCase();
    const opts = getOptions();

    let filtered = opts;
    if (q) {
      const toks = q.split(/\s+/).filter(Boolean);
      const includedLows = new Set();
      for (const o of opts) {
        if (toks.every((t) => o.low.includes(t))) {
          includedLows.add(o.low);
          // Tag altid over-tag(s) med lige over matchende under-tags, så hierarkiet altid er synligt og klikbart!
          for (const anc of getNestedTagAncestors(o.value)) {
            includedLows.add(anc.toLowerCase());
          }
        }
      }
      filtered = opts.filter((o) => includedLows.has(o.low));
    }

    const MAX_SHOWN = q ? 200 : 500;
    const shown = filtered.slice(0, MAX_SHOWN);
    const hasBothNestedAndFlat = !q && shown.some((o) => o.isParent || o.depth > 0) && shown.some((o) => !o.isParent && o.depth === 0);
    let insertedFlatDivider = false;

    let html = `
      <button type="button" class="athlete-dd-option ${!currentNormLow ? "active" : ""}" data-tppick="" style="font-weight:700;border-bottom:1px solid #f1f5f9;">
        <span>${esc(allLabel)}</span>
        <span class="help-text" style="font-size:10.5px;">${opts.length}</span>
      </button>
    `;

    html += shown.map((o) => {
      let sepHtml = "";
      if (hasBothNestedAndFlat && !insertedFlatDivider && !o.isParent && o.depth === 0) {
        insertedFlatDivider = true;
        sepHtml = `<div class="help-text" style="padding:4px 10px;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.04em;background:#f1f5f9;border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;color:#64748b;">Øvrige hold / tags</div>`;
      }

      const isSel = o.low === currentNormLow;
      const indentPx = o.depth > 0 ? Math.min(3, o.depth) * 14 : 0;
      const prefix = o.depth > 0 ? "↳ " : (o.isParent ? "📁 " : "");
      const displayTxt = o.depth > 0 ? o.shortLabel : o.value;
      const subTxt = o.isParent
        ? `alle (${o.childCount})`
        : "";

      return `${sepHtml}
        <button
          type="button"
          class="athlete-dd-option ${isSel ? "active" : ""}"
          data-tppick="${esc(o.value)}"
          style="padding-left:${10 + indentPx}px;${o.isParent ? "font-weight:800;background:#f8fafc;" : ""}"
          title="${esc(o.value)}"
        >
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${prefix}${esc(displayTxt)}</span>
          ${subTxt ? `<span class="help-text" style="font-size:10.5px;flex-shrink:0;">${esc(subTxt)}</span>` : ""}
        </button>
      `;
    }).join("");

    if (filtered.length > MAX_SHOWN) {
      html += `<div class="help-text" style="padding:6px 10px;font-size:11px;border-top:1px dashed #e2e8f0;">Viser ${MAX_SHOWN} af ${filtered.length} — skriv i søgefeltet for at indsnævre...</div>`;
    } else if (!shown.length && q) {
      html += `<div class="help-text" style="padding:8px 10px;font-size:11.5px;">Ingen tags matcher "${esc(rawQuery.trim())}".</div>`;
    }

    listBox.innerHTML = html;
    listBox.querySelectorAll("[data-tppick]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const nextVal = btn.dataset.tppick || "";
        menu.classList.add("hidden");
        if (onChange) onChange(nextVal);
      };
    });
  };

  trigger.onclick = (e) => {
    e.stopPropagation();
    const isHidden = menu.classList.contains("hidden");
    document.querySelectorAll(".tag-picker-menu:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    if (isHidden) {
      searchInp.value = "";
      renderList("");
      menu.classList.remove("hidden");
      setTimeout(() => searchInp.focus(), 10);
    }
  };

  searchInp.oninput = () => renderList(searchInp.value);
  searchInp.onclick = (e) => e.stopPropagation();
}
