// js/views/overview-report-view.js — Visuelt 1-sides A4 Feedbackark (PDF & PNG) + Hold-udskrivning (Samlet A4 PDF / PNG-ZIP)
import {
  getAllTestModules,
  getDisciplineById,
  STATIC_DEFAULT_LOGO_CANDIDATES
} from "../storage.js?v=70";
import { renderMiniSparkBars } from "../charts-svg.js?v=70";

let reportCompareMode = "first_to_last"; // 'first_to_last' | 'prev_to_last'
let excludedTestIds = new Set();
let outsideDlMenuBound = false;

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmtDa(val, dec = 1) {
  if (val === null || val === undefined || val === "") return "–";
  const n = Number(val);
  if (!Number.isFinite(n)) return "–";
  return n.toFixed(dec).replace(".", ",");
}

function shortDateDa(iso) {
  if (!iso) return "";
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "Maj", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dec"];
  const mo = months[Math.max(0, Math.min(11, Number(m[2]) - 1))];
  return `${mo} '${m[1].slice(2)}`;
}

function calcDelta(vBase, vLast, dec = 1, dir = "higher") {
  const b = typeof vBase === "number" && Number.isFinite(vBase) ? vBase : null;
  const l = typeof vLast === "number" && Number.isFinite(vLast) ? vLast : null;
  if (b === null || l === null) return { diffStr: "–", pctStr: "–", cls: "is-neutral" };
  const diff = l - b;
  const pct = b !== 0 ? (diff / Math.abs(b)) * 100 : 0;
  const sign = diff > 0 ? "+" : "";
  const pctSign = pct > 0 ? "+" : "";
  let cls = "is-neutral";
  if (Math.abs(pct) >= 0.4 && dir !== "neutral") {
    const isGood = dir === "lower" ? diff < 0 : diff > 0;
    cls = isGood ? "is-good" : "is-bad";
  }
  return {
    diffStr: `${sign}${diff.toFixed(dec).replace(".", ",")}`,
    pctStr: `${pctSign}${pct.toFixed(1).replace(".", ",")} %`,
    cls,
    pct
  };
}

// Resolve static logo (assets/logo.png etc.) into a dataURL or URL so both print and html2canvas render cleanly
async function resolveLogoForReport(state) {
  const showLogo = state.labSettings?.branding?.showLogoOnReport !== false;
  if (!showLogo) return "";
  const customLogo = state.labSettings?.branding?.customLogoDataUrl || "";
  if (customLogo) return customLogo;

  for (const cand of STATIC_DEFAULT_LOGO_CANDIDATES) {
    const loaded = await new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth || 200;
          c.height = img.naturalHeight || 80;
          c.getContext("2d").drawImage(img, 0, 0);
          resolve(c.toDataURL("image/png"));
        } catch {
          resolve(cand);
        }
      };
      img.onerror = () => resolve("");
      img.src = cand;
    });
    if (loaded) return loaded;
  }
  return "";
}

// Minimal offline-capable ZIP builder (Store method + CRC32) — zero external dependencies!
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildUncompressedZipBlob(entries) {
  // entries: [{ name: "foo.png", data: Uint8Array }]
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const ent of entries) {
    const nameBytes = encoder.encode(ent.name);
    const data = ent.data;
    const crc = crc32(data);
    const size = data.length;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Store (no compression — PNG is already compressed)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, data);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    offset += lfh.length + size;
  }

  let cdSize = 0;
  for (const p of centralParts) cdSize += p.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: "application/zip" });
}

function dataUrlToUint8Array(dataUrl) {
  const b64 = dataUrl.split(",")[1] || "";
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

export function buildFeedbackSheetHtml({
  state,
  athlete,
  testsToShow,
  compareMode = "first_to_last",
  logoSrc = "",
  rootId = ""
}) {
  const disc = getDisciplineById(athlete.profile?.disciplineId || "fodbold", state.labSettings);
  const teamLabel = athlete.profile?.groupTag || disc?.name || "Testcenter";
  const orgName = state.labSettings?.branding?.orgName || "Vejle Idrætsskolers Testcenter";
  const showLogo = state.labSettings?.branding?.showLogoOnReport !== false;

  const latestTest = testsToShow[testsToShow.length - 1] || null;
  const baseTest = testsToShow.length >= 2
    ? (compareMode === "prev_to_last" ? testsToShow[testsToShow.length - 2] : testsToShow[0])
    : null;

  const allMods = getAllTestModules(state.labSettings);
  const usedModIds = new Set();
  testsToShow.forEach((t) => (t.activeModules || []).forEach((id) => usedModIds.add(id)));

  const sectionBuckets = [
    { id: "imtp", title: "Isometric Mid-Thigh Pull (IMTP)", secClass: "sec-imtp", filter: (m) => m.id === "imtp" },
    { id: "jump_fp", title: "Springtests — Kraftplatform (.acp)", secClass: "sec-jump", filter: (m) => ["cmj_force", "abalakov_force", "sj_force"].includes(m.id) },
    { id: "jump_mat", title: "Springtests — Springmåtte & Jump & Reach", secClass: "sec-jump", filter: (m) => ["cmj_simple", "cmj_arms", "sj_mat", "dj_mat", "jump_reach"].includes(m.id) },
    { id: "dj", title: "Drop Jump (DJ) — Reaktiv Styrke", secClass: "sec-dj", filter: (m) => m.id === "dj_force" },
    { id: "sprint", title: "Sprint & Agility", secClass: "sec-sprint", filter: (m) => m.category === "sprint" },
    { id: "cond", title: "Kondition (Yo-Yo Test)", secClass: "sec-cond", filter: (m) => m.category === "cond" },
    { id: "other", title: "Individuelle / Ekstra Tests", secClass: "sec-other", filter: (m) => m.category === "custom" }
  ];

  const kpiCandidates = [
    { key: "cmj_fp_height", label: "CMJ (Kraftplatform)", unit: "cm", dec: 1, dir: "higher" },
    { key: "cmj_mat_height", label: "CMJ (Springmåtte)", unit: "cm", dec: 1, dir: "higher" },
    { key: "jr_both_two_standing", label: "Jump & Reach", unit: "cm", dec: 1, dir: "higher" },
    { key: "imtp_max_force_n", label: "IMTP Max Force", unit: "N", dec: 0, dir: "higher" },
    { key: "dj_height", label: "Drop Jump", unit: "cm", dec: 1, dir: "higher" },
    { key: "sprint_5m", label: "5m Sprint", unit: "s", dec: 2, dir: "lower" },
    { key: "sprint_30m", label: "30m Sprint", unit: "s", dec: 2, dir: "lower" },
    { key: "sprint_20m", label: "20m Sprint", unit: "s", dec: 2, dir: "lower" },
    { key: "yoyo_ir2_vo2", label: "Kondital (IR2)", unit: "ml/kg/min", dec: 1, dir: "higher" },
    { key: "yoyo_ir1_vo2", label: "Kondital (IR1)", unit: "ml/kg/min", dec: 1, dir: "higher" }
  ];
  const heroKpis = [];
  if (latestTest) {
    for (const c of kpiCandidates) {
      const val = latestTest.metrics?.[c.key];
      if (typeof val === "number" && Number.isFinite(val) && heroKpis.length < 4) {
        const d = baseTest ? calcDelta(baseTest.metrics?.[c.key], val, c.dec, c.dir) : null;
        heroKpis.push({ ...c, val, delta: d });
      }
    }
  }

  const latestComment = [...testsToShow].reverse().find((t) => t.comment && t.comment.trim())?.comment || "";

  return `
    <div class="report-sheet" ${rootId ? `id="${esc(rootId)}"` : ""}>
      <!-- Header -->
      <div class="fb-hero-header">
        <div>
          <div class="fb-kicker">${esc(orgName)} · TEST-FEEDBACK</div>
          <h1 class="fb-athlete-name">${esc(athlete.profile?.name || "Udøver")}</h1>
          <div class="fb-meta-pills">
            <span class="fb-meta-pill">${esc(disc?.emoji || "🏅")} ${esc(teamLabel)}</span>
            ${athlete.profile?.category && athlete.profile.category !== "Eksempel" ? `<span class="fb-meta-pill">${esc(athlete.profile.category)}</span>` : ""}
            <span class="fb-meta-pill">${testsToShow.length} test${testsToShow.length === 1 ? "" : "s"} sammenlignet</span>
          </div>
        </div>
        ${showLogo ? `
          <div class="rep-logo-box">
            <img ${rootId ? `id="reportSheetLogoImg"` : ""} class="rep-brand-logo ${logoSrc ? "" : "hidden"}" src="${esc(logoSrc)}" alt="Logo" />
          </div>
        ` : ""}
      </div>

      <!-- Highlight KPI cards -->
      ${heroKpis.length ? `
        <div class="fb-highlight-strip">
          ${heroKpis.map((k) => `
            <div class="fb-kpi-card ${k.delta?.cls === "is-good" ? "is-pos" : k.delta?.cls === "is-bad" ? "is-neg" : ""}">
              <div class="fb-kpi-lbl">${esc(k.label)}</div>
              <div class="fb-kpi-val">${fmtDa(k.val, k.dec)} <span style="font-size:12px;font-weight:700;color:#64748b;">${esc(k.unit)}</span></div>
              ${k.delta && k.delta.diffStr !== "–" ? `
                <div class="fb-kpi-delta ${k.delta.cls === "is-good" ? "pos" : k.delta.cls === "is-bad" ? "neg" : "neu"}">
                  ${esc(k.delta.diffStr)} (${esc(k.delta.pctStr)})
                </div>
              ` : `<div class="fb-kpi-delta neu">Aktuel status</div>`}
            </div>
          `).join("")}
        </div>
      ` : ""}

      <!-- Section 0: Basale Data (Højde & Vægt) -->
      <div class="fb-section-block">
        <div class="fb-sec-head sec-basal">
          <span>Basale data</span>
          ${testsToShow.length >= 2 ? `<span style="font-size:10.5px;opacity:0.92;">${compareMode === "prev_to_last" ? "Forrige → Seneste" : "Start → Seneste"}</span>` : ""}
        </div>
        <table class="fb-table">
          <thead>
            <tr>
              <th>Måling</th>
              ${testsToShow.map((t, idx) => `<th>Test #${idx + 1}<br/><span style="font-weight:700;color:#0f5c8a;text-transform:none;">${esc(t.roundLabel || shortDateDa(t.date))}</span></th>`).join("")}
              ${testsToShow.length >= 2 ? `<th>Forskel</th><th>Forskel %</th><th class="fb-spark-cell">Udvikling</th>` : ""}
            </tr>
          </thead>
          <tbody>
            ${[
              { label: "Højde (cm)", getter: (t) => Number(t.heightCm) || null, dec: 1 },
              { label: "Vægt (kg)", getter: (t) => Number(t.weightKg) || null, dec: 1 }
            ].map((row) => {
              const vals = testsToShow.map(row.getter);
              const d = baseTest && latestTest ? calcDelta(row.getter(baseTest), row.getter(latestTest), row.dec, "neutral") : null;
              return `
                <tr>
                  <td>${esc(row.label)}</td>
                  ${vals.map((v) => `<td>${v !== null ? fmtDa(v, row.dec) : "–"}</td>`).join("")}
                  ${testsToShow.length >= 2 ? `
                    <td>${esc(d.diffStr)}</td>
                    <td><span class="fb-delta-pill is-neutral">${esc(d.pctStr)}</span></td>
                    <td class="fb-spark-cell">${renderMiniSparkBars(vals, { dir: "neutral" })}</td>
                  ` : ""}
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>

      <!-- Dynamic Sections matching athlete's completed tests -->
      ${sectionBuckets.map((bucket) => {
        const modsInBucket = allMods.filter((m) => usedModIds.has(m.id) && bucket.filter(m));
        if (!modsInBucket.length) return "";

        const fieldRows = [];
        const seenF = new Set();
        for (const mod of modsInBucket) {
          for (const f of mod.fields || []) {
            if (seenF.has(f.key) || f.hideOnReport) continue;
            const hasAny = testsToShow.some((t) => typeof t.metrics?.[f.key] === "number" && Number.isFinite(t.metrics[f.key]));
            if (hasAny) {
              seenF.add(f.key);
              fieldRows.push(f);
            }
          }
        }
        if (!fieldRows.length) return "";

        const secTitle = bucket.id === "cond" && modsInBucket.length === 1
          ? modsInBucket[0].name
          : bucket.title;

        return `
          <div class="fb-section-block">
            <div class="fb-sec-head ${bucket.secClass}">
              <span>${esc(secTitle)}</span>
            </div>
            <table class="fb-table">
              <thead>
                <tr>
                  <th>Parameter</th>
                  ${testsToShow.map((t, idx) => `<th>Test #${idx + 1}<br/><span style="font-weight:700;color:#0f5c8a;text-transform:none;">${esc(t.roundLabel || shortDateDa(t.date))}</span></th>`).join("")}
                  ${testsToShow.length >= 2 ? `<th>Forskel</th><th>Forskel %</th><th class="fb-spark-cell">Udvikling</th>` : ""}
                </tr>
              </thead>
              <tbody>
                ${fieldRows.map((f) => {
                  const vals = testsToShow.map((t) => {
                    const v = t.metrics?.[f.key];
                    return typeof v === "number" && Number.isFinite(v) ? v : null;
                  });
                  const d = baseTest && latestTest
                    ? calcDelta(baseTest.metrics?.[f.key], latestTest.metrics?.[f.key], f.dec ?? 1, f.dir || "higher")
                    : null;
                  return `
                    <tr>
                      <td>${esc(f.label)}</td>
                      ${vals.map((v) => `<td>${v !== null ? fmtDa(v, f.dec ?? 1) : "–"}</td>`).join("")}
                      ${testsToShow.length >= 2 ? `
                        <td>${esc(d.diffStr)}</td>
                        <td><span class="fb-delta-pill ${d.cls}">${esc(d.pctStr)}</span></td>
                        <td class="fb-spark-cell">${renderMiniSparkBars(vals, { dir: f.dir || "higher" })}</td>
                      ` : ""}
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
        `;
      }).join("")}

      ${latestComment ? `
        <div class="fb-comment-card">
          <strong>💬 Kommentar &amp; Fokuspunkter:</strong><br/>
          ${esc(latestComment)}
        </div>
      ` : ""}
    </div>
  `;
}

function ensureOutsideDlMenuCloser() {
  if (outsideDlMenuBound || typeof document === "undefined") return;
  outsideDlMenuBound = true;
  document.addEventListener("pointerdown", (e) => {
    if (!e.target?.closest?.(".dl-dd-wrap")) {
      document.querySelectorAll(".dl-dd-menu").forEach((m) => m.classList.add("hidden"));
    }
  });
}

export function renderOverviewReportView({ container, state, athlete }) {
  if (!container || !athlete) return;
  ensureOutsideDlMenuCloser();

  const allValidTests = (athlete.tests || [])
    .filter((t) => !t.invalidTest)
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  const includedTests = allValidTests.filter((t) => !excludedTestIds.has(t.id));
  const testsToShow = includedTests.length ? includedTests : allValidTests;
  const customLogo = state.labSettings?.branding?.customLogoDataUrl || "";

  container.innerHTML = `
    <div class="report-toolbar no-print">
      <div class="cmp-pills-group">
        <strong style="font-size:12.5px;margin-right:4px;">Medtag runder:</strong>
        ${allValidTests.map((t, i) => {
          const on = !excludedTestIds.has(t.id);
          return `
            <button type="button" class="filter-chip ${on ? "active" : ""}" data-togrep="${esc(t.id)}">
              ${on ? "✓ " : ""}#${i + 1} ${esc(t.roundLabel || shortDateDa(t.date) || t.name)}
            </button>
          `;
        }).join("")}
      </div>

      <div class="btn-group">
        ${testsToShow.length >= 3 ? `
          <div class="file-mode-switch" title="Vælg hvilke to tests Forskel & % udregnes imellem">
            <button type="button" class="file-mode-btn ${reportCompareMode === "first_to_last" ? "active" : ""}" data-cmpmode="first_to_last">Første → Seneste</button>
            <button type="button" class="file-mode-btn ${reportCompareMode === "prev_to_last" ? "active" : ""}" data-cmpmode="prev_to_last">Forrige → Seneste</button>
          </div>
        ` : ""}
        <div class="dl-dd-wrap">
          <button type="button" id="repDownloadMenuBtn" class="btn btn-primary btn-sm">📥 Download ▾</button>
          <div id="repDownloadMenu" class="dl-dd-menu hidden">
            <button type="button" id="repPrintPdfBtn" class="dl-dd-item">
              <span>🖨️</span>
              <div>Udskriv / A4 PDF<small>Knivskarp A4-side til print eller PDF</small></div>
            </button>
            <button type="button" id="repDownloadPngBtn" class="dl-dd-item">
              <span>🖼️</span>
              <div>Billede (PNG)<small>Lige til Viggo, besked eller mail</small></div>
            </button>
          </div>
        </div>
      </div>
    </div>

    ${buildFeedbackSheetHtml({
      state,
      athlete,
      testsToShow,
      compareMode: reportCompareMode,
      logoSrc: customLogo,
      rootId: "feedbackSheetExportRoot"
    })}
  `;

  // Auto-resolve static logo from assets/ if no custom logo dataUrl was uploaded
  const logoImg = container.querySelector("#reportSheetLogoImg");
  if (logoImg && !customLogo && state.labSettings?.branding?.showLogoOnReport !== false) {
    resolveLogoForReport(state).then((src) => {
      if (src && logoImg.isConnected) {
        logoImg.src = src;
        logoImg.classList.remove("hidden");
      }
    });
  }

  container.querySelectorAll("[data-togrep]").forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.togrep;
      if (excludedTestIds.has(id)) excludedTestIds.delete(id);
      else if (allValidTests.length - excludedTestIds.size > 1) excludedTestIds.add(id);
      renderOverviewReportView({ container, state, athlete });
    };
  });

  container.querySelectorAll("[data-cmpmode]").forEach((btn) => {
    btn.onclick = () => {
      reportCompareMode = btn.dataset.cmpmode;
      renderOverviewReportView({ container, state, athlete });
    };
  });

  const dlMenuBtn = container.querySelector("#repDownloadMenuBtn");
  const dlMenu = container.querySelector("#repDownloadMenu");
  if (dlMenuBtn && dlMenu) {
    dlMenuBtn.onclick = (e) => {
      e.stopPropagation();
      dlMenu.classList.toggle("hidden");
    };
  }

  container.querySelector("#repPrintPdfBtn").onclick = () => {
    dlMenu?.classList.add("hidden");
    window.print();
  };

  container.querySelector("#repDownloadPngBtn").onclick = async () => {
    dlMenu?.classList.add("hidden");
    const sheetEl = container.querySelector("#feedbackSheetExportRoot");
    if (!sheetEl || typeof window.html2canvas !== "function") {
      alert(typeof navigator !== "undefined" && navigator.onLine === false
        ? "📴 PNG-billedmodulet er ikke cachet i denne browser endnu, og du er offline.\n\nBrug 'Udskriv / Gem som A4 PDF' — den er indbygget og virker 100% offline!"
        : "PNG-billedmodulet (html2canvas) er ikke indlæst endnu — brug 'Udskriv / Gem som A4 PDF'.");
      return;
    }
    dlMenuBtn.disabled = true;
    dlMenuBtn.textContent = "⏳ Genererer PNG...";
    try {
      const repLogo = sheetEl.querySelector("#reportSheetLogoImg");
      if (repLogo && !repLogo.classList.contains("hidden") && repLogo.complete && repLogo.naturalWidth > 0 && !String(repLogo.src || "").startsWith("data:")) {
        try {
          const tmpC = document.createElement("canvas");
          tmpC.width = repLogo.naturalWidth;
          tmpC.height = repLogo.naturalHeight;
          tmpC.getContext("2d").drawImage(repLogo, 0, 0);
          repLogo.src = tmpC.toDataURL("image/png");
        } catch {}
      }
      const canvas = await window.html2canvas(sheetEl, { scale: 2, backgroundColor: "#ffffff", useCORS: true, allowTaint: true });
      const link = document.createElement("a");
      const safeName = (athlete.profile?.name || "feedback").replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, "_");
      link.download = `${safeName}_feedbackark.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    } finally {
      dlMenuBtn.disabled = false;
      dlMenuBtn.textContent = "📥 Download ▾";
    }
  };
}

// ==================== BATCH TEAM FEEDBACK EXPORT MODAL (SAMLET A4 PDF / PNG-ZIP) ====================
export function openBatchFeedbackModal({ state, team, initialMode = "pdf" }) {
  if (!state || !team) return;
  const members = (state.athletes || [])
    .filter((a) => {
      if (a.profile?.archived) return false;
      if (!state.labSettings?.showExamples && a.profile?.category === "Eksempel") return false;
      return (a.profile?.tags || []).some((t) => t.toLowerCase() === String(team.tag || team.name || "").toLowerCase());
    })
    .sort((a, b) => (a.profile?.name || "").localeCompare(b.profile?.name || "", "da"));

  // Discover all distinct round labels across the team
  const roundMap = new Map();
  for (const ath of members) {
    for (const t of ath.tests || []) {
      if (t.invalidTest) continue;
      const lbl = (t.roundLabel || shortDateDa(t.date) || t.name || "Test").trim();
      const key = lbl.toLowerCase();
      if (!roundMap.has(key)) roundMap.set(key, { key, label: lbl, date: t.date || "" });
    }
  }
  const allRounds = Array.from(roundMap.values()).sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  let skipEmpty = true;
  let cmpMode = "first_to_last";
  const excludedRoundKeys = new Set();

  let backdrop = document.getElementById("batchFeedbackModalBackdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "batchFeedbackModalBackdrop";
    backdrop.className = "modal-backdrop no-print";
    document.body.appendChild(backdrop);
  }

  const getFilteredTestsForAthlete = (ath) => {
    return (ath.tests || [])
      .filter((t) => {
        if (t.invalidTest) return false;
        const lbl = (t.roundLabel || shortDateDa(t.date) || t.name || "Test").trim().toLowerCase();
        return !excludedRoundKeys.has(lbl);
      })
      .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  };

  const getTargetAthletes = () => {
    return members
      .map((ath) => ({ ath, tests: getFilteredTestsForAthlete(ath) }))
      .filter((x) => !skipEmpty || x.tests.length > 0);
  };

  const closeModal = () => {
    backdrop.classList.add("hidden");
  };

  const renderModal = () => {
    const targets = getTargetAthletes();
    backdrop.classList.remove("hidden");
    backdrop.innerHTML = `
      <div class="modal-card" style="max-width:540px;">
        <div class="modal-header">
          <div>
            <h2>📥 Download feedbackark — ${esc(team.name)}</h2>
            <p class="card-sub">${targets.length} af ${members.length} deltagere klar til eksport</p>
          </div>
          <button type="button" id="bfCloseBtn" class="btn btn-ghost btn-xs">✕</button>
        </div>

        <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
          <label class="checkbox-inline" style="font-weight:700;">
            <input type="checkbox" id="bfSkipEmptyChk" ${skipEmpty ? "checked" : ""} />
            <span>Spring tomme over (kun elever med mindst 1 valgt testrunde)</span>
          </label>

          ${allRounds.length >= 2 ? `
            <div>
              <div style="font-size:11.5px;font-weight:800;color:#475569;margin-bottom:5px;">Sammenligning (Forskel &amp; %):</div>
              <div class="file-mode-switch">
                <button type="button" class="file-mode-btn ${cmpMode === "first_to_last" ? "active" : ""}" data-bfcmp="first_to_last">Første → Seneste</button>
                <button type="button" class="file-mode-btn ${cmpMode === "prev_to_last" ? "active" : ""}" data-bfcmp="prev_to_last">Forrige → Seneste</button>
              </div>
            </div>
          ` : ""}

          ${allRounds.length ? `
            <div>
              <div style="font-size:11.5px;font-weight:800;color:#475569;margin-bottom:5px;">Medtag runder:</div>
              <div class="cmp-pills-group">
                ${allRounds.map((r, i) => {
                  const on = !excludedRoundKeys.has(r.key);
                  return `<button type="button" class="filter-chip ${on ? "active" : ""}" data-bfrk="${esc(r.key)}">${on ? "✓ " : ""}#${i + 1} ${esc(r.label)}</button>`;
                }).join("")}
              </div>
            </div>
          ` : `<p class="help-text">Der er ingen testrunder på dette hold endnu.</p>`}

          <div id="bfProgressWrap" class="batch-fb-progress hidden">
            <div id="bfProgressText" style="font-size:12px;font-weight:800;color:#0369a1;">Forbereder...</div>
            <div class="batch-fb-progress-bar"><div id="bfProgressFill" class="batch-fb-progress-fill"></div></div>
          </div>

          <div class="flex-between mt-4" style="padding-top:10px;border-top:1px solid #e2e8f0;">
            <button type="button" id="bfCancelBtn" class="btn btn-ghost btn-sm">Luk</button>
            <div class="btn-group">
              <button type="button" id="bfRunZipBtn" class="btn ${initialMode === "zip" ? "btn-primary" : "btn-secondary"} btn-sm" ${!targets.length ? "disabled" : ""}>
                📦 PNG'er (ZIP)
              </button>
              <button type="button" id="bfRunPdfBtn" class="btn ${initialMode !== "zip" ? "btn-primary" : "btn-secondary"} btn-sm" ${!targets.length ? "disabled" : ""}>
                🖨️ A4 PDF / Print (${targets.length})
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    backdrop.querySelector("#bfCloseBtn").onclick = closeModal;
    backdrop.querySelector("#bfCancelBtn").onclick = closeModal;
    backdrop.onclick = (e) => { if (e.target === backdrop) closeModal(); };

    backdrop.querySelector("#bfSkipEmptyChk").onchange = (e) => {
      skipEmpty = e.target.checked;
      renderModal();
    };
    backdrop.querySelectorAll("[data-bfcmp]").forEach((btn) => {
      btn.onclick = () => { cmpMode = btn.dataset.bfcmp; renderModal(); };
    });
    backdrop.querySelectorAll("[data-bfrk]").forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.bfrk;
        if (excludedRoundKeys.has(k)) excludedRoundKeys.delete(k);
        else if (allRounds.length - excludedRoundKeys.size > 1) excludedRoundKeys.add(k);
        renderModal();
      };
    });

    // Action 1: Combined A4 PDF / Print
    backdrop.querySelector("#bfRunPdfBtn").onclick = async () => {
      const list = getTargetAthletes();
      if (!list.length) return;
      const logoSrc = await resolveLogoForReport(state);

      let mount = document.getElementById("batchPrintMount");
      if (!mount) {
        mount = document.createElement("div");
        mount.id = "batchPrintMount";
        document.body.appendChild(mount);
      }
      mount.innerHTML = list.map(({ ath, tests }) => `
        <div class="batch-print-page">
          ${buildFeedbackSheetHtml({ state, athlete: ath, testsToShow: tests, compareMode: cmpMode, logoSrc })}
        </div>
      `).join("");

      closeModal();
      document.body.classList.add("is-batch-printing");
      const cleanup = () => {
        document.body.classList.remove("is-batch-printing");
        mount.innerHTML = "";
        window.removeEventListener("afterprint", cleanup);
      };
      window.addEventListener("afterprint", cleanup);
      setTimeout(() => {
        window.print();
        // Safety fallback in browsers where afterprint doesn't fire reliably
        setTimeout(() => {
          if (document.body.classList.contains("is-batch-printing")) cleanup();
        }, 1500);
      }, 120);
    };

    // Action 2: Individual PNGs in one ZIP
    backdrop.querySelector("#bfRunZipBtn").onclick = async () => {
      const list = getTargetAthletes();
      if (!list.length) return;
      if (typeof window.html2canvas !== "function") {
        alert(typeof navigator !== "undefined" && navigator.onLine === false
          ? "📴 PNG-billedmodulet er ikke cachet i denne browser endnu, og du er offline.\n\nBrug 'Samlet A4 PDF / Udskriv' til venstre — den virker 100% offline!"
          : "PNG-billedmodulet (html2canvas) kunne ikke indlæses — brug 'Samlet A4 PDF / Udskriv' i stedet.");
        return;
      }

      const progWrap = backdrop.querySelector("#bfProgressWrap");
      const progText = backdrop.querySelector("#bfProgressText");
      const progFill = backdrop.querySelector("#bfProgressFill");
      const btnPdf = backdrop.querySelector("#bfRunPdfBtn");
      const btnZip = backdrop.querySelector("#bfRunZipBtn");
      btnPdf.disabled = true;
      btnZip.disabled = true;
      progWrap.classList.remove("hidden");

      const logoSrc = await resolveLogoForReport(state);
      const stage = document.createElement("div");
      stage.style.cssText = "position:fixed;left:-10000px;top:0;width:1040px;background:#ffffff;z-index:-1;pointer-events:none;";
      document.body.appendChild(stage);

      const zipEntries = [];
      const usedNames = new Set();
      try {
        for (let i = 0; i < list.length; i++) {
          const { ath, tests } = list[i];
          const nm = ath.profile?.name || `Udover_${i + 1}`;
          progText.textContent = `Genererer PNG ${i + 1} af ${list.length}: ${nm}...`;
          progFill.style.width = `${Math.round(((i + 0.3) / list.length) * 100)}%`;

          stage.innerHTML = buildFeedbackSheetHtml({ state, athlete: ath, testsToShow: tests, compareMode: cmpMode, logoSrc });
          const sheetNode = stage.firstElementChild;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

          const canvas = await window.html2canvas(sheetNode, { scale: 2, backgroundColor: "#ffffff", useCORS: true, allowTaint: true });
          const pngBytes = dataUrlToUint8Array(canvas.toDataURL("image/png"));
          let baseSafe = nm.replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, "_").replace(/^_+|_+$/g, "") || `udover_${i + 1}`;
          let fn = `${baseSafe}_feedback.png`;
          let dup = 2;
          while (usedNames.has(fn.toLowerCase())) {
            fn = `${baseSafe}_${dup++}_feedback.png`;
          }
          usedNames.add(fn.toLowerCase());
          zipEntries.push({ name: fn, data: pngBytes });
          progFill.style.width = `${Math.round(((i + 1) / list.length) * 100)}%`;
        }

        progText.textContent = `Pakker ${zipEntries.length} PNG-filer i ZIP...`;
        const zipBlob = buildUncompressedZipBlob(zipEntries);
        const a = document.createElement("a");
        const safeTeam = String(team.name || "hold").replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, "_");
        a.href = URL.createObjectURL(zipBlob);
        a.download = `${safeTeam}_feedbackark.zip`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        progText.textContent = `✓ Færdig! ${zipEntries.length} feedbackark downloadet som ZIP.`;
      } catch (err) {
        alert("Fejl under PNG-eksport: " + (err?.message || err));
      } finally {
        stage.remove();
        btnPdf.disabled = false;
        btnZip.disabled = false;
      }
    };
  };

  renderModal();
}
