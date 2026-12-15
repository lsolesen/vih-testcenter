// js/ipad-helper.js — Multi-Station Testrunde iPad QR v4: Én QR til hele testrunden -> Vælg frit station på hver iPad (1. Vægt/Højde/Samtykke én gang for runden, 2. Springmåtte, 3. Sprint, 4. Yo-Yo osv.) uden konflikt!
import { generateQrSvg } from "./qr-svg.js?v=69";
import { getFirestoreForLiveCapture } from "./cloud-sync.js?v=69";
import { renderResultBoardOnIpad } from "./forceplate-live.js?v=69";
import {
  getModuleById,
  isDefaultFloorIpadModule,
  recomputeTestSessionMetrics,
  describeJumpReachVariantKey,
  COMMON_JUMP_REACH_PRESETS,
  yoyoLevelShuttleToMeters,
  yoyoMetersToLevelShuttle
} from "./storage.js?v=69";

export const LIVE_COLLECTION = "force_live_captures";
const IPAD_BACKUPS_KEY = "force_ipad_local_backups_v1";
const HOST_SESSIONS_KEY = "force_host_live_sessions_v1";
const PUBLIC_BASE_URL_KEY = "force_ipad_public_base_url";
const TTL_MS = 4 * 60 * 60 * 1000;

const hostListeners = new Map();

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function parseIpadHash(hashStr = window.location.hash) {
  const h = String(hashStr || "").replace(/^#/, "");
  if (!h.includes("ipad=")) return null;
  const sp = new URLSearchParams(h);
  const sessionId = sp.get("ipad");
  const projectId = sp.get("p") || "";
  const apiKey = sp.get("k") || "";
  const appId = sp.get("a") || "";
  if (!sessionId) return null;
  return { sessionId, projectId, apiKey, appId };
}

export function isIpadHelperMode() {
  return Boolean(parseIpadHash());
}

export function buildFirestoreSecurityRulesSnippet(hostAuthExpr = "true") {
  return `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /vo2_workspaces/{wsId}/{document=**} {
      allow read, write: if ${hostAuthExpr};
    }
    match /vo2_live_captures/{sessionId} {
      allow read, write: if true;
    }
    match /force_workspaces/{wsId}/{document=**} {
      allow read, write: if ${hostAuthExpr};
    }
    match /${LIVE_COLLECTION}/{sessionId} {
      allow read, write: if true;
    }
  }
}`;
}

function loadHostSessions() {
  try { return JSON.parse(localStorage.getItem(HOST_SESSIONS_KEY) || "{}"); } catch { return {}; }
}
function saveHostSessions(map) {
  try { localStorage.setItem(HOST_SESSIONS_KEY, JSON.stringify(map)); } catch {}
}

export async function cleanupExpiredLiveCaptures() {
  const map = loadHostSessions();
  const now = Date.now();
  let changed = false;
  for (const [sid, info] of Object.entries(map)) {
    if (!info?.expiresAt || info.expiresAt < now) {
      delete map[sid];
      changed = true;
      try {
        const { sdk, db } = await getFirestoreForLiveCapture();
        if (sdk && db) await sdk.deleteDoc(sdk.doc(db, LIVE_COLLECTION, sid));
      } catch {}
    }
  }
  if (changed) saveHostSessions(map);
}

const IPAD_TEST_GUIDES = {
  __bio: {
    cue: "Vejning uden sko i let træningstøj. Højde måles barfodet med hæle og ryg mod væggen. Husk samtykke før måling.",
    trials: "1 måling pr. runde"
  },
  cmj_simple: {
    cue: "Hænder i siden under hele hoppet. Hurtig nedbøjning uden pause i bunden, land på forfoden med strakte ben.",
    trials: "2–3 forsøg · bedste tæller"
  },
  cmj_arms: {
    cue: "Countermovement Jump med frit armsving. Samme afsæt som CMJ, land med strakte ben.",
    trials: "2–3 forsøg · bedste tæller"
  },
  cmj_force: {
    cue: "Hænder i siden, stå helt stille 1–2 sek. før afsæt på kraftplatformen. Hurtig nedbøjning og maksimalt hop.",
    trials: "2–3 forsøg · bedste tæller"
  },
  abalakov_force: {
    cue: "Stå stille 1–2 sek. på kraftplatformen, derefter maksimalt hop med frit armsving.",
    trials: "2–3 forsøg · bedste tæller"
  },
  sj_mat: {
    cue: "Hænder i siden. Hold ca. 90° knæbøjning helt stille i 2 sek. før eksplosivt afsæt — ingen modbevægelse nedad.",
    trials: "2–3 forsøg · bedste tæller"
  },
  sj_force: {
    cue: "Hænder i siden. Hold 90° knæbøjning stille i 2 sek. på platformen, derefter eksplosivt afsæt uden dip.",
    trials: "2–3 forsøg · bedste tæller"
  },
  jump_reach: {
    cue: "Mål stående rækkehøjde først. Registrér derefter netto hoppehøjde (cm) for den valgte springtype.",
    trials: "2–3 forsøg · bedste tæller"
  },
  dj_mat: {
    cue: "Træd ud fra kassen uden at hoppe op. Land kort og eksplosivt — fokus på minimal kontakttid og maksimal højde.",
    trials: "2–3 forsøg · bedste RSI/højde"
  },
  dj_force: {
    cue: "Træd ud fra kassen ned på kraftplatformen. Eksplosivt afsæt med så kort kontakttid som muligt.",
    trials: "2–3 forsøg · bedste RSI"
  },
  imtp: {
    cue: "Stang i midt-lår højde (ca. 130–140° knævinkel). Træk så hårdt og hurtigt som muligt i 3–5 sek.",
    trials: "2 forsøg · min. 2 min. pause"
  },
  sprint_football: {
    cue: "Stående start 0,5 m bag første lysbom. Fuld acceleration hele vejen gennem 30 m-porten.",
    trials: "2 løb · min. 2 min. pause"
  },
  sprint_handball: {
    cue: "Stående start 0,5 m bag første lysbom. Fuld acceleration igennem 5 m, 10 m og 20 m-porten.",
    trials: "2 løb · min. 2 min. pause"
  },
  agility_lr: {
    cue: "Stående start ved lysbom. Løb Arrowhead-banen til højre hhv. venstre med skarpe vendinger om keglerne.",
    trials: "1–2 løb pr. side"
  },
  dhf_agility: {
    cue: "Følg DHF-banen med hurtigt fodarbejde og skarpe retningsskift. Indtast samlet tid i sekunder.",
    trials: "2 forsøg · hurtigste tid"
  },
  agility_5105: {
    cue: "Start ved midterlinjen: 5 m til én side (rør linjen), 10 m modsat, 5 m tilbage gennem mål.",
    trials: "2 forsøg · hurtigste tid"
  },
  yoyo_ir1: {
    cue: "2×20 m løb i takt med lydfilen + 10 sek. aktiv pause. 1. fejl giver advarsel — 2. fejl afslutter testen.",
    trials: "1 forsøg · indtast Trin.Shuttle el. meter"
  },
  yoyo_ir2: {
    cue: "Højintens 2×20 m løb i takt med lydfilen + 10 sek. aktiv pause. 2. fejl afslutter testen.",
    trials: "1 forsøg · indtast Trin.Shuttle el. meter"
  }
};

// Build Station Definition Object for Firestore Live Doc
function buildStationSpec(arg) {
  const modDef = arg?.modDef || arg;
  const jrVariantKey = arg?.jrVariantKey || "jr_both_two_standing";
  const allowedJrVariants = arg?.allowedJrVariants || [jrVariantKey, "jr_best_leg_one_three_step"];
  let fields = (modDef?.fields || []).filter((f) => f.editable && !f.derived);
  if (modDef?.isJumpReachCard) {
    const allowed = Array.isArray(arguments[0]?.allowedJrVariants) && arguments[0].allowedJrVariants.length
      ? arguments[0].allowedJrVariants
      : [jrVariantKey || "jr_both_two_standing", "jr_best_leg_one_three_step"];
    fields = Array.from(new Set(allowed)).map((vk) => (
      fields.find((f) => f.key === vk) || { key: vk, label: describeJumpReachVariantKey(vk), unit: "cm", dec: 1, dir: "higher", editable: true }
    ));
  }
  return {
    id: modDef.id,
    name: modDef.shortName || modDef.name,
    fullName: modDef.name,
    subtitle: modDef.subtitle || "",
    surfaceType: modDef.surfaceType || "custom",
    surfaceBadge: modDef.surfaceBadge || "",
    multiTrialScalar: Boolean(modDef.multiTrialScalar),
    coupledRunTrials: Boolean(modDef.coupledRunTrials),
    primaryMetric: modDef.primaryMetric || '',
    isYoyoCard: Boolean(modDef.isYoyoCard),
    yoyoKind: modDef.yoyoKind || "",
    fields
  };
}

export async function openHostIpadQrModal({
  mode = "round", // 'round' (helt hold & valgte stationer i testrunden) | 'athlete' (én person)
  state,
  team = null,
  roundName = "Test #1",
  roundDate = "",
  roundModuleIds = [],
  roundIpadModuleIds = null,
  includeBioStation = true,
  initialStationId = "__bio",
  jrVariantKey = "jr_both_two_standing",
  athlete = null,
  test = null,
  onRemoteDataApplied
}) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    alert("📴 Du er offline lige nu (ingen internetforbindelse).\n\nLive Gulv-iPad via QR kræver netværksforbindelse mellem PC og iPad.\n\nDu kan fortsat indtaste alle målinger og uploade .acp-filer direkte på PC'en — alt gemmes sikkert lokalt.");
    return;
  }
  const { sdk, db, config, isOffline, errorMessage } = await getFirestoreForLiveCapture();
  if (isOffline) {
    alert("📴 Du er offline lige nu — Live Gulv-iPad kræver internetforbindelse.");
    return;
  }
  if (errorMessage && (!sdk || !db)) {
    alert(`Kunne ikke åbne Live iPad-forbindelse:\n${errorMessage}`);
    return;
  }
  if (!sdk || !db || !config?.apiKey || !config?.projectId) {
    alert("Slå først Firebase Cloud-synkronisering til under ⚙️ Indstillinger → ☁️ Cloud-synkronisering, så PC og iPad kan kommunikere live.");
    return;
  }

  const allRoundModIds = mode === "athlete" && test
    ? (test.activeModules || [])
    : (roundModuleIds.length ? roundModuleIds : ["cmj_simple"]);

  // Only enable the stations chosen for iPad in this session (defaults to roundIpadModuleIds or non-forceplate tests!)
  let selectedIpadModIds = Array.isArray(roundIpadModuleIds)
    ? allRoundModIds.filter((id) => roundIpadModuleIds.includes(id))
    : allRoundModIds.filter((id) => isDefaultFloorIpadModule(id, state.labSettings));
  if (!selectedIpadModIds.length && allRoundModIds.length && !includeBioStation) {
    selectedIpadModIds = [allRoundModIds[0]];
  }
  let bioEnabledOnIpad = Boolean(includeBioStation);

  const computeStationsArray = () => [
    ...(bioEnabledOnIpad ? [{ id: "__bio", name: "⚖️ Vægt & Højde", fullName: "Basale data (Vægt, Højde & Samtykke)", isBioStation: true, fields: [] }] : []),
    ...allRoundModIds
      .filter((mid) => selectedIpadModIds.includes(mid))
      .map((mid) => getModuleById(mid, state.labSettings))
      .filter(Boolean)
      .map((m) => buildStationSpec(m, jrVariantKey))
  ];

  let stations = computeStationsArray();

  const keyTag = mode === "athlete"
    ? `ath_${athlete?.id}_${test?.id}`
    : `round_${team?.id || "all"}_${roundName}`;
  const hostMap = loadHostSessions();
  let sessionId = Object.keys(hostMap).find((k) => hostMap[k]?.keyTag === keyTag && hostMap[k]?.expiresAt > Date.now());
  if (!sessionId) sessionId = `flive_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const expiresAt = Date.now() + TTL_MS;
  hostMap[sessionId] = { keyTag, mode, expiresAt };
  saveHostSessions(hostMap);

  // Collect all editable field keys across all modules in the round
  const allFieldKeys = [];
  allRoundModIds.map((mid) => getModuleById(mid, state.labSettings)).filter(Boolean).forEach((m) => {
    const sp = buildStationSpec(m, jrVariantKey);
    (sp.fields || []).forEach((f) => allFieldKeys.push({ key: f.key, multi: sp.multiTrialScalar }));
  });

  // Build athlete map (stored as an object keyed by athleteId so multiple iPads on different stations merge cleanly via Firestore dot-paths!)
  const athletesMap = {};
  const athleteOrder = [];

  const members = mode === "athlete" && athlete
    ? [athlete]
    : (state.athletes || []).filter((a) => {
        if (a.profile?.archived) return false;
        if (!team?.tag) return true;
        return (a.profile?.tags || []).some((t) => t.toLowerCase() === team.tag.toLowerCase());
      });

  members.forEach((a) => {
    const matchT = mode === "athlete" && test
      ? test
      : (a.tests || []).find((t) => (t.roundLabel || t.name || "").trim().toLowerCase() === String(roundName || "").trim().toLowerCase());

    const curMetrics = {};
    const curTrials = {};
    allFieldKeys.forEach(({ key, multi }) => {
      curMetrics[key] = matchT?.metrics?.[key] ?? "";
      if (multi && Array.isArray(matchT?.scalarTrials?.[key])) {
        curTrials[key] = [...matchT.scalarTrials[key]];
      }
    });

    const curCoupled = {};
    stations.forEach((st) => {
      if (st.coupledRunTrials && Array.isArray(matchT?.coupledTrials?.[st.id])) {
        curCoupled[st.id] = JSON.parse(JSON.stringify(matchT.coupledTrials[st.id]));
      }
    });

    athleteOrder.push(a.id);
    athletesMap[a.id] = {
      athleteId: a.id,
      testId: matchT?.id || "",
      name: a.profile?.name || "Udøver",
      sex: a.profile?.sex || "Mand",
      dob: a.profile?.dob || "",
      consentAccepted: Boolean(a.profile?.consentAccepted),
      weightKg: matchT?.weightKg ?? "",
      heightCm: matchT?.heightCm ?? "",
      metrics: curMetrics,
      scalarTrials: curTrials,
      coupledTrials: curCoupled
    };
  });

  const docPayload = {
    sessionId,
    mode,
    status: "active",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    expiresAt,
    updatedBy: "host",
    title: mode === "athlete" ? `${athlete?.profile?.name} — ${test?.name}` : `${team?.name || "Hold"} — ${roundName}`,
    roundName: roundName || test?.roundLabel || test?.name || "Testrunde",
    roundDate: roundDate || test?.date || new Date().toISOString().slice(0, 10),
    initialStationId: initialStationId || "__bio",
    jrVariantKey,
    stations,
    athleteOrder,
    athletesMap
  };

  const docRef = sdk.doc(db, LIVE_COLLECTION, sessionId);
  try {
    await Promise.race([
      sdk.setDoc(docRef, JSON.parse(JSON.stringify(docPayload)), { merge: true }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("Firestore svarede ikke inden for 6 sekunder (tjek internetforbindelse eller firewall).")), 6000))
    ]);
  } catch (err) {
    const offNow = typeof navigator !== "undefined" && navigator.onLine === false;
    alert(
      offNow
        ? "📴 Forbindelsen røg (du er offline). Live iPad-session kræver internetforbindelse."
        : `Kunne ikke oprette Live iPad-session i Firestore:\n${err?.message || err}`
    );
    return;
  }

  if (hostListeners.has(sessionId)) {
    try { hostListeners.get(sessionId)(); } catch {}
  }
  const unsub = sdk.onSnapshot(docRef, (snap) => {
    if (!snap.exists()) return;
    const data = snap.data();
    if (!data || data.updatedBy !== "ipad") return;
    applyIncomingIpadDataToHost({ data, state, roundName, roundDate, modIds: allRoundModIds, onRemoteDataApplied });
    const badgeEl = document.getElementById("ipadModalLiveStatusBadge");
    if (badgeEl) {
      badgeEl.className = "badge badge-success";
      badgeEl.textContent = data.status === "locked" ? "🔒 Afsluttet & låst fra iPad" : "🟢 iPad(s) forbundet — synkroniserer live";
    }
  });
  hostListeners.set(sessionId, unsub);

  const savedBase = localStorage.getItem(PUBLIC_BASE_URL_KEY) || "";
  const defaultBase = window.location.origin + window.location.pathname;
  const baseUrl = savedBase || defaultBase;
  const buildUrl = (b) => `${b.replace(/#.*$/, "")}#ipad=${encodeURIComponent(sessionId)}&p=${encodeURIComponent(config.projectId)}&k=${encodeURIComponent(config.apiKey)}`;

  let modal = document.getElementById("hostIpadQrModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "hostIpadQrModal";
    modal.className = "modal-backdrop no-print";
    document.body.appendChild(modal);
  }
  modal.classList.remove("hidden");

  const renderModalContent = (curBase) => {
    const fullUrl = buildUrl(curBase);
    const qrSvg = generateQrSvg(fullUrl, { pixelSize: 236 });
    const isLocalhost = /localhost|127\.0\.0\.1|^file:/i.test(curBase);

    modal.innerHTML = `
      <div class="modal-card" style="max-width:560px;">
        <div class="modal-header">
          <div>
            <h2 style="margin:0;font-size:16.5px;">📱 iPad Testrunde &amp; Stationer (QR)</h2>
            <div class="help-text">${esc(docPayload.title)} (${athleteOrder.length} personer · ${stations.length} stationer)</div>
          </div>
          <button type="button" id="closeHostQrModalBtn" class="btn btn-ghost btn-sm">✕</button>
        </div>
        <div class="modal-body">
          <div style="background:#f8fafc;border:1.5px solid #bae6fd;border-radius:10px;padding:10px 12px;margin-bottom:10px;">
            <div style="font-size:11.5px;font-weight:800;color:#0f5c8a;margin-bottom:6px;">
              📱 Vælg hvilke stationer der skal være åbne på iPad i denne testomgang:
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              <label class="checkbox-inline" style="padding:4px 9px;border-radius:999px;border:1px solid ${bioEnabledOnIpad ? "#38bdf8" : "#cbd5e1"};background:${bioEnabledOnIpad ? "#e0f2fe" : "#ffffff"};font-weight:700;color:#0f1d2d;">
                <input type="checkbox" id="qrToggleBioStationChk" ${bioEnabledOnIpad ? "checked" : ""} />
                <span>⚖️ Vægt &amp; Højde</span>
              </label>
              ${allRoundModIds.map((mid) => {
                const m = getModuleById(mid, state.labSettings);
                if (!m) return "";
                const on = selectedIpadModIds.includes(mid);
                return `
                  <label class="checkbox-inline" style="padding:4px 9px;border-radius:999px;border:1px solid ${on ? "#4ade80" : "#cbd5e1"};background:${on ? "#dcfce7" : "#ffffff"};font-weight:700;color:#0f1d2d;">
                    <input type="checkbox" class="qr-station-mod-chk" value="${esc(mid)}" ${on ? "checked" : ""} />
                    <span>${esc(m.shortName || m.name)}</span>
                  </label>
                `;
              }).join("")}
            </div>
          </div>

          <div class="flex-between mb-10">
            <span id="ipadModalLiveStatusBadge" class="badge badge-warning">⏳ Venter på scanning fra iPad...</span>
            <span class="help-text">Udløber om 4 timer</span>
          </div>
          <div style="text-align:center;padding:8px 0;">${qrSvg}</div>
          ${isLocalhost ? `<div class="lac-baseline-notice warn mt-8"><strong>Bemærk:</strong> Du kører lokalt. Indsæt din hostede URL (GitHub Pages / Firebase Hosting) eller Wi-Fi IP herunder, så iPad'en kan åbne linket:</div>` : ""}
          <div class="form-field mt-8">
            <label style="font-size:11.5px;">Offentlig / Lokal Wi-Fi URL til appen</label>
            <div style="display:flex;gap:6px;">
              <input id="ipadPublicBaseInput" type="text" class="text-input" value="${esc(curBase)}" placeholder="https://dit-center.web.app/index.html" />
              <button type="button" id="updateQrBaseBtn" class="btn btn-secondary btn-sm">Opdatér QR</button>
            </div>
          </div>
          <div class="flex-between mt-12">
            <button type="button" id="copyIpadLinkBtn" class="btn btn-secondary btn-sm">📋 Kopiér iPad-link</button>
            <a href="${esc(fullUrl)}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">Åbn i ny fane (test) ↗</a>
          </div>
          <div class="ipad-qr-footer-bar mt-16">
            <button type="button" id="killIpadSessionBtn" class="ipad-wipe-trigger-link">🧨 Kill-Switch (Luk &amp; fjernslet iPad-session)</button>
            <button type="button" id="doneHostQrModalBtn" class="btn btn-primary btn-sm">Færdig (lytter live)</button>
          </div>
        </div>
      </div>
    `;

    modal.querySelector("#closeHostQrModalBtn").onclick = () => modal.classList.add("hidden");
    const pushUpdatedStationsLive = async () => {
      stations = computeStationsArray();
      if (!stations.length) {
        bioEnabledOnIpad = true;
        stations = computeStationsArray();
      }
      const nextInit = stations.some((s) => s.id === initialStationId) ? initialStationId : stations[0].id;
      try {
        await sdk.setDoc(docRef, { stations: JSON.parse(JSON.stringify(stations)), initialStationId: nextInit, updatedBy: "host", updatedAt: Date.now() }, { merge: true });
      } catch {}
      renderModalContent(curBase);
    };
    const bioChk = modal.querySelector("#qrToggleBioStationChk");
    if (bioChk) {
      bioChk.onchange = () => {
        bioEnabledOnIpad = bioChk.checked;
        pushUpdatedStationsLive();
      };
    }
    modal.querySelectorAll(".qr-station-mod-chk").forEach((chk) => {
      chk.onchange = () => {
        selectedIpadModIds = Array.from(modal.querySelectorAll(".qr-station-mod-chk:checked")).map((c) => c.value);
        pushUpdatedStationsLive();
      };
    });
    modal.querySelector("#doneHostQrModalBtn").onclick = () => modal.classList.add("hidden");
    modal.querySelector("#updateQrBaseBtn").onclick = () => {
      const nextB = modal.querySelector("#ipadPublicBaseInput").value.trim() || defaultBase;
      localStorage.setItem(PUBLIC_BASE_URL_KEY, nextB);
      renderModalContent(nextB);
    };
    modal.querySelector("#copyIpadLinkBtn").onclick = async () => {
      try { await navigator.clipboard.writeText(fullUrl); modal.querySelector("#copyIpadLinkBtn").textContent = "✓ Kopieret!"; } catch {}
    };
    modal.querySelector("#killIpadSessionBtn").onclick = async () => {
      if (!confirm("Vil du lukke og fjernslette denne iPad-session med det samme? Data modtaget på PC'en bevares.")) return;
      try { await sdk.deleteDoc(docRef); } catch {}
      if (hostListeners.has(sessionId)) {
        try { hostListeners.get(sessionId)(); } catch {}
        hostListeners.delete(sessionId);
      }
      modal.classList.add("hidden");
    };
  };

  renderModalContent(baseUrl);
}

function applyIncomingIpadDataToHost({ data, state, roundName, roundDate, modIds, onRemoteDataApplied }) {
  const mapObj = data.athletesMap || {};
  const changedAthletes = [];

  for (const row of Object.values(mapObj)) {
    const ath = (state.athletes || []).find((a) => a.id === row.athleteId);
    if (!ath) continue;
    let touched = false;

    if (row.dob && row.dob !== ath.profile.dob) { ath.profile.dob = row.dob; touched = true; }
    if (row.consentAccepted && !ath.profile.consentAccepted) {
      ath.profile.consentAccepted = true;
      ath.profile.consentAcceptedAt = Date.now();
      touched = true;
    }

    let targetTest = row.testId
      ? (ath.tests || []).find((t) => t.id === row.testId)
      : (ath.tests || []).find((t) => (t.roundLabel || t.name || "").trim().toLowerCase() === String(roundName || "").trim().toLowerCase());

    const hasAnyMetric = Object.values(row.metrics || {}).some((v) => v !== "" && v !== null && v !== undefined);
    const hasAnyTrial = Object.values(row.scalarTrials || {}).some((arr) => Array.isArray(arr) && arr.some((x) => x !== "" && x !== null));
    const hasBio = row.weightKg !== "" || row.heightCm !== "";

    if (!targetTest && (hasAnyMetric || hasAnyTrial || hasBio)) {
      const prev = ath.tests?.[ath.tests.length - 1] || null;
      targetTest = {
        id: `tst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        updatedAt: Date.now(),
        name: `Test #${(ath.tests || []).length + 1} — ${roundName}`,
        roundLabel: roundName || "",
        date: roundDate || new Date().toISOString().slice(0, 10),
        weightKg: row.weightKg ?? "",
        heightCm: row.heightCm ?? prev?.heightCm ?? "",
        invalidTest: false,
        equipment: { tester: state.labSettings?.lastTester || "" },
        moduleEquipment: { ...(prev?.moduleEquipment || {}) },
        jumpReachVariants: data.jrVariantKey ? [data.jrVariantKey] : ["jr_both_two_standing"],
        activeModules: [...(modIds || [])],
        metrics: {},
        scalarTrials: {},
        trialsByModule: {}
      };
      ath.tests = ath.tests || [];
      ath.tests.push(targetTest);
      touched = true;
    }

    if (targetTest) {
      if (row.weightKg !== "" && Number(row.weightKg) !== Number(targetTest.weightKg)) {
        targetTest.weightKg = Number(String(row.weightKg).replace(",", ".")) || row.weightKg;
        touched = true;
      }
      if (row.heightCm !== "" && Number(row.heightCm) !== Number(targetTest.heightCm)) {
        targetTest.heightCm = Number(String(row.heightCm).replace(",", ".")) || row.heightCm;
        touched = true;
      }
      if (row.coupledTrials && typeof row.coupledTrials === "object") {
        targetTest.coupledTrials = targetTest.coupledTrials || {};
        for (const [mId, runsArr] of Object.entries(row.coupledTrials)) {
          if (Array.isArray(runsArr)) {
            targetTest.coupledTrials[mId] = runsArr;
            touched = true;
          }
        }
      }
      if (row.scalarTrials && typeof row.scalarTrials === "object") {
        targetTest.scalarTrials = targetTest.scalarTrials || {};
        for (const [k, arr] of Object.entries(row.scalarTrials)) {
          if (Array.isArray(arr)) {
            targetTest.scalarTrials[k] = arr.map((v) => (v === "" || v === null ? "" : Number(String(v).replace(",", "."))));
            if (k.startsWith("jr_")) targetTest.jumpReachVariants = Array.from(new Set([...(targetTest.jumpReachVariants || []), k]));
            touched = true;
          }
        }
      }
      for (const [k, rawVal] of Object.entries(row.metrics || {})) {
        if (rawVal === "" || rawVal === null || rawVal === undefined) continue;
        const parsed = Number(String(rawVal).replace(",", "."));
        if (Number.isFinite(parsed) && targetTest.metrics?.[k] !== parsed) {
          targetTest.metrics[k] = parsed;
          if (k === "imtp_max_force_kg") targetTest.metrics.imtp_max_force_n = Math.round(parsed * 9.81);
          if (k === "imtp_max_force_n") targetTest.metrics.imtp_max_force_kg = +(parsed / 9.81).toFixed(1);
          if (k.startsWith("jr_")) targetTest.jumpReachVariants = Array.from(new Set([...(targetTest.jumpReachVariants || []), k]));
          touched = true;
        }
      }
      if (touched) {
        targetTest.updatedAt = Date.now();
        recomputeTestSessionMetrics(targetTest, state.labSettings);
      }
    }

    if (touched) {
      ath.updatedAt = Date.now();
      changedAthletes.push(ath);
    }
  }

  if (changedAthletes.length && typeof onRemoteDataApplied === "function") {
    onRemoteDataApplied(changedAthletes);
  }
}

// ==================== iPAD CLIENT HALL MODE (MULTI-STATION + GRANULAR FIELD UPDATES) ====================
export async function initIpadHelperMode() {
  const params = parseIpadHash();
  if (!params) return false;

  const shell = document.createElement("div");
  shell.className = "ipad-helper-shell";
  shell.innerHTML = `<div class="ipad-container" id="ipadRootBox"><div class="card"><div class="card-body">Forbinder til testrunde...</div></div></div>`;
  document.body.appendChild(shell);
  const root = shell.querySelector("#ipadRootBox");

  let wakeLock = null, wakeOn = false;
  const requestWake = async () => {
    try {
      if ("wakeLock" in navigator) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeOn = true;
        wakeLock.addEventListener("release", () => { wakeOn = false; });
      }
    } catch {}
  };
  requestWake();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") requestWake(); });

  const { sdk, db, isOffline, errorMessage } = await getFirestoreForLiveCapture({
    apiKey: params.apiKey,
    projectId: params.projectId,
    appId: params.appId || undefined
  });

  if (!sdk || !db) {
    let hasLocalBackup = false;
    try {
      const allB = JSON.parse(localStorage.getItem(IPAD_BACKUPS_KEY) || "{}");
      hasLocalBackup = Boolean(allB?.[params.sessionId]?.data);
    } catch {}
    root.innerHTML = `
      <div class="card" style="max-width:560px;margin:24px auto;">
        <div class="card-body" style="padding:20px;">
          <h2 style="margin:0 0 8px;">${isOffline ? "📴 iPad'en er offline" : "⚠️ Kunne ikke forbinde til Live-sessionen"}</h2>
          <p class="help-text" style="font-size:13.5px;line-height:1.5;margin-bottom:14px;">
            ${isOffline
              ? "Live iPad-indtastning kræver internetforbindelse til test-PC'en. Tjek Wi-Fi eller internetdeling på iPad'en og tryk <strong>Prøv igen</strong>."
              : (errorMessage || "Kunne ikke oprette forbindelse til Firestore-databasen. Tjek netværk eller scan QR-koden igen.")}
          </p>
          ${hasLocalBackup ? `<div class="lac-baseline-notice info mb-12">✓ Dine seneste indtastninger fra denne session ligger gemt lokalt på iPad'en.</div>` : ""}
          <button type="button" class="btn btn-primary btn-sm" onclick="window.location.reload()">🔄 Prøv igen</button>
        </div>
      </div>
    `;
    return true;
  }

  const docRef = sdk.doc(db, LIVE_COLLECTION, params.sessionId);
  let sessionDoc = null;
  let localStationId = null; // Each iPad chooses its own station locally!
  let selectedAthId = null;
  let pendingFieldPatch = {}; // Firestore dot-path patches so iPad A (Springmåtte) never overwrites iPad B (Sprint)!
  let pushTimer = null;
  let syncState = "online";

  const saveLocalIpadBackup = () => {
    try {
      const all = JSON.parse(localStorage.getItem(IPAD_BACKUPS_KEY) || "{}");
      all[params.sessionId] = { savedAt: Date.now(), data: sessionDoc };
      localStorage.setItem(IPAD_BACKUPS_KEY, JSON.stringify(all));
    } catch {}
  };

  const updateBadgeOnly = () => {
    const b = root.querySelector("#ipadLiveSyncPill");
    if (!b) return;
    b.className = `ipad-sync-icon-badge ${syncState === "online" ? "st-online" : syncState === "syncing" ? "st-syncing" : "st-offline"}`;
    b.innerHTML = `<span class="sync-dot"></span><span>${syncState === "online" ? "Synkroniseret" : syncState === "syncing" ? "Sender..." : "Offline (gemt lokalt)"}</span>`;
  };

  // Granular dot-path update (`athletesMap.<athId>.metrics.<key>`) so multiple iPads on the same QR code never clobber each other!
  const queuePatch = (dotPath, val, immediate = false) => {
    if (!sessionDoc || sessionDoc.status === "locked") return;
    pendingFieldPatch[dotPath] = val;
    pendingFieldPatch.updatedAt = Date.now();
    pendingFieldPatch.updatedBy = "ipad";
    saveLocalIpadBackup();
    syncState = "syncing";
    updateBadgeOnly();

    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(async () => {
      const patchToSend = { ...pendingFieldPatch };
      pendingFieldPatch = {};
      try {
        if (typeof sdk.updateDoc === "function") {
          await sdk.updateDoc(docRef, JSON.parse(JSON.stringify(patchToSend)));
        } else {
          await sdk.setDoc(docRef, JSON.parse(JSON.stringify(sessionDoc)), { merge: true });
        }
        syncState = "online";
      } catch {
        syncState = "offline";
      }
      updateBadgeOnly();
    }, immediate ? 20 : 250);
  };

  const recomputeBestFromIpadTrials = (athObj, fDef) => {
    const arr = athObj.scalarTrials?.[fDef.key] || [];
    const nums = arr.map((v) => (v === "" || v === null ? NaN : Number(String(v).replace(",", ".")))).filter((n) => Number.isFinite(n) && n > 0);
    athObj.metrics = athObj.metrics || {};
    athObj.metrics[fDef.key] = !nums.length ? "" : (fDef.dir === "lower" ? Math.min(...nums) : Math.max(...nums));
    return athObj.metrics[fDef.key];
  };

  let localResultPickedAthId = null;
  let lastHostActiveAthId = null;

  const renderIpadUi = () => {
    if (!sessionDoc) {
      root.innerHTML = `<div class="card"><div class="card-body" style="text-align:center;padding:28px;"><h2>🔒 Sessionen er lukket eller udløbet</h2><p class="help-text">Forbindelsen er lukket af testlederen, eller de 4 timer er udløbet. Dine indtastninger er gemt i iPad'ens lokale backup.</p></div></div>`;
      return;
    }

    if (sessionDoc.sessionKind === "force_result_board") {
      if (sessionDoc.activeAthleteId && sessionDoc.activeAthleteId !== lastHostActiveAthId) {
        lastHostActiveAthId = sessionDoc.activeAthleteId;
        localResultPickedAthId = sessionDoc.activeAthleteId;
      }
      renderResultBoardOnIpad({
        root,
        sessionDoc,
        wakeOn,
        queuePatch,
        localPickedAthId: localResultPickedAthId,
        onPickLocalAthlete: (id) => {
          localResultPickedAthId = id;
          lastHostActiveAthId = id;
          renderIpadUi();
        }
      });
      return;
    }

    const stations = sessionDoc.stations || [];
    if (!localStationId || !stations.some((s) => s.id === localStationId)) {
      localStationId = sessionDoc.initialStationId || stations[0]?.id || "__bio";
    }
    const curStation = stations.find((s) => s.id === localStationId) || stations[0];
    const order = sessionDoc.athleteOrder || Object.keys(sessionDoc.athletesMap || {});
    const roster = order.map((id) => sessionDoc.athletesMap?.[id]).filter(Boolean);

    if (!selectedAthId || !roster.some((r) => r.athleteId === selectedAthId)) {
      selectedAthId = roster[0]?.athleteId || null;
    }
    const selectedIdx = Math.max(0, roster.findIndex((r) => r.athleteId === selectedAthId));
    const curAth = roster[selectedIdx] || null;
    const isLocked = sessionDoc.status === "locked";
    const fields = curStation?.fields || [];

    const isAthDoneForStation = (r, st) => {
      if (st?.isBioStation) return r.weightKg !== "" && r.weightKg !== null && r.weightKg !== undefined;
      const fList = st?.fields || [];
      return fList.some((f) => r.metrics?.[f.key] !== "" && r.metrics?.[f.key] !== null && r.metrics?.[f.key] !== undefined);
    };
    const isAthDoneOnStation = (r) => isAthDoneForStation(r, curStation);
    const doneCount = roster.filter(isAthDoneOnStation).length;
    const stationGuide = IPAD_TEST_GUIDES[curStation?.id] || null;
    const stationInfoText = stationGuide?.cue || curStation?.subtitle || "";
    const stationTrialsHint = stationGuide?.trials || (curStation?.multiTrialScalar || curStation?.coupledRunTrials ? "Flere forsøg · bedste tæller" : "");

    root.innerHTML = `
      <div class="ipad-unified-bar mb-10">
        <div class="ipad-unified-left">
          <span id="ipadLiveSyncPill" class="ipad-sync-icon-badge st-online"><span class="sync-dot"></span><span>Synkroniseret</span></span>
          <strong style="font-size:15px;">${esc(sessionDoc.title || "Testrunde")}</strong>
          <span class="ipad-date-badge">📅 ${esc(sessionDoc.roundDate)}</span>
          <span class="ipad-proto-pill">${doneCount}/${roster.length} klar på stationen</span>
        </div>
        <div class="ipad-unified-right">
          <span class="ipad-wakelock-pill ${wakeOn ? "is-on" : ""}" title="Skærm holdes vågen">☀</span>
          ${!isLocked ? `<button type="button" id="ipadLockFinishBtn" class="btn btn-danger btn-sm">🔒 Afslut &amp; Lås</button>` : `<span class="badge badge-error">🔒 Låst</span>`}
        </div>
      </div>

      <!-- Prominent Station Tabs Bar on iPad (matching main app sub-nav aesthetic!) -->
      <div class="ipad-station-tabs-bar">
        ${stations.map((st, stIdx) => {
          const stDone = roster.filter((r) => isAthDoneForStation(r, st)).length;
          const isActive = st.id === curStation.id;
          return `
            <button type="button" class="ipad-station-tab ${isActive ? "active" : ""}" data-ipadstation="${esc(st.id)}">
              <span class="ist-num">${stIdx + 1}</span>
              <span class="ist-name">${esc(st.name)}</span>
              <span class="ist-cnt ${stDone === roster.length && roster.length > 0 ? "is-all-done" : ""}">${stDone}/${roster.length}</span>
            </button>
          `;
        }).join("")}
      </div>

      <div class="${roster.length > 1 ? "ipad-roster-grid" : "ipad-single-pane"}">
        ${roster.length > 1 ? `
          <div class="ipad-athlete-list">
            <div class="ipad-ath-list-head">
              <span>Deltagere (${roster.length})</span>
              <span class="mono">${doneCount}/${roster.length} klar</span>
            </div>
            <div class="ipad-ath-list-scroll">
              ${roster.map((r) => {
                const done = isAthDoneOnStation(r);
                let previewVal = done ? "✓" : "–";
                if (curStation?.isBioStation && r.weightKg) {
                  previewVal = `${r.weightKg} kg`;
                } else if (!curStation?.isBioStation) {
                  const pf = fields.find((f) => !f.hideOnReport) || fields[0];
                  if (pf && r.metrics?.[pf.key] !== "" && r.metrics?.[pf.key] !== undefined) {
                    previewVal = `${r.metrics[pf.key]} ${pf.unit || ""}`;
                  }
                }
                return `
                  <button type="button" class="ipad-ath-btn ${r.athleteId === selectedAthId ? "active" : ""} ${done ? "is-done" : ""}" data-athpick="${esc(r.athleteId)}">
                    <span class="ipad-ath-name">${esc(r.name)}</span>
                    <span class="mono ipad-ath-val">${esc(previewVal)}</span>
                  </button>
                `;
              }).join("")}
            </div>
          </div>
        ` : ""}

        ${curAth ? `
          <div class="ipad-main-pane">
            <div class="card ipad-main-card">
              <div class="card-header">
                <div>
                  <h2 style="font-size:19px;">${esc(curAth.name)} <span class="help-text">(${esc(curAth.sex)}${curAth.weightKg ? ` · ${esc(curAth.weightKg)} kg` : ""})</span></h2>
                  <div class="ipad-station-head-meta">
                    <strong>${esc(curStation.fullName || curStation.name)}</strong>
                    ${curStation.surfaceBadge ? `<span class="surface-pill sf-${esc(curStation.surfaceType || "custom")} is-inline-pill">${esc(curStation.surfaceBadge)}</span>` : ""}
                    ${stationTrialsHint ? `<span class="ipad-trials-hint-pill">${esc(stationTrialsHint)}</span>` : ""}
                  </div>
                </div>
                ${roster.length > 1 ? `
                  <div class="btn-group">
                    <button type="button" id="ipadPrevAthBtn" class="btn btn-secondary btn-sm" ${selectedIdx === 0 ? "disabled" : ""}>← Forrige</button>
                    <button type="button" id="ipadNextAthBtn" class="btn btn-primary btn-sm" ${selectedIdx >= roster.length - 1 ? "disabled" : ""}>Næste →</button>
                  </div>
                ` : ""}
              </div>

              ${stationInfoText ? `
                <div class="ipad-test-guide-strip">
                  <span class="itg-ico">ℹ️</span>
                  <span>${esc(stationInfoText)}</span>
                </div>
              ` : ""}

              <div class="card-body">
              <!-- STATION 1: VÆGT, HØJDE & SAMTYKKE (indtastes kun én gang for runden her!) -->
              ${curStation.isBioStation ? `
                <div class="flex-between mb-12" style="padding:10px 12px;background:${curAth.consentAccepted ? "#f0fdf4" : "#fffbeb"};border:1.5px solid ${curAth.consentAccepted ? "#86efac" : "#fcd34d"};border-radius:10px;">
                  <div>
                    <strong>Samtykke til lagring &amp; testfeedback</strong>
                    <div class="help-text">Udøveren accepterer registrering af testdata.</div>
                  </div>
                  <button type="button" id="ipadToggleConsentBtn" class="ipad-consent-state-btn ${curAth.consentAccepted ? "is-accepted" : "is-pending"}" ${isLocked ? "disabled" : ""}>
                    ${curAth.consentAccepted ? "✓ Samtykke givet" : "Klik for samtykke"}
                  </button>
                </div>

                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;">
                  <div class="form-field">
                    <label style="font-weight:800;font-size:13px;">Vægt (kg)</label>
                    <input type="number" step="0.1" inputmode="decimal" id="ipadWeightInp" class="ipad-input" value="${esc(curAth.weightKg)}" placeholder="f.eks. 62.5" ${isLocked ? "disabled" : ""}/>
                  </div>
                  <div class="form-field">
                    <label style="font-weight:800;font-size:13px;">Højde (cm)</label>
                    <input type="number" step="0.5" inputmode="decimal" id="ipadHeightInp" class="ipad-input" value="${esc(curAth.heightCm)}" placeholder="f.eks. 174" ${isLocked ? "disabled" : ""}/>
                  </div>
                  <div class="form-field">
                    <label style="font-weight:800;font-size:13px;">Fødselsdato</label>
                    <input type="date" id="ipadDobInp" class="ipad-input" value="${esc(curAth.dob)}" ${isLocked ? "disabled" : ""}/>
                  </div>
                </div>
              `

              /* STATION TYPE 2: YO-YO IR1 / IR2 (1 forsøg — Trin + Shuttles <-> Meter) */
              : curStation.isYoyoCard ? (() => {
                const yk = curStation.yoyoKind || "ir1";
                const lvK = `yoyo_${yk}_level`;
                const shK = `yoyo_${yk}_shuttle`;
                const mK = `yoyo_${yk}_m`;
                const mVal = Number(curAth.metrics?.[mK]) || 0;
                const vo2 = mVal > 0 ? (yk === "ir2" ? (mVal * 0.0136 + 45.3) : (mVal * 0.0084 + 36.4)).toFixed(1).replace(".", ",") : "–";
                return `
                  <div class="yoyo-dual-grid">
                    <div class="form-field">
                      <label style="font-weight:800;">Trin (Level)</label>
                      <input type="number" step="1" inputmode="numeric" id="ipadYoyoLvlInp" class="ipad-input" value="${esc(curAth.metrics?.[lvK] ?? "")}" placeholder="${yk === "ir2" ? "fx 21" : "fx 16"}" ${isLocked ? "disabled" : ""}/>
                    </div>
                    <div class="form-field">
                      <label style="font-weight:800;">Shuttles (1–8)</label>
                      <input type="number" step="1" inputmode="numeric" id="ipadYoyoShuInp" class="ipad-input" value="${esc(curAth.metrics?.[shK] ?? "")}" placeholder="fx 4" ${isLocked ? "disabled" : ""}/>
                    </div>
                    <div class="form-field">
                      <label style="font-weight:800;">Eller Antal meter (m)</label>
                      <input type="number" step="40" inputmode="numeric" id="ipadYoyoMetInp" class="ipad-input" value="${esc(curAth.metrics?.[mK] ?? "")}" placeholder="meter" ${isLocked ? "disabled" : ""}/>
                    </div>
                  </div>
                  <div class="derived-kpi-row mt-12">
                    <span class="derived-kpi-chip" style="font-size:13px;">Distance: <strong>${mVal || "–"} m</strong></span>
                    <span class="derived-kpi-chip" style="font-size:13px;">Kondital: <strong>${vo2} ml/kg/min</strong> (1 forsøg)</span>
                  </div>
                `;
              })()

              /* STATION TYPE 2B: COUPLED MULTI-GATE SPRINT (Løb #1, Løb #2 -> 5m | 10m | 20m/30m | km/t samlet pr. løb!) */
              : curStation.coupledRunTrials ? (() => {
                curAth.coupledTrials = curAth.coupledTrials || {};
                if (!Array.isArray(curAth.coupledTrials[curStation.id]) || !curAth.coupledTrials[curStation.id].length) {
                  const r1 = {}, r2 = {};
                  const hasEx = fields.some((f) => curAth.metrics?.[f.key] !== "" && curAth.metrics?.[f.key] !== undefined);
                  fields.forEach((f) => { r1[f.key] = hasEx ? (curAth.metrics?.[f.key] ?? "") : ""; r2[f.key] = ""; });
                  curAth.coupledTrials[curStation.id] = [r1, r2];
                }
                const runs = curAth.coupledTrials[curStation.id];
                const primK = curStation.primaryMetric || fields[fields.length - 1]?.key;
                let bestIdx = -1, bestTime = Infinity;
                runs.forEach((r, idx) => {
                  const t = Number(String(r?.[primK] ?? r?.sprint_10m ?? r?.sprint_5m ?? "").replace(",", "."));
                  if (Number.isFinite(t) && t > 0 && t < bestTime) { bestTime = t; bestIdx = idx; }
                });

                return `
                  <div style="display:flex;flex-direction:column;gap:12px;">
                    ${runs.map((rObj, rIdx) => {
                      const isBest = rIdx === bestIdx;
                      return `
                        <div style="background:${isBest ? "#f0fdf4" : "#f8fafc"};border:1.5px solid ${isBest ? "#16a34a" : "#cbd5e1"};border-radius:10px;padding:11px 13px;">
                          <div class="flex-between mb-8">
                            <strong style="font-size:14.5px;color:${isBest ? "#15803d" : "#0f1d2d"};">🏃 Løb #${rIdx + 1} ${isBest ? "★ Hurtigste løb" : ""}</strong>
                          </div>
                          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px;">
                            ${fields.map((f) => `
                              <div>
                                <label style="font-size:11px;font-weight:800;color:#475569;">${esc(f.label)}</label>
                                <input
                                  type="number"
                                  step="any"
                                  inputmode="decimal"
                                  class="ipad-input ipad-coupled-run-inp"
                                  data-stmod="${esc(curStation.id)}"
                                  data-ridx="${rIdx}"
                                  data-fkey="${esc(f.key)}"
                                  value="${esc(rObj?.[f.key] ?? "")}"
                                  placeholder="${esc(f.unit || "–")}"
                                  ${isLocked ? "disabled" : ""}
                                />
                              </div>
                            `).join("")}
                          </div>
                        </div>
                      `;
                    }).join("")}
                    ${!isLocked ? `<button type="button" class="btn btn-secondary" id="ipadAddCoupledRunBtn">+ Tilføj ekstra løb</button>` : ""}
                  </div>
                `;
              })()

              /* STATION TYPE 3: SPRINGMÅTTE, JUMP & REACH, AGILITY, IMTP (Flere forsøg -> ★ Bedst!) */
              : `
                <div style="display:flex;flex-direction:column;gap:14px;">
                  ${fields.map((f) => {
                    if (!curStation.multiTrialScalar) {
                      return `
                        <div class="form-field">
                          <label style="font-size:13.5px;font-weight:800;">${esc(f.label)}</label>
                          <input type="number" step="any" inputmode="decimal" class="ipad-input ipad-single-metric-inp" data-fkey="${esc(f.key)}" value="${esc(curAth.metrics?.[f.key] ?? "")}" placeholder="${esc(f.unit || "værdi")}" ${isLocked ? "disabled" : ""}/>
                        </div>
                      `;
                    }
                    curAth.scalarTrials = curAth.scalarTrials || {};
                    if (!Array.isArray(curAth.scalarTrials[f.key]) || !curAth.scalarTrials[f.key].length) {
                      const existingV = curAth.metrics?.[f.key];
                      curAth.scalarTrials[f.key] = existingV !== "" && existingV !== undefined ? [existingV, "", ""] : ["", "", ""];
                    }
                    const arr = curAth.scalarTrials[f.key];
                    const bestV = curAth.metrics?.[f.key];
                    return `
                      <div style="background:#f8fafc;border:1.5px solid #cbd5e1;border-radius:10px;padding:11px 13px;">
                        <div class="flex-between mb-8">
                          <strong style="font-size:14px;color:#0f1d2d;">${esc(f.label)}</strong>
                          ${bestV !== "" && bestV !== undefined ? `<span class="scalar-best-badge" style="font-size:13px;padding:3px 10px;">★ Bedst: ${esc(bestV)} ${esc(f.unit || "")}</span>` : `<span class="help-text">Tast 1, 2 eller flere forsøg</span>`}
                        </div>
                        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px;align-items:end;">
                          ${arr.map((tv, tidx) => {
                            const isBest = bestV !== "" && bestV !== undefined && Number(tv) === Number(bestV);
                            return `
                              <div>
                                <label style="font-size:11px;font-weight:800;color:${isBest ? "#15803d" : "#64748b"};">FORSØG #${tidx + 1} ${isBest ? "★" : ""}</label>
                                <input
                                  type="number"
                                  step="any"
                                  inputmode="decimal"
                                  class="ipad-input ipad-multi-trial-inp"
                                  style="${isBest ? "border-color:#16a34a;background:#f0fdf4;" : ""}"
                                  data-fkey="${esc(f.key)}"
                                  data-tidx="${tidx}"
                                  value="${esc(tv ?? "")}"
                                  placeholder="${esc(f.unit || "–")}"
                                  ${isLocked ? "disabled" : ""}
                                />
                              </div>
                            `;
                          }).join("")}
                          ${!isLocked ? `<button type="button" class="btn btn-secondary ipad-add-trial-btn" data-fkey="${esc(f.key)}" style="height:38px;">+ Forsøg</button>` : ""}
                        </div>
                      </div>
                    `;
                  }).join("")}
                </div>
              `}
              </div>
            </div>
          </div>
        ` : ""}
      </div>
    `;

    root.querySelectorAll("[data-ipadstation]").forEach((btn) => {
      btn.onclick = () => {
        localStationId = btn.dataset.ipadstation;
        renderIpadUi();
      };
    });

    root.querySelectorAll("[data-athpick]").forEach((btn) => {
      btn.onclick = () => { selectedAthId = btn.dataset.athpick; renderIpadUi(); };
    });

    const prevB = root.querySelector("#ipadPrevAthBtn");
    if (prevB) prevB.onclick = () => { selectedAthId = roster[Math.max(0, selectedIdx - 1)]?.athleteId; renderIpadUi(); };
    const nextB = root.querySelector("#ipadNextAthBtn");
    if (nextB) nextB.onclick = () => { selectedAthId = roster[Math.min(roster.length - 1, selectedIdx + 1)]?.athleteId; renderIpadUi(); };

    const aid = curAth?.athleteId;
    const consentBtn = root.querySelector("#ipadToggleConsentBtn");
    if (consentBtn && curAth) {
      consentBtn.onclick = () => {
        curAth.consentAccepted = !curAth.consentAccepted;
        queuePatch(`athletesMap.${aid}.consentAccepted`, curAth.consentAccepted, true);
        renderIpadUi();
      };
    }
    const wInp = root.querySelector("#ipadWeightInp");
    if (wInp && curAth) {
      wInp.onchange = () => {
        curAth.weightKg = wInp.value;
        queuePatch(`athletesMap.${aid}.weightKg`, wInp.value, true);
        renderIpadUi();
      };
    }
    const hInp = root.querySelector("#ipadHeightInp");
    if (hInp && curAth) {
      hInp.onchange = () => {
        curAth.heightCm = hInp.value;
        queuePatch(`athletesMap.${aid}.heightCm`, hInp.value, true);
      };
    }
    const dInp = root.querySelector("#ipadDobInp");
    if (dInp && curAth) {
      dInp.onchange = () => {
        curAth.dob = dInp.value;
        queuePatch(`athletesMap.${aid}.dob`, dInp.value, true);
      };
    }

    const yLvl = root.querySelector("#ipadYoyoLvlInp");
    const yShu = root.querySelector("#ipadYoyoShuInp");
    const yMet = root.querySelector("#ipadYoyoMetInp");
    if (yLvl && yShu && yMet && curAth) {
      const yk = curStation.yoyoKind || "ir1";
      const onLsChange = () => {
        curAth.metrics = curAth.metrics || {};
        const lv = yLvl.value === "" ? null : Number(yLvl.value);
        const sh = yShu.value === "" ? 1 : Number(yShu.value);
        curAth.metrics[`yoyo_${yk}_level`] = yLvl.value;
        curAth.metrics[`yoyo_${yk}_shuttle`] = yShu.value;
        const m = lv ? (yoyoLevelShuttleToMeters(yk, lv, sh) ?? "") : "";
        curAth.metrics[`yoyo_${yk}_m`] = m;
        queuePatch(`athletesMap.${aid}.metrics.yoyo_${yk}_level`, yLvl.value);
        queuePatch(`athletesMap.${aid}.metrics.yoyo_${yk}_shuttle`, yShu.value);
        queuePatch(`athletesMap.${aid}.metrics.yoyo_${yk}_m`, m, true);
        renderIpadUi();
      };
      yLvl.onchange = onLsChange;
      yShu.onchange = onLsChange;
      yMet.onchange = () => {
        curAth.metrics = curAth.metrics || {};
        const m = yMet.value === "" ? null : Number(yMet.value);
        curAth.metrics[`yoyo_${yk}_m`] = yMet.value;
        queuePatch(`athletesMap.${aid}.metrics.yoyo_${yk}_m`, yMet.value);
        if (m && m > 0) {
          const ls = yoyoMetersToLevelShuttle(yk, m);
          if (ls) {
            curAth.metrics[`yoyo_${yk}_level`] = ls.level;
            curAth.metrics[`yoyo_${yk}_shuttle`] = ls.shuttle;
            queuePatch(`athletesMap.${aid}.metrics.yoyo_${yk}_level`, ls.level);
            queuePatch(`athletesMap.${aid}.metrics.yoyo_${yk}_shuttle`, ls.shuttle, true);
          }
        }
        renderIpadUi();
      };
    }

    root.querySelectorAll(".ipad-coupled-run-inp").forEach((inp) => {
      inp.onchange = () => {
        const mId = inp.dataset.stmod;
        const rIdx = Number(inp.dataset.ridx) || 0;
        const fk = inp.dataset.fkey;
        curAth.coupledTrials[mId][rIdx][fk] = inp.value;

        // Recompute best whole run onto curAth.metrics
        const runs = curAth.coupledTrials[mId];
        const primK = curStation.primaryMetric || fields[0]?.key;
        let bestRun = null, bestT = Infinity;
        for (const r of runs) {
          const v = Number(String(r?.[primK] ?? r?.sprint_10m ?? r?.sprint_5m ?? "").replace(",", "."));
          if (Number.isFinite(v) && v > 0 && v < bestT) { bestT = v; bestRun = r; }
        }
        curAth.metrics = curAth.metrics || {};
        fields.forEach((f) => {
          const chosen = bestRun?.[f.key] ?? "";
          curAth.metrics[f.key] = chosen;
          queuePatch(`athletesMap.${aid}.metrics.${f.key}`, chosen);
        });
        queuePatch(`athletesMap.${aid}.coupledTrials.${mId}`, runs, true);
        renderIpadUi();
      };
    });

    const addCoupBtn = root.querySelector("#ipadAddCoupledRunBtn");
    if (addCoupBtn) {
      addCoupBtn.onclick = () => {
        curAth.coupledTrials[curStation.id].push({});
        renderIpadUi();
      };
    }

    root.querySelectorAll(".ipad-multi-trial-inp").forEach((inp) => {
      inp.onchange = () => {
        const fk = inp.dataset.fkey;
        const tidx = Number(inp.dataset.tidx) || 0;
        const fDef = fields.find((x) => x.key === fk) || { key: fk, dir: "higher" };
        curAth.scalarTrials[fk][tidx] = inp.value;
        const bestVal = recomputeBestFromIpadTrials(curAth, fDef);
        queuePatch(`athletesMap.${aid}.scalarTrials.${fk}`, curAth.scalarTrials[fk]);
        queuePatch(`athletesMap.${aid}.metrics.${fk}`, bestVal, true);
        renderIpadUi();
      };
    });

    root.querySelectorAll(".ipad-add-trial-btn").forEach((btn) => {
      btn.onclick = () => {
        const fk = btn.dataset.fkey;
        curAth.scalarTrials[fk] = curAth.scalarTrials[fk] || ["", ""];
        curAth.scalarTrials[fk].push("");
        renderIpadUi();
      };
    });

    root.querySelectorAll(".ipad-single-metric-inp").forEach((inp) => {
      inp.onchange = () => {
        const fk = inp.dataset.fkey;
        curAth.metrics = curAth.metrics || {};
        curAth.metrics[fk] = inp.value;
        queuePatch(`athletesMap.${aid}.metrics.${fk}`, inp.value, true);
      };
    });

    const lockBtn = root.querySelector("#ipadLockFinishBtn");
    if (lockBtn) {
      lockBtn.onclick = async () => {
        if (!confirm("Vil du afslutte og låse iPad-indtastningen? Data er sendt til hovedcomputeren.")) return;
        sessionDoc.status = "locked";
        queuePatch("status", "locked", true);
        renderIpadUi();
      };
    }
  };

  sdk.onSnapshot(docRef, (snap) => {
    if (!snap.exists()) { sessionDoc = null; renderIpadUi(); return; }
    const incoming = snap.data();
    sessionDoc = incoming;
    // Only re-render automatically if user isn't actively typing inside a number field on this iPad!
    if (!document.activeElement || document.activeElement.tagName !== "INPUT") {
      renderIpadUi();
    }
  });

  return true;
}
