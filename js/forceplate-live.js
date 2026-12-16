// js/forceplate-live.js — Kraftplatform Live-vindue & Resultat-iPad Scoreboard (v13)
// Styrer kraftplatform-tests simpelt fra PC'en (vælg person -> åbn .acp-fil -> se kurve med streger + scoreboard)
// og synkroniserer live til en Resultat-iPad ved platformen, hvor udøveren kan vælge sig selv, rette vægt/højde, se sit seneste resultat & kurve samt se køen af næste løftere!
import { generateQrSvg } from "./qr-svg.js?v=70";
import { getFirestoreForLiveCapture } from "./cloud-sync.js?v=70";
import { getModuleById, recomputeTestSessionMetrics, recordTrialTombstone, recordClearedMetricStamp, uid } from "./storage.js?v=70";
import { parseAcpFileText, encodeCompactSeries, analyzeForceTrial, validateAcpForTargetModule } from "./acp-parser.js?v=70";
import { renderForceCurveSvg } from "./charts-svg.js?v=70";
import { LIVE_COLLECTION } from "./ipad-helper.js?v=70";
import { isAccuPowerBridgeEnabled, openAccuPowerLabPopup, syncAccuPowerPopupIfOpen } from "./accupower-bridge.js?v=70";

const FP_SESSIONS_KEY = "force_fp_live_sessions_v1";
const PUBLIC_BASE_URL_KEY = "force_ipad_public_base_url";
const TTL_MS = 4 * 60 * 60 * 1000;

const fpHostListeners = new Map();

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmtDa(val, dec = 1) {
  if (val === null || val === undefined || val === "" || !Number.isFinite(Number(val))) return "–";
  return Number(val).toFixed(dec).replace(".", ",");
}

// Extract Top 4 Hero Scoreboard KPIs for a Force Platform module & test
export function buildScoreboardTiles(modId, metrics = {}) {
  if (modId === "imtp") {
    return [
      { label: "Max Force (N)", val: fmtDa(metrics.imtp_max_force_n, 0), unit: "N", primary: true },
      { label: "Max Force (kg)", val: fmtDa(metrics.imtp_max_force_kg, 1), unit: "kg" },
      { label: "Relativ Styrke", val: fmtDa(metrics.imtp_rel_strength, 2), unit: "× BW" },
      { label: "Impuls 0–100 ms", val: fmtDa(metrics.imtp_imp_100, 1), unit: "N·s" },
      { label: "Impuls 0–200 ms", val: fmtDa(metrics.imtp_imp_200, 1), unit: "N·s" },
      { label: "RFD 0–100 ms", val: fmtDa(metrics.imtp_rfd_100, 0), unit: "N/s" },
      { label: "RFD 0–250 ms", val: fmtDa(metrics.imtp_rfd_250, 0), unit: "N/s" }
    ];
  }
  if (modId === "dj_force") {
    return [
      { label: "Hoppehøjde", val: fmtDa(metrics.dj_height, 1), unit: "cm", primary: true },
      { label: "Kontakttid", val: fmtDa(metrics.dj_contact_time, 3), unit: "s" },
      { label: "RSI (m/s)", val: fmtDa(metrics.dj_rsi, 2), unit: "m/s" },
      { label: "Svæve / Kontakt", val: fmtDa(metrics.dj_flight_contact_ratio, 2), unit: "" },
      { label: "Max +Power", val: fmtDa(metrics.dj_max_pos_power, 0), unit: "W" }
    ];
  }
  if (modId === "sj_force") {
    return [
      { label: "Squat Jump Højde", val: fmtDa(metrics.sj_fp_height, 1), unit: "cm", primary: true },
      { label: "Max +Power", val: fmtDa(metrics.sj_fp_max_pos_power, 0), unit: "W" },
      { label: "Max Force", val: fmtDa(metrics.sj_fp_max_force_n, 0), unit: "N" },
      { label: "Afsætstid (TimeCon)", val: fmtDa(metrics.sj_fp_time_con, 3), unit: "s" }
    ];
  }
  if (modId === "abalakov_force") {
    return [
      { label: "Abalakov Højde", val: fmtDa(metrics.abalakov_fp_height, 1), unit: "cm", primary: true },
      { label: "Max +Power", val: fmtDa(metrics.abalakov_fp_max_pos_power, 0), unit: "W" },
      { label: "Max Force", val: fmtDa(metrics.abalakov_fp_max_force_n, 0), unit: "N" },
      { label: "TimeTotal", val: fmtDa(metrics.abalakov_fp_time_total, 3), unit: "s" }
    ];
  }
  // Default: cmj_force
  return [
    { label: "CMJ Hoppehøjde", val: fmtDa(metrics.cmj_fp_height, 1), unit: "cm", primary: true },
    { label: "Max +Power", val: fmtDa(metrics.cmj_fp_max_pos_power, 0), unit: "W" },
    { label: "Max Force", val: fmtDa(metrics.cmj_fp_max_force_n, 0), unit: "N" },
    { label: "Svæve / Total", val: fmtDa(metrics.cmj_fp_flight_total_ratio, 2), unit: "" },
    { label: "TimeTotal", val: fmtDa(metrics.cmj_fp_time_total, 3), unit: "s" }
  ];
}

function downsampleEncodedForLiveResult(rowsEncoded, maxPts = 220) {
  if (!Array.isArray(rowsEncoded) || !rowsEncoded.length) return [];
  if (rowsEncoded.length <= maxPts) return rowsEncoded;
  const stride = Math.ceil(rowsEncoded.length / maxPts);
  return rowsEncoded.filter((_, idx) => idx % stride === 0);
}

// Build compact Resultat-iPad snapshot payload for Firestore
function buildResultSessionPayload({
  sessionId,
  title,
  moduleId,
  moduleName,
  roundName,
  roundDate,
  activeAthleteId,
  rosterMembers,
  state
}) {
  const athleteOrder = [];
  const athletesMap = {};
  const rKey = String(roundName || "").trim().toLowerCase();

  for (const ath of rosterMembers) {
    athleteOrder.push(ath.id);
    const t = (ath.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === rKey)
      || ath.tests?.[ath.tests.length - 1]
      || null;

    const modTrialsObj = t?.trialsByModule?.[moduleId];
    const trials = Array.isArray(modTrialsObj?.trials) ? modTrialsObj.trials : [];
    const bestId = modTrialsObj?.bestTrialId;
    const latestTrial = trials[trials.length - 1] || null;
    const bestTrial = trials.find((tr) => tr.id === bestId) || latestTrial;
    const shownTrial = latestTrial || bestTrial;

    const primKey = getModuleById(moduleId, state.labSettings)?.primaryMetric || "imtp_max_force_n";
    const hasResult = trials.length > 0 || (t?.metrics?.[primKey] !== undefined && t?.metrics?.[primKey] !== null && t?.metrics?.[primKey] !== "");

    athletesMap[ath.id] = {
      athleteId: ath.id,
      testId: t?.id || "",
      name: ath.profile?.name || "Udøver",
      sex: ath.profile?.sex || "Mand",
      weightKg: t?.weightKg ?? "",
      heightCm: t?.heightCm ?? "",
      hasResult,
      trialCount: trials.length,
      metrics: t?.metrics || {},
      latestTrialSummary: trials.map((tr, i) => ({
        idx: i + 1,
        isBest: tr.id === bestId,
        val: tr.metrics?.[primKey] ?? null
      })),
      shownCurve: shownTrial ? {
        id: shownTrial.id,
        kind: shownTrial.kind,
        moduleId,
        label: shownTrial.label || shownTrial.fileName || "Seneste forsøg",
        bodyMassKg: Number(t?.weightKg) || shownTrial.bodyMassKg || 60,
        acp2Summary: shownTrial.acp2Summary || null,
        customOnsetSec: shownTrial.customOnsetSec ?? null,
        rowsEncoded: downsampleEncodedForLiveResult(shownTrial.rowsEncoded || [], 220)
      } : null
    };
  }

  return {
    sessionId,
    sessionKind: "force_result_board",
    status: "active",
    updatedAt: Date.now(),
    expiresAt: Date.now() + TTL_MS,
    updatedBy: "host",
    title,
    moduleId,
    moduleName,
    roundName,
    roundDate,
    activeAthleteId: activeAthleteId || athleteOrder[0] || "",
    athleteOrder,
    athletesMap
  };
}

// ==================== 1. SINGLE-ATHLETE RESULTAT-IPAD QR MODAL (FROM RESULT / ANALYSIS PAGE) ====================
export async function openSingleResultIpadQrModal({
  state,
  athlete,
  test,
  moduleId = "",
  onRemoteBioUpdated
}) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    alert("📴 Du er offline lige nu (ingen internetforbindelse).\n\nLive Resultat-iPad via QR kræver netværksforbindelse.\n\nKraftplatform-analyse og .acp-kurver på PC'en virker 100% offline.");
    return;
  }
  const { sdk, db, config, isOffline, errorMessage } = await getFirestoreForLiveCapture();
  if (isOffline) {
    alert("📴 Du er offline lige nu — Resultat-iPad QR kræver internetforbindelse.");
    return;
  }
  if (errorMessage && (!sdk || !db)) {
    alert(`Kunne ikke åbne Resultat-iPad forbindelse:\n${errorMessage}`);
    return;
  }
  if (!sdk || !db || !config?.apiKey || !config?.projectId) {
    alert("Slå først Firebase Cloud-synkronisering til under ⚙️ Indstillinger → ☁️ Cloud-synkronisering, så Resultat-iPad'en kan hente resultatet live.");
    return;
  }

  const fpModIds = (test?.activeModules || []).filter((id) => getModuleById(id, state.labSettings)?.supportsAcp);
  const chosenModId = moduleId || fpModIds[0] || "imtp";
  const modDef = getModuleById(chosenModId, state.labSettings);

  const sessionId = `fpres_${athlete.id}_${chosenModId}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  const payload = buildResultSessionPayload({
    sessionId,
    title: `${athlete.profile?.name} — ${modDef?.shortName || "Kraftplatform"}`,
    moduleId: chosenModId,
    moduleName: modDef?.name || "Kraftplatform",
    roundName: test?.roundLabel || test?.name || "Test",
    roundDate: test?.date || new Date().toISOString().slice(0, 10),
    activeAthleteId: athlete.id,
    rosterMembers: [athlete],
    state
  });

  const docRef = sdk.doc(db, LIVE_COLLECTION, sessionId);
  try {
    await Promise.race([
      sdk.setDoc(docRef, JSON.parse(JSON.stringify(payload)), { merge: true }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("Firestore svarede ikke inden for 6 sekunder.")), 6000))
    ]);
  } catch (err) {
    const offNow = typeof navigator !== "undefined" && navigator.onLine === false;
    alert(
      offNow
        ? "📴 Du er offline — Resultat-iPad QR kræver internetforbindelse."
        : `Kunne ikke sende resultat til Firestore:\n${err?.message || err}`
    );
    return;
  }

  if (fpHostListeners.has(sessionId)) {
    try { fpHostListeners.get(sessionId)(); } catch {}
  }
  const unsub = sdk.onSnapshot(docRef, (snap) => {
    if (!snap.exists()) return;
    const d = snap.data();
    if (!d || d.updatedBy !== "ipad") return;
    const rAth = d.athletesMap?.[athlete.id];
    if (rAth && test) {
      let touched = false;
      if (rAth.weightKg !== "" && Number(rAth.weightKg) !== Number(test.weightKg)) {
        test.weightKg = Number(String(rAth.weightKg).replace(",", ".")) || rAth.weightKg;
        touched = true;
      }
      if (rAth.heightCm !== "" && Number(rAth.heightCm) !== Number(test.heightCm)) {
        test.heightCm = Number(String(rAth.heightCm).replace(",", ".")) || rAth.heightCm;
        touched = true;
      }
      if (touched) {
        test.updatedAt = Date.now();
        athlete.updatedAt = Date.now();
        recomputeTestSessionMetrics(test, state.labSettings);
        if (onRemoteBioUpdated) onRemoteBioUpdated(athlete);
      }
    }
  });
  fpHostListeners.set(sessionId, unsub);

  showSimpleQrPopup({
    title: `📺 Resultat-iPad QR — ${athlete.profile?.name}`,
    subtitle: `${modDef?.name || "Kraftplatform"} · Viser kurve, streger & scoreboard live på iPad`,
    sessionId,
    config,
    onKill: async () => {
      try { await sdk.deleteDoc(docRef); } catch {}
      if (fpHostListeners.has(sessionId)) { fpHostListeners.get(sessionId)(); fpHostListeners.delete(sessionId); }
    }
  });
}

function showSimpleQrPopup({ title, subtitle, sessionId, config, onKill }) {
  const savedBase = localStorage.getItem(PUBLIC_BASE_URL_KEY) || "";
  const defaultBase = window.location.origin + window.location.pathname;
  const curBase = savedBase || defaultBase;
  const buildUrl = (b) => `${b.replace(/#.*$/, "")}#ipad=${encodeURIComponent(sessionId)}&p=${encodeURIComponent(config.projectId)}&k=${encodeURIComponent(config.apiKey)}`;

  let modal = document.getElementById("fpSimpleQrModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "fpSimpleQrModal";
    modal.className = "modal-backdrop no-print";
    document.body.appendChild(modal);
  }
  modal.classList.remove("hidden");

  const render = (baseStr) => {
    const url = buildUrl(baseStr);
    const qr = generateQrSvg(url, { pixelSize: 228 });
    modal.innerHTML = `
      <div class="modal-card" style="max-width:500px;">
        <div class="modal-header">
          <div>
            <h2 style="margin:0;font-size:16px;">${esc(title)}</h2>
            <div class="help-text">${esc(subtitle)}</div>
          </div>
          <button type="button" id="fpQrCloseX" class="btn btn-ghost btn-sm">✕</button>
        </div>
        <div class="modal-body">
          <div style="text-align:center;padding:8px 0;">${qr}</div>
          <div class="form-field mt-8">
            <label style="font-size:11.5px;">URL til appen (ret hvis localhost)</label>
            <div style="display:flex;gap:6px;">
              <input id="fpQrBaseInp" type="text" class="text-input" value="${esc(baseStr)}" />
              <button type="button" id="fpQrUpdBtn" class="btn btn-secondary btn-sm">Opdatér</button>
            </div>
          </div>
          <div class="flex-between mt-12">
            <a href="${esc(url)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Åbn Resultat-skærm i ny fane ↗</a>
            <div class="btn-group">
              <button type="button" id="fpQrKillBtn" class="btn btn-danger btn-xs">Luk live-link</button>
              <button type="button" id="fpQrDoneBtn" class="btn btn-primary btn-sm">Færdig</button>
            </div>
          </div>
        </div>
      </div>
    `;
    modal.querySelector("#fpQrCloseX").onclick = () => modal.classList.add("hidden");
    modal.querySelector("#fpQrDoneBtn").onclick = () => modal.classList.add("hidden");
    modal.querySelector("#fpQrUpdBtn").onclick = () => {
      const nb = modal.querySelector("#fpQrBaseInp").value.trim() || defaultBase;
      localStorage.setItem(PUBLIC_BASE_URL_KEY, nb);
      render(nb);
    };
    modal.querySelector("#fpQrKillBtn").onclick = async () => {
      if (onKill) await onKill();
      modal.classList.add("hidden");
    };
  };
  render(curBase);
}

// ==================== 2. SIMPLIFIED HOST PC "KRAFTPLATFORM LIVE-VINDUE" + LIVE RESULTAT-IPAD SYNC ====================
export function openForcePlateLiveArena({
  state,
  team,
  roundName,
  roundDate,
  moduleId = "imtp",
  rosterMembers = [],
  onMutate
}) {
  if (!rosterMembers.length) return;
  const modDef = getModuleById(moduleId, state.labSettings);
  const primKey = modDef?.primaryMetric || "imtp_max_force_n";
  const primUnit = modDef?.fields?.find((f) => f.key === primKey)?.unit || "";
  const primDec = primKey.includes("force") ? 0 : 1;
  const rKey = String(roundName || "").trim().toLowerCase();

  let selectedAthId = rosterMembers[0]?.id || "";
  let selectedTrialId = null;
  let liveSessionId = `fparena_${team?.id || "all"}_${moduleId}_${rKey}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  let liveCloudActive = false;
  let showQrDrawer = false;
  let arenaErrorMsg = "";

  let backdrop = document.getElementById("fpLiveArenaBackdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "fpLiveArenaBackdrop";
    backdrop.className = "fp-arena-backdrop no-print";
    document.body.appendChild(backdrop);
  }
  backdrop.classList.remove("hidden");

  const ensureAthleteRoundTest = (ath) => {
    ath.tests = ath.tests || [];
    let t = ath.tests.find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === rKey);
    if (!t) {
      const prev = ath.tests[ath.tests.length - 1] || null;
      t = {
        id: uid("tst"),
        updatedAt: Date.now(),
        name: `Test #${ath.tests.length + 1} — ${roundName}`,
        roundLabel: roundName,
        date: roundDate || new Date().toISOString().slice(0, 10),
        weightKg: prev?.weightKg ?? "",
        heightCm: prev?.heightCm ?? "",
        invalidTest: false,
        equipment: { tester: state.labSettings?.lastTester || "" },
        moduleEquipment: { ...(prev?.moduleEquipment || {}) },
        jumpReachVariants: ["jr_both_two_standing"],
        activeModules: [moduleId],
        metrics: {},
        scalarTrials: {},
        coupledTrials: {},
        collapsedModules: [],
        trialsByModule: {}
      };
      ath.tests.push(t);
    } else if (!t.activeModules.includes(moduleId)) {
      t.activeModules.push(moduleId);
    }
    return t;
  };

  // Push latest scoreboard & queue state to Resultat-iPad in Firestore (if cloud enabled)
  const pushLiveBoardToCloud = async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      liveCloudActive = false;
      return { isOffline: true };
    }
    try {
      const { sdk, db, config, isOffline, errorMessage } = await getFirestoreForLiveCapture();
      if (isOffline) {
        liveCloudActive = false;
        return { isOffline: true };
      }
      if (errorMessage && (!sdk || !db)) {
        liveCloudActive = false;
        return { errorMessage };
      }
      if (!sdk || !db || !config?.apiKey) return null;
      const payload = buildResultSessionPayload({
        sessionId: liveSessionId,
        title: `${team?.name || "Hold"} — ${modDef?.shortName || moduleId}`,
        moduleId,
        moduleName: modDef?.name || "Kraftplatform",
        roundName,
        roundDate,
        activeAthleteId: selectedAthId,
        rosterMembers,
        state
      });
      const docRef = sdk.doc(db, LIVE_COLLECTION, liveSessionId);
      await Promise.race([
        sdk.setDoc(docRef, JSON.parse(JSON.stringify(payload)), { merge: true }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("Timeout mod Firestore")), 5000))
      ]);
      liveCloudActive = true;

      if (!fpHostListeners.has(liveSessionId)) {
        const unsub = sdk.onSnapshot(docRef, (snap) => {
          if (!snap.exists()) return;
          const d = snap.data();
          if (!d || d.updatedBy !== "ipad") return;
          let changed = [];
          // If athlete selected themselves on Resultat-iPad, follow along on PC!
          if (d.activeAthleteId && d.activeAthleteId !== selectedAthId && rosterMembers.some((m) => m.id === d.activeAthleteId)) {
            selectedAthId = d.activeAthleteId;
            selectedTrialId = null;
          }
          // Sync weight/height edits entered by athlete on Resultat-iPad
          for (const ath of rosterMembers) {
            const rm = d.athletesMap?.[ath.id];
            if (!rm) continue;
            const t = ensureAthleteRoundTest(ath);
            let touched = false;
            if (rm.weightKg !== "" && Number(rm.weightKg) !== Number(t.weightKg)) {
              t.weightKg = Number(String(rm.weightKg).replace(",", ".")) || rm.weightKg;
              touched = true;
            }
            if (rm.heightCm !== "" && Number(rm.heightCm) !== Number(t.heightCm)) {
              t.heightCm = Number(String(rm.heightCm).replace(",", ".")) || rm.heightCm;
              touched = true;
            }
            if (touched) {
              t.updatedAt = Date.now();
              ath.updatedAt = Date.now();
              recomputeTestSessionMetrics(t, state.labSettings);
              changed.push(ath);
            }
          }
          if (changed.length) {
            onMutate({ athletes: changed, rerender: false });
          }
          renderArena();
        });
        fpHostListeners.set(liveSessionId, unsub);
      }
      return { sdk, db, config };
    } catch {
      return null;
    }
  };

  const renderArena = async () => {
    const curAthIdx = Math.max(0, rosterMembers.findIndex((a) => a.id === selectedAthId));
    const curAth = rosterMembers[curAthIdx] || rosterMembers[0];
    if (!curAth) return;
    selectedAthId = curAth.id;

    const curTest = (curAth.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === rKey) || null;
    const modTrialsObj = curTest?.trialsByModule?.[moduleId] || { selectionMode: "best", trials: [] };
    const trials = Array.isArray(modTrialsObj.trials) ? modTrialsObj.trials : [];
    const bestId = modTrialsObj.bestTrialId;

    if (!selectedTrialId || !trials.some((t) => t.id === selectedTrialId)) {
      selectedTrialId = trials[trials.length - 1]?.id || bestId || null;
    }
    const activeTrial = trials.find((t) => t.id === selectedTrialId) || trials[trials.length - 1] || null;
    const bw = Number(curTest?.weightKg) || Number(activeTrial?.bodyMassKg) || 60;

    // Evaluate metrics for scoreboard (from selected trial if viewing a specific trial, else test metrics)
    let displayMetrics = curTest?.metrics || {};
    if (activeTrial) {
      const an = analyzeForceTrial(activeTrial, {
        bodyMassKg: bw,
        heightMode: curTest?.heightMode || "flight",
        addBodyWeight: Boolean(curTest?.imtpAddBodyWeight),
        moduleId
      });
      if (an?.metrics) displayMetrics = { ...displayMetrics, ...an.metrics };
    }
    const scoreTiles = buildScoreboardTiles(moduleId, displayMetrics);

    // Build "Up Next" queue starting right after curAthIdx (preferring athletes who haven't completed yet)
    const upNext = [];
    for (let offset = 1; offset < rosterMembers.length; offset++) {
      const cand = rosterMembers[(curAthIdx + offset) % rosterMembers.length];
      const ct = (cand.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === rKey);
      const done = (ct?.trialsByModule?.[moduleId]?.trials?.length || 0) > 0;
      upNext.push({ ath: cand, done });
    }

    let qrBoxHtml = "";
    if (showQrDrawer) {
      const cloudInfo = await pushLiveBoardToCloud();
      if (cloudInfo?.config) {
        const base = localStorage.getItem(PUBLIC_BASE_URL_KEY) || (window.location.origin + window.location.pathname);
        const fullUrl = `${base.replace(/#.*$/, "")}#ipad=${encodeURIComponent(liveSessionId)}&p=${encodeURIComponent(cloudInfo.config.projectId)}&k=${encodeURIComponent(cloudInfo.config.apiKey)}`;
        qrBoxHtml = `
          <div style="background:#ffffff;border:2px solid #38bdf8;border-radius:12px;padding:12px 16px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;color:#0f1d2d;">
            <div style="flex:1 1 260px;">
              <strong style="font-size:14.5px;color:#0f5c8a;">📺 Scan med Resultat-iPad ved Kraftplatformen</strong>
              <p class="help-text mt-4" style="margin-bottom:8px;">
                Udøveren kan se sit eget navn, tjekke/rette sin <strong>højde &amp; vægt</strong>, se <strong>kurve + scoreboard</strong> straks du åbner <code>.acp</code>-filen, og se rækkefølgen af de næste løftere nederst!
              </p>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <input id="arenaQrBaseInp" type="text" class="compact-input" style="width:260px;" value="${esc(base)}" />
                <button type="button" id="arenaQrUpdBaseBtn" class="btn btn-secondary btn-xs">Opdatér URL</button>
                <a href="${esc(fullUrl)}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">Test i ny fane ↗</a>
              </div>
            </div>
            <div>${generateQrSvg(fullUrl, { pixelSize: 168 })}</div>
          </div>
        `;
      } else if (cloudInfo?.isOffline || (typeof navigator !== "undefined" && navigator.onLine === false)) {
        qrBoxHtml = `<div class="lac-baseline-notice warn mb-12">📴 <strong>Du er offline lige nu.</strong> Live deling med Resultat-iPad kræver internetforbindelse — men du kan roligt køre videre og indlæse alle <code>.acp</code>-filer lokalt her i Live-styringen!</div>`;
      } else if (cloudInfo?.errorMessage) {
        qrBoxHtml = `<div class="lac-baseline-notice warn mb-12">⚠️ <strong>Kunne ikke kontakte Firestore:</strong> ${esc(cloudInfo.errorMessage)} — dine <code>.acp</code>-filer gemmes fortsat 100% lokalt på PC'en.</div>`;
      } else {
        qrBoxHtml = `<div class="lac-baseline-notice warn mb-12">Slå Firebase Cloud til under ⚙️ Indstillinger → ☁️ Cloud-synkronisering for at dele live med Resultat-iPad'en.</div>`;
      }
    }

    backdrop.innerHTML = `
      <div class="fp-arena-modal">
        <div class="fp-arena-head">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <button type="button" id="fpArenaBackCloseBtn" class="btn btn-secondary btn-sm" style="font-weight:800;">← Tilbage til Testrunde</button>
            <div>
              <div style="font-size:11px;font-weight:800;letter-spacing:0.05em;color:#7dd3fc;text-transform:uppercase;">⚖️ KRAFTPLATFORM LIVE-STYRING · ${esc(team?.name || "")} (${esc(roundName)})</div>
              <strong style="font-size:17px;">${esc(modDef?.name || moduleId)}</strong>
            </div>
          </div>

          <div class="btn-group">
            <button type="button" id="fpArenaToggleQrBtn" class="btn ${showQrDrawer ? "btn-primary" : "btn-accent"} btn-sm">
              📺 Resultat-iPad (QR) ${liveCloudActive ? "🟢" : ""}
            </button>
            <button type="button" id="fpArenaCloseXBtn" class="btn btn-ghost btn-sm" style="color:#fff;border-color:rgba(255,255,255,0.25);">✕</button>
          </div>
        </div>

        <div class="fp-arena-body">
          <!-- Left: Athlete Roster & Queue -->
          <div class="fp-queue-panel">
            <div style="padding:9px 12px;background:#f1f5f9;border-bottom:1px solid #cbd5e1;font-size:11.5px;font-weight:800;color:#334155;display:flex;justify-content:space-between;">
              <span>UDØVERE PÅ HOLDET (${rosterMembers.length})</span>
              <span>BEDST</span>
            </div>
            <div class="fp-queue-list">
              ${rosterMembers.map((ath, idx) => {
                const t = (ath.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === rKey);
                const trCnt = t?.trialsByModule?.[moduleId]?.trials?.length || 0;
                const bestV = t?.metrics?.[primKey];
                return `
                  <button type="button" class="fp-queue-row ${ath.id === curAth.id ? "is-active" : ""} ${trCnt > 0 ? "is-done" : ""}" data-fpqath="${esc(ath.id)}">
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${idx + 1}. ${esc(ath.profile?.name)}</span>
                    <span class="mono" style="font-size:12px;">${bestV !== undefined && bestV !== null ? `${fmtDa(bestV, primDec)} ${primUnit}` : (trCnt ? `✓ (${trCnt})` : "–")}</span>
                  </button>
                `;
              }).join("")}
            </div>
          </div>

          <!-- Right: Full-Height Active Lifter Scoreboard, 1-Click .acp Upload, Force Curve & Up-Next Strip -->
          <div class="fp-main-column">
            ${qrBoxHtml}
            ${arenaErrorMsg ? `
              <div class="acp-format-error-banner">
                <span>🚫 <strong>Forkert testformat afvist:</strong> ${esc(arenaErrorMsg)}</span>
                <button type="button" id="fpDismissErrBtn" class="btn btn-ghost btn-xs">✕ Luk</button>
              </div>
            ` : ""}

            <!-- Scoreboard Hero + Big Open .acp Button -->
            <div class="fp-scoreboard-hero" id="fpArenaDropZone">
              <div class="flex-between" style="gap:12px;flex-wrap:wrap;">
                <div>
                  <div style="font-size:11px;font-weight:800;color:#7dd3fc;text-transform:uppercase;">AKTIV PÅ PLATFORMEN</div>
                  <div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;">
                    <h2 style="margin:2px 0 0;font-size:26px;font-weight:900;color:#ffffff;">${esc(curAth.profile?.name)}</h2>
                    <div style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:#cbd5e1;">
                      <span>Vægt:</span>
                      <input id="fpQuickWeightInp" type="number" step="0.1" class="sw-input" style="width:68px;padding:3px 6px;font-size:13px;" value="${esc(curTest?.weightKg ?? "")}" placeholder="kg" />
                      <span>kg · Højde:</span>
                      <input id="fpQuickHeightInp" type="number" step="0.5" class="sw-input" style="width:68px;padding:3px 6px;font-size:13px;" value="${esc(curTest?.heightCm ?? "")}" placeholder="cm" />
                      <span>cm</span>
                    </div>
                  </div>
                </div>

                <div class="btn-group">
                  ${isAccuPowerBridgeEnabled(state.labSettings) ? `
                    <button type="button" id="fpOpenAccuPowerBtn" class="btn btn-primary" style="background:#0284c7;font-size:14px;padding:9px 16px;box-shadow:0 4px 14px rgba(2,132,199,0.4);">
                      ⚡ Mål på kraftplatform
                    </button>
                  ` : ""}
                  <label class="btn ${isAccuPowerBridgeEnabled(state.labSettings) ? "btn-secondary" : "btn-primary"}" style="cursor:pointer;${isAccuPowerBridgeEnabled(state.labSettings) ? "" : "background:#0284c7;box-shadow:0 4px 14px rgba(2,132,199,0.4);"}font-size:14px;padding:9px 15px;">
                    📂 Åbn .acp-fil for ${esc((curAth.profile?.name || "").split(" ")[0])}
                    <input id="fpArenaAcpFileInput" type="file" accept=".acp,.acp2,.txt" multiple hidden />
                  </label>
                  <button type="button" id="fpNextLifterBtn" class="btn btn-secondary" style="padding:9px 13px;">Næste løfter →</button>
                </div>
              </div>

              <!-- Big Scoreboard KPI Tiles -->
              <div class="fp-score-tiles">
                ${scoreTiles.map((st) => `
                  <div class="fp-score-tile ${st.primary ? "is-primary" : ""}">
                    <div class="fp-score-lbl">${esc(st.label)}</div>
                    <div class="fp-score-val">${esc(st.val)} <span style="font-size:13px;font-weight:700;opacity:0.8;">${esc(st.unit)}</span></div>
                  </div>
                `).join("")}
              </div>
            </div>

            <!-- Trials Bar + Force Curve with Analysis Lines -->
            <div class="card fp-curve-card-grow">
              <div class="card-header" style="padding:9px 14px;">
                <div class="trial-pills-bar">
                  <strong style="font-size:12.5px;margin-right:4px;">Forsøg (${trials.length}):</strong>
                  ${trials.length ? trials.map((tr, i) => {
                    const v = tr.metrics?.[primKey];
                    const isB = tr.id === bestId;
                    const qRes = tr.quality || diagnoseForceTrialQuality(tr, null, { moduleId, bodyMassKg: Number(curTest?.weightKg) || 60 });
                    const qDot = qRes?.hasCritical ? " 🔴" : qRes?.hasWarn ? " 🟡" : " 🟢";
                    const qTip = (qRes?.issues || []).map((x) => x.text).join(" | ");
                    return `
                      <span class="trial-pill ${isB ? "is-best" : ""} ${tr.id === activeTrial?.id ? "is-selected" : ""}" ${qTip ? `title="${esc(qTip)}"` : ""} data-fppicktr="${esc(tr.id)}">
                        <span>#${i + 1}${isB ? " ★" : ""}${qDot}: ${v !== undefined ? `${fmtDa(v, primDec)} ${primUnit}` : esc(tr.label)}</span>
                        <button type="button" class="tp-del" data-fpdeltr="${esc(tr.id)}" title="Slet forsøg">✕</button>
                      </span>
                    `;
                  }).join("") : `<span class="help-text">Træk en <code>.acp</code>-fil ind på scoreboardet eller klik på <strong>📂 Åbn .acp-fil</strong> ovenfor.</span>`}
                </div>
              </div>
              <div class="card-body">
                ${activeTrial
                  ? renderForceCurveSvg(activeTrial, {
                      bodyMassKg: bw,
                      heightMode: curTest?.heightMode || "flight",
                      addBodyWeight: Boolean(curTest?.imtpAddBodyWeight),
                      showPowerOverlay: true,
                      width: 1020,
                      height: 340
                    })
                  : `<div style="padding:36px 16px;text-align:center;" class="help-text">Kurven med analyse-streger vises her så snart du indlæser første <code>.acp</code>-fil for <strong>${esc(curAth.profile?.name)}</strong>.</div>`
                }
              </div>
            </div>

            <!-- Bottom "Næste der skal løfte / hoppe" Queue Strip -->
            <div class="fp-upnext-strip">
              <strong style="font-size:12px;color:#475569;white-space:nowrap;">⏭️ Rækkefølge / Næste på platformen:</strong>
              ${upNext.slice(0, 8).map(({ ath, done }) => `
                <button type="button" class="fp-upnext-chip ${done ? "is-done" : ""}" data-fpqath="${esc(ath.id)}">
                  ${done ? "✓ " : ""}${esc(ath.profile?.name)}
                </button>
              `).join("")}
            </div>
          </div>
        </div>
      </div>
    `;

    // Wire events inside Arena
    const closeArena = () => { arenaErrorMsg = ""; backdrop.classList.add("hidden"); };
    const dismissErr = backdrop.querySelector("#fpDismissErrBtn");
    if (dismissErr) dismissErr.onclick = () => { arenaErrorMsg = ""; renderArena(); };
    backdrop.querySelector("#fpArenaBackCloseBtn").onclick = closeArena;
    backdrop.querySelector("#fpArenaCloseXBtn").onclick = closeArena;

    backdrop.querySelector("#fpArenaToggleQrBtn").onclick = () => {
      showQrDrawer = !showQrDrawer;
      renderArena();
    };

    const updBaseBtn = backdrop.querySelector("#arenaQrUpdBaseBtn");
    if (updBaseBtn) {
      updBaseBtn.onclick = () => {
        const nb = backdrop.querySelector("#arenaQrBaseInp").value.trim();
        if (nb) localStorage.setItem(PUBLIC_BASE_URL_KEY, nb);
        renderArena();
      };
    }

    const handleArenaAccuTrialSaved = async ({ savedTrial }) => {
      if (backdrop.classList.contains("hidden")) return;
      if (savedTrial?.id) selectedTrialId = savedTrial.id;
      if (liveCloudActive) await pushLiveBoardToCloud();
      renderArena();
    };

    // Hold AccuPower Lab synkroniseret med den aktive løfter på platformen, hvis popup'en allerede er åben
    syncAccuPowerPopupIfOpen({
      state,
      athlete: curAth,
      test: curTest || ensureAthleteRoundTest(curAth),
      moduleId,
      autoArm: false,
      onArenaTrialSaved: handleArenaAccuTrialSaved
    });

    const fpAccuBtn = backdrop.querySelector("#fpOpenAccuPowerBtn");
    if (fpAccuBtn) {
      fpAccuBtn.onclick = () => {
        const t = ensureAthleteRoundTest(curAth);
        openAccuPowerLabPopup({
          state,
          athlete: curAth,
          test: t,
          moduleId,
          autoArm: false,
          onArenaTrialSaved: handleArenaAccuTrialSaved,
          onBlocked: () => alert("Browseren blokerede popup-vinduet. Tillad popups for denne side for at åbne AccuPower Lab.")
        });
      };
    }

    backdrop.querySelectorAll("[data-fpqath]").forEach((btn) => {
      btn.onclick = () => {
        selectedAthId = btn.dataset.fpqath;
        selectedTrialId = null;
        arenaErrorMsg = "";
        if (liveCloudActive) pushLiveBoardToCloud();
        renderArena();
      };
    });

    backdrop.querySelector("#fpNextLifterBtn").onclick = () => {
      const nextPending = upNext.find((x) => !x.done) || upNext[0];
      if (nextPending) {
        selectedAthId = nextPending.ath.id;
        selectedTrialId = null;
        arenaErrorMsg = "";
        if (liveCloudActive) pushLiveBoardToCloud();
        renderArena();
      }
    };

    backdrop.querySelector("#fpQuickWeightInp").onchange = (e) => {
      const t = ensureAthleteRoundTest(curAth);
      t.weightKg = e.target.value === "" ? "" : Number(String(e.target.value).replace(",", "."));
      t.updatedAt = Date.now();
      curAth.updatedAt = Date.now();
      recomputeTestSessionMetrics(t, state.labSettings);
      onMutate({ athlete: curAth, rerender: false });
      if (liveCloudActive) pushLiveBoardToCloud();
      renderArena();
    };

    backdrop.querySelector("#fpQuickHeightInp").onchange = (e) => {
      const t = ensureAthleteRoundTest(curAth);
      t.heightCm = e.target.value === "" ? "" : Number(String(e.target.value).replace(",", "."));
      t.updatedAt = Date.now();
      curAth.updatedAt = Date.now();
      onMutate({ athlete: curAth, rerender: false });
      if (liveCloudActive) pushLiveBoardToCloud();
    };

    backdrop.querySelectorAll("[data-fppicktr]").forEach((pill) => {
      pill.onclick = (e) => {
        if (e.target.closest("[data-fpdeltr]")) return;
        selectedTrialId = pill.dataset.fppicktr;
        renderArena();
      };
    });

    backdrop.querySelectorAll("[data-fpdeltr]").forEach((delB) => {
      delB.onclick = (e) => {
        e.stopPropagation();
        if (!curTest?.trialsByModule?.[moduleId]) return;
        const delId = delB.dataset.fpdeltr;
        recordTrialTombstone(state, curTest, delId);
        curTest.trialsByModule[moduleId].trials = (curTest.trialsByModule[moduleId].trials || []).filter((t) => t.id !== delId);
        const nowMs = Date.now();
        if (curTest.trialsByModule[moduleId].trials.length === 0) {
          const clearedKeys = (modDef?.fields || []).map((f) => f.key);
          for (const fk of clearedKeys) {
            if (curTest.metrics && fk in curTest.metrics) curTest.metrics[fk] = null;
          }
          recordClearedMetricStamp(curTest, clearedKeys, nowMs);
        }
        selectedTrialId = null;
        curTest.updatedAt = nowMs;
        curAth.updatedAt = nowMs;
        recomputeTestSessionMetrics(curTest, state.labSettings);
        onMutate({ athlete: curAth, syncMeta: true, rerender: false });
        if (liveCloudActive) pushLiveBoardToCloud();
        renderArena();
      };
    });

    const ingestArenaAcp = async (fileList) => {
      const files = Array.from(fileList || []);
      if (!files.length) return;
      const acp2Map = new Map();
      const acpFiles = [];
      for (const f of files) {
        if (f.name.toLowerCase().endsWith(".acp2")) acp2Map.set(f.name.slice(0, -1).toLowerCase(), await f.text());
        else acpFiles.push(f);
      }

      const t = ensureAthleteRoundTest(curAth);
      if (!t.trialsByModule[moduleId]) t.trialsByModule[moduleId] = { selectionMode: "best", trials: [] };

      let lastCreatedId = null;
      const errors = [];
      for (const f of acpFiles) {
        try {
          const parsed = parseAcpFileText(await f.text(), f.name, acp2Map.get(f.name.toLowerCase()) || "");
          const check = validateAcpForTargetModule(parsed, moduleId, modDef?.name || moduleId);
          if (!check.ok) {
            errors.push(check.reason);
            continue;
          }
          if (parsed.bodyMassKg && (!t.weightKg || Number(t.weightKg) <= 0)) {
            t.weightKg = parsed.bodyMassKg;
          }
          const newId = uid("tr");
          lastCreatedId = newId;
          t.trialsByModule[moduleId].trials.push({
            id: newId,
            moduleId,
            label: `Forsøg ${t.trialsByModule[moduleId].trials.length + 1}`,
            fileName: f.name,
            kind: modDef?.acpKind || parsed.kind,
            bodyMassKg: parsed.bodyMassKg,
            acp2Summary: parsed.acp2Summary,
            rowsEncoded: encodeCompactSeries(parsed.series, 800)
          });
        } catch (err) {
          errors.push(`Kunne ikke læse "${f.name}": ${err.message}`);
        }
      }

      arenaErrorMsg = errors.join(" · ");
      if (lastCreatedId) {
        selectedTrialId = lastCreatedId;
        t.updatedAt = Date.now();
        curAth.updatedAt = Date.now();
        recomputeTestSessionMetrics(t, state.labSettings);
        onMutate({ athlete: curAth, rerender: false });
        await pushLiveBoardToCloud();
      }
      renderArena();
    };

    backdrop.querySelector("#fpArenaAcpFileInput").onchange = async (e) => {
      await ingestArenaAcp(e.target.files);
      e.target.value = "";
    };
    const dz = backdrop.querySelector("#fpArenaDropZone");
    dz.ondragover = (e) => { e.preventDefault(); dz.style.outline = "3px solid #38bdf8"; };
    dz.ondragleave = () => { dz.style.outline = ""; };
    dz.ondrop = (e) => { e.preventDefault(); dz.style.outline = ""; ingestArenaAcp(e.dataTransfer?.files); };
  };

  // Auto-init live cloud board silently if Firebase Cloud is configured
  pushLiveBoardToCloud().then(() => renderArena());
}

// ==================== 3. CLIENT RESULTAT-IPAD RENDERER (WHEN sessionDoc.sessionKind === 'force_result_board') ====================
export function renderResultBoardOnIpad({ root, sessionDoc, wakeOn, queuePatch, onPickLocalAthlete, localPickedAthId }) {
  const order = sessionDoc.athleteOrder || Object.keys(sessionDoc.athletesMap || {});
  const roster = order.map((id) => sessionDoc.athletesMap?.[id]).filter(Boolean);

  // Follow host's activeAthleteId unless athlete tapped someone locally (and sync selection back to host!)
  const activeId = localPickedAthId && roster.some((r) => r.athleteId === localPickedAthId)
    ? localPickedAthId
    : (sessionDoc.activeAthleteId || roster[0]?.athleteId);

  const curIdx = Math.max(0, roster.findIndex((r) => r.athleteId === activeId));
  const curAth = roster[curIdx] || roster[0];
  if (!curAth) {
    root.innerHTML = `<div class="card"><div class="card-body">Ingen udøvere i sessionen endnu.</div></div>`;
    return;
  }

  const scoreTiles = buildScoreboardTiles(sessionDoc.moduleId, curAth.metrics || {});
  const upNext = [];
  for (let offset = 1; offset < roster.length; offset++) {
    upNext.push(roster[(curIdx + offset) % roster.length]);
  }

  root.innerHTML = `
    <div class="ipad-unified-bar mb-10">
      <div class="ipad-unified-left">
        <span id="ipadLiveSyncPill" class="ipad-sync-icon-badge st-online"><span class="sync-dot"></span><span>Live Resultat-skærm</span></span>
        <strong style="font-size:15px;">⚖️ ${esc(sessionDoc.title || sessionDoc.moduleName)}</strong>
        <span class="ipad-date-badge">📅 ${esc(sessionDoc.roundName)}</span>
      </div>
      <div class="ipad-unified-right">
        ${roster.length > 1 ? `
          <select id="ipadResAthPicker" class="select-input" style="height:32px;font-weight:800;min-width:195px;background:#fff;color:#0f1d2d;">
            ${roster.map((r, i) => `<option value="${esc(r.athleteId)}" ${r.athleteId === curAth.athleteId ? "selected" : ""}>${i + 1}. ${esc(r.name)} ${r.hasResult ? "✓" : ""}</option>`).join("")}
          </select>
        ` : ""}
        <span class="ipad-wakelock-pill ${wakeOn ? "is-on" : ""}" title="Skærm holdes vågen">☀</span>
      </div>
    </div>

    <!-- Scoreboard + Athlete Self-Check for Weight & Height -->
    <div class="fp-scoreboard-hero mb-10">
      <div class="flex-between" style="gap:12px;flex-wrap:wrap;">
        <div>
          <div style="font-size:11px;font-weight:800;color:#7dd3fc;text-transform:uppercase;">AKTIV UDØVER PÅ KRAFTPLATFORMEN</div>
          <h1 style="margin:2px 0 0;font-size:28px;font-weight:900;color:#ffffff;">${esc(curAth.name)}</h1>
        </div>

        <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;background:rgba(255,255,255,0.08);padding:8px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.16);">
          <div class="sw-field">
            <label style="color:#bae6fd;">DIN VÆGT (KG)</label>
            <input id="ipadResWeightInp" type="number" step="0.1" inputmode="decimal" class="sw-input" style="width:84px;height:36px;font-size:16px;" value="${esc(curAth.weightKg ?? "")}" placeholder="kg" />
          </div>
          <div class="sw-field">
            <label style="color:#bae6fd;">DIN HØJDE (CM)</label>
            <input id="ipadResHeightInp" type="number" step="0.5" inputmode="decimal" class="sw-input" style="width:84px;height:36px;font-size:16px;" value="${esc(curAth.heightCm ?? "")}" placeholder="cm" />
          </div>
        </div>
      </div>

      ${curAth.hasResult ? `
        <div class="fp-score-tiles">
          ${scoreTiles.map((st) => `
            <div class="fp-score-tile ${st.primary ? "is-primary" : ""}">
              <div class="fp-score-lbl">${esc(st.label)}</div>
              <div class="fp-score-val">${esc(st.val)} <span style="font-size:13px;font-weight:700;opacity:0.8;">${esc(st.unit)}</span></div>
            </div>
          `).join("")}
        </div>
      ` : `
        <div style="margin-top:14px;padding:14px;border-radius:10px;background:rgba(255,255,255,0.07);border:1px dashed rgba(255,255,255,0.25);text-align:center;color:#e2e8f0;font-size:14.5px;">
          ⏳ Klar på platformen! Tjek gerne din <strong>vægt og højde</strong> ovenfor — dit resultat og din kraftkurve kommer frem her på skærmen, så snart løftet/hoppet er gemt.
        </div>
      `}
    </div>

    <!-- Live Force Curve with Phase / RFD Lines -->
    ${curAth.shownCurve ? `
      <div class="card mb-10">
        <div class="card-header" style="padding:8px 14px;">
          <h2 style="font-size:14px;">📈 Kraftkurve &amp; Analyse (${esc(curAth.trialCount)} forsøg registreret)</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${(curAth.latestTrialSummary || []).map((ts) => `
              <span class="badge ${ts.isBest ? "badge-success" : "badge-neutral"}">#${ts.idx}${ts.isBest ? " ★" : ""}: ${ts.val !== null ? fmtDa(ts.val, ts.val > 100 ? 0 : 1) : "–"}</span>
            `).join("")}
          </div>
        </div>
        <div class="card-body">
          ${renderForceCurveSvg(curAth.shownCurve, {
            bodyMassKg: Number(curAth.weightKg) || curAth.shownCurve.bodyMassKg || 60,
            showPowerOverlay: true,
            width: 840,
            height: 270
          })}
        </div>
      </div>
    ` : ""}

    <!-- Bottom Queue: Next lifters + Tap any person -->
    ${roster.length > 1 ? `
      <div class="fp-upnext-strip">
        <strong style="font-size:12.5px;color:#0f1d2d;white-space:nowrap;">⏭️ Næste i rækkefølgen (tryk for at vælge dig selv):</strong>
        ${upNext.map((r) => `
          <button type="button" class="fp-upnext-chip ${r.hasResult ? "is-done" : ""}" data-ipadrespick="${esc(r.athleteId)}">
            ${r.hasResult ? "✓ " : ""}${esc(r.name)}
          </button>
        `).join("")}
      </div>
    ` : ""}
  `;

  const sel = root.querySelector("#ipadResAthPicker");
  if (sel) {
    sel.onchange = () => {
      onPickLocalAthlete(sel.value);
      queuePatch("activeAthleteId", sel.value, true);
    };
  }

  root.querySelectorAll("[data-ipadrespick]").forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.ipadrespick;
      onPickLocalAthlete(id);
      queuePatch("activeAthleteId", id, true);
    };
  });

  const wInp = root.querySelector("#ipadResWeightInp");
  if (wInp) {
    wInp.onchange = () => {
      curAth.weightKg = wInp.value;
      queuePatch(`athletesMap.${curAth.athleteId}.weightKg`, wInp.value, true);
    };
  }
  const hInp = root.querySelector("#ipadResHeightInp");
  if (hInp) {
    hInp.onchange = () => {
      curAth.heightCm = hInp.value;
      queuePatch(`athletesMap.${curAth.athleteId}.heightCm`, hInp.value, true);
    };
  }
}
