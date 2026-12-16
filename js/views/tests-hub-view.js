// js/views/tests-hub-view.js — "📋 Tests" v8: Testrunder pr. hold, Drag & Drop stationer, iPad QR + Direkte Hold-fil Import (EzeJump / Timing Gates CSV & Excel) med pålidelig Navne- & UUID-kobling
import {
  getAllTestModules,
  getModuleById,
  splitFieldHeaderParts,
  formatModuleOptionLabel,
  isDefaultFloorIpadModule,
  getDisciplineById,
  getEffectiveModulesForTeam,
  getEffectiveIpadModulesForTeam,
  DEFAULT_TEAM_CATEGORIES,
  getEffectiveTeamSex,
  getEffectiveTeamCategory,
  formatTeamCategoryBadge,
  upsertPlannedRoundOnTeam,
  removePlannedRoundFromTeam,
  recomputeTestSessionMetrics,
  JUMP_REACH_OPTIONS,
  makeJumpReachVariantKey,
  describeJumpReachVariantKey,
  COMMON_JUMP_REACH_PRESETS,
  yoyoLevelShuttleToMeters,
  yoyoMetersToLevelShuttle,
  recordClearedMetricStamp,
  clearFieldTombstoneOnSet,
  normalizeNestedTagPath,
  getNestedTagAncestors,
  tagMatchesFilterOrScope,
  buildHierarchicalTagOptions,
  uid
} from "../storage.js?v=70";
import { renderTagPickerHtml, wireTagPicker } from "../tag-picker.js?v=70";
import { captureCurrentFocusBeforeRender, restorePendingFocus } from "../focus-guard.js?v=70";
import { attachDragSort } from "../dnd-sortable.js?v=70";
import { openForcePlateLiveArena } from "../forceplate-live.js?v=70";
import { openBatchFeedbackModal } from "./overview-report-view.js?v=70";
import { renderTesterComboHtml, wireTesterCombo, registerTesterInSettings } from "../tester-combo.js?v=70";
import {
  parseDelimitedCsvMatrix,
  parseTeamResultMatrix,
  parseTeamAcpBatchFiles,
  isAcpFileList,
  extractDroppedFilesFromDataTransfer,
  rebuildFilteredImportView,
  buildSprintSplitsForModule,
  isoDateToShortDanishRoundLabel,
  applyParsedImportToTeamRound,
  findTeamMergeSuggestions
} from "../ezejump-importer.js?v=70";

let filterTeamCat = ""; // '' | 'VIH' | 'VIES' | 'Gymnasium' | 'Ekstern' | '__none__'
let filterDiscId = "";
let filterTeamSex = ""; // '' | 'Mand' | 'Kvinde' | 'Begge'
let filterTeamId = ""; // '' = Alle hold
let filterRoundYear = "";
let filterSearchText = "";
let testsSortBy = "date"; // 'date' | 'name'
let testsSortDir = "desc"; // 'desc' | 'asc'
const OVERVIEW_ROUNDS_STEP = 40;
let overviewRoundsLimit = OVERVIEW_ROUNDS_STEP;

// Active opened test round (null = Overview of all tests; when set, opens that test round & participant list!)
let openedTestTeamId = "";
let selectedRoundKey = "";
let createRoundTeamId = "";
let pendingDeleteRoundTarget = null; // { teamId, roundKey }

function hasAnyRecordedTestData(t) {
  if (!t) return false;
  if (t.weightKg !== "" && t.weightKg !== null && t.weightKg !== undefined) return true;
  if (t.heightCm !== "" && t.heightCm !== null && t.heightCm !== undefined) return true;
  const m = t.metrics || {};
  for (const v of Object.values(m)) {
    if (v !== "" && v !== null && v !== undefined) return true;
  }
  const st = t.scalarTrials || {};
  for (const arr of Object.values(st)) {
    if (Array.isArray(arr) && arr.some((x) => x !== "" && x !== null && x !== undefined)) return true;
  }
  const ct = t.coupledTrials || {};
  for (const arr of Object.values(ct)) {
    if (Array.isArray(arr) && arr.length > 0) return true;
  }
  const fp = t.trialsByModule || {};
  for (const obj of Object.values(fp)) {
    if (Array.isArray(obj?.trials) && obj.trials.length > 0) return true;
  }
  return false;
}

function formatTeamSexPill(sexVal) {
  if (sexVal === "Mand") return { short: "♂ Mand", bg: "#eff6ff", border: "#bfdbfe", color: "#1d4ed8" };
  if (sexVal === "Kvinde") return { short: "♀ Kvinde", bg: "#fdf2f8", border: "#fbcfe8", color: "#be185d" };
  return { short: "⚥ Begge", bg: "#f0fdf4", border: "#bbf7d0", color: "#15803d" };
}
let activeStationId = "__bio";
let stationJrLegs = "both";
let stationJrArms = "two";
let stationJrApproach = "standing";
let roundAllowedJrVariants = ["jr_both_two_standing", "jr_best_leg_one_three_step"];
let stationTrialCols = 3;
let showCreateRoundForm = false;
let showEditRoundDrawer = false;
let editRoundDraftMods = null;
let editRoundDraftIpad = null;
let pendingRemoveStationId = null;
let confirmingDeleteRound = false;

// EzeJump / CSV Batch Import state
let showBatchImportDrawer = false;
let batchImportShowAllCenterAthletes = false;
let batchImportParsed = null;
let batchImportFileName = "";
let batchImportRoundLabel = "";
let batchImportRoundDate = "";
let batchImportEquipName = "";
let batchImportNewSex = "";
let batchImportBannerMsg = "";

function testMatchesRoundObj(t, rObj) {
  if (!t || !rObj) return false;
  const norm = (s) => String(s || "").trim().toLowerCase();
  const tLbl = norm(t.roundLabel || t.name || "Test #1");
  if (tLbl === rObj.key) return true;
  if (rObj.roundLabel && norm(t.roundLabel) === norm(rObj.roundLabel)) return true;
  if (rObj.name && norm(t.name) === norm(rObj.name)) return true;
  // Also match if `t.name` starts with `rObj.roundLabel` (e.g. "Test #1" vs "Test #1 (2026-12-11)")
  if (rObj.roundLabel && norm(t.name).startsWith(norm(rObj.roundLabel) + " ")) return true;
  return false;
}

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function setTestsHubActiveTeam(teamId) {
  filterTeamCat = "";
  filterDiscId = "";
  filterTeamSex = "";
  filterRoundYear = "";
  filterSearchText = "";
  filterTeamId = teamId || "";
  createRoundTeamId = teamId || "";
  openedTestTeamId = "";
  selectedRoundKey = "";
  pendingDeleteRoundTarget = null;
  pendingRemoveStationId = null;
  showEditRoundDrawer = false;
  showCreateRoundForm = false;
  showBatchImportDrawer = false;
  batchImportParsed = null;
}

export function renderTestsHubView({
  container,
  state,
  onSelectAthleteTest,
  onOpenRoundIpadQr,
  onJumpToTeamMerge,
  onJumpToTeamRosterImport,
  onOpenTrashModal,
  onMutate,
  onClosePage
}) {
  if (!container) return;
  captureCurrentFocusBeforeRender(container);

  const allTeams = state.labSettings?.teams || [];
  const disciplines = state.labSettings?.disciplines || [];
  const allModules = getAllTestModules(state.labSettings);

  const visibleAthletes = (state.athletes || []).filter((a) => {
    if (a.profile?.archived) return false;
    if (!state.labSettings?.showExamples && a.profile?.category === "Eksempel") return false;
    return true;
  });

  const teamCategories = Array.from(new Set([
    ...DEFAULT_TEAM_CATEGORIES,
    ...(state.labSettings?.knownTeamCategories || []),
    ...allTeams.map((t) => getEffectiveTeamCategory(t)).filter(Boolean)
  ]));

  const matchesTeamCatFilter = (tm) => {
    if (!filterTeamCat) return true;
    const ec = getEffectiveTeamCategory(tm);
    return filterTeamCat === "__none__" ? !ec : ec === filterTeamCat;
  };

  // Teams matching category + discipline + sex filter for the filter dropdown
  const teamsMatchingTopFilters = allTeams.filter((tm) => {
    if (!matchesTeamCatFilter(tm)) return false;
    if (filterDiscId && tm.disciplineId !== filterDiscId) return false;
    if (filterTeamSex && getEffectiveTeamSex(tm) !== filterTeamSex) return false;
    return true;
  });
  const thCandidateTags = teamsMatchingTopFilters.map((tm) => String(tm.tag || tm.name || "").trim()).filter(Boolean);
  const thHierTagOpts = buildHierarchicalTagOptions(thCandidateTags);
  const filterTeamByIdObj = filterTeamId ? allTeams.find((t) => t.id === filterTeamId) : null;
  const activeFilterTeamTag = filterTeamByIdObj
    ? String(filterTeamByIdObj.tag || filterTeamByIdObj.name || "").trim()
    : (filterTeamId && filterTeamId.startsWith("tag:") ? filterTeamId.slice(4) : "");

  if (filterTeamId) {
    const validById = teamsMatchingTopFilters.some((t) => t.id === filterTeamId);
    const validByTag = activeFilterTeamTag && thHierTagOpts.some((o) => o.low === normalizeNestedTagPath(activeFilterTeamTag).toLowerCase());
    if (!validById && !validByTag) {
      filterTeamId = "";
    }
  }

  // O(N) single-pass index of visible athletes per normalized team tag + nested ancestor tags
  const membersByTagLow = new Map();
  const addAthToTagIdx = (tagKey, ath) => {
    if (!tagKey) return;
    let arr = membersByTagLow.get(tagKey);
    if (!arr) { arr = []; membersByTagLow.set(tagKey, arr); }
    if (!arr.includes(ath)) arr.push(ath);
  };
  for (const a of visibleAthletes) {
    for (const rawT of (a.profile?.tags || [])) {
      const normT = normalizeNestedTagPath(rawT);
      if (!normT) continue;
      addAthToTagIdx(normT.toLowerCase(), a);
      for (const anc of getNestedTagAncestors(normT)) {
        addAthToTagIdx(anc.toLowerCase(), a);
      }
    }
  }

  // Helper to get members & discovered rounds (including team.plannedRounds on empty teams!) for ANY team in O(team_size)
  const buildRoundsForTeam = (tm) => {
    const tg = normalizeNestedTagPath(tm?.tag || tm?.name || "").toLowerCase();
    const members = (tg && membersByTagLow.get(tg)) || [];
    const rMap = new Map();

    // 1. Seed with plannedRounds stored directly on the team (so empty teams can prepare rounds in advance!)
    for (const pr of (tm?.plannedRounds || [])) {
      const lbl = String(pr.roundLabel || pr.name || "Test #1").trim();
      if (!lbl) continue;
      const key = lbl.toLowerCase();
      if (!rMap.has(key)) {
        const hasIpadArr = Array.isArray(pr.ipadModules);
        rMap.set(key, {
          key,
          teamId: tm.id,
          team: tm,
          teamMembersCount: members.length,
          roundLabel: lbl,
          name: pr.name || lbl,
          date: pr.date || "",
          tester: pr.tester || "",
          modulesSet: new Set(Array.isArray(pr.activeModules) ? pr.activeModules : []),
          ipadModulesSet: new Set(hasIpadArr ? pr.ipadModules : []),
          hasExplicitIpadCfg: hasIpadArr,
          allowedJrVariants: Array.isArray(pr.allowedJrVariants) ? [...pr.allowedJrVariants] : null,
          isPlannedOnTeam: true,
          athletesWithRound: 0,
          testedCount: 0,
          bioDoneCount: 0,
          participantNames: []
        });
      }
    }

    // 2. Merge / overlay test sessions from team members
    for (const ath of members) {
      for (const t of ath.tests || []) {
        const lbl = (t.roundLabel || t.name || "Testrunde").trim();
        const key = lbl.toLowerCase();
        if (!rMap.has(key)) {
          rMap.set(key, {
            key,
            teamId: tm.id,
            team: tm,
            teamMembersCount: members.length,
            roundLabel: t.roundLabel || t.name || "Test #1",
            name: t.name || t.roundLabel || "Test #1",
            date: t.date || "",
            tester: t.equipment?.tester || "",
            modulesSet: new Set(t.activeModules || []),
            ipadModulesSet: new Set(),
            hasExplicitIpadCfg: false,
            athletesWithRound: 0,
            testedCount: 0,
            bioDoneCount: 0,
            participantNames: []
          });
        }
        const rObj = rMap.get(key);
        rObj.athletesWithRound++;
        if (hasAnyRecordedTestData(t)) {
          rObj.testedCount++;
          rObj.participantNames.push(ath.profile?.name || "");
        }
        if (t.weightKg !== "" && t.weightKg !== null && t.weightKg !== undefined) rObj.bioDoneCount++;
        (t.activeModules || []).forEach((m) => rObj.modulesSet.add(m));
        if (Array.isArray(t.ipadModules)) {
          rObj.hasExplicitIpadCfg = true;
          t.ipadModules.forEach((m) => rObj.ipadModulesSet.add(m));
        }
        if (t.date && (!rObj.date || t.date > rObj.date)) rObj.date = t.date;
        if (t.equipment?.tester && !rObj.tester) rObj.tester = t.equipment.tester;
      }
    }
    const list = Array.from(rMap.values()).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    list.forEach((r, idx) => { r.seqIndex = idx + 1; });
    return { members, rounds: list };
  };

  // Build global catalog of all test rounds across teams matching discipline/sex/team filters
  const roundsByTeamId = new Map();
  let allCandidateRounds = [];
  for (const tm of allTeams) {
    const info = buildRoundsForTeam(tm);
    roundsByTeamId.set(tm.id, info);
    if (!matchesTeamCatFilter(tm)) continue;
    if (filterDiscId && tm.disciplineId !== filterDiscId) continue;
    if (filterTeamSex && getEffectiveTeamSex(tm) !== filterTeamSex) continue;
    if (filterTeamId) {
      if (filterTeamId.startsWith("tag:")) {
        if (!tagMatchesFilterOrScope(tm.tag || tm.name || "", filterTeamId.slice(4))) continue;
      } else if (tm.id !== filterTeamId) {
        continue;
      }
    }
    allCandidateRounds.push(...info.rounds);
  }

  const availableYears = Array.from(new Set(allCandidateRounds.map((r) => (r.date || "").slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))).sort().reverse();
  if (filterRoundYear && !availableYears.includes(filterRoundYear)) filterRoundYear = "";

  const qLow = filterSearchText.trim().toLowerCase();

  const filteredOverviewRounds = allCandidateRounds.filter((r) => {
    if (filterRoundYear && !(r.date || "").startsWith(filterRoundYear)) return false;
    if (qLow) {
      const disc = getDisciplineById(r.team?.disciplineId, state.labSettings);
      const hay = `${r.team?.name || ""} ${getEffectiveTeamCategory(r.team)} ${disc?.name || ""} ${r.roundLabel} ${r.name} ${r.date} ${r.tester} ${r.participantNames.join(" ")}`.toLowerCase();
      if (!hay.includes(qLow)) return false;
    }
    return true;
  }).sort((a, b) => {
    if (testsSortBy === "name") {
      const la = `${a.team?.name || ""} — ${a.roundLabel}`;
      const lb = `${b.team?.name || ""} — ${b.roundLabel}`;
      const cmp = la.localeCompare(lb, "da", { numeric: true, sensitivity: "base" });
      return testsSortDir === "asc" ? cmp : -cmp;
    }
    const da = a.date || "0000-00-00";
    const db = b.date || "0000-00-00";
    if (da !== db) return testsSortDir === "asc" ? da.localeCompare(db) : db.localeCompare(da);
    return `${a.team?.name || ""} ${a.roundLabel}`.localeCompare(`${b.team?.name || ""} ${b.roundLabel}`, "da", { numeric: true });
  });

  // Determine whether a specific test round is currently opened (Detail View) or we are in the Tests Overview
  let isTestOpened = Boolean(openedTestTeamId && selectedRoundKey);
  let activeTeam = null;
  let activeTeamInfo = { members: [], rounds: [] };
  let activeRound = null;

  if (isTestOpened) {
    activeTeam = allTeams.find((t) => t.id === openedTestTeamId) || null;
    activeTeamInfo = activeTeam ? (roundsByTeamId.get(activeTeam.id) || buildRoundsForTeam(activeTeam)) : { members: [], rounds: [] };
    activeRound = activeTeamInfo.rounds.find((r) => r.key === selectedRoundKey) || null;
    if (!activeTeam || !activeRound) {
      isTestOpened = false;
      openedTestTeamId = "";
      selectedRoundKey = "";
    }
  }

  // Fallback team for "+ Ny runde" or "⬆️ Importér" when triggered from Overview
  if (!activeTeam) {
    if (createRoundTeamId && allTeams.some((t) => t.id === createRoundTeamId)) {
      activeTeam = allTeams.find((t) => t.id === createRoundTeamId);
    } else if (filterTeamId && allTeams.some((t) => t.id === filterTeamId)) {
      activeTeam = allTeams.find((t) => t.id === filterTeamId);
    } else {
      activeTeam = teamsMatchingTopFilters[0] || allTeams[0] || null;
    }
    if (activeTeam) {
      createRoundTeamId = activeTeam.id;
      activeTeamInfo = roundsByTeamId.get(activeTeam.id) || buildRoundsForTeam(activeTeam);
    }
  }

  const selectedTeamId = activeTeam?.id || "";
  const teamDisc = activeTeam ? getDisciplineById(activeTeam.disciplineId, state.labSettings) : null;
  const stdMods = getEffectiveModulesForTeam(activeTeam, state.labSettings);
  const teamMembers = activeTeamInfo.members;
  const allRoundsForTeam = activeTeamInfo.rounds;
  const roundsList = allRoundsForTeam;
  const mergeSuggestions = [];

  const visibleTeamMembers = (isTestOpened && qLow && teamMembers.some((a) => (a.profile?.name || "").toLowerCase().includes(qLow)))
    ? teamMembers.filter((a) => (a.profile?.name || "").toLowerCase().includes(qLow))
    : teamMembers;
  if (activeRound) {
    const foundAllowed = new Set();
    for (const a of teamMembers) {
      for (const t of a.tests || []) {
        if (testMatchesRoundObj(t, activeRound) && Array.isArray(t.allowedJrVariants)) {
          t.allowedJrVariants.forEach((vk) => foundAllowed.add(vk));
        }
      }
    }
    if (foundAllowed.size > 0) {
      roundAllowedJrVariants = Array.from(foundAllowed);
    } else if (Array.isArray(activeRound.allowedJrVariants) && activeRound.allowedJrVariants.length) {
      roundAllowedJrVariants = [...activeRound.allowedJrVariants];
    }
  }
  const trashTotalCount = (state.trash?.athletes?.length || 0) + (state.trash?.tests?.length || 0) + (state.trash?.rounds?.length || 0);
  const roundModIds = activeRound ? Array.from(activeRound.modulesSet) : [...stdMods];
  const roundIpadModIds = activeRound
    ? (activeRound.hasExplicitIpadCfg
        ? roundModIds.filter((id) => activeRound.ipadModulesSet.has(id))
        : roundModIds.filter((id) => isDefaultFloorIpadModule(id, state.labSettings)))
    : getEffectiveIpadModulesForTeam(activeTeam, state.labSettings);

  const renderCategorizedRoundBuilder = (prefix, activeIds, ipadIds) => {
    const groups = [
      { title: "🟦 Springmåtte & Jump & Reach", filter: (m) => m.surfaceType === "jump_mat" || m.surfaceType === "jump_reach" },
      { title: "⏱️ Tidtagning & Yo-Yo", filter: (m) => m.surfaceType === "timing" || m.surfaceType === "yoyo" || m.surfaceType === "custom" },
      { title: "⚖️ Kraftplatform (.acp)", filter: (m) => m.surfaceType === "force_plate" }
    ];
    return `
      <div class="round-cat-grid mt-6">
        ${groups.map((grp) => {
          const mods = allModules.filter(grp.filter);
          if (!mods.length) return "";
          return `
            <div class="round-cat-box">
              <div class="round-cat-title">${grp.title}</div>
              ${mods.map((m) => {
                const isOn = activeIds.includes(m.id);
                const isStd = stdMods.includes(m.id);
                const onIpad = ipadIds.includes(m.id);
                return `
                  <div class="round-mod-row ${isOn ? "is-on" : ""}" data-bprefix="${prefix}" data-bmod="${esc(m.id)}">
                    <label class="checkbox-inline" style="font-weight:${isOn ? "800" : "500"};color:#0f1d2d;flex:1;min-width:0;align-items:flex-start;">
                      <input type="checkbox" class="${prefix}-mod-chk" value="${esc(m.id)}" ${isOn ? "checked" : ""} style="margin-top:3px;" />
                      <div class="mod-title-stack">
                        <span style="font-size:12.5px;">${isStd ? "★ " : ""}${esc(m.name)}</span>
                        ${m.subtitle ? `<span class="mod-sub-desc" style="font-size:10.5px;">${esc(m.subtitle)}</span>` : ""}
                      </div>
                    </label>
                    <label class="round-ipad-pill-toggle ${isOn && onIpad ? "is-ipad-on" : ""}" style="${isOn ? "" : "opacity:0.35;pointer-events:none;"}" title="Skal denne test komme frem til indtastning på Gulv-iPad'en?">
                      <input type="checkbox" class="${prefix}-ipad-chk" value="${esc(m.id)}" ${onIpad ? "checked" : ""} hidden />
                      <span>📱 iPad</span>
                    </label>
                  </div>
                `;
              }).join("")}
            </div>
          `;
        }).join("")}
      </div>
    `;
  };

  if (activeStationId !== "__bio" && !roundModIds.includes(activeStationId)) {
    activeStationId = "__bio";
  }

  const activeMod = activeStationId !== "__bio" ? getModuleById(activeStationId, state.labSettings) : null;
  const activeJrVariantKey = makeJumpReachVariantKey(stationJrLegs, stationJrArms, stationJrApproach);

  let editFields = activeMod ? (activeMod.fields || []).filter((f) => f.editable && !f.derived) : [];
  if (activeMod?.isJumpReachCard) {
    editFields = [{ key: activeJrVariantKey, label: describeJumpReachVariantKey(activeJrVariantKey), unit: "cm", dec: 1, dir: "higher", editable: true }];
  }
  const derivedFields = activeMod ? (activeMod.fields || []).filter((f) => f.derived) : [];
  const useMultiTrialFloorCols = Boolean(activeMod?.multiTrialScalar && editFields.length === 1 && !activeMod?.isYoyoCard);

  // Build list of other non-team athletes ONLY when user explicitly toggles cross-team search (or if a specific row matched someone outside the team)
  const teamMemberIdSet = new Set(teamMembers.map((tm) => tm.id));
  const allOtherCenterAthletes = showBatchImportDrawer
    ? (state.athletes || [])
        .filter((a) => !a.profile?.archived && a.profile?.category !== "Eksempel" && !teamMemberIdSet.has(a.id))
        .sort((a, b) => String(a.profile?.name || "").localeCompare(String(b.profile?.name || ""), "da"))
    : [];
  const otherCenterById = new Map(allOtherCenterAthletes.map((a) => [a.id, a]));
  const sortedTeamMembers = [...teamMembers].sort((a, b) => String(a.profile?.name || "").localeCompare(String(b.profile?.name || ""), "da"));

  container.innerHTML = `
    <!-- Sticky Top Filter Bar: Two-Stage Tests Overview vs Opened Test Round -->
    <div class="sticky-hub-deck">
      <div class="hub-filter-bar-card">
        ${!isTestOpened ? `
          <div class="hub-filter-row">
            <span class="hub-page-badge">📋 Tests (${filteredOverviewRounds.length})</span>

            <input id="thSearchInp" type="search" class="text-input hub-search-inp" placeholder="Søg test, hold eller elev..." value="${esc(filterSearchText)}" />

            <select id="thTeamCatFilterSel" class="select-input hub-sel-xs" style="font-weight:800;${filterTeamCat ? "border-color:#0284c7;background:#f0f9ff;" : ""}">
              <option value="">🏫 Alle kategorier</option>
              ${teamCategories.map((c) => `<option value="${esc(c)}" ${filterTeamCat === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
              <option value="__none__" ${filterTeamCat === "__none__" ? "selected" : ""}>Uden kategori</option>
            </select>

            <select id="thDiscFilterSel" class="select-input hub-sel-sm" style="font-weight:700;">
              <option value="">🏅 Alle discipliner</option>
              ${disciplines.map((d) => `<option value="${esc(d.id)}" ${filterDiscId === d.id ? "selected" : ""}>${esc(d.emoji || "")} ${esc(d.name)}</option>`).join("")}
            </select>

            <select id="thSexFilterSel" class="select-input hub-sel-xs" style="font-weight:700;${filterTeamSex ? "border-color:#0284c7;background:#f0f9ff;" : ""}">
              <option value="">👥 Alle køn</option>
              <option value="Mand" ${filterTeamSex === "Mand" ? "selected" : ""}>♂ Drenge / Mænd</option>
              <option value="Kvinde" ${filterTeamSex === "Kvinde" ? "selected" : ""}>♀ Piger / Kvinder</option>
              <option value="Begge" ${filterTeamSex === "Begge" ? "selected" : ""}>⚥ Begge køn</option>
            </select>

            ${renderTagPickerHtml({
              id: "thTeamSelect",
              value: activeFilterTeamTag,
              allLabel: `🏟️ Alle hold (${teamsMatchingTopFilters.length})`
            })}

            ${availableYears.length > 1 ? `
              <select id="thYearFilterSel" class="select-input hub-sel-xs" style="font-weight:700;">
                <option value="">📅 Alle år</option>
                ${availableYears.map((yr) => `<option value="${esc(yr)}" ${filterRoundYear === yr ? "selected" : ""}>📅 ${esc(yr)}</option>`).join("")}
              </select>
            ` : ""}

            <div class="sort-pill-group" role="group" aria-label="Sortér tests">
              <button type="button" id="thSortDatePill" class="sort-pill-btn ${testsSortBy === "date" ? "is-active" : ""}" title="Sortér efter testdato">
                📅 Dato ${testsSortBy === "date" ? (testsSortDir === "desc" ? "↓" : "↑") : ""}
              </button>
              <button type="button" id="thSortNamePill" class="sort-pill-btn ${testsSortBy === "name" ? "is-active" : ""}" title="Sortér alfabetisk på hold & testnavn">
                🔤 Navn ${testsSortBy === "name" ? (testsSortDir === "asc" ? "A–Å" : "Å–A") : ""}
              </button>
            </div>

            <div class="hub-filter-right">
              <button type="button" id="thOpenNewRoundBtn" class="btn ${showCreateRoundForm ? "btn-primary" : "btn-secondary"} btn-sm">
                + Ny runde
              </button>
              <button type="button" id="thToggleBatchImportTopBtn" class="btn ${showBatchImportDrawer ? "btn-primary" : "btn-accent"} btn-sm" title="Importér EzeJump, Swift Speedlight eller CSV/Excel">
                ⬆️ Importér
              </button>
              <button type="button" id="thOpenTrashBtn" class="btn btn-ghost btn-xs" style="font-weight:700;" title="Åbn Papirkurv">
                🗑️ Papirkurv${trashTotalCount ? ` (${trashTotalCount})` : ""}
              </button>
              <button type="button" id="thCloseBtn" class="btn btn-ghost btn-xs hub-close-x">✕</button>
            </div>
          </div>
        ` : `
          <!-- Detail Mode Header when clicked into a specific Test Round -->
          <div class="hub-filter-row">
            <button type="button" id="thBackToTestsOverviewBtn" class="btn btn-secondary btn-sm" style="font-weight:800;border-color:#93c5fd;background:#eff6ff;color:#0f5c8a;">
              ← Alle tests
            </button>
            <span class="hub-page-badge" style="display:inline-flex;align-items:center;gap:7px;">
              <span>${esc(teamDisc?.emoji || "🏟️")} ${esc(activeTeam?.name || "")}</span>
              <span style="opacity:0.4;">·</span>
              <span style="color:#0f5c8a;">${esc(activeRound?.roundLabel || "")}</span>
            </span>
            <span id="thTopRoundTestedBadge" class="badge" style="background:${activeRound.testedCount >= teamMembers.length && teamMembers.length > 0 ? "#dcfce7" : "#e0f2fe"};color:${activeRound.testedCount >= teamMembers.length && teamMembers.length > 0 ? "#166534" : "#075985"};border:1px solid ${activeRound.testedCount >= teamMembers.length && teamMembers.length > 0 ? "#86efac" : "#bae6fd"};font-weight:800;">
              👥 ${activeRound.testedCount} / ${teamMembers.length} har taget testen
            </span>

            <input id="thSearchInp" type="search" class="text-input hub-search-inp" placeholder="Søg deltager på holdet..." value="${esc(filterSearchText)}" />

            <div class="hub-filter-right">
              <button type="button" id="thOpenNewRoundBtn" class="btn ${showCreateRoundForm ? "btn-primary" : "btn-secondary"} btn-sm">
                + Ny runde
              </button>
              <button type="button" id="thToggleBatchImportTopBtn" class="btn ${showBatchImportDrawer ? "btn-primary" : "btn-accent"} btn-sm">
                ⬆️ Importér
              </button>
              ${activeTeam ? `
                <div class="dl-dd-wrap">
                  <button type="button" id="thDownloadMenuBtn" class="btn btn-secondary btn-sm" title="Download feedbackark for hele ${esc(activeTeam.name)}">
                    📥 Download ▾
                  </button>
                  <div id="thDownloadMenu" class="dl-dd-menu hidden">
                    <button type="button" class="dl-dd-item th-batch-fb-btn" data-fbmode="pdf">
                      <span>🖨️</span>
                      <div>Samlet A4 PDF / Print<small>Alle på holdet i én PDF</small></div>
                    </button>
                    <button type="button" class="dl-dd-item th-batch-fb-btn" data-fbmode="zip">
                      <span>📦</span>
                      <div>Enkelte PNG'er (ZIP)<small>Ét billede pr. elev til Viggo</small></div>
                    </button>
                  </div>
                </div>
              ` : ""}
              <button type="button" id="thOpenTrashBtn" class="btn btn-ghost btn-xs" style="font-weight:700;">
                🗑️ Papirkurv${trashTotalCount ? ` (${trashTotalCount})` : ""}
              </button>
              ${mergeSuggestions.length ? `
                <button type="button" id="thGotoMergeBtn" class="btn btn-secondary btn-xs" style="border-color:#c084fc;background:#faf5ff;color:#6b21a8;font-weight:800;">
                  🔀 ${mergeSuggestions.length} dubletter
                </button>
              ` : ""}
              <button type="button" id="thCloseBtn" class="btn btn-ghost btn-xs hub-close-x">✕</button>
            </div>
          </div>

          ${roundsList.length > 1 ? `
            <div class="hub-chip-subrow" style="justify-content:space-between;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:11px;font-weight:800;color:#64748b;text-transform:uppercase;margin-right:2px;">
                  Holdets runder (${roundsList.length}):
                </span>
                ${roundsList.map((r, i) => {
                  const isAct = r.key === selectedRoundKey && !showCreateRoundForm;
                  return `
                    <div class="round-pill-wrap ${isAct ? "is-active" : ""}">
                      <button type="button" class="round-pill-select-btn" data-pickround="${esc(r.key)}" data-pickteam="${esc(activeTeam.id)}">
                        #${i + 1} ${esc(r.roundLabel)} <span style="font-size:10.8px;opacity:0.85;">(${r.testedCount}/${teamMembers.length})</span>
                      </button>
                      <button type="button" class="round-pill-del-btn" data-askdelround="${esc(r.key)}" data-askdelteam="${esc(activeTeam.id)}" title="Slet testrunden '${esc(r.roundLabel)}' (flyttes i Papirkurv)">×</button>
                    </div>
                  `;
                }).join("")}
              </div>
              <span class="badge badge-neutral">${visibleTeamMembers.length}${visibleTeamMembers.length !== teamMembers.length ? `/${teamMembers.length}` : ""} deltagere vist</span>
            </div>
          ` : ""}
        `}

        ${pendingDeleteRoundTarget ? (() => {
          const delTeam = allTeams.find((t) => t.id === pendingDeleteRoundTarget.teamId);
          const delTeamInfo = delTeam ? roundsByTeamId.get(delTeam.id) : null;
          const delR = delTeamInfo?.rounds?.find((r) => r.key === pendingDeleteRoundTarget.roundKey);
          if (!delTeam || !delR) return "";
          return `
            <div class="flex-between mt-8" style="background:#fef2f2;border:1.5px solid #ef4444;border-radius:8px;padding:7px 12px;color:#991b1b;font-size:12.5px;">
              <span>🗑️ Vil du slette testrunden <strong>"${esc(delR.roundLabel)}" (${esc(delR.date || "–")})</strong> på <strong>${esc(delTeam.name)}</strong>? <em>(Lægges i Papirkurven, så den altid kan gendannes).</em></span>
              <div class="btn-group">
                <button type="button" id="thCancelTopDelRoundBtn" class="btn btn-ghost btn-xs">Annuller</button>
                <button type="button" id="thConfirmTopDelRoundBtn" class="btn btn-danger btn-xs">Ja, flyt runde til Papirkurv</button>
              </div>
            </div>
          `;
        })() : ""}
      </div>
    </div>

    ${batchImportBannerMsg ? `
      <div class="lac-baseline-notice info mt-8 mb-8 flex-between">
        <span><strong>${esc(batchImportBannerMsg)}</strong></span>
        <button type="button" id="thDismissImportMsgBtn" class="btn btn-ghost btn-xs">✕</button>
      </div>
    ` : ""}

    <!-- EzeJump / Timing Gates Team Batch Import & Reliable Name-Linking Drawer -->
    ${showBatchImportDrawer ? `
      <div class="ezejump-import-drawer mt-8 mb-12">
        <div class="flex-between mb-10">
          <div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <h2 style="margin:0;font-size:16px;color:#0f1d2d;">📥 Importér Hold-resultater</h2>
              ${!isTestOpened ? `
                <select id="ezeTargetTeamSel" class="select-input" style="width:auto;min-width:200px;height:30px;font-size:12.5px;font-weight:800;border-color:#0284c7;background:#f0f9ff;">
                  ${allTeams.map((tm) => `<option value="${esc(tm.id)}" ${tm.id === activeTeam?.id ? "selected" : ""}>🏟️ ${esc(tm.name)}</option>`).join("")}
                </select>
              ` : `<span class="badge badge-tag-pill">🏟️ ${esc(activeTeam?.name || "")}</span>`}
            </div>
            <div class="help-text">
              Upload <strong>mange .acp / .acp2-filer på én gang</strong> (IMTP, CMJ, SJ, Abalakov, Drop Jump — opretter automatisk nye personer og samler flere forsøg pr. test) eller vælg en <strong>EzeJump / Speedlight / CSV / Excel</strong>-fil.
            </div>
          </div>
          <button type="button" id="ezeCloseDrawerBtn" class="btn btn-ghost btn-sm">✕ Luk</button>
        </div>

        <div class="acp-dropzone mb-12" id="ezeDropZone" style="flex-wrap:wrap;gap:10px;">
          <div>
            <strong style="font-size:13px;">
              ${batchImportParsed?.isAcpBatchFormat
                ? `⚖️ ${batchImportParsed.fileCount} .acp-fil${batchImportParsed.fileCount === 1 ? "" : "er"} indlæst (${batchImportParsed.athletes.length} personer${batchImportParsed.acp2MatchedCount ? ` · ${batchImportParsed.acp2MatchedCount} m. .acp2` : ""}) — slip flere for at lægge oveni`
                : batchImportFileName
                ? `📄 Indlæst fil: ${esc(batchImportFileName)}`
                : "Slip en mappe/bunke .acp & .acp2 kraftplatform-filer — eller EzeJump / Speedlight / Excel / CSV her"}
            </strong>
            <div class="help-text">
              ${batchImportParsed?.parseErrors?.length
                ? `<span style="color:#b45309;font-weight:700;">⚠️ ${batchImportParsed.parseErrors.length} fil(er) sprunget over: ${esc(batchImportParsed.parseErrors.slice(0, 2).join(" · "))}</span>`
                : "Læser automatisk udøvernavn, testtype, dato og kropsvægt fra .acp-filerne, opretter manglende personer på holdet og samler flere forsøg pr. test."}
            </div>
          </div>
          <div class="btn-group">
            <label class="btn btn-primary btn-sm" style="cursor:pointer;">
              ${batchImportParsed?.isAcpBatchFormat ? "+ Tilføj flere .acp-filer" : "⚖️ Upload .acp / .acp2 filer"}
              <input id="ezeAcpBatchInput" type="file" accept=".acp,.acp2,.txt" multiple hidden />
            </label>
            <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
              📂 Vælg CSV / Excel-fil
              <input id="ezeFileInput" type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" hidden />
            </label>
          </div>
        </div>

        ${batchImportParsed ? (() => {
          const p = batchImportParsed;
          const cntId = p.athletes.filter((a) => a.matchConfidence === "id").length;
          const cntEx = p.athletes.filter((a) => a.matchConfidence === "exact").length;
          const cntFz = p.athletes.filter((a) => a.matchConfidence === "fuzzy").length;
          const cntAmb = p.athletes.filter((a) => a.matchConfidence === "ambiguous").length;
          const cntNew = p.athletes.filter((a) => a.matchedAthleteId === "__create_new__").length;

          return `
            <!-- Multi-Date Selector Card (shown automatically for multi-date exports like Swift Speedlight!) -->
            ${p.availableDates && p.availableDates.length > 1 ? `
              <div class="eze-dates-card mb-12">
                <div class="flex-between mb-8" style="gap:10px;flex-wrap:wrap;">
                  <div>
                    <strong style="font-size:12.5px;color:#0f5c8a;">📅 Filen indeholder ${p.availableDates.length} forskellige testdatoer${p.detectedSquadName ? ` (${esc(p.detectedSquadName)})` : ""}:</strong>
                    <div class="help-text">Nyeste dato er valgt som standard. Klik på flere datoer hvis en testrunde strakte sig over 2 dage — eller slå <strong>Historisk multi-runde</strong> til for at oprette en separat testrunde pr. dato!</div>
                  </div>
                  <div class="btn-group">
                    <button type="button" class="btn btn-xs ${!p.multiRoundPerDateMode ? "btn-primary" : "btn-secondary"}" id="ezeModeSingleRoundBtn">1 samlet testrunde</button>
                    <button type="button" class="btn btn-xs ${p.multiRoundPerDateMode ? "btn-primary" : "btn-secondary"}" id="ezeModeMultiRoundBtn">📚 Opret 1 testrunde pr. valgt dato</button>
                    <button type="button" class="btn btn-ghost btn-xs" id="ezeSelectAllDatesBtn">Vælg alle datoer</button>
                  </div>
                </div>
                <div class="eze-date-pills">
                  ${p.availableDates.map((dObj) => {
                    const isSel = (p.selectedDates || []).includes(dObj.isoDate);
                    return `
                      <button type="button" class="eze-date-pill ${isSel ? "is-selected" : ""}" data-ezedate="${esc(dObj.isoDate)}">
                        <span>${isSel ? "✓ " : ""}${esc(dObj.suggestedRoundLabel)} (${esc(dObj.isoDate)})</span>
                        <span class="edp-cnt">${dObj.rowCount}</span>
                      </button>
                    `;
                  }).join("")}
                </div>
              </div>
            ` : ""}

            <!-- Target Round, Date, Equipment & Name-Cleaning Row -->
            <div class="field-group-row mb-12" style="background:#f1f5f9;padding:10px 12px;border-radius:9px;border:1px solid #cbd5e1;">
              ${!(p.multiRoundPerDateMode && (p.selectedDates?.length || 0) > 1) ? `
                <div class="compact-field" style="flex:1 1 170px;">
                  <label>GEM I TESTRUNDE (ELLER NY RUNDE)</label>
                  <input id="ezeRoundLblInp" type="text" class="compact-input" style="width:100%;" value="${esc(batchImportRoundLabel)}" placeholder="f.eks. Dec '26" />
                </div>
                <div class="compact-field" style="flex:0.8 1 132px;">
                  <label>TESTDATO</label>
                  <input id="ezeRoundDateInp" type="date" class="compact-input" style="width:100%;" value="${esc(batchImportRoundDate)}" />
                </div>
              ` : `
                <div class="compact-field" style="flex:1.8 1 260px;justify-content:center;">
                  <span class="badge badge-success" style="padding:6px 11px;font-size:12px;">
                    📚 Opretter/opdaterer automatisk <strong>${p.selectedDates.length} separate testrunder</strong> (${p.selectedDates.slice().sort().map(isoDateToShortDanishRoundLabel).join(" → ")})
                  </span>
                </div>
              `}
              <div class="compact-field" style="flex:0.85 1 145px;">
                <label>UDSTYR (VALGFRIT)</label>
                <input id="ezeEquipInp" type="text" class="compact-input" style="width:100%;" value="${esc(batchImportEquipName)}" placeholder="f.eks. Swift Speedlight" />
              </div>
              <div class="compact-field" style="width:128px;">
                <label>KØN PÅ NYE SPILLERE</label>
                <select id="ezeNewSexSel" class="compact-input" style="width:100%;padding:5px 6px;">
                  <option value="Mand" ${batchImportNewSex === "Mand" ? "selected" : ""}>♂ Mand / Dreng</option>
                  <option value="Kvinde" ${batchImportNewSex === "Kvinde" ? "selected" : ""}>♀ Kvinde / Pige</option>
                </select>
              </div>
              ${p.detectedAlphaOrderPrefix ? `
                <div class="compact-field" style="flex:1.1 1 210px;justify-content:center;padding-top:12px;">
                  <label class="checkbox-inline" style="font-weight:800;color:#0f1d2d;">
                    <input type="checkbox" id="ezeStripAlphaPrefixChk" ${p.stripAlphaPrefixEnabled ? "checked" : ""} />
                    <span>✨ Fjern sorterings-bogstav (A, B... Zzz)</span>
                  </label>
                </div>
              ` : ""}
              ${p.detectedSharedPrefix ? `
                <div class="compact-field" style="flex:1 1 180px;justify-content:center;">
                  <span class="badge badge-neutral" style="padding:5px 10px;">
                    ✨ Hold-præfiks <strong>"${esc(p.detectedSharedPrefix)}"</strong> fjernet automatisk
                  </span>
                </div>
              ` : ""}
            </div>

            <!-- Activity -> Test Module Mapping Cards -->
            <div class="mb-12">
              <div style="font-size:11.5px;font-weight:800;text-transform:uppercase;color:#0f5c8a;margin-bottom:6px;">
                1. Fundne tests i filen (${p.activities.length}) — vælg hvilken test i systemet de skal gemmes under:
              </div>
              <div class="eze-act-map-grid">
                ${p.activities.map((act, aIdx) => `
                  <div class="eze-act-card">
                    <div class="flex-between">
                      <strong>⚡ "${esc(act.activityTitle)}"</strong>
                      <span class="badge badge-neutral">${act.trialCount} hop/rækker</span>
                    </div>
                    <select class="select-input eze-act-target-sel" data-aidx="${aIdx}" style="height:31px;font-size:12px;font-weight:700;">
                      <option value="__ignore__" ${act.targetModuleId === "__ignore__" ? "selected" : ""}>🚫 Ignorér denne aktivitet</option>
                      <optgroup label="★ Holdets standardtests">
                        ${stdMods.map((id) => getModuleById(id, state.labSettings)).filter(Boolean).map((m) => `
                          <option value="${esc(m.id)}" ${act.targetModuleId === m.id ? "selected" : ""}>★ ${esc(formatModuleOptionLabel(m))}</option>
                        `).join("")}
                      </optgroup>
                      <optgroup label="Øvrige tests i kataloget">
                        ${allModules.filter((m) => !stdMods.includes(m.id)).map((m) => `
                          <option value="${esc(m.id)}" ${act.targetModuleId === m.id ? "selected" : ""}>${esc(formatModuleOptionLabel(m))}</option>
                        `).join("")}
                      </optgroup>
                    </select>
                  </div>
                `).join("")}
              </div>
            </div>

            <!-- Athlete Name & ID Matching Table -->
            <div class="mb-12">
              <div class="flex-between mb-6" style="gap:8px;flex-wrap:wrap;">
                <div style="font-size:11.5px;font-weight:800;text-transform:uppercase;color:#0f5c8a;">
                  2. Navne-kobling (${p.athletes.length} personer i filen) — klik på et enkelt forsøg for at slå fejlforsøg til/fra:
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                  ${allOtherCenterAthletes.length ? `
                    <label class="checkbox-inline" style="font-size:11.5px;font-weight:700;color:#475569;" title="Som standard vises kun holdets egne ${sortedTeamMembers.length} spillere i dropdown-listen, så du slipper for at scrolle gennem ${allOtherCenterAthletes.length} udøvere fra andre årgange.">
                      <input type="checkbox" id="ezeShowAllCenterChk" ${batchImportShowAllCenterAthletes ? "checked" : ""} />
                      <span>Vis også andre hold i dropdown (${allOtherCenterAthletes.length})</span>
                    </label>
                  ` : ""}
                  <div style="display:flex;gap:5px;flex-wrap:wrap;">
                    ${cntId ? `<span class="eze-match-badge m-id">🔗 ${cntId} ID-match</span>` : ""}
                    ${cntEx ? `<span class="eze-match-badge m-exact">✓ ${cntEx} Eksakt</span>` : ""}
                    ${cntFz ? `<span class="eze-match-badge m-fuzzy">⚡ ${cntFz} Foreslået</span>` : ""}
                    ${cntAmb ? `<span class="eze-match-badge m-ambiguous">⚠️ ${cntAmb} Tjek navn</span>` : ""}
                    ${cntNew ? `<span class="eze-match-badge m-new">➕ ${cntNew} Oprettes som nye</span>` : ""}
                  </div>
                </div>
              </div>

              <div class="table-responsive" style="max-height:460px;overflow-y:auto;border:1px solid #cbd5e1;border-radius:10px;background:#ffffff;">
                <table class="data-table">
                  <thead style="position:sticky;top:0;z-index:5;">
                    <tr>
                      <th>Navn i fil</th>
                      <th>Status</th>
                      <th>Kobl til person på ${esc(activeTeam?.name || "holdet")}</th>
                      ${p.activities.map((act) => `<th>${esc(act.activityTitle)} (klik for til/fra)</th>`).join("")}
                    </tr>
                  </thead>
                  <tbody>
                    ${p.athletes.map((imp, rIdx) => {
                      const badgeCls = imp.matchedAthleteId === "__skip__" ? "m-skip"
                        : imp.matchedAthleteId === "__create_new__" ? (imp.matchConfidence === "ambiguous" ? "m-ambiguous" : "m-new")
                        : imp.matchConfidence === "id" ? "m-id"
                        : imp.matchConfidence === "exact" ? "m-exact" : "m-fuzzy";

                      return `
                        <tr>
                          <td>
                            <strong style="font-size:13px;">${esc(imp.cleanName)}</strong>
                            ${imp.rawName !== imp.cleanName ? `<div class="help-text" style="font-size:10.5px;">Fil: ${esc(imp.rawName)}</div>` : ""}
                          </td>
                          <td>
                            <span class="eze-match-badge ${badgeCls}">${esc(imp.matchReason)}</span>
                          </td>
                          <td style="min-width:250px;">
                            <select class="select-input eze-ath-target-sel" data-ridx="${rIdx}" style="height:30px;font-size:12px;font-weight:700;">
                              <option value="__create_new__" ${imp.matchedAthleteId === "__create_new__" ? "selected" : ""}>➕ Opret som ny på holdet</option>
                              <option value="__skip__" ${imp.matchedAthleteId === "__skip__" ? "selected" : ""}>🚫 Spring over (importér ikke)</option>
                              ${sortedTeamMembers.length ? `
                                <optgroup label="🏟️ Spillere på ${esc(activeTeam?.name || "holdet")} (${sortedTeamMembers.length})">
                                  ${sortedTeamMembers.map((tmAth) => `
                                    <option value="${esc(tmAth.id)}" ${imp.matchedAthleteId === tmAth.id ? "selected" : ""}>
                                      👤 ${esc(tmAth.profile?.name)}
                                    </option>
                                  `).join("")}
                                </optgroup>
                              ` : ""}
                              ${!batchImportShowAllCenterAthletes && otherCenterById.has(imp.matchedAthleteId) ? (() => {
                                const oAth = otherCenterById.get(imp.matchedAthleteId);
                                return `
                                  <optgroup label="Valgt fra andet hold">
                                    <option value="${esc(oAth.id)}" selected>
                                      ${esc(oAth.profile?.name)} (${esc(oAth.profile?.groupTag || "intet hold")})
                                    </option>
                                  </optgroup>
                                `;
                              })() : ""}
                              ${batchImportShowAllCenterAthletes && allOtherCenterAthletes.length ? `
                                <optgroup label="Øvrige udøvere i testcentret (${allOtherCenterAthletes.length})">
                                  ${allOtherCenterAthletes.map((oAth) => `
                                    <option value="${esc(oAth.id)}" ${imp.matchedAthleteId === oAth.id ? "selected" : ""}>
                                      ${esc(oAth.profile?.name)} (${esc(oAth.profile?.groupTag || "intet hold")})
                                    </option>
                                  `).join("")}
                                </optgroup>
                              ` : ""}
                            </select>
                            ${imp.matchedAthleteId === "__create_new__" ? `
                              <input type="text" class="compact-input eze-newname-inp mt-4" data-ridx="${rIdx}" style="width:100%;height:26px;font-size:11.5px;" value="${esc(imp.newAthleteName || imp.cleanName)}" placeholder="Navn ved oprettelse..." />
                            ` : ""}
                          </td>

                          ${p.activities.map((act) => {
                            const trials = imp.activities?.[act.activityTitle] || [];
                            if (!trials.length || act.targetModuleId === "__ignore__") return `<td><span class="help-text">–</span></td>`;
                            const targetMod = getModuleById(act.targetModuleId, state.labSettings);
                            const lowerIsBetter = targetMod?.category === "sprint" || /sprint|agility|\d+\s*m/i.test(act.activityTitle);
                            const isForcePeak = targetMod?.id === "imtp" || trials.some((t) => typeof t.forcePeakN === "number" && t.forcePeakN > 0);
                            const unitSuffix = isForcePeak ? " N" : (lowerIsBetter ? "s" : " cm");
                            const dec = isForcePeak ? 0 : (lowerIsBetter ? 2 : 1);

                            const getPrimaryNum = (tr) => {
                              if (isForcePeak && typeof tr.forcePeakN === "number") return tr.forcePeakN;
                              if (typeof tr.jumpHeight === "number") return tr.jumpHeight;
                              if (typeof tr.totalTimeSec === "number") return tr.totalTimeSec;
                              if (tr.namedSplits) return tr.namedSplits.sprint_30m ?? tr.namedSplits.sprint_20m ?? tr.namedSplits.sprint_10m ?? tr.namedSplits.sprint_5m;
                              return tr.rsi ?? null;
                            };

                            const activeNums = trials.filter((t) => !t.excluded).map(getPrimaryNum).filter((v) => typeof v === "number" && v > 0);
                            const bestVal = activeNums.length
                              ? (lowerIsBetter ? Math.min(...activeNums) : Math.max(...activeNums))
                              : null;

                            return `
                              <td>
                                <div style="display:flex;gap:4px;flex-wrap:wrap;">
                                  ${trials.map((tr) => {
                                    const val = getPrimaryNum(tr);
                                    const fmt = typeof val === "number" ? (dec === 0 ? String(Math.round(val)) : val.toFixed(dec).replace(".", ",")) : (tr.fileName ? tr.fileName.replace(/\.acp$/i, "").slice(-14) : "–");
                                    const isBest = !tr.excluded && bestVal !== null && typeof val === "number" && Math.abs(val - bestVal) < 1e-6;
                                    const cls = tr.excluded
                                      ? "is-excluded"
                                      : tr.flagReason === "outlier"
                                      ? "is-outlier"
                                      : isBest ? "is-best" : "";

                                    let splitSub = "";
                                    let splitTip = "";
                                    if (targetMod?.coupledRunTrials && !tr.excluded) {
                                      const sp = buildSprintSplitsForModule(tr, targetMod.id);
                                      if (sp && sp.sprint_5m && sp.sprint_10m) {
                                        splitSub = ` (${sp.sprint_5m.toFixed(2).replace(".", ",")}·${sp.sprint_10m.toFixed(2).replace(".", ",")})`;
                                        splitTip = `Kumulative mellemtider: 5m=${sp.sprint_5m.toFixed(2)}s · 10m=${sp.sprint_10m.toFixed(2)}s · Slut=${fmt}s (${tr.isoDate}). `;
                                      }
                                    }

                                    const titleTip = tr.flagReason === "micro"
                                      ? "Automatisk frasorteret fejl-trigger (< 5 cm) — klik for at tage med"
                                      : tr.flagReason === "false_gate"
                                      ? `Automatisk frasorteret fotocelle-fejl (${fmt}s) — klik for at tage med`
                                      : tr.flagReason === "outlier"
                                      ? `${splitTip}Afviger fra spillerens øvrige forsøg — klik hvis den skal udelades`
                                      : `${splitTip}Klik for at slå dette forsøg til/fra`;

                                    return `
                                      <button type="button" class="eze-trial-pill ${cls}" data-togtrial="${esc(tr.trialId)}" data-ridx="${rIdx}" data-act="${esc(act.activityTitle)}" title="${esc(titleTip)}">
                                        ${fmt}${typeof val === "number" ? esc(unitSuffix) : ""}${esc(splitSub)}${tr.timeShort ? ` <small style="opacity:0.65;">${esc(tr.timeShort)}</small>` : ""}${isBest ? " ★" : ""}${!tr.excluded && tr.flagReason === "outlier" ? " ⚠️" : ""}
                                      </button>
                                    `;
                                  }).join("")}
                                </div>
                              </td>
                            `;
                          }).join("")}
                        </tr>
                      `;
                    }).join("")}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="flex-between">
              <span class="help-text">💡 Når du importerer, gemmes EzeJump-ID og alias på spillerne, så fremtidige retests kobles 100% automatisk.</span>
              <div class="btn-group">
                <button type="button" id="ezeCancelImportBtn" class="btn btn-ghost btn-sm">Annuller</button>
                <button type="button" id="ezeConfirmImportBtn" class="btn btn-primary">
                  ✓ ${p.multiRoundPerDateMode && p.selectedDates.length > 1 ? `Importér ${p.selectedDates.length} testrunder` : `Importér målinger til "${esc(batchImportRoundLabel)}"`} &amp; Gem koblinger
                </button>
              </div>
            </div>
          `;
        })() : ""}
      </div>
    ` : ""}

    <!-- Create New Test Round Drawer -->
    ${showCreateRoundForm ? `
      <div class="card mb-12 mt-8" style="border:2px solid #0284c7;">
        <div class="card-header" style="background:#f0f9ff;">
          <div>
            <h2>➕ Opret ny testrunde for ${esc(activeTeam?.name || "holdet")} (${teamMembers.length} personer)</h2>
            <p class="card-sub">Forudfyldt med holdets/disciplinens standardpakke (${esc(teamDisc?.name || "")}).</p>
          </div>
          <button type="button" id="thCancelNewRoundBtn" class="btn btn-ghost btn-xs">Annuller</button>
        </div>
        <div class="card-body">
          <div class="field-group-row mb-12">
            ${!isTestOpened ? `
              <div class="compact-field" style="flex:1.1 1 200px;">
                <label>VÆLG HOLD</label>
                <select id="nrTeamPickerSel" class="select-input">
                  ${allTeams.map((tm) => {
                    const d = getDisciplineById(tm.disciplineId, state.labSettings);
                    return `<option value="${esc(tm.id)}" ${tm.id === activeTeam?.id ? "selected" : ""}>${esc(d?.emoji || "🏟️")} ${esc(tm.name)}</option>`;
                  }).join("")}
                </select>
              </div>
            ` : ""}
            <div class="compact-field" style="flex:1 1 180px;">
              <label>NAVN PÅ TESTRUNDE / KOLONNE</label>
              <input id="nrLabelInp" type="text" class="text-input" value="${roundsList.length ? `Test #${roundsList.length + 1}` : "Sept '26"}" placeholder="f.eks. Sept '26 eller Feb '27" />
            </div>
            <div class="compact-field" style="flex:0.8 1 140px;">
              <label>TESTDATO</label>
              <input id="nrDateInp" type="date" class="text-input" value="${new Date().toISOString().slice(0, 10)}" />
            </div>
            <div class="compact-field" style="flex:1 1 180px;">
              <label>TESTLEDER</label>
              ${renderTesterComboHtml({
                inputId: "nrTesterInp",
                value: state.labSettings?.lastTester || "",
                knownTesters: state.labSettings?.knownTesters || [],
                placeholder: "Tast testleder (gemmes)...",
                compact: false
              })}
            </div>
          </div>

          <div class="form-field mb-12">
            <label>Vælg tests i runden — og klik på <span class="badge badge-success">📱 iPad</span> på dem, der skal indtastes på Gulv-iPad i hallen:</label>
            ${renderCategorizedRoundBuilder("nr", stdMods, getEffectiveIpadModulesForTeam(activeTeam, state.labSettings))}
          </div>

          <div class="flex-end">
            <button type="button" id="nrConfirmCreateBtn" class="btn btn-primary">${teamMembers.length > 0 ? `✓ Opret testrunde på ${teamMembers.length} personer →` : `✓ Opret testrunde på ${esc(activeTeam?.name || "holdet")} (klar til deltagere) →`}</button>
          </div>
        </div>
      </div>
    ` : ""}

    <!-- Stage 1: Filterable Tests Overview List (Click a test to open its participant list & stations!) -->
    ${!isTestOpened && !showCreateRoundForm ? `
      <div style="display:flex;flex-direction:column;gap:8px;" class="mt-8 mb-12">
        ${filteredOverviewRounds.length ? filteredOverviewRounds.slice(0, overviewRoundsLimit).map((r) => {
          const tm = r.team;
          const disc = getDisciplineById(tm?.disciplineId, state.labSettings);
          const sx = formatTeamSexPill(getEffectiveTeamSex(tm));
          const totalOnTeam = r.teamMembersCount;
          const testedCnt = r.testedCount;
          const allTested = totalOnTeam > 0 && testedCnt >= totalOnTeam;
          const pct = totalOnTeam > 0 ? Math.round((testedCnt / totalOnTeam) * 100) : 0;
          const modChips = Array.from(r.modulesSet)
            .map((id) => getModuleById(id, state.labSettings))
            .filter(Boolean);

          return `
            <div class="team-hub-row test-overview-card" data-opentest-team="${esc(tm.id)}" data-opentest-round="${esc(r.key)}" style="cursor:pointer;">
              <div style="flex:1 1 340px;min-width:0;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="team-clickable-name open-test-round-btn" data-teamid="${esc(tm.id)}" data-roundkey="${esc(r.key)}" style="font-size:15px;">
                    <span>📋 ${esc(r.roundLabel)}</span>
                  </button>
                  <span class="badge badge-tag-pill" style="font-weight:800;">${esc(disc?.emoji || "🏟️")} ${esc(tm?.name || "")}</span>
                  ${(() => {
                    const tcBadge = formatTeamCategoryBadge(getEffectiveTeamCategory(tm));
                    return tcBadge ? `<span class="badge" style="background:${tcBadge.bg};color:${tcBadge.color};border:1px solid ${tcBadge.border};font-weight:800;">${esc(tcBadge.label)}</span>` : "";
                  })()}
                  ${disc ? `<span class="disc-badge ${esc(disc.colorClass || "")}">${esc(disc.name)}</span>` : ""}
                  <span class="badge" style="background:${sx.bg};color:${sx.color};border:1px solid ${sx.border};font-weight:800;">${sx.short}</span>
                  <span class="badge badge-neutral mono" style="font-weight:700;">📅 ${esc(r.date || "Ingen dato")}</span>
                  ${r.tester ? `<span class="badge badge-neutral" title="Testleder">👤 ${esc(r.tester)}</span>` : ""}
                </div>

                <div class="team-pack-pills">
                  ${modChips.map((m) => `<span class="team-pack-chip">${esc(m.shortName || m.name)}</span>`).join("") || `<span class="help-text">Kun basale data (højde/vægt)</span>`}
                </div>
              </div>

              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span
                  class="test-completion-pill ${allTested ? "is-complete" : testedCnt > 0 ? "is-partial" : "is-empty"}"
                  title="${totalOnTeam === 0 ? "Testrunden er planlagt på holdet — tilføj deltagere når du er klar" : `${testedCnt} ud af ${totalOnTeam} på holdet har registreret data i denne test (${pct}%)`}"
                >
                  ${totalOnTeam === 0 ? `📅 <strong>Planlagt</strong> (0 på holdet)` : `👥 <strong>${testedCnt} / ${totalOnTeam}</strong> testet`}
                </span>
                <button type="button" class="btn btn-primary btn-sm open-test-round-btn" data-teamid="${esc(tm.id)}" data-roundkey="${esc(r.key)}">
                  Åbn test &amp; deltagere →
                </button>
                <button type="button" class="btn btn-ghost btn-xs" data-askdelround="${esc(r.key)}" data-askdelteam="${esc(tm.id)}" title="Slet testrunden (flyttes i Papirkurv)">🗑</button>
              </div>
            </div>
          `;
        }).join("") : `
          <div class="card">
            <div class="card-body flex-between">
              <span class="help-text">Ingen tests matcher dit filter endnu. Klik på <strong>+ Ny runde</strong> eller <strong>⬆️ Importér</strong> øverst til højre for at oprette en testrunde.</span>
              <button type="button" id="thEmptyCreateRoundBtn" class="btn btn-primary btn-sm">+ Opret ny testrunde</button>
            </div>
          </div>
        `}
        ${filteredOverviewRounds.length > overviewRoundsLimit ? `
          <div class="flex-between" style="padding:10px 14px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;gap:10px;flex-wrap:wrap;">
            <span class="help-text">
              Viser de <strong>${overviewRoundsLimit}</strong> første af <strong>${filteredOverviewRounds.length}</strong> testrunder (brug søgefeltet eller filtrene øverst for at hoppe direkte).
            </span>
            <div class="btn-group">
              <button type="button" id="thShowMoreRoundsBtn" class="btn btn-secondary btn-sm">
                Vis ${Math.min(OVERVIEW_ROUNDS_STEP, filteredOverviewRounds.length - overviewRoundsLimit)} mere (${filteredOverviewRounds.length - overviewRoundsLimit} tilbage)
              </button>
              <button type="button" id="thShowAllRoundsBtn" class="btn btn-ghost btn-sm">Vis alle (${filteredOverviewRounds.length})</button>
            </div>
          </div>
        ` : ""}
      </div>
    ` : ""}

    <!-- Stage 2: Active Opened Test Round & Participant List / Station Hub -->
    ${isTestOpened && activeRound && !showCreateRoundForm ? `
      <div class="card mt-8 mb-12">
        <div class="card-header" style="background:#f8fafc;">
          <div>
            <h2>🏟️ ${esc(activeTeam?.name)} — Testrunde: <span style="color:#0f5c8a;">${esc(activeRound.roundLabel)}</span> (${esc(activeRound.date)})</h2>
            <p class="card-sub">
              Vægt &amp; Højde indtastes kun <strong>én gang for runden</strong> på første fane. Træk stationer med <code>⠿</code>, eller importér hele holdets hop/tider med <strong>📥 Importér</strong>.
            </p>
          </div>
          <div class="btn-group">
            <button type="button" id="thOpenBatchImportRoundBtn" class="btn ${showBatchImportDrawer ? "btn-primary" : "btn-accent"} btn-sm">
              📥 Importér
            </button>
            <button type="button" id="thToggleEditRoundBtn" class="btn ${showEditRoundDrawer ? "btn-primary" : "btn-secondary"} btn-sm">
              ✎ Redigér runde &amp; tests
            </button>
            <button type="button" id="thDirectAskDelRoundBtn" class="btn btn-danger btn-sm" title="Slet denne testrunde (flyttes til Papirkurven)">
              🗑 Slet runde
            </button>
            <button type="button" id="thOpenRoundQrBtn" class="btn btn-primary btn-sm">
              📱 Åbn på iPad (QR)
            </button>
          </div>
        </div>

        <div class="card-body">
          ${showEditRoundDrawer ? `
            <div class="inline-edit-drawer mb-14">
              <div class="flex-between mb-8">
                <strong style="color:#0f5c8a;font-size:13px;">✎ Redigér testrunde "${esc(activeRound.roundLabel)}"</strong>
                ${confirmingDeleteRound ? `
                  <span class="inline-confirm-strip">
                    <span>Slet hele denne testrunde fra holdet?</span>
                    <button type="button" id="erConfirmDelRoundBtn" class="btn btn-danger btn-xs">Ja, slet runde</button>
                    <button type="button" id="erCancelDelRoundBtn" class="btn btn-ghost btn-xs">Annuller</button>
                  </span>
                ` : `<button type="button" id="erAskDelRoundBtn" class="btn btn-danger btn-xs">🗑 Slet testrunde</button>`}
              </div>
              <div class="field-group-row mb-10">
                <div class="compact-field" style="flex:1 1 160px;">
                  <label>NAVN PÅ TESTRUNDE</label>
                  <input id="erLabelInp" type="text" class="text-input" value="${esc(activeRound.roundLabel)}" />
                </div>
                <div class="compact-field" style="flex:0.8 1 135px;">
                  <label>DATO</label>
                  <input id="erDateInp" type="date" class="text-input" value="${esc(activeRound.date)}" />
                </div>
                <div class="compact-field" style="flex:1 1 175px;">
                  <label>TESTLEDER</label>
                  ${renderTesterComboHtml({
                    inputId: "erTesterInp",
                    value: activeRound.tester || "",
                    knownTesters: state.labSettings?.knownTesters || [],
                    placeholder: "Tast testleder (gemmes)...",
                    compact: false
                  })}
                </div>
              </div>
              <div class="form-field mb-10">
                <div class="flex-between mb-6" style="gap:8px;flex-wrap:wrap;">
                  <label style="margin:0;">Tests i testrunden &amp; rækkefølge (træk med ⠿ — klik <span class="badge badge-success">📱 iPad</span> for Gulv-iPad):</label>
                  <button type="button" id="erResetToStdBtn" class="btn btn-ghost btn-xs" title="Nulstil runden til disciplinens/holdets standardtests, rækkefølge og iPad-valg">
                    ↺ Nulstil til standard
                  </button>
                </div>
                ${(() => {
                  const curDraftMods = Array.isArray(editRoundDraftMods) ? editRoundDraftMods : roundModIds;
                  const curDraftIpad = Array.isArray(editRoundDraftIpad) ? editRoundDraftIpad : roundIpadModIds;
                  const avail = allModules.filter((m) => !curDraftMods.includes(m.id));
                  const availStd = stdMods.map((id) => avail.find((m) => m.id === id)).filter(Boolean);
                  const availExt = avail.filter((m) => !stdMods.includes(m.id));
                  return `
                    ${curDraftMods.length ? `
                      <div class="disc-ordered-list mb-8" id="erDraftModsDndList">
                        ${curDraftMods.map((mid, idx) => {
                          const m = getModuleById(mid, state.labSettings);
                          if (!m) return "";
                          const isIpadOn = curDraftIpad.includes(mid);
                          return `
                            <div class="disc-ordered-row" data-dndid="${esc(mid)}">
                              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                                <span class="drag-grip" title="Træk for at ændre rækkefølgen">⠿</span>
                                <span class="disc-seq-num">${idx + 1}</span>
                                <div class="mod-title-stack">
                                  <strong style="font-size:12.6px;color:#0f1d2d;">${esc(m.name)}</strong>
                                  ${m.subtitle ? `<span class="mod-sub-desc">${esc(m.subtitle)}</span>` : ""}
                                </div>
                              </div>
                              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                                <span class="surface-pill sf-${esc(m.surfaceType || "custom")}">${esc(m.surfaceBadge || "")}</span>
                                <button type="button" class="ipad-std-pill er-tog-ipad-btn ${isIpadOn ? "is-on" : ""}" data-modid="${esc(mid)}" title="${isIpadOn ? "Vises på Gulv-iPad" : "Skjult på Gulv-iPad"}">📱 iPad</button>
                                <button type="button" class="btn btn-ghost btn-xs er-rem-mod-btn" data-modid="${esc(mid)}" title="Fjern fra testrunden">✕</button>
                              </div>
                            </div>
                          `;
                        }).join("")}
                      </div>
                    ` : `<p class="help-text mb-8">Ingen tests valgt på runden endnu — tilføj nedenfor eller klik <strong>↺ Nulstil til standard</strong>.</p>`}
                    <select id="erAddModSel" class="select-input" style="height:32px;font-size:12px;font-weight:700;padding:3px 8px;">
                      <option value="">+ Tilføj test til runden...</option>
                      ${availStd.length ? `
                        <optgroup label="★ STANDARDTESTS FOR ${esc((teamDisc?.name || "DISCIPLINEN").toUpperCase())}">
                          ${availStd.map((m) => `<option value="${esc(m.id)}">★ [STANDARD] ${esc(formatModuleOptionLabel(m))}</option>`).join("")}
                        </optgroup>
                      ` : ""}
                      ${availExt.length ? `
                        <optgroup label="➕ ØVRIGE / EKSTRA TESTS">
                          ${availExt.map((m) => `<option value="${esc(m.id)}">${esc(formatModuleOptionLabel(m))}</option>`).join("")}
                        </optgroup>
                      ` : ""}
                    </select>
                  `;
                })()}
              </div>
              <div class="flex-end">
                <button type="button" id="erCancelBtn" class="btn btn-ghost btn-sm">Annuller</button>
                <button type="button" id="erSaveBtn" class="btn btn-primary btn-sm">✓ Gem ændringer på runden</button>
              </div>
            </div>
          ` : ""}

          <!-- Compact Single-Line Station Tabs (managed inside Redigér runde & tests) -->
          <div id="roundStationsDndBar" class="station-tabs-strip">
            <div class="station-tab-chip ${activeStationId === "__bio" ? "is-active" : ""}">
              <button type="button" class="station-tab-main" data-pickstation="__bio">
                ⚖️ 1. Vægt &amp; Højde (${activeRound.bioDoneCount}/${teamMembers.length})
              </button>
            </div>

            ${roundModIds.map((mid, idx) => {
              const m = getModuleById(mid, state.labSettings);
              if (!m) return "";
              const fKeys = (m.fields || []).filter((f) => f.editable && !f.derived).map((f) => f.key);
              const doneCnt = teamMembers.filter((a) => {
                const t = (a.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
                return t && fKeys.some((k) => t.metrics?.[k] !== undefined && t.metrics?.[k] !== "" && t.metrics?.[k] !== null);
              }).length;
              return `
                <div class="station-tab-chip ${activeStationId === mid ? "is-active" : ""}">
                  <button type="button" class="station-tab-main" data-pickstation="${esc(mid)}">
                    ${idx + 2}. ${esc(m.surfaceBadge ? m.surfaceBadge.split(' ')[0] + ' ' : '')}${esc(m.shortName || m.name)} (${doneCnt}/${teamMembers.length})
                  </button>
                </div>
              `;
            }).join("")}
          </div>

          <!-- Inline Confirm Bar when clicking × on a station tab -->
          ${pendingRemoveStationId ? (() => {
            const rmMod = getModuleById(pendingRemoveStationId, state.labSettings);
            return `
              <div class="flex-between mb-12" style="background:#fef2f2;border:1.5px solid #fca5a5;border-radius:9px;padding:8px 12px;color:#991b1b;">
                <span>Vil du fjerne testen <strong>${esc(rmMod?.name || pendingRemoveStationId)}</strong> fra testrunden <strong>${esc(activeRound.roundLabel)}</strong>?</span>
                <div class="btn-group">
                  <button type="button" id="cancelRemStationBtn" class="btn btn-ghost btn-xs">Annuller</button>
                  <button type="button" id="confirmRemStationBtn" class="btn btn-danger btn-xs">Ja, fjern fra runden</button>
                </div>
              </div>
            `;
          })() : ""}

          ${activeMod?.isJumpReachCard ? (() => {
            const allowedList = Array.from(new Set([...roundAllowedJrVariants, activeJrVariantKey]));
            return `
              <div class="jr-variant-builder mb-12">
                <div class="jr-selector-row">
                  <strong style="font-size:12px;color:#92400e;">Aktiv variant i tabellen:</strong>
                  <select id="thJrActiveVariantSel" class="select-input" style="width:auto;min-width:265px;height:29px;font-size:12px;font-weight:800;padding:2px 8px;">
                    ${allowedList.map((vk) => `<option value="${esc(vk)}" ${vk === activeJrVariantKey ? "selected" : ""}>${esc(describeJumpReachVariantKey(vk))}</option>`).join("")}
                  </select>
                  <span class="help-text" style="font-size:11px;">eller byg ny variant:</span>
                  <div class="jr-seg-group">
                    ${JUMP_REACH_OPTIONS.legs.map((o) => `<button type="button" class="jr-seg-btn ${stationJrLegs === o.id ? "active" : ""}" data-sjrlegs="${o.id}">${esc(o.short)}</button>`).join("")}
                  </div>
                  <div class="jr-seg-group">
                    ${JUMP_REACH_OPTIONS.arms.map((o) => `<button type="button" class="jr-seg-btn ${stationJrArms === o.id ? "active" : ""}" data-sjrarms="${o.id}">${esc(o.short)}</button>`).join("")}
                  </div>
                  <div class="jr-seg-group">
                    ${JUMP_REACH_OPTIONS.approach.map((o) => `<button type="button" class="jr-seg-btn ${stationJrApproach === o.id ? "active" : ""}" data-sjrappr="${o.id}">${esc(o.short)}</button>`).join("")}
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-top:5px;border-top:1px dashed #fde68a;">
                  <span style="font-size:11px;font-weight:800;color:#92400e;">Gyldige variationer i runden (tilgængelige på iPad &amp; i tabellen):</span>
                  ${COMMON_JUMP_REACH_PRESETS.map((pr) => {
                    const isAllowed = roundAllowedJrVariants.includes(pr.key);
                    return `
                      <label class="checkbox-inline" style="padding:2px 8px;border-radius:999px;border:1px solid ${isAllowed ? "#f59e0b" : "#cbd5e1"};background:${isAllowed ? "#fef3c7" : "#ffffff"};font-size:11px;font-weight:${isAllowed ? "800" : "500"};color:#0f1d2d;">
                        <input type="checkbox" class="th-jr-allow-chk" value="${esc(pr.key)}" ${isAllowed ? "checked" : ""} />
                        <span>${esc(pr.label)}</span>
                      </label>
                    `;
                  }).join("")}
                </div>
              </div>
            `;
          })() : ""}

          ${activeMod?.supportsAcp ? `
            <div class="innocor-upload-bar mb-12" style="background:linear-gradient(90deg,#0f1d2d,#163a59);border-color:#0f1d2d;color:#ffffff;">
              <div>
                <strong style="font-size:14px;color:#38bdf8;">⚖️ Kraftplatform Live-styring &amp; Resultat-iPad (${esc(activeMod.name)})</strong>
                <div style="font-size:12px;color:#cbd5e1;margin-top:2px;">
                  Åbn det forenklede Kraftplatform-vindue: Vælg løfter → klik <strong>📂 Åbn .acp-fil</strong> → se kraftkurve + stort scoreboard på både PC og Resultat-iPad (med rækkefølge på de næste løftere!).
                </div>
              </div>
              <div class="btn-group">
                <label class="btn btn-primary" style="background:#16a34a;font-weight:800;white-space:nowrap;cursor:pointer;">
                  📂 Masse-upload .acp-filer
                  <input id="thStationBatchAcpInput" type="file" accept=".acp,.acp2,.txt" multiple hidden />
                </label>
                <button type="button" id="thOpenFpLiveArenaBtn" class="btn btn-primary" style="background:#0284c7;font-weight:800;white-space:nowrap;">
                  ⚖️ Live-vindue &amp; Resultat-iPad →
                </button>
              </div>
            </div>
          ` : ""}

          <!-- Station Roster Table -->
          <div class="table-responsive">
            <table class="data-table floor-roster-table">
              <thead>
                <tr>
                  <th class="th-2line"><span class="th-2line-title">Udøver (${visibleTeamMembers.length})</span><span class="th-2line-unit">Deltager</span></th>
                  ${activeStationId === "__bio" ? `
                    <th class="th-2line"><span class="th-2line-title">Vægt</span><span class="th-2line-unit">kg</span></th>
                    <th class="th-2line"><span class="th-2line-title">Højde</span><span class="th-2line-unit">cm</span></th>
                    <th class="th-2line"><span class="th-2line-title">Fødselsdato</span><span class="th-2line-unit">ÅÅÅÅ-MM-DD</span></th>
                    <th class="th-2line"><span class="th-2line-title">Samtykke</span><span class="th-2line-unit">Status</span></th>
                  ` : useMultiTrialFloorCols ? `
                    ${Array.from({ length: stationTrialCols }, (_, i) => `
                      <th class="th-2line"><span class="th-2line-title">Forsøg #${i + 1}</span><span class="th-2line-unit">${esc(editFields[0].unit || "")}</span></th>
                    `).join("")}
                    <th class="th-2line">
                      <span class="th-2line-title">★ Bedst <button type="button" id="thAddTrialColBtn" class="btn btn-ghost btn-xs" style="padding:0 5px;">+ forsøg</button></span>
                      <span class="th-2line-unit">${esc(editFields[0].unit || "")}</span>
                    </th>
                    ${derivedFields.map((f) => {
                      const hp = splitFieldHeaderParts(f);
                      return `<th class="th-2line" title="${esc(hp.fullLabel)}"><span class="th-2line-title">${esc(hp.title)}</span><span class="th-2line-unit">${hp.unit ? esc(hp.unit) : "&nbsp;"}</span></th>`;
                    }).join("")}
                  ` : `
                    ${editFields.map((f) => {
                      const hp = splitFieldHeaderParts(f);
                      return `<th class="th-2line" title="${esc(hp.fullLabel)}"><span class="th-2line-title">${esc(hp.title)}</span><span class="th-2line-unit">${hp.unit ? esc(hp.unit) : "&nbsp;"}</span></th>`;
                    }).join("")}
                    ${derivedFields.map((f) => {
                      const hp = splitFieldHeaderParts(f);
                      return `<th class="th-2line" title="${esc(hp.fullLabel)}"><span class="th-2line-title">${esc(hp.title)}</span><span class="th-2line-unit">${hp.unit ? esc(hp.unit) : "&nbsp;"}</span></th>`;
                    }).join("")}
                  `}
                  <th class="th-2line"><span class="th-2line-title">Gå til person</span><span class="th-2line-unit">&nbsp;</span></th>
                </tr>
              </thead>
              <tbody>
                ${visibleTeamMembers.length ? visibleTeamMembers.map((ath) => {
                  const matchT = (ath.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
                  const lastKnownW = matchT?.weightKg ?? ath.tests?.[ath.tests.length - 1]?.weightKg ?? "";
                  const lastKnownH = matchT?.heightCm ?? ath.tests?.[ath.tests.length - 1]?.heightCm ?? "";
                  const isDone = activeStationId === "__bio"
                    ? Boolean(matchT?.weightKg)
                    : editFields.some((f) => matchT?.metrics?.[f.key] !== undefined && matchT?.metrics?.[f.key] !== "");
                  const hasEzeId = Boolean(ath.profile?.externalIds?.ezejump?.length);
                  const hasSpdId = Boolean(ath.profile?.externalIds?.speedlight?.length);

                  return `
                    <tr class="${isDone ? "is-completed-row" : ""}" data-floorrow-ath="${esc(ath.id)}">
                      <td>
                        <button type="button" class="user-name-link jump-ath-data-btn" data-athid="${esc(ath.id)}" data-tid="${esc(matchT?.id || "")}">
                          ${esc(ath.profile?.name)}
                        </button>
                        <span class="help-text">(${ath.profile?.sex === "Kvinde" ? "K" : "M"})</span>
                        ${hasEzeId ? `<span class="badge badge-success" style="font-size:9.8px;padding:1px 5px;" title="Koblet til EzeJump AthleteId">🔗 EzeJump</span>` : ""}${hasSpdId ? `<span class="badge badge-neutral" style="font-size:9.8px;padding:1px 5px;border:1px solid #93c5fd;background:#eff6ff;color:#1e40af;" title="Koblet til Swift Speedlight ID">🔗 Speedlight</span>` : ""}
                      </td>

                      ${activeStationId === "__bio" ? `
                        <td><input type="number" step="0.1" class="floor-num-inp floor-bio-inp" data-fath="${esc(ath.id)}" data-fmet="__weight" value="${esc(matchT?.weightKg ?? "")}" placeholder="${esc(lastKnownW || "kg")}" /></td>
                        <td><input type="number" step="0.5" class="floor-num-inp floor-bio-inp" data-fath="${esc(ath.id)}" data-fmet="__height" value="${esc(matchT?.heightCm ?? "")}" placeholder="${esc(lastKnownH || "cm")}" /></td>
                        <td><input type="date" class="compact-input floor-dob-inp" style="width:132px;" data-fath="${esc(ath.id)}" data-fmet="__dob" value="${esc(ath.profile?.dob || "")}" /></td>
                        <td>
                          <label class="checkbox-inline" style="font-weight:700;">
                            <input type="checkbox" class="floor-consent-chk" data-fath="${esc(ath.id)}" ${ath.profile?.consentAccepted ? "checked" : ""} />
                            <span>${ath.profile?.consentAccepted ? "✓ Ja" : "Mangler"}</span>
                          </label>
                        </td>
                      ` : useMultiTrialFloorCols ? (() => {
                        const fk = editFields[0].key;
                        const arr = matchT?.scalarTrials?.[fk] || (matchT?.metrics?.[fk] ? [matchT.metrics[fk]] : []);
                        const bestV = matchT?.metrics?.[fk];
                        return `
                          ${Array.from({ length: stationTrialCols }, (_, i) => `
                            <td>
                              <input type="number" step="any" class="floor-num-inp floor-trial-inp" data-fath="${esc(ath.id)}" data-fmet="${esc(fk)}__t${i}" data-rawkey="${esc(fk)}" data-tidx="${i}" value="${esc(arr[i] ?? "")}" placeholder="#${i + 1}" />
                            </td>
                          `).join("")}
                          <td class="mono" data-floorbest-ath="${esc(ath.id)}" style="font-weight:900;color:#15803d;">${typeof bestV === "number" ? bestV.toFixed(editFields[0].dec ?? 1).replace(".", ",") : "–"}</td>
                          ${derivedFields.map((df) => {
                            const dv = matchT?.metrics?.[df.key];
                            return `<td class="mono" data-floorderived-ath="${esc(ath.id)}" data-dkey="${esc(df.key)}" style="font-weight:700;color:#0f5c8a;">${typeof dv === "number" ? dv.toFixed(df.dec ?? 1).replace(".", ",") : "–"}</td>`;
                          }).join("")}
                        `;
                      })() : `
                        ${editFields.map((f) => `
                          <td>
                            <input type="number" step="any" class="floor-num-inp floor-metric-inp" data-fath="${esc(ath.id)}" data-fmet="${esc(f.key)}" value="${esc(matchT?.metrics?.[f.key] ?? "")}" placeholder="${esc(f.unit || "–")}" />
                          </td>
                        `).join("")}
                        ${derivedFields.map((df) => {
                          const dv = matchT?.metrics?.[df.key];
                          return `<td class="mono" data-floorderived-ath="${esc(ath.id)}" data-dkey="${esc(df.key)}" style="font-weight:700;color:#0f5c8a;">${typeof dv === "number" ? dv.toFixed(df.dec ?? 1).replace(".", ",") : "–"}</td>`;
                        }).join("")}
                      `}

                      <td>
                        <div class="btn-group">
                          <button type="button" class="btn btn-secondary btn-xs jump-ath-data-btn" data-athid="${esc(ath.id)}" data-tid="${esc(matchT?.id || "")}">📊 Data</button>
                          <button type="button" class="btn btn-ghost btn-xs jump-ath-sheet-btn" data-athid="${esc(ath.id)}" data-tid="${esc(matchT?.id || "")}">📄 Ark</button>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join("") : `
                  <tr>
                    <td colspan="12" style="padding:18px 16px;background:#f8fafc;">
                      <div class="flex-between" style="gap:12px;flex-wrap:wrap;">
                        <div>
                          <strong style="color:#0f1d2d;font-size:13.5px;">📅 Testrunden "${esc(activeRound.roundLabel)}" er klar på "${esc(activeTeam?.name || "holdet")}"!</strong>
                          <div class="help-text" style="margin-top:3px;">Der er endnu ingen personer på holdet. Når du tilføjer eller importerer personer til <strong>${esc(activeTeam?.name || "holdet")}</strong>, får de automatisk tildelt denne testrunde med dine valgte tests og dato.</div>
                        </div>
                        <div class="btn-group">
                          <button type="button" id="thEmptyRosterGotoAddBtn" class="btn btn-primary btn-sm">👥+ Tilføj / importér personer til holdet →</button>
                          <button type="button" id="thEmptyRosterOpenResImpBtn" class="btn btn-secondary btn-sm">📥 Importér resultatfil direkte</button>
                        </div>
                      </div>
                    </td>
                  </tr>
                `}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    ` : ""}
  `;

  // ==================== WIRING ====================
  const rerenderSelf = () => renderTestsHubView({ container, state, onSelectAthleteTest, onOpenRoundIpadQr, onJumpToTeamMerge, onJumpToTeamRosterImport, onOpenTrashModal, onMutate, onClosePage });

  container.querySelector("#thCloseBtn").onclick = () => onClosePage && onClosePage();

  const backToOverviewBtn = container.querySelector("#thBackToTestsOverviewBtn");
  if (backToOverviewBtn) {
    backToOverviewBtn.onclick = () => {
      openedTestTeamId = "";
      selectedRoundKey = "";
      filterSearchText = "";
      showEditRoundDrawer = false;
      showCreateRoundForm = false;
      pendingRemoveStationId = null;
      pendingDeleteRoundTarget = null;
      rerenderSelf();
    };
  }

  const tCatFilterEl = container.querySelector("#thTeamCatFilterSel");
  if (tCatFilterEl) {
    tCatFilterEl.onchange = (e) => {
      filterTeamCat = e.target.value;
      overviewRoundsLimit = OVERVIEW_ROUNDS_STEP;
      pendingDeleteRoundTarget = null;
      rerenderSelf();
    };
  }

  const discFilterEl = container.querySelector("#thDiscFilterSel");
  if (discFilterEl) {
    discFilterEl.onchange = (e) => {
      filterDiscId = e.target.value;
      overviewRoundsLimit = OVERVIEW_ROUNDS_STEP;
      pendingDeleteRoundTarget = null;
      rerenderSelf();
    };
  }

  const sexFilterEl = container.querySelector("#thSexFilterSel");
  if (sexFilterEl) {
    sexFilterEl.onchange = (e) => {
      filterTeamSex = e.target.value;
      overviewRoundsLimit = OVERVIEW_ROUNDS_STEP;
      pendingDeleteRoundTarget = null;
      rerenderSelf();
    };
  }

  wireTagPicker({
    container,
    id: "thTeamSelect",
    tags: thCandidateTags,
    value: activeFilterTeamTag,
    allLabel: `🏟️ Alle hold (${teamsMatchingTopFilters.length})`,
    onChange: (nextTagVal) => {
      if (!nextTagVal) {
        filterTeamId = "";
      } else {
        const exactTm = teamsMatchingTopFilters.find(
          (t) => normalizeNestedTagPath(t.tag || t.name || "").toLowerCase() === normalizeNestedTagPath(nextTagVal).toLowerCase()
        );
        if (exactTm) {
          filterTeamId = exactTm.id;
          createRoundTeamId = exactTm.id;
        } else {
          filterTeamId = `tag:${nextTagVal}`;
        }
      }
      overviewRoundsLimit = OVERVIEW_ROUNDS_STEP;
      pendingDeleteRoundTarget = null;
      rerenderSelf();
    }
  });

  const yrFilterEl = container.querySelector("#thYearFilterSel");
  if (yrFilterEl) {
    yrFilterEl.onchange = (e) => {
      filterRoundYear = e.target.value;
      overviewRoundsLimit = OVERVIEW_ROUNDS_STEP;
      pendingDeleteRoundTarget = null;
      rerenderSelf();
    };
  }

  const moreRndsBtn = container.querySelector("#thShowMoreRoundsBtn");
  if (moreRndsBtn) {
    moreRndsBtn.onclick = () => {
      overviewRoundsLimit += OVERVIEW_ROUNDS_STEP;
      rerenderSelf();
    };
  }
  const allRndsBtn = container.querySelector("#thShowAllRoundsBtn");
  if (allRndsBtn) {
    allRndsBtn.onclick = () => {
      overviewRoundsLimit = filteredOverviewRounds.length + OVERVIEW_ROUNDS_STEP;
      rerenderSelf();
    };
  }

  const sortDateBtn = container.querySelector("#thSortDatePill");
  if (sortDateBtn) {
    sortDateBtn.onclick = () => {
      if (testsSortBy === "date") testsSortDir = testsSortDir === "desc" ? "asc" : "desc";
      else { testsSortBy = "date"; testsSortDir = "desc"; }
      rerenderSelf();
    };
  }

  const sortNameBtn = container.querySelector("#thSortNamePill");
  if (sortNameBtn) {
    sortNameBtn.onclick = () => {
      if (testsSortBy === "name") testsSortDir = testsSortDir === "asc" ? "desc" : "asc";
      else { testsSortBy = "name"; testsSortDir = "asc"; }
      rerenderSelf();
    };
  }

  const searchInpEl = container.querySelector("#thSearchInp");
  if (searchInpEl) {
    searchInpEl.oninput = (e) => {
      filterSearchText = e.target.value;
      if (!isTestOpened) overviewRoundsLimit = OVERVIEW_ROUNDS_STEP;
      rerenderSelf();
    };
  }

  // Click on any test card or "Åbn test & deltagere →" in Stage 1 Overview
  const openRoundDetail = (tmId, rKey) => {
    if (!tmId || !rKey) return;
    openedTestTeamId = tmId;
    createRoundTeamId = tmId;
    selectedRoundKey = rKey;
    filterSearchText = "";
    showCreateRoundForm = false;
    showEditRoundDrawer = false;
    showBatchImportDrawer = false;
    pendingRemoveStationId = null;
    pendingDeleteRoundTarget = null;
    rerenderSelf();
  };

  container.querySelectorAll(".open-test-round-btn").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      openRoundDetail(btn.dataset.teamid, btn.dataset.roundkey);
    };
  });
  container.querySelectorAll(".test-overview-card").forEach((card) => {
    card.onclick = (e) => {
      if (e.target.closest("button")) return;
      openRoundDetail(card.dataset.opentestTeam, card.dataset.opentestRound);
    };
  });

  const emptyCreateBtn = container.querySelector("#thEmptyCreateRoundBtn");
  if (emptyCreateBtn) {
    emptyCreateBtn.onclick = () => {
      showCreateRoundForm = true;
      rerenderSelf();
    };
  }

  const nrTeamPickerEl = container.querySelector("#nrTeamPickerSel");
  if (nrTeamPickerEl) {
    nrTeamPickerEl.onchange = (e) => {
      createRoundTeamId = e.target.value;
      rerenderSelf();
    };
  }

  const ezeTargetTeamEl = container.querySelector("#ezeTargetTeamSel");
  if (ezeTargetTeamEl) {
    ezeTargetTeamEl.onchange = (e) => {
      createRoundTeamId = e.target.value;
      if (batchImportParsed) {
        const nextTm = allTeams.find((t) => t.id === createRoundTeamId) || activeTeam;
        rebuildFilteredImportView(batchImportParsed, { state, team: nextTm, rematchNames: true });
      }
      rerenderSelf();
    };
  }

  const openTrashBtn = container.querySelector("#thOpenTrashBtn");
  if (openTrashBtn) {
    openTrashBtn.onclick = () => onOpenTrashModal && onOpenTrashModal();
  }

  const thDlBtn = container.querySelector("#thDownloadMenuBtn");
  const thDlMenu = container.querySelector("#thDownloadMenu");
  if (thDlBtn && thDlMenu) {
    thDlBtn.onclick = (e) => {
      e.stopPropagation();
      thDlMenu.classList.toggle("hidden");
    };
  }
  container.querySelectorAll(".th-batch-fb-btn").forEach((btn) => {
    btn.onclick = () => {
      thDlMenu?.classList.add("hidden");
      if (activeTeam) openBatchFeedbackModal({ state, team: activeTeam, initialMode: btn.dataset.fbmode || "pdf" });
    };
  });

  // Direct Round Delete (works both in Stage 1 Overview and Stage 2 Detail View -> moves to Papirkurv!)
  container.querySelectorAll("[data-askdelround]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      pendingDeleteRoundTarget = {
        teamId: btn.dataset.askdelteam || activeTeam?.id || "",
        roundKey: btn.dataset.askdelround
      };
      rerenderSelf();
    };
  });
  const directDelBtn = container.querySelector("#thDirectAskDelRoundBtn");
  if (directDelBtn && activeRound && activeTeam) {
    directDelBtn.onclick = () => {
      pendingDeleteRoundTarget = { teamId: activeTeam.id, roundKey: activeRound.key };
      rerenderSelf();
    };
  }
  const cancelTopDel = container.querySelector("#thCancelTopDelRoundBtn");
  if (cancelTopDel) {
    cancelTopDel.onclick = () => {
      pendingDeleteRoundTarget = null;
      rerenderSelf();
    };
  }
  const confirmTopDel = container.querySelector("#thConfirmTopDelRoundBtn");
  if (confirmTopDel) {
    confirmTopDel.onclick = () => {
      const target = pendingDeleteRoundTarget;
      pendingDeleteRoundTarget = null;
      if (!target?.roundKey || !target?.teamId) return;
      const delTeam = allTeams.find((t) => t.id === target.teamId);
      const delInfo = roundsByTeamId.get(target.teamId);
      const delMembers = delInfo?.members || [];
      const delObj = delInfo?.rounds?.find((r) => r.key === target.roundKey);
      const removedPlanned = removePlannedRoundFromTeam(delTeam, target.roundKey, state);
      if (removedPlanned && delTeam) {
        state.trash.rounds = Array.isArray(state.trash.rounds) ? state.trash.rounds : [];
        state.trash.rounds.unshift({
          trashId: uid("tr_rnd"),
          deletedAt: Date.now(),
          teamId: delTeam.id,
          teamName: delTeam.name,
          plannedRound: removedPlanned
        });
      }
      const touched = [];
      for (const ath of delMembers) {
        const keepTests = [];
        let athRemovedAny = false;
        for (const t of ath.tests || []) {
          const matches = delObj ? testMatchesRoundObj(t, delObj) : ((t.roundLabel || t.name || "Test #1").trim().toLowerCase() === target.roundKey);
          if (matches) {
            state.trash.tests.unshift({
              trashId: uid("tr_tst"),
              deletedAt: Date.now(),
              athleteId: ath.id,
              athleteName: ath.profile?.name || "Udøver",
              test: t
            });
            if (!state.deletedIds.tests.includes(t.id)) state.deletedIds.tests.push(t.id);
            athRemovedAny = true;
          } else {
            keepTests.push(t);
          }
        }
        if (athRemovedAny) {
          ath.tests = keepTests;
          ath.updatedAt = Date.now();
          touched.push(ath);
        }
      }
      if (openedTestTeamId === target.teamId && selectedRoundKey === target.roundKey) {
        const remaining = (delInfo?.rounds || []).filter((r) => r.key !== target.roundKey);
        if (remaining.length) {
          selectedRoundKey = remaining[remaining.length - 1].key;
        } else {
          openedTestTeamId = "";
          selectedRoundKey = "";
        }
      }
      showEditRoundDrawer = false;
      batchImportBannerMsg = touched.length
        ? `🗑️ Testrunden "${delObj?.roundLabel || target.roundKey}" blev flyttet til Papirkurven (${touched.length} udøvere). Du kan altid gendanne den via 🗑️ Papirkurv øverst.`
        : `🗑️ Den planlagte testrunde "${delObj?.roundLabel || removedPlanned?.roundLabel || target.roundKey}" på "${delTeam?.name || "holdet"}" blev flyttet til Papirkurven.`;
      onMutate({ athletes: touched, syncMeta: true, rerender: true });
    };
  }

  const gotoMergeBtn = container.querySelector("#thGotoMergeBtn");
  if (gotoMergeBtn) {
    gotoMergeBtn.onclick = () => onJumpToTeamMerge && onJumpToTeamMerge(selectedTeamId);
  }

  const dismissMsg = container.querySelector("#thDismissImportMsgBtn");
  if (dismissMsg) {
    dismissMsg.onclick = () => { batchImportBannerMsg = ""; rerenderSelf(); };
  }

  // Toggle Batch Import Drawer
  const openBatchDrawer = () => {
    showBatchImportDrawer = !showBatchImportDrawer;
    showCreateRoundForm = false;
    showEditRoundDrawer = false;
    if (showBatchImportDrawer && !batchImportRoundLabel) {
      batchImportRoundLabel = activeRound?.roundLabel || "Sept '26";
      batchImportRoundDate = activeRound?.date || new Date().toISOString().slice(0, 10);
    }
    rerenderSelf();
  };
  container.querySelector("#thToggleBatchImportTopBtn").onclick = openBatchDrawer;
  const roundImpBtn = container.querySelector("#thOpenBatchImportRoundBtn");
  if (roundImpBtn) roundImpBtn.onclick = openBatchDrawer;

  if (showBatchImportDrawer) {
    container.querySelector("#ezeCloseDrawerBtn").onclick = () => {
      showBatchImportDrawer = false;
      rerenderSelf();
    };

    const handleBatchFiles = async (fileList, { forceAcp = false } = {}) => {
      const files = Array.from(fileList || []);
      if (!files.length) return;
      try {
        if (forceAcp || isAcpFileList(files)) {
          const prevAcp = batchImportParsed?.isAcpBatchFormat ? batchImportParsed : null;
          batchImportParsed = await parseTeamAcpBatchFiles(files, { state, team: activeTeam, existingParsed: prevAcp });
          batchImportFileName = batchImportParsed.fileCount === 1
            ? (batchImportParsed._allRawRecords?.[0]?.fileName || files[0].name)
            : `${batchImportParsed.fileCount} .acp-filer`;
        } else {
          const file = files[0];
          let matrix = [];
          if (/\.(xlsx|xls)$/i.test(file.name)) {
            if (!window.XLSX) {
              const off = typeof navigator !== "undefined" && navigator.onLine === false;
              throw new Error(
                off
                  ? "Du er offline, og Excel-modulet (.xlsx) er ikke cachet i denne browser endnu. Gem arket som .CSV i Excel (.csv og .acp virker 100% offline), eller åbn appen kort med internet én gang."
                  : "Excel-modulet (SheetJS) kunne ikke hentes (tjek evt. firewall/adblocker) — gem filen som .CSV i stedet."
              );
            }
            const buf = await file.arrayBuffer();
            const wb = window.XLSX.read(buf, { type: "array" });
            const ws = wb.Sheets[wb.SheetNames[0]];
            matrix = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false });
          } else {
            const rawTxt = await file.text();
            matrix = parseDelimitedCsvMatrix(rawTxt);
          }
          batchImportParsed = parseTeamResultMatrix(matrix, { state, team: activeTeam });
          batchImportFileName = file.name;
        }

        batchImportRoundDate = batchImportParsed.detectedIsoDate || activeRound?.date || new Date().toISOString().slice(0, 10);
        batchImportRoundLabel = batchImportParsed.availableDates?.length > 1
          ? isoDateToShortDanishRoundLabel(batchImportRoundDate)
          : (activeRound?.roundLabel || isoDateToShortDanishRoundLabel(batchImportRoundDate));
        batchImportEquipName = batchImportParsed.equipmentSuggestion || "";
        const sqStr = String(batchImportParsed.detectedSquadName || "");
        batchImportNewSex = /dreng|herre|mænd|mand/i.test(sqStr)
          ? "Mand"
          : (/pige|dame|kvinde/i.test(sqStr) || getEffectiveTeamSex(activeTeam) === "Kvinde" ? "Kvinde" : "Mand");
        rerenderSelf();
      } catch (err) {
        batchImportBannerMsg = `Kunne ikke læse filen: ${err.message}`;
        rerenderSelf();
      }
    };

    const acpBInp = container.querySelector("#ezeAcpBatchInput");
    if (acpBInp) acpBInp.onchange = async (e) => { await handleBatchFiles(e.target.files, { forceAcp: true }); e.target.value = ""; };
    const fInp = container.querySelector("#ezeFileInput");
    if (fInp) fInp.onchange = async (e) => { await handleBatchFiles(e.target.files, { forceAcp: false }); e.target.value = ""; };
    const dz = container.querySelector("#ezeDropZone");
    if (dz) {
      dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("is-dragover"); };
      dz.ondragleave = () => dz.classList.remove("is-dragover");
      dz.ondrop = async (e) => { e.preventDefault(); dz.classList.remove("is-dragover"); const dropped = await extractDroppedFilesFromDataTransfer(e.dataTransfer); await handleBatchFiles(dropped); };
    }

    if (batchImportParsed) {
      const rLblEl = container.querySelector("#ezeRoundLblInp");
      if (rLblEl) rLblEl.onchange = (e) => { batchImportRoundLabel = e.target.value.trim() || "Test #1"; };
      const rDtEl = container.querySelector("#ezeRoundDateInp");
      if (rDtEl) rDtEl.onchange = (e) => { batchImportRoundDate = e.target.value; };
      container.querySelector("#ezeEquipInp").onchange = (e) => { batchImportEquipName = e.target.value.trim(); };
      const nsEl = container.querySelector("#ezeNewSexSel");
      if (nsEl) nsEl.onchange = (e) => { batchImportNewSex = e.target.value; };
      const showAllChk = container.querySelector("#ezeShowAllCenterChk");
      if (showAllChk) {
        showAllChk.onchange = () => {
          batchImportShowAllCenterAthletes = showAllChk.checked;
          rerenderSelf();
        };
      }

      // Date pill selection & Single-round vs Multi-round mode
      container.querySelectorAll("[data-ezedate]").forEach((btn) => {
        btn.onclick = () => {
          const d = btn.dataset.ezedate;
          const cur = new Set(batchImportParsed.selectedDates || []);
          if (!batchImportParsed.multiRoundPerDateMode) {
            // In single-round mode: regular click selects that date (or toggles if >1 selected so 2-day rounds are easy!)
            if (cur.has(d) && cur.size > 1) cur.delete(d);
            else if (!cur.has(d) && cur.size === 1) {
              // Check if adjacent within 7 days -> allow combining 2-day test round, else switch cleanly to clicked date!
              const prevD = Array.from(cur)[0];
              const diffDays = Math.abs((Date.parse(d) - Date.parse(prevD)) / 86400000);
              if (diffDays <= 7) cur.add(d);
              else { cur.clear(); cur.add(d); }
            } else {
              cur.clear(); cur.add(d);
            }
          } else {
            if (cur.has(d) && cur.size > 1) cur.delete(d);
            else cur.add(d);
          }
          batchImportParsed.selectedDates = Array.from(cur);
          const newestSel = batchImportParsed.selectedDates.slice().sort().reverse()[0];
          if (newestSel) {
            batchImportRoundDate = newestSel;
            batchImportRoundLabel = isoDateToShortDanishRoundLabel(newestSel);
          }
          rebuildFilteredImportView(batchImportParsed, { state, team: activeTeam, rematchNames: false });
          rerenderSelf();
        };
      });

      const singleModeBtn = container.querySelector("#ezeModeSingleRoundBtn");
      if (singleModeBtn) {
        singleModeBtn.onclick = () => {
          batchImportParsed.multiRoundPerDateMode = false;
          if ((batchImportParsed.selectedDates?.length || 0) > 2) {
            batchImportParsed.selectedDates = [batchImportParsed.availableDates[0].isoDate];
          }
          const d0 = batchImportParsed.selectedDates[0];
          if (d0) {
            batchImportRoundDate = d0;
            batchImportRoundLabel = isoDateToShortDanishRoundLabel(d0);
          }
          rebuildFilteredImportView(batchImportParsed, { state, team: activeTeam, rematchNames: false });
          rerenderSelf();
        };
      }

      const multiModeBtn = container.querySelector("#ezeModeMultiRoundBtn");
      if (multiModeBtn) {
        multiModeBtn.onclick = () => {
          batchImportParsed.multiRoundPerDateMode = true;
          if ((batchImportParsed.selectedDates?.length || 0) <= 1) {
            // Pre-select main test dates (>= 10 rows) so 2-row test/calibration days aren't selected unless wanted
            const major = batchImportParsed.availableDates.filter((x) => x.rowCount >= 10).map((x) => x.isoDate);
            batchImportParsed.selectedDates = major.length >= 2 ? major : batchImportParsed.availableDates.map((x) => x.isoDate);
          }
          rebuildFilteredImportView(batchImportParsed, { state, team: activeTeam, rematchNames: false });
          rerenderSelf();
        };
      }

      const selAllDatesBtn = container.querySelector("#ezeSelectAllDatesBtn");
      if (selAllDatesBtn) {
        selAllDatesBtn.onclick = () => {
          batchImportParsed.multiRoundPerDateMode = true;
          batchImportParsed.selectedDates = batchImportParsed.availableDates.map((x) => x.isoDate);
          rebuildFilteredImportView(batchImportParsed, { state, team: activeTeam, rematchNames: false });
          rerenderSelf();
        };
      }

      const alphaChk = container.querySelector("#ezeStripAlphaPrefixChk");
      if (alphaChk) {
        alphaChk.onchange = () => {
          batchImportParsed.stripAlphaPrefixEnabled = alphaChk.checked;
          rebuildFilteredImportView(batchImportParsed, { state, team: activeTeam, rematchNames: true });
          rerenderSelf();
        };
      }

      container.querySelectorAll(".eze-act-target-sel").forEach((sel) => {
        sel.onchange = () => {
          const idx = Number(sel.dataset.aidx);
          if (batchImportParsed.activities[idx]) {
            batchImportParsed.activities[idx].targetModuleId = sel.value;
            rebuildFilteredImportView(batchImportParsed, { state, team: activeTeam, rematchNames: false });
            rerenderSelf();
          }
        };
      });

      container.querySelectorAll(".eze-ath-target-sel").forEach((sel) => {
        sel.onchange = () => {
          const rIdx = Number(sel.dataset.ridx);
          const imp = batchImportParsed.athletes[rIdx];
          if (!imp) return;
          imp.matchedAthleteId = sel.value;
          if (sel.value === "__create_new__") {
            imp.matchConfidence = "new";
            imp.matchReason = "Oprettes som ny på holdet";
          } else if (sel.value === "__skip__") {
            imp.matchConfidence = "skip";
            imp.matchReason = "Springes over";
          } else {
            imp.matchConfidence = "exact";
            imp.matchReason = "✓ Manuelt koblet";
          }
          rerenderSelf();
        };
      });

      container.querySelectorAll(".eze-newname-inp").forEach((inp) => {
        inp.oninput = () => {
          const rIdx = Number(inp.dataset.ridx);
          if (batchImportParsed.athletes[rIdx]) {
            batchImportParsed.athletes[rIdx].newAthleteName = inp.value;
          }
        };
      });

      container.querySelectorAll("[data-togtrial]").forEach((btn) => {
        btn.onclick = () => {
          const rIdx = Number(btn.dataset.ridx);
          const actName = btn.dataset.act;
          const trId = btn.dataset.togtrial;
          const list = batchImportParsed.athletes[rIdx]?.activities?.[actName] || [];
          const tr = list.find((t) => t.trialId === trId);
          if (tr) {
            tr.excluded = !tr.excluded;
            rerenderSelf();
          }
        };
      });

      container.querySelector("#ezeCancelImportBtn").onclick = () => {
        showBatchImportDrawer = false;
        batchImportParsed = null;
        batchImportFileName = "";
        rerenderSelf();
      };

      container.querySelector("#ezeConfirmImportBtn").onclick = () => {
        const rLbl = (container.querySelector("#ezeRoundLblInp")?.value || batchImportRoundLabel || "Test #1").trim();
        const rDate = container.querySelector("#ezeRoundDateInp")?.value || batchImportRoundDate;
        const eqName = (container.querySelector("#ezeEquipInp")?.value ?? batchImportEquipName).trim();

        const res = applyParsedImportToTeamRound({
          parsedImport: batchImportParsed,
          state,
          team: activeTeam,
          roundLabel: rLbl,
          roundDate: rDate,
          tester: activeRound?.tester || state.labSettings?.lastTester || "",
          equipmentName: eqName,
          newAthleteSex: container.querySelector("#ezeNewSexSel")?.value || batchImportNewSex
        });

        const firstMod = batchImportParsed.activities.find((a) => a.targetModuleId && a.targetModuleId !== "__ignore__")?.targetModuleId;
        const lastRoundLbl = res.roundsTouched?.[res.roundsTouched.length - 1] || rLbl;
        openedTestTeamId = activeTeam?.id || "";
        selectedRoundKey = lastRoundLbl.toLowerCase();
        if (firstMod) activeStationId = firstMod;
        showBatchImportDrawer = false;
        batchImportParsed = null;
        batchImportFileName = "";
        batchImportBannerMsg = `✓ Importerede holdfil (${res.roundsTouched?.length || 1} runde${(res.roundsTouched?.length || 1) === 1 ? "" : "r"}: ${(res.roundsTouched || [rLbl]).join(", ")}): ${res.updatedCount} koblet til eksisterende spillere, ${res.createdCount} oprettet som nye.`;
        onMutate({ athletes: res.touchedAthletes, syncMeta: true, rerender: true });
      };
    }
  }

  container.querySelectorAll("[data-pickround]").forEach((btn) => {
    btn.onclick = () => {
      if (btn.dataset.pickteam) openedTestTeamId = btn.dataset.pickteam;
      selectedRoundKey = btn.dataset.pickround;
      showCreateRoundForm = false;
      showEditRoundDrawer = false;
      pendingRemoveStationId = null;
      rerenderSelf();
    };
  });

  container.querySelector("#thOpenNewRoundBtn").onclick = () => {
    showCreateRoundForm = !showCreateRoundForm;
    showEditRoundDrawer = false;
    showBatchImportDrawer = false;
    pendingRemoveStationId = null;
    rerenderSelf();
  };
  const cancelNr = container.querySelector("#thCancelNewRoundBtn");
  if (cancelNr) {
    cancelNr.onclick = () => {
      showCreateRoundForm = false;
      rerenderSelf();
    };
  }

  wireTesterCombo({
    container,
    inputId: "nrTesterInp",
    state,
    onChange: () => {},
    onListMutated: () => onMutate({ syncMeta: true, rerender: true })
  });

  // Live interactive styling on Categorized Round Builder checkboxes + iPad pill switches
  container.querySelectorAll(".nr-mod-chk, .er-mod-chk").forEach((chk) => {
    chk.onchange = () => {
      const row = chk.closest(".round-mod-row");
      if (!row) return;
      row.classList.toggle("is-on", chk.checked);
      const pill = row.querySelector(".round-ipad-pill-toggle");
      const ipChk = pill?.querySelector("input");
      if (pill) {
        pill.style.opacity = chk.checked ? "" : "0.35";
        pill.style.pointerEvents = chk.checked ? "" : "none";
        if (chk.checked && ipChk) {
          ipChk.checked = isDefaultFloorIpadModule(chk.value, state.labSettings);
        }
        pill.classList.toggle("is-ipad-on", Boolean(chk.checked && ipChk?.checked));
      }
    };
  });
  container.querySelectorAll(".round-ipad-pill-toggle").forEach((pill) => {
    const ipChk = pill.querySelector("input");
    if (!ipChk) return;
    ipChk.onchange = () => {
      pill.classList.toggle("is-ipad-on", ipChk.checked);
    };
  });

  const confirmNr = container.querySelector("#nrConfirmCreateBtn");
  if (confirmNr) {
    confirmNr.onclick = () => {
      const rLabel = container.querySelector("#nrLabelInp").value.trim() || "Test #1";
      const rDate = container.querySelector("#nrDateInp").value || new Date().toISOString().slice(0, 10);
      const rTester = container.querySelector("#nrTesterInp").value.trim();
      const pickedMods = Array.from(container.querySelectorAll(".nr-mod-chk:checked")).map((c) => c.value);
      const pickedIpadMods = Array.from(container.querySelectorAll(".nr-ipad-chk:checked")).map((c) => c.value).filter((id) => pickedMods.includes(id));

      if (rTester) registerTesterInSettings(state.labSettings, rTester);
      if (activeTeam) {
        upsertPlannedRoundOnTeam(activeTeam, {
          roundLabel: rLabel,
          name: `Test — ${rLabel}`,
          date: rDate,
          tester: rTester,
          activeModules: [...pickedMods],
          ipadModules: [...pickedIpadMods]
        });
      }
      const touched = [];
      for (const ath of teamMembers) {
        ath.tests = ath.tests || [];
        let existing = ath.tests.find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === rLabel.toLowerCase());
        if (!existing) {
          const prev = ath.tests[ath.tests.length - 1] || null;
          existing = {
            id: uid("tst"),
            updatedAt: Date.now(),
            name: `Test #${ath.tests.length + 1} — ${rLabel}`,
            roundLabel: rLabel,
            date: rDate,
            weightKg: "",
            heightCm: prev?.heightCm ?? "",
            invalidTest: false,
            equipment: { tester: rTester },
            moduleEquipment: { ...(prev?.moduleEquipment || {}) },
            jumpReachVariants: prev?.jumpReachVariants ? [...prev.jumpReachVariants] : ["jr_both_two_standing"],
            activeModules: [...pickedMods],
            ipadModules: [...pickedIpadMods],
            metrics: {},
            scalarTrials: {},
            coupledTrials: {},
            collapsedModules: [],
            trialsByModule: {}
          };
          recomputeTestSessionMetrics(existing, state.labSettings);
          ath.tests.push(existing);
          ath.updatedAt = Date.now();
          touched.push(ath);
        }
      }
      openedTestTeamId = activeTeam?.id || "";
      selectedRoundKey = rLabel.toLowerCase();
      activeStationId = "__bio";
      showCreateRoundForm = false;
      onMutate({ athletes: touched, syncMeta: true, rerender: true });
    };
  }

  if (activeRound && !showCreateRoundForm) {
    container.querySelector("#thToggleEditRoundBtn").onclick = () => {
      showEditRoundDrawer = !showEditRoundDrawer;
      if (showEditRoundDrawer) {
        editRoundDraftMods = [...roundModIds];
        editRoundDraftIpad = [...roundIpadModIds];
      } else {
        editRoundDraftMods = null;
        editRoundDraftIpad = null;
      }
      confirmingDeleteRound = false;
      pendingRemoveStationId = null;
      rerenderSelf();
    };

    if (showEditRoundDrawer) {
      wireTesterCombo({
        container,
        inputId: "erTesterInp",
        state,
        onChange: () => {},
        onListMutated: () => onMutate({ syncMeta: true, rerender: true })
      });
      container.querySelector("#erCancelBtn").onclick = () => {
        showEditRoundDrawer = false;
        confirmingDeleteRound = false;
        rerenderSelf();
      };
      const askDelR = container.querySelector("#erAskDelRoundBtn");
      if (askDelR) askDelR.onclick = () => { confirmingDeleteRound = true; rerenderSelf(); };
      const cancelDelR = container.querySelector("#erCancelDelRoundBtn");
      if (cancelDelR) cancelDelR.onclick = () => { confirmingDeleteRound = false; rerenderSelf(); };
      const confirmDelR = container.querySelector("#erConfirmDelRoundBtn");
      if (confirmDelR) {
        confirmDelR.onclick = () => {
          const removedPlanned = removePlannedRoundFromTeam(activeTeam, activeRound.key, state);
          if (removedPlanned && activeTeam) {
            state.trash.rounds = Array.isArray(state.trash.rounds) ? state.trash.rounds : [];
            state.trash.rounds.unshift({
              trashId: uid("tr_rnd"),
              deletedAt: Date.now(),
              teamId: activeTeam.id,
              teamName: activeTeam.name,
              plannedRound: removedPlanned
            });
          }
          const touched = [];
          for (const ath of teamMembers) {
            const idx = (ath.tests || []).findIndex((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
            if (idx !== -1) {
              const [removed] = ath.tests.splice(idx, 1);
              state.trash.tests.unshift({ trashId: uid("tr_tst"), deletedAt: Date.now(), athleteId: ath.id, athleteName: ath.profile?.name || "Udøver", test: removed });
              if (!state.deletedIds.tests.includes(removed.id)) state.deletedIds.tests.push(removed.id);
              ath.updatedAt = Date.now();
              touched.push(ath);
            }
          }
          openedTestTeamId = "";
          selectedRoundKey = "";
          showEditRoundDrawer = false;
          confirmingDeleteRound = false;
          onMutate({ athletes: touched, syncMeta: true, rerender: true });
        };
      }

      if (!Array.isArray(editRoundDraftMods)) editRoundDraftMods = [...roundModIds];
      if (!Array.isArray(editRoundDraftIpad)) editRoundDraftIpad = [...roundIpadModIds];

      const erDndList = container.querySelector("#erDraftModsDndList");
      if (erDndList) {
        attachDragSort({
          container: erDndList,
          itemSelector: ".disc-ordered-row",
          handleSelector: ".drag-grip",
          idAttr: "data-dndid",
          horizontal: false,
          onReorder: (nextOrder) => {
            editRoundDraftMods = nextOrder;
            rerenderSelf();
          }
        });
      }

      container.querySelectorAll(".er-tog-ipad-btn").forEach((btn) => {
        btn.onclick = () => {
          const mid = btn.dataset.modid;
          if (editRoundDraftIpad.includes(mid)) editRoundDraftIpad = editRoundDraftIpad.filter((x) => x !== mid);
          else editRoundDraftIpad.push(mid);
          rerenderSelf();
        };
      });

      container.querySelectorAll(".er-rem-mod-btn").forEach((btn) => {
        btn.onclick = () => {
          const mid = btn.dataset.modid;
          editRoundDraftMods = editRoundDraftMods.filter((x) => x !== mid);
          editRoundDraftIpad = editRoundDraftIpad.filter((x) => x !== mid);
          rerenderSelf();
        };
      });

      const erAddSel = container.querySelector("#erAddModSel");
      if (erAddSel) {
        erAddSel.onchange = () => {
          const mid = erAddSel.value;
          if (!mid) return;
          if (!editRoundDraftMods.includes(mid)) editRoundDraftMods.push(mid);
          const stdIpad = getEffectiveIpadModulesForTeam(activeTeam, state.labSettings);
          if ((stdIpad.includes(mid) || isDefaultFloorIpadModule(mid, state.labSettings)) && !editRoundDraftIpad.includes(mid)) {
            editRoundDraftIpad.push(mid);
          }
          rerenderSelf();
        };
      }

      const erResetBtn = container.querySelector("#erResetToStdBtn");
      if (erResetBtn) {
        erResetBtn.onclick = () => {
          editRoundDraftMods = [...stdMods];
          editRoundDraftIpad = [...getEffectiveIpadModulesForTeam(activeTeam, state.labSettings)];
          rerenderSelf();
        };
      }

      container.querySelector("#erSaveBtn").onclick = () => {
        const nextLbl = container.querySelector("#erLabelInp").value.trim() || activeRound.roundLabel;
        const nextDate = container.querySelector("#erDateInp").value || activeRound.date;
        const nextTester = container.querySelector("#erTesterInp").value.trim();
        if (nextTester) registerTesterInSettings(state.labSettings, nextTester);
        const checkedMods = [...editRoundDraftMods];
        const checkedIpadMods = editRoundDraftIpad.filter((id) => checkedMods.includes(id));

        if (activeTeam) {
          upsertPlannedRoundOnTeam(activeTeam, {
            roundLabel: nextLbl,
            name: `Test — ${nextLbl}`,
            date: nextDate,
            tester: nextTester,
            activeModules: [...checkedMods],
            ipadModules: [...checkedIpadMods]
          }, activeRound.key);
        }

        const touched = [];
        for (const ath of teamMembers) {
          const t = (ath.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
          if (t) {
            t.roundLabel = nextLbl;
            if (!t.name || t.name.includes(activeRound.roundLabel)) {
              const tIdx = ath.tests.indexOf(t) + 1;
              t.name = `Test #${tIdx} — ${nextLbl}`;
            }
            t.date = nextDate;
            t.equipment = t.equipment || {};
            t.equipment.tester = nextTester;
            t.activeModules = [...checkedMods];
            t.ipadModules = [...checkedIpadMods];
            t.updatedAt = Date.now();
            ath.updatedAt = Date.now();
            touched.push(ath);
          }
        }
        selectedRoundKey = nextLbl.toLowerCase();
        if (activeStationId !== "__bio" && !checkedMods.includes(activeStationId)) activeStationId = "__bio";
        showEditRoundDrawer = false;
        editRoundDraftMods = null;
        editRoundDraftIpad = null;
        onMutate({ athletes: touched, syncMeta: true, rerender: true });
      };
    }

    const stBatchAcpInp = container.querySelector("#thStationBatchAcpInput");
    if (stBatchAcpInp) {
      stBatchAcpInp.onchange = async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = "";
        if (!files.length) return;
        try {
          showBatchImportDrawer = true;
          batchImportParsed = await parseTeamAcpBatchFiles(files, { state, team: activeTeam });
          batchImportFileName = batchImportParsed.fileCount === 1
            ? (batchImportParsed._allRawRecords?.[0]?.fileName || files[0].name)
            : `${batchImportParsed.fileCount} .acp-filer`;
          batchImportRoundDate = batchImportParsed.detectedIsoDate || activeRound?.date || new Date().toISOString().slice(0, 10);
          batchImportRoundLabel = activeRound?.roundLabel || isoDateToShortDanishRoundLabel(batchImportRoundDate);
          batchImportEquipName = batchImportParsed.equipmentSuggestion || "AccuPower Kraftplatform";
          batchImportNewSex = getEffectiveTeamSex(activeTeam) === "Kvinde" ? "Kvinde" : "Mand";
        } catch (err) {
          batchImportBannerMsg = `Kunne ikke læse .acp-filer: ${err.message}`;
        }
        rerenderSelf();
      };
    }

    const fpArenaBtn = container.querySelector("#thOpenFpLiveArenaBtn");
    if (fpArenaBtn && activeMod) {
      fpArenaBtn.onclick = () => {
        openForcePlateLiveArena({
          state,
          team: activeTeam,
          roundName: activeRound.roundLabel,
          roundDate: activeRound.date,
          moduleId: activeMod.id,
          rosterMembers: teamMembers,
          onMutate
        });
      };
    }

    container.querySelectorAll("[data-togipadstation]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const mid = btn.dataset.togipadstation;
        const nextSet = new Set(roundIpadModIds);
        if (nextSet.has(mid)) nextSet.delete(mid);
        else nextSet.add(mid);
        const nextArr = Array.from(nextSet);
        if (activeTeam) {
          upsertPlannedRoundOnTeam(activeTeam, {
            roundLabel: activeRound.roundLabel,
            date: activeRound.date,
            tester: activeRound.tester,
            activeModules: [...roundModIds],
            ipadModules: [...nextArr]
          }, activeRound.key);
        }
        const touched = [];
        for (const ath of teamMembers) {
          const t = (ath.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
          if (t) {
            t.ipadModules = [...nextArr];
            t.updatedAt = Date.now();
            ath.updatedAt = Date.now();
            touched.push(ath);
          }
        }
        onMutate({ athletes: touched, syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll("[data-pickstation]").forEach((btn) => {
      btn.onclick = () => {
        activeStationId = btn.dataset.pickstation;
        pendingRemoveStationId = null;
        rerenderSelf();
      };
    });

    container.querySelectorAll("[data-askremstation]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        pendingRemoveStationId = btn.dataset.askremstation;
        rerenderSelf();
      };
    });

    const cancelRemSt = container.querySelector("#cancelRemStationBtn");
    if (cancelRemSt) cancelRemSt.onclick = () => { pendingRemoveStationId = null; rerenderSelf(); };

    const confirmRemSt = container.querySelector("#confirmRemStationBtn");
    if (confirmRemSt) {
      confirmRemSt.onclick = () => {
        const rmId = pendingRemoveStationId;
        pendingRemoveStationId = null;
        if (activeTeam) {
          const nextMods = roundModIds.filter((x) => x !== rmId);
          upsertPlannedRoundOnTeam(activeTeam, {
            roundLabel: activeRound.roundLabel,
            date: activeRound.date,
            tester: activeRound.tester,
            activeModules: nextMods,
            ipadModules: roundIpadModIds.filter((x) => x !== rmId)
          }, activeRound.key);
        }
        const touched = [];
        for (const ath of teamMembers) {
          const t = (ath.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
          if (t && Array.isArray(t.activeModules) && t.activeModules.includes(rmId)) {
            t.activeModules = t.activeModules.filter((x) => x !== rmId);
            t.updatedAt = Date.now();
            ath.updatedAt = Date.now();
            touched.push(ath);
          }
        }
        if (activeStationId === rmId) activeStationId = "__bio";
        onMutate({ athletes: touched, syncMeta: true, rerender: true });
      };
    }

    const addStationSel = container.querySelector("#thAddStationToRoundSel");
    if (addStationSel) {
      addStationSel.onchange = () => {
        const mid = addStationSel.value;
        if (!mid) return;
        if (activeTeam) {
          const nextMods = roundModIds.includes(mid) ? [...roundModIds] : [...roundModIds, mid];
          const nextIpad = isDefaultFloorIpadModule(mid, state.labSettings)
            ? Array.from(new Set([...roundIpadModIds, mid]))
            : [...roundIpadModIds];
          upsertPlannedRoundOnTeam(activeTeam, {
            roundLabel: activeRound.roundLabel,
            date: activeRound.date,
            tester: activeRound.tester,
            activeModules: nextMods,
            ipadModules: nextIpad
          }, activeRound.key);
        }
        const touched = [];
        for (const ath of teamMembers) {
          const t = (ath.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
          if (t && !t.activeModules.includes(mid)) {
            t.activeModules.push(mid);
            if (isDefaultFloorIpadModule(mid, state.labSettings)) {
              t.ipadModules = Array.from(new Set([...(Array.isArray(t.ipadModules) ? t.ipadModules : roundIpadModIds), mid]));
            }
            t.updatedAt = Date.now();
            ath.updatedAt = Date.now();
            touched.push(ath);
          }
        }
        activeStationId = mid;
        onMutate({ athletes: touched, syncMeta: true, rerender: true });
      };
    }

    const jrVarSel = container.querySelector("#thJrActiveVariantSel");
    if (jrVarSel) {
      jrVarSel.onchange = () => {
        const vk = jrVarSel.value;
        const m = vk.match(/^jr_(both|best_leg|left|right)_(two|one)_(standing|three_step|runup)$/);
        if (m) {
          stationJrLegs = m[1];
          stationJrArms = m[2];
          stationJrApproach = m[3];
        }
        rerenderSelf();
      };
    }

    container.querySelectorAll(".th-jr-allow-chk").forEach((chk) => {
      chk.onchange = () => {
        const picked = Array.from(container.querySelectorAll(".th-jr-allow-chk:checked")).map((c) => c.value);
        roundAllowedJrVariants = picked.length ? picked : ["jr_both_two_standing"];
        if (activeTeam) {
          upsertPlannedRoundOnTeam(activeTeam, {
            roundLabel: activeRound.roundLabel,
            date: activeRound.date,
            tester: activeRound.tester,
            activeModules: [...roundModIds],
            allowedJrVariants: [...roundAllowedJrVariants]
          }, activeRound.key);
        }
        const touched = [];
        for (const ath of teamMembers) {
          for (const t of ath.tests || []) {
            if (testMatchesRoundObj(t, activeRound)) {
              t.allowedJrVariants = [...roundAllowedJrVariants];
              t.updatedAt = Date.now();
              ath.updatedAt = Date.now();
              touched.push(ath);
            }
          }
        }
        onMutate({ athletes: touched, syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll("[data-sjrlegs]").forEach((b) => {
      b.onclick = () => {
        stationJrLegs = b.dataset.sjrlegs;
        const nextK = makeJumpReachVariantKey(stationJrLegs, stationJrArms, stationJrApproach);
        if (!roundAllowedJrVariants.includes(nextK)) roundAllowedJrVariants = [...roundAllowedJrVariants, nextK];
        rerenderSelf();
      };
    });
    container.querySelectorAll("[data-sjrarms]").forEach((b) => {
      b.onclick = () => {
        stationJrArms = b.dataset.sjrarms;
        const nextK = makeJumpReachVariantKey(stationJrLegs, stationJrArms, stationJrApproach);
        if (!roundAllowedJrVariants.includes(nextK)) roundAllowedJrVariants = [...roundAllowedJrVariants, nextK];
        rerenderSelf();
      };
    });
    container.querySelectorAll("[data-sjrappr]").forEach((b) => {
      b.onclick = () => {
        stationJrApproach = b.dataset.sjrappr;
        const nextK = makeJumpReachVariantKey(stationJrLegs, stationJrArms, stationJrApproach);
        if (!roundAllowedJrVariants.includes(nextK)) roundAllowedJrVariants = [...roundAllowedJrVariants, nextK];
        rerenderSelf();
      };
    });

    const addColBtn = container.querySelector("#thAddTrialColBtn");
    if (addColBtn) addColBtn.onclick = () => { stationTrialCols++; rerenderSelf(); };

    container.querySelector("#thOpenRoundQrBtn").onclick = () => {
      if (onOpenRoundIpadQr && activeTeam) {
        onOpenRoundIpadQr({
          team: activeTeam,
          roundName: activeRound.roundLabel,
          roundDate: activeRound.date,
          roundModuleIds: roundModIds,
          roundIpadModuleIds: roundIpadModIds,
          initialStationId: activeStationId,
          jrVariantKey: activeJrVariantKey,
          allowedJrVariants: Array.from(new Set([...roundAllowedJrVariants, activeJrVariantKey]))
        });
      }
    };

    const ensureRoundOnMember = (ath) => {
      let t = (ath.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
      if (!t) {
        const prev = ath.tests?.[ath.tests.length - 1] || null;
        t = {
          id: uid("tst"),
          updatedAt: Date.now(),
          name: `Test #${(ath.tests || []).length + 1} — ${activeRound.roundLabel}`,
          roundLabel: activeRound.roundLabel,
          date: activeRound.date || new Date().toISOString().slice(0, 10),
          weightKg: "",
          heightCm: prev?.heightCm ?? "",
          invalidTest: false,
          equipment: { tester: activeRound.tester || state.labSettings?.lastTester || "" },
          moduleEquipment: { ...(prev?.moduleEquipment || {}) },
          jumpReachVariants: activeMod?.isJumpReachCard ? [activeJrVariantKey] : ["jr_both_two_standing"],
          activeModules: [...roundModIds],
          metrics: {},
          scalarTrials: {},
          coupledTrials: {},
          collapsedModules: [],
          trialsByModule: {}
        };
        ath.tests = ath.tests || [];
        ath.tests.push(t);
      } else {
        if (activeStationId !== "__bio" && !t.activeModules.includes(activeStationId)) t.activeModules.push(activeStationId);
        if (activeMod?.isJumpReachCard) t.jumpReachVariants = Array.from(new Set([...(t.jumpReachVariants || []), activeJrVariantKey]));
      }
      return t;
    };

    container.querySelectorAll(".floor-dob-inp").forEach((inp) => {
      inp.onchange = () => {
        const ath = teamMembers.find((a) => a.id === inp.dataset.fath);
        if (!ath) return;
        ath.profile.dob = inp.value;
        ath.updatedAt = Date.now();
        onMutate({ athlete: ath, rerender: false });
      };
    });

    container.querySelectorAll(".floor-consent-chk").forEach((chk) => {
      chk.onchange = () => {
        const ath = teamMembers.find((a) => a.id === chk.dataset.fath);
        if (!ath) return;
        ath.profile.consentAccepted = chk.checked;
        ath.profile.consentAcceptedAt = chk.checked ? Date.now() : null;
        ath.updatedAt = Date.now();
        onMutate({ athlete: ath, rerender: true });
      };
    });

    // Lynhurtig in-place DOM-opdatering ved Tab-indtastning på store hold (0 fulde DOM-rebuilds = intet fokus-hak!)
    const updateFloorRowAndCountsInPlace = (ath, t) => {
      const trEl = Array.from(container.querySelectorAll("tr[data-floorrow-ath]")).find((el) => el.dataset.floorrowAth === ath.id);
      if (trEl) {
        const rowDone = activeStationId === "__bio"
          ? Boolean(t?.weightKg)
          : editFields.some((f) => t?.metrics?.[f.key] !== undefined && t?.metrics?.[f.key] !== "" && t?.metrics?.[f.key] !== null);
        trEl.classList.toggle("is-completed-row", rowDone);

        if (useMultiTrialFloorCols && editFields[0]) {
          const bestTd = trEl.querySelector("[data-floorbest-ath]");
          if (bestTd) {
            const bv = t?.metrics?.[editFields[0].key];
            bestTd.textContent = typeof bv === "number" ? bv.toFixed(editFields[0].dec ?? 1).replace(".", ",") : "–";
          }
        } else if (activeStationId !== "__bio") {
          // Synkronisér koblede redigerbare felter på samme række (f.eks. IMTP kg <-> N og Yo-Yo trin/shuttle <-> meter)
          trEl.querySelectorAll(".floor-metric-inp").forEach((otherInp) => {
            if (otherInp === document.activeElement) return;
            const k = otherInp.dataset.fmet;
            const curV = t?.metrics?.[k];
            otherInp.value = curV !== undefined && curV !== null ? String(curV) : "";
          });
        }

        trEl.querySelectorAll("[data-floorderived-ath]").forEach((tdEl) => {
          const dk = tdEl.dataset.dkey;
          const df = derivedFields.find((x) => x.key === dk);
          const dv = t?.metrics?.[dk];
          tdEl.textContent = typeof dv === "number" ? dv.toFixed(df?.dec ?? 1).replace(".", ",") : "–";
        });

        trEl.querySelectorAll(".jump-ath-data-btn, .jump-ath-sheet-btn").forEach((b) => {
          if (t?.id) b.dataset.tid = t.id;
        });
      }

      // Opdatér station-tællere og top-badge uden at røre input-felterne
      let bioDone = 0;
      let anyTested = 0;
      for (const mAth of teamMembers) {
        const mt = (mAth.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
        if (mt?.weightKg) bioDone++;
        if (hasAnyRecordedTestData(mt)) anyTested++;
      }
      const bioTabBtn = container.querySelector('[data-pickstation="__bio"]');
      if (bioTabBtn) bioTabBtn.textContent = `⚖️ 1. Vægt & Højde (${bioDone}/${teamMembers.length})`;

      roundModIds.forEach((mid, idx) => {
        const m = getModuleById(mid, state.labSettings);
        const stBtn = Array.from(container.querySelectorAll("[data-pickstation]")).find((b) => b.dataset.pickstation === mid);
        if (!m || !stBtn) return;
        const fKeys = (m.fields || []).filter((f) => f.editable && !f.derived).map((f) => f.key);
        const doneCnt = teamMembers.filter((a) => {
          const mt = (a.tests || []).find((x) => (x.roundLabel || x.name || "").trim().toLowerCase() === activeRound.key);
          return mt && fKeys.some((k) => mt.metrics?.[k] !== undefined && mt.metrics?.[k] !== "" && mt.metrics?.[k] !== null);
        }).length;
        const ico = m.surfaceBadge ? m.surfaceBadge.split(" ")[0] + " " : "";
        stBtn.textContent = `${idx + 2}. ${ico}${m.shortName || m.name} (${doneCnt}/${teamMembers.length})`;
      });

      const topBadge = container.querySelector("#thTopRoundTestedBadge");
      if (topBadge) {
        const allDone = anyTested >= teamMembers.length && teamMembers.length > 0;
        topBadge.textContent = `👥 ${anyTested} / ${teamMembers.length} har taget testen`;
        topBadge.style.background = allDone ? "#dcfce7" : "#e0f2fe";
        topBadge.style.color = allDone ? "#166534" : "#075985";
        topBadge.style.borderColor = allDone ? "#86efac" : "#bae6fd";
      }
    };

    container.querySelectorAll(".floor-trial-inp").forEach((inp) => {
      inp.onchange = () => {
        const ath = teamMembers.find((a) => a.id === inp.dataset.fath);
        if (!ath) return;
        const t = ensureRoundOnMember(ath);
        const fk = inp.dataset.rawkey;
        const tidx = Number(inp.dataset.tidx) || 0;
        t.scalarTrials = t.scalarTrials || {};
        if (!Array.isArray(t.scalarTrials[fk])) t.scalarTrials[fk] = t.metrics?.[fk] ? [t.metrics[fk]] : [];
        const raw = inp.value.trim();
        t.scalarTrials[fk][tidx] = raw === "" ? "" : Number(raw.replace(",", "."));
        const anyValid = t.scalarTrials[fk].some((v) => v !== "" && Number.isFinite(Number(v)) && Number(v) > 0);
        if (!anyValid) { delete t.metrics[fk]; recordClearedMetricStamp(t, fk); }
        else clearFieldTombstoneOnSet(t, fk);
        t.updatedAt = Date.now();
        ath.updatedAt = Date.now();
        recomputeTestSessionMetrics(t, state.labSettings);
        updateFloorRowAndCountsInPlace(ath, t);
        onMutate({ athlete: ath, rerender: false });
      };
    });

    container.querySelectorAll(".floor-bio-inp, .floor-metric-inp").forEach((inp) => {
      inp.onchange = () => {
        const ath = teamMembers.find((a) => a.id === inp.dataset.fath);
        if (!ath) return;
        const t = ensureRoundOnMember(ath);
        const fmet = inp.dataset.fmet;
        const raw = inp.value.trim();
        const num = raw === "" ? null : Number(raw.replace(",", "."));
        if (fmet === "__weight") {
          t.weightKg = num ?? "";
          if (t.weightKg === "") recordClearedMetricStamp(t, "weightKg");
          else clearFieldTombstoneOnSet(t, "weightKg");
        } else if (fmet === "__height") {
          t.heightCm = num ?? "";
          if (t.heightCm === "") recordClearedMetricStamp(t, "heightCm");
          else clearFieldTombstoneOnSet(t, "heightCm");
        } else {
          if (num === null || !Number.isFinite(num)) {
            delete t.metrics[fmet];
            recordClearedMetricStamp(t, fmet);
            if (fmet === "imtp_max_force_n" || fmet === "imtp_max_force_kg") {
              delete t.metrics.imtp_max_force_n;
              delete t.metrics.imtp_max_force_kg;
              recordClearedMetricStamp(t, ["imtp_max_force_n", "imtp_max_force_kg", "imtp_rel_strength"]);
            }
          } else {
            clearFieldTombstoneOnSet(t, fmet);
            t.metrics[fmet] = num;
            if (fmet === "imtp_max_force_kg") t.metrics.imtp_max_force_n = Math.round(num * 9.81);
            if (fmet === "imtp_max_force_n") t.metrics.imtp_max_force_kg = +(num / 9.81).toFixed(1);
            for (const yk of ["ir1", "ir2"]) {
              if (fmet === `yoyo_${yk}_level` || fmet === `yoyo_${yk}_shuttle`) {
                const lv = t.metrics[`yoyo_${yk}_level`];
                const sh = t.metrics[`yoyo_${yk}_shuttle`] || 1;
                if (lv) t.metrics[`yoyo_${yk}_m`] = yoyoLevelShuttleToMeters(yk, lv, sh);
              } else if (fmet === `yoyo_${yk}_m`) {
                const ls = yoyoMetersToLevelShuttle(yk, num);
                if (ls) { t.metrics[`yoyo_${yk}_level`] = ls.level; t.metrics[`yoyo_${yk}_shuttle`] = ls.shuttle; }
              }
            }
          }
        }
        t.updatedAt = Date.now();
        ath.updatedAt = Date.now();
        recomputeTestSessionMetrics(t, state.labSettings);
        updateFloorRowAndCountsInPlace(ath, t);
        onMutate({ athlete: ath, rerender: false });
      };
    });

    const emptyGotoAddBtn = container.querySelector("#thEmptyRosterGotoAddBtn");
    if (emptyGotoAddBtn && activeTeam) {
      emptyGotoAddBtn.onclick = () => {
        if (onJumpToTeamRosterImport) onJumpToTeamRosterImport(activeTeam.id);
      };
    }
    const emptyOpenResBtn = container.querySelector("#thEmptyRosterOpenResImpBtn");
    if (emptyOpenResBtn) {
      emptyOpenResBtn.onclick = () => {
        showBatchImportDrawer = true;
        batchImportRoundLabel = activeRound.roundLabel || "Test #1";
        batchImportRoundDate = activeRound.date || new Date().toISOString().slice(0, 10);
        rerenderSelf();
      };
    }

    container.querySelectorAll(".jump-ath-data-btn").forEach((btn) => {
      btn.onclick = () => onSelectAthleteTest && onSelectAthleteTest(btn.dataset.athid, btn.dataset.tid || null, "data");
    });
    container.querySelectorAll(".jump-ath-sheet-btn").forEach((btn) => {
      btn.onclick = () => onSelectAthleteTest && onSelectAthleteTest(btn.dataset.athid, btn.dataset.tid || null, "overview");
    });
  }

  restorePendingFocus(container);
}
