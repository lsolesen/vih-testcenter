// js/views/analysis-view.js — Interaktiv Kraftplatform-analyse med visuelle streger, kurvesletning, rådata-tabel & CSV-eksport
import { getModuleById, getAllTestModules, splitFieldHeaderParts, recomputeTestSessionMetrics, getTestQcEntry, evaluateTrialSpreadOutliers, measureImtpTrialPrePullDip, moveForceTrialsToModule, recordTrialTombstone, recordClearedMetricStamp } from "../storage.js?v=70";
import { analyzeForceTrial, decodeCompactSeries, diagnoseForceTrialQuality, pickBestForceTrial } from "../acp-parser.js?v=70";
import { renderForceCurveSvg } from "../charts-svg.js?v=70";
import { openSingleResultIpadQrModal } from "../forceplate-live.js?v=70";
import { isAccuPowerBridgeEnabled, openAccuPowerLabPopup } from "../accupower-bridge.js?v=70";

let uiSelectedModId = null;
let uiSelectedTrialId = null;
let uiShowPower = true;
let uiShowRawData = false;
let uiRawOnlyEvents = false;
let uiRawShowAll = false;
const RAW_DATA_RENDER_LIMIT = 150;
let pendingDeleteTrialId = null;
let uiMoveNotice = "";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function setAnalysisFocusModule(modId) {
  uiSelectedModId = modId;
  uiSelectedTrialId = null;
  uiRawShowAll = false;
  pendingDeleteTrialId = null;
}

function fmtDaNum(v, dec = 1) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "–";
  return Number(v).toFixed(dec).replace(".", ",");
}

function diagnoseCurveTrial(trial, analysis, modId, bw = 60) {
  return diagnoseForceTrialQuality(trial, analysis, { moduleId: modId, bodyMassKg: bw }).issues;
}

// Find nærmeste indeks i tidsserien for et givet tidspunkt (sekunder)
function findClosestSampleIdx(series, targetSec) {
  if (!series.length || typeof targetSec !== "number" || !Number.isFinite(targetSec)) return -1;
  let bestIdx = 0;
  let bestDist = Math.abs(series[0].t - targetSec);
  for (let i = 1; i < series.length; i++) {
    const d = Math.abs(series[i].t - targetSec);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestDist <= 0.025 ? bestIdx : -1;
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
            Gå til fanen <strong>📊 Data &amp; Tests</strong> og træk dine <strong>IMTP</strong>, <strong>CMJ</strong> eller <strong>Drop Jump</strong> <code>.acp</code>-filer ind (eller skift til eksempeludøveren <strong>Clara W.</strong> i topbaren for at se en fuld kurveanalyse med det samme!).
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
  const selMode = activeEntry.obj.selectionMode || "best";

  const bw = Number(test.weightKg) || Number(trials[0]?.bodyMassKg) || 60;

  // Analysér alle forsøg i modulet med den opgraderede kvalitetsmotor FØR vi udpeger ★ Bedst og aktiv fane!
  const trialAnalysesMap = new Map();
  const trialQualityMap = new Map();
  const trialIssuesMap = new Map();
  for (const mEntry of modsWithCurves) {
    for (const tr of mEntry.obj.trials) {
      const trAn = analyzeForceTrial(tr, {
        bodyMassKg: bw,
        heightMode: test.heightMode || "flight",
        addBodyWeight: Boolean(test.imtpAddBodyWeight),
        moduleId: mEntry.modId
      });
      const qObj = diagnoseForceTrialQuality(tr, trAn, { moduleId: mEntry.modId, bodyMassKg: bw });
      tr.quality = qObj;
      trialAnalysesMap.set(tr.id, trAn);
      trialQualityMap.set(tr.id, qObj);
      trialIssuesMap.set(tr.id, [...qObj.issues]);
    }
    const primKey = mEntry.modDef?.primaryMetric;
    const pField = (mEntry.modDef?.fields || []).find((f) => f.key === primKey);
    const pickRes = pickBestForceTrial(mEntry.obj.trials, {
      primKey: primKey || "cmj_fp_height",
      dir: pField?.dir || "higher"
    });
    mEntry.obj.bestTrialId = pickRes.bestTrial?.id || mEntry.obj.bestTrialId || null;
    mEntry.obj.skippedHigherCriticalIds = pickRes.skippedHigherCriticalIds || [];

    if (primKey && mEntry.obj.trials.length >= 2) {
      const mSel = mEntry.obj.selectionMode || "best";
      const hasValidNonCrit = mSel === "best" && mEntry.obj.trials.some((tr) => !trialQualityMap.get(tr.id)?.hasCritical);
      const { outlierMap } = evaluateTrialSpreadOutliers(
        mEntry.obj.trials.map((tr) => {
          if (hasValidNonCrit && trialQualityMap.get(tr.id)?.hasCritical) return null;
          return trialAnalysesMap.get(tr.id)?.metrics?.[primKey] ?? tr.metrics?.[primKey];
        }),
        {
          dir: pField?.dir || "higher",
          unit: pField?.unit || "cm",
          dec: pField?.dec ?? (primKey.includes("force") ? 0 : 1),
          mode: mSel === "avg" ? "avg" : "best",
          label: mEntry.modDef?.shortName || mEntry.modId
        }
      );
      for (const [idx, outInfo] of outlierMap.entries()) {
        const trObj = mEntry.obj.trials[idx];
        if (trObj) {
          const list = trialIssuesMap.get(trObj.id) || [];
          list.push({ severity: outInfo.severity, code: "trial_spread", text: `Stor spredning ml. forsøg: ${outInfo.reason}` });
          trialIssuesMap.set(trObj.id, list);
        }
      }
    }
  }

  const bestId = activeEntry.obj.bestTrialId;
  const skippedCritIds = new Set(activeEntry.obj.skippedHigherCriticalIds || []);

  if (!uiSelectedTrialId || !trials.some((t) => t.id === uiSelectedTrialId)) {
    uiSelectedTrialId = (selMode !== "best" && selMode !== "avg" && trials.some((t) => t.id === selMode))
      ? selMode
      : (bestId || trials[0].id);
  }
  const activeTrial = trials.find((t) => t.id === uiSelectedTrialId) || trials[0];
  const activeTrialIdx = Math.max(0, trials.findIndex((t) => t.id === activeTrial.id));
  const isActivePickedForReport = (selMode === "best" && activeTrial.id === bestId) || selMode === activeTrial.id;

  const analysis = trialAnalysesMap.get(activeTrial.id);
  const mk = analysis?.markers || {};
  const kind = analysis?.kind || activeTrial.kind || "cmj";

  const svgMarkup = renderForceCurveSvg(activeTrial, {
    bodyMassKg: bw,
    heightMode: test.heightMode || "flight",
    addBodyWeight: Boolean(test.imtpAddBodyWeight),
    showPowerOverlay: uiShowPower
  });

  // VIGTIGT: Isolér kurve-advarsler 100 % pr. forsøg, så en fejl i Forsøg #2 ALDRIG smitter over på Forsøg #1!
  const sessionQc = !test.invalidTest ? getTestQcEntry(athlete, test.id, state.labSettings) : null;
  const activeTrialIssues = [...(trialIssuesMap.get(activeTrial.id) || [])];
  const isActiveSkippedHigherCrit = selMode === "best" && skippedCritIds.has(activeTrial.id);

  if (isActiveSkippedHigherCrit) {
    const bestIdx = trials.findIndex((x) => x.id === bestId);
    activeTrialIssues.unshift({
      severity: "critical",
      code: "skipped_best",
      text: `Fravalgt som ★ Bedst pga. protokolfejl (selvom rå måling er højere) — Forsøg #${bestIdx + 1} bruges som gældende resultat. Klik "✓ Brug Forsøg #${activeTrialIdx + 1} som resultat" ovenfor, hvis du vil tvinge dette forsøg igennem.`
    });
  }

  const hasStaleImtpZero = (kind === "imtp" || uiSelectedModId === "imtp") &&
    ((test.metrics?.imtp_rfd_100 === 0 || test.metrics?.imtp_rfd_250 === 0) &&
     (analysis?.metrics?.imtp_rfd_100 > 0 && analysis?.metrics?.imtp_rfd_250 > 0));

  if (hasStaleImtpZero) {
    activeTrialIssues.unshift({
      severity: "critical",
      text: `Gemt IMTP RFD på testrunden står til 0 N/s (gammel t0 = 0s), men kurven viser nu RFD 0–100ms = ${fmtDaNum(analysis.metrics.imtp_rfd_100, 0)} N/s ved t0 = ${fmtDaNum(mk.onsetSec, 3)}s — klik "Opdatér & gem nøgletal" herunder!`
    });
  }

  const hasCritCurveIssue = activeTrialIssues.some((x) => x.severity === "critical");

  // Mulige kraftplatform-målmoduler ved omkategorisering af fejlkategoriserede .acp-forsøg (f.eks. CMJ <-> Squat Jump)
  const allAcpModules = getAllTestModules(state.labSettings).filter((m) => m.supportsAcp && m.id !== uiSelectedModId);
  const jumpAcpIds = new Set(["cmj_force", "sj_force", "abalakov_force", "dj_force"]);
  const sortedReclassTargets = [...allAcpModules].sort((a, b) => {
    const aSameFam = jumpAcpIds.has(uiSelectedModId) === jumpAcpIds.has(a.id) ? 0 : 1;
    const bSameFam = jumpAcpIds.has(uiSelectedModId) === jumpAcpIds.has(b.id) ? 0 : 1;
    return aSameFam - bSameFam;
  });

  let suggestedMoveModId = "";
  if (activeTrialIssues.some((x) => x.code === "cmj_looks_like_sj") && uiSelectedModId !== "sj_force") {
    suggestedMoveModId = "sj_force";
  } else if (activeTrialIssues.some((x) => x.code === "sj_crit_dip" || x.code === "sj_warn_dip") && uiSelectedModId === "sj_force") {
    suggestedMoveModId = "cmj_force";
  }
  const suggestedMoveModDef = suggestedMoveModId ? getModuleById(suggestedMoveModId, state.labSettings) : null;

  // Rådata-serie til tabel & CSV-eksport
  const rawSeries = decodeCompactSeries(activeTrial.rowsEncoded || []);
  const sampleDt = rawSeries.length >= 2 ? (rawSeries[1].t - rawSeries[0].t) : 0;
  const approxHz = sampleDt > 0 ? Math.round(1 / sampleDt) : null;
  const durationSec = rawSeries.length ? rawSeries[rawSeries.length - 1].t : 0;

  // Markér nøgle-tidspunkter i rådatatabellen
  const eventLabelsByIdx = new Map();
  const addEvtTag = (sec, label, bg, fg) => {
    const idx = findClosestSampleIdx(rawSeries, sec);
    if (idx >= 0) {
      const arr = eventLabelsByIdx.get(idx) || [];
      arr.push({ label, bg, fg });
      eventLabelsByIdx.set(idx, arr);
    }
  };
  if (kind === "imtp") {
    if (typeof mk.prePullDipN === "number" && mk.prePullDipN >= 25 && typeof mk.prePullDipSec === "number") {
      addEvtTag(mk.prePullDipSec, `↓ Dyk (-${Math.round(mk.prePullDipN)} N)`, "#fef3c7", "#92400e");
    }
    addEvtTag(mk.onsetSec, "t0 Træk-start", "#fee2e2", "#991b1b");
    addEvtTag(mk.t100Sec, "+100 ms", "#dcfce7", "#166534");
    addEvtTag(mk.t200Sec, "+200 ms", "#f1f5f9", "#334155");
    addEvtTag(mk.t250Sec, "+250 ms", "#ffedd5", "#9a3412");
    addEvtTag(mk.peakSec, "● Max Force", "#e0f2fe", "#075985");
  } else if (kind === "cmj") {
    addEvtTag(mk.onsetSec, "t0 Start", "#fef9c3", "#854d0e");
    addEvtTag(mk.vminSec, "v_min (EccAcc→Dec)", "#ffedd5", "#9a3412");
    addEvtTag(mk.vzeroSec, "Bund (v=0)", "#e0f2fe", "#075985");
    addEvtTag(mk.takeoffSec, "Afsæt (Takeoff)", "#dcfce7", "#166534");
    addEvtTag(mk.landingSec, "Landing", "#f1f5f9", "#0f1d2d");
  } else if (kind === "sj") {
    addEvtTag(mk.onsetSec, "t0 Afsæt-start", "#e0f2fe", "#075985");
    addEvtTag(mk.takeoffSec, "Takeoff", "#dcfce7", "#166534");
    addEvtTag(mk.landingSec, "Landing", "#f1f5f9", "#0f1d2d");
  } else if (kind === "dj") {
    addEvtTag(mk.icSec, "Kontakt (IC)", "#e0f2fe", "#075985");
    addEvtTag(mk.vzeroSec, "Bund (v=0)", "#ffedd5", "#9a3412");
    addEvtTag(mk.takeoffSec, "Takeoff", "#dcfce7", "#166534");
    addEvtTag(mk.landingSec, "Landing", "#f1f5f9", "#0f1d2d");
  }

  const displayedRawRows = uiRawOnlyEvents
    ? rawSeries.map((pt, idx) => ({ pt, idx })).filter(({ idx }) => {
        for (let d = -2; d <= 2; d++) {
          if (eventLabelsByIdx.has(idx + d)) return true;
        }
        return false;
      })
    : rawSeries.map((pt, idx) => ({ pt, idx }));
  const visibleRawRows = (uiRawOnlyEvents || uiRawShowAll || displayedRawRows.length <= RAW_DATA_RENDER_LIMIT)
    ? displayedRawRows
    : displayedRawRows.slice(0, RAW_DATA_RENDER_LIMIT);

  const pendingDeleteObj = pendingDeleteTrialId ? trials.find((t) => t.id === pendingDeleteTrialId) : null;
  const pendingDeleteIdx = pendingDeleteObj ? trials.findIndex((t) => t.id === pendingDeleteObj.id) : -1;

  container.innerHTML = `
    <div class="analysis-subtabs-bar">
      ${modsWithCurves.map((m) => {
        const modFlagsHere = (!test.qcApproved && sessionQc) ? sessionQc.flags.filter((fl) => (fl.modIds || []).includes(m.modId)) : [];
        const anyTrIssues = !test.qcApproved && m.obj.trials.some((tr) => (trialIssuesMap.get(tr.id) || []).length > 0);
        const anyCritHere = modFlagsHere.some((fl) => fl.severity === "critical") ||
          (!test.qcApproved && m.obj.trials.some((tr) => (trialIssuesMap.get(tr.id) || []).some((x) => x.severity === "critical")));
        const dot = (modFlagsHere.length || anyTrIssues) ? ` <span>${anyCritHere ? "🔴" : "🟡"}</span>` : "";
        return `
          <button type="button" class="analysis-subtab-btn ${m.modId === uiSelectedModId ? "active" : ""}" data-pickmod="${esc(m.modId)}">
            ⚡ ${esc(m.modDef?.name || m.modId)} (${m.obj.trials.length} forsøg)${dot}
          </button>
        `;
      }).join("")}
    </div>

    <div class="card mb-12">
      <div class="card-header">
        <div>
          <h2>📈 ${esc(activeEntry.modDef?.name || uiSelectedModId)} — Visuel fase- &amp; streganalyse</h2>
          <p class="card-sub">Fil: <code>${esc(activeTrial.fileName || activeTrial.label)}</code> · Klik direkte på kurven (eller brug feltet herunder) hvis du vil finjustere startstregen (<code>t0</code>).</p>
        </div>

        <div class="btn-group">
          ${isAccuPowerBridgeEnabled(state.labSettings) ? `
            <button type="button" id="anOpenAccuPowerLabBtn" class="btn btn-primary btn-xs" style="padding:5px 10px;background:#0284c7;" title="Åbn AccuPower Lab og optag et nyt forsøg direkte for ${esc(athlete.profile.name)}">
              ⚡ Mål på kraftplatform
            </button>
          ` : ""}
          <button type="button" id="anShowResultIpadQrBtn" class="btn btn-secondary btn-xs" style="padding:5px 10px;" title="Scan med iPad ved kraftplatformen for at vise udøverens seneste kurve, streger & scoreboard">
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
        <!-- Trial switcher pills with direct delete (✕) & report-selection controls -->
        <div class="flex-between mb-10" style="gap:10px;flex-wrap:wrap;">
          <div class="trial-pills-bar" style="align-items:center;">
            ${trials.map((tr, i) => {
              const tIss = trialIssuesMap.get(tr.id) || [];
              const tCrit = tIss.some((x) => x.severity === "critical");
              const isSkippedCrit = selMode === "best" && skippedCritIds.has(tr.id);
              const tBadge = !test.qcApproved
                ? (tCrit ? " 🔴" : tIss.length ? " 🟡" : " 🟢")
                : "";
              const isBest = tr.id === bestId;
              const isUsedInReport = (selMode === "best" && isBest) || selMode === tr.id;
              return `
                <span class="trial-pill ${tr.id === activeTrial.id ? "is-selected" : ""} ${isBest ? "is-best" : ""}" style="${isSkippedCrit && !test.qcApproved ? "border-color:#fca5a5;background:#fef2f2;" : ""}" data-antrial="${esc(tr.id)}" ${tIss.length ? `title="${esc(tIss.map((x) => x.text).join(" | "))}"` : `title="Teknisk rent forsøg"`}>
                  <span>Forsøg #${i + 1}${isBest ? " ★ Bedst" : ""}${!isBest && isUsedInReport ? " ✓ Valgt" : ""}${isSkippedCrit ? " (Fravalgt)" : ""}${tBadge} (${esc(tr.fileName || tr.label)})</span>
                  <button type="button" class="tp-del" data-askdeltrial="${esc(tr.id)}" title="Slet denne kurve / dette forsøg">✕</button>
                </span>
              `;
            }).join("")}

            ${trials.length >= 2 && !isActivePickedForReport && selMode !== "avg" ? `
              <button type="button" id="anUseActiveTrialBtn" class="btn btn-secondary btn-xs" title="Brug dette forsøg (#${activeTrialIdx + 1}) som gældende testresultat i stedet for ★ Bedst">
                ✓ Brug Forsøg #${activeTrialIdx + 1} som resultat
              </button>
            ` : ""}
            ${trials.length >= 2 && selMode !== "best" ? `
              <button type="button" id="anResetBestModeBtn" class="btn btn-ghost btn-xs" title="Skift tilbage til automatisk at bruge ★ Bedst">
                ↩ Brug ★ Bedst
              </button>
            ` : ""}
          </div>

          <div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${kind !== "dj" ? `
              <label style="font-size:11.5px;font-weight:700;color:#475569;">Start-streg (t0):</label>
              <input type="number" step="0.005" id="anCustomOnsetInp" class="compact-input" style="width:78px;" value="${esc(mk.onsetSec ?? "")}" />
              <button type="button" id="anAutoOnsetBtn" class="btn btn-secondary btn-xs">Auto-find t0</button>
            ` : ""}
            ${sortedReclassTargets.length ? `
              <div style="display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:7px;background:#f8fafc;border:1px solid #cbd5e1;" title="Flyt og omkategorisér kurven til en anden testtype (genberegner automatisk faser &amp; nøgletal)">
                <span style="font-size:11px;font-weight:800;color:#334155;white-space:nowrap;">⇄ Testtype:</span>
                <select id="anMoveTargetModSel" class="select-input" style="width:auto;min-width:132px;height:25px;padding:1px 6px;font-size:11.3px;font-weight:700;">
                  ${sortedReclassTargets.map((tm) => `<option value="${esc(tm.id)}" ${(suggestedMoveModId || (uiSelectedModId === "cmj_force" ? "sj_force" : uiSelectedModId === "sj_force" ? "cmj_force" : "")) === tm.id ? "selected" : ""}>${esc(tm.shortName || tm.name)}</option>`).join("")}
                </select>
                <button type="button" id="anMoveActiveTrialBtn" class="btn btn-secondary btn-xs" style="padding:2px 7px;" title="Flyt kun dette forsøg (#${activeTrialIdx + 1}) til den valgte testtype">
                  Flyt #${activeTrialIdx + 1}
                </button>
                ${trials.length >= 2 ? `
                  <button type="button" id="anMoveAllTrialsBtn" class="btn btn-ghost btn-xs" style="padding:2px 6px;font-weight:700;" title="Flyt alle ${trials.length} forsøg på dette kort til den valgte testtype">
                    Alle (${trials.length})
                  </button>
                ` : ""}
              </div>
            ` : ""}
            <button type="button" id="anToggleRawDataBtn" class="btn ${uiShowRawData ? "btn-primary" : "btn-secondary"} btn-xs" title="Vis eller skjul alle rå målepunkter bag kurven">
              🔬 ${uiShowRawData ? "Skjul rådata" : `Rådata (${rawSeries.length} pkt)`}
            </button>
            <button type="button" id="anAskDeleteActiveBtn" class="btn btn-danger btn-xs" title="Slet det viste forsøg (#${activeTrialIdx + 1})">
              🗑 Slet kurve
            </button>
          </div>
        </div>

        ${uiMoveNotice ? `
          <div class="mb-10" style="padding:7px 12px;border-radius:8px;border:1px solid #86efac;background:#f0fdf4;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:12px;font-weight:700;color:#166534;">✓ ${esc(uiMoveNotice)}</span>
            <button type="button" id="anDismissMoveNoticeBtn" class="btn btn-ghost btn-xs">✕</button>
          </div>
        ` : ""}

        ${pendingDeleteObj ? `
          <div class="mb-10" style="padding:9px 12px;border-radius:8px;border:1px solid #fca5a5;background:#fef2f2;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <span style="font-size:12.3px;color:#991b1b;">
              🗑 Vil du slette <strong>Forsøg #${pendingDeleteIdx + 1}</strong> (<code>${esc(pendingDeleteObj.fileName || pendingDeleteObj.label)}</code>) permanent fra denne testrunde?
            </span>
            <div class="btn-group">
              <button type="button" id="anConfirmDeleteTrialBtn" class="btn btn-danger btn-xs">Ja, slet kurve</button>
              <button type="button" id="anCancelDeleteTrialBtn" class="btn btn-ghost btn-xs">Annuller</button>
            </div>
          </div>
        ` : ""}

        ${activeTrialIssues.length && !test.qcApproved ? `
          <div class="mb-10" style="padding:10px 12px;border-radius:9px;border:1px solid ${hasCritCurveIssue ? "#fca5a5" : "#fcd34d"};background:${hasCritCurveIssue ? "#fef2f2" : "#fffbeb"};display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
            <div style="flex:1 1 320px;">
              <div style="font-size:12.5px;font-weight:800;color:${hasCritCurveIssue ? "#991b1b" : "#92400e"};margin-bottom:4px;">
                ${hasCritCurveIssue ? "🔴 Kurve- &amp; Kvalitetstjek: Handling anbefales" : "🟡 Kurve- &amp; Kvalitetstjek: Tjek startstreg / kurveforløb"}
              </div>
              <div style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:${hasCritCurveIssue ? "#7f1d1d" : "#78350f"};">
                ${activeTrialIssues.map((iss) => `<div>${iss.severity === "critical" ? "🔴" : "🟡"} ${esc(iss.text)}</div>`).join("")}
              </div>
            </div>
            <div class="btn-group" style="flex-shrink:0;align-self:center;flex-wrap:wrap;">
              ${suggestedMoveModDef ? `
                <button type="button" id="anSmartMoveSuggestedBtn" data-targetmod="${esc(suggestedMoveModDef.id)}" class="btn btn-primary btn-xs" style="background:#0284c7;" title="Flyt Forsøg #${activeTrialIdx + 1} direkte til ${esc(suggestedMoveModDef.name)} og genberegn">
                  ⇄ Skift til ${esc(suggestedMoveModDef.shortName || suggestedMoveModDef.name)}
                </button>
              ` : ""}
              ${hasStaleImtpZero ? `
                <button type="button" id="anSyncRecomputeBtn" class="btn btn-primary btn-xs">🔄 Opdatér &amp; gem nøgletal</button>
              ` : kind !== "dj" ? `
                <button type="button" id="anBannerAutoT0Btn" class="btn btn-secondary btn-xs">🎯 Auto-find t0</button>
              ` : ""}
              <button type="button" id="anApproveQcBtn" class="btn btn-secondary btn-xs" title="Markér testens kurve/måling som gennemset og godkendt">✓ Godkend i QC</button>
            </div>
          </div>
        ` : activeTrialIssues.length && test.qcApproved ? `
          <div class="mb-10" style="padding:6px 11px;border-radius:8px;border:1px solid #bbf7d0;background:#f0fdf4;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:11.8px;font-weight:700;color:#166534;">✓ Kurve-advarsel på denne testrunde er markeret som godkendt i QC.</span>
            <button type="button" id="anApproveQcBtn" class="btn btn-ghost btn-xs">↩ Vis advarsel igen</button>
          </div>
        ` : ""}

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
            ${typeof mk.prePullDipN === "number" && mk.prePullDipN >= 10 ? `<span class="fp-tag" style="background:${mk.prePullDipN >= 25 ? "#fffbeb" : "#f8fafc"};border-color:${mk.prePullDipN >= 25 ? "#fcd34d" : "#cbd5e1"};color:${mk.prePullDipN >= 25 ? "#92400e" : "#475569"};">↓ Dyk før t0: -${fmtDaNum(mk.prePullDipN, 0)} N${mk.prePullDipSec !== null ? ` @ ${mk.prePullDipSec}s` : ""}</span>` : ""}
          ` : kind === "sj" ? `
            <span class="fp-tag" style="background:#e0f2fe;border-color:#7dd3fc;color:#075985;">▮ Blå koncentrisk afsæt: TimeCon (${analysis?.metrics?.sj_fp_time_con}s)</span>
            <span class="fp-tag" style="background:#dcfce7;border-color:#86efac;color:#166534;">▮ Grøn svæv: TimeSvæve (${analysis?.metrics?.sj_fp_time_flight}s → ${analysis?.metrics?.sj_fp_height} cm)</span>
            ${mk.hadDipWarning ? `<span class="fp-tag" style="background:#fef2f2;border-color:#fca5a5;color:#991b1b;">⚠️ OBS: Countermovement-dyk før afsæt registreret${mk.sjDipN ? ` (-${Math.round(mk.sjDipN)} N)` : ""}</span>` : ""}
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

    ${uiShowRawData ? `
      <div class="card mb-12">
        <div class="card-header" style="flex-wrap:wrap;gap:10px;">
          <div>
            <h2>🔬 Rådata bag kurven — Forsøg #${activeTrialIdx + 1} (${esc(activeTrial.fileName || activeTrial.label)})</h2>
            <p class="card-sub">
              <strong>${rawSeries.length}</strong> målepunkter · Varighed: <strong>${fmtDaNum(durationSec, 2)} s</strong>${approxHz ? ` · Frekvens: <strong>~${approxHz} Hz</strong> (Δt = ${fmtDaNum(sampleDt * 1000, 1)} ms)` : ""}
              ${mk.baselineN !== undefined ? ` · Hvile-baseline: <strong>${fmtDaNum(mk.baselineN, 1)} N</strong>` : ""}
              ${mk.bwForceN !== undefined ? ` · Kropsvægt-baseline: <strong>${fmtDaNum(mk.bwForceN, 1)} N</strong>` : ""}
              · Klik på en række i tabellen for at sætte <code>t0</code> til det tidspunkt.
            </p>
          </div>
          <div class="btn-group">
            <label class="checkbox-inline" style="font-size:12px;font-weight:700;">
              <input type="checkbox" id="anRawOnlyEventsChk" ${uiRawOnlyEvents ? "checked" : ""} />
              <span>Kun nøglepunkter (t0, RFD, Peak)</span>
            </label>
            <button type="button" id="anExportRawCsvBtn" class="btn btn-primary btn-xs">📥 Download rådata (.csv)</button>
            <button type="button" id="anCloseRawDataBtn" class="btn btn-ghost btn-xs">✕ Luk</button>
          </div>
        </div>
        <div class="card-body">
          ${activeTrial.acp2Summary && Object.keys(activeTrial.acp2Summary).length ? `
            <div class="mb-10" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <span style="font-size:11.5px;font-weight:800;color:#475569;">Fil-header (.acp metadata):</span>
              ${Object.entries(activeTrial.acp2Summary).map(([k, v]) => `<span class="badge badge-neutral mono">${esc(k)}: ${esc(v)}</span>`).join("")}
            </div>
          ` : ""}
          <div class="table-responsive" style="max-height:360px;overflow-y:auto;border:1px solid #e2e8f0;border-radius:8px;">
            <table class="data-table" style="margin:0;">
              <thead style="position:sticky;top:0;background:#f8fafc;z-index:2;">
                <tr>
                  <th class="th-2line" style="width:58px;"><span class="th-2line-title">#</span><span class="th-2line-unit">pkt</span></th>
                  <th class="th-2line"><span class="th-2line-title">Tid</span><span class="th-2line-unit">s</span></th>
                  <th class="th-2line"><span class="th-2line-title">Filtreret Fz</span><span class="th-2line-unit">N</span></th>
                  <th class="th-2line"><span class="th-2line-title">Rå Fz</span><span class="th-2line-unit">N</span></th>
                  ${kind !== "imtp" ? `
                    <th class="th-2line"><span class="th-2line-title">Hastighed</span><span class="th-2line-unit">m/s</span></th>
                    <th class="th-2line"><span class="th-2line-title">Power</span><span class="th-2line-unit">W</span></th>
                  ` : ""}
                  <th class="th-2line"><span class="th-2line-title">Markør / Fase</span><span class="th-2line-unit">&nbsp;</span></th>
                </tr>
              </thead>
              <tbody>
                ${visibleRawRows.map(({ pt, idx }) => {
                  const evts = eventLabelsByIdx.get(idx) || [];
                  const rowBg = evts.length ? evts[0].bg : "";
                  const plotFz = +(pt.fz + (kind === "imtp" && test.imtpAddBodyWeight ? bw * 9.81 : 0)).toFixed(1);
                  const plotRawFz = +(pt.rawFz + (kind === "imtp" && test.imtpAddBodyWeight ? bw * 9.81 : 0)).toFixed(1);
                  return `
                    <tr data-rawt="${pt.t.toFixed(3)}" style="${rowBg ? `background:${rowBg};font-weight:700;` : ""}${kind !== "dj" ? "cursor:pointer;" : ""}" ${kind !== "dj" ? `title="Klik for at sætte t0 = ${pt.t.toFixed(3)} s"` : ""}>
                      <td class="mono" style="color:#64748b;">${idx + 1}</td>
                      <td class="mono">${fmtDaNum(pt.t, 3)}</td>
                      <td class="mono">${fmtDaNum(plotFz, 1)}</td>
                      <td class="mono" style="color:#475569;">${fmtDaNum(plotRawFz, 1)}</td>
                      ${kind !== "imtp" ? `
                        <td class="mono">${fmtDaNum(pt.vel, 3)}</td>
                        <td class="mono">${fmtDaNum(pt.pwr, 1)}</td>
                      ` : ""}
                      <td>
                        ${evts.map((ev) => `<span class="badge" style="background:${ev.bg};color:${ev.fg};border:1px solid rgba(0,0,0,0.12);font-size:10.5px;">${esc(ev.label)}</span>`).join(" ")}
                      </td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
          ${!uiRawOnlyEvents && displayedRawRows.length > RAW_DATA_RENDER_LIMIT ? `
            <div class="flex-between mt-8" style="padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;font-size:12px;">
              <span class="help-text">
                ${uiRawShowAll
                  ? `Viser alle <strong>${displayedRawRows.length}</strong> målepunkter i tabellen.`
                  : `Viser de første <strong>${visibleRawRows.length}</strong> af <strong>${displayedRawRows.length}</strong> målepunkter for hurtig visning (CSV-download indeholder altid alle ${rawSeries.length} punkter).`}
              </span>
              <button type="button" id="anToggleRawShowAllBtn" class="btn btn-secondary btn-xs">
                ${uiRawShowAll ? `Vis kun første ${RAW_DATA_RENDER_LIMIT} rækker` : `Vis alle ${displayedRawRows.length} rækker`}
              </button>
            </div>
          ` : ""}
        </div>
      </div>
    ` : ""}

    <!-- Comparison table across all imported trials in this module -->
    <div class="card">
      <div class="card-header"><h2>📋 Alle analyserede nøgletal pr. forsøg (${esc(activeEntry.modDef?.shortName || uiSelectedModId)})</h2></div>
      <div class="card-body table-responsive">
        <table class="data-table trials-summary-table">
          <thead>
            <tr>
              <th class="th-2line">
                <span class="th-2line-title">Forsøg</span>
                <span class="th-2line-unit">.acp-fil</span>
              </th>
              ${(activeEntry.modDef?.fields || []).filter((f) => f.key !== "dsi_ratio").map((f) => {
                const hp = splitFieldHeaderParts(f);
                return `
                  <th class="th-2line" title="${esc(hp.fullLabel)}">
                    <span class="th-2line-title">${esc(hp.title)}</span>
                    <span class="th-2line-unit">${hp.unit ? esc(hp.unit) : "&nbsp;"}</span>
                  </th>
                `;
              }).join("")}
              ${kind === "imtp" ? `
                <th class="th-2line" title="Nedadgående bevægelse før træk-start t0 i Newton og % af kropsvægt">
                  <span class="th-2line-title">Dyk før t0</span>
                  <span class="th-2line-unit">N (% KV)</span>
                </th>
              ` : ""}
              <th class="th-2line">
                <span class="th-2line-title">Kvalitet</span>
                <span class="th-2line-unit">QC-status</span>
              </th>
              <th class="th-2line" style="width:86px;text-align:right;">
                <span class="th-2line-title">Handling</span>
                <span class="th-2line-unit">&nbsp;</span>
              </th>
            </tr>
          </thead>
          <tbody>
            ${trials.map((tr, idx) => {
              const res = trialAnalysesMap.get(tr.id) || analyzeForceTrial(tr, { bodyMassKg: bw, heightMode: test.heightMode || "flight", addBodyWeight: Boolean(test.imtpAddBodyWeight), moduleId: uiSelectedModId });
              const tm = res?.metrics || tr.metrics || {};
              const tmk = res?.markers || tr.markers || {};
              const isBest = tr.id === bestId;
              const isChosen = (selMode === "best" && isBest) || selMode === tr.id;
              const dipVal = kind === "imtp" ? (typeof tmk.prePullDipN === "number" ? tmk.prePullDipN : measureImtpTrialPrePullDip(tr).dipN) : 0;
              return `
                <tr style="${tr.id === activeTrial.id ? "background:#f0f9ff;font-weight:700;" : ""}">
                  <td style="max-width:190px;">
                    <div style="display:flex;align-items:center;gap:4px;white-space:nowrap;">
                      <button type="button" class="btn btn-ghost btn-xs" data-antrial="${esc(tr.id)}" style="font-weight:800;padding:1px 6px;">#${idx + 1}</button>
                      ${isBest ? `<span class="badge badge-success">★ Bedst</span>` : ""}
                      ${!isBest && isChosen ? `<span class="badge badge-neutral">✓ Valgt</span>` : ""}
                    </div>
                    ${tr.fileName ? `<div class="help-text" style="font-size:10.5px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;" title="${esc(tr.fileName)}">${esc(tr.fileName)}</div>` : ""}
                  </td>
                  ${(activeEntry.modDef?.fields || []).filter((f) => f.key !== "dsi_ratio").map((f) => {
                    const v = tm[f.key];
                    return `<td class="mono" style="white-space:nowrap;">${v !== undefined && v !== null ? Number(v).toFixed(f.dec ?? 1).replace(".", ",") : "–"}</td>`;
                  }).join("")}
                  ${kind === "imtp" ? (() => {
                    const refN = Math.max(380, bw * 9.81);
                    const pctBw = dipVal > 0 ? (dipVal / refN) * 100 : 0;
                    const isCritD = dipVal >= Math.max(95, refN * 0.125);
                    const isWarnD = !isCritD && dipVal >= Math.max(30, refN * 0.045);
                    return `
                      <td class="mono" style="white-space:nowrap;${isCritD ? "color:#dc2626;font-weight:800;" : isWarnD ? "color:#b45309;font-weight:800;" : "color:#64748b;"}">
                        ${dipVal >= 1 ? `-${fmtDaNum(dipVal, 0)} N (${fmtDaNum(pctBw, 0)} %)` : "0 N"}
                      </td>
                    `;
                  })() : ""}
                  <td style="white-space:nowrap;">
                    ${(() => {
                      const rowIss = trialIssuesMap.get(tr.id) || [];
                      const rowCrit = rowIss.some((x) => x.severity === "critical");
                      const rowSkip = selMode === "best" && skippedCritIds.has(tr.id);
                      if (rowCrit) {
                        return `<span class="badge badge-error" title="${esc(rowIss.map((x) => x.text).join(" | "))}">${rowSkip ? "🔴 Fravalgt" : "🔴 Protokolfejl"}</span>`;
                      }
                      if (rowIss.length) {
                        return `<span class="badge badge-warning" title="${esc(rowIss.map((x) => x.text).join(" | "))}">🟡 Bemærkning</span>`;
                      }
                      return `<span class="badge badge-success">🟢 Godkendt</span>`;
                    })()}
                  </td>
                  <td style="text-align:right;white-space:nowrap;">
                    <div class="btn-group" style="justify-content:flex-end;">
                      ${!isChosen && trials.length >= 2 ? `<button type="button" class="btn btn-secondary btn-xs" data-usetrial="${esc(tr.id)}" title="Brug dette forsøg som gældende testresultat">Brug</button>` : ""}
                      <button type="button" class="btn btn-danger btn-xs" data-askdeltrial="${esc(tr.id)}" title="Slet dette forsøg">🗑</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const rerender = () => renderAnalysisView({ container, state, athlete, test, onMutate });

  const executeReclassifyTrials = (targetModId, trialIdsToMove) => {
    if (!targetModId || targetModId === uiSelectedModId) return;
    const fromDef = activeEntry.modDef;
    const toDef = getModuleById(targetModId, state.labSettings);
    const res = moveForceTrialsToModule({
      state,
      athlete,
      test,
      fromModId: uiSelectedModId,
      toModId: targetModId,
      trialIds: trialIdsToMove
    });
    if (!res.ok) return;
    pendingDeleteTrialId = null;
    uiShowRawData = false;
    const fromName = fromDef?.shortName || fromDef?.name || uiSelectedModId;
    const toName = toDef?.shortName || toDef?.name || targetModId;
    uiMoveNotice = res.movedCount === 1
      ? `Flyttede 1 forsøg fra ${fromName} → ${toName} og genberegnede faser & nøgletal.`
      : `Flyttede ${res.movedCount} forsøg fra ${fromName} → ${toName} og genberegnede faser & nøgletal.`;
    // Hvis vi flyttede alle forsøg (eller kildemodulet nu er tomt), hop direkte over på målmodulet og vis det flyttede forsøg!
    if (res.sourceEmpty || res.movedCount >= trials.length) {
      uiSelectedModId = targetModId;
      uiSelectedTrialId = res.newTrialIds[0] || null;
    } else {
      uiSelectedTrialId = test.trialsByModule?.[uiSelectedModId]?.trials?.[0]?.id || null;
    }
    onMutate({ athlete, syncMeta: true, rerender: true });
  };

  const dismissNoticeBtn = container.querySelector("#anDismissMoveNoticeBtn");
  if (dismissNoticeBtn) {
    dismissNoticeBtn.onclick = () => {
      uiMoveNotice = "";
      rerender();
    };
  }

  const moveActiveBtn = container.querySelector("#anMoveActiveTrialBtn");
  if (moveActiveBtn) {
    moveActiveBtn.onclick = () => {
      const targetMod = container.querySelector("#anMoveTargetModSel")?.value;
      if (targetMod) executeReclassifyTrials(targetMod, [activeTrial.id]);
    };
  }

  const moveAllBtn = container.querySelector("#anMoveAllTrialsBtn");
  if (moveAllBtn) {
    moveAllBtn.onclick = () => {
      const targetMod = container.querySelector("#anMoveTargetModSel")?.value;
      if (targetMod) executeReclassifyTrials(targetMod, trials.map((t) => t.id));
    };
  }

  const smartMoveBtn = container.querySelector("#anSmartMoveSuggestedBtn");
  if (smartMoveBtn) {
    smartMoveBtn.onclick = () => {
      const targetMod = smartMoveBtn.dataset.targetmod;
      if (targetMod) executeReclassifyTrials(targetMod, [activeTrial.id]);
    };
  }


  const executeDeleteTrial = (delId) => {
    const modObj = test.trialsByModule?.[uiSelectedModId];
    if (!modObj || !Array.isArray(modObj.trials)) return;
    recordTrialTombstone(state, test, delId);
    modObj.trials = modObj.trials.filter((t) => t.id !== delId);
    if (modObj.selectionMode === delId) {
      modObj.selectionMode = "best";
    }
    const nowMs = Date.now();
    if (modObj.trials.length === 0) {
      // Nulstil kraftplatform-nøgletal + registrér felt-tombstones så slettede kurve-nøgletal ikke vækkes fra andre PC'er
      const clearedKeys = [];
      for (const f of activeEntry.modDef?.fields || []) {
        clearedKeys.push(f.key);
        if (test.metrics && f.key in test.metrics) {
          test.metrics[f.key] = null;
        }
      }
      if (uiSelectedModId === "imtp") {
        ["imtp_imp_100", "imtp_imp_200", "imtp_imp_250"].forEach((k) => {
          clearedKeys.push(k);
          if (test.metrics && k in test.metrics) test.metrics[k] = null;
        });
      }
      recordClearedMetricStamp(test, clearedKeys, nowMs);
    }
    pendingDeleteTrialId = null;
    uiSelectedTrialId = modObj.trials[0]?.id || null;
    test.updatedAt = nowMs;
    athlete.updatedAt = nowMs;
    recomputeTestSessionMetrics(test, state.labSettings);
    onMutate({ athlete, syncMeta: true, rerender: true });
  };

  const anAccuBtn = container.querySelector("#anOpenAccuPowerLabBtn");
  if (anAccuBtn) {
    anAccuBtn.onclick = () => {
      openAccuPowerLabPopup({
        state,
        athlete,
        test,
        moduleId: uiSelectedModId,
        autoArm: false,
        onBlocked: () => alert("Browseren blokerede popup-vinduet. Tillad popups for denne side for at åbne AccuPower Lab.")
      });
    };
  }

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
      uiRawShowAll = false;
      pendingDeleteTrialId = null;
      uiMoveNotice = "";
      rerender();
    };
  });

  container.querySelectorAll("[data-antrial]").forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest("[data-askdeltrial]")) return;
      uiSelectedTrialId = el.dataset.antrial;
      uiRawShowAll = false;
      pendingDeleteTrialId = null;
      rerender();
    };
  });

  container.querySelectorAll("[data-askdeltrial]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      pendingDeleteTrialId = btn.dataset.askdeltrial;
      rerender();
    };
  });

  const askDelActiveBtn = container.querySelector("#anAskDeleteActiveBtn");
  if (askDelActiveBtn) {
    askDelActiveBtn.onclick = () => {
      pendingDeleteTrialId = activeTrial.id;
      rerender();
    };
  }

  const confirmDelBtn = container.querySelector("#anConfirmDeleteTrialBtn");
  if (confirmDelBtn && pendingDeleteTrialId) {
    confirmDelBtn.onclick = () => executeDeleteTrial(pendingDeleteTrialId);
  }

  const cancelDelBtn = container.querySelector("#anCancelDeleteTrialBtn");
  if (cancelDelBtn) {
    cancelDelBtn.onclick = () => {
      pendingDeleteTrialId = null;
      rerender();
    };
  }

  const setChosenTrialMode = (modeVal) => {
    if (!test.trialsByModule?.[uiSelectedModId]) return;
    test.trialsByModule[uiSelectedModId].selectionMode = modeVal;
    test.updatedAt = Date.now();
    athlete.updatedAt = Date.now();
    recomputeTestSessionMetrics(test, state.labSettings);
    onMutate({ athlete, rerender: true });
  };

  const useActiveBtn = container.querySelector("#anUseActiveTrialBtn");
  if (useActiveBtn) useActiveBtn.onclick = () => setChosenTrialMode(activeTrial.id);

  const resetBestBtn = container.querySelector("#anResetBestModeBtn");
  if (resetBestBtn) resetBestBtn.onclick = () => setChosenTrialMode("best");

  container.querySelectorAll("[data-usetrial]").forEach((btn) => {
    btn.onclick = () => {
      uiSelectedTrialId = btn.dataset.usetrial;
      setChosenTrialMode(btn.dataset.usetrial);
    };
  });

  const togRawBtn = container.querySelector("#anToggleRawDataBtn");
  if (togRawBtn) {
    togRawBtn.onclick = () => {
      uiShowRawData = !uiShowRawData;
      rerender();
    };
  }
  const closeRawBtn = container.querySelector("#anCloseRawDataBtn");
  if (closeRawBtn) {
    closeRawBtn.onclick = () => {
      uiShowRawData = false;
      uiRawShowAll = false;
      rerender();
    };
  }
  const rawOnlyEvChk = container.querySelector("#anRawOnlyEventsChk");
  if (rawOnlyEvChk) {
    rawOnlyEvChk.onchange = () => {
      uiRawOnlyEvents = rawOnlyEvChk.checked;
      uiRawShowAll = false;
      rerender();
    };
  }
  const togRawAllBtn = container.querySelector("#anToggleRawShowAllBtn");
  if (togRawAllBtn) {
    togRawAllBtn.onclick = () => {
      uiRawShowAll = !uiRawShowAll;
      rerender();
    };
  }

  const expCsvBtn = container.querySelector("#anExportRawCsvBtn");
  if (expCsvBtn) {
    expCsvBtn.onclick = () => {
      const hdr = ["Sample", "Tid_s", "Filtreret_Fz_N", "Raa_Fz_N", "Hastighed_m_s", "Power_W", "Markoer"];
      const addBwOffset = kind === "imtp" && test.imtpAddBodyWeight ? bw * 9.81 : 0;
      const lines = [hdr.join(";")];
      rawSeries.forEach((pt, idx) => {
        const evts = (eventLabelsByIdx.get(idx) || []).map((x) => x.label).join(" | ");
        lines.push([
          idx + 1,
          fmtDaNum(pt.t, 3),
          fmtDaNum(pt.fz + addBwOffset, 1),
          fmtDaNum(pt.rawFz + addBwOffset, 1),
          fmtDaNum(pt.vel, 4),
          fmtDaNum(pt.pwr, 1),
          `"${evts.replace(/"/g, '""')}"`
        ].join(";"));
      });
      const bom = "\uFEFF";
      const blob = new Blob([bom + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      const safeAth = String(athlete.profile?.name || "Udoever").replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, "_");
      const safeFile = String(activeTrial.fileName || activeTrial.label || `forsoeg_${activeTrialIdx + 1}`).replace(/\.acp2?$/i, "").replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, "_");
      a.download = `Raadata_${safeAth}_${safeFile}.csv`;
      a.click();
    };
  }

  // Klik på en række i rådata-tabellen for at flytte t0 direkte til det sample-tidspunkt
  container.querySelectorAll("tr[data-rawt]").forEach((trEl) => {
    if (kind === "dj") return;
    trEl.onclick = () => {
      const tVal = Number(trEl.dataset.rawt);
      if (!Number.isFinite(tVal)) return;
      activeTrial.customOnsetSec = tVal;
      test.updatedAt = Date.now();
      athlete.updatedAt = Date.now();
      recomputeTestSessionMetrics(test, state.labSettings);
      onMutate({ athlete, rerender: true });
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
      rerender();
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

  const runAutoOnset = () => {
    activeTrial.customOnsetSec = null;
    test.updatedAt = Date.now();
    athlete.updatedAt = Date.now();
    recomputeTestSessionMetrics(test, state.labSettings);
    onMutate({ athlete, rerender: true });
  };
  const autoBtn = container.querySelector("#anAutoOnsetBtn");
  if (autoBtn) autoBtn.onclick = runAutoOnset;

  const bannerAutoBtn = container.querySelector("#anBannerAutoT0Btn");
  if (bannerAutoBtn) bannerAutoBtn.onclick = runAutoOnset;

  const syncRecompBtn = container.querySelector("#anSyncRecomputeBtn");
  if (syncRecompBtn) {
    syncRecompBtn.onclick = () => {
      test.updatedAt = Date.now();
      athlete.updatedAt = Date.now();
      recomputeTestSessionMetrics(test, state.labSettings);
      onMutate({ athlete, rerender: true });
    };
  }

  const anQcBtn = container.querySelector("#anApproveQcBtn");
  if (anQcBtn) {
    anQcBtn.onclick = () => {
      test.qcApproved = !test.qcApproved;
      test.updatedAt = Date.now();
      athlete.updatedAt = Date.now();
      onMutate({ athlete, rerender: true });
    };
  }

  // Click directly on SVG curve to move t0 onset line!
  const svgEl = container.querySelector("#forceSvgHost svg.force-interactive-svg");
  if (svgEl && kind !== "dj") {
    svgEl.onclick = (e) => {
      const rect = svgEl.getBoundingClientRect();
      const vbW = Number(svgEl.dataset.width) || 860;
      const padL = Number(svgEl.dataset.padl) || 74;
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
