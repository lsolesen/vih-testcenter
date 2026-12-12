// js/views/analysis-view.js — Interaktiv Kraftplatform-analyse med visuelle streger (IMTP RFD 0-100/0-250ms, CMJ 4 faser, Drop Jump kontakt & svæv)
import { getModuleById, recomputeTestSessionMetrics } from "../storage.js?v=43";
import { analyzeForceTrial } from "../acp-parser.js?v=43";
import { renderForceCurveSvg } from "../charts-svg.js?v=43";
import { openSingleResultIpadQrModal } from "../forceplate-live.js?v=43";

let uiSelectedModId = null;
let uiSelectedTrialId = null;
let uiShowPower = true;

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function setAnalysisFocusModule(modId) {
  uiSelectedModId = modId;
  uiSelectedTrialId = null;
}

export function renderAnalysisView({ container, state, athlete, test, onMutate }) {
  if (!container) return;
  if (!athlete || !test) {
    container.innerHTML = `<div class="card"><div class="card-body"><p class="help-text">Vælg en udøver og en test først.</p></div></div>`;
    return;
  }

  const modsWithCurves = Object.entries(test.trialsByModule || {})
    .filter(([, obj]) => Array.isArray(obj?.trials) && obj.trials.some((t) => (t.rowsEncoded || []).length > 10))
    .map(([modId, obj]) => ({ modId, modDef: getModuleById(modId, state.labSettings), obj }));

  if (!modsWithCurves.length) {
    container.innerHTML = `
      <div class="card">
        <div class="card-header"><h2>📈 Kraftplatform-analyse med visuelle streger</h2></div>
        <div class="card-body">
          <p class="help-text">
            Der er endnu ikke importeret nogen <code>.acp</code>-filer fra kraftplatformen på denne testrunde.<br/>
            Gå til fanen <strong>📊 Data</strong> og træk dine <strong>IMTP</strong>, <strong>CMJ</strong> eller <strong>Drop Jump</strong> <code>.acp</code>-filer ind (eller skift til eksempeludøveren <strong>Clara W.</strong> i topbaren for at se en fuld 200 Hz kurveanalyse med det samme!).
          </p>
        </div>
      </div>
    `;
    return;
  }

  if (!uiSelectedModId || !modsWithCurves.some((m) => m.modId === uiSelectedModId)) {
    uiSelectedModId = modsWithCurves[0].modId;
  }
  const activeEntry = modsWithCurves.find((m) => m.modId === uiSelectedModId);
  const trials = activeEntry.obj.trials;
  if (!uiSelectedTrialId || !trials.some((t) => t.id === uiSelectedTrialId)) {
    uiSelectedTrialId = activeEntry.obj.bestTrialId || trials[0].id;
  }
  const activeTrial = trials.find((t) => t.id === uiSelectedTrialId) || trials[0];
  const bw = Number(test.weightKg) || Number(activeTrial.bodyMassKg) || 60;
  const analysis = analyzeForceTrial(activeTrial, {
    bodyMassKg: bw,
    heightMode: test.heightMode || "flight",
    addBodyWeight: Boolean(test.imtpAddBodyWeight),
    moduleId: uiSelectedModId
  });
  const mk = analysis?.markers || {};
  const kind = analysis?.kind || activeTrial.kind || "cmj";

  const svgMarkup = renderForceCurveSvg(activeTrial, {
    bodyMassKg: bw,
    heightMode: test.heightMode || "flight",
    addBodyWeight: Boolean(test.imtpAddBodyWeight),
    showPowerOverlay: uiShowPower
  });

  container.innerHTML = `
    <div class="analysis-subtabs-bar">
      ${modsWithCurves.map((m) => `
        <button type="button" class="analysis-subtab-btn ${m.modId === uiSelectedModId ? "active" : ""}" data-pickmod="${esc(m.modId)}">
          ⚡ ${esc(m.modDef?.name || m.modId)} (${m.obj.trials.length} forsøg)
        </button>
      `).join("")}
    </div>

    <div class="card mb-12">
      <div class="card-header">
        <div>
          <h2>📈 ${esc(activeEntry.modDef?.name || uiSelectedModId)} — Visuel fase- &amp; streganalyse</h2>
          <p class="card-sub">Fil: <code>${esc(activeTrial.fileName || activeTrial.label)}</code> · Klik direkte på kurven (eller brug feltet herunder) hvis du vil finjustere startstregen (<code>t0</code>).</p>
        </div>

        <div class="btn-group">
          <button type="button" id="anShowResultIpadQrBtn" class="btn btn-primary btn-xs" style="padding:5px 10px;" title="Scan med iPad ved kraftplatformen for at vise udøverens seneste kurve, streger & scoreboard">
            📺 Vis på Resultat-iPad (QR)
          </button>
          ${kind !== "imtp" ? `
            <div class="file-mode-switch" title="Vælg beregningsmetode for hoppehøjde">
              <button type="button" class="file-mode-btn ${(test.heightMode || "flight") === "flight" ? "active" : ""}" data-hmode="flight">Svævetid (1/8·g·t²)</button>
              <button type="button" class="file-mode-btn ${test.heightMode === "acp2" ? "active" : ""}" data-hmode="acp2">AccuPower / Impuls</button>
            </div>
            <label class="checkbox-inline" style="font-weight:700;">
              <input type="checkbox" id="anTogglePowerChk" ${uiShowPower ? "checked" : ""} />
              <span style="color:#7e22ce;">Vis Power (W) kurve</span>
            </label>
          ` : `
            <label class="checkbox-inline" style="font-weight:700;">
              <input type="checkbox" id="anImtpAddBwChk" ${test.imtpAddBodyWeight ? "checked" : ""} />
              <span>+ Tillæg kropsvægt (${Math.round(bw * 9.81)} N)</span>
            </label>
          `}
        </div>
      </div>

      <div class="card-body">
        <!-- Trial switcher pills -->
        <div class="flex-between mb-10">
          <div class="trial-pills-bar">
            ${trials.map((tr, i) => `
              <button type="button" class="trial-pill ${tr.id === activeTrial.id ? "is-selected" : ""} ${tr.id === activeEntry.obj.bestTrialId ? "is-best" : ""}" data-antrial="${esc(tr.id)}">
                Forsøg #${i + 1}${tr.id === activeEntry.obj.bestTrialId ? " ★ Bedst" : ""} (${esc(tr.fileName || tr.label)})
              </button>
            `).join("")}
          </div>

          ${kind !== "dj" ? `
            <div style="display:inline-flex;align-items:center;gap:6px;">
              <label style="font-size:11.5px;font-weight:700;color:#475569;">Start-streg (t0):</label>
              <input type="number" step="0.005" id="anCustomOnsetInp" class="compact-input" style="width:78px;" value="${esc(mk.onsetSec ?? "")}" />
              <button type="button" id="anAutoOnsetBtn" class="btn btn-secondary btn-xs">Auto-find t0</button>
            </div>
          ` : ""}
        </div>

        <div class="timeline-chart-wrap" id="forceSvgHost">
          ${svgMarkup}
        </div>

        <!-- Visual Legend explaining every line ("streg") drawn on the graph -->
        <div class="force-phase-legend mt-10">
          ${kind === "imtp" ? `
            <span class="fp-tag" style="background:#fef2f2;border-color:#fca5a5;color:#991b1b;">┃ Rød lodret streg: Træk-start t0 (${mk.onsetSec}s)</span>
            <span class="fp-tag" style="background:#dcfce7;border-color:#86efac;color:#166534;">╱ Grøn hældning: RFD 0-100 ms (${analysis?.metrics?.imtp_rfd_100} N/s)</span>
            <span class="fp-tag" style="background:#ffedd5;border-color:#fdba74;color:#9a3412;">╱ Orange hældning: RFD 0-250 ms (${analysis?.metrics?.imtp_rfd_250} N/s)</span>
            <span class="fp-tag" style="background:#e0f2fe;border-color:#7dd3fc;color:#075985;">● Blå topmarkør: Max Force (${analysis?.metrics?.imtp_max_force_n} N @ ${mk.peakSec}s)</span>
          ` : kind === "sj" ? `
            <span class="fp-tag" style="background:#e0f2fe;border-color:#7dd3fc;color:#075985;">▮ Blå koncentrisk afsæt: TimeCon (${analysis?.metrics?.sj_fp_time_con}s)</span>
            <span class="fp-tag" style="background:#dcfce7;border-color:#86efac;color:#166534;">▮ Grøn svæv: TimeSvæve (${analysis?.metrics?.sj_fp_time_flight}s → ${analysis?.metrics?.sj_fp_height} cm)</span>
            ${mk.hadDipWarning ? `<span class="fp-tag" style="background:#fef2f2;border-color:#fca5a5;color:#991b1b;">⚠️ OBS: Lille countermovement-dyk før afsæt registreret</span>` : ""}
          ` : kind === "cmj" ? `
            <span class="fp-tag" style="background:#fef9c3;border-color:#fde047;color:#854d0e;">▮ Gul: TimeEccAcc (${analysis?.metrics?.cmj_fp_time_ecc_acc ?? analysis?.metrics?.abalakov_fp_time_ecc_acc}s)</span>
            <span class="fp-tag" style="background:#ffedd5;border-color:#fdba74;color:#9a3412;">▮ Orange: TimeEccDec (${analysis?.metrics?.cmj_fp_time_ecc_dec ?? analysis?.metrics?.abalakov_fp_time_ecc_dec}s)</span>
            <span class="fp-tag" style="background:#e0f2fe;border-color:#7dd3fc;color:#075985;">▮ Blå: TimeCon (${analysis?.metrics?.cmj_fp_time_con ?? analysis?.metrics?.abalakov_fp_time_con}s)</span>
            <span class="fp-tag" style="background:#dcfce7;border-color:#86efac;color:#166534;">▮ Grøn: TimeSvæve (${analysis?.metrics?.cmj_fp_time_flight ?? analysis?.metrics?.abalakov_fp_time_flight}s → ${analysis?.metrics?.cmj_fp_height ?? analysis?.metrics?.abalakov_fp_height} cm)</span>
            <span class="fp-tag" style="background:#faf5ff;border-color:#d8b4fe;color:#6b21a8;">┈ Lilla: Før-afsæt Power (+${analysis?.metrics?.cmj_fp_max_pos_power ?? analysis?.metrics?.abalakov_fp_max_pos_power} / ${analysis?.metrics?.cmj_fp_max_neg_power ?? analysis?.metrics?.abalakov_fp_max_neg_power} W)</span>
          ` : `
            <span class="fp-tag" style="background:#e0f2fe;border-color:#7dd3fc;color:#075985;">▮ Blå kontaktzone: TimeTotal (${analysis?.metrics?.dj_contact_time}s)</span>
            <span class="fp-tag" style="background:#dcfce7;border-color:#86efac;color:#166534;">▮ Grøn svævezone: TimeSvæve (${analysis?.metrics?.dj_flight_time}s → ${analysis?.metrics?.dj_height} cm)</span>
            <span class="fp-tag" style="background:#f1f5f9;border-color:#cbd5e1;color:#0f1d2d;">⚡ TimeSvæve/TimeTotal: ${analysis?.metrics?.dj_flight_contact_ratio} · RSI: ${analysis?.metrics?.dj_rsi} m/s</span>
          `}
        </div>
      </div>
    </div>

    <!-- Comparison table across all imported trials in this module -->
    <div class="card">
      <div class="card-header"><h2>📋 Alle analyserede nøgletal pr. forsøg (${esc(activeEntry.modDef?.shortName || uiSelectedModId)})</h2></div>
      <div class="card-body table-responsive">
        <table class="data-table">
          <thead>
            <tr>
              <th>Forsøg</th>
              ${(activeEntry.modDef?.fields || []).filter((f) => f.key !== "dsi_ratio").map((f) => `<th>${esc(f.label)}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${trials.map((tr, idx) => {
              const res = analyzeForceTrial(tr, { bodyMassKg: bw, heightMode: test.heightMode || "flight", addBodyWeight: Boolean(test.imtpAddBodyWeight), moduleId: uiSelectedModId });
              const tm = res?.metrics || tr.metrics || {};
              const isBest = tr.id === activeEntry.obj.bestTrialId;
              return `
                <tr style="${tr.id === activeTrial.id ? "background:#f0f9ff;font-weight:700;" : ""}">
                  <td><strong>#${idx + 1}</strong> ${isBest ? `<span class="badge badge-success">★ Bedst</span>` : ""} <span class="help-text">${esc(tr.fileName || "")}</span></td>
                  ${(activeEntry.modDef?.fields || []).filter((f) => f.key !== "dsi_ratio").map((f) => {
                    const v = tm[f.key];
                    return `<td class="mono">${v !== undefined && v !== null ? Number(v).toFixed(f.dec ?? 1).replace(".", ",") : "–"}</td>`;
                  }).join("")}
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const resQrBtn = container.querySelector("#anShowResultIpadQrBtn");
  if (resQrBtn) {
    resQrBtn.onclick = () => {
      openSingleResultIpadQrModal({
        state,
        athlete,
        test,
        moduleId: uiSelectedModId,
        onRemoteBioUpdated: (ath) => onMutate({ athlete: ath, rerender: true })
      });
    };
  }

  container.querySelectorAll("[data-pickmod]").forEach((btn) => {
    btn.onclick = () => {
      uiSelectedModId = btn.dataset.pickmod;
      uiSelectedTrialId = null;
      renderAnalysisView({ container, state, athlete, test, onMutate });
    };
  });

  container.querySelectorAll("[data-antrial]").forEach((btn) => {
    btn.onclick = () => {
      uiSelectedTrialId = btn.dataset.antrial;
      renderAnalysisView({ container, state, athlete, test, onMutate });
    };
  });

  container.querySelectorAll("[data-hmode]").forEach((btn) => {
    btn.onclick = () => {
      test.heightMode = btn.dataset.hmode;
      recomputeTestSessionMetrics(test, state.labSettings);
      onMutate({ athlete, rerender: true });
    };
  });

  const pwrChk = container.querySelector("#anTogglePowerChk");
  if (pwrChk) {
    pwrChk.onchange = () => {
      uiShowPower = pwrChk.checked;
      renderAnalysisView({ container, state, athlete, test, onMutate });
    };
  }

  const bwChk = container.querySelector("#anImtpAddBwChk");
  if (bwChk) {
    bwChk.onchange = () => {
      test.imtpAddBodyWeight = bwChk.checked;
      recomputeTestSessionMetrics(test, state.labSettings);
      onMutate({ athlete, rerender: true });
    };
  }

  const onsetInp = container.querySelector("#anCustomOnsetInp");
  if (onsetInp) {
    onsetInp.onchange = () => {
      const val = Number(String(onsetInp.value).replace(",", "."));
      activeTrial.customOnsetSec = Number.isFinite(val) ? val : null;
      recomputeTestSessionMetrics(test, state.labSettings);
      onMutate({ athlete, rerender: true });
    };
  }

  const autoBtn = container.querySelector("#anAutoOnsetBtn");
  if (autoBtn) {
    autoBtn.onclick = () => {
      activeTrial.customOnsetSec = null;
      recomputeTestSessionMetrics(test, state.labSettings);
      onMutate({ athlete, rerender: true });
    };
  }

  // Click directly on SVG curve to move t0 onset line!
  const svgEl = container.querySelector("#forceSvgHost svg.force-interactive-svg");
  if (svgEl && kind !== "dj") {
    svgEl.onclick = (e) => {
      const rect = svgEl.getBoundingClientRect();
      const vbW = Number(svgEl.dataset.width) || 860;
      const padL = Number(svgEl.dataset.padl) || 56;
      const plotW = Number(svgEl.dataset.plotw) || 750;
      const tMin = Number(svgEl.dataset.tmin) || 0;
      const tMax = Number(svgEl.dataset.tmax) || 4;
      const svgX = ((e.clientX - rect.left) / rect.width) * vbW;
      if (svgX < padL || svgX > padL + plotW) return;
      const clickedT = +(tMin + ((svgX - padL) / plotW) * (tMax - tMin)).toFixed(3);
      activeTrial.customOnsetSec = clickedT;
      recomputeTestSessionMetrics(test, state.labSettings);
      onMutate({ athlete, rerender: true });
    };
  }
}
