// js/views/profile-view.js — Styrke/Power-profil (DSI-balance, Asymmetri & Udviklingsgrafer på tværs af retests)
import { getAllTestModules } from "../storage.js?v=70";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderTrendSvg(points, { unit = "", dir = "higher", width = 460, height = 175 } = {}) {
  if (points.length < 2) return "";
  const padL = 46, padR = 20, padT = 22, padB = 32;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const vals = points.map((p) => p.val);
  let minV = Math.min(...vals), maxV = Math.max(...vals);
  const padV = (maxV - minV) * 0.22 || Math.abs(maxV) * 0.08 || 1;
  minV -= padV; maxV += padV;

  const xOf = (i) => padL + (i / (points.length - 1)) * plotW;
  const yOf = (v) => padT + plotH - ((v - minV) / (maxV - minV)) * plotH;

  const poly = points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.val).toFixed(1)}`).join(" ");
  const first = points[0].val;
  const last = points[points.length - 1].val;
  const improved = dir === "lower" ? last < first : dir === "higher" ? last > first : true;
  const stroke = improved ? "#16a34a" : "#0284c7";

  return `
    <svg class="svg-chart" viewBox="0 0 ${width} ${height}">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#e2e8f0" rx="4"/>
      <polyline fill="none" stroke="${stroke}" stroke-width="2.6" points="${poly}"/>
      ${points.map((p, i) => `
        <circle cx="${xOf(i).toFixed(1)}" cy="${yOf(p.val).toFixed(1)}" r="4.8" fill="${stroke}" stroke="#fff" stroke-width="1.6"/>
        <text x="${xOf(i).toFixed(1)}" y="${(yOf(p.val) - 8).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="800" fill="#0f1d2d" font-family="monospace">${p.fmt}</text>
        <text x="${xOf(i).toFixed(1)}" y="${height - 10}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#475569">${esc(p.label)}</text>
      `).join("")}
    </svg>
  `;
}

export function renderProfileView({ container, state, athlete, test }) {
  if (!container) return;
  if (!athlete || !test) {
    container.innerHTML = `<div class="card"><div class="card-body"><p class="help-text">Ingen testrunder på denne udøver endnu — opret en ny testrunde i topbaren.</p></div></div>`;
    return;
  }

  const validTests = (athlete.tests || []).filter((t) => !t.invalidTest).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const m = test.metrics || {};
  const dsi = typeof m.dsi_ratio === "number" ? m.dsi_ratio : null;
  const agR = typeof m.agility_right === "number" ? m.agility_right : null;
  const agL = typeof m.agility_left === "number" ? m.agility_left : null;

  let dsiAdvice = "";
  if (dsi !== null) {
    if (dsi < 0.60) {
      dsiAdvice = `<strong>DSI = ${dsi.toFixed(2).replace(".", ",")} (&lt; 0,60 — Styrke-dominant):</strong> Udøveren har et højt maksimalt kraftpotentiale i IMTP i forhold til det, der udnyttes i CMJ. Prioritér <strong>ballistisk træning, plyometri og hurtig kraftudvikling (RFD)</strong>.`;
    } else if (dsi <= 0.80) {
      dsiAdvice = `<strong>DSI = ${dsi.toFixed(2).replace(".", ",")} (0,60–0,80 — Velbalanceret profil):</strong> Fin balance mellem maksimal isometrisk styrke og dynamisk kraftudvikling i afsættet. Vedligehold både tung styrke og eksplosiv power.`;
    } else {
      dsiAdvice = `<strong>DSI = ${dsi.toFixed(2).replace(".", ",")} (&gt; 0,80 — Eksplosiv / Styrke-loft):</strong> Udøveren udnytter en meget stor andel af sin maksimale styrke i springet. For at løfte power-loftet yderligere anbefales fokus på <strong>tung maksimal styrketræning</strong>.`;
    }
  }

  // Collect metrics with >= 2 valid test rounds for longitudinal progression charts
  const allMods = getAllTestModules(state.labSettings);
  const trendCards = [];
  const seenKeys = new Set();
  for (const mod of allMods) {
    for (const f of mod.fields || []) {
      if (seenKeys.has(f.key)) continue;
      seenKeys.add(f.key);
      const pts = [];
      for (const t of validTests) {
        const val = t.metrics?.[f.key];
        if (typeof val === "number" && Number.isFinite(val)) {
          pts.push({
            label: t.roundLabel || t.name || t.date,
            val,
            fmt: val.toFixed(f.dec ?? 1).replace(".", ",")
          });
        }
      }
      if (pts.length >= 2) {
        const delta = pts[pts.length - 1].val - pts[0].val;
        const pct = pts[0].val !== 0 ? (delta / Math.abs(pts[0].val)) * 100 : 0;
        const good = f.dir === "lower" ? delta < 0 : f.dir === "higher" ? delta > 0 : false;
        trendCards.push({ mod, f, pts, delta, pct, good });
      }
    }
  }

  container.innerHTML = `
    <div class="grid-2col mb-12">
      <!-- Card 1: Dynamic Strength Index & Strength/Speed Balance -->
      <div class="card">
        <div class="card-header"><h2>⚡ Styrke- &amp; Eksplosivitetsprofil (${esc(test.name)})</h2></div>
        <div class="card-body">
          ${dsi !== null ? `
            <div class="mb-12">
              <div class="flex-between mb-4">
                <strong>Dynamic Strength Index (CMJ Max Force / IMTP Max Force)</strong>
                <span class="badge badge-success mono" style="font-size:13px;">${dsi.toFixed(2).replace(".", ",")}</span>
              </div>
              <div class="util-gauge-track" style="height:14px;">
                <div class="util-gauge-fill" style="width:${Math.min(100, Math.round((dsi / 1.1) * 100))}%;background:linear-gradient(90deg,#0284c7,#16a34a,#d97706);"></div>
              </div>
              <div class="flex-between help-text mt-4" style="font-size:11px;">
                <span>&lt; 0,60: Træn eksplosivitet</span>
                <span>0,60 – 0,80: Optimal balance</span>
                <span>&gt; 0,80: Træn max styrke</span>
              </div>
            </div>
            <div class="coach-insight-box">${dsiAdvice}</div>
          ` : `
            <p class="help-text">Når både <strong>IMTP</strong> og <strong>CMJ (Kraftplatform)</strong> er målt i samme testrunde, vises udøverens <strong>Dynamic Strength Index (DSI)</strong> og konkrete træningsanbefalinger her.</p>
          `}

          ${agR !== null && agL !== null ? `
            <div class="divider"></div>
            <div>
              <div class="flex-between mb-4">
                <strong>Agility Højre vs. Venstre symmetri</strong>
                <span class="badge ${(m.agility_asym_pct || 0) <= 3 ? "badge-success" : "badge-warning"}">
                  Asymmetri: ${(m.agility_asym_pct || 0).toFixed(1).replace(".", ",")} %
                </span>
              </div>
              <div class="help-text">Højre: <strong>${agR.toFixed(2).replace(".", ",")} s</strong> · Venstre: <strong>${agL.toFixed(2).replace(".", ",")} s</strong> (under 3–4 % forskel regnes som symmetrisk retningsskifte).</div>
            </div>
          ` : ""}
        </div>
      </div>

      <!-- Card 2: Key Ratios & Relative Capacities -->
      <div class="card">
        <div class="card-header"><h2>🎯 Relative nøgletal i aktuel testrunde</h2></div>
        <div class="card-body">
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">
            <div class="ilk-kpi">
              <span class="ilk-lbl">IMTP Relativ styrke</span>
              <span class="ilk-val">${m.imtp_rel_strength ? `${m.imtp_rel_strength.toFixed(2).replace(".", ",")} × BW` : "–"}</span>
            </div>
            <div class="ilk-kpi">
              <span class="ilk-lbl">CMJ Hoppehøjde</span>
              <span class="ilk-val">${m.cmj_fp_height ? `${m.cmj_fp_height.toFixed(1).replace(".", ",")} cm (Kraft)` : m.cmj_mat_height ? `${m.cmj_mat_height.toFixed(1).replace(".", ",")} cm (Måtte)` : "–"}</span>
            </div>
            <div class="ilk-kpi">
              <span class="ilk-lbl">5m Sprint Acceleration Power</span>
              <span class="ilk-val">${m.sprint_5m_power ? `${m.sprint_5m_power} W` : "–"}</span>
            </div>
            <div class="ilk-kpi">
              <span class="ilk-lbl">Estimeret Kondital (Yo-Yo)</span>
              <span class="ilk-val">${m.yoyo_ir2_vo2 ? `${m.yoyo_ir2_vo2.toFixed(1).replace(".", ",")} (IR2)` : m.yoyo_ir1_vo2 ? `${m.yoyo_ir1_vo2.toFixed(1).replace(".", ",")} (IR1)` : "–"}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Longitudinal Retest Progression Charts -->
    <div class="card">
      <div class="card-header">
        <div>
          <h2>📈 Udvikling på tværs af testrunder (${validTests.length} gyldige runder)</h2>
          <p class="card-sub">Hver graf sammenligner udelukkende identiske testparametre over tid.</p>
        </div>
      </div>
      <div class="card-body">
        ${trendCards.length ? `
          <div class="cmp-metric-charts-grid">
            ${trendCards.map((tc) => `
              <div class="cmp-metric-chart-card">
                <div class="flex-between mb-4">
                  <strong style="font-size:12.8px;">${esc(tc.mod.shortName)}: ${esc(tc.f.label)}</strong>
                  <span class="badge ${tc.good ? "badge-success" : "badge-neutral"}">
                    ${tc.delta >= 0 ? "+" : ""}${tc.delta.toFixed(tc.f.dec ?? 1).replace(".", ",")} (${tc.pct >= 0 ? "+" : ""}${tc.pct.toFixed(1).replace(".", ",")} %)
                  </span>
                </div>
                ${renderTrendSvg(tc.pts, { unit: tc.f.unit, dir: tc.f.dir })}
              </div>
            `).join("")}
          </div>
        ` : `<p class="help-text">Når udøveren har gennemført mindst 2 testrunder (retest), tegnes udviklingskurverne automatisk her.</p>`}
      </div>
    </div>
  `;
}
