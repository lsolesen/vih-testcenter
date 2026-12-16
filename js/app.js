// js/app.js — Hovedcontroller til Kraft & Test-Lab (PWA, Local-First + Multi-Window Sync, Firestore force_workspaces & iPad QR)
import {
  STORAGE_KEY,
  APP_ID,
  APP_NAME,
  SCHEMA_VERSION,
  stampBackupEnvelope,
  validateIncomingBackupJson,
  summarizeBackupJson,
  STATIC_DEFAULT_LOGO_CANDIDATES,
  loadState,
  CURRENT_TAB_INSTANCE_ID,
  readStateFromIndexedDb,
  readTargetedSyncFromIndexedDb,
  onSameOriginTabSync,
  clearIndexedDbState,
  hydrateStateFromIndexedDb,
  saveState,
  flushSaveStateNow,
  ensureLabSettings,
  buildSeedAthletes,
  createNewTestSession,
  getAllTestModules,
  getDisciplineById,
  getStandardModulesForAthlete,
  inferTeamCategoryFromName,
  teamCategoryToDefaultAthleteCategory,
  parseAthleteTags,
  recomputeTestSessionMetrics,
  evaluateAthleteQcAnomalies,
  mergeSingleRemoteAthleteIntoLocal,
  mergeRemoteLabSettingsIntoLocal,
  upsertPlannedRoundOnTeam,
  syncTeamPlannedRoundsForAllTags,
  uid
} from "./storage.js?v=70";
import { installGlobalFocusGuard } from "./focus-guard.js?v=70";
import {
  loadCloudConfig,
  saveCloudConfig,
  getCloudState,
  isBrowserOffline,
  getPendingCloudCount,
  isAthleteDirtyInCloudQueue,
  isMetaDirtyInCloudQueue,
  getCloudSizeWarnings,
  onCloudSizeWarning,
  onCloudStatusChange,
  parseFirebaseConfigInput,
  initCloudSync,
  pingCloudNow,
  pushFullStateToCloud,
  queueCloudSync,
  deleteAthleteFromCloud,
  unmarkAthleteDeleted,
  signInWithGoogle,
  signOutFromGoogle
} from "./cloud-sync.js?v=70";
import {
  isIpadHelperMode,
  initIpadHelperMode,
  openHostIpadQrModal,
  cleanupExpiredLiveCaptures,
  buildFirestoreSecurityRulesSnippet
} from "./ipad-helper.js?v=70";

import { renderDataView } from "./views/data-view.js?v=70";
import { renderAnalysisView, setAnalysisFocusModule } from "./views/analysis-view.js?v=70";
import { renderProfileView } from "./views/profile-view.js?v=70";
import { renderOverviewReportView } from "./views/overview-report-view.js?v=70";
import { renderTeamsFloorView, openTeamsMergeForTeam, openTeamImportDrawer } from "./views/teams-floor-view.js?v=70";
import { mergeAthletesInState } from "./ezejump-importer.js?v=70";
import { renderLabAnalyticsView, setLabPageMode } from "./views/lab-analytics-view.js?v=70";
import { renderTestsHubView, setTestsHubActiveTeam } from "./views/tests-hub-view.js?v=70";
import { renderUsersView, setUsersViewTeamFilter, clearUsersFromTeamsFlag } from "./views/users-view.js?v=70";
import { initAccuPowerBridge } from "./accupower-bridge.js?v=70";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const NAV_PERSIST_KEY = "force_active_nav_v1";
const RECENT_ATHLETES_KEY = "force_recent_athletes_v1";

function readRecentViewedMap() {
  try {
    const raw = localStorage.getItem(RECENT_ATHLETES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function touchRecentViewedAthlete(athId) {
  if (!athId) return;
  try {
    const map = readRecentViewedMap();
    map[String(athId)] = Date.now();
    const entries = Object.entries(map)
      .sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))
      .slice(0, 60);
    localStorage.setItem(RECENT_ATHLETES_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

function getAthleteRecencyScore(ath, recentMap = {}) {
  if (!ath) return 0;
  const viewedAt = Number(recentMap[String(ath.id)]) || 0;
  const athUpd = Number(ath.updatedAt) || 0;
  let latestTestMs = 0;
  for (const t of ath.tests || []) {
    const tUpd = Number(t?.updatedAt) || 0;
    if (tUpd > latestTestMs) latestTestMs = tUpd;
    if (t?.date) {
      const dMs = Date.parse(t.date);
      if (Number.isFinite(dMs) && dMs > latestTestMs) latestTestMs = dMs;
    }
  }
  return Math.max(viewedAt, athUpd, latestTestMs);
}
function readPersistedNav() {
  try {
    const raw = sessionStorage.getItem(NAV_PERSIST_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return p && typeof p === "object" ? p : null;
  } catch { return null; }
}
function writePersistedNav(hub, sub) {
  try {
    sessionStorage.setItem(NAV_PERSIST_KEY, JSON.stringify({ hub: hub || null, sub: sub || "data" }));
  } catch {}
}

const savedNav = readPersistedNav();
let state = loadState();
let activeHubPage = savedNav ? (savedNav.hub ?? null) : null; // null | 'teams' | 'lab' | 'qc' | 'tests' | 'users'
let activeSubTab = savedNav ? (savedNav.sub || "data") : "data"; // 'data' | 'analysis' | 'profile' | 'overview'
let editingAthleteId = null;
let navStack = []; // [{ hub, sub, athId, tstId }]
let isHandlingPopState = false;

function currentNavSnap() {
  return {
    hub: activeHubPage,
    sub: activeSubTab,
    athId: state.activeAthleteId,
    tstId: state.activeTestId
  };
}

function sameNavSnap(a, b) {
  if (!a || !b) return false;
  return a.hub === b.hub && a.sub === b.sub && a.athId === b.athId && a.tstId === b.tstId;
}

function navigateTo({ hub = activeHubPage, sub = activeSubTab, athId = state.activeAthleteId, tstId = state.activeTestId } = {}) {
  const prev = currentNavSnap();
  const next = { hub, sub, athId, tstId };
  if (sameNavSnap(prev, next)) {
    renderApp();
    return;
  }
  navStack.push(prev);
  if (navStack.length > 40) navStack.shift();
  activeHubPage = hub;
  activeSubTab = sub;
  writePersistedNav(activeHubPage, activeSubTab);
  if (athId !== undefined) {
    state.activeAthleteId = athId;
    if (athId) touchRecentViewedAthlete(athId);
  }
  if (tstId !== undefined) state.activeTestId = tstId;
  if (!isHandlingPopState && typeof history !== "undefined" && !isIpadHelperMode()) {
    try { history.pushState(next, ""); } catch {}
  }
  renderApp();
}

function goBackInApp() {
  // Close any open modal / live arena first
  const fpArena = document.getElementById("fpLiveArenaBackdrop");
  if (fpArena && !fpArena.classList.contains("hidden")) {
    fpArena.classList.add("hidden");
    return;
  }
  const openModal = Array.from(document.querySelectorAll(".modal-backdrop:not(.hidden)"))[0];
  if (openModal) {
    openModal.classList.add("hidden");
    return;
  }
  if (navStack.length > 0) {
    const target = navStack.pop();
    activeHubPage = target.hub;
    activeSubTab = target.sub || "data";
    writePersistedNav(activeHubPage, activeSubTab);
    if (target.athId) state.activeAthleteId = target.athId;
    if (target.tstId) state.activeTestId = target.tstId;
    renderApp();
  } else if (activeHubPage) {
    activeHubPage = null;
    writePersistedNav(activeHubPage, activeSubTab);
    renderApp();
  }
}

function getVisibleAthletes() {
  return (state.athletes || []).filter((a) => {
    if (a.profile?.archived) return false;
    if (!state.labSettings?.showExamples && a.profile?.category === "Eksempel") return false;
    return true;
  });
}

function getActiveAthlete() {
  const vis = getVisibleAthletes();
  let ath = (state.athletes || []).find((a) => a.id === state.activeAthleteId);
  if (!ath || ath.profile?.archived || (!state.labSettings?.showExamples && ath.profile?.category === "Eksempel")) {
    ath = vis[0] || state.athletes?.[0] || null;
    state.activeAthleteId = ath?.id || null;
  }
  return ath;
}

function getActiveTest(athlete) {
  if (!athlete) return null;
  const tests = athlete.tests || [];
  let tst = tests.find((t) => t.id === state.activeTestId);
  if (!tst) {
    tst = tests[tests.length - 1] || null;
    state.activeTestId = tst?.id || null;
  }
  return tst;
}

function persistAndSync({ athlete = null, athletes = [], deletedAthleteIds = [], syncMeta = false, rerender = true } = {}) {
  const list = [...athletes];
  if (athlete) list.push(athlete);
  const delIds = Array.isArray(deletedAthleteIds) ? deletedAthleteIds : [];
  saveState(state, {
    athlete,
    athletes,
    deletedAthleteIds: delIds,
    metaOnly: list.length === 0 && delIds.length === 0
  });
  if (list.length || syncMeta) {
    queueCloudSync({ athletes: list, syncMeta, state });
  }
  if (rerender) renderApp();
}

let _lastDatalistSig = "";
function updateDatalists() {
  const sig = [
    (state.labSettings?.knownTesters || []).join("|"),
    (state.labSettings?.knownEquipmentByCat?.force_plate || []).join("|"),
    (state.labSettings?.knownEquipmentByCat?.timing || []).join("|"),
    (state.labSettings?.knownGroups || []).join("|")
  ].join("::");
  if (sig === _lastDatalistSig) return;
  _lastDatalistSig = sig;
  const fill = (id, arr) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = (arr || []).map((v) => `<option value="${esc(v)}"></option>`).join("");
  };
  fill("knownTestersList", state.labSettings?.knownTesters);
  fill("knownMachinesList", state.labSettings?.knownEquipmentByCat?.force_plate);
  fill("knownMetersList", state.labSettings?.knownEquipmentByCat?.timing);
  fill("knownGroupsList", state.labSettings?.knownGroups);
}

function renderTopbar(athlete) {
  const shell = document.getElementById("appShell");
  const hubTitleBox = document.getElementById("topbarHubTitleBox");
  const searchBox = document.getElementById("athleteSearchBox");
  const editBtn = document.getElementById("editActiveAthleteBtn");
  const metaBox = document.getElementById("athleteHeaderMeta");
  const searchInp = document.getElementById("athleteSearchInput");

  const isHub = Boolean(activeHubPage);
  shell.classList.toggle("is-sticky-hub-mode", isHub);

  // Highlight active topbar navigation button clearly!
  const navMap = {
    tests: "openTestsHubBtn",
    teams: "openTeamsFloorBtn",
    users: "openUsersPageBtn",
    lab: "openLabPageBtn",
    qc: "openEquipQcPageBtn"
  };
  for (const [pageKey, btnId] of Object.entries(navMap)) {
    const btnEl = document.getElementById(btnId);
    if (btnEl) btnEl.classList.toggle("is-active-nav", activeHubPage === pageKey);
  }
  const homeBrandEl = document.getElementById("brandHomeBtn");
  if (homeBrandEl) homeBrandEl.classList.toggle("is-home-active", !isHub);

  hubTitleBox.classList.toggle("hidden", !isHub);
  searchBox.classList.toggle("hidden", isHub);
  editBtn.classList.toggle("hidden", isHub || !athlete);
  metaBox.classList.toggle("hidden", isHub);

  if (isHub) {
    const titles = {
      tests: "📋 Tests (Testrunder & Stationer)",
      teams: "🏟️ Hold & Standardpakker",
      users: "👤 Udøvere",
      lab: "📊 Analyse",
      qc: "🔬 Udstyr"
    };
    hubTitleBox.innerHTML = `
      <span class="tht-name">${titles[activeHubPage] || ""}</span>
      ${activeHubPage === "users" ? `<button type="button" id="topbarNewUserBtn" class="btn btn-primary btn-xs tht-new-user-btn">+ Ny udøver</button>` : ""}
      ${activeHubPage === "teams" ? `<button type="button" id="topbarNewTeamBtn" class="btn btn-primary btn-xs tht-new-user-btn">+ Nyt hold</button>` : ""}
      ${activeHubPage === "tests" ? `<button type="button" id="topbarNewRoundBtn" class="btn btn-primary btn-xs tht-new-user-btn">+ Ny runde</button>` : ""}
    `;
    const nuBtn = document.getElementById("topbarNewUserBtn");
    if (nuBtn) nuBtn.onclick = () => openUserFormModal(null);
    const ntBtn = document.getElementById("topbarNewTeamBtn");
    if (ntBtn) ntBtn.onclick = () => {
      const target = document.getElementById("toggleNewTeamDrawerBtn");
      if (target) target.click();
    };
    const nrBtn = document.getElementById("topbarNewRoundBtn");
    if (nrBtn) nrBtn.onclick = () => {
      const target = document.getElementById("thOpenNewRoundBtn");
      if (target) target.click();
    };
  } else if (athlete) {
    if (document.activeElement !== searchInp) {
      searchInp.value = athlete.profile?.name || "";
    }
    const tags = parseAthleteTags(athlete.profile);
    metaBox.innerHTML = tags.length
      ? tags.map((tg) => `<span class="badge badge-tag-pill">${esc(tg)}</span>`).join("")
      : "";
  }
}

function renderTestTabs(athlete, activeTest) {
  const tabBar = document.getElementById("testTabBar");
  const subNav = document.getElementById("subNavBar");
  const wsMain = document.getElementById("workspaceMain");

  const hideWs = Boolean(activeHubPage);
  tabBar.classList.toggle("hidden", hideWs);
  subNav.classList.toggle("hidden", hideWs);
  wsMain.classList.toggle("hidden", hideWs);

  document.getElementById("teamsFloorPageSection").classList.toggle("hidden", activeHubPage !== "teams");
  document.getElementById("labPageSection").classList.toggle("hidden", activeHubPage !== "lab" && activeHubPage !== "qc");
  document.getElementById("testsHubPageSection").classList.toggle("hidden", activeHubPage !== "tests");
  document.getElementById("usersPageSection").classList.toggle("hidden", activeHubPage !== "users");

  if (hideWs || !athlete) return;

  const listEl = document.getElementById("testTabsList");
  const tests = athlete.tests || [];
  const qcMap = new Map(evaluateAthleteQcAnomalies(athlete, state.labSettings).map((item) => [item.test.id, item]));
  listEl.innerHTML = tests.map((t) => {
    const qcItem = !t.invalidTest ? qcMap.get(t.id) : null;
    const qcOpen = qcItem && !t.qcApproved;
    const qcTip = qcOpen ? qcItem.flags.map((f) => f.text).join(" | ") : (qcItem && t.qcApproved ? "QC-advarsel gennemset & godkendt" : "");
    const qcBadgeHtml = qcOpen
      ? `<span title="${esc(qcTip)}" style="margin-left:4px;font-size:10.5px;">${qcItem.hasCritical ? "🔴" : "🟡"}</span>`
      : "";
    return `
      <div class="tab-pill ${t.id === activeTest?.id ? "active" : ""} ${t.invalidTest ? "is-invalid-test" : ""}" data-tabtid="${esc(t.id)}" ${qcTip ? `title="${esc(qcTip)}"` : ""}>
        <span class="pill-select">${esc(t.name)}${t.roundLabel ? ` (${esc(t.roundLabel)})` : ""}${qcBadgeHtml}</span>
        <button type="button" class="pill-del" data-deltid="${esc(t.id)}" title="Flyt testrunde til papirkurv">×</button>
      </div>
    `;
  }).join("");

  listEl.querySelectorAll("[data-tabtid]").forEach((pill) => {
    pill.onclick = (e) => {
      if (e.target.closest("[data-deltid]")) return;
      state.activeTestId = pill.dataset.tabtid;
      saveState(state, { metaOnly: true });
      renderApp();
    };
  });

  listEl.querySelectorAll("[data-deltid]").forEach((del) => {
    del.onclick = (e) => {
      e.stopPropagation();
      const tid = del.dataset.deltid;
      const idx = athlete.tests.findIndex((x) => x.id === tid);
      if (idx === -1) return;
      const tst = athlete.tests[idx];
      if (!confirm(`Flyt "${tst.name}" til papirkurven?`)) return;
      athlete.tests.splice(idx, 1);
      state.trash.tests.unshift({
        trashId: uid("tr_tst"),
        deletedAt: Date.now(),
        athleteId: athlete.id,
        athleteName: athlete.profile?.name || "Udøver",
        test: tst
      });
      if (!state.deletedIds.tests.includes(tid)) state.deletedIds.tests.push(tid);
      state.activeTestId = athlete.tests[athlete.tests.length - 1]?.id || null;
      athlete.updatedAt = Date.now();
      persistAndSync({ athlete, syncMeta: true, rerender: true });
    };
  });

  const cmpBtn = document.getElementById("compareModeTabBtn");
  cmpBtn.classList.toggle("hidden", tests.length < 2);
  cmpBtn.classList.toggle("active", activeSubTab === "overview");
  cmpBtn.textContent = `📄 Sammenlign alle ${tests.length} runder`;
  cmpBtn.onclick = () => {
    activeSubTab = "overview";
    renderApp();
  };

  const activeQc = activeTest && !activeTest.invalidTest && !activeTest.qcApproved ? qcMap.get(activeTest.id) : null;
  const curveModSet = new Set(["imtp", "cmj_force", "dj_force", "sj_force", "abalakov_force"]);
  const curveQcFlags = activeQc ? activeQc.flags.filter((f) => (f.modIds || []).some((id) => curveModSet.has(id))) : [];
  document.querySelectorAll("#subNavBar .sub-nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.subtab === activeSubTab);
    if (btn.dataset.subtab === "analysis") {
      const oldDot = btn.querySelector(".snav-qc-dot");
      if (oldDot) oldDot.remove();
      if (curveQcFlags.length) {
        const isCrit = curveQcFlags.some((f) => f.severity === "critical");
        const dot = document.createElement("span");
        dot.className = "snav-qc-dot";
        dot.style.cssText = "margin-left:4px;font-size:11px;";
        dot.textContent = isCrit ? "🔴" : "🟡";
        dot.title = curveQcFlags.map((f) => f.text).join(" | ");
        btn.appendChild(dot);
      }
    }
  });
  document.querySelectorAll("#workspaceMain .sub-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `subtab-${activeSubTab}`);
  });
}

export function renderApp() {
  syncTopbarBrandLogo();

  const athlete = getActiveAthlete();
  const activeTest = activeHubPage ? null : getActiveTest(athlete);

  renderTopbar(athlete);
  renderTestTabs(athlete, activeTest);
  if (!activeHubPage) {
    updateDatalists();
  }

  if (activeHubPage === "teams") {
    renderTeamsFloorView({
      container: document.getElementById("teamsFloorPageContent"),
      state,
      onMutate: (opts) => persistAndSync(opts),
      onMergeAthletes: (keepId, mergeId) => {
        const kept = mergeAthletesInState(state, keepId, mergeId);
        if (kept) {
          deleteAthleteFromCloud(mergeId, state);
          persistAndSync({ athlete: kept, deletedAthleteIds: [mergeId], syncMeta: true, rerender: true });
        }
      },
      onOpenTeamParticipants: (teamTag) => {
        setUsersViewTeamFilter(teamTag, true);
        navigateTo({ hub: "users" });
      },
      onJumpToTestsForTeam: (teamId) => {
        setTestsHubActiveTeam(teamId);
        navigateTo({ hub: "tests" });
      },
      onClosePage: () => goBackInApp()
    });
    return;
  }

  if (activeHubPage === "lab" || activeHubPage === "qc") {
    setLabPageMode(activeHubPage);
    renderLabAnalyticsView({
      container: document.getElementById("labPageContent"),
      state,
      onSelectAthleteTest: (athId, tstId) => {
        navigateTo({ hub: null, sub: "data", athId, tstId: tstId || state.activeTestId });
      },
      onToggleInvalidTest: (athId, tstId) => {
        const a = (state.athletes || []).find((x) => x.id === athId);
        const t = (a?.tests || []).find((x) => x.id === tstId);
        if (!a || !t) return;
        t.invalidTest = !t.invalidTest;
        if (t.invalidTest) t.qcApproved = false;
        t.updatedAt = Date.now();
        a.updatedAt = Date.now();
        persistAndSync({ athlete: a, rerender: true });
      },
      onToggleApproveQcTest: (athId, tstId) => {
        const a = (state.athletes || []).find((x) => x.id === athId);
        const t = (a?.tests || []).find((x) => x.id === tstId);
        if (!a || !t) return;
        t.qcApproved = !t.qcApproved;
        t.updatedAt = Date.now();
        a.updatedAt = Date.now();
        persistAndSync({ athlete: a, rerender: true });
      },
      onClosePage: () => goBackInApp()
    });
    return;
  }

  if (activeHubPage === "tests") {
    renderTestsHubView({
      container: document.getElementById("testsHubPageContent"),
      state,
      onSelectAthleteTest: (athId, tstId, tab = "data") => {
        navigateTo({ hub: null, sub: tab, athId, tstId: tstId || state.activeTestId });
      },
      onOpenRoundIpadQr: ({ team, roundName, roundDate, roundModuleIds, roundIpadModuleIds, initialStationId, jrVariantKey }) => {
        openHostIpadQrModal({
          mode: "round",
          state,
          team,
          roundName,
          roundDate,
          roundModuleIds,
          roundIpadModuleIds,
          initialStationId,
          jrVariantKey,
          onRemoteDataApplied: (changedAthletes) => persistAndSync({ athletes: changedAthletes, rerender: true })
        });
      },
      onJumpToTeamMerge: (teamId) => {
        openTeamsMergeForTeam(teamId);
        navigateTo({ hub: "teams" });
      },
      onJumpToTeamRosterImport: (teamId) => {
        openTeamImportDrawer(teamId, "roster");
        navigateTo({ hub: "teams" });
      },
      onOpenTrashModal: () => {
        refreshSettingsModalUi();
        const modal = document.getElementById("cloudSettingsModal");
        modal.querySelectorAll(".settings-tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.settab === "trash"));
        document.getElementById("settingsTabBackup").classList.add("hidden");
        document.getElementById("settingsTabBranding").classList.add("hidden");
        document.getElementById("settingsTabCloud").classList.add("hidden");
        document.getElementById("settingsTabTrash").classList.remove("hidden");
        renderTrashList();
        modal.classList.remove("hidden");
      },
      onMutate: (opts) => persistAndSync(opts),
      onClosePage: () => goBackInApp()
    });
    return;
  }

  if (activeHubPage === "users") {
    renderUsersView({
      container: document.getElementById("usersPageContent"),
      state,
      onSelectAthleteTest: (athId, tstId, tab = "data") => {
        navigateTo({ hub: null, sub: tab, athId, tstId: tstId || state.activeTestId });
      },
      onOpenEditAthleteModal: (athId) => openUserFormModal(athId),
      onCreateTestForAthlete: (athId) => {
        state.activeAthleteId = athId;
        activeHubPage = null;
        openNewTestModal();
      },
      onDeleteAthlete: (athId) => {
        const idx = (state.athletes || []).findIndex((a) => a.id === athId);
        if (idx === -1) return;
        const ath = state.athletes[idx];
        if (!confirm(`Flyt "${ath.profile?.name}" til papirkurven?`)) return;
        state.athletes.splice(idx, 1);
        state.trash.athletes.unshift({ trashId: uid("tr_ath"), deletedAt: Date.now(), athlete: ath });
        if (!state.deletedIds.athletes.includes(athId)) state.deletedIds.athletes.push(athId);
        deleteAthleteFromCloud(athId, state);
        persistAndSync({ deletedAthleteIds: [athId], syncMeta: true, rerender: true });
      },
      onBackToTeams: () => navigateTo({ hub: "teams" }),
      onJumpToTeamRosterImport: (teamId) => {
        openTeamImportDrawer(teamId, "roster");
        navigateTo({ hub: "teams" });
      },
      onMutate: (opts) => persistAndSync(opts),
      onClosePage: () => goBackInApp()
    });
    return;
  }

  // Render Active Athlete Workspace
  if (activeSubTab === "data") {
    renderDataView({
      container: document.getElementById("dataContent"),
      state,
      athlete,
      test: activeTest,
      onMutate: (opts) => persistAndSync(opts),
      onOpenIpadQr: (ath, tst) => {
        openHostIpadQrModal({
          mode: "athlete",
          state,
          athlete: ath,
          test: tst,
          onRemoteDataApplied: (changedAthletes) => persistAndSync({ athletes: changedAthletes, rerender: true })
        });
      },
      onJumpToAnalysis: (modId) => {
        setAnalysisFocusModule(modId);
        navigateTo({ hub: null, sub: "analysis" });
      }
    });
  } else if (activeSubTab === "analysis") {
    renderAnalysisView({
      container: document.getElementById("analysisContent"),
      state,
      athlete,
      test: activeTest,
      onMutate: (opts) => persistAndSync(opts)
    });
  } else if (activeSubTab === "profile") {
    renderProfileView({
      container: document.getElementById("profileContent"),
      state,
      athlete,
      test: activeTest
    });
  } else if (activeSubTab === "overview") {
    renderOverviewReportView({
      container: document.getElementById("overviewContent"),
      state,
      athlete
    });
  }
}

// ==================== TOPBAR DROPDOWN & MODALS ====================
function setupAthleteSearchDropdown() {
  const inp = document.getElementById("athleteSearchInput");
  const btn = document.getElementById("athleteDropdownToggleBtn");
  const menu = document.getElementById("athleteDropdownMenu");
  const MAX_RECENT_DD = 30;
  const MAX_SEARCH_DD = 50;

  const renderMenu = (query = "") => {
    const q = query.trim().toLowerCase();
    const allVis = getVisibleAthletes();
    const recentMap = readRecentViewedMap();

    let list = [];
    if (!q) {
      // Uden søgetekst: sortér efter senest åbnede / senest redigerede / nyeste testdato (med aktiv udøver øverst) og vis maks. 30
      list = [...allVis].sort((a, b) => {
        if (a.id === state.activeAthleteId) return -1;
        if (b.id === state.activeAthleteId) return 1;
        const diff = getAthleteRecencyScore(b, recentMap) - getAthleteRecencyScore(a, recentMap);
        if (diff !== 0) return diff;
        return String(a.profile?.name || "").localeCompare(String(b.profile?.name || ""), "da");
      });
    } else {
      // Ved søgning: søg på tværs af ALLE udøvere (navn + hold), prioritér navne der starter med søgeordet og derefter seneste
      const qTokens = q.split(/\s+/).filter(Boolean);
      list = allVis
        .filter((a) => {
          const hay = `${a.profile?.name || ""} ${a.profile?.groupTag || ""}`.toLowerCase();
          return qTokens.every((tok) => hay.includes(tok));
        })
        .sort((a, b) => {
          const aStarts = String(a.profile?.name || "").toLowerCase().startsWith(q) ? 1 : 0;
          const bStarts = String(b.profile?.name || "").toLowerCase().startsWith(q) ? 1 : 0;
          if (bStarts !== aStarts) return bStarts - aStarts;
          return getAthleteRecencyScore(b, recentMap) - getAthleteRecencyScore(a, recentMap);
        });
    }

    const cap = q ? MAX_SEARCH_DD : MAX_RECENT_DD;
    const shown = list.length > cap ? list.slice(0, cap) : list;

    let html = "";
    if (!q && shown.length > 0) {
      html += `<div class="help-text" style="padding:5px 10px;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.03em;background:#f8fafc;border-bottom:1px solid #e2e8f0;color:#64748b;">Seneste ${shown.length} udøvere${allVis.length > shown.length ? ` (af ${allVis.length}) — skriv for at søge` : ""}</div>`;
    }

    html += shown.map((a) => `
      <button type="button" class="athlete-dd-option ${a.id === state.activeAthleteId ? "active" : ""}" data-ddpick="${esc(a.id)}">
        <span>${esc(a.profile?.name)}</span>
        <span class="help-text" style="font-size:11px;">${esc(a.profile?.groupTag || "")}</span>
      </button>
    `).join("");

    if (!q && list.length > MAX_RECENT_DD) {
      html += `<div class="help-text" style="padding:6px 10px;font-size:11px;border-top:1px dashed #e2e8f0;">Viser de ${MAX_RECENT_DD} seneste af ${list.length} udøvere — skriv navn eller hold i feltet for at søge blandt alle.</div>`;
    } else if (q && list.length > MAX_SEARCH_DD) {
      html += `<div class="help-text" style="padding:6px 10px;font-size:11px;border-top:1px dashed #e2e8f0;">Viser ${MAX_SEARCH_DD} af ${list.length} matches — skriv lidt mere for at indsnævre...</div>`;
    }

    if (q && !list.some((a) => (a.profile?.name || "").toLowerCase() === q)) {
      html += `<button type="button" class="athlete-dd-option athlete-dd-create" id="quickCreateAthBtn">+ Opret ny udøver "${esc(query.trim())}"</button>`;
    }
    menu.innerHTML = html || `<div class="help-text" style="padding:8px;">Ingen udøvere fundet</div>`;
    menu.classList.remove("hidden");

    menu.querySelectorAll("[data-ddpick]").forEach((opt) => {
      opt.onclick = () => {
        const nextAthId = opt.dataset.ddpick;
        touchRecentViewedAthlete(nextAthId);
        const nextAth = (state.athletes || []).find((a) => a.id === nextAthId);
        const nextTstId = nextAth?.tests?.[nextAth.tests.length - 1]?.id || null;
        menu.classList.add("hidden");
        navigateTo({ hub: null, sub: activeSubTab, athId: nextAthId, tstId: nextTstId });
      };
    });

    const qc = menu.querySelector("#quickCreateAthBtn");
    if (qc) {
      qc.onclick = () => {
        menu.classList.add("hidden");
        openUserFormModal(null, query.trim());
      };
    }
  };

  inp.onfocus = () => { inp.select(); renderMenu(""); };
  inp.oninput = () => renderMenu(inp.value);
  btn.onclick = (e) => {
    e.stopPropagation();
    if (menu.classList.contains("hidden")) {
      inp.focus();
      inp.select();
      renderMenu("");
    } else {
      menu.classList.add("hidden");
    }
  };
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#athleteSearchBox")) menu.classList.add("hidden");
  });
}

function openUserFormModal(athId = null, prefillName = "") {
  editingAthleteId = athId;
  const modal = document.getElementById("userFormModal");
  const discSel = document.getElementById("ufDisciplineSelect");
  discSel.innerHTML = (state.labSettings?.disciplines || [])
    .map((d) => `<option value="${esc(d.id)}">${esc(d.emoji)} ${esc(d.name)}</option>`)
    .join("");

  const ath = athId ? (state.athletes || []).find((a) => a.id === athId) : null;
  document.getElementById("userFormModalTitle").textContent = ath ? "Redigér udøver" : "Opret ny udøver";
  document.getElementById("ufNameInput").value = ath ? (ath.profile?.name || "") : prefillName;
  document.getElementById("ufSexInput").value = ath?.profile?.sex || "Mand";
  document.getElementById("ufDobInput").value = ath?.profile?.dob || "";
  discSel.value = ath?.profile?.disciplineId || (state.labSettings?.disciplines?.[0]?.id || "fodbold");
  document.getElementById("ufCategorySelect").value = ath?.profile?.category || "";
  document.getElementById("ufGroupTagInput").value = ath?.profile?.groupTag || "";
  document.getElementById("ufEmailInput").value = ath?.profile?.email || "";
  document.getElementById("ufConsentCheckbox").checked = Boolean(ath?.profile?.consentAccepted);
  document.getElementById("ufArchivedCheckbox").checked = Boolean(ath?.profile?.archived);

  modal.classList.remove("hidden");
}

function saveUserFormModal() {
  const name = document.getElementById("ufNameInput").value.trim();
  if (!name) return alert("Indtast venligst et navn.");
  const sex = document.getElementById("ufSexInput").value;
  const dob = document.getElementById("ufDobInput").value;
  const disciplineId = document.getElementById("ufDisciplineSelect").value;
  const category = document.getElementById("ufCategorySelect").value;
  const tags = parseAthleteTags(document.getElementById("ufGroupTagInput").value);
  const email = document.getElementById("ufEmailInput").value.trim();
  const consentAccepted = document.getElementById("ufConsentCheckbox").checked;
  const archived = document.getElementById("ufArchivedCheckbox").checked;

  let targetAth = editingAthleteId ? (state.athletes || []).find((a) => a.id === editingAthleteId) : null;
  if (targetAth) {
    Object.assign(targetAth.profile, {
      name, sex, dob, disciplineId, category, tags, groupTag: tags.join(", "), email, consentAccepted, archived
    });
    targetAth.updatedAt = Date.now();
  } else {
    targetAth = {
      id: uid("ath"),
      updatedAt: Date.now(),
      profile: {
        name, sex, dob, disciplineId, category, tags, groupTag: tags.join(", "),
        email, consentAccepted, consentAcceptedAt: consentAccepted ? Date.now() : null, archived
      },
      tests: []
    };
    const inheritedPlanned = syncTeamPlannedRoundsForAllTags(targetAth, state.labSettings);
    if (!inheritedPlanned && !targetAth.tests.length) {
      targetAth.tests.push(createNewTestSession(targetAth, state.labSettings));
    }
    state.athletes.push(targetAth);
    state.activeAthleteId = targetAth.id;
    state.activeTestId = targetAth.tests[targetAth.tests.length - 1]?.id || null;
  }
  syncTeamPlannedRoundsForAllTags(targetAth, state.labSettings);

  document.getElementById("userFormModal").classList.add("hidden");
  persistAndSync({ athlete: targetAth, rerender: true });
}

function openNewTestModal() {
  const athlete = getActiveAthlete();
  if (!athlete) return;
  const modal = document.getElementById("newTestModal");
  const nextNum = (athlete.tests || []).length + 1;
  const today = new Date().toISOString().slice(0, 10);
  const stdIds = getStandardModulesForAthlete(athlete, state.labSettings);
  const allMods = getAllTestModules(state.labSettings);

  document.getElementById("ntNameInp").value = `Test #${nextNum}`;
  document.getElementById("ntRoundLblInp").value = "";
  document.getElementById("ntDateInp").value = today;

  const box = document.getElementById("ntModulesChecklist");
  const orderedCatalog = [
    ...stdIds.map((id) => allMods.find((m) => m.id === id)).filter(Boolean),
    ...allMods.filter((m) => !stdIds.includes(m.id))
  ];
  box.innerHTML = orderedCatalog.map((m) => {
    const isStd = stdIds.includes(m.id);
    return `
      <label class="checkbox-inline" style="padding:5px 8px;border:1px solid ${isStd ? "#38bdf8" : "#cbd5e1"};border-radius:6px;background:${isStd ? "#f0f9ff" : "#fff"};font-weight:${isStd ? "800" : "500"};">
        <input type="checkbox" class="nt-mod-chk" value="${esc(m.id)}" ${isStd ? "checked" : ""} />
        <span>${isStd ? "★ " : ""}${esc(m.name)} <small style="opacity:0.7;">(${esc(m.surfaceBadge || "")})</small></span>
      </label>
    `;
  }).join("");

  modal.classList.remove("hidden");
}

function setupSettingsAndCloudModal() {
  const modal = document.getElementById("cloudSettingsModal");
  const openSettingsOnTab = (targetTab = null) => {
    refreshSettingsModalUi();
    if (targetTab) {
      const btn = modal.querySelector(`.settings-tab-btn[data-settab="${targetTab}"]`);
      if (btn) btn.click();
    }
    modal.classList.remove("hidden");
  };
  document.getElementById("openCloudModalBtn").onclick = () => openSettingsOnTab();
  const offBadgeBtn = document.getElementById("topbarOfflineBadge");
  if (offBadgeBtn) {
    offBadgeBtn.onclick = () => openSettingsOnTab(loadCloudConfig().enabled ? "cloud" : "backup");
  }
  document.getElementById("closeCloudModalBtn").onclick = () => modal.classList.add("hidden");

  modal.querySelectorAll(".settings-tab-btn").forEach((btn) => {
    btn.onclick = () => {
      modal.querySelectorAll(".settings-tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
      const tab = btn.dataset.settab;
      document.getElementById("settingsTabBackup").classList.toggle("hidden", tab !== "backup");
      document.getElementById("settingsTabBranding").classList.toggle("hidden", tab !== "branding");
      document.getElementById("settingsTabCloud").classList.toggle("hidden", tab !== "cloud");
      document.getElementById("settingsTabTrash").classList.toggle("hidden", tab !== "trash");
      if (tab === "trash") renderTrashList();
    };
  });

  // Branding
  document.getElementById("brandOrgNameInp").onchange = (e) => {
    state.labSettings.branding.orgName = e.target.value.trim();
    persistAndSync({ syncMeta: true, rerender: true });
  };
  document.getElementById("brandShowLogoToggle").onchange = (e) => {
    state.labSettings.branding.showLogoOnReport = e.target.checked;
    persistAndSync({ syncMeta: true, rerender: true });
  };
  document.getElementById("settingsShowExamplesToggle").onchange = (e) => {
    state.labSettings.showExamples = e.target.checked;
    persistAndSync({ rerender: true });
  };
  const accuBridgeToggle = document.getElementById("settingsEnableAccuPowerBridgeToggle");
  if (accuBridgeToggle) {
    accuBridgeToggle.onchange = (e) => {
      state.labSettings.enableAccuPowerBridge = e.target.checked;
      persistAndSync({ syncMeta: true, rerender: true });
    };
  }
  document.getElementById("brandLogoFileInput").onchange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.labSettings.branding.customLogoDataUrl = String(reader.result || "");
      persistAndSync({ rerender: true });
      refreshSettingsModalUi();
      syncTopbarBrandLogo();
    };
    reader.readAsDataURL(file);
  };
  document.getElementById("brandResetDefaultLogoBtn").onclick = () => {
    state.labSettings.branding.customLogoDataUrl = "";
    persistAndSync({ rerender: true });
    refreshSettingsModalUi();
    syncTopbarBrandLogo();
  };
  const purgeExBtn = document.getElementById("purgeExamplesBtn");
  if (purgeExBtn) {
    purgeExBtn.onclick = () => {
      const exCount = (state.athletes || []).filter((a) => a.profile?.category === "Eksempel").length;
      if (!exCount) {
        state.labSettings.showExamples = false;
        persistAndSync({ syncMeta: true, rerender: true });
        refreshSettingsModalUi();
        alert("Der er ingen eksempeludøvere tilbage.");
        return;
      }
      if (!confirm(`Vil du permanent slette alle ${exCount} eksempeludøvere (kategori: Eksempel), så du kun har reelle data?`)) return;
      const removedExIds = (state.athletes || []).filter((a) => a.profile?.category === "Eksempel").map((a) => a.id);
      state.athletes = (state.athletes || []).filter((a) => a.profile?.category !== "Eksempel");
      state.labSettings.showExamples = false;
      persistAndSync({ deletedAthleteIds: removedExIds, syncMeta: true, rerender: true });
      refreshSettingsModalUi();
    };
  }

  // Backup JSON Export / Import / Reset (med appId & schemaVersion sikring)
  document.getElementById("exportJsonBtn").onclick = () => {
    const payload = stampBackupEnvelope(state, CURRENT_APP_VERSION);
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kraft-test-lab-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  document.getElementById("importJsonFileInput").onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const incoming = JSON.parse(await file.text());
      const check = validateIncomingBackupJson(incoming);
      if (!check.ok) {
        alert(`⛔ Import blokeret!\n\n${check.reason}`);
        e.target.value = "";
        return;
      }

      const sum = check.summary || summarizeBackupJson(incoming);
      const merge = document.getElementById("mergeImportCheckbox").checked;

      if (check.isLegacyUnstamped) {
        const okLegacy = confirm(
          `⚠️ Ældre JSON-backup uden appId-stempel registreret:\n` +
          `• Fil: ${file.name}\n` +
          `• Indhold: ${sum.athletesCount} personer · ${sum.teamsCount} hold · ${sum.testsCount} testrunder · ${sum.acpCurvesCount} kraftkurver\n\n` +
          `Strukturen matcher ${APP_NAME} og opgraderes automatisk til appId "${APP_ID}" (schema v${SCHEMA_VERSION}).\n` +
          `Vil du fortsætte (${merge ? "Flet med eksisterende" : "Erstat hele lokal database"})?`
        );
        if (!okLegacy) {
          e.target.value = "";
          return;
        }
      } else if (!merge) {
        const expLabel = sum.exportedAt ? new Date(sum.exportedAt).toLocaleString("da-DK") : "ukendt tidspunkt";
        const okReplace = confirm(
          `Erstat lokal database med JSON-backup?\n\n` +
          `• App-ID: ${sum.appId} (schema v${check.schemaVersion}${sum.appVersion ? `, ${sum.appVersion}` : ""})\n` +
          `• Eksporteret: ${expLabel}\n` +
          `• Indhold: ${sum.athletesCount} personer · ${sum.teamsCount} hold · ${sum.testsCount} testrunder · ${sum.acpCurvesCount} kraftkurver`
        );
        if (!okReplace) {
          e.target.value = "";
          return;
        }
      }

      if (!merge) {
        delete incoming._storedInIndexedDb;
        delete incoming._isUnsavedSeedFallback;
        state = ensureLabSettings(incoming);
        for (const ath of state.athletes || []) {
          if (ath?.id) unmarkAthleteDeleted(ath.id);
        }
        const savedOk = await flushSaveStateNow(state);
        const afterSum = summarizeBackupJson(state);
        renderApp();
        queueCloudSync({ athletes: state.athletes || [], syncMeta: true, state });
        if (!savedOk) {
          alert("⚠️ Data er indlæst i hukommelsen, men browseren blokerede skrivning til IndexedDB.");
        } else {
          alert(
            `✓ JSON-backup indlæst i IndexedDB (erstattede lokal database)!\n` +
            `• App-ID: ${APP_ID} (schema v${SCHEMA_VERSION})\n` +
            `• Personer indlæst: ${afterSum.athletesCount}\n` +
            `• Hold: ${afterSum.teamsCount}\n` +
            `• Testrunder i alt: ${afterSum.testsCount}\n` +
            `• Kraftkurver (.acp): ${afterSum.acpCurvesCount}`
          );
        }
      } else {
        const stats = mergeIncomingJsonIntoState(state, incoming);
        ensureLabSettings(state);
        const savedOk = await flushSaveStateNow(state);
        const afterSum = summarizeBackupJson(state);
        renderApp();
        queueCloudSync({ athletes: stats.touchedAthletes || [], syncMeta: true, state });
        alert(
          `✓ Fletning gennemført${savedOk ? " (gemt i IndexedDB)" : " (⚠️ IndexedDB-skrivning fejlede)"}!\n` +
          `• App-ID: ${APP_ID} (schema v${SCHEMA_VERSION})\n` +
          `• Nye personer: ${stats.athletesAdded}\n` +
          `• Eksisterende personer opdateret: ${stats.athletesMerged}\n` +
          `• Nye testrunder tilføjet: ${stats.testsAdded}\n` +
          `• Eksisterende testrunder flettet: ${stats.testsMerged}` +
          (stats.teamsAdded ? `\n• Nye hold tilføjet: ${stats.teamsAdded}` : "") +
          `\n• Total i database nu: ${afterSum.athletesCount} personer · ${afterSum.testsCount} testrunder · ${afterSum.acpCurvesCount} kraftkurver`
        );
      }
      e.target.value = "";
    } catch (err) {
      console.error("JSON-import fejl:", err);
      alert("Kunne ikke indlæse JSON-fil: " + err.message);
    }
  };
  document.getElementById("loadSampleDataBtn").onclick = () => {
    const samples = buildSeedAthletes(state.labSettings);
    const addedSamples = [];
    for (const s of samples) {
      if (!state.athletes.some((a) => a.id === s.id)) {
        state.athletes.unshift(s);
        addedSamples.push(s);
      }
    }
    state.labSettings.showExamples = true;
    persistAndSync({ athletes: addedSamples, rerender: true });
    modal.classList.add("hidden");
  };
  document.getElementById("resetAllStorageBtn").onclick = async () => {
    if (!confirm("Er du sikker på, at du vil nulstille alle lokale data til frisk start?")) return;
    localStorage.removeItem(STORAGE_KEY);
    await clearIndexedDbState();
    state = loadState();
    await flushSaveStateNow(state);
    renderApp();
    modal.classList.add("hidden");
  };

  // Cloud Sync controls
  document.getElementById("cloudRequireAuthToggle").onchange = (e) => {
    document.getElementById("cloudAuthBox").classList.toggle("hidden", !e.target.checked);
  };
  document.getElementById("cloudGoogleSignInBtn").onclick = () => signInWithGoogle();
  document.getElementById("cloudGoogleSignOutBtn").onclick = () => signOutFromGoogle();

  document.getElementById("saveCloudConfigBtn").onclick = async () => {
    const rawCfg = document.getElementById("cloudFirebaseConfigInput").value.trim();
    const parsed = parseFirebaseConfigInput(rawCfg);
    const enabled = document.getElementById("cloudEnableToggle").checked;
    if (enabled && !parsed) {
      return alert("Indsæt venligst gyldig Firebase Web App konfiguration (med apiKey og projectId).");
    }
    saveCloudConfig({
      enabled,
      forceLongPolling: document.getElementById("cloudForceLongPollingToggle").checked,
      workspaceId: document.getElementById("cloudWorkspaceInput").value.trim() || "force-testcenter-default",
      requireGoogleAuth: document.getElementById("cloudRequireAuthToggle").checked,
      allowedEmails: document.getElementById("cloudAllowedEmailsInput").value.trim(),
      firebaseConfigRaw: rawCfg,
      firebaseConfig: parsed
    });
    await bootCloud();
    refreshSettingsModalUi();
  };

  document.getElementById("cloudPingNowBtn").onclick = async () => {
    const res = await pingCloudNow();
    refreshSettingsModalUi();
    if (!res.ok) alert(res.message);
  };
  document.getElementById("cloudPushNowBtn").onclick = async () => {
    if (isBrowserOffline()) {
      refreshSettingsModalUi();
      alert("📴 Du er offline lige nu (ingen internetforbindelse).\n\nAlle dine data er gemt sikkert lokalt i browserens IndexedDB og synkroniseres automatisk til skyen, så snart nettet er tilbage.");
      return;
    }
    const ok = await pushFullStateToCloud(state);
    refreshSettingsModalUi();
    if (!ok && loadCloudConfig().enabled) {
      const csNow = getCloudState();
      alert(csNow.message || "Kunne ikke synkronisere med Firestore lige nu — dine data er gemt lokalt.");
    }
  };

  document.getElementById("emptyTrashBtn").onclick = () => {
    if (!confirm("Tøm papirkurven permanent?")) return;
    state.trash = { athletes: [], tests: [], rounds: [] };
    persistAndSync({ syncMeta: true, rerender: true });
    renderTrashList();
    refreshSettingsModalUi();
  };
}


let _cachedStaticLogoUrl = undefined;
function resolveStaticLogoUrl(onFound) {
  if (_cachedStaticLogoUrl !== undefined) {
    onFound(_cachedStaticLogoUrl);
    return;
  }
  let idx = 0;
  const tryNext = () => {
    if (idx >= STATIC_DEFAULT_LOGO_CANDIDATES.length) {
      _cachedStaticLogoUrl = "";
      onFound("");
      return;
    }
    const cand = STATIC_DEFAULT_LOGO_CANDIDATES[idx++];
    const probe = new Image();
    probe.onload = () => { _cachedStaticLogoUrl = cand; onFound(cand); };
    probe.onerror = tryNext;
    probe.src = cand;
  };
  tryNext();
}

function syncTopbarBrandLogo() {
  const img = document.getElementById("topbarLogoImg");
  const fb = document.getElementById("topbarLogoFallback");
  const box = document.getElementById("brandHomeBtn");
  if (!img || !fb || !box) return;
  const customLogo = state.labSettings?.branding?.customLogoDataUrl || "";
  const apply = (src) => {
    if (img.dataset.appliedSrc === (src || "")) return;
    img.dataset.appliedSrc = src || "";
    if (src) {
      img.src = src;
      img.classList.remove("hidden");
      fb.classList.add("hidden");
      box.classList.add("has-logo");
    } else {
      img.classList.add("hidden");
      fb.classList.remove("hidden");
      box.classList.remove("has-logo");
    }
  };
  if (customLogo) apply(customLogo);
  else resolveStaticLogoUrl(apply);
}

function refreshSettingsModalUi() {
  document.getElementById("brandOrgNameInp").value = state.labSettings?.branding?.orgName || "";
  document.getElementById("brandShowLogoToggle").checked = state.labSettings?.branding?.showLogoOnReport !== false;
  document.getElementById("settingsShowExamplesToggle").checked = state.labSettings?.showExamples !== false;
  const accuToggleEl = document.getElementById("settingsEnableAccuPowerBridgeToggle");
  if (accuToggleEl) accuToggleEl.checked = state.labSettings?.enableAccuPowerBridge !== false;

  const prevImg = document.getElementById("brandLogoPreviewImg");
  const hint = document.getElementById("brandLogoEmptyHint");
  const customLogo = state.labSettings?.branding?.customLogoDataUrl || "";
  if (customLogo) {
    prevImg.src = customLogo;
    prevImg.classList.remove("hidden");
    hint.classList.add("hidden");
  } else {
    resolveStaticLogoUrl((src) => {
      if (src) {
        prevImg.src = src;
        prevImg.classList.remove("hidden");
        hint.classList.add("hidden");
      } else {
        prevImg.classList.add("hidden");
        hint.classList.remove("hidden");
      }
    });
  }

  const trashCnt = (state.trash?.athletes?.length || 0) + (state.trash?.tests?.length || 0) + (state.trash?.rounds?.length || 0);
  document.getElementById("settingsTrashCountBadge").textContent = String(trashCnt);

  const cfg = loadCloudConfig();
  const cs = getCloudState();
  document.getElementById("cloudEnableToggle").checked = Boolean(cfg.enabled);
  document.getElementById("cloudForceLongPollingToggle").checked = Boolean(cfg.forceLongPolling);
  document.getElementById("cloudWorkspaceInput").value = cfg.workspaceId || "force-testcenter-default";
  document.getElementById("cloudRequireAuthToggle").checked = Boolean(cfg.requireGoogleAuth);
  document.getElementById("cloudAllowedEmailsInput").value = cfg.allowedEmails || "";
  document.getElementById("cloudFirebaseConfigInput").value = cfg.firebaseConfigRaw || "";
  document.getElementById("cloudAuthBox").classList.toggle("hidden", !cfg.requireGoogleAuth);
  document.getElementById("cloudAuthUserText").textContent = cs.user ? `Logget ind som ${cs.user.email}` : "Ikke logget ind";

  const hero = document.getElementById("cloudVisualHero");
  const effectiveOffline = isBrowserOffline() && cfg.enabled;
  const heroStateCls = effectiveOffline || cs.status === "offline"
    ? "is-offline"
    : cs.status === "online"
    ? "is-online"
    : cs.status === "syncing" || cs.status === "auth_required"
    ? "is-syncing"
    : cs.status === "error"
    ? "is-error"
    : "is-local";
  hero.className = `cloud-hero-card mb-12 ${heroStateCls}`;

  const headlineEl = document.getElementById("cloudHeroHeadline");
  const subEl = document.getElementById("cloudHeroSubtext");
  if (effectiveOffline || cs.status === "offline") {
    const qCnt = getPendingCloudCount();
    headlineEl.textContent = qCnt > 0
      ? `📴 Offline — ${qCnt} lokal${qCnt === 1 ? " ændring" : "e ændringer"} i kø til skyen`
      : "📴 Offline — arbejder 100% lokalt";
    if (subEl) {
      subEl.textContent = "Ingen internetforbindelse (dette er IKKE en Firestore-fejl). Alle indtastninger og .acp-kurver gemmes i IndexedDB og synkroniseres automatisk, når nettet vender tilbage.";
    }
  } else if (cs.status === "error") {
    headlineEl.textContent = cs.message || "Forbindelsesfejl mod Firestore";
    if (subEl) {
      subEl.textContent = "Enheden har netværk, men kunne ikke kommunikere med Firestore. Dine lokale data er sikkert gemt i IndexedDB.";
    }
  } else {
    headlineEl.textContent = isBrowserOffline()
      ? "📴 Offline — kun lokal lagring (Cloud slået fra)"
      : (cs.message || "Kun lokal lagring");
    if (subEl) {
      subEl.innerHTML = 'Bruger <code>force_workspaces</code> — kan trygt dele Firebase-projekt med <code>vo2_workspaces</code> uden at blande data!';
    }
  }

  document.getElementById("cloudTelePingVal").textContent = effectiveOffline
    ? "Offline"
    : (cs.telemetry?.pingMs ? `${cs.telemetry.pingMs} ms` : "–");
  document.getElementById("cloudTeleDocsVal").textContent = cs.telemetry?.remoteAthleteCount ?? "–";

  const sizeWarnBox = document.getElementById("cloudSizeWarningsBox");
  if (sizeWarnBox) {
    const warnings = getCloudSizeWarnings();
    if (!warnings.length) {
      sizeWarnBox.classList.add("hidden");
      sizeWarnBox.innerHTML = "";
    } else {
      sizeWarnBox.classList.remove("hidden");
      sizeWarnBox.innerHTML = `
        <div style="font-weight:800;margin-bottom:4px;">
          ⚠️ Kraftkurve-plads i Firebase Cloud (ingen kurver nedsamples automatisk):
        </div>
        <div style="font-size:11.5px;margin-bottom:8px;color:#92400e;">
          Firestore tillader maks. <strong>1.024 KB (1 MiB)</strong> pr. udøver. Lokalt i IndexedDB og i JSON-backups er der ingen grænse, men du kan klikke ind og slette gamle overflødige forsøg på udøvere tæt på grænsen:
        </div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          ${warnings.map((w) => `
            <div class="flex-between" style="background:#ffffff;border:1px solid ${w.level === "blocked" ? "#ef4444" : "#fcd34d"};border-radius:7px;padding:5px 9px;gap:8px;">
              <span>
                <strong>${w.level === "blocked" ? "⛔ Over 1 MB (kun gemt lokalt):" : "⚠️ Tæt på 1 MB:"}</strong>
                ${esc(w.name)} — <strong>${w.kb} KB</strong> (${w.curveCount} .acp-kurver på ${w.testCount} tests)
              </span>
              <button type="button" class="btn btn-secondary btn-xs" data-jump-sizewarn-ath="${esc(w.athleteId)}">Åbn kurver →</button>
            </div>
          `).join("")}
        </div>
      `;
      sizeWarnBox.querySelectorAll("[data-jump-sizewarn-ath]").forEach((btn) => {
        btn.onclick = () => {
          const aid = btn.dataset.jumpSizewarnAth;
          const targetAth = (state.athletes || []).find((a) => String(a.id) === String(aid));
          if (!targetAth) return;
          document.getElementById("cloudSettingsModal").classList.add("hidden");
          const lastT = (targetAth.tests || [])[targetAth.tests.length - 1];
          navigateTo({ hub: null, sub: "analysis", athId: targetAth.id, tstId: lastT?.id || null });
        };
      });
    }
  }

  document.getElementById("cloudRulesPreview").textContent = buildFirestoreSecurityRulesSnippet(
    cfg.requireGoogleAuth ? "request.auth != null" : "true"
  );
}

function renderTrashList() {
  const box = document.getElementById("trashListContainer");
  const aList = state.trash?.athletes || [];
  const tList = state.trash?.tests || [];
  const rList = state.trash?.rounds || [];
  if (!aList.length && !tList.length && !rList.length) {
    box.innerHTML = `<p class="help-text">Papirkurven er tom.</p>`;
    return;
  }
  box.innerHTML = `
    ${rList.map((item) => `
      <div class="user-list-item mb-8">
        <div><strong>📅 Planlagt testrunde: ${esc(item.plannedRound?.roundLabel || "Testrunde")}</strong> — 🏟️ ${esc(item.teamName || "Hold")}</div>
        <button type="button" class="btn btn-secondary btn-xs" data-rest-rnd="${esc(item.trashId)}">↩ Gendan planlagt runde</button>
      </div>
    `).join("")}
    ${aList.map((item) => `
      <div class="user-list-item mb-8">
        <div><strong>👤 ${esc(item.athlete?.profile?.name)}</strong> <span class="help-text">(${(item.athlete?.tests || []).length} testrunder)</span></div>
        <button type="button" class="btn btn-secondary btn-xs" data-rest-ath="${esc(item.trashId)}">↩ Gendan udøver</button>
      </div>
    `).join("")}
    ${tList.map((item) => `
      <div class="user-list-item mb-8">
        <div><strong>📋 ${esc(item.test?.name)}</strong> — ${esc(item.athleteName)}</div>
        <button type="button" class="btn btn-secondary btn-xs" data-rest-tst="${esc(item.trashId)}">↩ Gendan testrunde</button>
      </div>
    `).join("")}
  `;

  box.querySelectorAll("[data-rest-ath]").forEach((btn) => {
    btn.onclick = () => {
      const idx = state.trash.athletes.findIndex((x) => x.trashId === btn.dataset.restAth);
      if (idx === -1) return;
      const [item] = state.trash.athletes.splice(idx, 1);
      if (item?.athlete) {
        state.deletedIds.athletes = (state.deletedIds.athletes || []).filter((id) => id !== item.athlete.id);
        unmarkAthleteDeleted(item.athlete.id);
        item.athlete.updatedAt = Date.now();
        state.athletes.push(item.athlete);
        persistAndSync({ athlete: item.athlete, syncMeta: true, rerender: true });
      }
      renderTrashList();
      refreshSettingsModalUi();
    };
  });

  box.querySelectorAll("[data-rest-tst]").forEach((btn) => {
    btn.onclick = () => {
      const idx = state.trash.tests.findIndex((x) => x.trashId === btn.dataset.restTst);
      if (idx === -1) return;
      const [item] = state.trash.tests.splice(idx, 1);
      const ath = (state.athletes || []).find((a) => a.id === item.athleteId);
      if (ath && item.test) {
        state.deletedIds.tests = (state.deletedIds.tests || []).filter((id) => id !== item.test.id);
        ath.tests.push(item.test);
        ath.updatedAt = Date.now();
        persistAndSync({ athlete: ath, syncMeta: true, rerender: true });
      }
      renderTrashList();
      refreshSettingsModalUi();
    };
  });

  box.querySelectorAll("[data-rest-rnd]").forEach((btn) => {
    btn.onclick = () => {
      const idx = (state.trash.rounds || []).findIndex((x) => x.trashId === btn.dataset.restRnd);
      if (idx === -1) return;
      const [item] = state.trash.rounds.splice(idx, 1);
      const tm = (state.labSettings?.teams || []).find((t) => t.id === item.teamId || t.name === item.teamName);
      if (tm && item.plannedRound) {
        upsertPlannedRoundOnTeam(tm, item.plannedRound, "", state);
        persistAndSync({ syncMeta: true, rerender: true });
      }
      renderTrashList();
      refreshSettingsModalUi();
    };
  });
}

async function bootCloud() {
  await initCloudSync({
    getCurrentLocalState: () => state,
    onRemoteMetaMerge: (meta) => {
      if (meta?.appId && meta.appId !== APP_ID) {
        console.warn(`Ignorerer fremmed Firebase workspace-meta (appId="${meta.appId}", forventede "${APP_ID}").`);
        return;
      }
      let changed = false;
      const removedAthIds = [];
      const touchedAthletes = [];

      if (Array.isArray(meta.deletedIds?.athletes)) {
        const delSet = new Set(meta.deletedIds.athletes.map(String));
        const kept = [];
        for (const a of state.athletes || []) {
          if (delSet.has(String(a.id))) {
            removedAthIds.push(String(a.id));
            changed = true;
          } else {
            kept.push(a);
          }
        }
        if (removedAthIds.length) state.athletes = kept;
        const mergedDelA = Array.from(new Set([...(state.deletedIds.athletes || []), ...delSet]));
        if (mergedDelA.length !== (state.deletedIds.athletes || []).length) {
          state.deletedIds.athletes = mergedDelA;
          changed = true;
        }
      }
      if (Array.isArray(meta.deletedIds?.tests)) {
        const delTSet = new Set(meta.deletedIds.tests.map(String));
        const mergedDelT = Array.from(new Set([...(state.deletedIds.tests || []), ...delTSet]));
        if (mergedDelT.length !== (state.deletedIds.tests || []).length) {
          state.deletedIds.tests = mergedDelT;
          changed = true;
        }
        for (const ath of state.athletes || []) {
          const bLen = (ath.tests || []).length;
          ath.tests = (ath.tests || []).filter((t) => !delTSet.has(String(t.id)));
          if (ath.tests.length !== bLen) {
            touchedAthletes.push(ath);
            changed = true;
          }
        }
      }
      // Synkronisér også tombstones for enkeltforsøg (.acp), hold, discipliner og planlagte runder på tværs af PC'er!
      for (const extKey of ["trials", "teams", "disciplines", "plannedRounds"]) {
        if (Array.isArray(meta.deletedIds?.[extKey]) && meta.deletedIds[extKey].length) {
          const curArr = Array.isArray(state.deletedIds?.[extKey]) ? state.deletedIds[extKey] : [];
          const mergedArr = Array.from(new Set([...curArr, ...meta.deletedIds[extKey].map(String)]));
          if (mergedArr.length !== curArr.length) {
            state.deletedIds[extKey] = extKey === "trials" ? mergedArr.slice(-2000) : mergedArr;
            changed = true;
          }
        }
      }
      if (Array.isArray(meta.deletedIds?.trials) && meta.deletedIds.trials.length) {
        const delTrSet = new Set(meta.deletedIds.trials.map(String));
        const touchedIds = new Set(touchedAthletes.map((a) => String(a.id)));
        for (const ath of state.athletes || []) {
          let athMod = false;
          for (const tst of ath.tests || []) {
            for (const bucket of Object.values(tst.trialsByModule || {})) {
              if (Array.isArray(bucket?.trials)) {
                const beforeTr = bucket.trials.length;
                bucket.trials = bucket.trials.filter((tr) => !delTrSet.has(String(tr?.id || "")));
                if (bucket.trials.length !== beforeTr) athMod = true;
              }
            }
            if (athMod) {
              try { recomputeTestSessionMetrics(tst, state.labSettings); } catch {}
            }
          }
          if (athMod) {
            if (!touchedIds.has(String(ath.id))) {
              touchedAthletes.push(ath);
              touchedIds.add(String(ath.id));
            }
            changed = true;
          }
        }
      }
      if (meta.labSettingsSync) {
        if (
          mergeRemoteLabSettingsIntoLocal(state.labSettings, meta.labSettingsSync, {
            deletedIds: state.deletedIds,
            isLocalMetaDirty: isMetaDirtyInCloudQueue()
          })
        ) {
          changed = true;
        }
      }
      if (changed) {
        saveState(state, {
          athletes: touchedAthletes,
          deletedAthleteIds: removedAthIds,
          metaOnly: touchedAthletes.length === 0 && removedAthIds.length === 0
        });
        renderApp();
      }
    },
    onRemoteStateMerge: (remoteAthletes) => {
      const touchedAthletes = [];
      const delSet = new Set((state.deletedIds?.athletes || []).map(String));
      const delTSet = new Set((state.deletedIds?.tests || []).map(String));
      const delTrialSet = new Set((state.deletedIds?.trials || []).map(String));

      // O(N) opslag + Granulær felt-, testrunde- og kurve-fletning (inkl. respekt for sletninger på ikke-dirty udøvere!)
      const idxById = new Map();
      for (let i = 0; i < state.athletes.length; i++) {
        idxById.set(String(state.athletes[i].id), i);
      }

      for (const rAth of remoteAthletes) {
        if (!rAth?.id || delSet.has(String(rAth.id))) continue;
        if (Array.isArray(rAth.tests) && delTSet.size > 0) {
          rAth.tests = rAth.tests.filter((t) => !delTSet.has(String(t?.id)));
        }
        if (Array.isArray(rAth.tests) && delTrialSet.size > 0) {
          for (const rt of rAth.tests) {
            for (const bucket of Object.values(rt?.trialsByModule || {})) {
              if (Array.isArray(bucket?.trials)) {
                bucket.trials = bucket.trials.filter((tr) => !delTrialSet.has(String(tr?.id || "")));
              }
            }
          }
        }
        const idStr = String(rAth.id);
        const idx = idxById.get(idStr);
        if (idx === undefined) {
          idxById.set(idStr, state.athletes.length);
          state.athletes.push(rAth);
          touchedAthletes.push(rAth);
        } else {
          const localAth = state.athletes[idx];
          const didMerge = mergeSingleRemoteAthleteIntoLocal(localAth, rAth, {
            deletedTestIdsSet: delTSet,
            deletedTrialIdsSet: delTrialSet,
            isLocalDirty: isAthleteDirtyInCloudQueue(idStr),
            labSettings: state.labSettings
          });
          if (didMerge) {
            touchedAthletes.push(localAth);
          }
        }
      }

      if (touchedAthletes.length > 0) {
        saveState(state, { athletes: touchedAthletes });
        renderApp();
      }
    }
  });
  cleanupExpiredLiveCaptures();
}

const CURRENT_APP_VERSION = "v70";

function showTemporaryAppToast(htmlMsg, { bg = "#0f1d2d", border = "#22c55e", durationMs = 5200 } = {}) {
  const existing = document.getElementById("appConfirmToast");
  if (existing) existing.remove();
  const toast = document.createElement("div");
  toast.id = "appConfirmToast";
  toast.className = "pwa-update-banner no-print";
  toast.style.background = bg;
  toast.style.borderColor = border;
  toast.innerHTML = `
    <div class="pwa-upd-content"><span class="pwa-upd-dot" style="background:${border};"></span><span>${htmlMsg}</span></div>
    <div class="pwa-upd-actions">
      <button type="button" class="pwa-upd-close" aria-label="Luk">✕</button>
    </div>
  `;
  document.body.appendChild(toast);
  toast.querySelector(".pwa-upd-close").onclick = () => toast.remove();
  if (durationMs > 0) {
    setTimeout(() => { if (toast.isConnected) toast.remove(); }, durationMs);
  }
}

async function performHardAppUpdate(btnEl = null) {
  const origBtnText = btnEl ? btnEl.textContent : "🔄 Opdatér app";
  if (isBrowserOffline()) {
    showTemporaryAppToast(
      `<strong>📴 Du er offline</strong> — opdatering af app-filer kræver internetforbindelse. Din nuværende version (<strong>${CURRENT_APP_VERSION}</strong>) og alle lokale data virker fortsat 100% offline.`,
      { border: "#f59e0b", durationMs: 7000 }
    );
    return;
  }

  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "⏳ Tjekker forbindelse...";
  }

  try {
    await flushSaveStateNow(state);
  } catch {}

  // Verificér at serveren faktisk kan nås FØR vi rører Service Worker eller sletter PWA-cachen!
  let detectedServerVer = "";
  let serverReachable = false;
  try {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const tId = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
    const resp = await fetch(`./index.html?_upd=${Date.now()}`, {
      cache: "reload",
      signal: ctrl ? ctrl.signal : undefined
    });
    if (tId) clearTimeout(tId);
    if (resp && resp.ok) {
      serverReachable = true;
      const txt = await resp.text();
      const m = txt.match(/mono">(v\d+)<\/span>/i) || txt.match(/app\.js\?v=(\d+)/i);
      if (m) detectedServerVer = m[1].startsWith("v") ? m[1] : `v${m[1]}`;
    }
  } catch {}

  if (!serverReachable) {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = origBtnText;
    }
    showTemporaryAppToast(
      `<strong>📴 Serveren kunne ikke nås</strong> — bevarer din offline-cache (<strong>${CURRENT_APP_VERSION}</strong>), så appen fortsat virker uden net. Prøv igen, når du har internet.`,
      { border: "#f59e0b", durationMs: 7500 }
    );
    return;
  }

  if (btnEl) {
    btnEl.textContent = "⏳ Rydder cache & opdaterer...";
  }
  showTemporaryAppToast("<strong>⏳ Opdaterer app...</strong> Rydder gammel fil-cache og henter nyeste version fra serveren (dine data bevares).", {
    border: "#38bdf8",
    durationMs: 12000
  });

  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
    }
  } catch {}

  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
    }
  } catch {}

  try {
    sessionStorage.setItem("force_app_updated_flag", JSON.stringify({
      fromVer: CURRENT_APP_VERSION,
      toVer: detectedServerVer || CURRENT_APP_VERSION,
      at: Date.now()
    }));
  } catch {}

  // Giv browseren et kort øjeblik til at slippe den gamle Service Worker før reload, så CSS/JS altid hentes rent
  await new Promise((resolve) => setTimeout(resolve, 220));
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set("_v", String(Date.now()));
  window.location.replace(nextUrl.toString());
}

function registerPwaServiceWorker() {
  // Clean cache-busting `_v` param from URL after hard update & display clear confirmation toast!
  try {
    const curUrl = new URL(window.location.href);
    if (curUrl.searchParams.has("_v")) {
      curUrl.searchParams.delete("_v");
      history.replaceState(history.state, "", curUrl.pathname + curUrl.search + curUrl.hash);
    }
    const rawUpd = sessionStorage.getItem("force_app_updated_flag");
    if (rawUpd) {
      sessionStorage.removeItem("force_app_updated_flag");
      const info = JSON.parse(rawUpd);
      if (info && Date.now() - (info.at || 0) < 30000) {
        const sameVer = info.fromVer === CURRENT_APP_VERSION;
        showTemporaryAppToast(
          sameVer
            ? `<strong>✓ App-cache ryddet og genindlæst!</strong> Du kører på nyeste version (<strong>${CURRENT_APP_VERSION}</strong>).`
            : `<strong>✓ Opdateret fra ${info.fromVer} til ${CURRENT_APP_VERSION}!</strong> Nyeste version er nu aktiv.`,
          { border: "#22c55e", durationMs: 6500 }
        );
      }
    }
  } catch {}

  // Always wire the manual update button immediately (even if Service Worker is disabled or offline)
  const manualBtn = document.getElementById("manualCheckAppUpdateBtn");
  if (manualBtn) {
    manualBtn.onclick = () => performHardAppUpdate(manualBtn);
  }

  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  navigator.serviceWorker.register("./sw.js?v=70", { updateViaCache: "none" }).then((reg) => {
    reg.update().catch(() => {});
    const showUpdateToast = () => {
      if (document.getElementById("pwaUpdateToast")) return;
      const toast = document.createElement("div");
      toast.id = "pwaUpdateToast";
      toast.className = "pwa-update-banner no-print";
      toast.innerHTML = `
        <div class="pwa-upd-content"><span class="pwa-upd-dot"></span><span><strong>Ny version klar</strong> — klik for at aktivere med det samme</span></div>
        <div class="pwa-upd-actions">
          <button type="button" id="pwaApplyUpdBtn" class="pwa-upd-btn">Opdatér nu</button>
          <button type="button" id="pwaDismissUpdBtn" class="pwa-upd-close">✕</button>
        </div>
      `;
      document.body.appendChild(toast);
      toast.querySelector("#pwaApplyUpdBtn").onclick = () => performHardAppUpdate(toast.querySelector("#pwaApplyUpdBtn"));
      toast.querySelector("#pwaDismissUpdBtn").onclick = () => toast.remove();
    };

    if (reg.waiting) showUpdateToast();
    reg.addEventListener("updatefound", () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener("statechange", () => {
        if (nw.state === "installed" && navigator.serviceWorker.controller) showUpdateToast();
      });
    });
  }).catch(() => {});
}

// ==================== BOOTSTRAP ====================
(async function init() {
  if (isIpadHelperMode()) {
    await initIpadHelperMode();
    return;
  }

  installGlobalFocusGuard();
  setupAthleteSearchDropdown();
  setupSettingsAndCloudModal();
  registerPwaServiceWorker();

  // Topbar navigation buttons + Back Button + Browser Popstate + Escape key
  document.getElementById("brandHomeBtn").onclick = () => navigateTo({ hub: null });
  document.getElementById("openTeamsFloorBtn").onclick = () => navigateTo({ hub: activeHubPage === "teams" ? null : "teams" });
  document.getElementById("openLabPageBtn").onclick = () => navigateTo({ hub: activeHubPage === "lab" ? null : "lab" });
  document.getElementById("openEquipQcPageBtn").onclick = () => navigateTo({ hub: activeHubPage === "qc" ? null : "qc" });
  document.getElementById("openTestsHubBtn").onclick = () => navigateTo({ hub: activeHubPage === "tests" ? null : "tests" });
  document.getElementById("openUsersPageBtn").onclick = () => { clearUsersFromTeamsFlag(); navigateTo({ hub: activeHubPage === "users" ? null : "users" }); };

  try { history.replaceState(currentNavSnap(), ""); } catch {}
  window.addEventListener("popstate", (e) => {
    const fpArena = document.getElementById("fpLiveArenaBackdrop");
    if (fpArena && !fpArena.classList.contains("hidden")) {
      fpArena.classList.add("hidden");
      return;
    }
    if (e.state && typeof e.state === "object") {
      isHandlingPopState = true;
      activeHubPage = e.state.hub ?? null;
      activeSubTab = e.state.sub || "data";
      writePersistedNav(activeHubPage, activeSubTab);
      if (e.state.athId) state.activeAthleteId = e.state.athId;
      if (e.state.tstId) state.activeTestId = e.state.tstId;
      if (navStack.length) navStack.pop();
      saveState(state, { metaOnly: true });
      renderApp();
      isHandlingPopState = false;
    } else if (navStack.length) {
      goBackInApp();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const fpArena = document.getElementById("fpLiveArenaBackdrop");
      if (fpArena && !fpArena.classList.contains("hidden")) {
        fpArena.classList.add("hidden");
        return;
      }
      const openModal = Array.from(document.querySelectorAll(".modal-backdrop:not(.hidden)"))[0];
      if (openModal) openModal.classList.add("hidden");
    }
  });

  document.getElementById("editActiveAthleteBtn").onclick = () => {
    const ath = getActiveAthlete();
    if (ath) openUserFormModal(ath.id);
  };
  document.getElementById("closeUserFormModalBtn").onclick = () => document.getElementById("userFormModal").classList.add("hidden");
  document.getElementById("cancelUserFormBtn").onclick = () => document.getElementById("userFormModal").classList.add("hidden");
  document.getElementById("saveUserFormBtn").onclick = saveUserFormModal;

  document.getElementById("openNewTestModalBtn").onclick = openNewTestModal;
  document.getElementById("closeNewTestModalBtn").onclick = () => document.getElementById("newTestModal").classList.add("hidden");
  document.getElementById("cancelNewTestWizardBtn").onclick = () => document.getElementById("newTestModal").classList.add("hidden");
  document.getElementById("confirmCreateTestBtn").onclick = () => {
    const athlete = getActiveAthlete();
    if (!athlete) return;
    const pickedMods = Array.from(document.querySelectorAll(".nt-mod-chk:checked")).map((c) => c.value);
    const newT = createNewTestSession(athlete, state.labSettings, {
      name: document.getElementById("ntNameInp").value.trim() || `Test #${(athlete.tests || []).length + 1}`,
      roundLabel: document.getElementById("ntRoundLblInp").value.trim(),
      date: document.getElementById("ntDateInp").value,
      activeModules: pickedMods.length ? pickedMods : ["cmj_simple"]
    });
    athlete.tests.push(newT);
    athlete.updatedAt = Date.now();
    state.activeTestId = newT.id;
    document.getElementById("newTestModal").classList.add("hidden");
    activeSubTab = "data";
    persistAndSync({ athlete, rerender: true });
  };

  document.querySelectorAll("#subNavBar .sub-nav-btn").forEach((btn) => {
    btn.onclick = () => {
      navigateTo({ hub: null, sub: btn.dataset.subtab });
    };
  });

  // Multi-window / Multi-screen live sync på samme PC:
  // Primært via BroadcastChannel + O(K) målrettet IndexedDB-læsning (< 1 ms for 1-2 ændrede udøvere i stedet for at læse alle 1.140 udøvere!)
  let _lastBroadcastHandledAt = 0;

  onSameOriginTabSync(async (msg) => {
    _lastBroadcastHandledAt = Date.now();
    try {
      if (msg.fullRewrite) {
        const idbState = await readStateFromIndexedDb();
        if (idbState) {
          delete idbState._storedInIndexedDb;
          const keepAth = state.activeAthleteId;
          const keepTst = state.activeTestId;
          state = ensureLabSettings(idbState);
          if (keepAth && state.athletes.some((a) => a.id === keepAth)) {
            state.activeAthleteId = keepAth;
            state.activeTestId = keepTst;
          }
          renderApp();
        }
        return;
      }

      const dirtyIds = Array.isArray(msg.dirtyAthleteIds) ? msg.dirtyAthleteIds : [];
      const deletedIds = new Set((msg.deletedAthleteIds || []).map(String));
      const targeted = await readTargetedSyncFromIndexedDb({
        athleteIds: dirtyIds,
        includeMeta: true
      });
      if (!targeted) return;

      let changed = false;
      if (deletedIds.size > 0) {
        const bLen = (state.athletes || []).length;
        state.athletes = (state.athletes || []).filter((a) => !deletedIds.has(String(a.id)));
        if (state.athletes.length !== bLen) changed = true;
      }

      if (Array.isArray(targeted.athletes) && targeted.athletes.length > 0) {
        const idxById = new Map((state.athletes || []).map((a, i) => [String(a.id), i]));
        for (const freshAth of targeted.athletes) {
          if (!freshAth?.id) continue;
          const sId = String(freshAth.id);
          if (idxById.has(sId)) {
            state.athletes[idxById.get(sId)] = freshAth;
          } else {
            idxById.set(sId, state.athletes.length);
            state.athletes.push(freshAth);
          }
          changed = true;
        }
      }

      if (targeted.meta && typeof targeted.meta === "object") {
        if (targeted.meta.labSettings) state.labSettings = targeted.meta.labSettings;
        if (targeted.meta.trash) state.trash = targeted.meta.trash;
        if (targeted.meta.deletedIds) state.deletedIds = targeted.meta.deletedIds;
        changed = true;
      }

      if (changed) {
        renderApp();
      }
    } catch {}
  });

  // Fallback for browsere uden BroadcastChannel
  window.addEventListener("storage", async (e) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      if (typeof window.BroadcastChannel === "function" && Date.now() - _lastBroadcastHandledAt < 1500) {
        return;
      }
      try {
        const parsed = JSON.parse(e.newValue);
        if (parsed?._senderTabId === CURRENT_TAB_INSTANCE_ID) return;
        if (parsed && parsed._storedInIndexedDb) {
          const idbState = await readStateFromIndexedDb();
          if (idbState) {
            delete idbState._storedInIndexedDb;
            const keepAth = state.activeAthleteId;
            const keepTst = state.activeTestId;
            state = ensureLabSettings(idbState);
            if (keepAth && state.athletes.some((a) => a.id === keepAth)) {
              state.activeAthleteId = keepAth;
              state.activeTestId = keepTst;
            }
            renderApp();
          }
          return;
        }
        state = ensureLabSettings(parsed);
        renderApp();
      } catch {}
    }
  });

  const syncNetworkAndCloudUi = (snap = getCloudState()) => {
    const dot = document.getElementById("cloudStatusDot");
    const cloudBtn = document.getElementById("openCloudModalBtn");
    const offPill = document.getElementById("topbarOfflineBadge");
    const browserOff = isBrowserOffline();
    const qCnt = getPendingCloudCount();

    if (offPill) {
      offPill.classList.toggle("hidden", !browserOff);
      offPill.textContent = qCnt > 0
        ? `📴 Offline · ${qCnt} i kø`
        : "📴 Offline · gemmer lokalt";
    }

    if (dot) {
      const dotCls = (browserOff && snap.config?.enabled) || snap.status === "offline"
        ? "offline"
        : snap.status === "online"
        ? "online"
        : snap.status === "syncing" || snap.status === "auth_required"
        ? "syncing"
        : snap.status === "error"
        ? "error"
        : "";
      dot.className = `cloud-status-dot ${dotCls}`.trim();
    }

    if (cloudBtn) {
      cloudBtn.title = browserOff
        ? "Offline — alle ændringer gemmes sikkert lokalt på denne computer"
        : `Indstillinger & Cloud (${snap.message || "Kun lokal lagring"})`;
    }

    const modalEl = document.getElementById("cloudSettingsModal");
    if (modalEl && !modalEl.classList.contains("hidden")) {
      refreshSettingsModalUi();
    }
  };

  onCloudStatusChange((snap) => {
    syncNetworkAndCloudUi(snap);
  });

  onCloudSizeWarning((entry) => {
    const modalEl = document.getElementById("cloudSettingsModal");
    if (modalEl && !modalEl.classList.contains("hidden")) {
      refreshSettingsModalUi();
    }
    if (!entry) return;
    if (entry.level === "blocked") {
      showTemporaryAppToast(
        `<strong>⛔ ${esc(entry.name)} fylder ${entry.kb} KB (${entry.curveCount} .acp-kurver)</strong> — overstiger Firestores 1 MB grænse. Alle kurver er gemt sikkert lokalt i fuld opløsning; slet gamle forsøg på udøveren for at synkronisere til skyen.`,
        { border: "#ef4444", durationMs: 11000 }
      );
    } else {
      showTemporaryAppToast(
        `<strong>⚠️ ${esc(entry.name)} nærmer sig Firestores 1 MB grænse (${entry.kb} KB · ${entry.curveCount} .acp-kurver)</strong> — kurverne nedsamples ikke; overvej at rydde op i gamle forsøg.`,
        { border: "#f59e0b", durationMs: 8500 }
      );
    }
  });

  window.addEventListener("offline", () => {
    syncNetworkAndCloudUi();
    showTemporaryAppToast(
      "<strong>📴 Du arbejder nu offline</strong> — indtastning, .acp-upload, kurveanalyse, CSV-import, JSON-backup og A4 PDF virker 100% lokalt.",
      { border: "#f59e0b", durationMs: 6000 }
    );
  });

  window.addEventListener("online", () => {
    syncNetworkAndCloudUi();
    const cfg = loadCloudConfig();
    showTemporaryAppToast(
      cfg.enabled
        ? "<strong>🟢 Internetforbindelse genoprettet</strong> — synkroniserer lokale ændringer med Firebase Cloud..."
        : "<strong>🟢 Internetforbindelse genoprettet</strong>",
      { border: "#22c55e", durationMs: 4500 }
    );
  });

  initAccuPowerBridge({
    getState: () => state,
    getFallbackAthleteAndTest: () => {
      const ath = getActiveAthlete();
      const tst = getActiveTest(ath);
      return { athlete: ath, test: tst };
    },
    onTrialSaved: ({ athlete: savedAth, test: savedTest, moduleLabel, savedTrial, rawTrial }) => {
      persistAndSync({ athlete: savedAth, syncMeta: true, rerender: true });

      const athName = esc(savedAth?.profile?.name || "Udøver");
      const modName = esc(moduleLabel || "Kraftplatform");
      const primTxt = rawTrial?.primaryMetricFormatted
        ? ` — <strong>${esc(rawTrial.primaryMetricLabel ? `${rawTrial.primaryMetricLabel}: ` : "")}${esc(rawTrial.primaryMetricFormatted)}</strong>`
        : "";
      const qStatus = rawTrial?.quality?.status || "ok";
      const qIssues = Array.isArray(rawTrial?.quality?.issues) ? rawTrial.quality.issues : [];
      const issueSummary = qIssues.map((x) => x?.text).filter(Boolean).join(" · ");

      if (qStatus && qStatus !== "ok") {
        const isErr = qStatus === "error";
        showTemporaryAppToast(
          `<strong>${isErr ? "🔴" : "🟡"} Modtog ${modName} (${esc(savedTrial?.label || "Forsøg")}) for ${athName}</strong>${primTxt}` +
          (issueSummary ? `<br><span style="font-size:12px;opacity:0.95;">⚠️ Kvalitetstjek: ${esc(issueSummary)}</span>` : ` <span style="font-size:12px;">(Kvalitet: ${esc(qStatus)})</span>`),
          { border: isErr ? "#ef4444" : "#f59e0b", durationMs: 8000 }
        );
      } else {
        showTemporaryAppToast(
          `<strong>✓ Modtog ${modName} (${esc(savedTrial?.label || "Forsøg")}) fra AccuPower Lab</strong> for ${athName}${primTxt}`,
          { border: "#22c55e", durationMs: 5500 }
        );
      }
    }
  });

  syncNetworkAndCloudUi();

  renderApp();
  void (async () => {
    const res = await hydrateStateFromIndexedDb(state);
    if (res?.hydratedFromIdb && res.state) {
      state = res.state;
      renderApp();
    }
    bootCloud();
  })();
})();

// ==================== FOOL-PROOF DEEP JSON MERGE (ATHLETE + ROUND + METRIC LEVEL) ====================
function mergeIncomingJsonIntoState(targetState, incoming) {
  const stats = {
    athletesAdded: 0,
    athletesMerged: 0,
    testsAdded: 0,
    testsMerged: 0,
    teamsAdded: 0,
    touchedAthletes: []
  };
  const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  const normSeason = (s) => norm(s).replace(/\b(\d{2})\s*-\s*(\d{2})\b/g, "$1/$2");
  const tokenBagKey = (s) => normSeason(s).split(" ").filter(Boolean).sort().join(" ");
  const hasVal = (v) => v !== null && v !== undefined && v !== "";

  targetState.athletes = Array.isArray(targetState.athletes) ? targetState.athletes : [];
  targetState.deletedIds = targetState.deletedIds || { athletes: [], tests: [] };
  const deletedAthSet = new Set((targetState.deletedIds.athletes || []).map(String));
  const deletedTstSet = new Set((targetState.deletedIds.tests || []).map(String));
  const revivedAthIds = new Set();
  const revivedTstIds = new Set();

  // 1. Flet hold FØRST og opbyg kanonisk tag-opslag (ID, navn, 25-26/25/26, ord-rækkefølge & sæson-fallback)
  const canonicalTeamTagByKey = new Map();
  const tokenBagCandidates = new Map();
  const canonicalTagByTeamId = new Map();

  const registerTeamAliases = (tmObj, canonTag) => {
    const cleanCanon = String(canonTag || "").trim();
    if (!cleanCanon) return;
    if (tmObj?.id) canonicalTagByTeamId.set(String(tmObj.id), cleanCanon);
    for (const rawAlias of [tmObj?.name, tmObj?.tag, cleanCanon]) {
      if (!rawAlias) continue;
      const k1 = norm(rawAlias);
      const k2 = normSeason(rawAlias);
      if (k1) canonicalTeamTagByKey.set(k1, cleanCanon);
      if (k2) canonicalTeamTagByKey.set(k2, cleanCanon);
      const bag = tokenBagKey(rawAlias);
      if (bag) {
        if (!tokenBagCandidates.has(bag)) tokenBagCandidates.set(bag, new Set());
        tokenBagCandidates.get(bag).add(cleanCanon);
      }
    }
  };

  targetState.labSettings = targetState.labSettings || {};
  targetState.labSettings.teams = Array.isArray(targetState.labSettings.teams) ? targetState.labSettings.teams : [];
  for (const exTm of targetState.labSettings.teams) {
    const canon = String(exTm.name || exTm.tag || "").trim();
    if (canon) {
      exTm.name = canon;
      exTm.tag = canon;
      registerTeamAliases(exTm, canon);
    }
  }

  for (const incTm of incoming.labSettings?.teams || []) {
    if (!incTm?.name && !incTm?.tag) continue;
    const incLabel = String(incTm.name || incTm.tag || "").trim();
    const incKey = normSeason(incTm.tag || incTm.name);
    const incBag = tokenBagKey(incLabel);
    const existingTm = targetState.labSettings.teams.find((t) => {
      if (incTm.id && t.id === incTm.id) return true;
      if (normSeason(t.tag || t.name) === incKey || normSeason(t.name) === normSeason(incTm.name)) return true;
      return false;
    }) || (() => {
      const bagMatches = targetState.labSettings.teams.filter((t) => tokenBagKey(t.name || t.tag) === incBag);
      return bagMatches.length === 1 ? bagMatches[0] : null;
    })();

    if (!existingTm) {
      incTm.name = incLabel;
      incTm.tag = incLabel;
      targetState.labSettings.teams.push(incTm);
      stats.teamsAdded++;
      registerTeamAliases(incTm, incLabel);
    } else {
      const canon = String(existingTm.tag || existingTm.name || "").trim();
      registerTeamAliases(incTm, canon);
      if (!existingTm.teamCategory && incTm.teamCategory) existingTm.teamCategory = incTm.teamCategory;
      if (Array.isArray(incTm.plannedRounds)) {
        for (const pr of incTm.plannedRounds) {
          upsertPlannedRoundOnTeam(existingTm, pr);
        }
      }
    }
  }

  const inferSeasonSlugFromTests = (tests) => {
    for (const t of tests || []) {
      const m = String(t?.date || "").match(/^(\d{4})-(\d{2})/);
      if (m) {
        const yr = parseInt(m[1], 10);
        const mo = parseInt(m[2], 10);
        const startYr = mo >= 7 ? yr : yr - 1;
        const y1 = String(startYr % 100).padStart(2, "0");
        const y2 = String((startYr + 1) % 100).padStart(2, "0");
        return `${y1}/${y2}`;
      }
    }
    return "";
  };

  const resolveCanonicalTeamTag = (rawTag, athObj = null) => {
    const clean = String(rawTag || "").trim();
    if (!clean) return "";
    const direct = canonicalTeamTagByKey.get(norm(clean)) || canonicalTeamTagByKey.get(normSeason(clean));
    if (direct) return direct;
    const bagSet = tokenBagCandidates.get(tokenBagKey(clean));
    if (bagSet && bagSet.size === 1) return Array.from(bagSet)[0];

    if (!/\b\d{2}\s*[/\-]\s*\d{2}\b/.test(clean) && athObj) {
      const seasonSlug = inferSeasonSlugFromTests(athObj.tests);
      if (seasonSlug) {
        const withSeason = `${clean} ${seasonSlug}`;
        const seasonMatch = canonicalTeamTagByKey.get(normSeason(withSeason));
        if (seasonMatch) return seasonMatch;
        const seasonBag = tokenBagCandidates.get(tokenBagKey(withSeason));
        if (seasonBag && seasonBag.size === 1) return Array.from(seasonBag)[0];
      }
    }
    return clean;
  };

  const extractIncomingTags = (athObj) => {
    const prof = athObj?.profile || {};
    const rawParts = [
      ...(Array.isArray(prof.tags) ? prof.tags : []),
      prof.groupTag || "",
      prof.teamTag || "",
      prof.teamName || "",
      athObj?.teamTag || "",
      athObj?.teamName || ""
    ];
    const teamIdRef = prof.teamId || athObj?.teamId || "";
    if (teamIdRef && canonicalTagByTeamId.has(String(teamIdRef))) {
      rawParts.push(canonicalTagByTeamId.get(String(teamIdRef)));
    }
    const seen = new Set();
    const out = [];
    for (const chunk of rawParts) {
      for (const piece of String(chunk || "").split(/[,;]+/)) {
        const resolved = resolveCanonicalTeamTag(piece, athObj);
        if (!resolved || resolved.includes("@")) continue;
        const low = norm(resolved);
        if (!seen.has(low)) {
          seen.add(low);
          out.push(resolved);
        }
      }
    }
    return out;
  };

  const getTagSet = (athObj) => new Set(extractIncomingTags(athObj).map((t) => norm(t)).filter(Boolean));

  const extractSeasonYears = (ath) => {
    const yrs = new Set();
    for (const t of ath?.tests || []) {
      const m = String(t?.date || "").match(/^(\d{4})-/);
      if (m) yrs.add(parseInt(m[1], 10));
    }
    for (const tg of getTagSet(ath)) {
      const m2 = tg.match(/\b(\d{2})\s*[/\-]\s*(\d{2})\b/);
      if (m2) {
        const y1 = parseInt(m2[1], 10);
        const y2 = parseInt(m2[2], 10);
        if (y2 === (y1 + 1) % 100) {
          yrs.add(y1 >= 70 ? 1900 + y1 : 2000 + y1);
          yrs.add(y2 >= 70 ? 1900 + y2 : 2000 + y2);
        }
      }
      const m4 = tg.match(/\b(19\d{2}|20\d{2})\b/);
      if (m4) yrs.add(parseInt(m4[1], 10));
    }
    return Array.from(yrs).sort((a, b) => a - b);
  };

  const hasConflictingDob = (a, b) => {
    const d1 = String(a?.profile?.dob || "").trim();
    const d2 = String(b?.profile?.dob || "").trim();
    return Boolean(d1 && d2 && d1 !== d2);
  };

  const isShortInitialName = (nameStr) => {
    const toks = norm(nameStr).split(" ").filter(Boolean);
    if (toks.length < 2) return true;
    return toks[toks.length - 1].length <= 1;
  };

  const areYearsCompatible = (a, b, maxGapYears = 2) => {
    const ya = extractSeasonYears(a);
    const yb = extractSeasonYears(b);
    if (!ya.length || !yb.length) return true;
    let minDiff = Infinity;
    for (const x of ya) {
      for (const y of yb) {
        const diff = Math.abs(x - y);
        if (diff < minDiff) minDiff = diff;
      }
    }
    return minDiff <= maxGapYears;
  };

  const findMatchingAthlete = (incAth) => {
    if (incAth.id) {
      const byId = targetState.athletes.find((a) => a.id === incAth.id);
      if (byId && !hasConflictingDob(byId, incAth)) return byId;
    }
    const incName = norm(incAth.profile?.name);
    if (!incName) return null;
    const incTags = getTagSet(incAth);
    const incDob = String(incAth.profile?.dob || "").trim();

    if (incDob) {
      const byNameAndDob = targetState.athletes.find(
        (a) => norm(a.profile?.name) === incName && String(a.profile?.dob || "").trim() === incDob
      );
      if (byNameAndDob) return byNameAndDob;
    }

    if (incTags.size > 0) {
      const byNameAndTag = targetState.athletes.find((a) => {
        if (norm(a.profile?.name) !== incName) return false;
        if (hasConflictingDob(a, incAth)) return false;
        const exTags = getTagSet(a);
        for (const t of incTags) {
          if (exTags.has(t)) return true;
        }
        return false;
      });
      if (byNameAndTag) return byNameAndTag;
    }

    if (isShortInitialName(incName)) return null;

    const incDisc = incAth.profile?.disciplineId || "";
    const sameNamePool = targetState.athletes.filter((a) => {
      if (norm(a.profile?.name) !== incName) return false;
      if (hasConflictingDob(a, incAth)) return false;
      if (incDisc && a.profile?.disciplineId && a.profile.disciplineId !== incDisc) return false;
      if (!areYearsCompatible(a, incAth, 2)) return false;
      return true;
    });
    return sameNamePool.length === 1 ? sameNamePool[0] : null;
  };

  const mergeTestSession = (exT, incT) => {
    const incNewer = (incT.updatedAt || 0) >= (exT.updatedAt || 0);
    if (hasVal(incT.weightKg) && (!hasVal(exT.weightKg) || incNewer)) exT.weightKg = incT.weightKg;
    if (hasVal(incT.heightCm) && (!hasVal(exT.heightCm) || incNewer)) exT.heightCm = incT.heightCm;
    if (hasVal(incT.date) && !hasVal(exT.date)) exT.date = incT.date;
    if (hasVal(incT.roundLabel) && !hasVal(exT.roundLabel)) exT.roundLabel = incT.roundLabel;
    if (hasVal(incT.comment) && (!hasVal(exT.comment) || incNewer)) exT.comment = incT.comment;

    exT.activeModules = Array.from(new Set([...(exT.activeModules || []), ...(incT.activeModules || [])]));
    if (Array.isArray(incT.jumpReachVariants) && incT.jumpReachVariants.length) {
      exT.jumpReachVariants = Array.from(new Set([...(exT.jumpReachVariants || []), ...incT.jumpReachVariants]));
    }

    exT.equipment = { ...(exT.equipment || {}) };
    if (hasVal(incT.equipment?.tester) && (!hasVal(exT.equipment.tester) || incNewer)) {
      exT.equipment.tester = incT.equipment.tester;
    }
    exT.moduleEquipment = { ...(exT.moduleEquipment || {}) };
    for (const [mk, mv] of Object.entries(incT.moduleEquipment || {})) {
      if (hasVal(mv) && (!hasVal(exT.moduleEquipment[mk]) || incNewer)) exT.moduleEquipment[mk] = mv;
    }

    exT.metrics = { ...(exT.metrics || {}) };
    for (const [k, v] of Object.entries(incT.metrics || {})) {
      if (hasVal(v) && (!hasVal(exT.metrics[k]) || incNewer)) exT.metrics[k] = v;
    }

    exT.scalarTrials = { ...(exT.scalarTrials || {}) };
    for (const [k, arr] of Object.entries(incT.scalarTrials || {})) {
      if (Array.isArray(arr) && arr.length && (!Array.isArray(exT.scalarTrials[k]) || !exT.scalarTrials[k].length || incNewer)) {
        exT.scalarTrials[k] = [...arr];
      }
    }
    exT.coupledTrials = { ...(exT.coupledTrials || {}) };
    for (const [k, arr] of Object.entries(incT.coupledTrials || {})) {
      if (Array.isArray(arr) && arr.length && (!Array.isArray(exT.coupledTrials[k]) || !exT.coupledTrials[k].length || incNewer)) {
        exT.coupledTrials[k] = JSON.parse(JSON.stringify(arr));
      }
    }

    exT.trialsByModule = { ...(exT.trialsByModule || {}) };
    for (const [modId, incModObj] of Object.entries(incT.trialsByModule || {})) {
      const incTrials = Array.isArray(incModObj?.trials) ? incModObj.trials : [];
      if (!incTrials.length) continue;
      if (!exT.trialsByModule[modId]) {
        exT.trialsByModule[modId] = JSON.parse(JSON.stringify(incModObj));
      } else {
        const exList = Array.isArray(exT.trialsByModule[modId].trials) ? exT.trialsByModule[modId].trials : [];
        for (const tr of incTrials) {
          if (!exList.some((x) => x.id === tr.id)) exList.push(JSON.parse(JSON.stringify(tr)));
        }
        exT.trialsByModule[modId].trials = exList;
      }
    }

    exT.updatedAt = Date.now();
    try { recomputeTestSessionMetrics(exT, targetState.labSettings); } catch {}
  };

  const ensureTeamExistsForTag = (tagStr, sampleAth) => {
    const clean = String(tagStr || "").trim();
    if (!clean) return;
    if (canonicalTeamTagByKey.has(norm(clean)) || canonicalTeamTagByKey.has(normSeason(clean))) return;
    const tCat = inferTeamCategoryFromName({ name: clean });
    const discId = sampleAth?.profile?.disciplineId || (targetState.labSettings?.disciplines?.[0]?.id || "fodbold");
    const newTm = {
      id: uid("team"),
      name: clean,
      tag: clean,
      disciplineId: discId,
      teamCategory: tCat,
      customModules: null
    };
    targetState.labSettings.teams.push(newTm);
    stats.teamsAdded++;
    registerTeamAliases(newTm, clean);
  };

  for (const incAth of incoming.athletes || []) {
    if (!incAth) continue;
    incAth.profile = incAth.profile || {};
    const incomingCanonicalTags = extractIncomingTags(incAth);
    incAth.profile.tags = incomingCanonicalTags;
    incAth.profile.groupTag = incomingCanonicalTags.join(", ");
    incAth.profile.archived = false;

    if (!String(incAth.id || "").startsWith("seed_") && incAth.profile.category === "Eksempel") {
      const inferredCat = inferTeamCategoryFromName({ name: incomingCanonicalTags[0] || "" });
      incAth.profile.category = teamCategoryToDefaultAthleteCategory(inferredCat);
    }
    for (const tg of incomingCanonicalTags) {
      ensureTeamExistsForTag(tg, incAth);
    }

    const match = findMatchingAthlete(incAth);
    if (!match) {
      incAth.id = incAth.id || uid("ath");
      incAth.updatedAt = Date.now();
      revivedAthIds.add(String(incAth.id));
      unmarkAthleteDeleted(incAth.id);
      for (const tst of incAth.tests || []) {
        if (tst?.id) {
          revivedTstIds.add(String(tst.id));
          try { recomputeTestSessionMetrics(tst, targetState.labSettings); } catch {}
        }
      }
      targetState.athletes.push(incAth);
      stats.touchedAthletes.push(incAth);
      stats.athletesAdded++;
      stats.testsAdded += (incAth.tests || []).length;
      continue;
    }

    revivedAthIds.add(String(match.id));
    unmarkAthleteDeleted(match.id);
    if (incAth.id) {
      revivedAthIds.add(String(incAth.id));
      unmarkAthleteDeleted(incAth.id);
    }

    match.profile = match.profile || {};
    match.profile.archived = false;
    const ip = incAth.profile || {};
    if (hasVal(ip.dob) && !hasVal(match.profile.dob)) match.profile.dob = ip.dob;
    if (hasVal(ip.email) && !hasVal(match.profile.email)) match.profile.email = ip.email;
    if (hasVal(ip.sex) && !hasVal(match.profile.sex)) match.profile.sex = ip.sex;
    if (hasVal(ip.category) && (!hasVal(match.profile.category) || match.profile.category === "Eksempel")) {
      match.profile.category = ip.category;
    }
    if (ip.consentAccepted) {
      match.profile.consentAccepted = true;
      match.profile.consentAcceptedAt = match.profile.consentAcceptedAt || ip.consentAcceptedAt || Date.now();
    }

    const existingTags = extractIncomingTags(match);
    const seenTags = new Set(existingTags.map((t) => norm(t)));
    for (const t of incomingCanonicalTags) {
      const nt = norm(t);
      if (nt && !seenTags.has(nt)) {
        seenTags.add(nt);
        existingTags.push(t);
      }
    }
    match.profile.tags = existingTags;
    match.profile.groupTag = existingTags.join(", ");

    match.tests = Array.isArray(match.tests) ? match.tests : [];
    for (const incT of incAth.tests || []) {
      if (!incT) continue;
      if (incT.id) revivedTstIds.add(String(incT.id));
      const incRl = norm(incT.roundLabel || incT.name);
      const exT = match.tests.find((t) => {
        if (incT.id && t.id === incT.id) return true;
        const exRl = norm(t.roundLabel || t.name);
        if (incRl && exRl && incRl === exRl) return true;
        if (!incRl && hasVal(incT.date) && t.date === incT.date) return true;
        return false;
      });
      if (!exT) {
        try { recomputeTestSessionMetrics(incT, targetState.labSettings); } catch {}
        match.tests.push(incT);
        stats.testsAdded++;
      } else {
        if (exT.id) revivedTstIds.add(String(exT.id));
        mergeTestSession(exT, incT);
        stats.testsMerged++;
      }
    }
    match.tests.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    match.updatedAt = Date.now();
    stats.touchedAthletes.push(match);
    stats.athletesMerged++;
  }

  for (const id of revivedAthIds) deletedAthSet.delete(id);
  for (const id of revivedTstIds) deletedTstSet.delete(id);
  targetState.deletedIds.athletes = Array.from(deletedAthSet);
  targetState.deletedIds.tests = Array.from(deletedTstSet);
  if (Array.isArray(targetState.trash?.athletes)) {
    targetState.trash.athletes = targetState.trash.athletes.filter((x) => !revivedAthIds.has(String(x?.athlete?.id || "")));
  }
  if (Array.isArray(targetState.trash?.tests)) {
    targetState.trash.tests = targetState.trash.tests.filter((x) => !revivedTstIds.has(String(x?.test?.id || "")));
  }

  if (Array.isArray(incoming.labSettings?.disciplines)) {
    targetState.labSettings.disciplines = Array.isArray(targetState.labSettings.disciplines) ? targetState.labSettings.disciplines : [];
    for (const incD of incoming.labSettings.disciplines) {
      if (incD?.id && !targetState.labSettings.disciplines.some((d) => d.id === incD.id)) {
        targetState.labSettings.disciplines.push(incD);
      }
    }
  }
  if (Array.isArray(incoming.labSettings?.customTestModules)) {
    targetState.labSettings.customTestModules = Array.isArray(targetState.labSettings.customTestModules) ? targetState.labSettings.customTestModules : [];
    for (const incM of incoming.labSettings.customTestModules) {
      if (incM?.id && !targetState.labSettings.customTestModules.some((m) => m.id === incM.id)) {
        targetState.labSettings.customTestModules.push(incM);
      }
    }
  }
  if (Array.isArray(incoming.labSettings?.knownTeamCategories)) {
    targetState.labSettings.knownTeamCategories = Array.from(new Set([
      ...(targetState.labSettings.knownTeamCategories || []),
      ...incoming.labSettings.knownTeamCategories
    ]));
  }
  if (Array.isArray(incoming.labSettings?.dismissedMergePairs)) {
    targetState.labSettings.dismissedMergePairs = Array.from(new Set([
      ...(targetState.labSettings.dismissedMergePairs || []),
      ...incoming.labSettings.dismissedMergePairs
    ]));
  }
  if (Array.isArray(incoming.labSettings?.doNotMergeIds)) {
    targetState.labSettings.doNotMergeIds = Array.from(new Set([
      ...(targetState.labSettings.doNotMergeIds || []),
      ...incoming.labSettings.doNotMergeIds
    ]));
  }
  return stats;
}
