// js/accupower-bridge.js — Direkte integration med AccuPower Lab (https://lsolesen.github.io/vih-accupower/)
import { getModuleById, recomputeTestSessionMetrics, clearFieldTombstoneOnSet, createNewTestSession, uid } from "./storage.js?v=70";
import { encodeCompactSeries } from "./acp-parser.js?v=70";

export const ACCUPOWER_APP_URL = "https://lsolesen.github.io/vih-accupower/";
export const ACCUPOWER_TARGET_ORIGIN = "https://lsolesen.github.io";
const ACCUPOWER_WINDOW_NAME = "AccuPowerLab";
const ACCUPOWER_WINDOW_FEATURES = "width=1280,height=840,resizable=yes,scrollbars=yes";

export const MODULE_TO_ACCUPOWER_TEST_TYPE = {
  imtp: "imtp",
  dj_force: "drop_jump",
  abalakov_force: "cmj_arms",
  cmj_force: "cmj_no_arms",
  sj_force: "squat_jump"
};

export const ACCUPOWER_TEST_TYPE_TO_MODULE = {
  imtp: { moduleId: "imtp", acpKind: "imtp", label: "IMTP-test" },
  drop_jump: { moduleId: "dj_force", acpKind: "dj", label: "Drop Jump (DJ)" },
  cmj_arms: { moduleId: "abalakov_force", acpKind: "abalakov", label: "Abalakov" },
  cmj_no_arms: { moduleId: "cmj_force", acpKind: "cmj", label: "CMJ" },
  squat_jump: { moduleId: "sj_force", acpKind: "sj", label: "Squat Jump (SJ)" }
};

let _accuPopupWin = null;
let _listenerInstalled = false;
let _pendingConfigureMessage = null;
let _activeTargetCtx = { athleteId: null, testId: null, moduleId: "cmj_force", onArenaTrialSaved: null };
const _recentTrialSignatures = new Map();

function numOrNull(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function isAccuPowerBridgeEnabled(labSettings) {
  return labSettings?.enableAccuPowerBridge !== false;
}

function resolveAthleteKnownWeightKg(athlete, test) {
  const tw = numOrNull(test?.weightKg);
  if (tw && tw > 15 && tw < 260) return +tw.toFixed(1);
  const tests = Array.isArray(athlete?.tests) ? athlete.tests : [];
  for (let i = tests.length - 1; i >= 0; i--) {
    const w = numOrNull(tests[i]?.weightKg);
    if (w && w > 15 && w < 260) return +w.toFixed(1);
  }
  return null;
}

function buildConfigureEnvelope({ athlete, test, moduleId, autoArm = false }) {
  const testType = MODULE_TO_ACCUPOWER_TEST_TYPE[moduleId] || "cmj_no_arms";
  const athleteName = String(athlete?.profile?.name || athlete?.id || "Udøver").trim();
  const bwKg = resolveAthleteKnownWeightKg(athlete, test);

  const payload = {
    testType,
    athleteName,
    autoArm: Boolean(autoArm)
  };
  if (bwKg !== null) {
    payload.bodyWeightKg = bwKg;
  }
  return {
    type: "ACCUPOWER_CONFIGURE",
    payload
  };
}

function postConfigureToPopup(msg) {
  if (!_accuPopupWin || _accuPopupWin.closed) return false;
  try {
    _accuPopupWin.postMessage(msg, ACCUPOWER_TARGET_ORIGIN);
    return true;
  } catch {
    return false;
  }
}

/**
 * Åbner (eller genbruger) AccuPower Lab i et 1280x840 popup-vindue og sender ACCUPOWER_CONFIGURE.
 */
export function openAccuPowerLabPopup({
  state,
  athlete,
  test,
  moduleId = "cmj_force",
  autoArm = false,
  onArenaTrialSaved = null,
  onBlocked = null
} = {}) {
  if (!isAccuPowerBridgeEnabled(state?.labSettings)) return { ok: false, disabled: true };
  if (!athlete) return { ok: false, noAthlete: true };

  _activeTargetCtx = {
    athleteId: athlete.id,
    testId: test?.id || null,
    moduleId: MODULE_TO_ACCUPOWER_TEST_TYPE[moduleId] ? moduleId : "cmj_force",
    onArenaTrialSaved: typeof onArenaTrialSaved === "function" ? onArenaTrialSaved : null
  };

  const msg = buildConfigureEnvelope({
    athlete,
    test,
    moduleId: _activeTargetCtx.moduleId,
    autoArm
  });
  _pendingConfigureMessage = msg;

  const wasOpen = Boolean(_accuPopupWin && !_accuPopupWin.closed);
  if (wasOpen) {
    _accuPopupWin.focus();
    postConfigureToPopup(msg);
    setTimeout(() => postConfigureToPopup(msg), 350);
    return { ok: true, reused: true };
  }

  _accuPopupWin = window.open(ACCUPOWER_APP_URL, ACCUPOWER_WINDOW_NAME, ACCUPOWER_WINDOW_FEATURES);
  if (!_accuPopupWin) {
    if (typeof onBlocked === "function") onBlocked();
    return { ok: false, blocked: true };
  }

  _accuPopupWin.focus();
  try {
    _accuPopupWin.addEventListener?.("load", () => postConfigureToPopup(msg), { once: true });
  } catch {}
  setTimeout(() => postConfigureToPopup(msg), 800);
  setTimeout(() => postConfigureToPopup(msg), 1700);
  return { ok: true, reused: false };
}

/**
 * Opdaterer et allerede åbent AccuPower Lab-vindue lydløst (f.eks. ved "Næste løfter →" i Live-arenaen).
 */
export function syncAccuPowerPopupIfOpen({
  state,
  athlete,
  test,
  moduleId = "cmj_force",
  autoArm = false,
  onArenaTrialSaved = null
} = {}) {
  if (!isAccuPowerBridgeEnabled(state?.labSettings)) return false;
  if (!_accuPopupWin || _accuPopupWin.closed || !athlete) return false;

  _activeTargetCtx = {
    athleteId: athlete.id,
    testId: test?.id || null,
    moduleId: MODULE_TO_ACCUPOWER_TEST_TYPE[moduleId] ? moduleId : "cmj_force",
    onArenaTrialSaved: typeof onArenaTrialSaved === "function" ? onArenaTrialSaved : _activeTargetCtx.onArenaTrialSaved
  };
  const msg = buildConfigureEnvelope({ athlete, test, moduleId: _activeTargetCtx.moduleId, autoArm });
  _pendingConfigureMessage = msg;
  return postConfigureToPopup(msg);
}

function convertSamplesToSeries(samples) {
  if (!Array.isArray(samples) || samples.length < 15) return [];
  const rawPts = [];
  for (const s of samples) {
    if (!s || typeof s !== "object") continue;
    const t = Number(s.t);
    const fz = Number(s.fz);
    if (Number.isFinite(t) && Number.isFinite(fz)) {
      rawPts.push({ t, fz });
    }
  }
  if (rawPts.length < 15) return [];

  // Håndtér både sekunder (0.000, 0.005...) og millisekunder (0, 5, 10...)
  const t0 = rawPts[0].t;
  const span = rawPts[rawPts.length - 1].t - t0;
  const dt1 = rawPts[1].t - t0;
  const isMs = span > 60 && dt1 >= 0.4;

  return rawPts.map((pt) => ({
    t: isMs ? (pt.t - t0) / 1000 : (t0 < 0 ? pt.t - t0 : pt.t),
    fz: pt.fz,
    rawFz: pt.fz,
    vel: 0,
    pwr: 0
  }));
}

export function mapAccuPowerMetricsToModule(targetModId, trial, fallbackBwKg = 0) {
  const tm = trial?.metrics || {};
  const out = {};
  const bwKg = numOrNull(trial?.bodyWeightKg) ??
    (numOrNull(trial?.bodyWeightN) ? +(Number(trial.bodyWeightN) / 9.81).toFixed(1) : null) ??
    (fallbackBwKg > 0 ? fallbackBwKg : null);
  const bwN = numOrNull(trial?.bodyWeightN) ?? (bwKg ? bwKg * 9.81 : 0);

  if (targetModId === "imtp") {
    const grossN = numOrNull(tm.peakForceGrossN) ?? (numOrNull(tm.peakForceNetN) !== null ? numOrNull(tm.peakForceNetN) + bwN : null);
    const grossKg = numOrNull(tm.peakForceGrossKg) ?? (grossN !== null ? grossN / 9.81 : null);
    if (grossN !== null) out.imtp_max_force_n = +grossN.toFixed(1);
    if (grossKg !== null) out.imtp_max_force_kg = +grossKg.toFixed(1);
    if (grossKg !== null && bwKg > 0) out.imtp_rel_strength = +(grossKg / bwKg).toFixed(2);
    else if (numOrNull(tm.relativePeakNKg) !== null) out.imtp_rel_strength = +(Number(tm.relativePeakNKg) / 9.81).toFixed(2);

    if (numOrNull(tm.rfd100Ns) !== null) out.imtp_rfd_100 = Math.round(Number(tm.rfd100Ns));
    if (numOrNull(tm.rfd250Ns) !== null) out.imtp_rfd_250 = Math.round(Number(tm.rfd250Ns));
    if (numOrNull(tm.impulse100Ns) !== null) out.imtp_imp_100 = +Number(tm.impulse100Ns).toFixed(1);
    if (numOrNull(tm.impulse200Ns) !== null) out.imtp_imp_200 = +Number(tm.impulse200Ns).toFixed(1);
    if (numOrNull(tm.impulse250Ns) !== null) out.imtp_imp_250 = +Number(tm.impulse250Ns).toFixed(1);
    return out;
  }

  if (targetModId === "dj_force") {
    if (numOrNull(tm.jumpHeightCm) !== null) out.dj_height = +Number(tm.jumpHeightCm).toFixed(1);
    if (numOrNull(tm.gctMs) !== null && Number(tm.gctMs) > 0) out.dj_contact_time = +(Number(tm.gctMs) / 1000).toFixed(3);
    if (numOrNull(tm.flightTimeMs) !== null && Number(tm.flightTimeMs) >= 0) out.dj_flight_time = +(Number(tm.flightTimeMs) / 1000).toFixed(3);
    if (numOrNull(tm.rsi) !== null) out.dj_rsi = +Number(tm.rsi).toFixed(2);
    if (numOrNull(tm.peakForceGrossN) !== null) out.dj_max_force_n = Math.round(Number(tm.peakForceGrossN));
    if (numOrNull(tm.peakPowerW) !== null) out.dj_max_pos_power = Math.round(Number(tm.peakPowerW));
    if (out.dj_contact_time > 0 && out.dj_flight_time >= 0) {
      out.dj_flight_contact_ratio = +(out.dj_flight_time / out.dj_contact_time).toFixed(2);
    }
    return out;
  }

  if (targetModId === "sj_force") {
    if (numOrNull(tm.jumpHeightCm) !== null) out.sj_fp_height = +Number(tm.jumpHeightCm).toFixed(1);
    if (numOrNull(tm.gctMs) !== null && Number(tm.gctMs) > 0) out.sj_fp_time_con = +(Number(tm.gctMs) / 1000).toFixed(3);
    if (numOrNull(tm.flightTimeMs) !== null && Number(tm.flightTimeMs) >= 0) out.sj_fp_time_flight = +(Number(tm.flightTimeMs) / 1000).toFixed(3);
    if (numOrNull(tm.peakForceGrossN) !== null) out.sj_fp_max_force_n = Math.round(Number(tm.peakForceGrossN));
    if (numOrNull(tm.peakPowerW) !== null) out.sj_fp_max_pos_power = Math.round(Number(tm.peakPowerW));
    if (out.sj_fp_time_con > 0 && out.sj_fp_time_flight >= 0) {
      out.sj_fp_flight_con_ratio = +(out.sj_fp_time_flight / out.sj_fp_time_con).toFixed(2);
    }
    return out;
  }

  const p = targetModId === "abalakov_force" ? "abalakov_fp" : "cmj_fp";
  if (numOrNull(tm.jumpHeightCm) !== null) out[`${p}_height`] = +Number(tm.jumpHeightCm).toFixed(1);
  if (numOrNull(tm.gctMs) !== null && Number(tm.gctMs) > 0) out[`${p}_time_total`] = +(Number(tm.gctMs) / 1000).toFixed(3);
  if (numOrNull(tm.flightTimeMs) !== null && Number(tm.flightTimeMs) >= 0) out[`${p}_time_flight`] = +(Number(tm.flightTimeMs) / 1000).toFixed(3);
  if (numOrNull(tm.peakForceGrossN) !== null) out[`${p}_max_force_n`] = Math.round(Number(tm.peakForceGrossN));
  if (numOrNull(tm.peakPowerW) !== null) out[`${p}_max_pos_power`] = Math.round(Number(tm.peakPowerW));
  if (out[`${p}_time_total`] > 0 && out[`${p}_time_flight`] >= 0) {
    out[`${p}_flight_total_ratio`] = +(out[`${p}_time_flight`] / out[`${p}_time_total`]).toFixed(2);
  }
  return out;
}

/**
 * Registrerer window.addEventListener("message", ...) præcis én gang i hele appens levetid.
 */
export function initAccuPowerBridge({ getState, getFallbackAthleteAndTest, onTrialSaved } = {}) {
  if (_listenerInstalled) return;
  _listenerInstalled = true;

  window.addEventListener("message", (event) => {
    if (event.origin !== ACCUPOWER_TARGET_ORIGIN) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;

    // Hvis AccuPower Lab sender et ready-ping ved opstart, svar straks med ventende konfiguration
    if ((data.type === "ACCUPOWER_READY" || data.type === "ACCUPOWER_LAB_READY") && _pendingConfigureMessage) {
      postConfigureToPopup(_pendingConfigureMessage);
      return;
    }

    if (data.type !== "ACCUPOWER_TRIAL_COMPLETED" || data.source !== "accupower-lab") return;

    const state = typeof getState === "function" ? getState() : null;
    if (!state || !isAccuPowerBridgeEnabled(state.labSettings)) return;

    const trial = data.trial;
    if (!trial || typeof trial !== "object") return;

    // Find mål-atlet & mål-testrunde (foretræk den atlet popup'en blev åbnet for, ellers aktiv atlet i topbaren)
    let targetAth = (state.athletes || []).find((a) => a.id === _activeTargetCtx.athleteId) || null;
    let targetTest = targetAth
      ? (targetAth.tests || []).find((t) => t.id === _activeTargetCtx.testId) || (targetAth.tests || [])[(targetAth.tests || []).length - 1] || null
      : null;

    if (!targetAth && typeof getFallbackAthleteAndTest === "function") {
      const fb = getFallbackAthleteAndTest();
      targetAth = fb?.athlete || null;
      targetTest = fb?.test || null;
    }
    if (!targetAth) return;

    // Deduplikér identiske beskeder (beskytter mod dobbelte postMessages)
    const sigKey = [
      targetAth.id,
      trial.testType || "",
      trial.timestamp || "",
      trial.primaryMetricFormatted || "",
      Array.isArray(trial.samples) ? trial.samples.length : 0
    ].join("|");
    const nowMs = Date.now();
    for (const [k, ts] of _recentTrialSignatures.entries()) {
      if (nowMs - ts > 15000) _recentTrialSignatures.delete(k);
    }
    if (trial.timestamp && _recentTrialSignatures.has(sigKey)) return;
    if (!trial.timestamp && _recentTrialSignatures.has(sigKey) && (nowMs - _recentTrialSignatures.get(sigKey)) < 1800) return;
    _recentTrialSignatures.set(sigKey, nowMs);

    if (!targetTest) {
      targetTest = createNewTestSession(targetAth, state.labSettings);
      targetAth.tests = targetAth.tests || [];
      targetAth.tests.push(targetTest);
    }

    const mappedType = ACCUPOWER_TEST_TYPE_TO_MODULE[trial.testType] ||
      ACCUPOWER_TEST_TYPE_TO_MODULE[MODULE_TO_ACCUPOWER_TEST_TYPE[_activeTargetCtx.moduleId]] ||
      ACCUPOWER_TEST_TYPE_TO_MODULE.cmj_no_arms;

    const targetModId = mappedType.moduleId;
    const modDef = getModuleById(targetModId, state.labSettings);

    if (!Array.isArray(targetTest.activeModules)) targetTest.activeModules = [];
    if (!targetTest.activeModules.includes(targetModId)) targetTest.activeModules.push(targetModId);
    targetTest.collapsedModules = (targetTest.collapsedModules || []).filter((id) => id !== targetModId);

    const bwFromTrial = numOrNull(trial.bodyWeightKg) ??
      (numOrNull(trial.bodyWeightN) ? +(Number(trial.bodyWeightN) / 9.81).toFixed(1) : null);
    if (bwFromTrial && bwFromTrial > 15 && (!targetTest.weightKg || Number(targetTest.weightKg) <= 0)) {
      targetTest.weightKg = +bwFromTrial.toFixed(1);
    }

    targetTest.trialsByModule = targetTest.trialsByModule || {};
    if (!targetTest.trialsByModule[targetModId]) {
      targetTest.trialsByModule[targetModId] = { selectionMode: "best", trials: [] };
    }

    const clearKeys = (modDef?.fields || []).map((f) => f.key);
    if (targetModId === "imtp") clearKeys.push("imtp_imp_100", "imtp_imp_200", "imtp_imp_250");
    clearFieldTombstoneOnSet(targetTest, clearKeys);

    const series = convertSamplesToSeries(trial.samples);
    const rowsEncoded = series.length ? encodeCompactSeries(series, 800) : [];
    const effBwKg = Number(targetTest.weightKg) || bwFromTrial || 60;
    const externalMetrics = mapAccuPowerMetricsToModule(targetModId, trial, effBwKg);

    const trialNum = targetTest.trialsByModule[targetModId].trials.length + 1;
    const timeStampShort = trial.timestamp
      ? new Date(trial.timestamp).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
      : new Date().toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    const newTrialObj = {
      id: uid("tr"),
      source: "accupower-lab",
      moduleId: targetModId,
      label: `Forsøg ${trialNum}`,
      fileName: `AccuPower Lab (${mappedType.label} · ${timeStampShort})`,
      kind: modDef?.acpKind || mappedType.acpKind,
      bodyMassKg: bwFromTrial || effBwKg,
      rowsEncoded,
      metrics: { ...externalMetrics },
      externalMetrics,
      externalQuality: trial.quality && typeof trial.quality === "object"
        ? JSON.parse(JSON.stringify(trial.quality))
        : null,
      accupowerExtra: {
        testType: trial.testType || null,
        timestamp: trial.timestamp || nowMs,
        primaryMetricLabel: trial.primaryMetricLabel || "",
        primaryMetricFormatted: trial.primaryMetricFormatted || "",
        secondaryMetricLabel: trial.secondaryMetricLabel || "",
        secondaryMetricFormatted: trial.secondaryMetricFormatted || "",
        rawMetrics: trial.metrics ? { ...trial.metrics } : {}
      }
    };

    targetTest.trialsByModule[targetModId].trials.push(newTrialObj);
    targetTest.updatedAt = nowMs;
    targetAth.updatedAt = nowMs;
    recomputeTestSessionMetrics(targetTest, state.labSettings);

    if (typeof _activeTargetCtx.onArenaTrialSaved === "function") {
      try {
        _activeTargetCtx.onArenaTrialSaved({
          athlete: targetAth,
          test: targetTest,
          moduleId: targetModId,
          savedTrial: newTrialObj
        });
      } catch {}
    }

    if (typeof onTrialSaved === "function") {
      onTrialSaved({
        athlete: targetAth,
        test: targetTest,
        moduleId: targetModId,
        moduleLabel: modDef?.name || mappedType.label,
        savedTrial: newTrialObj,
        rawTrial: trial
      });
    }
  });
}
