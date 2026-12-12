// js/tester-combo.js — Dedikeret Testleder-vælger (identisk med Udstyrs-dropdown: nul browser-autocomplete, gemmer kun dem du selv taster ind!)
function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

let globalDocClickInstalled = false;

function ensureGlobalOutsideClose() {
  if (globalDocClickInstalled || typeof document === "undefined") return;
  globalDocClickInstalled = true;
  document.addEventListener("pointerdown", (e) => {
    if (!e.target?.closest?.(".tester-dd-wrap")) {
      document.querySelectorAll(".tester-dd-menu:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    }
    if (!e.target?.closest?.(".mod-equip-dd-wrap")) {
      document.querySelectorAll(".mod-equip-menu:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    }
  });
}

export function renderTesterComboHtml({
  inputId,
  value = "",
  knownTesters = [],
  placeholder = "Tast testleder (gemmes på listen)...",
  compact = true
} = {}) {
  const cur = String(value || "").trim();
  const list = Array.from(new Set((knownTesters || []).map((t) => String(t || "").trim()).filter(Boolean)));

  return `
    <div class="mod-equip-dd-wrap tester-dd-wrap" data-testerwrap="${esc(inputId)}" style="width:100%;">
      <input
        id="${esc(inputId)}"
        type="text"
        class="${compact ? "compact-input" : "text-input"} tester-dd-inp"
        style="width:100%;padding-right:26px;"
        value="${esc(cur)}"
        placeholder="${esc(placeholder)}"
        autocomplete="off"
        spellcheck="false"
      />
      <button type="button" class="mod-equip-caret tester-dd-caret" data-testertoggle="${esc(inputId)}" tabindex="-1" title="Vælg gemt testleder">▾</button>
      <div class="mod-equip-menu tester-dd-menu hidden" data-testermenu="${esc(inputId)}">
        ${list.length ? list.map((tName) => `
          <div style="display:flex;align-items:center;gap:2px;">
            <button type="button" class="mod-equip-opt ${tName === cur ? "is-active" : ""}" data-picktester="${esc(tName)}" style="flex:1;">
              <span>🧑‍🔬 ${esc(tName)}</span>
              ${tName === cur ? `<span>✓</span>` : ""}
            </button>
            <button type="button" class="btn btn-ghost btn-xs" data-forgettester="${esc(tName)}" title="Fjern '${esc(tName)}' fra listen" style="padding:2px 6px;color:#94a3b8;font-size:11px;">×</button>
          </div>
        `).join("") : `<div class="help-text" style="padding:6px 8px;font-size:11.5px;">Ingen gemte testledere endnu — skriv navnet i feltet eller tilføj herunder.</div>`}
        <div style="border-top:1px dashed #cbd5e1;margin-top:3px;padding:6px 6px 3px;display:flex;gap:5px;">
          <input type="text" class="compact-input tester-new-inline-inp" style="flex:1;height:27px;font-size:11.5px;" placeholder="+ Skriv ny testleder..." autocomplete="off" />
          <button type="button" class="btn btn-primary btn-xs tester-save-inline-btn">Tilføj</button>
        </div>
      </div>
    </div>
  `;
}

export function registerTesterInSettings(labSettings, name) {
  const clean = String(name || "").trim();
  if (!labSettings || !clean) return;
  const set = new Set([...(labSettings.knownTesters || []), clean].map((s) => String(s || "").trim()).filter(Boolean));
  labSettings.knownTesters = Array.from(set);
  labSettings.lastTester = clean;
}

export function removeTesterFromSettings(state, nameToRemove) {
  const target = String(nameToRemove || "").trim();
  if (!state?.labSettings || !target) return;
  state.labSettings.knownTesters = (state.labSettings.knownTesters || []).filter((t) => String(t || "").trim() !== target);
  if (String(state.labSettings.lastTester || "").trim() === target) {
    state.labSettings.lastTester = state.labSettings.knownTesters[0] || "";
  }
  // Also clear from tests that carried this exact typo if user explicitly deleted it from the saved list
  for (const ath of state.athletes || []) {
    for (const t of ath.tests || []) {
      if (t.equipment && String(t.equipment.tester || "").trim() === target) {
        t.equipment.tester = "";
      }
    }
  }
}

export function wireTesterCombo({
  container,
  inputId,
  state,
  onChange,
  onListMutated
}) {
  ensureGlobalOutsideClose();
  if (!container) return;
  const wrap = container.querySelector(`[data-testerwrap="${inputId}"]`);
  if (!wrap) return;

  const inp = wrap.querySelector(`#${inputId}`);
  const caret = wrap.querySelector(`[data-testertoggle="${inputId}"]`);
  const menu = wrap.querySelector(`[data-testermenu="${inputId}"]`);
  const newInp = wrap.querySelector(".tester-new-inline-inp");
  const addBtn = wrap.querySelector(".tester-save-inline-btn");

  const applyValue = (rawVal) => {
    const clean = String(rawVal || "").trim();
    if (inp) inp.value = clean;
    if (clean) registerTesterInSettings(state?.labSettings, clean);
    if (menu) menu.classList.add("hidden");
    if (typeof onChange === "function") onChange(clean);
  };

  if (caret && menu) {
    caret.onclick = (e) => {
      e.stopPropagation();
      menu.classList.toggle("hidden");
    };
  }
  if (inp && menu) {
    inp.onfocus = () => menu.classList.remove("hidden");
    inp.onchange = () => applyValue(inp.value);
  }

  wrap.querySelectorAll("[data-picktester]").forEach((btn) => {
    btn.onmousedown = (e) => {
      e.preventDefault();
      applyValue(btn.dataset.picktester);
    };
  });

  wrap.querySelectorAll("[data-forgettester]").forEach((btn) => {
    btn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const target = btn.dataset.forgettester;
      removeTesterFromSettings(state, target);
      if (inp && inp.value.trim() === target) inp.value = "";
      if (typeof onListMutated === "function") onListMutated();
      else if (typeof onChange === "function") onChange(inp ? inp.value.trim() : "");
    };
  });

  if (addBtn && newInp) {
    addBtn.onmousedown = (e) => {
      e.preventDefault();
      if (newInp.value.trim()) {
        const v = newInp.value.trim();
        newInp.value = "";
        applyValue(v);
      }
    };
    newInp.onkeydown = (e) => {
      if (e.key === "Enter" && newInp.value.trim()) {
        e.preventDefault();
        const v = newInp.value.trim();
        newInp.value = "";
        applyValue(v);
      }
    };
  }
}
