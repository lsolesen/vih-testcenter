// js/cloud-sync.js — Fast & Visual Firebase Firestore Cloud Sync (v84: Direct zero-iframe boot when auth not required, Persistent IndexedDB cache, Incremental docChanges, Live Server Ping & Telemetry)
const CLOUD_CFG_KEY = "force_lab_cloud_config";
const CLOUD_DIRTY_QUEUE_KEY = "force_lab_cloud_dirty_queue_v1";
const CLOUD_DOC_WARN_BYTES = 750000;      // 750 KB -> vis advarsel så brugeren selv kan rydde op i gamle .acp-forsøg
const CLOUD_DOC_HARD_MAX_BYTES = 995000;  // ~995 KB -> bloker kun selve denne udøvers cloud-upload før Firestore 1.048.576 B hard-limit

const DEFAULT_CLOUD_CFG = {
  enabled: false,
  requireGoogleAuth: false,
  forceLongPolling: false,
  allowedEmails: "",
  workspaceId: "force-testcenter-default",
  firebaseConfigRaw: "",
  firebaseConfig: null
};

let cloudCfg = loadCloudConfig();
let fbApp = null;
let fbDb = null;
let fbAuth = null;
let fbCoreModules = null; // firebase-app + firebase-firestore (fast, no auth iframe!)
let fbAuthModule = null;  // firebase-auth (loaded lazily ONLY when requireGoogleAuth is enabled or user signs in!)
let unsubscribeSnapshot = null;
let unsubscribeMetaSnapshot = null;
let unsubscribeAuth = null;
let currentUser = null;
let syncStatus = "local"; // 'local' | 'online' | 'syncing' | 'auth_required' | 'offline' | 'error'
let syncMessage = "Kun lokal lagring (Cloud slået fra)";
let statusListeners = [];
let remoteDataCallback = null;
let remoteMetaCallback = null;
let lastInitOptions = null;
let isReconnectingOnline = false;
let isApplyingRemote = false;
let hasReceivedInitialServerSnapshot = false;

// Live Connection Telemetry for the Visual Cloud Dashboard
let cloudTelemetry = {
  pingMs: null,
  pingHistory: [],        // last 10 ping measurements in ms
  connectDurationMs: null,
  lastSyncAt: null,
  remoteAthleteCount: null,
  fromLocalCacheFirst: false,
  transportMode: "auto"   // 'auto' | 'long_polling'
};

const recentlyDeletedAthleteIds = new Set();
let persistentDeletedAthleteIds = new Set();

// Debounced write queue + persistent localStorage dirty-IDs + in-flight echo shield
const pendingAthleteMap = new Map();
const persistedDirtyAthIds = new Set();
let persistedDirtyMeta = false;
const inFlightAthleteCounts = new Map(); // athId -> active network write count
const recentLocalWriteUntil = new Map(); // athId -> timestamp ms
let pendingMetaState = null;
let flushTimer = null;

// Størrelsesadvarsler pr. udøver (uden automatisk nedsampling!)
const cloudSizeWarningsMap = new Map(); // athId -> { athleteId, name, bytes, kb, curveCount, testCount, level: 'warn'|'blocked', updatedAt }
const sizeWarningListeners = [];

export function onCloudSizeWarning(fn) {
  sizeWarningListeners.push(fn);
}

export function getCloudSizeWarnings() {
  return Array.from(cloudSizeWarningsMap.values()).sort((a, b) => b.bytes - a.bytes);
}

function emitSizeWarningEvent(entry) {
  for (const fn of sizeWarningListeners) {
    try { fn(entry, getCloudSizeWarnings()); } catch {}
  }
}

function loadPersistedDirtyQueue() {
  try {
    const raw = localStorage.getItem(CLOUD_DIRTY_QUEUE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.athleteIds)) {
      for (const id of parsed.athleteIds) {
        if (id) persistedDirtyAthIds.add(String(id));
      }
    }
    persistedDirtyMeta = Boolean(parsed?.syncMeta);
  } catch {}
}

function savePersistedDirtyQueue() {
  try {
    if (persistedDirtyAthIds.size === 0 && !persistedDirtyMeta) {
      localStorage.removeItem(CLOUD_DIRTY_QUEUE_KEY);
      return;
    }
    localStorage.setItem(
      CLOUD_DIRTY_QUEUE_KEY,
      JSON.stringify({
        athleteIds: Array.from(persistedDirtyAthIds),
        syncMeta: Boolean(persistedDirtyMeta),
        updatedAt: Date.now()
      })
    );
  } catch {}
}

function rehydratePendingQueueFromState(localState) {
  if (!localState) return;
  if (persistedDirtyAthIds.size > 0 && Array.isArray(localState.athletes)) {
    const byId = new Map(localState.athletes.filter((a) => a?.id).map((a) => [String(a.id), a]));
    for (const idStr of Array.from(persistedDirtyAthIds)) {
      if (persistentDeletedAthleteIds.has(idStr)) {
        persistedDirtyAthIds.delete(idStr);
        continue;
      }
      const ath = byId.get(idStr);
      if (ath) {
        if (!pendingAthleteMap.has(idStr)) pendingAthleteMap.set(idStr, ath);
      } else {
        persistedDirtyAthIds.delete(idStr);
      }
    }
  }
  if (persistedDirtyMeta && !pendingMetaState) {
    pendingMetaState = localState;
  }
  savePersistedDirtyQueue();
}

loadPersistedDirtyQueue();

function isAthleteProtectedFromEcho(idStr, incomingUpdatedAt = 0, getCurrentLocalState = null) {
  if (!idStr) return false;
  if (pendingAthleteMap.has(idStr)) return true;
  if ((inFlightAthleteCounts.get(idStr) || 0) > 0) return true;
  const shieldUntil = recentLocalWriteUntil.get(idStr) || 0;
  if (shieldUntil > Date.now()) {
    // Allow through ONLY if a genuinely newer edit came from another device
    if (getCurrentLocalState && incomingUpdatedAt > 0) {
      const locState = getCurrentLocalState();
      const locAth = (locState?.athletes || []).find((a) => String(a.id) === idStr);
      const locTime = Number(locAth?.updatedAt) || 0;
      if (incomingUpdatedAt > locTime) return false;
    }
    return true;
  }
  return false;
}

function recordPingSample(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return;
  const rounded = Math.max(1, Math.round(ms));
  cloudTelemetry.pingMs = rounded;
  cloudTelemetry.pingHistory = [...cloudTelemetry.pingHistory.slice(-9), rounded];
}

export function markAthleteDeleted(athleteId) {
  if (!athleteId) return;
  const idStr = String(athleteId);
  recentlyDeletedAthleteIds.add(idStr);
  persistentDeletedAthleteIds.add(idStr);
  pendingAthleteMap.delete(idStr);
  persistedDirtyAthIds.delete(idStr);
  cloudSizeWarningsMap.delete(idStr);
  savePersistedDirtyQueue();
}

export function unmarkAthleteDeleted(athleteId) {
  if (!athleteId) return;
  const idStr = String(athleteId);
  recentlyDeletedAthleteIds.delete(idStr);
  persistentDeletedAthleteIds.delete(idStr);
}

export function syncDeletedIdsFromState(stateObj) {
  const list = stateObj?.deletedIds?.athletes;
  if (Array.isArray(list)) {
    persistentDeletedAthleteIds = new Set(list.map((x) => String(x)));
  }
}

export function loadCloudConfig() {
  try {
    const raw = localStorage.getItem(CLOUD_CFG_KEY);
    if (!raw) return { ...DEFAULT_CLOUD_CFG };
    return { ...DEFAULT_CLOUD_CFG, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_CLOUD_CFG };
  }
}

export function saveCloudConfig(nextCfg) {
  cloudCfg = { ...cloudCfg, ...nextCfg };
  localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(cloudCfg));
  return cloudCfg;
}

export function isBrowserOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function getPendingCloudCount() {
  const uniqueAthIds = new Set([...pendingAthleteMap.keys(), ...persistedDirtyAthIds]);
  return uniqueAthIds.size + (pendingMetaState || persistedDirtyMeta ? 1 : 0);
}

export function isAthleteDirtyInCloudQueue(athleteId) {
  if (!athleteId) return false;
  const idStr = String(athleteId);
  return pendingAthleteMap.has(idStr) || persistedDirtyAthIds.has(idStr) || (inFlightAthleteCounts.get(idStr) || 0) > 0;
}

export function isMetaDirtyInCloudQueue() {
  return Boolean(pendingMetaState || persistedDirtyMeta);
}

function buildOfflineQueueMessage(baseText = "Offline — intet internet") {
  const cnt = pendingAthleteMap.size;
  if (cnt > 0) {
    return `${baseText} · ${cnt} udøver${cnt === 1 ? "" : "e"} gemt lokalt og synkroniseres automatisk, når nettet er tilbage`;
  }
  if (pendingMetaState) {
    return `${baseText} · Lokale ændringer er gemt og synkroniseres automatisk, når nettet er tilbage`;
  }
  return `${baseText} · Alle data gemmes sikkert lokalt og synkroniseres automatisk, når nettet er tilbage`;
}

// Skeln knivskarpt mellem (A) Enheden er offline, (B) CDN-modul kunne ikke hentes, og (C) Firestore afviser / fejlkonfigureret!
export function classifyCloudError(err) {
  const code = String(err?.code || "").trim();
  const rawMsg = String(err?.message || err || "").trim();
  const low = `${code} ${rawMsg}`.toLowerCase();

  if (isBrowserOffline()) {
    return {
      isOffline: true,
      status: "offline",
      headline: "Offline — arbejder lokalt",
      message: buildOfflineQueueMessage("Offline — ingen internetforbindelse")
    };
  }

  const isDynamicModuleFetchErr =
    low.includes("failed to fetch dynamically imported module") ||
    low.includes("importing a module script failed") ||
    low.includes("error loading dynamically imported module") ||
    low.includes("failed to fetch") ||
    low.includes("networkerror when attempting to fetch") ||
    low.includes("err_internet_disconnected") ||
    low.includes("err_name_not_resolved");

  if (isDynamicModuleFetchErr) {
    return {
      isOffline: false,
      isNetworkUnreachable: true,
      status: "error",
      headline: "Kan ikke nå Firebase-serveren",
      message: "Kunne ikke hente Firebase Cloud-modulet (gstatic.com kan ikke nås — tjek internetforbindelse eller firewall). Dine data gemmes fortsat lokalt."
    };
  }

  if (code === "not-found" || low.includes("404") || low.includes("not exist") || low.includes("(default) does not exist")) {
    return {
      isOffline: false,
      status: "error",
      headline: "Firestore-database ikke fundet (404)",
      message: "Firestore-databasen blev ikke fundet på projektet — tjek projectId og at 'Firestore Database' (default) er oprettet i Firebase Console."
    };
  }

  if (code === "permission-denied" || low.includes("missing or insufficient permissions")) {
    return {
      isOffline: false,
      status: "error",
      headline: "Adgang afvist af Firestore-regler",
      message: "Firestore afviste adgang (permission-denied) — tjek sikkerhedsreglerne i Firebase Console eller log ind med en godkendt Google-konto."
    };
  }

  if (code === "unauthenticated") {
    return {
      isOffline: false,
      status: "auth_required",
      headline: "Login påkrævet",
      message: "Firestore kræver Google-login for dette workspace."
    };
  }

  if (code === "unavailable" || low.includes("client is offline") || low.includes("could not reach cloud firestore backend")) {
    return {
      isOffline: false,
      isNetworkUnreachable: true,
      status: "error",
      headline: "Kan ikke forbinde til Firestore",
      message: "Netværket er aktivt, men Firestore svarede ikke (unavailable — prøv evt. 'Stabil firewall-tilstand / Long-Polling'). Lokale ændringer ligger sikkert i kø."
    };
  }

  return {
    isOffline: false,
    status: "error",
    headline: "Firestore-forbindelsesfejl",
    message: `Firestore-fejl: ${code || rawMsg || "Tjek Firebase-konfigurationen"}`
  };
}

export function getCloudState() {
  return {
    config: cloudCfg,
    status: syncStatus,
    message: syncMessage,
    isBrowserOffline: isBrowserOffline(),
    pendingCount: getPendingCloudCount(),
    sizeWarnings: getCloudSizeWarnings(),
    telemetry: {
      ...cloudTelemetry,
      pingHistory: [...cloudTelemetry.pingHistory]
    },
    user: currentUser
      ? { email: currentUser.email, displayName: currentUser.displayName, photoURL: currentUser.photoURL }
      : null
  };
}

export function onCloudStatusChange(fn) {
  statusListeners.push(fn);
}

function emitStatus(status, message) {
  syncStatus = status;
  syncMessage = message;
  const snap = getCloudState();
  for (const fn of statusListeners) {
    try { fn(snap); } catch {}
  }
}

export function parseFirebaseConfigInput(rawText) {
  const txt = String(rawText || "").trim();
  if (!txt) return null;
  try {
    const direct = JSON.parse(txt);
    if (direct && direct.apiKey && direct.projectId) return direct;
  } catch {}
  const keys = ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId", "measurementId"];
  const extracted = {};
  for (const k of keys) {
    const m = txt.match(new RegExp(k + "\\s*[:=]\\s*[\"'`]([^\"'`]+)[\"'`]"));
    if (m) extracted[k] = m[1].trim();
  }
  if (extracted.apiKey && extracted.projectId) return extracted;
  return null;
}

// Fast Core Loader: loads ONLY firebase-app + firebase-firestore (skips 180KB firebase-auth & Google iframe when login is not required!)
async function loadFirebaseCoreSdk() {
  if (fbCoreModules) return fbCoreModules;
  const [appMod, fsMod] = await Promise.all([
    import(/* @vite-ignore */ "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js"),
    import(/* @vite-ignore */ "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js")
  ]);
  fbCoreModules = { ...appMod, ...fsMod };
  return fbCoreModules;
}

async function loadFirebaseFullSdkWithAuth() {
  const core = await loadFirebaseCoreSdk();
  if (!fbAuthModule) {
    fbAuthModule = await import(/* @vite-ignore */ "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js");
  }
  return { ...core, ...fbAuthModule };
}

function isEmailAllowed(email) {
  const listRaw = String(cloudCfg.allowedEmails || "").trim();
  if (!listRaw) return true;
  const allowed = listRaw
    .split(/[,;\n]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (!allowed.length) return true;
  return Boolean(email && allowed.includes(email.trim().toLowerCase()));
}

const initializedFirestoreByApp = new Map();

function getOrInitFirestore(sdk, app, { forceLongPolling = false, usePersistentCache = true } = {}) {
  if (initializedFirestoreByApp.has(app.name)) {
    return initializedFirestoreByApp.get(app.name);
  }
  let dbInstance = null;
  if (typeof sdk.initializeFirestore === "function") {
    const settings = forceLongPolling
      ? { experimentalForceLongPolling: true, useFetchStreams: false }
      : { experimentalAutoDetectLongPolling: true };

    // Enable fast IndexedDB local cache for main workspace app so cold start is near-instant!
    if (usePersistentCache && typeof sdk.persistentLocalCache === "function") {
      try {
        settings.localCache = typeof sdk.persistentMultipleTabManager === "function"
          ? sdk.persistentLocalCache({ tabManager: sdk.persistentMultipleTabManager() })
          : sdk.persistentLocalCache();
      } catch {}
    }

    try {
      dbInstance = sdk.initializeFirestore(app, settings);
    } catch {
      try {
        // Retry without persistent cache if browser is in strict private mode
        const fallbackSettings = forceLongPolling
          ? { experimentalForceLongPolling: true, useFetchStreams: false }
          : { experimentalAutoDetectLongPolling: true };
        dbInstance = sdk.initializeFirestore(app, fallbackSettings);
      } catch {
        dbInstance = sdk.getFirestore(app);
      }
    }
  } else {
    dbInstance = sdk.getFirestore(app);
  }
  initializedFirestoreByApp.set(app.name, dbInstance);
  return dbInstance;
}

function getWorkspaceId() {
  return (cloudCfg.workspaceId || "force-testcenter-default").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
}

function canWriteToCloud() {
  if (!cloudCfg.enabled || !fbDb || !fbCoreModules || isApplyingRemote) return false;
  if (cloudCfg.requireGoogleAuth && (!currentUser || !isEmailAllowed(currentUser.email))) return false;
  return true;
}

const rNum = (v, dec = 3) => (typeof v === "number" && Number.isFinite(v) ? +v.toFixed(dec) : null);

function getWattFromEncodedCloudRow(entry) {
  if (typeof entry === "string") {
    const p1 = entry.indexOf("|");
    if (p1 === -1) return 0;
    const p2 = entry.indexOf("|", p1 + 1);
    return Number(p2 === -1 ? entry.slice(p1 + 1) : entry.slice(p1 + 1, p2)) || 0;
  }
  if (Array.isArray(entry)) return Number(entry[1]) || 0;
  return 0;
}

// Guarantee ZERO nested arrays anywhere in any Firestore payload (`setDoc` rejects Array-inside-Array!)
function sanitizeFirestoreValue(val) {
  if (val === undefined) return null;
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return val.map((item) => {
      if (Array.isArray(item)) {
        return item.map((sub) => (sub === null || sub === undefined ? "" : String(sub))).join("|");
      }
      return sanitizeFirestoreValue(item);
    });
  }
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (v !== undefined) {
      out[k] = sanitizeFirestoreValue(v);
    }
  }
  return out;
}

// INGEN automatisk nedsampling i Cloud: bevarer alle lagrede rowsEncoded 100% uændret!
function prepareForceTrialsFullResForCloud(trialsByModule) {
  if (!trialsByModule || typeof trialsByModule !== "object") return { out: {}, curveCount: 0 };
  const out = {};
  let curveCount = 0;
  for (const [modId, modData] of Object.entries(trialsByModule)) {
    const trials = Array.isArray(modData?.trials) ? modData.trials : [];
    curveCount += trials.length;
    out[modId] = {
      ...modData,
      trials: trials.map((tr) => {
        const copy = { ...tr };
        delete copy.series; // kun afledt runtime-array fjernes; rowsEncoded bevares 1:1
        return copy;
      })
    };
  }
  return { out, curveCount };
}

function measureUtf8Bytes(str) {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str).length;
  }
  return unescape(encodeURIComponent(str)).length;
}

function inspectAndSerializeAthleteForCloud(ath, { emitAlert = true } = {}) {
  let totalCurves = 0;
  const testsPrepared = (ath.tests || []).map((t) => {
    const { out, curveCount } = prepareForceTrialsFullResForCloud(t.trialsByModule);
    totalCurves += curveCount;
    return {
      ...t,
      updatedAt: Number(t.updatedAt) || 0,
      trialsByModule: out
    };
  });

  const jsonStr = JSON.stringify({
    ...ath,
    updatedAt: Number(ath.updatedAt) || Date.now(),
    tests: testsPrepared
  });

  const bytes = measureUtf8Bytes(jsonStr);
  const kb = Math.round(bytes / 1024);
  const idStr = String(ath.id || "");
  const name = ath.profile?.name || "Udøver";

  if (bytes > CLOUD_DOC_HARD_MAX_BYTES) {
    const entry = {
      athleteId: idStr,
      name,
      bytes,
      kb,
      curveCount: totalCurves,
      testCount: testsPrepared.length,
      level: "blocked",
      updatedAt: Date.now()
    };
    const prev = cloudSizeWarningsMap.get(idStr);
    cloudSizeWarningsMap.set(idStr, entry);
    if (emitAlert && (!prev || prev.level !== "blocked" || Math.abs(prev.kb - kb) >= 15)) {
      emitSizeWarningEvent(entry);
    }
    return { doc: null, bytes, kb, curveCount: totalCurves, tooLarge: true, nearLimit: true, warningEntry: entry };
  }

  if (bytes >= CLOUD_DOC_WARN_BYTES) {
    const entry = {
      athleteId: idStr,
      name,
      bytes,
      kb,
      curveCount: totalCurves,
      testCount: testsPrepared.length,
      level: "warn",
      updatedAt: Date.now()
    };
    const prev = cloudSizeWarningsMap.get(idStr);
    cloudSizeWarningsMap.set(idStr, entry);
    if (emitAlert && (!prev || Math.abs(prev.kb - kb) >= 25)) {
      emitSizeWarningEvent(entry);
    }
    return {
      doc: sanitizeFirestoreValue(JSON.parse(jsonStr)),
      bytes,
      kb,
      curveCount: totalCurves,
      tooLarge: false,
      nearLimit: true,
      warningEntry: entry
    };
  }

  if (cloudSizeWarningsMap.has(idStr)) {
    cloudSizeWarningsMap.delete(idStr);
    emitSizeWarningEvent(null);
  }
  return {
    doc: sanitizeFirestoreValue(JSON.parse(jsonStr)),
    bytes,
    kb,
    curveCount: totalCurves,
    tooLarge: false,
    nearLimit: false,
    warningEntry: null
  };
}

function stripCurveRowsFromTrials(trialsByModule) {
  if (!trialsByModule || typeof trialsByModule !== "object") return {};
  const out = {};
  for (const [modId, bucket] of Object.entries(trialsByModule)) {
    if (!bucket || typeof bucket !== "object") continue;
    const trials = Array.isArray(bucket.trials)
      ? bucket.trials.map((tr) => {
          if (!tr || typeof tr !== "object") return tr;
          const { rowsEncoded, rows, ...rest } = tr;
          return rest;
        })
      : [];
    out[modId] = { ...bucket, trials };
  }
  return out;
}

function serializeMetaForCloud(state) {
  let lightTrashAthletes = (state.trash?.athletes || []).slice(0, 25).map((item) => ({
    trashId: item.trashId,
    deletedAt: item.deletedAt,
    athlete: item.athlete
      ? {
          ...item.athlete,
          tests: (item.athlete.tests || []).map((t) => ({
            ...t,
            trialsByModule: stripCurveRowsFromTrials(t.trialsByModule)
          }))
        }
      : null
  }));
  let lightTrashTests = (state.trash?.tests || []).slice(0, 35).map((item) => ({
    trashId: item.trashId,
    deletedAt: item.deletedAt,
    athleteId: item.athleteId,
    athleteName: item.athleteName,
    test: item.test
      ? { ...item.test, trialsByModule: stripCurveRowsFromTrials(item.test.trialsByModule) }
      : null
  }));

  const buildPayload = (tAthletes, tTests) => ({
    appId: "vih-kraft-test-lab",
    schemaVersion: 1,
    updatedAt: Date.now(),
    labSettingsSync: {
      disciplines: state.labSettings?.disciplines || [],
      teams: state.labSettings?.teams || [],
      customTestModules: state.labSettings?.customTestModules || [],
      knownEquipmentByCat: state.labSettings?.knownEquipmentByCat || {},
      defaultEquipmentByModule: state.labSettings?.defaultEquipmentByModule || {},
      knownTesters: state.labSettings?.knownTesters || [],
      lastTester: state.labSettings?.lastTester || "",
      knownTeamCategories: state.labSettings?.knownTeamCategories || [],
      dismissedMergePairs: state.labSettings?.dismissedMergePairs || [],
      doNotMergeIds: state.labSettings?.doNotMergeIds || [],
      orgName: state.labSettings?.branding?.orgName || ""
    },
    deletedIds: {
      athletes: Array.from(new Set((state.deletedIds?.athletes || []).map(String))),
      tests: Array.from(new Set((state.deletedIds?.tests || []).map(String))),
      trials: Array.from(new Set((state.deletedIds?.trials || []).map(String))).slice(-2000),
      teams: Array.from(new Set((state.deletedIds?.teams || []).map(String))),
      disciplines: Array.from(new Set((state.deletedIds?.disciplines || []).map(String))),
      plannedRounds: Array.from(new Set((state.deletedIds?.plannedRounds || []).map(String)))
    },
    trash: { athletes: tAthletes, tests: tTests }
  });

  // Hard Firestore 1 MiB document size guard (~750 KB safe ceiling for UTF-8 JSON)
  const MAX_META_BYTES = 750000;
  let payload = buildPayload(lightTrashAthletes, lightTrashTests);
  let jsonStr = JSON.stringify(payload);
  while (jsonStr.length > MAX_META_BYTES && (lightTrashTests.length > 0 || lightTrashAthletes.length > 0)) {
    if (lightTrashTests.length > 0) lightTrashTests = lightTrashTests.slice(0, Math.floor(lightTrashTests.length / 2));
    else lightTrashAthletes = lightTrashAthletes.slice(0, Math.floor(lightTrashAthletes.length / 2));
    payload = buildPayload(lightTrashAthletes, lightTrashTests);
    jsonStr = JSON.stringify(payload);
  }
  if (jsonStr.length > MAX_META_BYTES) {
    payload = buildPayload([], []);
    jsonStr = JSON.stringify(payload);
  }

  return sanitizeFirestoreValue(JSON.parse(jsonStr));
}

function stopSnapshotOnly() {
  hasReceivedInitialServerSnapshot = false;
  if (unsubscribeSnapshot) {
    try { unsubscribeSnapshot(); } catch {}
    unsubscribeSnapshot = null;
  }
  if (unsubscribeMetaSnapshot) {
    try { unsubscribeMetaSnapshot(); } catch {}
    unsubscribeMetaSnapshot = null;
  }
}

function stopAuthListener() {
  if (unsubscribeAuth) {
    try { unsubscribeAuth(); } catch {}
    unsubscribeAuth = null;
  }
}

export function stopCloudSync() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  pendingAthleteMap.clear();
  pendingMetaState = null;
  stopSnapshotOnly();
  stopAuthListener();
  if (!cloudCfg.enabled) {
    cloudTelemetry.pingMs = null;
    emitStatus("local", "Kun lokal lagring (Cloud slået fra)");
  }
}

// Measure true network round-trip latency (ms) directly against the Firestore server (bypasses local cache via getDocFromServer!)
export async function pingCloudNow() {
  if (!cloudCfg.enabled || !cloudCfg.firebaseConfig?.apiKey) {
    return { ok: false, pingMs: null, message: "Cloud er ikke slået til." };
  }
  if (isBrowserOffline()) {
    const msg = buildOfflineQueueMessage("Offline — Test Ping kræver internetforbindelse");
    emitStatus("offline", msg);
    return { ok: false, isOffline: true, pingMs: null, message: "📴 Du er offline lige nu (ingen internetforbindelse). Test Ping kræver netværk — alle dine data gemmes sikkert lokalt." };
  }
  try {
    const sdk = await loadFirebaseCoreSdk();
    if (!fbDb) {
      const existingApps = sdk.getApps ? sdk.getApps() : [];
      const modeSuffix = cloudCfg.forceLongPolling ? "_lp" : "_auto";
      const appName = `forcelab_${cloudCfg.firebaseConfig.projectId}${modeSuffix}`;
      fbApp = existingApps.find((a) => a.name === appName) || sdk.initializeApp(cloudCfg.firebaseConfig, appName);
      fbDb = getOrInitFirestore(sdk, fbApp, { forceLongPolling: Boolean(cloudCfg.forceLongPolling), usePersistentCache: true });
    }
    const wsId = getWorkspaceId();
    const metaRef = sdk.doc(fbDb, "force_workspaces", wsId, "meta", "sync_state");
    const t0 = performance.now();
    if (typeof sdk.getDocFromServer === "function") {
      await sdk.getDocFromServer(metaRef);
    } else {
      await sdk.getDoc(metaRef);
    }
    const elapsed = Math.max(1, Math.round(performance.now() - t0));
    recordPingSample(elapsed);
    cloudTelemetry.lastSyncAt = Date.now();
    emitStatus("online", "Online & synkroniseret med Firebase Cloud");
    return { ok: true, pingMs: elapsed };
  } catch (err) {
    const info = classifyCloudError(err);
    if (info.isOffline) {
      emitStatus("offline", info.message);
      return { ok: false, isOffline: true, pingMs: null, message: "📴 Enheden er offline — kan ikke pinge skyen lige nu. Dine data gemmes trygt lokalt." };
    }
    console.warn("Cloud ping fejl:", err);
    emitStatus(info.status, info.message);
    return { ok: false, pingMs: null, message: info.message };
  }
}

export async function initCloudSync({ onRemoteStateMerge, onRemoteMetaMerge, getCurrentLocalState, testConnection = false }) {
  if (onRemoteStateMerge) remoteDataCallback = onRemoteStateMerge;
  if (onRemoteMetaMerge) remoteMetaCallback = onRemoteMetaMerge;
  lastInitOptions = {
    onRemoteStateMerge: remoteDataCallback,
    onRemoteMetaMerge: remoteMetaCallback,
    getCurrentLocalState
  };

  if (!window.__forceCloudNetListenersBound) {
    window.__forceCloudNetListenersBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && !isBrowserOffline() && (pendingAthleteMap.size > 0 || pendingMetaState)) {
        flushCloudQueueNow();
      }
    });
    window.addEventListener("pagehide", () => {
      if (!isBrowserOffline() && (pendingAthleteMap.size > 0 || pendingMetaState)) flushCloudQueueNow();
    });
    window.addEventListener("beforeunload", () => {
      if (!isBrowserOffline() && (pendingAthleteMap.size > 0 || pendingMetaState)) flushCloudQueueNow();
    });
    window.addEventListener("online", async () => {
      if (!cloudCfg.enabled || !cloudCfg.firebaseConfig?.apiKey) {
        emitStatus("local", "Kun lokal lagring (Cloud slået fra)");
        return;
      }
      if (isReconnectingOnline) return;
      isReconnectingOnline = true;
      try {
        // Hvis appen blev åbnet mens PC'en var offline (så Firebase SDK/listener aldrig kom op), start den fuldt nu!
        if (!fbDb || !fbCoreModules || !unsubscribeSnapshot) {
          emitStatus("syncing", "Netværk genoprettet — forbinder til Firebase Cloud...");
          await initCloudSync({ ...(lastInitOptions || {}), testConnection: false });
        }
        if (fbDb && (!cloudCfg.requireGoogleAuth || currentUser)) {
          if (pendingAthleteMap.size > 0 || pendingMetaState) {
            await flushCloudQueueNow();
          } else {
            emitStatus("online", "Online & synkroniseret med Firebase Cloud");
          }
        }
      } finally {
        isReconnectingOnline = false;
      }
    });
    window.addEventListener("offline", () => {
      if (cloudCfg.enabled) {
        emitStatus("offline", buildOfflineQueueMessage("Offline — ingen internetforbindelse"));
      } else {
        emitStatus("local", "Kun lokal lagring (Cloud slået fra)");
      }
    });
  }

  if (!cloudCfg.enabled || !cloudCfg.firebaseConfig?.apiKey) {
    stopCloudSync();
    return { ok: !cloudCfg.enabled, message: syncMessage };
  }

  // Graceful Offline Cold-Start: Hvis vi er offline fra start, undgå røde fejl og kør videre på lokal IndexedDB, indtil 'online'-eventet fyrer!
  if (isBrowserOffline() && !fbCoreModules) {
    if (getCurrentLocalState) {
      const locSt = getCurrentLocalState();
      syncDeletedIdsFromState(locSt);
      rehydratePendingQueueFromState(locSt);
    }
    const offMsg = buildOfflineQueueMessage("Offline — intet internet ved opstart");
    emitStatus("offline", offMsg);
    return { ok: false, isOffline: true, message: offMsg };
  }

  const bootStartMs = performance.now();
  cloudTelemetry.transportMode = cloudCfg.forceLongPolling ? "long_polling" : "auto";

  try {
    emitStatus("syncing", "Forbinder til Firebase Cloud...");
    stopSnapshotOnly();
    stopAuthListener();

    // FAST PATH (No Google Auth required): Skip firebase-auth.js & Google auth iframe completely — connects 3-5x faster!
    if (!cloudCfg.requireGoogleAuth) {
      const sdk = await loadFirebaseCoreSdk();
      const existingApps = sdk.getApps ? sdk.getApps() : [];
      const modeSuffix = cloudCfg.forceLongPolling ? "_lp" : "_auto";
      const appName = `forcelab_${cloudCfg.firebaseConfig.projectId}${modeSuffix}`;
      fbApp = existingApps.find((a) => a.name === appName) || sdk.initializeApp(cloudCfg.firebaseConfig, appName);
      fbDb = getOrInitFirestore(sdk, fbApp, {
        forceLongPolling: Boolean(cloudCfg.forceLongPolling),
        usePersistentCache: true
      });

      if (getCurrentLocalState) {
        const locSt = getCurrentLocalState();
        syncDeletedIdsFromState(locSt);
        rehydratePendingQueueFromState(locSt);
      }

      const firstSnapPromise = startRealtimeListener(sdk, getCurrentLocalState, bootStartMs);
      if (!testConnection && (pendingAthleteMap.size > 0 || pendingMetaState)) {
        setTimeout(() => { void flushCloudQueueNow(); }, 600);
      }

      if (testConnection && getCurrentLocalState) {
        const pushed = await pushFullStateToCloud(getCurrentLocalState());
        await pingCloudNow();
        return { ok: pushed && syncStatus !== "error", message: syncMessage };
      }

      // Wait up to 3.5s for first snapshot or return non-blocking
      await Promise.race([
        firstSnapPromise,
        new Promise((res) => setTimeout(res, 3500))
      ]);
      return { ok: syncStatus !== "error", message: syncMessage };
    }

    // AUTH PATH (Only when requireGoogleAuth === true)
    const sdk = await loadFirebaseFullSdkWithAuth();
    const existingApps = sdk.getApps ? sdk.getApps() : [];
    const modeSuffix = cloudCfg.forceLongPolling ? "_lp" : "_auto";
    const appName = `forcelab_${cloudCfg.firebaseConfig.projectId}${modeSuffix}`;
    fbApp = existingApps.find((a) => a.name === appName) || sdk.initializeApp(cloudCfg.firebaseConfig, appName);
    fbDb = getOrInitFirestore(sdk, fbApp, {
      forceLongPolling: Boolean(cloudCfg.forceLongPolling),
      usePersistentCache: true
    });
    fbAuth = sdk.getAuth(fbApp);

    let resolveFirstAuth = null;
    const firstAuthPromise = new Promise((resolve) => {
      resolveFirstAuth = resolve;
    });

    unsubscribeAuth = sdk.onAuthStateChanged(fbAuth, async (user) => {
      currentUser = user || null;
      if (!currentUser) {
        stopSnapshotOnly();
        emitStatus("auth_required", "Cloud aktiv — log ind med Google for at synkronisere");
        if (resolveFirstAuth) {
          resolveFirstAuth({ ok: false, message: syncMessage });
          resolveFirstAuth = null;
        }
        return;
      }
      if (!isEmailAllowed(currentUser.email)) {
        stopSnapshotOnly();
        emitStatus("error", `E-mail (${currentUser.email}) står ikke på listen over tilladte e-mails`);
        if (resolveFirstAuth) {
          resolveFirstAuth({ ok: false, message: syncMessage });
          resolveFirstAuth = null;
        }
        return;
      }

      if (getCurrentLocalState) {
        const locSt = getCurrentLocalState();
        syncDeletedIdsFromState(locSt);
        rehydratePendingQueueFromState(locSt);
      }
      await startRealtimeListener(sdk, getCurrentLocalState, bootStartMs);
      if (!testConnection && (pendingAthleteMap.size > 0 || pendingMetaState)) {
        setTimeout(() => { void flushCloudQueueNow(); }, 600);
      }

      if (testConnection && getCurrentLocalState) {
        const pushed = await pushFullStateToCloud(getCurrentLocalState());
        await pingCloudNow();
        if (resolveFirstAuth) {
          resolveFirstAuth({ ok: pushed && syncStatus !== "error", message: syncMessage });
          resolveFirstAuth = null;
        }
      } else if (resolveFirstAuth) {
        resolveFirstAuth({ ok: syncStatus !== "error", message: syncMessage });
        resolveFirstAuth = null;
      }
    });

    const outcome = await Promise.race([
      firstAuthPromise,
      new Promise((resolve) => setTimeout(() => resolve({ ok: syncStatus !== "error", message: syncMessage }), 6000))
    ]);
    return outcome;
  } catch (err) {
    const info = classifyCloudError(err);
    if (info.isOffline) {
      console.info("Cloud-synkronisering sat på pause (enheden er offline — arbejder 100% lokalt).");
      emitStatus("offline", info.message);
      return { ok: false, isOffline: true, message: info.message };
    }
    console.warn("Firebase init advarsel:", err);
    emitStatus(info.status, info.message);
    return { ok: false, message: info.message };
  }
}

export async function signInWithGoogle() {
  if (isBrowserOffline()) {
    alert("📴 Du er offline lige nu.\n\nGoogle-login kræver internetforbindelse. Du kan fortsat arbejde 100% lokalt i appen, og logge ind når nettet er tilbage.");
    return;
  }
  try {
    const sdk = await loadFirebaseFullSdkWithAuth();
    if (!fbAuth) {
      if (!cloudCfg.firebaseConfig?.apiKey) throw new Error("Gem først din Firebase-konfiguration.");
      const modeSuffix = cloudCfg.forceLongPolling ? "_lp" : "_auto";
      const appName = `forcelab_${cloudCfg.firebaseConfig.projectId}${modeSuffix}`;
      const existingApps = sdk.getApps ? sdk.getApps() : [];
      fbApp = existingApps.find((a) => a.name === appName) || sdk.initializeApp(cloudCfg.firebaseConfig, appName);
      fbAuth = sdk.getAuth(fbApp);
      fbDb = getOrInitFirestore(sdk, fbApp, { forceLongPolling: Boolean(cloudCfg.forceLongPolling), usePersistentCache: true });
    }
    const provider = new sdk.GoogleAuthProvider();
    await sdk.signInWithPopup(fbAuth, provider);
  } catch (err) {
    const info = classifyCloudError(err);
    alert(info.isOffline ? "📴 Google-login kunne ikke gennemføres, fordi du er offline." : ("Google-login fejlede: " + info.message));
  }
}

export async function signOutFromGoogle() {
  try {
    const sdk = await loadFirebaseFullSdkWithAuth();
    if (fbAuth && sdk?.signOut) {
      await sdk.signOut(fbAuth);
      currentUser = null;
      if (cloudCfg.requireGoogleAuth) {
        stopSnapshotOnly();
        emitStatus("auth_required", "Logget ud — log ind med Google for at synkronisere");
      } else {
        emitStatus("online", "Online (uden krav om login)");
      }
    }
  } catch (err) {
    console.warn("Signout fejl:", err);
  }
}

function startRealtimeListener(sdk, getCurrentLocalState, bootStartMs = performance.now()) {
  stopSnapshotOnly();
  if (!fbDb || !cloudCfg.enabled) return Promise.resolve();

  const wsId = getWorkspaceId();
  const metaRef = sdk.doc(fbDb, "force_workspaces", wsId, "meta", "sync_state");
  const colRef = sdk.collection(fbDb, "force_workspaces", wsId, "athletes");

  let resolveFirstSnap = null;
  const firstSnapPromise = new Promise((res) => {
    resolveFirstSnap = res;
  });

  unsubscribeMetaSnapshot = sdk.onSnapshot(
    metaRef,
    (docSnap) => {
      if (!docSnap.exists()) return;
      const metaData = docSnap.data();
      if (metaData && remoteMetaCallback) {
        isApplyingRemote = true;
        try {
          remoteMetaCallback(metaData);
        } finally {
          isApplyingRemote = false;
        }
      }
    },
    (err) => {
      console.warn("Firestore meta-snapshot advarsel:", err);
    }
  );

  // Do NOT pass includeMetadataChanges:true — on 1,000+ athlete workspaces, metadata transitions re-emit all 1,000 docs 1-3s after boot!
  let hasMergedInitialSnapshot = false;
  unsubscribeSnapshot = sdk.onSnapshot(
    colRef,
    (snapshot) => {
      const fromCache = Boolean(snapshot.metadata?.fromCache);
      cloudTelemetry.remoteAthleteCount = snapshot.size;

      if (!hasReceivedInitialServerSnapshot) {
        hasReceivedInitialServerSnapshot = true;
        cloudTelemetry.connectDurationMs = Math.max(1, Math.round(performance.now() - bootStartMs));
      }
      cloudTelemetry.lastSyncAt = Date.now();
      if (fromCache) cloudTelemetry.fromLocalCacheFirst = true;

      // Incremental docChanges: after initial snapshot, ONLY deserialize documents whose actual data changed!
      const docsToMerge = [];
      const changes = typeof snapshot.docChanges === "function" ? snapshot.docChanges() : null;
      const useIncremental = hasMergedInitialSnapshot && Array.isArray(changes);

      if (useIncremental) {
        for (const ch of changes) {
          if (ch.type === "added" || ch.type === "modified") {
            if (ch.doc.metadata?.hasPendingWrites) continue;
            const data = ch.doc.data();
            const idStr = String(data?.id || "");
            const incTime = Number(data?.updatedAt) || 0;
            if (
              data &&
              idStr &&
              !isAthleteProtectedFromEcho(idStr, incTime, getCurrentLocalState) &&
              !recentlyDeletedAthleteIds.has(idStr) &&
              !persistentDeletedAthleteIds.has(idStr)
            ) {
              docsToMerge.push(data);
            }
          }
        }
      } else {
        snapshot.forEach((docSnap) => {
          if (docSnap.metadata?.hasPendingWrites) return;
          const data = docSnap.data();
          const idStr = String(data?.id || "");
          const incTime = Number(data?.updatedAt) || 0;
          if (
            data &&
            idStr &&
            !isAthleteProtectedFromEcho(idStr, incTime, getCurrentLocalState) &&
            !recentlyDeletedAthleteIds.has(idStr) &&
            !persistentDeletedAthleteIds.has(idStr)
          ) {
            docsToMerge.push(data);
          }
        });
      }

      hasMergedInitialSnapshot = true;
      if (docsToMerge.length > 0 && remoteDataCallback) {
        isApplyingRemote = true;
        try {
          remoteDataCallback(docsToMerge);
        } finally {
          isApplyingRemote = false;
        }
      } else if (!fromCache && snapshot.size === 0 && getCurrentLocalState) {
        const localState = getCurrentLocalState();
        const nonDeletedLocal = (localState?.athletes || []).filter(
          (a) => a?.id && !persistentDeletedAthleteIds.has(String(a.id))
        );
        if (nonDeletedLocal.length > 0) {
          pushFullStateToCloud(localState);
        }
      }

      if (isBrowserOffline()) {
        emitStatus("offline", buildOfflineQueueMessage("Offline — viser lokal cache"));
      } else if (fromCache && !hasReceivedInitialServerSnapshot) {
        emitStatus("syncing", "Indlæst lynhurtigt fra lokal cache — verificerer med skyen...");
      } else {
        emitStatus("online", "Online & synkroniseret med Firebase Cloud");
      }

      if (resolveFirstSnap && (!fromCache || snapshot.size > 0)) {
        resolveFirstSnap();
        resolveFirstSnap = null;
      }
    },
    (err) => {
      const info = classifyCloudError(err);
      if (info.isOffline) {
        emitStatus("offline", info.message);
      } else {
        console.warn("Firestore snapshot fejl:", err);
        emitStatus(info.status, info.message);
      }
      if (resolveFirstSnap) {
        resolveFirstSnap();
        resolveFirstSnap = null;
      }
    }
  );

  return firstSnapPromise;
}

const CLOUD_CHUNK_SIZE = 60; // Skriv maks. 60 udøvere ad gangen så >1.100 udøvere aldrig overbelaster Firestore SDK eller browser-RAM

async function writeAthletesInChunks(sdk, wsId, athletesList, { onProgress = null, emitSizeAlerts = true } = {}) {
  const skippedOversized = [];
  const nearLimitEntries = [];
  const validItems = [];

  for (const ath of athletesList) {
    if (!ath?.id || persistentDeletedAthleteIds.has(String(ath.id))) continue;
    const res = inspectAndSerializeAthleteForCloud(ath, { emitAlert: emitSizeAlerts });
    if (res.tooLarge) {
      skippedOversized.push(res.warningEntry);
      continue;
    }
    if (res.nearLimit && res.warningEntry) {
      nearLimitEntries.push(res.warningEntry);
    }
    validItems.push({ idStr: String(ath.id), doc: res.doc });
  }

  const total = validItems.length;
  for (let start = 0; start < total; start += CLOUD_CHUNK_SIZE) {
    const slice = validItems.slice(start, start + CLOUD_CHUNK_SIZE);
    if (typeof sdk.writeBatch === "function") {
      const batch = sdk.writeBatch(fbDb);
      for (const item of slice) {
        const docRef = sdk.doc(fbDb, "force_workspaces", wsId, "athletes", item.idStr);
        batch.set(docRef, item.doc);
      }
      await batch.commit();
    } else {
      await Promise.all(
        slice.map((item) => {
          const docRef = sdk.doc(fbDb, "force_workspaces", wsId, "athletes", item.idStr);
          return sdk.setDoc(docRef, item.doc);
        })
      );
    }
    if (onProgress && total > CLOUD_CHUNK_SIZE) {
      onProgress(Math.min(start + slice.length, total), total);
    }
  }

  return { writtenCount: total, skippedOversized, nearLimitEntries };
}

export function queueCloudSync({ athletes = [], syncMeta = false, state = null, delayMs = 380 } = {}) {
  if (!cloudCfg.enabled || isApplyingRemote) return;
  if (state) syncDeletedIdsFromState(state);

  let dirtyChanged = false;
  for (const ath of athletes) {
    if (ath?.id && !persistentDeletedAthleteIds.has(String(ath.id))) {
      const idStr = String(ath.id);
      pendingAthleteMap.set(idStr, ath);
      if (!persistedDirtyAthIds.has(idStr)) {
        persistedDirtyAthIds.add(idStr);
        dirtyChanged = true;
      }
    }
  }
  if (syncMeta && state) {
    pendingMetaState = state;
    if (!persistedDirtyMeta) {
      persistedDirtyMeta = true;
      dirtyChanged = true;
    }
  }
  if (dirtyChanged) {
    savePersistedDirtyQueue();
  }

  // Når browseren er offline, gemmer vi ændringerne både i RAM og som persistent dirty-liste i localStorage (overlever F5 / lukning!)
  if (isBrowserOffline()) {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    emitStatus("offline", buildOfflineQueueMessage("Offline — gemmer lokalt"));
    return;
  }

  const waitMs = Math.max(80, Number(delayMs) || 380);
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushCloudQueueNow();
  }, waitMs);
}

export async function flushCloudQueueNow() {
  if (isBrowserOffline()) {
    if (cloudCfg.enabled) {
      emitStatus("offline", buildOfflineQueueMessage("Offline — gemmer lokalt"));
    }
    return false;
  }
  if (lastInitOptions?.getCurrentLocalState) {
    rehydratePendingQueueFromState(lastInitOptions.getCurrentLocalState());
  }
  if (!canWriteToCloud()) return false;
  if (pendingAthleteMap.size === 0 && !pendingMetaState) return true;

  const athletesToPush = Array.from(pendingAthleteMap.values());
  const metaStateToPush = pendingMetaState;
  pendingAthleteMap.clear();
  pendingMetaState = null;

  const pushedIds = [];
  for (const ath of athletesToPush) {
    if (!ath?.id || persistentDeletedAthleteIds.has(String(ath.id))) continue;
    const idStr = String(ath.id);
    pushedIds.push(idStr);
    inFlightAthleteCounts.set(idStr, (inFlightAthleteCounts.get(idStr) || 0) + 1);
    recentLocalWriteUntil.set(idStr, Date.now() + 2500);
  }

  try {
    const totalCount = pushedIds.length;
    emitStatus(
      "syncing",
      totalCount > CLOUD_CHUNK_SIZE
        ? `Synkroniserer 0 / ${totalCount} udøvere til skyen...`
        : "Synkroniserer ændringer til skyen..."
    );
    const wsId = getWorkspaceId();
    const sdk = fbCoreModules;
    const t0 = performance.now();

    const { skippedOversized } = await writeAthletesInChunks(sdk, wsId, athletesToPush, {
      emitSizeAlerts: true,
      onProgress: (done, tot) => {
        emitStatus("syncing", `Synkroniserer ${done} / ${tot} udøvere til skyen...`);
      }
    });

    if (metaStateToPush) {
      const metaRef = sdk.doc(fbDb, "force_workspaces", wsId, "meta", "sync_state");
      await sdk.setDoc(metaRef, serializeMetaForCloud(metaStateToPush), { merge: true });
    }

    const skippedIdSet = new Set(skippedOversized.map((e) => e.athleteId));
    const doneNow = Date.now();
    for (const idStr of pushedIds) {
      recentLocalWriteUntil.set(idStr, doneNow + 1800);
      if (!skippedIdSet.has(idStr) && !pendingAthleteMap.has(idStr)) {
        persistedDirtyAthIds.delete(idStr);
      }
    }
    if (!pendingMetaState) {
      persistedDirtyMeta = false;
    }
    savePersistedDirtyQueue();

    recordPingSample(performance.now() - t0);
    cloudTelemetry.lastSyncAt = doneNow;

    if (skippedOversized.length > 0) {
      const names = skippedOversized.slice(0, 2).map((x) => `${x.name} (${x.kb} KB / ${x.curveCount} kurver)`).join(", ");
      emitStatus(
        "online",
        `Synkroniseret — ⚠️ ${skippedOversized.length} udøver${skippedOversized.length === 1 ? "" : "e"} over 1 MB grænsen sprunget over i skyen (${names}). Ryd op i gamle .acp-forsøg.`
      );
    } else {
      emitStatus("online", "Online & synkroniseret med Firebase Cloud");
    }
    return true;
  } catch (err) {
    // Re-queue i både RAM og persistent localStorage så ingen ændring nogensinde tabes ved netværksudfald!
    for (const ath of athletesToPush) {
      const idStr = String(ath?.id || "");
      if (idStr && !pendingAthleteMap.has(idStr) && !persistentDeletedAthleteIds.has(idStr)) {
        pendingAthleteMap.set(idStr, ath);
        persistedDirtyAthIds.add(idStr);
      }
    }
    if (metaStateToPush && !pendingMetaState) {
      pendingMetaState = metaStateToPush;
      persistedDirtyMeta = true;
    }
    savePersistedDirtyQueue();

    const info = classifyCloudError(err);
    if (info.isOffline) {
      emitStatus("offline", info.message);
    } else {
      console.warn("Fejl under målrettet Firestore-synk:", err);
      emitStatus(info.status, info.message);
    }
    return false;
  } finally {
    for (const idStr of pushedIds) {
      const rem = (inFlightAthleteCounts.get(idStr) || 1) - 1;
      if (rem <= 0) inFlightAthleteCounts.delete(idStr);
      else inFlightAthleteCounts.set(idStr, rem);
    }
  }
}

export async function pushFullStateToCloud(state) {
  if (isBrowserOffline()) {
    if (cloudCfg.enabled) {
      emitStatus("offline", buildOfflineQueueMessage("Offline — fuld synkronisering venter på netværk"));
    }
    return false;
  }
  if (cloudCfg.enabled && (!fbDb || !fbCoreModules) && lastInitOptions) {
    await initCloudSync({ ...lastInitOptions, testConnection: false });
  }
  if (!canWriteToCloud()) return false;

  try {
    syncDeletedIdsFromState(state);
    const activeAthletesToPush = (state.athletes || []).filter(
      (ath) => ath?.id && !persistentDeletedAthleteIds.has(String(ath.id))
    );
    const total = activeAthletesToPush.length;
    emitStatus("syncing", `Synkroniserer database i batches (0 / ${total} udøvere)...`);

    const wsId = getWorkspaceId();
    const sdk = fbCoreModules;
    const t0 = performance.now();

    const { writtenCount, skippedOversized } = await writeAthletesInChunks(sdk, wsId, activeAthletesToPush, {
      emitSizeAlerts: true,
      onProgress: (done, tot) => {
        emitStatus("syncing", `Synkroniserer database i batches (${done} / ${tot} udøvere)...`);
      }
    });

    const metaRef = sdk.doc(fbDb, "force_workspaces", wsId, "meta", "sync_state");
    await sdk.setDoc(metaRef, serializeMetaForCloud(state), { merge: true });

    // Ryd fuldførte dirty-IDs (undtagen evt. >1 MB blokerede udøvere)
    const skippedIdSet = new Set(skippedOversized.map((e) => e.athleteId));
    for (const ath of activeAthletesToPush) {
      const idStr = String(ath.id);
      if (!skippedIdSet.has(idStr)) {
        pendingAthleteMap.delete(idStr);
        persistedDirtyAthIds.delete(idStr);
      }
    }
    pendingMetaState = null;
    persistedDirtyMeta = false;
    savePersistedDirtyQueue();

    recordPingSample(performance.now() - t0);
    cloudTelemetry.lastSyncAt = Date.now();
    cloudTelemetry.remoteAthleteCount = writtenCount;

    if (skippedOversized.length > 0) {
      const names = skippedOversized.slice(0, 2).map((x) => `${x.name} (${x.kb} KB / ${x.curveCount} kurver)`).join(", ");
      emitStatus(
        "online",
        `Synkroniseret (${writtenCount}/${total}) — ⚠️ ${skippedOversized.length} over 1 MB grænsen sprunget over (${names}).`
      );
    } else {
      emitStatus("online", "Online & synkroniseret med Firebase Cloud");
    }
    return true;
  } catch (err) {
    const info = classifyCloudError(err);
    if (info.isOffline) {
      emitStatus("offline", info.message);
    } else {
      console.warn("Kunne ikke gemme til Firestore:", err);
      emitStatus(info.status, info.message);
    }
    return false;
  }
}

export async function deleteAthleteFromCloud(athleteId, stateForMeta = null) {
  if (!athleteId) return false;
  markAthleteDeleted(athleteId);
  if (stateForMeta) {
    queueCloudSync({ syncMeta: true, state: stateForMeta });
  }
  if (!cloudCfg.enabled || !fbDb || !fbCoreModules) return false;
  if (cloudCfg.requireGoogleAuth && (!currentUser || !isEmailAllowed(currentUser.email))) return false;
  try {
    const wsId = getWorkspaceId();
    await fbCoreModules.deleteDoc(fbCoreModules.doc(fbDb, "force_workspaces", wsId, "athletes", String(athleteId)));
    return true;
  } catch (err) {
    console.warn("Kunne ikke slette udøver i skyen:", err);
    return false;
  }
}

export async function getFirestoreForLiveCapture(customConfig = null) {
  if (isBrowserOffline()) {
    return { sdk: null, db: null, config: null, isOffline: true, errorMessage: "Enheden er offline (ingen internetforbindelse)." };
  }
  let sdk = null;
  try {
    sdk = await loadFirebaseCoreSdk();
  } catch (err) {
    const info = classifyCloudError(err);
    return { sdk: null, db: null, config: null, isOffline: info.isOffline, errorMessage: info.message };
  }
  if (customConfig && customConfig.apiKey && customConfig.projectId) {
    const appName = `forceipad_${customConfig.projectId}`;
    const existingApps = sdk.getApps ? sdk.getApps() : [];
    const app = existingApps.find((a) => a.name === appName) || sdk.initializeApp(customConfig, appName);
    const db = getOrInitFirestore(sdk, app, { forceLongPolling: false, usePersistentCache: false });
    return { sdk, db, config: customConfig };
  }
  const cfg = cloudCfg?.firebaseConfig;
  if (!cfg?.apiKey || !cfg?.projectId) {
    return { sdk: null, db: null, config: null };
  }
  if (!fbApp || !fbDb) {
    const modeSuffix = cloudCfg.forceLongPolling ? "_lp" : "_auto";
    const appName = `forcelab_${cfg.projectId}${modeSuffix}`;
    const existingApps = sdk.getApps ? sdk.getApps() : [];
    fbApp = existingApps.find((a) => a.name === appName) || sdk.initializeApp(cfg, appName);
    fbDb = getOrInitFirestore(sdk, fbApp, { forceLongPolling: Boolean(cloudCfg.forceLongPolling), usePersistentCache: true });
  }
  return { sdk, db: fbDb, config: cfg };
}
