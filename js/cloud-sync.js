// js/cloud-sync.js — Fast & Visual Firebase Firestore Cloud Sync (v84: Direct zero-iframe boot when auth not required, Persistent IndexedDB cache, Incremental docChanges, Live Server Ping & Telemetry)
const CLOUD_CFG_KEY = "force_lab_cloud_config";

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
let syncStatus = "local"; // 'local' | 'online' | 'syncing' | 'auth_required' | 'error'
let syncMessage = "Kun lokal lagring (Cloud slået fra)";
let statusListeners = [];
let remoteDataCallback = null;
let remoteMetaCallback = null;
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

// Debounced write queue + in-flight echo shield
const pendingAthleteMap = new Map();
const inFlightAthleteCounts = new Map(); // athId -> active network write count
const recentLocalWriteUntil = new Map(); // athId -> timestamp ms
let pendingMetaState = null;
let flushTimer = null;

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

export function getCloudState() {
  return {
    config: cloudCfg,
    status: syncStatus,
    message: syncMessage,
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

function compactForceTrialsForCloud(trialsByModule, maxPts = 650) {
  if (!trialsByModule || typeof trialsByModule !== "object") return {};
  const out = {};
  for (const [modId, modData] of Object.entries(trialsByModule)) {
    const trials = Array.isArray(modData?.trials) ? modData.trials : [];
    out[modId] = {
      ...modData,
      trials: trials.map((tr) => {
        const rows = Array.isArray(tr.rowsEncoded) ? tr.rowsEncoded : [];
        let slimRows = rows;
        if (rows.length > maxPts) {
          const stride = Math.ceil(rows.length / maxPts);
          slimRows = rows.filter((_, idx) => idx % stride === 0);
        }
        const copy = { ...tr, rowsEncoded: slimRows };
        delete copy.series;
        return copy;
      })
    };
  }
  return out;
}

function serializeAthleteForCloud(ath) {
  const testCount = (ath.tests || []).length;
  const maxPts = testCount > 6 ? 400 : 650;
  return sanitizeFirestoreValue(JSON.parse(
    JSON.stringify({
      ...ath,
      updatedAt: Number(ath.updatedAt) || Date.now(),
      tests: (ath.tests || []).map((t) => ({
        ...t,
        updatedAt: Number(t.updatedAt) || 0,
        trialsByModule: compactForceTrialsForCloud(t.trialsByModule, maxPts)
      }))
    })
  ));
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
      tests: Array.from(new Set((state.deletedIds?.tests || []).map(String)))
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
    console.warn("Cloud ping fejl:", err);
    const msg = `Ping fejlede: ${err.code || err.message || "Ingen forbindelse"}`;
    emitStatus("error", msg);
    return { ok: false, pingMs: null, message: msg };
  }
}

export async function initCloudSync({ onRemoteStateMerge, onRemoteMetaMerge, getCurrentLocalState, testConnection = false }) {
  remoteDataCallback = onRemoteStateMerge;
  if (onRemoteMetaMerge) remoteMetaCallback = onRemoteMetaMerge;

  if (!window.__forceCloudNetListenersBound) {
    window.__forceCloudNetListenersBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && pendingAthleteMap.size > 0) {
        flushCloudQueueNow();
      }
    });
    window.addEventListener("pagehide", () => {
      if (pendingAthleteMap.size > 0) flushCloudQueueNow();
    });
    window.addEventListener("beforeunload", () => {
      if (pendingAthleteMap.size > 0) flushCloudQueueNow();
    });
    window.addEventListener("online", () => {
      if (cloudCfg.enabled && fbDb) {
        if (!cloudCfg.requireGoogleAuth || currentUser) {
          emitStatus("online", "Online & synkroniseret med Firebase Cloud");
          flushCloudQueueNow();
        }
      }
    });
    window.addEventListener("offline", () => {
      if (cloudCfg.enabled) {
        emitStatus("error", "Ingen netværksforbindelse — gemmer lokalt indtil nettet er tilbage");
      }
    });
  }

  if (!cloudCfg.enabled || !cloudCfg.firebaseConfig?.apiKey) {
    stopCloudSync();
    return { ok: !cloudCfg.enabled, message: syncMessage };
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
        syncDeletedIdsFromState(getCurrentLocalState());
      }

      const firstSnapPromise = startRealtimeListener(sdk, getCurrentLocalState, bootStartMs);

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
        syncDeletedIdsFromState(getCurrentLocalState());
      }
      await startRealtimeListener(sdk, getCurrentLocalState, bootStartMs);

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
    console.error("Firebase init fejl:", err);
    const errMsg = `Firebase-fejl: ${err.code || err.message || "Tjek konfiguration"}`;
    emitStatus("error", errMsg);
    return { ok: false, message: errMsg };
  }
}

export async function signInWithGoogle() {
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
    alert("Google-login fejlede: " + (err.message || err));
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

      if (!navigator.onLine) {
        emitStatus("error", "Offline — viser lokal cache og venter på netværk");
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
      console.error("Firestore snapshot fejl:", err);
      const code = String(err?.code || "");
      const msg = String(err?.message || "");
      if (code === "not-found" || msg.includes("404") || msg.includes("not exist")) {
        emitStatus("error", "Firestore-databasen blev ikke fundet (404) — tjek projectId og at 'Firestore Database' (default) er oprettet i Firebase Console.");
      } else {
        emitStatus("error", `Adgang afvist eller netværksfejl: ${code || msg}`);
      }
      if (resolveFirstSnap) {
        resolveFirstSnap();
        resolveFirstSnap = null;
      }
    }
  );

  return firstSnapPromise;
}

export function queueCloudSync({ athletes = [], syncMeta = false, state = null, delayMs = 380 } = {}) {
  if (!cloudCfg.enabled || isApplyingRemote) return;
  if (state) syncDeletedIdsFromState(state);

  for (const ath of athletes) {
    if (ath?.id && !persistentDeletedAthleteIds.has(String(ath.id))) {
      pendingAthleteMap.set(String(ath.id), ath);
    }
  }
  if (syncMeta && state) {
    pendingMetaState = state;
  }

  const waitMs = Math.max(80, Number(delayMs) || 380);
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushCloudQueueNow();
  }, waitMs);
}

export async function flushCloudQueueNow() {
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
    recentLocalWriteUntil.set(idStr, Date.now() + 2200);
  }

  try {
    emitStatus("syncing", "Synkroniserer ændringer til skyen...");
    const wsId = getWorkspaceId();
    const sdk = fbCoreModules;
    const writes = [];
    const t0 = performance.now();

    for (const ath of athletesToPush) {
      if (!ath?.id || persistentDeletedAthleteIds.has(String(ath.id))) continue;
      const cleanAth = serializeAthleteForCloud(ath);
      const docRef = sdk.doc(fbDb, "force_workspaces", wsId, "athletes", String(ath.id));
      writes.push(sdk.setDoc(docRef, cleanAth));
    }

    if (metaStateToPush) {
      const metaRef = sdk.doc(fbDb, "force_workspaces", wsId, "meta", "sync_state");
      writes.push(sdk.setDoc(metaRef, serializeMetaForCloud(metaStateToPush), { merge: true }));
    }

    await Promise.all(writes);
    const doneNow = Date.now();
    for (const idStr of pushedIds) {
      recentLocalWriteUntil.set(idStr, doneNow + 1800);
    }
    recordPingSample(performance.now() - t0);
    cloudTelemetry.lastSyncAt = doneNow;
    emitStatus("online", "Online & synkroniseret med Firebase Cloud");
    return true;
  } catch (err) {
    // Re-queue any athlete that wasn't already overwritten by a newer edit so transient Wi-Fi drops never lose data!
    for (const ath of athletesToPush) {
      const idStr = String(ath?.id || "");
      if (idStr && !pendingAthleteMap.has(idStr) && !persistentDeletedAthleteIds.has(idStr)) {
        pendingAthleteMap.set(idStr, ath);
      }
    }
    if (metaStateToPush && !pendingMetaState) pendingMetaState = metaStateToPush;
    console.error("Fejl under målrettet Firestore-synk:", err);
    emitStatus("error", `Kunne ikke gemme til skyen: ${err.code || err.message}`);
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
  if (!canWriteToCloud()) return false;

  try {
    emitStatus("syncing", "Synkroniserer hele databasen til skyen...");
    const wsId = getWorkspaceId();
    const sdk = fbCoreModules;
    const t0 = performance.now();

    syncDeletedIdsFromState(state);
    const activeAthletesToPush = (state.athletes || []).filter(
      (ath) => ath?.id && !persistentDeletedAthleteIds.has(String(ath.id))
    );

    const writes = activeAthletesToPush.map((ath) => {
      const cleanAth = serializeAthleteForCloud(ath);
      const docRef = sdk.doc(fbDb, "force_workspaces", wsId, "athletes", String(ath.id));
      return sdk.setDoc(docRef, cleanAth);
    });

    const metaRef = sdk.doc(fbDb, "force_workspaces", wsId, "meta", "sync_state");
    writes.push(sdk.setDoc(metaRef, serializeMetaForCloud(state), { merge: true }));

    await Promise.all(writes);
    recordPingSample(performance.now() - t0);
    cloudTelemetry.lastSyncAt = Date.now();
    cloudTelemetry.remoteAthleteCount = activeAthletesToPush.length;
    emitStatus("online", "Online & synkroniseret med Firebase Cloud");
    return true;
  } catch (err) {
    console.error("Kunne ikke gemme til Firestore:", err);
    emitStatus("error", `Kunne ikke gemme til skyen: ${err.code || err.message}`);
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
  const sdk = await loadFirebaseCoreSdk();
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
