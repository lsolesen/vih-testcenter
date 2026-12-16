// js/views/data-view.js — Fuldbredde testkort med "Fold sammen når gennemført"-overblik, samlede Sprint-løb (Løb #1, Løb #2 -> 5m/10m/30m), ↑/↓ omarrangering & tydelig Standard-markering i dropdown (v6)
import {
  getAllTestModules,
  getModuleById,
  formatModuleOptionLabel,
  getStandardModulesForAthlete,
  getModuleEquipment,
  getKnownEquipmentForModule,
  recomputeTestSessionMetrics,
  getTestQcEntry,
  evaluateTrialSpreadOutliers,
  JUMP_REACH_OPTIONS,
  makeJumpReachVariantKey,
  describeJumpReachVariantKey,
  COMMON_JUMP_REACH_PRESETS,
  yoyoLevelShuttleToMeters,
  yoyoMetersToLevelShuttle,
  recordTrialTombstone,
  recordClearedMetricStamp,
  clearFieldTombstoneOnSet,
  uid
} from "../storage.js?v=70";
import { parseAcpFileText, encodeCompactSeries, validateAcpForTargetModule } from "../acp-parser.js?v=70";
import { captureCurrentFocusBeforeRender, restorePendingFocus } from "../focus-guard.js?v=70";
import { attachDragSort } from "../dnd-sortable.js?v=70";
import { renderTesterComboHtml, wireTesterCombo } from "../tester-combo.js?v=70";
import { openSingleResultIpadQrModal } from "../forceplate-live.js?v=70";
import { isAccuPowerBridgeEnabled, openAccuPowerLabPopup } from "../accupower-bridge.js?v=70";

let jrPickLegs = "both";
let jrPickArms = "two";
let jrPickApproach = "standing";
let openEquipMenuModId = null;
let pendingRemoveCardModId = null;
let showCustomTestDrawer = false;
let acpUploadErrorMsg = "";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmtVal(v, dec = 1) {
  if (v === null || v === undefined || v === "") return "–";
  const n = Number(v);
  if (!Number.isFinite(n)) return esc(v);
  return n.toFixed(dec).replace(".", ",");
}

function isModuleCompleted(test, mod) {
  if (!test || !mod) return false;
  if ((test.trialsByModule?.[mod.id]?.trials?.length || 0) > 0) return true;
  if (mod.isJumpReachCard) {
    const jrKeys = test.jumpReachVariants || ["jr_both_two_standing"];
    return jrKeys.some((k) => test.metrics?.[k] !== undefined && test.metrics?.[k] !== null && test.metrics?.[k] !== "");
  }
  const editKeys = (mod.fields || []).filter((f) => f.editable && !f.derived && !f.hideOnReport).map((f) => f.key);
  return editKeys.some((k) => test.metrics?.[k] !== undefined && test.metrics?.[k] !== null && test.metrics?.[k] !== "");
}

function buildModuleSummaryChips(test, mod) {
  const items = [];
  if (mod.isJumpReachCard) {
    for (const k of (test.jumpReachVariants || ["jr_both_two_standing"])) {
      const v = test.metrics?.[k];
      if (v !== undefined && v !== null && v !== "") {
        items.push({ label: "Jump & Reach", value: `${fmtVal(v, 1)} cm` });
      }
    }
    return items.slice(0, 2);
  }
  const showFields = (mod.fields || []).filter((f) => !f.hideOnReport);
  const prim = showFields.find((f) => f.key === mod.primaryMetric);
  const picks = prim ? [prim, ...showFields.filter((f) => f.key !== prim.key).slice(0, 2)] : showFields.slice(0, 3);
  for (const f of picks) {
    const v = test.metrics?.[f.key];
    if (v !== undefined && v !== null && v !== "") {
      const shortLbl = f.label
        .replace(/\s*\([^)]*\)/g, "")
        .replace(/Rate of Force Development/i, "RFD")
        .replace(/Max force \/ kg kropsvægt|Max force \(kg\) \/ kg kropsvægt/i, "Relativ")
        .replace(/Antal meter/i, "Distance")
        .trim();
      items.push({
        label: shortLbl,
        value: `${fmtVal(v, f.dec ?? 1)}${f.unit && f.unit !== "ratio" ? ` ${f.unit}` : ""}`
      });
    }
  }
  return items;
}

export function renderDataView({
  container,
  state,
  athlete,
  test,
  onMutate,
  onOpenIpadQr,
  onJumpToAnalysis
}) {
  if (!container) return;
  captureCurrentFocusBeforeRender(container);

  if (!athlete || !test) {
    container.innerHTML = `<div class="card"><div class="card-body"><p class="help-text">Vælg eller opret en udøver og en testrunde i topbaren.</p></div></div>`;
    return;
  }

  recomputeTestSessionMetrics(test, state.labSettings);
  const allModules = getAllTestModules(state.labSettings);
  const stdModuleIds = getStandardModulesForAthlete(athlete, state.labSettings);
  const activeModIds = Array.isArray(test.activeModules) ? test.activeModules : [];
  const collapsedSet = new Set(Array.isArray(test.collapsedModules) ? test.collapsedModules : []);

  const unusedModules = allModules.filter((m) => !activeModIds.includes(m.id));
  const unusedStdMods = stdModuleIds.map((id) => getModuleById(id, state.labSettings)).filter((m) => m && !activeModIds.includes(m.id));
  const unusedExtraMods = unusedModules.filter((m) => !stdModuleIds.includes(m.id));

  const completedCount = activeModIds.filter((id) => isModuleCompleted(test, getModuleById(id, state.labSettings))).length;
  const remainingCount = Math.max(0, activeModIds.length - completedCount);

  const qcEntry = !test.invalidTest ? getTestQcEntry(athlete, test.id, state.labSettings) : null;
  const qcCurveModId = qcEntry
    ? ["imtp", "cmj_force", "dj_force", "sj_force", "abalakov_force"].find((cid) =>
        qcEntry.flags.some((fl) => (fl.modIds || []).includes(cid)) &&
        (test.trialsByModule?.[cid]?.trials?.length || 0) > 0
      ) || null
    : null;

  // Helper: Coupled Multi-Gate Sprint Runs Table (Løb #1, Løb #2 -> 5m | 10m | 20m/30m | Max km/t)
  const renderCoupledSprintRunsTable = (mod, editableFields) => {
    test.coupledTrials = test.coupledTrials || {};
    let runs = Array.isArray(test.coupledTrials[mod.id]) ? test.coupledTrials[mod.id] : null;
    if (!runs || !runs.length) {
      const hasExisting = editableFields.some((f) => test.metrics?.[f.key] !== undefined && test.metrics?.[f.key] !== "");
      const row1 = {};
      const row2 = {};
      editableFields.forEach((f) => {
        row1[f.key] = hasExisting ? (test.metrics?.[f.key] ?? "") : "";
        row2[f.key] = "";
      });
      runs = [row1, row2];
    }
    const bestRunIdx = test._bestCoupledRunIdx?.[mod.id] ?? -1;
    const cMode = test.coupledTrialModes?.[mod.id] || "best_run";
    const colOutliersByKey = new Map();
    if (!test.invalidTest && !test.qcApproved) {
      for (const f of editableFields) {
        const { outlierMap } = evaluateTrialSpreadOutliers(runs.map((r) => r?.[f.key]), {
          dir: f.dir || "lower",
          unit: f.unit || "s",
          dec: f.dec ?? 2,
          mode: "best",
          label: f.label
        });
        colOutliersByKey.set(f.key, outlierMap);
      }
    }

    return `
      <div class="scalar-field-block">
        <div class="scalar-field-head mb-8">
          <span class="scalar-field-title">🏃 Samlede sprint-løb (ét løb måler alle fotoceller på én gang)</span>
          <div class="btn-group">
            <button type="button" class="btn btn-xs ${cMode === "best_run" ? "btn-primary" : "btn-ghost"} toggle-coupled-mode-btn" data-modid="${esc(mod.id)}" data-cmode="best_run" title="Bruger alle mellemtider fra det hurtigste samlede løb">★ Bedste samlede løb</button>
            <button type="button" class="btn btn-xs ${cMode === "best_splits" ? "btn-primary" : "btn-ghost"} toggle-coupled-mode-btn" data-modid="${esc(mod.id)}" data-cmode="best_splits" title="Plukker hurtigste enkelt-split på tværs af løbene">Bedste enkelt-splits</button>
            <button type="button" class="btn btn-secondary btn-xs add-coupled-run-btn" data-modid="${esc(mod.id)}">+ Tilføj løb</button>
          </div>
        </div>
        <div class="table-responsive">
          <table class="coupled-runs-table">
            <thead>
              <tr>
                <th style="width:110px;">Forsøg / Løb</th>
                ${editableFields.map((f) => `<th>${esc(f.label)}</th>`).join("")}
                <th style="width:44px;"></th>
              </tr>
            </thead>
            <tbody>
              ${runs.map((rObj, rIdx) => {
                const isBest = rIdx === bestRunIdx;
                const rowOutliers = editableFields.map((f) => colOutliersByKey.get(f.key)?.get(rIdx)).filter(Boolean);
                const rowCrit = rowOutliers.some((o) => o.severity === "critical");
                const rowTip = rowOutliers.map((o) => o.reason).join(" | ");
                return `
                  <tr class="${isBest ? "is-best-run" : ""}" ${rowTip ? `title="${esc(rowTip)}"` : ""}>
                    <td>
                      <strong style="color:${isBest ? "#15803d" : "#1e293b"};">Løb #${rIdx + 1}</strong>
                      ${isBest ? `<span class="badge badge-success" style="margin-left:4px;">★ Bedst</span>` : ""}
                      ${rowOutliers.length ? `<span title="${esc(rowTip)}" style="margin-left:3px;font-size:11px;">${rowCrit ? "🔴" : "🟡"}</span>` : ""}
                    </td>
                    ${editableFields.map((f) => {
                      const cellOut = colOutliersByKey.get(f.key)?.get(rIdx);
                      const cellStyle = cellOut
                        ? (cellOut.severity === "critical" ? "border-color:#dc2626;background:#fef2f2;" : "border-color:#d97706;background:#fffbeb;")
                        : "";
                      return `
                        <td>
                          <input
                            type="number"
                            step="any"
                            class="coupled-run-inp"
                            style="${cellStyle}"
                            ${cellOut ? `title="${esc(cellOut.reason)}"` : ""}
                            data-cmod="${esc(mod.id)}"
                            data-crun="${rIdx}"
                            data-cfkey="${esc(f.key)}"
                            value="${esc(rObj?.[f.key] ?? "")}"
                            placeholder="${esc(f.unit || "–")}"
                          />
                        </td>
                      `;
                    }).join("")}
                    <td style="text-align:right;">
                      ${runs.length > 1 ? `<button type="button" class="btn btn-ghost btn-xs del-coupled-run-btn" data-modid="${esc(mod.id)}" data-ridx="${rIdx}" title="Fjern dette løb">×</button>` : ""}
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  };

  // Helper: Single-metric multi-trial scalar row (Springmåtte, Jump & Reach, Agility, manual IMTP)
  const renderScalarTrialField = (mod, f) => {
    const curVal = test.metrics?.[f.key];
    let trialsArr = Array.isArray(test.scalarTrials?.[f.key]) ? [...test.scalarTrials[f.key]] : [];
    if (!trialsArr.length) {
      trialsArr = curVal !== undefined && curVal !== null && curVal !== "" ? [curVal, ""] : ["", ""];
    }
    const validNums = trialsArr
      .map((v) => (v === "" || v === null || v === undefined ? NaN : Number(String(v).replace(",", "."))))
      .filter((n) => Number.isFinite(n) && n > 0);
    const bestVal = validNums.length
      ? (f.dir === "lower" ? Math.min(...validNums) : Math.max(...validNums))
      : null;
    const mode = test.scalarTrialModes?.[f.key] || "best";
    const { outlierMap: scalarOutlierMap } = (!test.invalidTest && !test.qcApproved)
      ? evaluateTrialSpreadOutliers(trialsArr, {
          dir: f.dir || "higher",
          unit: f.unit || "cm",
          dec: f.dec ?? 1,
          mode,
          label: mod?.shortName || f.label
        })
      : { outlierMap: new Map() };

    return `
      <div class="scalar-field-block">
        <div class="scalar-field-head">
          <span class="scalar-field-title">${esc(f.label)}</span>
          <div style="display:flex;align-items:center;gap:5px;">
            ${validNums.length >= 2 ? `
              <button type="button" class="btn btn-xs ${mode === "best" ? "btn-primary" : "btn-ghost"} toggle-scalar-mode-btn" data-fkey="${esc(f.key)}" data-mode="best" style="padding:1px 6px;font-size:10.5px;">★ Bedst</button>
              <button type="button" class="btn btn-xs ${mode === "avg" ? "btn-primary" : "btn-ghost"} toggle-scalar-mode-btn" data-fkey="${esc(f.key)}" data-mode="avg" style="padding:1px 6px;font-size:10.5px;">Gns.</button>
            ` : ""}
            ${curVal !== undefined && curVal !== null && curVal !== "" ? `
              <span class="scalar-best-badge">${mode === "avg" ? "Gns" : "★"} ${fmtVal(curVal, f.dec ?? 1)} ${esc(f.unit || "")}</span>
            ` : ""}
          </div>
        </div>
        <div class="scalar-trials-strip">
          ${trialsArr.map((tv, idx) => {
            const n = tv === "" || tv === null || tv === undefined ? NaN : Number(String(tv).replace(",", "."));
            const isBest = bestVal !== null && Number.isFinite(n) && Math.abs(n - bestVal) < 1e-6;
            const outInfo = scalarOutlierMap.get(idx);
            const outStyle = outInfo
              ? (outInfo.severity === "critical" ? "border-color:#dc2626;background:#fef2f2;" : "border-color:#d97706;background:#fffbeb;")
              : "";
            return `
              <div class="scalar-trial-box ${isBest ? "is-best-trial" : ""}" style="${outStyle}" ${outInfo ? `title="${esc(outInfo.reason)}"` : ""}>
                <span class="scalar-trial-tag">#${idx + 1}${outInfo ? (outInfo.severity === "critical" ? " 🔴" : " 🟡") : ""}</span>
                <input
                  type="number"
                  step="any"
                  class="scalar-trial-inp"
                  data-stkey="${esc(f.key)}"
                  data-stidx="${idx}"
                  value="${esc(tv ?? "")}"
                  placeholder="${esc(f.unit || "–")}"
                />
                ${trialsArr.length > 1 ? `<button type="button" class="scalar-trial-del" data-delstkey="${esc(f.key)}" data-delstidx="${idx}" title="Fjern forsøg">×</button>` : ""}
              </div>
            `;
          }).join("")}
          <button type="button" class="btn btn-secondary btn-xs add-scalar-trial-btn" data-addstkey="${esc(f.key)}" title="Tilføj ekstra forsøg">+ Forsøg</button>
        </div>
      </div>
    `;
  };

  const renderModuleEquipmentPicker = (mod) => {
    const curEq = getModuleEquipment(test, mod.id, state.labSettings);
    const knownList = getKnownEquipmentForModule(mod.id, state.labSettings);
    const isOpen = openEquipMenuModId === mod.id;

    return `
      <div class="mod-equip-strip">
        <span class="mod-equip-lbl">🔬 Udstyr:</span>
        <div class="mod-equip-dd-wrap" data-eqwrap="${esc(mod.id)}" style="max-width:360px;">
          <input
            type="text"
            class="mod-equip-inp"
            data-eqinp="${esc(mod.id)}"
            data-modid="${esc(mod.id)}"
            data-mkey="__equip"
            value="${esc(curEq)}"
            placeholder="Tast udstyr (gemmes på listen)..."
            autocomplete="off"
          />
          <button type="button" class="mod-equip-caret" data-eqtoggle="${esc(mod.id)}" tabindex="-1">▾</button>
          <div class="mod-equip-menu ${isOpen ? "" : "hidden"}" data-eqmenu="${esc(mod.id)}">
            ${knownList.map((eq) => `
              <button type="button" class="mod-equip-opt ${eq === curEq ? "is-active" : ""}" data-pickeq="${esc(eq)}" data-modid="${esc(mod.id)}">
                <span>${esc(eq)}</span>
                ${eq === curEq ? `<span>✓</span>` : ""}
              </button>
            `).join("")}
            <div style="border-top:1px dashed #cbd5e1;margin-top:3px;padding:6px 6px 3px;display:flex;gap:5px;">
              <input type="text" class="compact-input new-eq-inline-inp" data-neweqinp="${esc(mod.id)}" style="flex:1;height:27px;font-size:11.5px;" placeholder="+ Skriv nyt udstyr..." />
              <button type="button" class="btn btn-primary btn-xs save-neweq-inline-btn" data-modid="${esc(mod.id)}">Tilføj</button>
            </div>
          </div>
        </div>
      </div>
    `;
  };

  container.innerHTML = `
    ${test.invalidTest ? `
      <div class="invalid-test-banner mb-12">
        <div><strong>🚫 Markeret som dårlig / ugyldig test:</strong> Ekskluderes automatisk fra Feedbackarket, Analyse og ranglister.</div>
        <button type="button" id="unmarkInvalidBtn" class="btn btn-secondary btn-xs">Gendan som gyldig test</button>
      </div>
    ` : ""}

    <!-- Compact 1-Line Session, Biometrics & Test Leader Strip -->
    <div class="single-line-session-bar mb-12">
      <div class="compact-field" style="flex:1.1 1 140px;">
        <label for="dtTestNameInp">TESTRUNDE</label>
        <input id="dtTestNameInp" type="text" class="compact-input" style="width:100%;" value="${esc(test.name)}" placeholder="Test #1" />
      </div>
      <div class="compact-field" style="flex:0.75 1 95px;">
        <label for="dtRoundLblInp">ARK-KOLONNE</label>
        <input id="dtRoundLblInp" type="text" class="compact-input" style="width:100%;" value="${esc(test.roundLabel || "")}" placeholder="Sept '25" />
      </div>
      <div class="compact-field" style="flex:0.85 1 118px;">
        <label for="dtDateInp">DATO</label>
        <input id="dtDateInp" type="date" class="compact-input" style="width:100%;" value="${esc(test.date || "")}" />
      </div>
      <div class="compact-field" style="flex:1.15 1 165px;">
        <label for="dtTesterInp">TESTLEDER</label>
        ${renderTesterComboHtml({
          inputId: "dtTesterInp",
          value: test.equipment?.tester || "",
          knownTesters: state.labSettings?.knownTesters || [],
          placeholder: "Tast testleder (gemmes)...",
          compact: true
        })}
      </div>

      <div class="sl-divider"></div>

      <div class="compact-field" style="width:76px;">
        <label for="dtWeightInp">VÆGT (KG)</label>
        <input id="dtWeightInp" type="number" step="0.1" class="compact-input" style="width:100%;" value="${esc(test.weightKg)}" placeholder="kg" />
      </div>
      <div class="compact-field" style="width:78px;">
        <label for="dtHeightInp">HØJDE (CM)</label>
        <input id="dtHeightInp" type="number" step="0.5" class="compact-input" style="width:100%;" value="${esc(test.heightCm)}" placeholder="cm" />
      </div>
      <div class="compact-field" style="width:86px;">
        <label for="dtSexSel">KØN</label>
        <select id="dtSexSel" class="compact-input" style="width:100%;padding:5px 4px;">
          <option value="Mand" ${athlete.profile.sex === "Mand" ? "selected" : ""}>♂ Mand</option>
          <option value="Kvinde" ${athlete.profile.sex === "Kvinde" ? "selected" : ""}>♀ Kvinde</option>
        </select>
      </div>

      <div style="display:flex;align-items:center;gap:6px;margin-left:auto;align-self:center;padding-top:10px;">
        <button type="button" id="dtOpenIpadBtn" class="btn btn-secondary btn-xs ipad-host-qr-btn">📱 iPad QR</button>
        <label class="invalid-test-toggle-pill ${test.invalidTest ? "is-active" : ""}" title="Markér hele testrunden som ugyldig">
          <input type="checkbox" id="dtInvalidChk" ${test.invalidTest ? "checked" : ""} />
          <span>🚫 Dårlig</span>
        </label>
      </div>
    </div>

    ${qcEntry && !test.qcApproved ? `
      <div class="card mb-12" style="border-color:${qcEntry.hasCritical ? "#fca5a5" : "#fcd34d"};background:${qcEntry.hasCritical ? "#fef2f2" : "#fffbeb"};">
        <div class="card-body" style="padding:10px 14px;display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div style="flex:1 1 320px;">
            <div style="font-size:12.8px;font-weight:800;color:${qcEntry.hasCritical ? "#991b1b" : "#92400e"};margin-bottom:6px;">
              ${qcEntry.hasCritical ? "🔴 Kvalitetstjek: Kritisk afvigelse fundet på denne testrunde" : "🟡 Kvalitetstjek: Mulig afvigelse på denne testrunde"}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${qcEntry.flags.map((fl) => `<span class="badge ${fl.severity === "critical" ? "badge-error" : "badge-warning"}">${fl.severity === "critical" ? "🔴 " : "🟡 "}${esc(fl.text)}</span>`).join("")}
            </div>
          </div>
          <div class="btn-group" style="flex-shrink:0;align-self:center;">
            ${qcCurveModId ? `
              <button type="button" class="btn btn-primary btn-xs jump-analysis-btn" data-modid="${esc(qcCurveModId)}">📈 Tjek i Kraft-analyse</button>
            ` : ""}
            <button type="button" id="dtToggleQcApproveBtn" class="btn btn-secondary btn-xs" title="Markér målingerne på denne runde som gennemset og reelle">✓ Godkend måling</button>
          </div>
        </div>
      </div>
    ` : qcEntry && test.qcApproved ? `
      <div class="card mb-12" style="border-color:#bbf7d0;background:#f0fdf4;">
        <div class="card-body" style="padding:7px 12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <span style="font-size:12px;font-weight:700;color:#166534;">✓ Kvalitetstjek: ${qcEntry.flags.length} afvigelse${qcEntry.flags.length === 1 ? "" : "r"} på denne testrunde er gennemset og godkendt.</span>
          <button type="button" id="dtToggleQcApproveBtn" class="btn btn-ghost btn-xs">↩ Vis advarsler igen</button>
        </div>
      </div>
    ` : ""}

    ${acpUploadErrorMsg ? `
      <div class="acp-format-error-banner mb-12">
        <span>🚫 <strong>Forkert filformat afvist:</strong> ${esc(acpUploadErrorMsg)}</span>
        <button type="button" id="dtDismissAcpErrBtn" class="btn btn-ghost btn-xs">✕ Luk</button>
      </div>
    ` : ""}

    <!-- Universal Multi-file .acp / .acp2 Dropbar -->
    <div class="innocor-upload-bar mb-12" id="universalAcpDropBar">
      <div>
        <strong style="font-size:13px;color:#0f1d2d;">⚖️ Hurtig Kraftplatform-import (.acp &amp; .acp2)</strong>
        <span class="help-text" style="margin-left:6px;">Træk 1 eller flere AccuPower-filer herind (IMTP, CMJ, Abalakov, Squat Jump &amp; Drop Jump).</span>
      </div>
      <div class="btn-group">
        ${isAccuPowerBridgeEnabled(state.labSettings) ? `
          <button type="button" class="btn btn-primary btn-xs open-accupower-lab-btn" data-modid="${esc(activeModIds.find((id) => ["imtp", "cmj_force", "abalakov_force", "sj_force", "dj_force"].includes(id)) || "cmj_force")}" style="padding:6px 11px;background:#0284c7;" title="Åbn AccuPower Lab (vih-accupower) og modtag målinger direkte på ${esc(athlete.profile.name)}">
            ⚡ Mål på kraftplatform
          </button>
        ` : ""}
        <label class="btn ${isAccuPowerBridgeEnabled(state.labSettings) ? "btn-secondary" : "btn-primary"} btn-xs" style="cursor:pointer;padding:6px 11px;">
          📂 Vælg .acp / .acp2 filer
          <input id="universalAcpFileInput" type="file" accept=".acp,.acp2,.txt,.tsv" multiple hidden />
        </label>
      </div>
    </div>

    <!-- Active Tests Checklist Header: Progress + Collapse Completed + Clearly Grouped Add-Test Select -->
    <div class="flex-between mb-10" style="gap:10px;flex-wrap:wrap;background:#ffffff;border:1px solid var(--border-color);border-radius:10px;padding:8px 12px;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:13.8px;">🧩 Tests i runden:</strong>
        <span class="badge ${remainingCount === 0 && activeModIds.length > 0 ? "badge-success" : "badge-neutral"}">
          ✓ ${completedCount} af ${activeModIds.length} gennemført${remainingCount > 0 ? ` · ${remainingCount} mangler` : ""}
        </span>
        ${completedCount > 0 ? `
          <button type="button" id="dtCollapseDoneBtn" class="btn btn-secondary btn-xs" title="Luk alle gennemførte tests sammen, så kun de manglende står åbne">
            🔽 Luk gennemførte (${completedCount})
          </button>
        ` : ""}
        ${collapsedSet.size > 0 ? `
          <button type="button" id="dtExpandAllBtn" class="btn btn-ghost btn-xs">
            🔼 Fold alle ud
          </button>
        ` : ""}
        ${unusedStdMods.length ? `
          <button type="button" id="dtResetStdPackBtn" class="btn btn-secondary btn-xs">
            ↩ Tilføj ${unusedStdMods.length} manglende standardtest
          </button>
        ` : ""}
      </div>

      <div class="btn-group">
        <select id="addExtraModSelect" class="select-input" style="width:auto;min-width:285px;height:31px;padding:3px 8px;font-size:12.2px;font-weight:700;">
          <option value="">+ Tilføj test til testrunden...</option>
          ${unusedStdMods.length ? `
            <optgroup label="★ STANDARDTESTS FOR DISCIPLINEN (IKKE TILFØJET ENDNU)">
              ${unusedStdMods.map((m) => `<option value="${esc(m.id)}">★ [STANDARD] ${esc(formatModuleOptionLabel(m))}</option>`).join("")}
            </optgroup>
          ` : ""}
          ${unusedExtraMods.filter((m) => m.surfaceType === "jump_mat" || m.surfaceType === "jump_reach").length ? `
            <optgroup label="➕ EKSTRA TESTS — 🟦 Springmåtte &amp; Jump &amp; Reach">
              ${unusedExtraMods.filter((m) => m.surfaceType === "jump_mat" || m.surfaceType === "jump_reach").map((m) => `<option value="${esc(m.id)}">${esc(formatModuleOptionLabel(m))}</option>`).join("")}
            </optgroup>
          ` : ""}
          ${unusedExtraMods.filter((m) => m.surfaceType === "force_plate").length ? `
            <optgroup label="➕ EKSTRA TESTS — ⚖️ Kraftplatform (.acp)">
              ${unusedExtraMods.filter((m) => m.surfaceType === "force_plate").map((m) => `<option value="${esc(m.id)}">${esc(formatModuleOptionLabel(m))}</option>`).join("")}
            </optgroup>
          ` : ""}
          ${unusedExtraMods.filter((m) => !["jump_mat", "jump_reach", "force_plate"].includes(m.surfaceType)).length ? `
            <optgroup label="➕ EKSTRA TESTS — ⏱️ Tidtagning (Sprint/Agility), Yo-Yo &amp; Egne">
              ${unusedExtraMods.filter((m) => !["jump_mat", "jump_reach", "force_plate"].includes(m.surfaceType)).map((m) => `<option value="${esc(m.id)}">${esc(formatModuleOptionLabel(m))}</option>`).join("")}
            </optgroup>
          ` : ""}
        </select>
        <button type="button" id="openCreateCustomModBtn" class="btn ${showCustomTestDrawer ? "btn-primary" : "btn-secondary"} btn-xs" style="height:31px;">✨ Ny egen testtype</button>
      </div>
    </div>

    ${showCustomTestDrawer ? `
      <div class="inline-edit-drawer mb-12">
        <div style="font-size:12.5px;font-weight:800;color:#0f5c8a;margin-bottom:8px;">✨ Opret ny egen testtype</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;">
          <div class="form-field" style="flex:1.4 1 190px;">
            <label>Navn på test</label>
            <input id="ctNameInp" type="text" class="text-input" placeholder="f.eks. Bænkpres 1RM eller Broad Jump" />
          </div>
          <div class="form-field" style="width:95px;">
            <label>Enhed</label>
            <input id="ctUnitInp" type="text" class="text-input" value="cm" placeholder="kg / cm / s" />
          </div>
          <div class="form-field" style="width:165px;">
            <label>Retning</label>
            <select id="ctDirSel" class="select-input">
              <option value="higher">Højere er bedre</option>
              <option value="lower">Lavere tid er bedre</option>
            </select>
          </div>
          <div class="form-field" style="width:155px;">
            <label>Antal forsøg</label>
            <select id="ctMultiSel" class="select-input">
              <option value="multi">Flere forsøg (★ Bedst)</option>
              <option value="single">Kun 1 forsøg</option>
            </select>
          </div>
          <div class="btn-group">
            <button type="button" id="ctCancelBtn" class="btn btn-ghost btn-sm">Annuller</button>
            <button type="button" id="ctSaveBtn" class="btn btn-primary btn-sm">✓ Tilføj test</button>
          </div>
        </div>
      </div>
    ` : ""}

    <!-- Full-Width Stack of Active Test Cards (Native <details>/<summary> + Drag & Drop + Safe Bottom-Right Delete!) -->
    <div class="test-module-stack mb-12" id="athleteTestsDndStack">
      ${activeModIds.map((modId, modIdx) => {
        const mod = getModuleById(modId, state.labSettings);
        if (!mod) return "";
        const isStd = stdModuleIds.includes(mod.id);
        const isDone = isModuleCompleted(test, mod);
        const isCollapsed = collapsedSet.has(mod.id);
        const summaryChips = buildModuleSummaryChips(test, mod);

        const modTrialsObj = test.trialsByModule?.[mod.id] || { selectionMode: "best", trials: [] };
        const acpTrials = Array.isArray(modTrialsObj.trials) ? modTrialsObj.trials : [];
        const bestId = modTrialsObj.bestTrialId;
        const selMode = modTrialsObj.selectionMode || "best";
        const editableFields = (mod.fields || []).filter((f) => f.editable && !f.derived);
        const derivedFields = (mod.fields || []).filter((f) => f.derived);
        const modQcFlags = (!test.invalidTest && !test.qcApproved && qcEntry)
          ? qcEntry.flags.filter((fl) => (fl.modIds || []).includes(mod.id))
          : [];
        const modHasCrit = modQcFlags.some((fl) => fl.severity === "critical");

        return `
          <details class="test-module-card test-module-details is-fullwidth cat-${esc(mod.category || "custom")} ${isDone ? "is-done-card" : ""}" style="${modHasCrit ? "border-left:4px solid #dc2626;" : modQcFlags.length ? "border-left:4px solid #f59e0b;" : ""}" data-module-card="${esc(mod.id)}" data-dndid="${esc(mod.id)}" ${!isCollapsed ? "open" : ""}>
            <summary class="tmc-summary">
              <div class="tmc-left">
                <span class="drag-grip" title="Træk for at ændre rækkefølgen af tests">⠿</span>
                <span class="tmc-idx-num">#${modIdx + 1}</span>
                <div class="mod-title-stack">
                  <div class="mod-heading-row">
                    <span class="mod-main-heading">${esc(mod.name)}</span>
                    <span class="surface-pill sf-${esc(mod.surfaceType || "custom")} is-inline-pill">${esc(mod.surfaceBadge || "Test")}</span>
                    ${isStd
                      ? `<span class="tmc-std-star" title="Standardtest for disciplinen" aria-label="Standardtest">★</span>`
                      : `<span class="tmc-extra-tag" title="Tilføjet ekstra test">Ekstra</span>`
                    }
                    ${modQcFlags.length ? `
                      <span class="badge ${modHasCrit ? "badge-error" : "badge-warning"}" style="font-size:10.5px;" title="${esc(modQcFlags.map((f) => f.text).join(" | "))}">
                        ${modHasCrit ? "🔴" : "🟡"} ${modQcFlags.length === 1 ? esc(modQcFlags[0].text) : `${modQcFlags.length} afvigelser`}
                      </span>
                    ` : ""}
                  </div>
                  ${mod.subtitle ? `<span class="mod-sub-desc">${esc(mod.subtitle)}</span>` : ""}
                </div>
              </div>

              <div class="tmc-right">
                ${summaryChips.length ? `
                  <div class="tmc-results-strip tmc-closed-only-pills">
                    ${summaryChips.map((item) => `
                      <div class="tmc-res-metric">
                        <span class="tmc-res-lbl">${esc(item.label)}</span>
                        <span class="tmc-res-val">${esc(item.value)}</span>
                      </div>
                    `).join("")}
                  </div>
                ` : ""}

                ${acpTrials.length ? `
                  <div class="btn-group">
                    <button type="button" class="btn btn-secondary btn-xs jump-analysis-btn" data-modid="${esc(mod.id)}">📈 Kurve</button>
                    <button type="button" class="btn btn-primary btn-xs show-res-ipad-btn" data-modid="${esc(mod.id)}" title="Vis seneste resultat på Resultat-iPad (QR)">📺 Resultat-iPad</button>
                  </div>
                ` : ""}

                ${isDone
                  ? `<span class="tmc-done-check" title="Gennemført" aria-label="Gennemført">✓</span>`
                  : `<span class="tmc-pending-dot" title="Afventer måling" aria-label="Afventer"></span>`
                }
                <span class="tmc-chevron" aria-hidden="true" title="Klik for at folde ind/ud">▸</span>
              </div>
            </summary>

            <div class="tmc-body">
                ${modQcFlags.length ? `
                  <div style="margin-bottom:8px;padding:7px 10px;border-radius:8px;border:1px solid ${modHasCrit ? "#fca5a5" : "#fcd34d"};background:${modHasCrit ? "#fef2f2" : "#fffbeb"};display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                    <div style="display:flex;gap:6px;flex-wrap:wrap;font-size:11.8px;font-weight:700;color:${modHasCrit ? "#991b1b" : "#92400e"};">
                      ${modQcFlags.map((fl) => `<span>${fl.severity === "critical" ? "🔴" : "🟡"} ${esc(fl.text)}</span>`).join(" · ")}
                    </div>
                    <div class="btn-group" style="flex-shrink:0;">
                      ${mod.id === "yoyo_ir2" && modQcFlags.some((fl) => fl.code === "yoyo_ir2_likely_ir1" || /sandsynligvis løbet IR1/i.test(fl.text || "")) ? `
                        <button type="button" class="btn btn-primary btn-xs switch-yoyo-ir2-to-ir1-btn" style="background:#0284c7;" title="Flyt distancen til Yo-Yo IR1, omregn trin/shuttles &amp; kondital, og fjern Yo-Yo IR2 fra testen">
                          ⇄ Skift til Yo-Yo IR1
                        </button>
                      ` : ""}
                      ${(mod.id === "sprint_football" || mod.id === "sprint_handball") && modQcFlags.some((fl) => fl.code === "sprint_30m_likely_20m" || /20m distance i 30m-felt|ligner 20m tid/i.test(fl.text || "")) ? `
                        <button type="button" class="btn btn-primary btn-xs switch-sprint-30-to-20-btn" style="background:#0284c7;" title="Flyt 30m-tiderne over som 20m-tider under Sprint 5/10/20m (bevarer 5m og 10m mellemtider)">
                          ${mod.id === "sprint_handball"
                            ? `⇄ Flyt 30m-tid${test.metrics?.sprint_30m ? ` (${fmtVal(test.metrics.sprint_30m, 2)} s)` : ""} til 20m-feltet`
                            : "⇄ Skift til Sprint 5/10/20m"}
                        </button>
                      ` : ""}
                      ${acpTrials.length ? `<button type="button" class="btn btn-secondary btn-xs jump-analysis-btn" data-modid="${esc(mod.id)}">📈 Åbn kurve &amp; t0</button>` : ""}
                    </div>
                  </div>
                ` : ""}
                ${renderModuleEquipmentPicker(mod)}

                <!-- CASE A: Jump & Reach Multi-Variant Card -->
                ${mod.isJumpReachCard ? (() => {
                  const activeJrKeys = Array.isArray(test.jumpReachVariants) && test.jumpReachVariants.length
                    ? test.jumpReachVariants
                    : ["jr_both_two_standing"];
                  const previewKey = makeJumpReachVariantKey(jrPickLegs, jrPickArms, jrPickApproach);
                  const alreadyAdded = activeJrKeys.includes(previewKey);

                  return `
                    <div class="jr-variant-builder">
                      <div class="flex-between" style="gap:8px;flex-wrap:wrap;">
                        <span style="font-size:11px;font-weight:800;color:#92400e;text-transform:uppercase;">Vælg hvordan der hoppes (Ben · Arme · Tilløb):</span>
                        <select id="dtJrPresetSelect" class="select-input" style="width:auto;max-width:340px;height:27px;font-size:11.5px;font-weight:700;padding:2px 7px;">
                          <option value="">Hurtig-valg af springtype...</option>
                          ${COMMON_JUMP_REACH_PRESETS.map((pr) => `<option value="${esc(pr.key)}">${esc(pr.label)}</option>`).join("")}
                        </select>
                      </div>
                      <div class="jr-selector-row">
                        <div class="jr-seg-group">
                          ${JUMP_REACH_OPTIONS.legs.map((o) => `<button type="button" class="jr-seg-btn ${jrPickLegs === o.id ? "active" : ""}" data-jrlegs="${o.id}">${esc(o.short)}</button>`).join("")}
                        </div>
                        <div class="jr-seg-group">
                          ${JUMP_REACH_OPTIONS.arms.map((o) => `<button type="button" class="jr-seg-btn ${jrPickArms === o.id ? "active" : ""}" data-jrarms="${o.id}">${esc(o.short)}</button>`).join("")}
                        </div>
                        <div class="jr-seg-group">
                          ${JUMP_REACH_OPTIONS.approach.map((o) => `<button type="button" class="jr-seg-btn ${jrPickApproach === o.id ? "active" : ""}" data-jrappr="${o.id}">${esc(o.short)}</button>`).join("")}
                        </div>
                        <button type="button" class="btn ${alreadyAdded ? "btn-ghost" : "btn-primary"} btn-xs" id="jrAddVariantBtn" ${alreadyAdded ? "disabled" : ""}>
                          ${alreadyAdded ? "✓ Aktiv på kortet" : "+ Tilføj variant"}
                        </button>
                      </div>
                    </div>

                    <div style="display:flex;flex-direction:column;gap:8px;">
                      ${activeJrKeys.map((vKey) => {
                        const fDef = mod.fields.find((x) => x.key === vKey) || { key: vKey, label: describeJumpReachVariantKey(vKey), unit: "cm", dec: 1, dir: "higher" };
                        return `
                          <div style="position:relative;">
                            ${renderScalarTrialField(mod, fDef)}
                            ${activeJrKeys.length > 1 ? `<button type="button" class="btn btn-ghost btn-xs del-jr-var-btn" data-jrkey="${esc(vKey)}" style="position:absolute;top:5px;right:6px;padding:1px 5px;font-size:10px;" title="Fjern denne variant">✕</button>` : ""}
                          </div>
                        `;
                      }).join("")}
                    </div>
                  `;
                })()

                /* CASE B: Yo-Yo IR1 / IR2 Card (Kun 1 forsøg) */
                : mod.isYoyoCard ? (() => {
                  const k = mod.yoyoKind;
                  const lvKey = `yoyo_${k}_level`;
                  const shKey = `yoyo_${k}_shuttle`;
                  const mKey = `yoyo_${k}_m`;
                  const vo2Key = `yoyo_${k}_vo2`;
                  return `
                    <div class="yoyo-dual-grid" style="max-width:620px;">
                      <div class="compact-field">
                        <label>TRIN (LEVEL)</label>
                        <input type="number" step="1" class="compact-input yoyo-ls-inp" style="width:100%;" data-ykind="${k}" data-yrole="level" data-modid="${esc(mod.id)}" data-mkey="${lvKey}" value="${esc(test.metrics?.[lvKey] ?? "")}" placeholder="${k === "ir2" ? "fx 21" : "fx 16"}" />
                      </div>
                      <div class="compact-field">
                        <label>SHUTTLES (1–8)</label>
                        <input type="number" step="1" min="1" max="8" class="compact-input yoyo-ls-inp" style="width:100%;" data-ykind="${k}" data-yrole="shuttle" data-modid="${esc(mod.id)}" data-mkey="${shKey}" value="${esc(test.metrics?.[shKey] ?? "")}" placeholder="fx 4" />
                      </div>
                      <div class="compact-field">
                        <label>ELLER ANTAL METER (M)</label>
                        <input type="number" step="40" class="compact-input yoyo-m-inp" style="width:100%;" data-ykind="${k}" data-modid="${esc(mod.id)}" data-mkey="${mKey}" value="${esc(test.metrics?.[mKey] ?? "")}" placeholder="meter" />
                      </div>
                    </div>
                    <div class="derived-kpi-row">
                      <span class="derived-kpi-chip">Score: <strong>${test.metrics?.[lvKey] ? `${test.metrics[lvKey]}.${test.metrics[shKey] || 1}` : "–"}</strong></span>
                      <span class="derived-kpi-chip">Distance: <strong>${fmtVal(test.metrics?.[mKey], 0)} m</strong></span>
                      <span class="derived-kpi-chip">Kondital: <strong>${fmtVal(test.metrics?.[vo2Key], 1)} ml/kg/min</strong></span>
                    </div>
                  `;
                })()

                /* CASE C: Coupled Multi-Gate Sprint (Sprint 5-10-30m & Sprint 5-10-20m -> Løb #1, Løb #2!) */
                : mod.coupledRunTrials ? `
                  ${renderCoupledSprintRunsTable(mod, editableFields)}
                  ${derivedFields.length ? `
                    <div class="derived-kpi-row">
                      ${derivedFields.map((df) => `
                        <span class="derived-kpi-chip">
                          ${esc(df.label)}: <strong>${fmtVal(test.metrics?.[df.key], df.dec ?? 1)}${df.unit ? ` ${esc(df.unit)}` : ""}</strong>
                        </span>
                      `).join("")}
                    </div>
                  ` : ""}
                `

                /* CASE D: Force Platform (.acp) OR Single/Dual-Metric Multi-Trial (Springmåtte, Agility, IMTP) */
                : `
                  ${mod.supportsAcp ? `
                    <div class="acp-dropzone" data-dropmod="${esc(mod.id)}">
                      <span class="help-text" style="font-size:11.5px;">📥 Træk 1 eller flere <code>.acp</code>-filer herind — eller mål direkte i AccuPower Lab (${acpTrials.length} forsøg indlæst)</span>
                      <div class="btn-group" style="flex-shrink:0;">
                        ${isAccuPowerBridgeEnabled(state.labSettings) ? `
                          <button type="button" class="btn btn-primary btn-xs open-accupower-lab-btn" data-modid="${esc(mod.id)}" style="background:#0284c7;" title="Åbn AccuPower Lab for ${esc(athlete.profile.name)} (${esc(mod.name)})">
                            ⚡ Mål på kraftplatform
                          </button>
                        ` : ""}
                        <label class="btn btn-secondary btn-xs" style="cursor:pointer;">
                          ${acpTrials.length ? "+ Tilføj .acp-forsøg" : "+ Upload .acp-forsøg"}
                          <input type="file" class="mod-acp-input" data-modid="${esc(mod.id)}" accept=".acp,.acp2,.txt" multiple hidden />
                        </label>
                      </div>
                    </div>
                  ` : ""}

                  ${acpTrials.length ? (() => {
                    const pField = mod.fields?.find((f) => f.key === mod.primaryMetric);
                    const { outlierMap: acpOutMap } = (!test.invalidTest && !test.qcApproved && mod.primaryMetric)
                      ? evaluateTrialSpreadOutliers(acpTrials.map((tr) => tr.metrics?.[mod.primaryMetric]), {
                          dir: pField?.dir || "higher",
                          unit: pField?.unit || "cm",
                          dec: pField?.dec ?? (mod.primaryMetric.includes("force") ? 0 : 1),
                          mode: selMode === "avg" ? "avg" : "best",
                          label: mod.shortName || mod.name
                        })
                      : { outlierMap: new Map() };
                    const skippedSet = new Set(test.trialsByModule?.[mod.id]?.skippedHigherCriticalIds || []);
                    const bwKgHere = Number(test.weightKg) || 60;
                    return `
                    <div class="trial-pills-bar">
                      ${acpTrials.map((tr, idx) => {
                        const pVal = tr.metrics?.[mod.primaryMetric];
                        const pUnit = pField?.unit || "";
                        const isBest = tr.id === bestId;
                        const isPicked = (selMode === "best" && isBest) || selMode === tr.id;
                        const qRes = tr.quality || diagnoseForceTrialQuality(tr, null, { moduleId: mod.id, bodyMassKg: bwKgHere });
                        const acpOut = acpOutMap.get(idx);
                        const isCrit = (!test.qcApproved && (qRes?.hasCritical || acpOut?.severity === "critical"));
                        const isWarn = (!test.qcApproved && !isCrit && (qRes?.hasWarn || acpOut?.severity === "warn"));
                        const isSkip = selMode === "best" && skippedSet.has(tr.id);
                        const tipParts = [
                          ...(qRes?.issues || []).map((x) => x.text),
                          ...(acpOut ? [acpOut.reason] : [])
                        ];
                        const pillWarnStyle = isCrit
                          ? "border-color:#dc2626;background:#fef2f2;"
                          : isWarn
                          ? "border-color:#d97706;"
                          : "";
                        return `
                          <span class="trial-pill ${isBest ? "is-best" : ""} ${isPicked ? "is-selected" : ""}" style="${pillWarnStyle}" ${tipParts.length ? `title="${esc(tipParts.join(" | "))}"` : ""} data-picktrial="${esc(tr.id)}" data-modid="${esc(mod.id)}">
                            <span>#${idx + 1}${isBest ? " ★" : ""}${isSkip ? " (Fravalgt)" : ""}${isCrit ? " 🔴" : isWarn ? " 🟡" : ""}: ${pVal !== undefined ? `${fmtVal(pVal, mod.primaryMetric.includes("force") ? 0 : 1)} ${pUnit}` : esc(tr.label)}</span>
                            <button type="button" class="tp-del" data-deltrial="${esc(tr.id)}" data-modid="${esc(mod.id)}">✕</button>
                          </span>
                        `;
                      }).join("")}`;
                  })() + `
                      ${acpTrials.length >= 2 ? `
                        <button type="button" class="btn btn-xs ${selMode === "avg" ? "btn-primary" : "btn-ghost"} pick-avg-mode-btn" data-modid="${esc(mod.id)}">Gns.</button>
                        <button type="button" class="btn btn-xs ${selMode === "best" ? "btn-primary" : "btn-ghost"} pick-best-mode-btn" data-modid="${esc(mod.id)}">★ Bedste</button>
                      ` : ""}
                    </div>
                  ` : ""}

                  ${(!acpTrials.length && mod.multiTrialScalar && editableFields.length <= 5) ? `
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:10px;">
                      ${editableFields.map((f) => renderScalarTrialField(mod, f)).join("")}
                    </div>
                  ` : `
                    ${!acpTrials.length && mod.primaryMetric ? (() => {
                      const pf = editableFields.find((x) => x.key === mod.primaryMetric);
                      return pf ? `<div class="mb-8">${renderScalarTrialField(mod, pf)}</div>` : "";
                    })() : ""}
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;">
                      ${editableFields.map((f) => `
                        <div class="compact-field">
                          <label>${esc(f.label)}</label>
                          <input
                            type="number"
                            step="any"
                            class="compact-input mod-metric-inp"
                            style="width:100%;"
                            data-modid="${esc(mod.id)}"
                            data-mkey="${esc(f.key)}"
                            value="${esc(test.metrics?.[f.key] ?? "")}"
                            placeholder="${esc(f.unit || "–")}"
                          />
                        </div>
                      `).join("")}
                    </div>
                  `}

                  ${derivedFields.length ? `
                    <div class="derived-kpi-row">
                      ${derivedFields.map((df) => `
                        <span class="derived-kpi-chip">
                          ${esc(df.label)}: <strong>${fmtVal(test.metrics?.[df.key], df.dec ?? 1)}${df.unit && df.unit !== "ratio" ? ` ${esc(df.unit)}` : ""}</strong>
                        </span>
                      `).join("")}
                    </div>
                  ` : ""}
                `}

                <!-- Safe Bottom-Right Delete Action inside the expanded test card -->
                <div class="tmc-footer-actions">
                  ${pendingRemoveCardModId === mod.id ? `
                    <span class="inline-confirm-strip">
                      <span>Sikker på at du vil fjerne <strong>${esc(mod.shortName || mod.name)}</strong> fra ${esc(athlete.profile.name)} i denne runde?</span>
                      <button type="button" class="btn btn-danger btn-xs confirm-rem-card-btn" data-modid="${esc(mod.id)}">Ja, fjern test</button>
                      <button type="button" class="btn btn-ghost btn-xs cancel-rem-card-btn">Annuller</button>
                    </span>
                  ` : `
                    <button type="button" class="tmc-safe-delete-btn ask-rem-card-btn" data-modid="${esc(mod.id)}">
                      🗑 Fjern test fra bruger
                    </button>
                  `}
                </div>
              </div>
          </details>
        `;
      }).join("")}
    </div>

    <!-- Trainer Feedback Comment Card -->
    <div class="card">
      <div class="card-header"><h2>💬 Træner-kommentar &amp; Fokuspunkter til Feedbackarket</h2></div>
      <div class="card-body">
        <textarea id="dtCommentArea" rows="2" class="text-input" placeholder="Skriv en kort kommentar til udøverens feedbackark...">${esc(test.comment || "")}</textarea>
      </div>
    </div>
  `;

  // ==================== EVENT HANDLERS ====================
  const commit = (rerender = true) => {
    test.updatedAt = Date.now();
    athlete.updatedAt = Date.now();
    recomputeTestSessionMetrics(test, state.labSettings);
    onMutate({ athlete, rerender });
  };

  // Top 1-line bar
  container.querySelector("#dtTestNameInp").onchange = (e) => { test.name = e.target.value.trim() || "Test"; commit(true); };
  container.querySelector("#dtRoundLblInp").onchange = (e) => { test.roundLabel = e.target.value.trim(); commit(true); };
  container.querySelector("#dtDateInp").onchange = (e) => { test.date = e.target.value; commit(true); };
  wireTesterCombo({
    container,
    inputId: "dtTesterInp",
    state,
    onChange: (cleanVal) => {
      test.equipment = test.equipment || {};
      test.equipment.tester = cleanVal;
      commit(true);
    },
    onListMutated: () => onMutate({ syncMeta: true, rerender: true })
  });
  container.querySelector("#dtWeightInp").onchange = (e) => {
    test.weightKg = e.target.value === "" ? "" : Number(String(e.target.value).replace(",", "."));
    if (test.weightKg === "") recordClearedMetricStamp(test, "weightKg");
    else clearFieldTombstoneOnSet(test, "weightKg");
    commit(true);
  };
  container.querySelector("#dtHeightInp").onchange = (e) => {
    test.heightCm = e.target.value === "" ? "" : Number(String(e.target.value).replace(",", "."));
    if (test.heightCm === "") recordClearedMetricStamp(test, "heightCm");
    else clearFieldTombstoneOnSet(test, "heightCm");
    commit(false);
  };
  container.querySelector("#dtSexSel").onchange = (e) => { athlete.profile.sex = e.target.value; commit(true); };
  container.querySelector("#dtInvalidChk").onchange = (e) => {
    test.invalidTest = e.target.checked;
    if (test.invalidTest) test.qcApproved = false;
    commit(true);
  };
  const qcApprBtn = container.querySelector("#dtToggleQcApproveBtn");
  if (qcApprBtn) {
    qcApprBtn.onclick = () => {
      test.qcApproved = !test.qcApproved;
      commit(true);
    };
  }
  const dismAcpErr = container.querySelector("#dtDismissAcpErrBtn");
  if (dismAcpErr) dismAcpErr.onclick = () => { acpUploadErrorMsg = ""; renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis }); };
  const unmarkBtn = container.querySelector("#unmarkInvalidBtn");
  if (unmarkBtn) unmarkBtn.onclick = () => { test.invalidTest = false; commit(true); };
  container.querySelector("#dtOpenIpadBtn").onclick = () => onOpenIpadQr && onOpenIpadQr(athlete, test);

  // Native <details>/<summary> toggle listener + Drag & Drop reordering!
  container.querySelectorAll("details.test-module-details").forEach((det) => {
    det.addEventListener("toggle", () => {
      const mid = det.dataset.moduleCard;
      if (!mid) return;
      test.collapsedModules = Array.isArray(test.collapsedModules) ? test.collapsedModules : [];
      if (!det.open) {
        if (!test.collapsedModules.includes(mid)) test.collapsedModules.push(mid);
      } else {
        test.collapsedModules = test.collapsedModules.filter((x) => x !== mid);
      }
      // Persist quietly without rebuilding DOM so native <details> animation stays buttery smooth
      commit(false);
    });
  });

  attachDragSort({
    container: container.querySelector("#athleteTestsDndStack"),
    itemSelector: "details.test-module-details",
    handleSelector: ".drag-grip",
    idAttr: "data-dndid",
    horizontal: false,
    onReorder: (newOrderIds) => {
      test.activeModules = newOrderIds;
      commit(true);
    }
  });

  const colDoneBtn = container.querySelector("#dtCollapseDoneBtn");
  if (colDoneBtn) {
    colDoneBtn.onclick = () => {
      const doneIds = activeModIds.filter((id) => isModuleCompleted(test, getModuleById(id, state.labSettings)));
      test.collapsedModules = Array.from(new Set([...(test.collapsedModules || []), ...doneIds]));
      commit(true);
    };
  }

  const expAllBtn = container.querySelector("#dtExpandAllBtn");
  if (expAllBtn) {
    expAllBtn.onclick = () => {
      test.collapsedModules = [];
      commit(true);
    };
  }

  const rstBtn = container.querySelector("#dtResetStdPackBtn");
  if (rstBtn) {
    rstBtn.onclick = () => {
      for (const id of stdModuleIds) {
        if (!test.activeModules.includes(id)) test.activeModules.push(id);
      }
      commit(true);
    };
  }

  // Safe 2-step bottom-right Card Removal inside expanded test card
  container.querySelectorAll(".ask-rem-card-btn").forEach((btn) => {
    btn.onclick = () => {
      pendingRemoveCardModId = btn.dataset.modid;
      renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis });
    };
  });
  container.querySelectorAll(".cancel-rem-card-btn").forEach((btn) => {
    btn.onclick = () => {
      pendingRemoveCardModId = null;
      renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis });
    };
  });
  container.querySelectorAll(".confirm-rem-card-btn").forEach((btn) => {
    btn.onclick = () => {
      pendingRemoveCardModId = null;
      test.activeModules = test.activeModules.filter((x) => x !== btn.dataset.modid);
      test.collapsedModules = (test.collapsedModules || []).filter((x) => x !== btn.dataset.modid);
      commit(true);
    };
  });

  // Add test from dropdown
  container.querySelector("#addExtraModSelect").onchange = (e) => {
    const pick = e.target.value;
    if (!pick) return;
    if (!test.activeModules.includes(pick)) test.activeModules.push(pick);
    test.collapsedModules = (test.collapsedModules || []).filter((x) => x !== pick);
    commit(true);
  };

  // Custom test drawer
  container.querySelector("#openCreateCustomModBtn").onclick = () => {
    showCustomTestDrawer = !showCustomTestDrawer;
    renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis });
  };
  const ctCancel = container.querySelector("#ctCancelBtn");
  if (ctCancel) {
    ctCancel.onclick = () => {
      showCustomTestDrawer = false;
      renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis });
    };
  }
  const ctSave = container.querySelector("#ctSaveBtn");
  if (ctSave) {
    ctSave.onclick = () => {
      const nameInp = container.querySelector("#ctNameInp");
      const name = (nameInp?.value || "").trim();
      if (!name) {
        if (nameInp) nameInp.focus();
        return;
      }
      const unit = (container.querySelector("#ctUnitInp")?.value || "").trim();
      const dir = container.querySelector("#ctDirSel")?.value || "higher";
      const multi = container.querySelector("#ctMultiSel")?.value !== "single";
      const cleanId = `custom_${Date.now().toString(36)}`;
      const fKey = `${cleanId}_val`;
      const newMod = {
        id: cleanId,
        name,
        shortName: name,
        surfaceBadge: "✨ Egen test",
        surfaceType: "custom",
        equipCategory: "custom",
        defaultEquipment: "",
        category: "custom",
        sectionClass: "sec-other",
        supportsAcp: false,
        multiTrialScalar: multi,
        primaryMetric: fKey,
        fields: [
          { key: fKey, label: `${name} (${unit || "værdi"})`, unit, dec: unit === "s" ? 2 : 1, dir, editable: true }
        ]
      };
      state.labSettings.customTestModules = state.labSettings.customTestModules || [];
      state.labSettings.customTestModules.push(newMod);
      test.activeModules.push(cleanId);
      showCustomTestDrawer = false;
      commit(true);
    };
  }

  // Per-module Equipment Dropdown
  const saveModuleEquipmentValue = (modId, val) => {
    const clean = String(val || "").trim();
    test.moduleEquipment = test.moduleEquipment || {};
    test.moduleEquipment[modId] = clean;
    const mod = getModuleById(modId, state.labSettings);
    const cat = mod?.equipCategory || "custom";
    if (clean) {
      state.labSettings.knownEquipmentByCat = state.labSettings.knownEquipmentByCat || {};
      const arr = state.labSettings.knownEquipmentByCat[cat] || [];
      if (!arr.includes(clean)) state.labSettings.knownEquipmentByCat[cat] = [...arr, clean];
      state.labSettings.defaultEquipmentByModule = state.labSettings.defaultEquipmentByModule || {};
      state.labSettings.defaultEquipmentByModule[modId] = clean;
    }
    openEquipMenuModId = null;
    commit(true);
  };

  container.querySelectorAll("[data-eqtoggle]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const mid = btn.dataset.eqtoggle;
      openEquipMenuModId = openEquipMenuModId === mid ? null : mid;
      renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis });
    };
  });
  container.querySelectorAll("[data-eqinp]").forEach((inp) => {
    inp.onfocus = () => {
      const menu = container.querySelector(`[data-eqmenu="${inp.dataset.eqinp}"]`);
      if (menu) menu.classList.remove("hidden");
    };
    inp.onchange = () => saveModuleEquipmentValue(inp.dataset.eqinp, inp.value);
  });
  container.querySelectorAll("[data-pickeq]").forEach((btn) => {
    btn.onmousedown = (e) => {
      e.preventDefault();
      saveModuleEquipmentValue(btn.dataset.modid, btn.dataset.pickeq);
    };
  });
  container.querySelectorAll(".save-neweq-inline-btn").forEach((btn) => {
    btn.onmousedown = (e) => {
      e.preventDefault();
      const mid = btn.dataset.modid;
      const inp = container.querySelector(`[data-neweqinp="${mid}"]`);
      if (inp && inp.value.trim()) saveModuleEquipmentValue(mid, inp.value.trim());
    };
  });
  container.querySelectorAll("[data-neweqinp]").forEach((inp) => {
    inp.onkeydown = (e) => {
      if (e.key === "Enter" && inp.value.trim()) {
        e.preventDefault();
        saveModuleEquipmentValue(inp.dataset.neweqinp, inp.value.trim());
      }
    };
  });

  // Coupled Multi-Gate Sprint Run Inputs (Løb #1, Løb #2...)
  const ensureCoupledArray = (modId) => {
    test.coupledTrials = test.coupledTrials || {};
    if (!Array.isArray(test.coupledTrials[modId]) || !test.coupledTrials[modId].length) {
      const mod = getModuleById(modId, state.labSettings);
      const editF = (mod?.fields || []).filter((f) => f.editable && !f.derived);
      const r1 = {}, r2 = {};
      editF.forEach((f) => {
        r1[f.key] = test.metrics?.[f.key] ?? "";
        r2[f.key] = "";
      });
      test.coupledTrials[modId] = [r1, r2];
    }
    return test.coupledTrials[modId];
  };

  container.querySelectorAll(".coupled-run-inp").forEach((inp) => {
    inp.onchange = () => {
      const modId = inp.dataset.cmod;
      const rIdx = Number(inp.dataset.crun) || 0;
      const fKey = inp.dataset.cfkey;
      const runs = ensureCoupledArray(modId);
      if (!runs[rIdx]) runs[rIdx] = {};
      const raw = inp.value.trim();
      runs[rIdx][fKey] = raw === "" ? "" : Number(raw.replace(",", "."));

      // Clear metric if no run has a value for this gate
      const mod = getModuleById(modId, state.labSettings);
      const editF = (mod?.fields || []).filter((f) => f.editable && !f.derived);
      for (const f of editF) {
        const anyVal = runs.some((r) => r?.[f.key] !== "" && r?.[f.key] !== undefined && Number(r[f.key]) > 0);
        if (!anyVal) { delete test.metrics[f.key]; recordClearedMetricStamp(test, f.key); }
        else clearFieldTombstoneOnSet(test, f.key);
      }
      commit(true);
    };
  });

  container.querySelectorAll(".add-coupled-run-btn").forEach((btn) => {
    btn.onclick = () => {
      const modId = btn.dataset.modid;
      const runs = ensureCoupledArray(modId);
      runs.push({});
      commit(true);
    };
  });

  container.querySelectorAll(".del-coupled-run-btn").forEach((btn) => {
    btn.onclick = () => {
      const modId = btn.dataset.modid;
      const rIdx = Number(btn.dataset.ridx);
      const runs = ensureCoupledArray(modId);
      runs.splice(rIdx, 1);
      if (runs.length === 0) recordClearedMetricStamp(test, `__coupled_${modId}`);
      const mod = getModuleById(modId, state.labSettings);
      const editF = (mod?.fields || []).filter((f) => f.editable && !f.derived);
      for (const f of editF) {
        const anyVal = runs.some((r) => r?.[f.key] !== "" && r?.[f.key] !== undefined && Number(r[f.key]) > 0);
        if (!anyVal) { delete test.metrics[f.key]; recordClearedMetricStamp(test, f.key); }
      }
      commit(true);
    };
  });

  container.querySelectorAll(".toggle-coupled-mode-btn").forEach((btn) => {
    btn.onclick = () => {
      test.coupledTrialModes = test.coupledTrialModes || {};
      test.coupledTrialModes[btn.dataset.modid] = btn.dataset.cmode;
      commit(true);
    };
  });

  // Jump & Reach Variant Builder + Preset selector
  const jrPresetSel = container.querySelector("#dtJrPresetSelect");
  if (jrPresetSel) {
    jrPresetSel.onchange = () => {
      const m = (jrPresetSel.value || "").match(/^jr_(both|best_leg|left|right)_(two|one)_(standing|three_step|runup)$/);
      if (m) {
        jrPickLegs = m[1];
        jrPickArms = m[2];
        jrPickApproach = m[3];
        renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis });
      }
    };
  }
  container.querySelectorAll("[data-jrlegs]").forEach((b) => { b.onclick = () => { jrPickLegs = b.dataset.jrlegs; renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis }); }; });
  container.querySelectorAll("[data-jrarms]").forEach((b) => { b.onclick = () => { jrPickArms = b.dataset.jrarms; renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis }); }; });
  container.querySelectorAll("[data-jrappr]").forEach((b) => { b.onclick = () => { jrPickApproach = b.dataset.jrappr; renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis }); }; });
  const jrAddBtn = container.querySelector("#jrAddVariantBtn");
  if (jrAddBtn) {
    jrAddBtn.onclick = () => {
      const vKey = makeJumpReachVariantKey(jrPickLegs, jrPickArms, jrPickApproach);
      test.jumpReachVariants = Array.isArray(test.jumpReachVariants) ? test.jumpReachVariants : ["jr_both_two_standing"];
      if (!test.jumpReachVariants.includes(vKey)) test.jumpReachVariants.push(vKey);
      commit(true);
    };
  }
  container.querySelectorAll(".del-jr-var-btn").forEach((btn) => {
    btn.onclick = () => {
      const k = btn.dataset.jrkey;
      test.jumpReachVariants = (test.jumpReachVariants || []).filter((x) => x !== k);
      delete test.metrics[k];
      delete test.scalarTrials[k];
      recordClearedMetricStamp(test, k);
      commit(true);
    };
  });

  // Yo-Yo IR1 & IR2
  container.querySelectorAll(".yoyo-ls-inp").forEach((inp) => {
    inp.onchange = () => {
      const k = inp.dataset.ykind;
      const lvEl = container.querySelector(`.yoyo-ls-inp[data-ykind="${k}"][data-yrole="level"]`);
      const shEl = container.querySelector(`.yoyo-ls-inp[data-ykind="${k}"][data-yrole="shuttle"]`);
      const lv = lvEl?.value === "" ? null : Number(lvEl.value);
      const sh = shEl?.value === "" ? 1 : Number(shEl.value);
      if (lv === null || !Number.isFinite(lv)) {
        delete test.metrics[`yoyo_${k}_level`];
        delete test.metrics[`yoyo_${k}_shuttle`];
        delete test.metrics[`yoyo_${k}_m`];
        recordClearedMetricStamp(test, [`yoyo_${k}_level`, `yoyo_${k}_shuttle`, `yoyo_${k}_m`, `yoyo_${k}_vo2`]);
      } else {
        clearFieldTombstoneOnSet(test, [`yoyo_${k}_level`, `yoyo_${k}_shuttle`, `yoyo_${k}_m`, `yoyo_${k}_vo2`]);
        test.metrics[`yoyo_${k}_level`] = lv;
        test.metrics[`yoyo_${k}_shuttle`] = sh;
        const meters = yoyoLevelShuttleToMeters(k, lv, sh);
        if (meters !== null) test.metrics[`yoyo_${k}_m`] = meters;
      }
      commit(true);
    };
  });
  container.querySelectorAll(".yoyo-m-inp").forEach((inp) => {
    inp.onchange = () => {
      const k = inp.dataset.ykind;
      const raw = inp.value.trim();
      if (!raw) {
        delete test.metrics[`yoyo_${k}_m`];
        delete test.metrics[`yoyo_${k}_level`];
        delete test.metrics[`yoyo_${k}_shuttle`];
        recordClearedMetricStamp(test, [`yoyo_${k}_level`, `yoyo_${k}_shuttle`, `yoyo_${k}_m`, `yoyo_${k}_vo2`]);
      } else {
        const mVal = Number(raw.replace(",", "."));
        if (Number.isFinite(mVal) && mVal > 0) {
          clearFieldTombstoneOnSet(test, [`yoyo_${k}_level`, `yoyo_${k}_shuttle`, `yoyo_${k}_m`, `yoyo_${k}_vo2`]);
          test.metrics[`yoyo_${k}_m`] = mVal;
          const ls = yoyoMetersToLevelShuttle(k, mVal);
          if (ls) {
            test.metrics[`yoyo_${k}_level`] = ls.level;
            test.metrics[`yoyo_${k}_shuttle`] = ls.shuttle;
          }
        }
      }
      commit(true);
    };
  });

  // Multi-trial Scalar Inputs
  container.querySelectorAll(".scalar-trial-inp").forEach((inp) => {
    inp.onchange = () => {
      const fKey = inp.dataset.stkey;
      const idx = Number(inp.dataset.stidx) || 0;
      test.scalarTrials = test.scalarTrials || {};
      if (!Array.isArray(test.scalarTrials[fKey])) {
        const cur = test.metrics?.[fKey];
        test.scalarTrials[fKey] = cur !== undefined && cur !== null && cur !== "" ? [cur, ""] : ["", ""];
      }
      const raw = inp.value.trim();
      test.scalarTrials[fKey][idx] = raw === "" ? "" : Number(raw.replace(",", "."));
      const anyNum = test.scalarTrials[fKey].some((v) => v !== "" && Number.isFinite(Number(v)) && Number(v) > 0);
      if (!anyNum) {
        delete test.metrics[fKey];
        recordClearedMetricStamp(test, fKey);
        if (fKey === "imtp_max_force_n" || fKey === "imtp_max_force_kg") {
          delete test.metrics.imtp_max_force_n;
          delete test.metrics.imtp_max_force_kg;
          delete test.scalarTrials.imtp_max_force_n;
          delete test.scalarTrials.imtp_max_force_kg;
          recordClearedMetricStamp(test, ["imtp_max_force_n", "imtp_max_force_kg", "imtp_rel_strength"]);
        }
      } else {
        clearFieldTombstoneOnSet(test, fKey);
        if (fKey === "imtp_max_force_kg") delete test.scalarTrials.imtp_max_force_n;
        if (fKey === "imtp_max_force_n") delete test.scalarTrials.imtp_max_force_kg;
      }
      commit(true);
    };
  });

  container.querySelectorAll(".add-scalar-trial-btn").forEach((btn) => {
    btn.onclick = () => {
      const fKey = btn.dataset.addstkey;
      test.scalarTrials = test.scalarTrials || {};
      if (!Array.isArray(test.scalarTrials[fKey])) {
        const cur = test.metrics?.[fKey];
        test.scalarTrials[fKey] = cur !== undefined && cur !== null && cur !== "" ? [cur, ""] : ["", ""];
      }
      test.scalarTrials[fKey].push("");
      commit(true);
    };
  });

  container.querySelectorAll("[data-delstkey]").forEach((btn) => {
    btn.onclick = () => {
      const fKey = btn.dataset.delstkey;
      const idx = Number(btn.dataset.delstidx);
      if (Array.isArray(test.scalarTrials?.[fKey])) {
        test.scalarTrials[fKey].splice(idx, 1);
        const anyNum = test.scalarTrials[fKey].some((v) => v !== "" && Number.isFinite(Number(v)) && Number(v) > 0);
        if (!anyNum) { delete test.metrics[fKey]; recordClearedMetricStamp(test, fKey); }
        commit(true);
      }
    };
  });

  container.querySelectorAll(".toggle-scalar-mode-btn").forEach((btn) => {
    btn.onclick = () => {
      test.scalarTrialModes = test.scalarTrialModes || {};
      test.scalarTrialModes[btn.dataset.fkey] = btn.dataset.mode;
      commit(true);
    };
  });

  // Direct metric inputs
  container.querySelectorAll(".mod-metric-inp").forEach((inp) => {
    inp.onchange = () => {
      const key = inp.dataset.mkey;
      const raw = inp.value;
      if (raw === "") {
        delete test.metrics[key];
        recordClearedMetricStamp(test, key);
      } else {
        const parsed = Number(String(raw).replace(",", "."));
        if (Number.isFinite(parsed)) {
          clearFieldTombstoneOnSet(test, key);
          test.metrics[key] = parsed;
        }
      }
      const modId = inp.dataset.modid;
      if (test.trialsByModule?.[modId]?.trials?.length) {
        const selId = test.trialsByModule[modId].bestTrialId;
        const tr = test.trialsByModule[modId].trials.find((t) => t.id === selId);
        if (tr && tr.metrics) tr.metrics[key] = test.metrics[key];
      }
      commit(true);
    };
  });

  container.querySelectorAll(".show-res-ipad-btn").forEach((btn) => {
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSingleResultIpadQrModal({ state, athlete, test, moduleId: btn.dataset.modid, onRemoteBioUpdated: (ath) => onMutate({ athlete: ath, rerender: true }) });
    };
  });
  container.querySelectorAll(".jump-analysis-btn").forEach((btn) => {
    btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); if (onJumpToAnalysis) onJumpToAnalysis(btn.dataset.modid); };
  });

  container.querySelectorAll(".switch-yoyo-ir2-to-ir1-btn").forEach((btn) => {
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      test.metrics = test.metrics || {};
      let meters = Number(test.metrics.yoyo_ir2_m);
      if (!Number.isFinite(meters) || meters <= 0) {
        const lv = Number(test.metrics.yoyo_ir2_level);
        const sh = Number(test.metrics.yoyo_ir2_shuttle) || 1;
        if (Number.isFinite(lv) && lv > 0) {
          meters = yoyoLevelShuttleToMeters("ir2", lv, sh);
        }
      }
      if (!Number.isFinite(meters) || meters <= 0) return;

      // Ryd Yo-Yo IR2 felter + sæt tombstones så Cloud Sync ikke genskaber IR2
      const ir2Keys = ["yoyo_ir2_m", "yoyo_ir2_level", "yoyo_ir2_shuttle", "yoyo_ir2_vo2"];
      for (const k of ir2Keys) delete test.metrics[k];
      recordClearedMetricStamp(test, ir2Keys);

      // Flyt distancen til Yo-Yo IR1 og omregn trin/shuttles til IR1-tabellen (kondital beregnes automatisk i recomputeTestSessionMetrics)
      const ir1Keys = ["yoyo_ir1_m", "yoyo_ir1_level", "yoyo_ir1_shuttle", "yoyo_ir1_vo2"];
      clearFieldTombstoneOnSet(test, ir1Keys);
      test.metrics.yoyo_ir1_m = meters;
      const lsIr1 = yoyoMetersToLevelShuttle("ir1", meters);
      if (lsIr1) {
        test.metrics.yoyo_ir1_level = lsIr1.level;
        test.metrics.yoyo_ir1_shuttle = lsIr1.shuttle;
      } else {
        delete test.metrics.yoyo_ir1_level;
        delete test.metrics.yoyo_ir1_shuttle;
      }

      // Kopiér evt. valgt udstyr fra IR2 til IR1
      if (test.moduleEquipment?.yoyo_ir2 && !test.moduleEquipment?.yoyo_ir1) {
        test.moduleEquipment = test.moduleEquipment || {};
        test.moduleEquipment.yoyo_ir1 = test.moduleEquipment.yoyo_ir2;
      }

      // Erstat yoyo_ir2 med yoyo_ir1 på samme plads i activeModules (uden duplikat hvis yoyo_ir1 allerede er aktiv)
      const curMods = Array.isArray(test.activeModules) ? [...test.activeModules] : [];
      const ir2Idx = curMods.indexOf("yoyo_ir2");
      const hasIr1 = curMods.includes("yoyo_ir1");
      if (ir2Idx >= 0) {
        if (hasIr1) curMods.splice(ir2Idx, 1);
        else curMods[ir2Idx] = "yoyo_ir1";
      } else if (!hasIr1) {
        curMods.push("yoyo_ir1");
      }
      test.activeModules = curMods;

      // Sørg for at Yo-Yo IR1-kortet er foldet ud så brugeren ser resultatet med det samme
      if (Array.isArray(test.collapsedModules)) {
        test.collapsedModules = test.collapsedModules.filter((id) => id !== "yoyo_ir1" && id !== "yoyo_ir2");
      }
      commit(true);
    };
  });

  container.querySelectorAll(".switch-sprint-30-to-20-btn").forEach((btn) => {
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      test.metrics = test.metrics || {};

      const s30Fallback = test.metrics.sprint_30m;

      // 1) Flyt koblede sprint-løb fra sprint_football -> sprint_handball (sprint_30m -> sprint_20m, bevar 5m & 10m)
      if (Array.isArray(test.coupledTrials?.sprint_football) && test.coupledTrials.sprint_football.length > 0) {
        test.coupledTrials = test.coupledTrials || {};
        const convertedRuns = test.coupledTrials.sprint_football.map((r) => {
          const nextR = {};
          if (r?.sprint_5m !== undefined && r?.sprint_5m !== "") nextR.sprint_5m = r.sprint_5m;
          if (r?.sprint_10m !== undefined && r?.sprint_10m !== "") nextR.sprint_10m = r.sprint_10m;
          if (r?.sprint_30m !== undefined && r?.sprint_30m !== "") nextR.sprint_20m = r.sprint_30m;
          else if (r?.sprint_20m !== undefined && r?.sprint_20m !== "") nextR.sprint_20m = r.sprint_20m;
          return nextR;
        });
        test.coupledTrials.sprint_handball = convertedRuns;
        test.coupledTrials.sprint_football = [];
        recordClearedMetricStamp(test, "__coupled_sprint_football");
        clearFieldTombstoneOnSet(test, "__coupled_sprint_handball");
        if (test.coupledTrialModes?.sprint_football && !test.coupledTrialModes?.sprint_handball) {
          test.coupledTrialModes.sprint_handball = test.coupledTrialModes.sprint_football;
        }
      } else if (Array.isArray(test.coupledTrials?.sprint_handball) && test.coupledTrials.sprint_handball.length > 0) {
        // Hvis kortet allerede er Sprint 5/10/20m med et tomt 20m-felt, så udfyld 20m-feltet i løbet fra det skjulte 30m-felt!
        const s30Scalars = Array.isArray(test.scalarTrials?.sprint_30m) ? test.scalarTrials.sprint_30m : [];
        let filledAny = false;
        test.coupledTrials.sprint_handball.forEach((r, rIdx) => {
          if (!r) return;
          if (r.sprint_20m === undefined || r.sprint_20m === "" || r.sprint_20m === null) {
            if (r.sprint_30m !== undefined && r.sprint_30m !== "") {
              r.sprint_20m = r.sprint_30m;
              delete r.sprint_30m;
              filledAny = true;
            } else if (s30Scalars[rIdx] !== undefined && s30Scalars[rIdx] !== "") {
              r.sprint_20m = s30Scalars[rIdx];
              filledAny = true;
            }
          }
        });
        if (!filledAny && s30Fallback !== undefined && s30Fallback !== null && s30Fallback !== "") {
          const targetRun = test.coupledTrials.sprint_handball.find((r) => r && (r.sprint_20m === undefined || r.sprint_20m === "" || r.sprint_20m === null)) || test.coupledTrials.sprint_handball[0];
          if (targetRun) targetRun.sprint_20m = s30Fallback;
        }
        clearFieldTombstoneOnSet(test, "__coupled_sprint_handball");
      }

      // 2) Flyt evt. scalarTrials for sprint_30m -> sprint_20m
      if (Array.isArray(test.scalarTrials?.sprint_30m) && test.scalarTrials.sprint_30m.length > 0) {
        test.scalarTrials.sprint_20m = [...test.scalarTrials.sprint_30m];
        delete test.scalarTrials.sprint_30m;
      }

      // 3) Flyt metrics.sprint_30m -> metrics.sprint_20m og ryd 30m + max km/t med tombstones
      const s30Val = test.metrics.sprint_30m;
      if (s30Val !== undefined && s30Val !== null && s30Val !== "") {
        test.metrics.sprint_20m = s30Val;
      }
      clearFieldTombstoneOnSet(test, ["sprint_20m", "sprint_5m", "sprint_10m"]);
      delete test.metrics.sprint_30m;
      delete test.metrics.sprint_max_kmh;
      recordClearedMetricStamp(test, ["sprint_30m", "sprint_max_kmh"]);

      // 4) Kopiér evt. valgt udstyr
      if (test.moduleEquipment?.sprint_football && !test.moduleEquipment?.sprint_handball) {
        test.moduleEquipment = test.moduleEquipment || {};
        test.moduleEquipment.sprint_handball = test.moduleEquipment.sprint_football;
      }

      // 5) Erstat sprint_football med sprint_handball på samme plads i activeModules
      const curMods = Array.isArray(test.activeModules) ? [...test.activeModules] : [];
      const fbIdx = curMods.indexOf("sprint_football");
      const hasHb = curMods.includes("sprint_handball");
      if (fbIdx >= 0) {
        if (hasHb) curMods.splice(fbIdx, 1);
        else curMods[fbIdx] = "sprint_handball";
      } else if (!hasHb) {
        curMods.push("sprint_handball");
      }
      test.activeModules = curMods;

      if (Array.isArray(test.collapsedModules)) {
        test.collapsedModules = test.collapsedModules.filter((id) => id !== "sprint_handball" && id !== "sprint_football");
      }
      commit(true);
    };
  });

  container.querySelector("#dtCommentArea").onchange = (e) => { test.comment = e.target.value; commit(false); };

  // Force platform (.acp) trial pills
  container.querySelectorAll("[data-picktrial]").forEach((pill) => {
    pill.onclick = (e) => {
      if (e.target.closest("[data-deltrial]")) return;
      const modId = pill.dataset.modid;
      if (test.trialsByModule?.[modId]) {
        test.trialsByModule[modId].selectionMode = pill.dataset.picktrial;
        commit(true);
      }
    };
  });
  container.querySelectorAll("[data-deltrial]").forEach((delBtn) => {
    delBtn.onclick = (e) => {
      e.stopPropagation();
      const modId = delBtn.dataset.modid;
      const obj = test.trialsByModule?.[modId];
      if (!obj) return;
      const delTrialId = delBtn.dataset.deltrial;
      recordTrialTombstone(state, test, delTrialId);
      obj.trials = (obj.trials || []).filter((t) => t.id !== delTrialId);
      if (obj.selectionMode === delTrialId) obj.selectionMode = "best";
      const nowMs = Date.now();
      if (obj.trials.length === 0) {
        const modDef = getModuleById(modId, state.labSettings);
        const clearedKeys = [];
        for (const f of modDef?.fields || []) {
          clearedKeys.push(f.key);
          if (test.metrics && f.key in test.metrics) test.metrics[f.key] = null;
        }
        if (modId === "imtp") {
          ["imtp_imp_100", "imtp_imp_200", "imtp_imp_250"].forEach((k) => {
            clearedKeys.push(k);
            if (test.metrics && k in test.metrics) test.metrics[k] = null;
          });
        }
        recordClearedMetricStamp(test, clearedKeys, nowMs);
      }
      test.updatedAt = nowMs;
      athlete.updatedAt = nowMs;
      recomputeTestSessionMetrics(test, state.labSettings);
      onMutate({ athlete, syncMeta: true, rerender: true });
    };
  });
  container.querySelectorAll(".pick-avg-mode-btn").forEach((b) => {
    b.onclick = () => { test.trialsByModule[b.dataset.modid].selectionMode = "avg"; commit(true); };
  });
  container.querySelectorAll(".pick-best-mode-btn").forEach((b) => {
    b.onclick = () => { test.trialsByModule[b.dataset.modid].selectionMode = "best"; commit(true); };
  });

  // Multi-file .acp ingestion
  const ingestAcpFiles = async (fileList, forcedModuleId = null) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const acp2Map = new Map();
    const acpFiles = [];
    for (const f of files) {
      if (f.name.toLowerCase().endsWith(".acp2")) {
        acp2Map.set(f.name.slice(0, -1).toLowerCase(), await f.text());
      } else {
        acpFiles.push(f);
      }
    }

    let importedCount = 0;
    const errors = [];
    for (const f of acpFiles) {
      try {
        const rawTxt = await f.text();
        const acp2Txt = acp2Map.get(f.name.toLowerCase()) || "";
        const parsed = parseAcpFileText(rawTxt, f.name, acp2Txt);

        let targetModId = forcedModuleId;
        if (forcedModuleId) {
          const forcedModDef = getModuleById(forcedModuleId, state.labSettings);
          const check = validateAcpForTargetModule(parsed, forcedModuleId, forcedModDef?.name || forcedModuleId);
          if (!check.ok) {
            errors.push(check.reason);
            continue;
          }
        } else {
          // Even on the universal bar, validate against the auto-routed module so corrupt/non-matching files never slip through
          if (parsed.kind === "imtp") targetModId = "imtp";
          else if (parsed.kind === "dj") targetModId = "dj_force";
          else if (parsed.kind === "sj") targetModId = "sj_force";
          else if (parsed.kind === "abalakov") targetModId = "abalakov_force";
          else targetModId = "cmj_force";

          const autoModDef = getModuleById(targetModId, state.labSettings);
          const check = validateAcpForTargetModule(parsed, targetModId, autoModDef?.name || targetModId);
          if (!check.ok) {
            errors.push(check.reason);
            continue;
          }
        }

        if (!test.activeModules.includes(targetModId)) test.activeModules.push(targetModId);
        test.collapsedModules = (test.collapsedModules || []).filter((x) => x !== targetModId);
        if (!test.trialsByModule[targetModId]) test.trialsByModule[targetModId] = { selectionMode: "best", trials: [] };
        if (parsed.bodyMassKg && (!test.weightKg || Number(test.weightKg) <= 0)) test.weightKg = parsed.bodyMassKg;
        if (parsed.isoDate && !test.trialsByModule[targetModId].trials.length && importedCount === 0) test.date = parsed.isoDate;

        const modDef = getModuleById(targetModId, state.labSettings);
        const trialKind = modDef?.acpKind || parsed.kind;

        test.trialsByModule[targetModId].trials.push({
          id: uid("tr"),
          moduleId: targetModId,
          label: `Forsøg ${test.trialsByModule[targetModId].trials.length + 1}`,
          fileName: f.name,
          kind: trialKind,
          bodyMassKg: parsed.bodyMassKg,
          acp2Summary: parsed.acp2Summary,
          rowsEncoded: encodeCompactSeries(parsed.series, 800)
        });
        importedCount++;
      } catch (err) {
        errors.push(`Kunne ikke læse "${f.name}": ${err.message}`);
      }
    }
    acpUploadErrorMsg = errors.join(" · ");
    if (importedCount > 0) commit(true);
    else if (errors.length > 0) renderDataView({ container, state, athlete, test, onMutate, onOpenIpadQr, onJumpToAnalysis });
  };

  container.querySelector("#universalAcpFileInput").onchange = async (e) => { await ingestAcpFiles(e.target.files, null); e.target.value = ""; };
  const uniBar = container.querySelector("#universalAcpDropBar");
  uniBar.ondragover = (e) => { e.preventDefault(); uniBar.style.borderColor = "#0284c7"; };
  uniBar.ondragleave = () => { uniBar.style.borderColor = ""; };
  uniBar.ondrop = (e) => { e.preventDefault(); uniBar.style.borderColor = ""; ingestAcpFiles(e.dataTransfer.files, null); };

  container.querySelectorAll(".mod-acp-input").forEach((inp) => {
    inp.onchange = async (e) => { await ingestAcpFiles(e.target.files, inp.dataset.modid); e.target.value = ""; };
  });
  container.querySelectorAll(".acp-dropzone").forEach((dz) => {
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("is-dragover"); };
    dz.ondragleave = () => dz.classList.remove("is-dragover");
    dz.ondrop = (e) => {
      e.preventDefault();
      dz.classList.remove("is-dragover");
      ingestAcpFiles(e.dataTransfer.files, dz.dataset.dropmod);
    };
  });

  container.querySelectorAll(".open-accupower-lab-btn").forEach((btn) => {
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const modId = btn.dataset.modid || "cmj_force";
      openAccuPowerLabPopup({
        state,
        athlete,
        test,
        moduleId: modId,
        autoArm: false,
        onBlocked: () => alert("Browseren blokerede popup-vinduet. Tillad popups for denne side for at åbne AccuPower Lab.")
      });
    };
  });

  restorePendingFocus(container);
}
