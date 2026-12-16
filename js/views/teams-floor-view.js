// js/views/teams-floor-view.js — "🏟️ Hold" v15:
// - Sticky filterbjælke i toppen (Søg hold + Filtrér på disciplin + "+ Opret nyt hold"-knap i højre hjørne)
// - Klik direkte på et hold for at åbne deltagerne på holdet (med "← Tilbage til Hold")
// - Direkte "📥 Importér" på hvert hold (håndterer BÅDE EzeJump / Swift Speedlight resultatfiler OG almindelige deltager-navnelister!)
// - 100% frie Discipliner uden nogen hardkodning (omdøb, slet og opret frit)
import {
  getAllTestModules,
  getModuleById,
  formatModuleOptionLabel,
  getDisciplineById,
  getEffectiveModulesForTeam,
  DEFAULT_TEAM_CATEGORIES,
  getEffectiveTeamSex,
  getEffectiveTeamCategory,
  inferTeamCategoryFromName,
  formatTeamCategoryBadge,
  teamCategoryToDefaultAthleteCategory,
  syncPlannedRoundsToAthlete,
  getEffectiveTeamStartDate,
  isDefaultFloorIpadModule,
  normalizeSexValue,
  normalizeNestedTagPath,
  splitNestedTagSegments,
  getNestedTagAncestors,
  buildHierarchicalTagOptions,
  previewRenameTagAcrossWorkspace,
  renameTagAcrossWorkspace,
  uid
} from "../storage.js?v=70";
import { captureCurrentFocusBeforeRender, restorePendingFocus } from "../focus-guard.js?v=70";
import { attachDragSort } from "../dnd-sortable.js?v=70";
import { openBatchFeedbackModal } from "./overview-report-view.js?v=70";
import {
  parseDelimitedCsvMatrix,
  parseTeamResultMatrix,
  rebuildFilteredImportView,
  buildSprintSplitsForModule,
  isoDateToShortDanishRoundLabel,
  applyParsedImportToTeamRound,
  parseTeamAcpBatchFiles,
  isAcpFileList,
  extractDroppedFilesFromDataTransfer,
  findTeamMergeSuggestions,
  makeCanonicalMergePairKey,
  compareAthleteDobs,
  normName
} from "../ezejump-importer.js?v=70";

let activeSubTab = "teams_list"; // 'teams_list' | 'merge' | 'disciplines'

// Teams top filter bar + create drawer
let teamSearchQuery = "";
let teamDiscFilter = "";
let teamCategoryFilter = ""; // '' | 'VIH' | 'VIES' | 'Gymnasium' | 'Ekstern' | '__none__'
let teamSexFilter = ""; // '' | 'Mand' | 'Kvinde' | 'Begge'
const COLLAPSED_FOLDERS_KEY = "kraft_collapsed_team_folders_v1";
const collapsedTeamFolders = new Set((() => {
  try {
    const raw = localStorage.getItem(COLLAPSED_FOLDERS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map((s) => String(s).toLowerCase()) : [];
  } catch { return []; }
})());
function persistCollapsedTeamFolders() {
  try { localStorage.setItem(COLLAPSED_FOLDERS_KEY, JSON.stringify(Array.from(collapsedTeamFolders))); } catch {}
}
let teamSortBy = "date"; // 'date' | 'name'
let teamSortDir = "desc"; // 'desc' | 'asc'
let showNewTeamDrawer = false;
let editingTeamId = null;
let editingTeamNameDraft = "";
let editingTeamDiscDraft = "";
let editingTeamCategoryDraft = "";
let editingTeamSexDraft = "Begge";
let editingTeamDateDraft = "";
let editingTeamUseOverride = false;
let editingTeamDraftMods = [];
let confirmingDeleteTeamId = null;

function formatTeamSexBadge(sexVal) {
  if (sexVal === "Mand") return { label: "♂ Drenge / Mænd", short: "♂ Mand", bg: "#eff6ff", border: "#bfdbfe", color: "#1d4ed8" };
  if (sexVal === "Kvinde") return { label: "♀ Piger / Kvinder", short: "♀ Kvinde", bg: "#fdf2f8", border: "#fbcfe8", color: "#be185d" };
  return { label: "⚥ Begge køn", short: "⚥ Begge køn", bg: "#f0fdf4", border: "#bbf7d0", color: "#15803d" };
}

function formatIsoDateShortDa(isoStr) {
  if (!isoStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoStr)) return "";
  const [y, m, d] = isoStr.split("-");
  const months = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  const mi = Math.max(0, Math.min(11, parseInt(m, 10) - 1));
  return `${parseInt(d, 10)}. ${months[mi]} ${y}`;
}

// Per-team inline Import Drawer ('results' = EzeJump/Speedlight/Result-CSV | 'roster' = simple name list)
let importOpenForTeamId = null;
let teamImportMode = "results"; // 'results' | 'roster'
let teamBatchParsed = null;
let teamBatchFileName = "";
let teamBatchRoundLabel = "";
let teamBatchRoundDate = "";
let teamBatchEquipName = "";
let teamBatchNewSex = "Mand";
let teamBatchShowAllCenterAthletes = false;
let csvPreviewRows = [];
let teamBannerMsg = "";

// Merge tab state
let mergeCategoryFilter = "";
let selectedTeamForMerge = "__all__";
let swappedPairs = new Set();
let manualKeepId = "";
let manualMergeId = "";
let manualKeepQuery = "";
let manualMergeQuery = "";
let manualOpenPicker = ""; // '' | 'keep' | 'merge'
let mergeOutsideClickBound = false;
let mergeNoticeMsg = "";
let showDismissedMergeDrawer = false;

// Disciplines tab state (100% unlocked)
let showNewDisciplineForm = false;
let editingDisciplineId = null;
let confirmingDeleteDiscId = null;

export function openTeamsMergeForTeam(teamId) {
  activeSubTab = "merge";
  selectedTeamForMerge = teamId || "__all__";
  mergeNoticeMsg = "";
}

export function openTeamImportDrawer(teamId, mode = "roster") {
  activeSubTab = "teams_list";
  teamDiscFilter = "";
  teamCategoryFilter = "";
  teamSexFilter = "";
  teamSearchQuery = "";
  importOpenForTeamId = teamId || null;
  teamImportMode = mode === "results" ? "results" : "roster";
  teamBatchParsed = null;
  teamBatchFileName = "";
  csvPreviewRows = [];
}

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function extractRosterFromMatrix(matrix, { state, team } = {}) {
  if (!matrix.length) return [];
  const first = matrix[0].map((c) => String(c || "").toLowerCase().trim());
  const joinedTop = matrix.slice(0, 6).map((r) => r.join(" ").toLowerCase()).join(" ");

  if (
    (first.includes("athleteid") && (first.includes("acitivitytitle") || first.includes("activitytitle") || first.includes("jumpheight"))) ||
    joinedTop.includes("results for squads:") ||
    (joinedTop.includes("rfid tag") && joinedTop.includes("test name"))
  ) {
    const parsed = parseTeamResultMatrix(matrix, { state, team });
    const seenExt = new Map();
    for (const rec of parsed._allRawRecords || []) {
      const k = rec.extId || rec.rawName;
      if (!seenExt.has(k)) {
        const clean = parsed.stripAlphaPrefixEnabled ? rec.baseCleanName.replace(/^([A-Za-z]|[Zz]{2,12})\s+/, "").trim() : rec.baseCleanName;
        seenExt.set(k, {
          name: clean,
          rawAlias: rec.rawName !== clean ? rec.rawName : "",
          ezejumpId: parsed.sourceFormat === "ezejump" ? rec.extId : "",
          speedlightId: parsed.sourceFormat === "speedlight" ? rec.extId : "",
          sex: /dreng|herre|mænd|mand/i.test(parsed.detectedSquadName || "") ? "Mand" : (/pige|dame|kvinde/i.test(parsed.detectedSquadName || team?.name || "") ? "Kvinde" : ""),
          dob: "",
          email: "",
          category: ""
        });
      }
    }
    return Array.from(seenExt.values()).sort((a, b) => a.name.localeCompare(b.name, "da"));
  }

  const hasHeader = first.some((c) => ["navn", "name", "fornavn", "firstname", "køn", "sex", "fødselsdato", "dob", "email", "hold", "tag"].some((k) => c.includes(k)));
  const startRow = hasHeader ? 1 : 0;

  let idxName = 0, idxFirst = -1, idxLast = -1, idxSex = -1, idxDob = -1, idxEmail = -1, idxCat = -1;
  if (hasHeader) {
    idxName = first.findIndex((c) => c === "navn" || c === "name" || c.includes("fulde navn"));
    idxFirst = first.findIndex((c) => c.includes("fornavn") || c === "first" || c === "firstname");
    idxLast = first.findIndex((c) => c.includes("efternavn") || c === "last" || c === "lastname");
    idxSex = first.findIndex((c) => c.includes("køn") || c.includes("sex") || c.includes("gender"));
    idxDob = first.findIndex((c) => c.includes("fødsel") || c.includes("dob") || c.includes("birth"));
    idxEmail = first.findIndex((c) => c.includes("mail"));
    idxCat = first.findIndex((c) => c.includes("kategori") || c.includes("category"));
    if (idxName === -1 && idxFirst === -1) idxName = 0;
  } else if (matrix[0].length >= 2) {
    idxName = 0; idxSex = 1; idxDob = matrix[0].length >= 3 ? 2 : -1;
  }

  const out = [];
  for (let r = startRow; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || !row.length) continue;
    let name = "";
    if (idxName >= 0 && row[idxName]) name = String(row[idxName]).trim();
    else if (idxFirst >= 0) name = `${row[idxFirst] || ""} ${idxLast >= 0 ? row[idxLast] || "" : ""}`.trim();
    if (!name) continue;
    const hasExplicitSex = idxSex >= 0 && String(row[idxSex] || "").trim() !== "" && String(row[idxSex] || "").toLowerCase().trim() !== "witheld";
    const sex = hasExplicitSex ? normalizeSexValue(row[idxSex]) : "";
    let dob = idxDob >= 0 ? String(row[idxDob] || "").trim() : "";
    const dm = dob.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (dm) dob = `${dm[3]}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`;
    const email = idxEmail >= 0 ? String(row[idxEmail] || "").trim() : "";
    const category = idxCat >= 0 ? String(row[idxCat] || "").trim() : "";
    out.push({ name, sex, dob, email, category });
  }
  return out;
}

export function renderTeamsFloorView({
  container,
  state,
  onMutate,
  onMergeAthletes,
  onOpenTeamParticipants,
  onJumpToTestsForTeam,
  onClosePage
}) {
  if (!container) return;
  captureCurrentFocusBeforeRender(container);

  const teams = state.labSettings?.teams || [];
  const disciplines = state.labSettings?.disciplines || [];
  const teamCategories = Array.from(new Set([
    ...DEFAULT_TEAM_CATEGORIES,
    ...(state.labSettings?.knownTeamCategories || []),
    ...teams.map((t) => getEffectiveTeamCategory(t)).filter(Boolean)
  ]));
  const allModules = getAllTestModules(state.labSettings);

  const allActiveAthletes = (state.athletes || []).filter(
    (a) => !a.profile?.archived && (state.labSettings?.showExamples !== false || a.profile?.category !== "Eksempel")
  );

  // O(N) single-pass index of members & earliest test date per team tag (eliminates O(Teams * Athletes) repeated scans!)
  const membersByTagLow = new Map();
  const earliestDateByTagLow = new Map();
  for (const a of allActiveAthletes) {
    const aTags = a.profile?.tags || [];
    let athEarliest = "";
    for (const tst of a.tests || []) {
      const d = String(tst.date || "").slice(0, 10);
      if (d.length === 10 && (!athEarliest || d < athEarliest)) athEarliest = d;
    }
    for (const rawT of aTags) {
      const tl = String(rawT || "").toLowerCase();
      if (!tl) continue;
      let arr = membersByTagLow.get(tl);
      if (!arr) { arr = []; membersByTagLow.set(tl, arr); }
      arr.push(a);
      if (athEarliest) {
        const prevD = earliestDateByTagLow.get(tl);
        if (!prevD || athEarliest < prevD) earliestDateByTagLow.set(tl, athEarliest);
      }
    }
  }

  const fastTeamStartDate = (tm) => {
    if (!tm) return "";
    if (tm.createdAt && /^\d{4}-\d{2}-\d{2}$/.test(String(tm.createdAt).trim())) {
      return String(tm.createdAt).trim();
    }
    const tl = String(tm.tag || tm.name || "").toLowerCase();
    const earliest = tl ? earliestDateByTagLow.get(tl) : "";
    if (earliest) return earliest;
    if (Array.isArray(tm.plannedRounds) && tm.plannedRounds.length) {
      const prDates = tm.plannedRounds.map((pr) => String(pr.date || "").slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
      if (prDates.length) return prDates[0];
    }
    const m = String(tm.name || "").match(/\b(\d{2})\/(\d{2})\b/);
    if (m) {
      const yy = parseInt(m[1], 10);
      return `${yy >= 70 ? 1900 + yy : 2000 + yy}-08-01`;
    }
    return "";
  };

  const startDateByTeamId = new Map();
  for (const tm of teams) {
    startDateByTeamId.set(tm.id, fastTeamStartDate(tm));
  }

  const filteredTeams = teams.filter((tm) => {
    if (teamDiscFilter && tm.disciplineId !== teamDiscFilter) return false;
    if (teamCategoryFilter) {
      const effCat = getEffectiveTeamCategory(tm);
      if (teamCategoryFilter === "__none__") {
        if (effCat) return false;
      } else if (effCat !== teamCategoryFilter) {
        return false;
      }
    }
    if (teamSexFilter) {
      const effSex = getEffectiveTeamSex(tm);
      if (teamSexFilter === "Begge") {
        if (effSex !== "Begge") return false;
      } else {
        // Matching 'Mand' shows Mand + Begge? Or exact? Let's match exact OR Begge if user wants teams with that sex, wait:
        // Having distinct options: Mand, Kvinde, Begge — if user filters on Mand, include Mand (and Begge? Usually exact match on team sex is clearest, let's also allow exact match so Drenge vs Piger vs Begge køn separates cleanly!)
        if (effSex !== teamSexFilter) return false;
      }
    }
    if (teamSearchQuery) {
      const disc = getDisciplineById(tm.disciplineId, state.labSettings);
      const effDate = startDateByTeamId.get(tm.id) || "";
      const effCat = getEffectiveTeamCategory(tm);
      if (!`${tm.name} ${disc?.name || ""} ${effCat} ${effDate}`.toLowerCase().includes(teamSearchQuery.toLowerCase())) return false;
    }
    return true;
  }).sort((a, b) => {
    if (teamSortBy === "name") {
      const cmp = String(a.name || "").localeCompare(String(b.name || ""), "da", { numeric: true, sensitivity: "base" });
      return teamSortDir === "asc" ? cmp : -cmp;
    }
    const da = startDateByTeamId.get(a.id) || "0000-00-00";
    const db = startDateByTeamId.get(b.id) || "0000-00-00";
    if (da !== db) {
      return teamSortDir === "asc" ? da.localeCompare(db) : db.localeCompare(da);
    }
    return String(a.name || "").localeCompare(String(b.name || ""), "da", { numeric: true, sensitivity: "base" });
  });

  // ZERO duplicate scanning unless the user actually opens the "merge" tab!
  let mergeFilteredTeams = teams;
  let mergePool = [];
  let mergeSuggestions = [];
  let hiddenMergeSuggestions = [];
  let lockedAthletesInScope = [];
  let totalMergeSuggestionsAll = 0;

  if (activeSubTab === "merge") {
    mergeFilteredTeams = mergeCategoryFilter
      ? teams.filter((tm) => {
          const ec = getEffectiveTeamCategory(tm);
          return mergeCategoryFilter === "__none__" ? !ec : ec === mergeCategoryFilter;
        })
      : teams;
    if (selectedTeamForMerge !== "__all__" && !mergeFilteredTeams.some((t) => t.id === selectedTeamForMerge)) {
      selectedTeamForMerge = "__all__";
    }
    const mergeScopeTeam = selectedTeamForMerge !== "__all__" ? mergeFilteredTeams.find((t) => t.id === selectedTeamForMerge) : null;
    if (mergeScopeTeam) {
      mergePool = membersByTagLow.get(String(mergeScopeTeam.tag || mergeScopeTeam.name || "").toLowerCase()) || [];
    } else if (mergeCategoryFilter) {
      const allowedTags = new Set(mergeFilteredTeams.map((tm) => String(tm.tag || tm.name || "").toLowerCase()).filter(Boolean));
      mergePool = allActiveAthletes.filter((a) => (a.profile?.tags || []).some((t) => allowedTags.has(String(t || "").toLowerCase())));
    } else {
      mergePool = allActiveAthletes;
    }

    const mergeOpts = { labSettings: state.labSettings };
    const allIncDismissed = findTeamMergeSuggestions(mergePool, { ...mergeOpts, includeDismissed: true });
    mergeSuggestions = allIncDismissed.filter((s) => !s.isDismissedPair && !s.isLockedPerson);
    hiddenMergeSuggestions = allIncDismissed.filter((s) => s.isDismissedPair || s.isLockedPerson);
    lockedAthletesInScope = mergePool.filter((a) => (state.labSettings?.doNotMergeIds || []).includes(String(a.id)));
    totalMergeSuggestionsAll = mergeSuggestions.length;
  }

  const rerenderSelf = () => renderTeamsFloorView({
    container,
    state,
    onMutate,
    onMergeAthletes,
    onOpenTeamParticipants,
    onJumpToTestsForTeam,
    onClosePage
  });

  // Helper: render inline Import Drawer right underneath the chosen Team Row!
  const renderTeamInlineImportDrawer = (tm) => {
    const rawTeamMembers = membersByTagLow.get(String(tm.tag || tm.name || "").toLowerCase()) || [];
    const teamMembers = [...rawTeamMembers].sort((a, b) => String(a.profile?.name || "").localeCompare(String(b.profile?.name || ""), "da"));
    const teamMemberIdSet = new Set(teamMembers.map((m) => m.id));
    const otherCenterAthletes = allActiveAthletes
      .filter((a) => !teamMemberIdSet.has(a.id) && a.profile?.category !== "Eksempel")
      .sort((a, b) => String(a.profile?.name || "").localeCompare(String(b.profile?.name || ""), "da"));
    const otherCenterById = new Map(otherCenterAthletes.map((a) => [a.id, a]));
    const tmDisc = getDisciplineById(tm.disciplineId, state.labSettings);
    const stdMods = getEffectiveModulesForTeam(tm, state.labSettings);

    return `
      <div class="ezejump-import-drawer mt-8 mb-8">
        <div class="flex-between mb-10" style="gap:10px;flex-wrap:wrap;">
          <div>
            <h3 style="margin:0;font-size:15px;color:#0f1d2d;">📥 Importér til holdet: <span style="color:#0f5c8a;">${esc(tm.name)}</span></h3>
            <div class="help-text">Importér testresultater fra EzeJump / Swift Speedlight / CSV direkte ind på holdet, eller indlæs en deltager-navneliste.</div>
          </div>
          <div class="btn-group">
            <div class="file-mode-switch">
              <button type="button" class="file-mode-btn ${teamImportMode === "results" ? "active" : ""}" data-tmimpmode="results">⚡ Testresultater (EzeJump / Speedlight / CSV)</button>
              <button type="button" class="file-mode-btn ${teamImportMode === "roster" ? "active" : ""}" data-tmimpmode="roster">👥 Kun deltagerliste (Navne)</button>
            </div>
            <button type="button" id="tmCloseImpDrawerBtn" class="btn btn-ghost btn-xs">✕ Luk</button>
          </div>
        </div>

        ${teamImportMode === "results" ? `
          <div class="acp-dropzone mb-12" id="tmEzeDropZone" style="flex-wrap:wrap;gap:10px;">
            <div>
              <strong style="font-size:13px;">${teamBatchFileName ? `📄 Indlæst: ${esc(teamBatchFileName)}` : "Slip en bunke .acp / .acp2 kraftplatform-filer — eller EzeJump / Speedlight / Excel / CSV her"}</strong>
              <div class="help-text">Kobler automatisk målinger til spillere på <strong>${esc(tm.name)}</strong> (eller opretter nye), samler flere forsøg pr. test og opretter testrunden for dig.</div>
            </div>
            <div class="btn-group">
              <label class="btn btn-primary btn-sm" style="cursor:pointer;">
                ⚖️ Upload .acp / .acp2
                <input id="tmAcpBatchInput" type="file" accept=".acp,.acp2,.txt" multiple hidden />
              </label>
              <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                📂 Vælg CSV / Excel
                <input id="tmEzeFileInput" type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" hidden />
              </label>
            </div>
          </div>
            </div>
            <label class="btn btn-primary btn-sm" style="cursor:pointer;">
              📂 Vælg resultat-fil
              <input id="tmEzeFileInput" type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" hidden />
            </label>
          </div>

          ${teamBatchParsed ? (() => {
            const p = teamBatchParsed;
            const cntId = p.athletes.filter((a) => a.matchConfidence === "id").length;
            const cntEx = p.athletes.filter((a) => a.matchConfidence === "exact").length;
            const cntFz = p.athletes.filter((a) => a.matchConfidence === "fuzzy").length;
            const cntNew = p.athletes.filter((a) => a.matchedAthleteId === "__create_new__").length;

            return `
              ${p.availableDates && p.availableDates.length > 1 ? `
                <div class="eze-dates-card mb-10">
                  <div class="flex-between mb-6" style="gap:8px;flex-wrap:wrap;">
                    <strong style="font-size:12px;color:#0f5c8a;">📅 ${p.availableDates.length} testdatoer fundet i filen:</strong>
                    <div class="btn-group">
                      <button type="button" class="btn btn-xs ${!p.multiRoundPerDateMode ? "btn-primary" : "btn-secondary"}" id="tmEzeSingleRoundBtn">1 samlet testrunde</button>
                      <button type="button" class="btn btn-xs ${p.multiRoundPerDateMode ? "btn-primary" : "btn-secondary"}" id="tmEzeMultiRoundBtn">📚 Opret 1 testrunde pr. dato</button>
                      <button type="button" class="btn btn-ghost btn-xs" id="tmEzeAllDatesBtn">Vælg alle datoer</button>
                    </div>
                  </div>
                  <div class="eze-date-pills">
                    ${p.availableDates.map((dObj) => {
                      const isSel = (p.selectedDates || []).includes(dObj.isoDate);
                      return `
                        <button type="button" class="eze-date-pill ${isSel ? "is-selected" : ""}" data-tmezedate="${esc(dObj.isoDate)}">
                          <span>${isSel ? "✓ " : ""}${esc(dObj.suggestedRoundLabel)} (${esc(dObj.isoDate)})</span>
                          <span class="edp-cnt">${dObj.rowCount}</span>
                        </button>
                      `;
                    }).join("")}
                  </div>
                </div>
              ` : ""}

              <div class="field-group-row mb-10" style="background:#f1f5f9;padding:9px 12px;border-radius:9px;border:1px solid #cbd5e1;">
                ${!(p.multiRoundPerDateMode && (p.selectedDates?.length || 0) > 1) ? `
                  <div class="compact-field" style="flex:1 1 160px;">
                    <label>TESTRUNDE NAVN</label>
                    <input id="tmEzeRoundLblInp" type="text" class="compact-input" style="width:100%;" value="${esc(teamBatchRoundLabel)}" />
                  </div>
                  <div class="compact-field" style="flex:0.8 1 128px;">
                    <label>DATO</label>
                    <input id="tmEzeRoundDateInp" type="date" class="compact-input" style="width:100%;" value="${esc(teamBatchRoundDate)}" />
                  </div>
                ` : `
                  <div class="compact-field" style="flex:1.8 1 250px;justify-content:center;">
                    <span class="badge badge-success" style="padding:6px 10px;">📚 Opretter ${p.selectedDates.length} testrunder automatisk</span>
                  </div>
                `}
                <div class="compact-field" style="flex:0.85 1 145px;">
                  <label>UDSTYR</label>
                  <input id="tmEzeEquipInp" type="text" class="compact-input" style="width:100%;" value="${esc(teamBatchEquipName)}" placeholder="f.eks. EzeJump" />
                </div>
                <div class="compact-field" style="width:126px;">
                  <label>KØN PÅ NYE</label>
                  <select id="tmEzeNewSexSel" class="compact-input" style="width:100%;padding:5px 6px;">
                    <option value="Mand" ${teamBatchNewSex === "Mand" ? "selected" : ""}>♂ Mand / Dreng</option>
                    <option value="Kvinde" ${teamBatchNewSex === "Kvinde" ? "selected" : ""}>♀ Kvinde / Pige</option>
                  </select>
                </div>
                ${p.detectedAlphaOrderPrefix ? `
                  <div class="compact-field" style="justify-content:center;padding-top:12px;">
                    <label class="checkbox-inline" style="font-weight:800;color:#0f1d2d;">
                      <input type="checkbox" id="tmEzeAlphaChk" ${p.stripAlphaPrefixEnabled ? "checked" : ""} />
                      <span>✨ Fjern bogstav (A, B... Zzz)</span>
                    </label>
                  </div>
                ` : ""}
              </div>

              <div class="eze-act-map-grid mb-10">
                ${p.activities.map((act, aIdx) => `
                  <div class="eze-act-card">
                    <div class="flex-between">
                      <strong>⚡ "${esc(act.activityTitle)}"</strong>
                      <span class="badge badge-neutral">${act.trialCount} rækker</span>
                    </div>
                    <select class="select-input tm-eze-act-sel" data-aidx="${aIdx}" style="height:30px;font-size:12px;font-weight:700;">
                      <option value="__ignore__" ${act.targetModuleId === "__ignore__" ? "selected" : ""}>🚫 Ignorér</option>
                      <optgroup label="★ Holdets standardpakke">
                        ${stdMods.map((id) => getModuleById(id, state.labSettings)).filter(Boolean).map((m) => `
                          <option value="${esc(m.id)}" ${act.targetModuleId === m.id ? "selected" : ""}>★ ${esc(formatModuleOptionLabel(m))}</option>
                        `).join("")}
                      </optgroup>
                      <optgroup label="Øvrige tests">
                        ${allModules.filter((m) => !stdMods.includes(m.id)).map((m) => `
                          <option value="${esc(m.id)}" ${act.targetModuleId === m.id ? "selected" : ""}>${esc(formatModuleOptionLabel(m))}</option>
                        `).join("")}
                      </optgroup>
                    </select>
                  </div>
                `).join("")}
              </div>

              <div class="flex-between mb-6" style="gap:8px;flex-wrap:wrap;">
                <span style="font-size:11.5px;font-weight:800;color:#0f5c8a;">SPILLERE I FILEN (${p.athletes.length}) — KLIK PÅ ET FORSØG FOR TIL/FRA:</span>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                  ${otherCenterAthletes.length ? `
                    <label class="checkbox-inline" style="font-size:11.5px;font-weight:700;color:#475569;" title="Som standard vises kun holdets egne ${teamMembers.length} spillere i dropdown-listen.">
                      <input type="checkbox" id="tmEzeShowAllCenterChk" ${teamBatchShowAllCenterAthletes ? "checked" : ""} />
                      <span>Vis også andre hold i dropdown (${otherCenterAthletes.length})</span>
                    </label>
                  ` : ""}
                  <div style="display:flex;gap:5px;flex-wrap:wrap;">
                    ${cntId ? `<span class="eze-match-badge m-id">🔗 ${cntId} ID-match</span>` : ""}
                    ${cntEx ? `<span class="eze-match-badge m-exact">✓ ${cntEx} Eksakt</span>` : ""}
                    ${cntFz ? `<span class="eze-match-badge m-fuzzy">⚡ ${cntFz} Foreslået</span>` : ""}
                    ${cntNew ? `<span class="eze-match-badge m-new">➕ ${cntNew} Nye</span>` : ""}
                  </div>
                </div>
              </div>

              <div class="table-responsive mb-10" style="max-height:360px;overflow-y:auto;border:1px solid #cbd5e1;border-radius:9px;background:#fff;">
                <table class="data-table">
                  <thead style="position:sticky;top:0;z-index:5;">
                    <tr>
                      <th>Navn i fil</th>
                      <th>Status</th>
                      <th>Kobl til spiller</th>
                      ${p.activities.map((act) => `<th>${esc(act.activityTitle)}</th>`).join("")}
                    </tr>
                  </thead>
                  <tbody>
                    ${p.athletes.map((imp, rIdx) => {
                      const bCls = imp.matchedAthleteId === "__skip__" ? "m-skip"
                        : imp.matchedAthleteId === "__create_new__" ? (imp.matchConfidence === "ambiguous" ? "m-ambiguous" : "m-new")
                        : imp.matchConfidence === "id" ? "m-id"
                        : imp.matchConfidence === "exact" ? "m-exact" : "m-fuzzy";
                      return `
                        <tr>
                          <td><strong>${esc(imp.cleanName)}</strong>${imp.rawName && imp.rawName !== imp.cleanName ? `<div class="help-text" style="font-size:10.5px;">Fil: ${esc(imp.rawName)}</div>` : ""}</td>
                          <td><span class="eze-match-badge ${bCls}">${esc(imp.matchReason)}</span></td>
                          <td style="min-width:230px;">
                            <select class="select-input tm-eze-ath-sel" data-ridx="${rIdx}" style="height:29px;font-size:12px;font-weight:700;">
                              <option value="__create_new__" ${imp.matchedAthleteId === "__create_new__" ? "selected" : ""}>➕ Opret som ny på ${esc(tm.name)}</option>
                              <option value="__skip__" ${imp.matchedAthleteId === "__skip__" ? "selected" : ""}>🚫 Spring over</option>
                              ${teamMembers.length ? `
                                <optgroup label="🏟️ Spillere på ${esc(tm.name)} (${teamMembers.length})">
                                  ${teamMembers.map((a) => `<option value="${esc(a.id)}" ${imp.matchedAthleteId === a.id ? "selected" : ""}>👤 ${esc(a.profile?.name)}</option>`).join("")}
                                </optgroup>
                              ` : ""}
                              ${!teamBatchShowAllCenterAthletes && otherCenterById.has(imp.matchedAthleteId) ? (() => {
                                const oAth = otherCenterById.get(imp.matchedAthleteId);
                                return `
                                  <optgroup label="Valgt fra andet hold">
                                    <option value="${esc(oAth.id)}" selected>${esc(oAth.profile?.name)} (${esc(oAth.profile?.groupTag || "intet hold")})</option>
                                  </optgroup>
                                `;
                              })() : ""}
                              ${teamBatchShowAllCenterAthletes && otherCenterAthletes.length ? `
                                <optgroup label="Øvrige i testcentret (${otherCenterAthletes.length})">
                                  ${otherCenterAthletes.map((a) => `<option value="${esc(a.id)}" ${imp.matchedAthleteId === a.id ? "selected" : ""}>${esc(a.profile?.name)} (${esc(a.profile?.groupTag || "intet hold")})</option>`).join("")}
                                </optgroup>
                              ` : ""}
                            </select>
                            ${imp.matchedAthleteId === "__create_new__" ? `
                              <input type="text" class="compact-input tm-eze-newname mt-4" data-ridx="${rIdx}" style="width:100%;height:25px;font-size:11.5px;" value="${esc(imp.newAthleteName || imp.cleanName)}" />
                            ` : ""}
                          </td>
                          ${p.activities.map((act) => {
                            const trials = imp.activities?.[act.activityTitle] || [];
                            if (!trials.length || act.targetModuleId === "__ignore__") return `<td>–</td>`;
                            const tMod = getModuleById(act.targetModuleId, state.labSettings);
                            const lowBetter = tMod?.category === "sprint" || /sprint|agility|arrow|\d+\s*m/i.test(act.activityTitle);
                            const isForcePeak = tMod?.id === "imtp" || trials.some((t) => typeof t.forcePeakN === "number" && t.forcePeakN > 0);
                            const getNum = (tr) => isForcePeak && typeof tr.forcePeakN === "number" ? tr.forcePeakN : typeof tr.jumpHeight === "number" ? tr.jumpHeight : typeof tr.totalTimeSec === "number" ? tr.totalTimeSec : tr.rsi ?? null;
                            const actNums = trials.filter((t) => !t.excluded).map(getNum).filter((v) => typeof v === "number" && v > 0);
                            const bestV = actNums.length ? (lowBetter ? Math.min(...actNums) : Math.max(...actNums)) : null;
                            return `
                              <td>
                                <div style="display:flex;gap:4px;flex-wrap:wrap;">
                                  ${trials.map((tr) => {
                                    const v = getNum(tr);
                                    const fmt = typeof v === "number" ? (isForcePeak ? String(Math.round(v)) : v.toFixed(lowBetter ? 2 : 1).replace(".", ",")) : "–";
                                    const unitSuf = isForcePeak ? " N" : (lowBetter ? "s" : " cm");
                                    const isB = !tr.excluded && bestV !== null && typeof v === "number" && Math.abs(v - bestV) < 1e-6;
                                    const cls = tr.excluded ? "is-excluded" : tr.flagReason === "outlier" ? "is-outlier" : isB ? "is-best" : "";
                                    return `
                                      <button type="button" class="eze-trial-pill ${cls}" data-tmtogtr="${esc(tr.trialId)}" data-ridx="${rIdx}" data-act="${esc(act.activityTitle)}">
                                        ${fmt}${typeof v === "number" ? unitSuf : ""}${isB ? " ★" : ""}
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

              <div class="flex-end">
                <button type="button" id="tmConfirmEzeImportBtn" class="btn btn-primary">
                  ✓ Importér til ${esc(tm.name)} &amp; Gem koblinger
                </button>
              </div>
            `;
          })() : ""}
        ` : `
          <!-- Simple Roster Name List Import for this Team -->
          <div class="grid-2col mb-10">
            <div class="form-field">
              <label>Standard-køn (hvis ej i fil)</label>
              <select id="csvTargetSexSel" class="select-input">
                <option value="Mand" ${getEffectiveTeamSex(tm) !== "Kvinde" ? "selected" : ""}>♂ Mand / Dreng</option>
                <option value="Kvinde" ${getEffectiveTeamSex(tm) === "Kvinde" ? "selected" : ""}>♀ Kvinde / Pige</option>
              </select>
            </div>
            <div class="form-field">
              <label>Kategori (valgfrit)</label>
              ${(() => {
                const defAthCat = teamCategoryToDefaultAthleteCategory(getEffectiveTeamCategory(tm));
                return `
                  <select id="csvTargetCatSel" class="select-input">
                    <option value="Efterskoleelev" ${defAthCat === "Efterskoleelev" ? "selected" : ""}>Efterskoleelev</option>
                    <option value="Højskoleelev" ${defAthCat === "Højskoleelev" ? "selected" : ""}>Højskoleelev</option>
                    <option value="Gymnasie" ${defAthCat === "Gymnasie" ? "selected" : ""}>Gymnasie</option>
                    <option value="Ekstern" ${defAthCat === "Ekstern" ? "selected" : ""}>Ekstern</option>
                    <option value="Klub / Elite">Klub / Elite</option>
                    <option value="">Ingen kategori</option>
                  </select>
                `;
              })()}
            </div>
          </div>
          <div class="acp-dropzone mb-10">
            <span class="help-text">Vælg navneliste (<code>.csv</code> / <code>.xlsx</code>) eller indsæt fra Excel herunder:</span>
            <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
              📂 Vælg CSV / Excel
              <input id="csvRosterFileInput" type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" hidden />
            </label>
          </div>
          <textarea id="csvPasteArea" rows="4" class="text-input mono-textarea mb-10" placeholder="Navn;Køn;Fødselsdato&#10;Mikkel Jensen;Mand;2009-04-12"></textarea>
          <div class="flex-between">
            <button type="button" id="previewCsvPasteBtn" class="btn btn-secondary btn-sm">🔍 Forhåndsvis liste</button>
            <button type="button" id="confirmCsvImportBtn" class="btn btn-primary btn-sm" ${csvPreviewRows.length ? "" : "disabled"}>
              ✓ Opret ${csvPreviewRows.length || ""} personer på ${esc(tm.name)}
            </button>
          </div>
          ${csvPreviewRows.length ? `
            <div class="mt-8" style="max-height:160px;overflow-y:auto;border:1px solid #cbd5e1;border-radius:8px;padding:8px;background:#fff;font-size:12px;">
              <strong>Klar til oprettelse (${csvPreviewRows.length}):</strong> ${csvPreviewRows.map((r) => esc(r.name)).join(" · ")}
            </div>
          ` : ""}
        `}
      </div>
    `;
  };

  container.innerHTML = `
    <div class="sticky-hub-deck">
      <div class="sub-nav-bar hub-prominent-nav" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-top:0;margin-bottom:8px;">
        <button type="button" class="sub-nav-btn ${activeSubTab === "teams_list" ? "active" : ""}" data-tfsub="teams_list">
          <span class="snav-ico">🏟️</span><span>Hold (${teams.length})</span>
        </button>
        <button type="button" class="sub-nav-btn ${activeSubTab === "merge" ? "active" : ""}" data-tfsub="merge">
          <span class="snav-ico">🔀</span><span>Flet personer / Merge</span>
        </button>
        <button type="button" class="sub-nav-btn ${activeSubTab === "disciplines" ? "active" : ""}" data-tfsub="disciplines">
          <span class="snav-ico">🏅</span><span>Discipliner &amp; Standardpakker (${disciplines.length})</span>
        </button>
      </div>

      ${activeSubTab === "teams_list" ? `
        <!-- Unified Top Filter Bar for Hold + Køn-filter + Sorterings-pills + "+ Opret nyt hold" -->
        <div class="hub-filter-bar-card">
          <div class="hub-filter-row">
            <span class="hub-page-badge">🏟️ Hold (${filteredTeams.length})</span>
            <input id="tmSearchInp" type="search" class="text-input hub-search-inp" placeholder="Søg holdnavn..." value="${esc(teamSearchQuery)}" />
            <select id="tmCatFilterSel" class="select-input hub-sel-xs" style="font-weight:800;${teamCategoryFilter ? "border-color:#0284c7;background:#f0f9ff;" : ""}">
              <option value="">🏫 Alle kategorier</option>
              ${teamCategories.map((c) => `<option value="${esc(c)}" ${teamCategoryFilter === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
              <option value="__none__" ${teamCategoryFilter === "__none__" ? "selected" : ""}>Uden kategori</option>
            </select>
            <select id="tmDiscFilterSel" class="select-input hub-sel-sm" style="font-weight:700;">
              <option value="">🏅 Alle discipliner</option>
              ${disciplines.map((d) => `<option value="${esc(d.id)}" ${teamDiscFilter === d.id ? "selected" : ""}>${esc(d.emoji || "")} ${esc(d.name)}</option>`).join("")}
            </select>
            <select id="tmSexFilterSel" class="select-input hub-sel-xs" style="font-weight:700;${teamSexFilter ? "border-color:#0284c7;background:#f0f9ff;" : ""}">
              <option value="">👥 Alle køn</option>
              <option value="Mand" ${teamSexFilter === "Mand" ? "selected" : ""}>♂ Drenge / Mænd</option>
              <option value="Kvinde" ${teamSexFilter === "Kvinde" ? "selected" : ""}>♀ Piger / Kvinder</option>
              <option value="Begge" ${teamSexFilter === "Begge" ? "selected" : ""}>⚥ Begge køn</option>
            </select>

            <div class="sort-pill-group" role="group" aria-label="Sortér hold">
              <span class="sort-pill-lbl">Sortér:</span>
              <button type="button" id="tmSortDatePill" class="sort-pill-btn ${teamSortBy === "date" ? "is-active" : ""}" title="Sortér efter holdets start-/oprettelsesdato">
                📅 Startdato ${teamSortBy === "date" ? (teamSortDir === "desc" ? "↓" : "↑") : ""}
              </button>
              <button type="button" id="tmSortNamePill" class="sort-pill-btn ${teamSortBy === "name" ? "is-active" : ""}" title="Sortér alfabetisk på holdnavn">
                🔤 Navn ${teamSortBy === "name" ? (teamSortDir === "asc" ? "A–Å" : "Å–A") : ""}
              </button>
            </div>

            <div class="hub-filter-right">
              <button type="button" id="toggleNewTeamDrawerBtn" class="btn ${showNewTeamDrawer ? "btn-secondary" : "btn-primary"} btn-sm">
                ${showNewTeamDrawer ? "✕ Luk oprettelse" : "+ Opret nyt hold"}
              </button>
              <button type="button" id="tfCloseHubBtn" class="btn btn-ghost btn-xs hub-close-x">✕</button>
            </div>
          </div>
        </div>
      ` : ""}
    </div>

    ${teamBannerMsg ? `
      <div class="lac-baseline-notice info mt-8 mb-8 flex-between">
        <span><strong>${esc(teamBannerMsg)}</strong></span>
        <button type="button" id="tmDismissBannerBtn" class="btn btn-ghost btn-xs">✕</button>
      </div>
    ` : ""}

    ${activeSubTab === "teams_list" ? `
      <!-- On-demand "+ Opret nyt hold" Drawer -->
      ${showNewTeamDrawer ? `
        <div class="inline-edit-drawer mt-8 mb-12">
          <div style="font-size:13px;font-weight:800;color:#0f5c8a;margin-bottom:8px;">➕ Opret nyt hold</div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;">
            <div class="form-field" style="flex:1.4 1 210px;">
              <label>Holdnavn (vises bag udøveren i toppen)</label>
              <input id="newTeamNameInp" type="text" class="text-input" placeholder="f.eks. Fodbold Drenge 26/27" />
            </div>
            <div class="form-field" style="flex:0.85 1 145px;">
              <label>Kategori (skole / type)</label>
              <select id="newTeamCatSel" class="select-input">
                <option value="">Ingen kategori</option>
                ${teamCategories.map((c) => `<option value="${esc(c)}" ${(teamCategoryFilter && teamCategoryFilter !== "__none__" ? teamCategoryFilter === c : false) ? "selected" : ""}>${esc(c)}</option>`).join("")}
              </select>
            </div>
            <div class="form-field" style="flex:1 1 165px;">
              <label>Disciplin (standardpakke)</label>
              <select id="newTeamDiscSel" class="select-input">
                ${disciplines.map((d) => `<option value="${esc(d.id)}" ${d.id === teamDiscFilter ? "selected" : ""}>${esc(d.emoji || "")} ${esc(d.name)}</option>`).join("")}
              </select>
            </div>
            <div class="form-field" style="flex:0.8 1 150px;">
              <label>Køn på holdet</label>
              <select id="newTeamSexSel" class="select-input">
                <option value="Begge" ${teamSexFilter === "Begge" || !teamSexFilter ? "selected" : ""}>⚥ Begge køn</option>
                <option value="Mand" ${teamSexFilter === "Mand" ? "selected" : ""}>♂ Drenge / Mænd</option>
                <option value="Kvinde" ${teamSexFilter === "Kvinde" ? "selected" : ""}>♀ Piger / Kvinder</option>
              </select>
            </div>
            <div class="form-field" style="flex:0.75 1 142px;">
              <label>Start- / oprettelsesdato</label>
              <input id="newTeamDateInp" type="date" class="text-input" value="${new Date().toISOString().slice(0, 10)}" />
            </div>
            <div class="btn-group">
              <button type="button" id="cancelNewTeamDrawerBtn" class="btn btn-ghost btn-sm">Annuller</button>
              <button type="button" id="createNewTeamBtn" class="btn btn-primary btn-sm">✓ Opret hold</button>
            </div>
          </div>
          <div id="newTeamHintMsg" class="help-text mt-4" style="color:#dc2626;"></div>
        </div>
      ` : ""}

      <!-- Clean Full-Width Scalable Team List (with automatic nested folder headers for slash tags) -->
      <div style="display:flex;flex-direction:column;gap:9px;" class="mt-8 mb-12">
        ${(() => {
          const renderOneTeamCard = (tm, { isNestedChild = false, displayShortName = null } = {}) => {
          const disc = getDisciplineById(tm.disciplineId, state.labSettings);
          const tmMembers = membersByTagLow.get(normalizeNestedTagPath(tm.tag || tm.name || "").toLowerCase()) || [];
          const count = tmMembers.length;
          const tmDups = 0;
          const hasOverride = Array.isArray(tm.customModules) && tm.customModules.length > 0;
          const mods = getEffectiveModulesForTeam(tm, state.labSettings);
          const isEditing = editingTeamId === tm.id;
          const isConfirmDel = confirmingDeleteTeamId === tm.id;
          const isImpOpen = importOpenForTeamId === tm.id;

          if (isEditing) {
            const draftDisc = getDisciplineById(editingTeamDiscDraft || tm.disciplineId, state.labSettings);
            const discMods = draftDisc?.defaultModules || [];
            return `
              <div class="inline-edit-drawer">
                <div class="flex-between mb-8">
                  <span style="font-size:12.8px;font-weight:800;color:#0f5c8a;">✎ Redigér hold &amp; testpakke</span>
                  <div class="file-mode-switch">
                    <button type="button" class="file-mode-btn ${!editingTeamUseOverride ? "active" : ""}" id="tmEditModeInheritBtn">
                      🏅 Følg disciplin (${esc(draftDisc?.name || "")})
                    </button>
                    <button type="button" class="file-mode-btn ${editingTeamUseOverride ? "active" : ""}" id="tmEditModeOverrideBtn">
                      ⚙️ Tilpas testpakke for dette hold (override)
                    </button>
                  </div>
                </div>

                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;" class="mb-10">
                  <div class="form-field">
                    <label>Holdnavn</label>
                    <input type="text" class="text-input edit-team-name-inp" data-tmid="${esc(tm.id)}" value="${esc(editingTeamNameDraft)}" />
                  </div>
                  <div class="form-field">
                    <label>Kategori (VIH, VIES, Gymnasium...)</label>
                    <select class="select-input edit-team-cat-sel" data-tmid="${esc(tm.id)}">
                      <option value="" ${!editingTeamCategoryDraft ? "selected" : ""}>Ingen kategori</option>
                      ${teamCategories.map((c) => `<option value="${esc(c)}" ${c === editingTeamCategoryDraft ? "selected" : ""}>${esc(c)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="form-field">
                    <label>Disciplin (filtrering &amp; pakke)</label>
                    <select class="select-input edit-team-disc-sel" data-tmid="${esc(tm.id)}">
                      ${disciplines.map((d) => `<option value="${esc(d.id)}" ${d.id === editingTeamDiscDraft ? "selected" : ""}>${esc(d.emoji || "")} ${esc(d.name)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="form-field">
                    <label>Køn på holdet</label>
                    <select class="select-input edit-team-sex-sel" data-tmid="${esc(tm.id)}">
                      <option value="Begge" ${editingTeamSexDraft === "Begge" ? "selected" : ""}>⚥ Begge køn</option>
                      <option value="Mand" ${editingTeamSexDraft === "Mand" ? "selected" : ""}>♂ Drenge / Mænd</option>
                      <option value="Kvinde" ${editingTeamSexDraft === "Kvinde" ? "selected" : ""}>♀ Piger / Kvinder</option>
                    </select>
                  </div>
                  <div class="form-field">
                    <label>Holdets start- / oprettelsesdato</label>
                    <input type="date" class="text-input edit-team-date-inp" data-tmid="${esc(tm.id)}" value="${esc(editingTeamDateDraft)}" />
                  </div>
                </div>

                ${editingTeamUseOverride ? `
                  <div style="background:#ffffff;border:1px solid #cbd5e1;border-radius:9px;padding:10px 12px;margin-bottom:10px;">
                    <div class="flex-between mb-6">
                      <span style="font-size:11px;font-weight:800;color:#6b21a8;text-transform:uppercase;">
                        ⚙️ Holdets egen testpakke &amp; rækkefølge (træk med ⠿ — beholder stadig disciplinen "${esc(draftDisc?.name || "")}"):
                      </span>
                      <button type="button" class="btn btn-ghost btn-xs" id="tmResetDraftToDiscBtn">↺ Kopiér disciplinens standard ind</button>
                    </div>
                    ${editingTeamDraftMods.length ? `
                      <div class="disc-ordered-list mb-8" id="tmOverrideDndList">
                        ${editingTeamDraftMods.map((mid, idx) => {
                          const m = getModuleById(mid, state.labSettings);
                          if (!m) return "";
                          return `
                            <div class="disc-ordered-row" data-dndid="${esc(mid)}">
                              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                                <span class="drag-grip" title="Træk for at ændre rækkefølgen">⠿</span>
                                <span class="disc-seq-num" style="background:#7c3aed;">${idx + 1}</span>
                                <div class="mod-title-stack">
                                  <strong style="font-size:12.5px;color:#0f1d2d;">${esc(m.name)}</strong>
                                  ${m.subtitle ? `<span class="mod-sub-desc">${esc(m.subtitle)}</span>` : ""}
                                </div>
                              </div>
                              <div style="display:flex;align-items:center;gap:6px;">
                                <span class="surface-pill sf-${esc(m.surfaceType || "custom")}">${esc(m.surfaceBadge || "")}</span>
                                <button type="button" class="btn btn-ghost btn-xs rem-tm-draft-mod-btn" data-modid="${esc(mid)}">✕</button>
                              </div>
                            </div>
                          `;
                        }).join("")}
                      </div>
                    ` : `<p class="help-text mb-8">Tilføj mindst 1 test til holdets pakke herunder (eller skift tilbage til "Følg disciplin").</p>`}
                    <select class="select-input" id="tmAddDraftModSel" style="height:31px;font-size:12px;padding:3px 8px;">
                      <option value="">+ Tilføj test til ${esc(editingTeamNameDraft || tm.name)}...</option>
                      ${allModules.filter((m) => !editingTeamDraftMods.includes(m.id)).map((m) => `
                        <option value="${esc(m.id)}">${esc(formatModuleOptionLabel(m))} — ${esc(m.subtitle || "")}</option>
                      `).join("")}
                    </select>
                  </div>
                ` : `
                  <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:8px 11px;margin-bottom:10px;font-size:12px;color:#075985;">
                    🏅 Arver automatisk standardpakken fra <strong>${esc(draftDisc?.name || "")}</strong>:
                    <strong>${discMods.map((id) => getModuleById(id, state.labSettings)?.name || id).join(" · ") || "Ingen tests valgt"}</strong>
                  </div>
                `}

                <div class="flex-between">
                  <span class="help-text">Opdaterer holdnavn og disciplin på holdets ${count} deltagere (eksisterende historiske testrunder ændres ikke).</span>
                  <div class="btn-group">
                    <button type="button" class="btn btn-ghost btn-xs cancel-edit-team-btn">Annuller</button>
                    <button type="button" class="btn btn-primary btn-sm save-edit-team-btn" data-tmid="${esc(tm.id)}">✓ Gem ændringer</button>
                  </div>
                </div>
              </div>
            `;
          }

          const normTmTag = normalizeNestedTagPath(tm.tag || tm.name || "");
          return `
            <div>
              <div class="team-hub-row" draggable="true" data-drag-tmid="${esc(tm.id)}" data-drag-tag="${esc(normTmTag)}" data-drop-team-tag="${esc(normTmTag)}">
                <div style="flex:1 1 300px;min-width:0;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span class="team-drag-grip" title="Træk for at lægge under en mappe, et andet hold eller flytte til rodniveau">⠿</span>
                    <button type="button" class="team-clickable-name open-team-roster-btn" data-tmtag="${esc(tm.tag)}" title="Klik for at se og administrere deltagerne på ${esc(tm.name)}">
                      <span>${isNestedChild ? `↳ ${esc(displayShortName || tm.name)}` : esc(tm.name)}</span>
                    </button>
                    ${(() => {
                      const tCat = formatTeamCategoryBadge(getEffectiveTeamCategory(tm));
                      if (!tCat) return "";
                      return `<span class="badge start-edit-team-btn" data-tmid="${esc(tm.id)}" style="background:${tCat.bg};color:${tCat.color};border:1px solid ${tCat.border};font-weight:800;cursor:pointer;" title="Holdkategori (${esc(tCat.short)}) — klik for at ændre">${esc(tCat.label)}</span>`;
                    })()}
                    ${disc ? `<span class="disc-badge ${esc(disc.colorClass || "")}">${esc(disc.emoji || "")} ${esc(disc.name)}</span>` : ""}
                    ${(() => {
                      const sx = formatTeamSexBadge(getEffectiveTeamSex(tm));
                      return `<span class="badge" style="background:${sx.bg};color:${sx.color};border:1px solid ${sx.border};font-weight:800;" title="Køn tilknyttet holdet (klik ✎ for at ændre)">${sx.short}</span>`;
                    })()}
                    ${(() => {
                      const effDt = startDateByTeamId.get(tm.id) || "";
                      const lbl = effDt ? formatIsoDateShortDa(effDt) : "Sæt startdato";
                      return `<button type="button" class="badge start-edit-team-btn" data-tmid="${esc(tm.id)}" style="background:#f8fafc;color:#475569;border:1px solid #cbd5e1;cursor:pointer;font-weight:700;" title="Holdets start-/oprettelsesdato (${esc(effDt || "ikke sat")}) — klik for at redigere">📅 ${esc(lbl)}</button>`;
                    })()}
                    ${hasOverride ? `<span class="badge" style="background:#f3e8ff;color:#6b21a8;border:1px solid #d8b4fe;" title="Dette hold har sin egen tilpassede testpakke (override), men hører stadig under disciplinen ${esc(disc?.name || "")}">⚙️ Tilpasset pakke</span>` : ""}
                    <button type="button" class="badge badge-tag-pill open-team-roster-btn" data-tmtag="${esc(tm.tag)}" style="font-size:11.5px;padding:3px 10px;" title="Se deltagerne på holdet">
                      👥 ${count} deltager${count === 1 ? "" : "e"} →
                    </button>
                    ${Array.isArray(tm.plannedRounds) && tm.plannedRounds.length ? `
                      <button type="button" class="badge goto-team-tests-btn" data-tmid="${esc(tm.id)}" style="background:#eff6ff;color:#0369a1;border:1px solid #bae6fd;font-weight:800;cursor:pointer;" title="Klik for at åbne holdets testrunder">
                        📋 ${tm.plannedRounds.length} testrunde${tm.plannedRounds.length === 1 ? "" : "r"}
                      </button>
                    ` : ""}
                    ${tmDups ? `<button type="button" class="btn btn-xs goto-team-merge-btn" data-tmid="${esc(tm.id)}" style="background:#faf5ff;border:1px solid #d8b4fe;color:#6b21a8;font-weight:800;padding:1px 8px;">🔀 ${tmDups} dublet-forslag</button>` : ""}
                  </div>

                  <div class="team-pack-pills">
                    ${mods.map((id) => {
                      const m = getModuleById(id, state.labSettings);
                      if (!m) return "";
                      return `<span class="team-pack-chip">${esc(m.name)} <span style="opacity:0.7;">${esc(m.surfaceBadge?.split(" ")[0] || "")}</span></span>`;
                    }).join("") || `<span class="help-text">Ingen standardtests valgt på disciplinen endnu</span>`}
                  </div>
                </div>

                <div class="btn-group">
                  ${isConfirmDel ? `
                    <span class="inline-confirm-strip">
                      <span>Fjern hold?</span>
                      <button type="button" class="btn btn-danger btn-xs confirm-del-team-btn" data-tmid="${esc(tm.id)}">Ja, fjern</button>
                      <button type="button" class="btn btn-ghost btn-xs cancel-del-team-btn">Nej</button>
                    </span>
                  ` : `
                    <button type="button" class="btn ${isImpOpen && teamImportMode === "roster" ? "btn-primary" : "btn-secondary"} btn-sm open-team-imp-mode-btn" data-tmid="${esc(tm.id)}" data-impmode="roster" title="Importér navneliste / personer ind på ${esc(tm.name)} (CSV, Excel eller kopiér-indsæt)">
                      👥+ Personer
                    </button>
                    <button type="button" class="btn ${isImpOpen && teamImportMode === "results" ? "btn-primary" : "btn-accent"} btn-sm open-team-imp-mode-btn" data-tmid="${esc(tm.id)}" data-impmode="results" title="Importér testmålinger (EzeJump, Swift Speedlight eller CSV)">
                      ⬆️ Importér
                    </button>
                    <div class="dl-dd-wrap">
                      <button type="button" class="btn btn-secondary btn-sm tm-dl-dd-toggle" data-tmid="${esc(tm.id)}" title="Download feedbackark for hele ${esc(tm.name)}">
                        📥 Download ▾
                      </button>
                      <div class="dl-dd-menu hidden" data-tmdlmenu="${esc(tm.id)}">
                        <button type="button" class="dl-dd-item tm-batch-fb-btn" data-tmid="${esc(tm.id)}" data-fbmode="pdf">
                          <span>🖨️</span>
                          <div>Samlet A4 PDF / Print<small>Alle på holdet i én PDF</small></div>
                        </button>
                        <button type="button" class="dl-dd-item tm-batch-fb-btn" data-tmid="${esc(tm.id)}" data-fbmode="zip">
                          <span>📦</span>
                          <div>Enkelte PNG'er (ZIP)<small>Ét billede pr. elev til Viggo</small></div>
                        </button>
                      </div>
                    </div>
                    <button type="button" class="btn btn-primary btn-sm goto-team-tests-btn" data-tmid="${esc(tm.id)}">
                      📋 Tests →
                    </button>
                    <button type="button" class="btn btn-secondary btn-xs start-edit-team-btn" data-tmid="${esc(tm.id)}" title="Redigér hold">✎</button>
                    <button type="button" class="btn btn-ghost btn-xs ask-del-team-btn" data-tmid="${esc(tm.id)}" title="Fjern hold">🗑</button>
                  `}
                </div>
              </div>

              ${isImpOpen ? renderTeamInlineImportDrawer(tm) : ""}
            </div>
          `;
          };

          if (!filteredTeams.length) {
            return `
              <div class="card">
                <div class="card-body">
                  <p class="help-text">Ingen hold matcher filteret. Klik på <strong>+ Opret nyt hold</strong> øverst til højre for at oprette et hold.</p>
                </div>
              </div>
            `;
          }

          const folderGroups = new Map();
          const rawFlatTeams = [];
          for (const tm of filteredTeams) {
            const segs = splitNestedTagSegments(tm.tag || tm.name || "");
            if (segs.length > 1) {
              const parentPath = segs.slice(0, -1).join("/");
              const pLow = parentPath.toLowerCase();
              if (!folderGroups.has(pLow)) folderGroups.set(pLow, { parentPath, teams: [], parentTeamObj: null });
              folderGroups.get(pLow).teams.push({ tm, shortName: segs[segs.length - 1] });
            } else {
              rawFlatTeams.push(tm);
            }
          }

          // Hvis et overhold allerede fungerer som samlende mappe for under-hold:
          // - Har det 0 egne udøvere, skjules det som duplikeret enkelt-kort (mappen ER overholdet)
          // - Har det egne udøvere, vises det øverst inde i mappen som direkte tilknyttet
          const flatTeams = [];
          for (const tm of rawFlatTeams) {
            const tLow = normalizeNestedTagPath(tm.tag || tm.name || "").toLowerCase();
            if (folderGroups.has(tLow)) {
              const directMembers = membersByTagLow.get(tLow) || [];
              if (directMembers.length > 0) {
                folderGroups.get(tLow).parentTeamObj = tm;
              }
              continue;
            }
            flatTeams.push(tm);
          }

          let outHtml = `
            <div id="tmRootDropZone" class="team-root-dropzone" data-drop-root="1">
              <span><strong>⠿ Drag &amp; Drop hierarki:</strong> Træk et hold ind over en <strong>📁 mappe</strong> eller et andet hold for at oprette under-hold — eller slip her for at flytte et under-hold ud på <strong>rodniveau</strong>.</span>
            </div>
          `;
          const sortedFolders = Array.from(folderGroups.values()).sort((a, b) =>
            a.parentPath.localeCompare(b.parentPath, "da", { numeric: true, sensitivity: "base" })
          );
          for (const fg of sortedFolders) {
            const fLow = fg.parentPath.toLowerCase();
            const isCollapsed = collapsedTeamFolders.has(fLow);
            // Saml unikke udøvere på tværs af mappen OG alle dens under-hold
            const uniqueFolderAthIds = new Set();
            for (const a of (membersByTagLow.get(fLow) || [])) uniqueFolderAthIds.add(a.id);
            for (const { tm } of fg.teams) {
              const cLow = normalizeNestedTagPath(tm.tag || tm.name || "").toLowerCase();
              for (const a of (membersByTagLow.get(cLow) || [])) uniqueFolderAthIds.add(a.id);
            }
            const totalFolderCount = uniqueFolderAthIds.size;

            outHtml += `
              <div class="team-folder-card ${isCollapsed ? "is-collapsed" : ""}" data-drop-folder="${esc(fg.parentPath)}">
                <div class="flex-between" style="gap:8px;flex-wrap:wrap;padding:2px 4px;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <button type="button" class="btn btn-ghost btn-xs toggle-folder-collapse-btn" data-folderlow="${esc(fLow)}" style="padding:2px 6px;font-weight:800;font-size:13px;" title="${isCollapsed ? "Fold mappen ud" : "Luk mappen sammen"}">
                      ${isCollapsed ? "▸" : "▾"}
                    </button>
                    <strong class="toggle-folder-collapse-btn" data-folderlow="${esc(fLow)}" style="font-size:14.5px;color:#0f1d2d;cursor:pointer;" title="${isCollapsed ? "Klik for at folde ud" : "Klik for at skjule under-hold"}">
                      ${isCollapsed ? "📁" : "📂"} ${esc(fg.parentPath)}
                    </strong>
                    <span class="badge badge-neutral">${fg.teams.length} under-hold</span>
                    <button type="button" class="btn btn-ghost btn-xs rename-folder-btn" data-folderpath="${esc(fg.parentPath)}" title="Omdøb mappen og alle dens under-hold">✎ Omdøb mappe</button>
                  </div>
                  <button type="button" class="badge badge-tag-pill open-team-roster-btn" data-tmtag="${esc(fg.parentPath)}" style="font-size:11.5px;padding:3px 10px;cursor:pointer;" title="Se alle deltagere på tværs af ${esc(fg.parentPath)}">
                    👥 ${totalFolderCount} deltager${totalFolderCount === 1 ? "" : "e"} i alt →
                  </button>
                </div>
                ${!isCollapsed ? `
                  <div style="display:flex;flex-direction:column;gap:7px;padding-left:10px;border-left:3px solid #7dd3fc;">
                    ${fg.parentTeamObj ? renderOneTeamCard(fg.parentTeamObj, { isNestedChild: true, displayShortName: `${fg.parentPath} (direkte)` }) : ""}
                    ${fg.teams.map(({ tm, shortName }) => renderOneTeamCard(tm, { isNestedChild: true, displayShortName: shortName })).join("")}
                  </div>
                ` : ""}
              </div>
            `;
          }

          if (flatTeams.length) {
            outHtml += flatTeams.map((tm) => renderOneTeamCard(tm, { isNestedChild: false })).join("");
          }
          return outHtml;
        })()}
      </div>
    ` : ""}

    ${activeSubTab === "teams_list" ? `
      <div class="card mb-12" style="background:#f8fafc;border:1.5px solid #cbd5e1;">
        <div class="card-body" style="padding:12px 14px;">
          <h3 style="font-size:13.5px;margin:0 0 2px;">🏷️ Hurtig omdøbning &amp; Nested Tags (<code>/</code>, <code>:</code>, <code>::</code>)</h3>
          <div class="help-text" style="font-size:11.5px;">Bevar eksisterende tags og strukturér dem løbende (f.eks. <code>VIES Fodbold 17-18</code> → <code>VIES Fodbold/17-18</code>). Årgange som <code>25/26</code> og <code>19/20</code> beskyttes automatisk.</div>
          <div class="flex-between mt-8" style="gap:8px;flex-wrap:wrap;">
            <input
              id="tmQuickRenameFromInp"
              list="tmKnownTagsList"
              type="text"
              class="compact-input"
              style="flex:1 1 200px;min-width:175px;"
              placeholder="Eksisterende tag (f.eks. VIES Fodbold 17-18)"
            />
            <span style="font-weight:800;color:#64748b;">→</span>
            <input
              id="tmQuickRenameToInp"
              type="text"
              class="compact-input"
              style="flex:1 1 220px;min-width:195px;"
              placeholder="Nyt tag (f.eks. VIES Fodbold/17-18)"
            />
            <button type="button" id="tmExecQuickRenameBtn" class="btn btn-secondary btn-sm">🏷️ Omdøb tag overalt</button>
          </div>
          <div id="tmQuickRenamePreview" class="help-text mt-6" style="font-size:11.5px;font-weight:700;color:#0f5c8a;"></div>
          <datalist id="tmKnownTagsList">
            ${buildHierarchicalTagOptions([
              ...(state.labSettings?.knownGroups || []),
              ...teams.map((t) => t.tag || t.name || "")
            ]).map((o) => `<option value="${esc(o.value)}"></option>`).join("")}
          </datalist>
        </div>
      </div>
    ` : ""}

    ${activeSubTab === "merge" ? `
      <div class="card mb-12">
        <div class="card-header">
          <div>
            <h2>🔀 Flet personer / Merge resultater på et hold</h2>
            <p class="card-sub">
              Saml dubletter (f.eks. <em>"Sebastian"</em> fra EzeJump og <em>"Sebastian Friis Hansen"</em> fra navnelisten). Tjekker automatisk både <strong>navn og fødselsdato</strong> — og du kan markere par/personer med <strong>🚫 Skal ikke flettes</strong>, så de forsvinder fra listen.
            </p>
          </div>
          <div class="btn-group">
            <select id="mergeCatFilterSel" class="select-input" style="width:auto;min-width:145px;height:32px;font-weight:800;${mergeCategoryFilter ? "border-color:#0284c7;background:#f0f9ff;" : ""}">
              <option value="">🏫 Alle kategorier</option>
              ${teamCategories.map((c) => `<option value="${esc(c)}" ${mergeCategoryFilter === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
              <option value="__none__" ${mergeCategoryFilter === "__none__" ? "selected" : ""}>Uden kategori</option>
            </select>
            <select id="mergeTeamFilterSel" class="select-input" style="width:auto;min-width:210px;height:32px;font-weight:800;">
              <option value="__all__" ${selectedTeamForMerge === "__all__" ? "selected" : ""}>Alle hold${mergeCategoryFilter ? " i kategorien" : " i testcentret"} (${mergePool.length})</option>
              ${mergeFilteredTeams.map((tm) => `<option value="${esc(tm.id)}" ${selectedTeamForMerge === tm.id ? "selected" : ""}>🏟️ ${esc(tm.name)}</option>`).join("")}
            </select>
            <button type="button" id="tfCloseHubBtnMerge" class="btn btn-ghost btn-sm">✕</button>
          </div>
        </div>

        <div class="card-body">
          ${mergeNoticeMsg ? `<div class="lac-baseline-notice info mb-12"><strong>${esc(mergeNoticeMsg)}</strong></div>` : ""}

          <div class="mb-16">
            <div class="flex-between mb-8" style="gap:8px;flex-wrap:wrap;">
              <h3 style="font-size:13.5px;margin:0;color:#0f1d2d;">⚡ Foreslåede koblinger (${mergeSuggestions.length})</h3>
              <div class="btn-group">
                ${(hiddenMergeSuggestions.length > 0 || lockedAthletesInScope.length > 0) ? `
                  <button type="button" id="toggleDismissedMergesBtn" class="btn ${showDismissedMergeDrawer ? "btn-primary" : "btn-secondary"} btn-xs">
                    🙈 Skjulte / fredede (${hiddenMergeSuggestions.length} par${lockedAthletesInScope.length ? ` · ${lockedAthletesInScope.length} låst` : ""})
                  </button>
                ` : ""}
                ${mergeSuggestions.length > 1 ? `
                  <button type="button" id="dismissAllVisibleMergesBtn" class="btn btn-ghost btn-xs" title="Markér alle viste forslag i dette filter som 'Skal ikke flettes'">
                    🚫 Skjul alle ${mergeSuggestions.length} viste
                  </button>
                ` : ""}
              </div>
            </div>

            ${mergeSuggestions.length ? `
              <div style="display:flex;flex-direction:column;gap:9px;">
                ${mergeSuggestions.map((sug) => {
                  const isSwapped = swappedPairs.has(sug.pairKey);
                  const keepA = isSwapped ? sug.mergeAth : sug.keepAth;
                  const dupA = isSwapped ? sug.keepAth : sug.mergeAth;
                  const keepTests = (keepA.tests || []).length;
                  const dupTests = (dupA.tests || []).length;
                  const keepDob = keepA.profile?.dob ? (formatIsoDateShortDa(keepA.profile.dob) || keepA.profile.dob) : "";
                  const dupDob = dupA.profile?.dob ? (formatIsoDateShortDa(dupA.profile.dob) || dupA.profile.dob) : "";
                  const dupHasEze = Boolean(dupA.profile?.externalIds?.ezejump?.length);
                  const keepHasEze = Boolean(keepA.profile?.externalIds?.ezejump?.length);
                  const dupHasSpd = Boolean(dupA.profile?.externalIds?.speedlight?.length);
                  const keepHasSpd = Boolean(keepA.profile?.externalIds?.speedlight?.length);

                  const dobBadgeStyle = sug.dobStatus === "exact_match"
                    ? "background:#dcfce7;color:#166534;border:1px solid #86efac;"
                    : sug.dobStatus === "different"
                    ? "background:#fef2f2;color:#991b1b;border:1px solid #fca5a5;"
                    : sug.dobStatus === "near_typo"
                    ? "background:#fffbeb;color:#92400e;border:1px solid #fcd34d;"
                    : "background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;";

                  return `
                    <div class="merge-sug-card" style="${sug.dobStatus === "different" ? "border-left-color:#ef4444;background:#fffafa;" : ""}">
                      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;flex:1;">
                        <div class="merge-profile-box is-keep">
                          <div class="flex-between" style="gap:6px;">
                            <span style="font-size:10px;font-weight:800;color:#15803d;text-transform:uppercase;">✓ Behold hovedprofil</span>
                            <button type="button" class="merge-lock-person-btn" data-lockath="${esc(keepA.id)}" title="Fred '${esc(keepA.profile?.name)}' permanent mod flet-forslag">🔒 Fred</button>
                          </div>
                          <strong style="font-size:13.8px;">${esc(keepA.profile?.name)}</strong>
                          <div class="help-text" style="font-size:11px;">
                            ${keepDob ? `🎂 <strong>${esc(keepDob)}</strong> · ` : `<span style="color:#94a3b8;">Ingen fødselsdato</span> · `}${keepTests} runde${keepTests === 1 ? "" : "r"}${keepA.profile?.groupTag ? ` · ${esc(keepA.profile.groupTag)}` : ""}${keepHasEze ? " · 🔗 EzeJump" : ""}${keepHasSpd ? " · 🔗 Speedlight" : ""}
                          </div>
                        </div>
                        <span style="font-size:18px;font-weight:900;color:#7c3aed;">←</span>
                        <div class="merge-profile-box is-dup">
                          <div class="flex-between" style="gap:6px;">
                            <span style="font-size:10px;font-weight:800;color:#6b21a8;text-transform:uppercase;">Flet ind fra</span>
                            <button type="button" class="merge-lock-person-btn" data-lockath="${esc(dupA.id)}" title="Fred '${esc(dupA.profile?.name)}' permanent mod flet-forslag">🔒 Fred</button>
                          </div>
                          <strong style="font-size:13.8px;">${esc(dupA.profile?.name)}</strong>
                          <div class="help-text" style="font-size:11px;">
                            ${dupDob ? `🎂 <strong>${esc(dupDob)}</strong> · ` : `<span style="color:#94a3b8;">Ingen fødselsdato</span> · `}${dupTests} runde${dupTests === 1 ? "" : "r"}${dupA.profile?.groupTag ? ` · ${esc(dupA.profile.groupTag)}` : ""}${dupHasEze ? " · 🔗 EzeJump" : ""}${dupHasSpd ? " · 🔗 Speedlight" : ""}
                          </div>
                        </div>
                        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start;">
                          <span class="eze-match-badge m-fuzzy">${esc(sug.reason)}</span>
                          ${sug.dobBadge ? `<span class="eze-match-badge" style="${dobBadgeStyle}">${esc(sug.dobBadge)}</span>` : ""}
                        </div>
                      </div>
                      <div class="btn-group">
                        <button type="button" class="btn btn-ghost btn-xs dismiss-merge-pair-btn" data-pkey="${esc(sug.pairKey)}" data-names="${esc(`${keepA.profile?.name} & ${dupA.profile?.name}`)}" title="Disse to er forskellige personer — fjern parret fra forslagslisten">
                          🚫 Skal ikke flettes
                        </button>
                        <button type="button" class="btn btn-secondary btn-xs swap-merge-dir-btn" data-pkey="${esc(sug.pairKey)}">⇄ Byt retning</button>
                        <button type="button" class="btn btn-primary btn-sm exec-sug-merge-btn" data-keepid="${esc(keepA.id)}" data-mergeid="${esc(dupA.id)}">🔀 Flet sammen</button>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            ` : `<div class="help-text" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;">Ingen åbne dublet-forslag i dette udvalg${hiddenMergeSuggestions.length ? ` (${hiddenMergeSuggestions.length} skjult som "Skal ikke flettes")` : ""}. Brug manuel fletning herunder ved behov.</div>`}

            ${showDismissedMergeDrawer && (hiddenMergeSuggestions.length > 0 || lockedAthletesInScope.length > 0) ? `
              <div class="inline-edit-drawer mt-10" style="background:#f8fafc;border-color:#cbd5e1;">
                <div class="flex-between mb-8">
                  <strong style="font-size:12.5px;color:#334155;">🙈 Personer &amp; par markeret som "Skal ikke flettes"</strong>
                  <button type="button" id="closeDismissedMergesDrawerBtn" class="btn btn-ghost btn-xs">✕ Luk</button>
                </div>

                ${lockedAthletesInScope.length ? `
                  <div class="mb-8">
                    <div style="font-size:11px;font-weight:800;color:#64748b;text-transform:uppercase;margin-bottom:4px;">🔒 Fredede personer (foreslås aldrig til flet):</div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${lockedAthletesInScope.map((a) => `
                        <span class="badge" style="background:#ffffff;border:1px solid #cbd5e1;color:#0f1d2d;padding:4px 9px;display:inline-flex;align-items:center;gap:6px;">
                          <span>🔒 ${esc(a.profile?.name)}${a.profile?.dob ? ` (${esc(a.profile.dob)})` : ""}</span>
                          <button type="button" class="btn btn-ghost btn-xs unlock-merge-person-btn" data-unlockath="${esc(a.id)}" style="padding:0 4px;font-size:11px;" title="Fjern fredning">↩ Fortryd</button>
                        </span>
                      `).join("")}
                    </div>
                  </div>
                ` : ""}

                ${hiddenMergeSuggestions.filter((s) => s.isDismissedPair).length ? `
                  <div>
                    <div style="font-size:11px;font-weight:800;color:#64748b;text-transform:uppercase;margin-bottom:4px;">🚫 Afviste par (forskellige personer):</div>
                    <div style="display:flex;flex-direction:column;gap:5px;">
                      ${hiddenMergeSuggestions.filter((s) => s.isDismissedPair).map((s) => `
                        <div class="flex-between" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:7px;padding:6px 10px;font-size:12px;">
                          <span><strong>${esc(s.keepAth.profile?.name)}</strong> &amp; <strong>${esc(s.mergeAth.profile?.name)}</strong> ${s.dobBadge ? `<span class="help-text">(${esc(s.dobBadge)})</span>` : ""}</span>
                          <button type="button" class="btn btn-secondary btn-xs restore-merge-pair-btn" data-pkey="${esc(s.pairKey)}">↩ Vis i forslag igen</button>
                        </div>
                      `).join("")}
                    </div>
                  </div>
                ` : ""}
              </div>
            ` : ""}
          </div>

          <div class="divider"></div>

          ${(() => {
            const renderMiniMergeCombo = ({ role, selectedId, excludeId, borderCol, bgCol, placeholder }) => {
              const selectedAth = selectedId ? mergePool.find((a) => a.id === selectedId) : null;
              return `
                <div class="athlete-search-box manual-merge-combo" data-mrole="${role}" style="width:100%;max-width:none;position:relative;">
                  ${selectedAth ? `
                    <div class="flex-between" style="height:36px;padding:0 10px;border-radius:8px;border:1.5px solid ${borderCol};background:${bgCol};font-size:12.5px;">
                      <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        <strong>${esc(selectedAth.profile?.name)}</strong>
                        <span class="help-text" style="margin-left:5px;">
                          ${esc(selectedAth.profile?.groupTag || "Intet hold")}${selectedAth.profile?.dob ? ` · 🎂 ${esc(selectedAth.profile.dob)}` : ""} (${(selectedAth.tests || []).length} runder)
                        </span>
                      </div>
                      <button type="button" class="btn btn-ghost btn-xs clear-manual-merge-pick-btn" data-mrole="${role}" title="Skift valgt person" style="padding:2px 6px;flex-shrink:0;">✕ Skift</button>
                    </div>
                  ` : `
                    <div style="position:relative;display:flex;align-items:center;width:100%;">
                      <input
                        type="text"
                        id="${role === "keep" ? "manualKeepSearchInp" : "manualMergeSearchInp"}"
                        class="text-input manual-merge-search-inp"
                        data-mrole="${role}"
                        data-exclude="${esc(excludeId || "")}"
                        value="${esc(role === "keep" ? manualKeepQuery : manualMergeQuery)}"
                        placeholder="${esc(placeholder)}"
                        autocomplete="off"
                        style="width:100%;padding-right:32px;border-color:${borderCol};background:${bgCol};font-weight:700;"
                      />
                      <button type="button" class="athlete-dd-btn manual-merge-dd-toggle" data-mrole="${role}" tabindex="-1" title="Vis de 30 seneste i puljen" style="position:absolute;right:4px;">▾</button>
                    </div>
                    <div class="athlete-dd-menu manual-merge-dd-menu ${manualOpenPicker === role ? "" : "hidden"}" data-mmenu="${role}" style="width:100%;max-height:280px;overflow-y:auto;z-index:40;"></div>
                  `}
                </div>
              `;
            };

            return `
              <div style="background:#f8fafc;border:1.5px solid #cbd5e1;border-radius:10px;padding:14px;">
                <div class="flex-between mb-4" style="gap:8px;flex-wrap:wrap;">
                  <h3 style="font-size:13.5px;margin:0;">🛠️ Manuel fletning af 2 personer</h3>
                  <span class="help-text" style="font-size:11.5px;">Viser de 30 seneste ved klik — skriv navn, hold eller fødselsdato for at søge blandt alle (${mergePool.length})</span>
                </div>
                <div class="grid-2col mb-12 mt-8">
                  <div class="form-field">
                    <label style="color:#15803d;font-weight:800;">1. Behold denne hovedprofil</label>
                    ${renderMiniMergeCombo({
                      role: "keep",
                      selectedId: manualKeepId,
                      excludeId: "",
                      borderCol: "#86efac",
                      bgCol: "#f0fdf4",
                      placeholder: "Søg eller vælg hovedprofil..."
                    })}
                  </div>
                  <div class="form-field">
                    <label style="color:#6b21a8;font-weight:800;">2. Flet denne profil ind i hovedprofilen</label>
                    ${renderMiniMergeCombo({
                      role: "merge",
                      selectedId: manualMergeId,
                      excludeId: manualKeepId,
                      borderCol: "#d8b4fe",
                      bgCol: "#faf5ff",
                      placeholder: "Søg profil der skal flettes ind..."
                    })}
                  </div>
                </div>
            `;
          })()}
            ${(() => {
              if (!manualKeepId || !manualMergeId || manualKeepId === manualMergeId) return "";
              const mKeep = mergePool.find((a) => a.id === manualKeepId);
              const mDup = mergePool.find((a) => a.id === manualMergeId);
              const mDob = compareAthleteDobs(mKeep?.profile?.dob, mDup?.profile?.dob);
              if (mDob.status === "different") {
                return `<div class="lac-baseline-notice warn mb-10">⚠️ <strong>Bemærk forskellige fødselsdatoer:</strong> ${esc(mKeep?.profile?.name)} (${esc(mDob.dA)}) og ${esc(mDup?.profile?.name)} (${esc(mDob.dB)}) har forskellige fødselsdatoer. Tjek at det ikke er to forskellige elever, før du fletter.</div>`;
              }
              if (mDob.status === "exact_match") {
                return `<div class="lac-baseline-notice info mb-10">🎂 Begge profiler har samme fødselsdato (<strong>${esc(mDob.dA)}</strong>).</div>`;
              }
              return "";
            })()}
            <div class="flex-end">
              <button type="button" id="execManualMergeBtn" class="btn btn-primary" ${manualKeepId && manualMergeId && manualKeepId !== manualMergeId ? "" : "disabled"}>🔀 Flet valgte 2 profiler sammen</button>
            </div>
          </div>
        </div>
      </div>
    ` : ""}

    ${activeSubTab === "disciplines" ? `
      <div class="card mb-12">
        <div class="card-header">
          <div>
            <h2>🏅 Discipliner &amp; Standardpakker</h2>
            <p class="card-sub">Opret, omdøb og slet discipliner frit — intet er låst eller hardkodet. Træk tests med <code>⠿</code> for at bestemme standard-rækkefølgen.</p>
          </div>
          <div class="btn-group">
            <button type="button" id="toggleNewDiscFormBtn" class="btn ${showNewDisciplineForm ? "btn-secondary" : "btn-primary"} btn-sm">
              ${showNewDisciplineForm ? "✕ Luk" : "+ Opret ny disciplin"}
            </button>
            <button type="button" id="tfCloseHubBtn2" class="btn btn-ghost btn-sm">✕</button>
          </div>
        </div>
        <div class="card-body">
          ${showNewDisciplineForm ? `
            <div class="inline-edit-drawer mb-12">
              <div style="font-size:12.5px;font-weight:800;color:#0f5c8a;margin-bottom:8px;">➕ Opret ny disciplin</div>
              <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;">
                <div class="form-field" style="width:86px;">
                  <label>Emoji</label>
                  <input id="newDiscEmojiInp" type="text" class="text-input" value="🏅" />
                </div>
                <div class="form-field" style="flex:1 1 220px;">
                  <label>Disciplinnavn</label>
                  <input id="newDiscNameInp" type="text" class="text-input" placeholder="f.eks. Fodbold, Håndbold, Atletik eller Badminton" />
                </div>
                <div class="btn-group">
                  <button type="button" id="cancelNewDiscBtn" class="btn btn-ghost btn-sm">Annuller</button>
                  <button type="button" id="saveNewDiscBtn" class="btn btn-primary btn-sm">✓ Opret disciplin</button>
                </div>
              </div>
            </div>
          ` : ""}

          <div class="grid-2col">
            ${disciplines.map((d) => {
              const isEditD = editingDisciplineId === d.id;
              const isDelD = confirmingDeleteDiscId === d.id;
              return `
                <div class="card" style="border:1.5px solid #cbd5e1;">
                  <div class="card-header" style="background:#f8fafc;">
                    ${isEditD ? `
                      <div style="display:flex;gap:6px;align-items:center;width:100%;">
                        <input type="text" class="compact-input edit-disc-emoji" style="width:46px;text-align:center;" value="${esc(d.emoji || "🏅")}" />
                        <input type="text" class="compact-input edit-disc-name" style="flex:1;" value="${esc(d.name)}" />
                        <button type="button" class="btn btn-primary btn-xs save-disc-edit-btn" data-discid="${esc(d.id)}">✓ Gem</button>
                        <button type="button" class="btn btn-ghost btn-xs cancel-disc-edit-btn">✕</button>
                      </div>
                    ` : `
                      <h2>${esc(d.emoji || "🏅")} ${esc(d.name)}</h2>
                      <div class="btn-group">
                        <span class="badge badge-neutral">${(d.defaultModules || []).length} standardtests</span>
                        <button type="button" class="btn btn-secondary btn-xs start-disc-edit-btn" data-discid="${esc(d.id)}" title="Omdøb disciplin">✎ Omdøb</button>
                        ${isDelD ? `
                          <button type="button" class="btn btn-danger btn-xs confirm-disc-del-btn" data-discid="${esc(d.id)}">Ja, slet</button>
                          <button type="button" class="btn btn-ghost btn-xs cancel-disc-del-btn">Nej</button>
                        ` : `<button type="button" class="btn btn-ghost btn-xs ask-disc-del-btn" data-discid="${esc(d.id)}" title="Slet disciplin">🗑</button>`}
                      </div>
                    `}
                  </div>
                  <div class="card-body">
                    <div style="font-size:11px;font-weight:800;color:#0f5c8a;text-transform:uppercase;margin-bottom:6px;">
                      Aktiv standardpakke &amp; rækkefølge (træk med ⠿):
                    </div>
                    ${(d.defaultModules || []).length ? `
                      <div class="disc-ordered-list mb-10" data-discdnd="${esc(d.id)}">
                        ${(d.defaultModules || []).map((mid, idx) => {
                          const m = getModuleById(mid, state.labSettings);
                          if (!m) return "";
                          return `
                            <div class="disc-ordered-row" data-dndid="${esc(mid)}">
                              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                                <span class="drag-grip" title="Træk for at ændre rækkefølgen">⠿</span>
                                <span class="disc-seq-num">${idx + 1}</span>
                                <div class="mod-title-stack">
                                  <strong style="font-size:12.8px;color:#0f1d2d;">${esc(m.name)}</strong>
                                  ${m.subtitle ? `<span class="mod-sub-desc">${esc(m.subtitle)}</span>` : ""}
                                </div>
                              </div>
                              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                                <span class="surface-pill sf-${esc(m.surfaceType || "custom")}">${esc(m.surfaceBadge || "")}</span>
                                ${(() => {
                                  const isIpadStd = Array.isArray(d.defaultIpadModules)
                                    ? d.defaultIpadModules.includes(mid)
                                    : isDefaultFloorIpadModule(mid, state.labSettings);
                                  return `<button type="button" class="ipad-std-pill tog-disc-ipad-btn ${isIpadStd ? "is-on" : ""}" data-discid="${esc(d.id)}" data-modid="${esc(mid)}" title="${isIpadStd ? "Standard på Gulv-iPad (klik for at slå fra)" : "Skjult på Gulv-iPad som standard (klik for at slå til)"}">📱 iPad</button>`;
                                })()}
                                <button type="button" class="btn btn-ghost btn-xs rem-disc-mod-btn" data-discid="${esc(d.id)}" data-modid="${esc(mid)}" title="Fjern fra pakken">✕</button>
                              </div>
                            </div>
                          `;
                        }).join("")}
                      </div>
                    ` : `<p class="help-text mb-10">Ingen standardtests valgt på denne disciplin endnu.</p>`}

                    <select class="select-input add-disc-mod-sel" data-discid="${esc(d.id)}" style="height:31px;font-size:12px;padding:3px 8px;">
                      <option value="">+ Tilføj test til ${esc(d.name)}...</option>
                      ${allModules.filter((m) => !(d.defaultModules || []).includes(m.id)).map((m) => `
                        <option value="${esc(m.id)}">${esc(formatModuleOptionLabel(m))} — ${esc(m.subtitle || m.surfaceBadge || "")}</option>
                      `).join("")}
                    </select>
                  </div>
                </div>
              `;
            }).join("") || `<p class="help-text">Ingen discipliner oprettet endnu. Klik på <strong>+ Opret ny disciplin</strong> øverst til højre.</p>`}
          </div>
        </div>
      </div>
    ` : ""}
  `;

  // ==================== WIRING ====================
  container.querySelectorAll("[data-tfsub]").forEach((btn) => {
    btn.onclick = () => {
      activeSubTab = btn.dataset.tfsub;
      teamBannerMsg = "";
      mergeNoticeMsg = "";
      rerenderSelf();
    };
  });

  const dismB = container.querySelector("#tmDismissBannerBtn");
  if (dismB) dismB.onclick = () => { teamBannerMsg = ""; rerenderSelf(); };

  const c1 = container.querySelector("#tfCloseHubBtn");
  if (c1) c1.onclick = () => onClosePage && onClosePage();
  const c2 = container.querySelector("#tfCloseHubBtn2");
  if (c2) c2.onclick = () => onClosePage && onClosePage();
  const c3 = container.querySelector("#tfCloseHubBtnMerge");
  if (c3) c3.onclick = () => onClosePage && onClosePage();

  // ==================== TAB 1: TEAMS LIST & INLINE IMPORT ====================
  if (activeSubTab === "teams_list") {
    const updateTmRenamePreview = () => {
      const prevEl = container.querySelector("#tmQuickRenamePreview");
      if (!prevEl) return;
      const fromV = (container.querySelector("#tmQuickRenameFromInp")?.value || "").trim();
      const toV = (container.querySelector("#tmQuickRenameToInp")?.value || "").trim();
      if (!fromV || !toV) {
        prevEl.textContent = "";
        return;
      }
      const p = previewRenameTagAcrossWorkspace(state, fromV, toV, { cascadeChildren: true });
      if (!p.ok) {
        prevEl.textContent = "";
        return;
      }
      prevEl.textContent = `Forhåndsvisning: "${p.fromTag}" → "${p.toTag}" opdaterer ${p.athletesCount} udøver${p.athletesCount === 1 ? "" : "e"} og ${p.teamsCount} hold.`;
    };
    const tmRenFrom = container.querySelector("#tmQuickRenameFromInp");
    const tmRenTo = container.querySelector("#tmQuickRenameToInp");
    if (tmRenFrom) tmRenFrom.oninput = updateTmRenamePreview;
    if (tmRenTo) tmRenTo.oninput = updateTmRenamePreview;

    const execTmRenBtn = container.querySelector("#tmExecQuickRenameBtn");
    if (execTmRenBtn) {
      execTmRenBtn.onclick = () => {
        const fromV = (container.querySelector("#tmQuickRenameFromInp")?.value || "").trim();
        const toV = (container.querySelector("#tmQuickRenameToInp")?.value || "").trim();
        if (!fromV || !toV) {
          alert("Angiv både eksisterende tag og nyt tag.");
          return;
        }
        const res = renameTagAcrossWorkspace(state, fromV, toV, { cascadeChildren: true, touchAthleteTimestamps: true });
        if (!res.ok) {
          alert(res.reason || "Kunne ikke omdøbe tag.");
          return;
        }
        teamBannerMsg = `✓ Omdøbte "${res.fromTag}" → "${res.toTag}" (${res.athletesUpdated} udøvere og ${res.teamsUpdated} hold).`;
        onMutate({ athletes: res.touchedAthletes || [], syncMeta: true, rerender: true });
      };
    }

    // ==================== DRAG-AND-DROP TEAM / TAG HIERARCHY WIRING ====================
    let draggedTeamTag = "";
    const clearAllDropHighlights = () => {
      container.querySelectorAll(".is-drop-target").forEach((el) => el.classList.remove("is-drop-target"));
    };

    const computeChildLeafName = (sourceTag, targetParentPath) => {
      const srcNorm = normalizeNestedTagPath(sourceTag || "");
      const srcSegs = splitNestedTagSegments(srcNorm);
      let leaf = srcSegs.length > 1 ? srcSegs[srcSegs.length - 1] : srcNorm;
      const parentLow = String(targetParentPath || "").toLowerCase();
      // Hvis holdnavnet allerede starter med mappenavnet (f.eks. "VIES Fodbold 17-18" -> mappe "VIES Fodbold"), så fjern dublet-præfikset!
      if (parentLow && leaf.toLowerCase().startsWith(parentLow)) {
        const rest = leaf.slice(parentLow.length).replace(/^[\s\-–—:\/]+/, "").trim();
        if (rest) leaf = rest;
      }
      return leaf || srcNorm;
    };

    const executeHierarchyMove = (sourceTag, newTargetTag) => {
      const srcNorm = normalizeNestedTagPath(sourceTag || "");
      const dstNorm = normalizeNestedTagPath(newTargetTag || "");
      if (!srcNorm || !dstNorm || srcNorm.toLowerCase() === dstNorm.toLowerCase()) return;
      if (dstNorm.toLowerCase().startsWith(srcNorm.toLowerCase() + "/")) return;
      const res = renameTagAcrossWorkspace(state, srcNorm, dstNorm, { cascadeChildren: true, touchAthleteTimestamps: true });
      if (!res.ok) {
        teamBannerMsg = `⚠️ ${res.reason || "Kunne ikke flytte holdet."}`;
        rerenderSelf();
        return;
      }
      teamBannerMsg = `✓ Flyttede "${res.fromTag}" → "${res.toTag}" (${res.athletesUpdated} udøvere og ${res.teamsUpdated} hold opdateret).`;
      onMutate({ athletes: res.touchedAthletes || [], syncMeta: true, rerender: true });
    };

    container.querySelectorAll(".team-hub-row[draggable='true']").forEach((row) => {
      row.ondragstart = (e) => {
        if (e.target.closest("button, input, select, a")) {
          e.preventDefault();
          return;
        }
        draggedTeamTag = row.dataset.dragTag || "";
        row.classList.add("is-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", draggedTeamTag);
        }
      };
      row.ondragend = () => {
        draggedTeamTag = "";
        row.classList.remove("is-dragging");
        clearAllDropHighlights();
      };
      row.ondragover = (e) => {
        const targetTag = row.dataset.dropTeamTag || "";
        if (!draggedTeamTag || !targetTag || draggedTeamTag.toLowerCase() === targetTag.toLowerCase()) return;
        if (targetTag.toLowerCase().startsWith(draggedTeamTag.toLowerCase() + "/")) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        clearAllDropHighlights();
        row.classList.add("is-drop-target");
      };
      row.ondragleave = (e) => {
        if (!row.contains(e.relatedTarget)) row.classList.remove("is-drop-target");
      };
      row.ondrop = (e) => {
        const targetTag = row.dataset.dropTeamTag || "";
        const srcTag = draggedTeamTag || (e.dataTransfer ? e.dataTransfer.getData("text/plain") : "");
        clearAllDropHighlights();
        if (!srcTag || !targetTag || srcTag.toLowerCase() === targetTag.toLowerCase()) return;
        e.preventDefault();
        e.stopPropagation();
        const leaf = computeChildLeafName(srcTag, targetTag);
        executeHierarchyMove(srcTag, `${targetTag}/${leaf}`);
      };
    });

    container.querySelectorAll(".team-folder-card[data-drop-folder]").forEach((folderEl) => {
      folderEl.ondragover = (e) => {
        const folderPath = folderEl.dataset.dropFolder || "";
        if (!draggedTeamTag || !folderPath) return;
        if (folderPath.toLowerCase() === draggedTeamTag.toLowerCase() || folderPath.toLowerCase().startsWith(draggedTeamTag.toLowerCase() + "/")) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        if (!e.target.closest(".team-hub-row.is-drop-target")) {
          clearAllDropHighlights();
          folderEl.classList.add("is-drop-target");
        }
      };
      folderEl.ondragleave = (e) => {
        if (!folderEl.contains(e.relatedTarget)) folderEl.classList.remove("is-drop-target");
      };
      folderEl.ondrop = (e) => {
        if (e.target.closest(".team-hub-row[data-drop-team-tag]") && e.defaultPrevented) return;
        const folderPath = folderEl.dataset.dropFolder || "";
        const srcTag = draggedTeamTag || (e.dataTransfer ? e.dataTransfer.getData("text/plain") : "");
        clearAllDropHighlights();
        if (!srcTag || !folderPath) return;
        e.preventDefault();
        const leaf = computeChildLeafName(srcTag, folderPath);
        executeHierarchyMove(srcTag, `${folderPath}/${leaf}`);
      };
    });

    const rootDropEl = container.querySelector("#tmRootDropZone");
    if (rootDropEl) {
      rootDropEl.ondragover = (e) => {
        if (!draggedTeamTag) return;
        const segs = splitNestedTagSegments(draggedTeamTag);
        if (segs.length <= 1) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        clearAllDropHighlights();
        rootDropEl.classList.add("is-drop-target");
      };
      rootDropEl.ondragleave = () => rootDropEl.classList.remove("is-drop-target");
      rootDropEl.ondrop = (e) => {
        const srcTag = draggedTeamTag || (e.dataTransfer ? e.dataTransfer.getData("text/plain") : "");
        clearAllDropHighlights();
        if (!srcTag) return;
        const segs = splitNestedTagSegments(srcTag);
        if (segs.length <= 1) return;
        e.preventDefault();
        const leaf = segs[segs.length - 1];
        const existingRoot = (state.labSettings?.teams || []).some(
          (t) => normalizeNestedTagPath(t.tag || t.name || "").toLowerCase() === leaf.toLowerCase()
        );
        const flatTarget = existingRoot ? segs.join(" ") : leaf;
        executeHierarchyMove(srcTag, flatTarget);
      };
    }

    container.querySelectorAll(".rename-folder-btn").forEach((btn) => {
      btn.onclick = () => {
        const oldPath = btn.dataset.folderpath || "";
        if (!oldPath) return;
        const nextPath = window.prompt(`Omdøb mappen "${oldPath}" (alle under-hold følger automatisk med):`, oldPath);
        if (!nextPath || nextPath.trim() === oldPath) return;
        executeHierarchyMove(oldPath, nextPath.trim());
      };
    });

    container.querySelectorAll(".toggle-folder-collapse-btn").forEach((el) => {
      el.onclick = () => {
        const fLow = el.dataset.folderlow || "";
        if (!fLow) return;
        if (collapsedTeamFolders.has(fLow)) collapsedTeamFolders.delete(fLow);
        else collapsedTeamFolders.add(fLow);
        persistCollapsedTeamFolders();
        rerenderSelf();
      };
    });
    container.querySelector("#tmSearchInp").oninput = (e) => { teamSearchQuery = e.target.value; rerenderSelf(); };
    container.querySelector("#tmDiscFilterSel").onchange = (e) => { teamDiscFilter = e.target.value; rerenderSelf(); };
    const catFilterEl = container.querySelector("#tmCatFilterSel");
    if (catFilterEl) catFilterEl.onchange = (e) => { teamCategoryFilter = e.target.value; rerenderSelf(); };
    const sexFilterEl = container.querySelector("#tmSexFilterSel");
    if (sexFilterEl) sexFilterEl.onchange = (e) => { teamSexFilter = e.target.value; rerenderSelf(); };

    const sortDateBtn = container.querySelector("#tmSortDatePill");
    if (sortDateBtn) {
      sortDateBtn.onclick = () => {
        if (teamSortBy === "date") teamSortDir = teamSortDir === "desc" ? "asc" : "desc";
        else { teamSortBy = "date"; teamSortDir = "desc"; }
        rerenderSelf();
      };
    }
    const sortNameBtn = container.querySelector("#tmSortNamePill");
    if (sortNameBtn) {
      sortNameBtn.onclick = () => {
        if (teamSortBy === "name") teamSortDir = teamSortDir === "asc" ? "desc" : "asc";
        else { teamSortBy = "name"; teamSortDir = "asc"; }
        rerenderSelf();
      };
    }

    container.querySelector("#toggleNewTeamDrawerBtn").onclick = () => {
      showNewTeamDrawer = !showNewTeamDrawer;
      rerenderSelf();
    };
    const cancelNt = container.querySelector("#cancelNewTeamDrawerBtn");
    if (cancelNt) cancelNt.onclick = () => { showNewTeamDrawer = false; rerenderSelf(); };

    // Auto-guess sex & teamCategory in "+ Opret nyt hold" when typing e.g. "VIES", "VIH", "Gymnasium", "drenge", "piger"
    const newNameEl = container.querySelector("#newTeamNameInp");
    const newSexEl = container.querySelector("#newTeamSexSel");
    const newCatEl = container.querySelector("#newTeamCatSel");
    if (newNameEl) {
      newNameEl.oninput = () => {
        if (newSexEl) {
          const guessed = getEffectiveTeamSex({ name: newNameEl.value });
          if (guessed === "Mand" || guessed === "Kvinde") newSexEl.value = guessed;
        }
        if (newCatEl && !newCatEl.dataset.userTouched) {
          const guessedCat = inferTeamCategoryFromName({ name: newNameEl.value });
          if (guessedCat) newCatEl.value = guessedCat;
        }
      };
    }
    if (newCatEl) {
      newCatEl.onchange = () => { newCatEl.dataset.userTouched = "1"; };
    }

    const createNt = container.querySelector("#createNewTeamBtn");
    if (createNt) {
      createNt.onclick = () => {
        const nameInp = container.querySelector("#newTeamNameInp");
        const name = (nameInp?.value || "").trim();
        const discId = container.querySelector("#newTeamDiscSel")?.value || (disciplines[0]?.id || "");
        const sexVal = container.querySelector("#newTeamSexSel")?.value || getEffectiveTeamSex({ name });
        const catSelEl = container.querySelector("#newTeamCatSel");
        const teamCatVal = catSelEl ? catSelEl.value.trim() : inferTeamCategoryFromName({ name });
        const createdAtVal = container.querySelector("#newTeamDateInp")?.value || new Date().toISOString().slice(0, 10);
        const hint = container.querySelector("#newTeamHintMsg");
        if (!name) {
          if (hint) hint.textContent = "Skriv venligst et holdnavn først.";
          if (nameInp) nameInp.focus();
          return;
        }
        const newTm = { id: uid("team"), name, tag: name, disciplineId: discId, teamCategory: teamCatVal, sex: sexVal, createdAt: createdAtVal, customModules: null, updatedAt: Date.now() };
        state.labSettings.teams.push(newTm);
        showNewTeamDrawer = false;
        teamBannerMsg = `✓ Holdet "${name}" er oprettet.`;
        onMutate({ syncMeta: true, rerender: true });
      };
    }

    // Click on Team Name or "👥 X deltagere →" -> Jump directly to Users View filtered to this team!
    container.querySelectorAll(".open-team-roster-btn").forEach((btn) => {
      btn.onclick = () => {
        if (onOpenTeamParticipants) onOpenTeamParticipants(btn.dataset.tmtag);
      };
    });

    container.querySelectorAll(".goto-team-tests-btn").forEach((btn) => {
      btn.onclick = () => onJumpToTestsForTeam && onJumpToTestsForTeam(btn.dataset.tmid);
    });

    container.querySelectorAll(".tm-dl-dd-toggle").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const tmid = btn.dataset.tmid;
        container.querySelectorAll(".dl-dd-menu").forEach((m) => {
          if (m.dataset.tmdlmenu === tmid) m.classList.toggle("hidden");
          else m.classList.add("hidden");
        });
      };
    });

    container.querySelectorAll(".tm-batch-fb-btn").forEach((btn) => {
      btn.onclick = () => {
        container.querySelectorAll(".dl-dd-menu").forEach((m) => m.classList.add("hidden"));
        const tm = state.labSettings.teams.find((t) => t.id === btn.dataset.tmid);
        if (tm) openBatchFeedbackModal({ state, team: tm, initialMode: btn.dataset.fbmode || "pdf" });
      };
    });

    container.querySelectorAll(".goto-team-merge-btn").forEach((btn) => {
      btn.onclick = () => {
        selectedTeamForMerge = btn.dataset.tmid;
        activeSubTab = "merge";
        rerenderSelf();
      };
    });

    container.querySelectorAll(".start-edit-team-btn").forEach((btn) => {
      btn.onclick = () => {
        const tm = state.labSettings.teams.find((t) => t.id === btn.dataset.tmid);
        if (!tm) return;
        editingTeamId = tm.id;
        editingTeamNameDraft = tm.name;
        editingTeamDiscDraft = tm.disciplineId;
        editingTeamCategoryDraft = getEffectiveTeamCategory(tm);
        editingTeamSexDraft = getEffectiveTeamSex(tm);
        editingTeamDateDraft = fastTeamStartDate(tm) || new Date().toISOString().slice(0, 10);
        editingTeamUseOverride = Array.isArray(tm.customModules) && tm.customModules.length > 0;
        editingTeamDraftMods = [...getEffectiveModulesForTeam(tm, state.labSettings)];
        confirmingDeleteTeamId = null;
        rerenderSelf();
      };
    });
    container.querySelectorAll(".cancel-edit-team-btn").forEach((btn) => {
      btn.onclick = () => { editingTeamId = null; rerenderSelf(); };
    });

    if (editingTeamId) {
      const nameEl = container.querySelector(`.edit-team-name-inp[data-tmid="${editingTeamId}"]`);
      if (nameEl) nameEl.oninput = () => { editingTeamNameDraft = nameEl.value; };
      const catEl = container.querySelector(`.edit-team-cat-sel[data-tmid="${editingTeamId}"]`);
      if (catEl) catEl.onchange = () => { editingTeamCategoryDraft = catEl.value; };
      const sexEl = container.querySelector(`.edit-team-sex-sel[data-tmid="${editingTeamId}"]`);
      if (sexEl) sexEl.onchange = () => { editingTeamSexDraft = sexEl.value; };
      const dateEl = container.querySelector(`.edit-team-date-inp[data-tmid="${editingTeamId}"]`);
      if (dateEl) dateEl.onchange = () => { editingTeamDateDraft = dateEl.value; };
      const discEl = container.querySelector(`.edit-team-disc-sel[data-tmid="${editingTeamId}"]`);
      if (discEl) {
        discEl.onchange = () => {
          editingTeamDiscDraft = discEl.value;
          if (!editingTeamUseOverride) {
            const nd = getDisciplineById(editingTeamDiscDraft, state.labSettings);
            editingTeamDraftMods = [...(nd?.defaultModules || [])];
          }
          rerenderSelf();
        };
      }
      const inhBtn = container.querySelector("#tmEditModeInheritBtn");
      if (inhBtn) {
        inhBtn.onclick = () => {
          editingTeamUseOverride = false;
          rerenderSelf();
        };
      }
      const ovrBtn = container.querySelector("#tmEditModeOverrideBtn");
      if (ovrBtn) {
        ovrBtn.onclick = () => {
          editingTeamUseOverride = true;
          if (!editingTeamDraftMods.length) {
            const nd = getDisciplineById(editingTeamDiscDraft, state.labSettings);
            editingTeamDraftMods = [...(nd?.defaultModules || [])];
          }
          rerenderSelf();
        };
      }
      const rstDraftBtn = container.querySelector("#tmResetDraftToDiscBtn");
      if (rstDraftBtn) {
        rstDraftBtn.onclick = () => {
          const nd = getDisciplineById(editingTeamDiscDraft, state.labSettings);
          editingTeamDraftMods = [...(nd?.defaultModules || [])];
          rerenderSelf();
        };
      }
      const ovrDnd = container.querySelector("#tmOverrideDndList");
      if (ovrDnd) {
        attachDragSort({
          container: ovrDnd,
          itemSelector: ".disc-ordered-row",
          handleSelector: ".drag-grip",
          idAttr: "data-dndid",
          horizontal: false,
          onReorder: (newOrder) => {
            editingTeamDraftMods = newOrder;
            rerenderSelf();
          }
        });
      }
      container.querySelectorAll(".rem-tm-draft-mod-btn").forEach((b) => {
        b.onclick = () => {
          editingTeamDraftMods = editingTeamDraftMods.filter((id) => id !== b.dataset.modid);
          rerenderSelf();
        };
      });
      const addDraftSel = container.querySelector("#tmAddDraftModSel");
      if (addDraftSel) {
        addDraftSel.onchange = () => {
          if (addDraftSel.value && !editingTeamDraftMods.includes(addDraftSel.value)) {
            editingTeamDraftMods.push(addDraftSel.value);
            rerenderSelf();
          }
        };
      }
    }

    container.querySelectorAll(".save-edit-team-btn").forEach((btn) => {
      btn.onclick = () => {
        const tm = state.labSettings.teams.find((t) => t.id === btn.dataset.tmid);
        if (!tm) return;
        const nameInp = container.querySelector(`.edit-team-name-inp[data-tmid="${tm.id}"]`);
        const catSel = container.querySelector(`.edit-team-cat-sel[data-tmid="${tm.id}"]`);
        const discSel = container.querySelector(`.edit-team-disc-sel[data-tmid="${tm.id}"]`);
        const sexSel = container.querySelector(`.edit-team-sex-sel[data-tmid="${tm.id}"]`);
        const dateInp = container.querySelector(`.edit-team-date-inp[data-tmid="${tm.id}"]`);
        const nextName = (nameInp?.value || editingTeamNameDraft || "").trim();
        if (!nextName) { if (nameInp) nameInp.focus(); return; }
        const nextCat = catSel ? catSel.value.trim() : editingTeamCategoryDraft;
        const nextDiscId = discSel?.value || editingTeamDiscDraft || tm.disciplineId;
        const nextSex = sexSel?.value || editingTeamSexDraft || getEffectiveTeamSex(tm);
        const nextDate = (dateInp?.value ?? editingTeamDateDraft ?? "").trim();
        const oldTag = tm.tag;
        tm.name = nextName;
        tm.tag = nextName;
        tm.teamCategory = nextCat;
        tm.disciplineId = nextDiscId;
        tm.sex = nextSex;
        tm.createdAt = nextDate;
        tm.customModules = (editingTeamUseOverride && editingTeamDraftMods.length > 0)
          ? [...editingTeamDraftMods]
          : null;
        tm.updatedAt = Date.now();

        const touchedAthletes = [];
        for (const a of state.athletes || []) {
          if ((a.profile?.tags || []).some((t) => t.toLowerCase() === oldTag.toLowerCase())) {
            a.profile.tags = a.profile.tags.map((t) => (t.toLowerCase() === oldTag.toLowerCase() ? tm.tag : t));
            a.profile.groupTag = a.profile.tags.join(", ");
            a.profile.disciplineId = nextDiscId;
            a.updatedAt = Date.now();
            touchedAthletes.push(a);
          }
        }
        editingTeamId = null;
        onMutate({ athletes: touchedAthletes, syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll(".ask-del-team-btn").forEach((btn) => {
      btn.onclick = () => { confirmingDeleteTeamId = btn.dataset.tmid; editingTeamId = null; rerenderSelf(); };
    });
    container.querySelectorAll(".cancel-del-team-btn").forEach((btn) => {
      btn.onclick = () => { confirmingDeleteTeamId = null; rerenderSelf(); };
    });
    container.querySelectorAll(".confirm-del-team-btn").forEach((btn) => {
      btn.onclick = () => {
        const delId = String(btn.dataset.tmid || "");
        if (delId) {
          state.deletedIds = state.deletedIds || {};
          state.deletedIds.teams = Array.from(new Set([...(state.deletedIds.teams || []), delId]));
        }
        state.labSettings.teams = state.labSettings.teams.filter((t) => t.id !== delId);
        confirmingDeleteTeamId = null;
        onMutate({ syncMeta: true, rerender: true });
      };
    });

    // Per-team "👥+ Importér personer" vs "📥 Importér resultater" buttons!
    container.querySelectorAll(".open-team-imp-mode-btn").forEach((btn) => {
      btn.onclick = () => {
        const tmid = btn.dataset.tmid;
        const reqMode = btn.dataset.impmode === "roster" ? "roster" : "results";
        if (importOpenForTeamId === tmid && teamImportMode === reqMode) {
          importOpenForTeamId = null;
        } else {
          importOpenForTeamId = tmid;
          teamImportMode = reqMode;
          teamBatchParsed = null;
          teamBatchFileName = "";
          csvPreviewRows = [];
          const tm = teams.find((x) => x.id === tmid);
          teamBatchNewSex = getEffectiveTeamSex(tm) === "Kvinde" ? "Kvinde" : "Mand";
        }
        rerenderSelf();
      };
    });

    if (importOpenForTeamId) {
      const impTeam = teams.find((x) => x.id === importOpenForTeamId);
      const closeImp = container.querySelector("#tmCloseImpDrawerBtn");
      if (closeImp) closeImp.onclick = () => { importOpenForTeamId = null; rerenderSelf(); };

      container.querySelectorAll("[data-tmimpmode]").forEach((btn) => {
        btn.onclick = () => {
          teamImportMode = btn.dataset.tmimpmode;
          rerenderSelf();
        };
      });

      if (teamImportMode === "results" && impTeam) {
        const handleResFiles = async (fileList, { forceAcp = false } = {}) => {
          const files = Array.from(fileList || []);
          if (!files.length) return;
          try {
            if (forceAcp || isAcpFileList(files)) {
              const prevAcp = teamBatchParsed?.isAcpBatchFormat ? teamBatchParsed : null;
              teamBatchParsed = await parseTeamAcpBatchFiles(files, { state, team: impTeam, existingParsed: prevAcp });
              teamBatchFileName = teamBatchParsed.fileCount === 1
                ? (teamBatchParsed._allRawRecords?.[0]?.fileName || files[0].name)
                : `${teamBatchParsed.fileCount} .acp-filer`;
            } else {
              const file = files[0];
              let matrix = [];
              if (/\.(xlsx|xls)$/i.test(file.name)) {
                if (!window.XLSX) {
                  const off = typeof navigator !== "undefined" && navigator.onLine === false;
                  throw new Error(
                    off
                      ? "Du er offline, og Excel-modulet (.xlsx) er ikke cachet endnu. Gem arket som .CSV i Excel (.csv og .acp virker 100% offline), eller åbn appen med internet én gang."
                      : "Excel-modulet (SheetJS) kunne ikke hentes — gem filen som .CSV i stedet."
                  );
                }
                const buf = await file.arrayBuffer();
                const wb = window.XLSX.read(buf, { type: "array" });
                matrix = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false });
              } else {
                matrix = parseDelimitedCsvMatrix(await file.text());
              }
              teamBatchParsed = parseTeamResultMatrix(matrix, { state, team: impTeam });
              teamBatchFileName = file.name;
            }
            teamBatchRoundDate = teamBatchParsed.detectedIsoDate || new Date().toISOString().slice(0, 10);
            teamBatchRoundLabel = isoDateToShortDanishRoundLabel(teamBatchRoundDate);
            teamBatchEquipName = teamBatchParsed.equipmentSuggestion || "";
            const sq = String(teamBatchParsed.detectedSquadName || "");
            teamBatchNewSex = /dreng|herre|mænd|mand/i.test(sq) ? "Mand" : (/pige|dame|kvinde/i.test(sq || impTeam.name) ? "Kvinde" : "Mand");
            rerenderSelf();
          } catch (err) {
            teamBannerMsg = `Kunne ikke læse filen: ${err.message}`;
            rerenderSelf();
          }
        };

        const tmAcpInp = container.querySelector("#tmAcpBatchInput");
        if (tmAcpInp) tmAcpInp.onchange = async (e) => { await handleResFiles(e.target.files, { forceAcp: true }); e.target.value = ""; };
        const fInp = container.querySelector("#tmEzeFileInput");
        if (fInp) fInp.onchange = async (e) => { await handleResFiles(e.target.files, { forceAcp: false }); e.target.value = ""; };
        const dz = container.querySelector("#tmEzeDropZone");
        if (dz) {
          dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("is-dragover"); };
          dz.ondragleave = () => dz.classList.remove("is-dragover");
          dz.ondrop = async (e) => { e.preventDefault(); dz.classList.remove("is-dragover"); const dropped = await extractDroppedFilesFromDataTransfer(e.dataTransfer); await handleResFiles(dropped); };
        }

        if (teamBatchParsed) {
          const rLbl = container.querySelector("#tmEzeRoundLblInp");
          if (rLbl) rLbl.onchange = (e) => { teamBatchRoundLabel = e.target.value.trim() || "Test #1"; };
          const rDt = container.querySelector("#tmEzeRoundDateInp");
          if (rDt) rDt.onchange = (e) => { teamBatchRoundDate = e.target.value; };
          const eqInp = container.querySelector("#tmEzeEquipInp");
          if (eqInp) eqInp.onchange = (e) => { teamBatchEquipName = e.target.value.trim(); };
          const sxSel = container.querySelector("#tmEzeNewSexSel");
          if (sxSel) sxSel.onchange = (e) => { teamBatchNewSex = e.target.value; };
          const tmShowAllChk = container.querySelector("#tmEzeShowAllCenterChk");
          if (tmShowAllChk) {
            tmShowAllChk.onchange = () => {
              teamBatchShowAllCenterAthletes = tmShowAllChk.checked;
              rerenderSelf();
            };
          }

          container.querySelectorAll("[data-tmezedate]").forEach((btn) => {
            btn.onclick = () => {
              const d = btn.dataset.tmezedate;
              const cur = new Set(teamBatchParsed.selectedDates || []);
              if (!teamBatchParsed.multiRoundPerDateMode) {
                cur.clear(); cur.add(d);
              } else {
                if (cur.has(d) && cur.size > 1) cur.delete(d);
                else cur.add(d);
              }
              teamBatchParsed.selectedDates = Array.from(cur);
              const newest = teamBatchParsed.selectedDates.slice().sort().reverse()[0];
              if (newest) {
                teamBatchRoundDate = newest;
                teamBatchRoundLabel = isoDateToShortDanishRoundLabel(newest);
              }
              rebuildFilteredImportView(teamBatchParsed, { state, team: impTeam, rematchNames: false });
              rerenderSelf();
            };
          });

          const bSing = container.querySelector("#tmEzeSingleRoundBtn");
          if (bSing) bSing.onclick = () => {
            teamBatchParsed.multiRoundPerDateMode = false;
            teamBatchParsed.selectedDates = [teamBatchParsed.availableDates[0].isoDate];
            rebuildFilteredImportView(teamBatchParsed, { state, team: impTeam, rematchNames: false });
            rerenderSelf();
          };
          const bMult = container.querySelector("#tmEzeMultiRoundBtn");
          if (bMult) bMult.onclick = () => {
            teamBatchParsed.multiRoundPerDateMode = true;
            const major = teamBatchParsed.availableDates.filter((x) => x.rowCount >= 10).map((x) => x.isoDate);
            teamBatchParsed.selectedDates = major.length >= 2 ? major : teamBatchParsed.availableDates.map((x) => x.isoDate);
            rebuildFilteredImportView(teamBatchParsed, { state, team: impTeam, rematchNames: false });
            rerenderSelf();
          };
          const bAll = container.querySelector("#tmEzeAllDatesBtn");
          if (bAll) bAll.onclick = () => {
            teamBatchParsed.multiRoundPerDateMode = true;
            teamBatchParsed.selectedDates = teamBatchParsed.availableDates.map((x) => x.isoDate);
            rebuildFilteredImportView(teamBatchParsed, { state, team: impTeam, rematchNames: false });
            rerenderSelf();
          };

          const alphaChk = container.querySelector("#tmEzeAlphaChk");
          if (alphaChk) alphaChk.onchange = () => {
            teamBatchParsed.stripAlphaPrefixEnabled = alphaChk.checked;
            rebuildFilteredImportView(teamBatchParsed, { state, team: impTeam, rematchNames: true });
            rerenderSelf();
          };

          container.querySelectorAll(".tm-eze-act-sel").forEach((sel) => {
            sel.onchange = () => {
              const idx = Number(sel.dataset.aidx);
              if (teamBatchParsed.activities[idx]) {
                teamBatchParsed.activities[idx].targetModuleId = sel.value;
                rebuildFilteredImportView(teamBatchParsed, { state, team: impTeam, rematchNames: false });
                rerenderSelf();
              }
            };
          });

          container.querySelectorAll(".tm-eze-ath-sel").forEach((sel) => {
            sel.onchange = () => {
              const imp = teamBatchParsed.athletes[Number(sel.dataset.ridx)];
              if (!imp) return;
              imp.matchedAthleteId = sel.value;
              imp.matchConfidence = sel.value === "__create_new__" ? "new" : sel.value === "__skip__" ? "skip" : "exact";
              imp.matchReason = sel.value === "__create_new__" ? "Oprettes som ny" : sel.value === "__skip__" ? "Springes over" : "✓ Manuelt koblet";
              rerenderSelf();
            };
          });

          container.querySelectorAll(".tm-eze-newname").forEach((inp) => {
            inp.oninput = () => {
              const imp = teamBatchParsed.athletes[Number(inp.dataset.ridx)];
              if (imp) imp.newAthleteName = inp.value;
            };
          });

          container.querySelectorAll("[data-tmtogtr]").forEach((btn) => {
            btn.onclick = () => {
              const list = teamBatchParsed.athletes[Number(btn.dataset.ridx)]?.activities?.[btn.dataset.act] || [];
              const tr = list.find((t) => t.trialId === btn.dataset.tmtogtr);
              if (tr) { tr.excluded = !tr.excluded; rerenderSelf(); }
            };
          });

          container.querySelector("#tmConfirmEzeImportBtn").onclick = () => {
            const finalLbl = (container.querySelector("#tmEzeRoundLblInp")?.value || teamBatchRoundLabel || "Test #1").trim();
            const finalDt = container.querySelector("#tmEzeRoundDateInp")?.value || teamBatchRoundDate;
            const finalEq = (container.querySelector("#tmEzeEquipInp")?.value ?? teamBatchEquipName).trim();
            const finalSx = container.querySelector("#tmEzeNewSexSel")?.value || teamBatchNewSex;

            const res = applyParsedImportToTeamRound({
              parsedImport: teamBatchParsed,
              state,
              team: impTeam,
              roundLabel: finalLbl,
              roundDate: finalDt,
              tester: state.labSettings?.lastTester || "",
              equipmentName: finalEq,
              newAthleteSex: finalSx
            });
            importOpenForTeamId = null;
            teamBatchParsed = null;
            teamBatchFileName = "";
            teamBannerMsg = `✓ Importerede til "${impTeam.name}" (${(res.roundsTouched || [finalLbl]).join(", ")}): ${res.updatedCount} koblet, ${res.createdCount} nye spillere oprettet.`;
            onMutate({ athletes: res.touchedAthletes, syncMeta: true, rerender: true });
          };
        }
      } else if (teamImportMode === "roster" && impTeam) {
        const fInp = container.querySelector("#csvRosterFileInput");
        if (fInp) {
          fInp.onchange = async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (/\.(xlsx|xls)$/i.test(file.name)) {
              if (!window.XLSX) {
                const off = typeof navigator !== "undefined" && navigator.onLine === false;
                teamBannerMsg = off
                  ? "📴 Du er offline, og Excel-modulet (.xlsx) er ikke cachet i denne browser endnu. Gem deltagerlisten som .CSV (eller indsæt navnene direkte i tekstfeltet — det virker 100% offline)."
                  : "⚠️ Excel-modulet (SheetJS) kunne ikke indlæses — gem listen som .CSV eller indsæt navnene i tekstfeltet.";
                e.target.value = "";
                rerenderSelf();
                return;
              }
              const buf = await file.arrayBuffer();
              const wb = window.XLSX.read(buf, { type: "array" });
              csvPreviewRows = extractRosterFromMatrix(window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false }), { state, team: impTeam });
            } else {
              csvPreviewRows = extractRosterFromMatrix(parseDelimitedCsvMatrix(await file.text()), { state, team: impTeam });
            }
            rerenderSelf();
          };
        }
        const prevBtn = container.querySelector("#previewCsvPasteBtn");
        if (prevBtn) {
          prevBtn.onclick = () => {
            csvPreviewRows = extractRosterFromMatrix(parseDelimitedCsvMatrix(container.querySelector("#csvPasteArea").value), { state, team: impTeam });
            rerenderSelf();
          };
        }
        const confBtn = container.querySelector("#confirmCsvImportBtn");
        if (confBtn) {
          confBtn.onclick = () => {
            const targetCat = container.querySelector("#csvTargetCatSel")?.value || "";
            const targetSex = container.querySelector("#csvTargetSexSel")?.value || "Mand";
            const createdAthletes = [];
            for (const row of csvPreviewRows) {
              const existing = (state.athletes || []).find((a) => {
                if (row.ezejumpId && (a.profile?.externalIds?.ezejump || []).includes(row.ezejumpId)) return true;
                if (normName(a.profile?.name) !== normName(row.name)) return false;
                if (row.dob && a.profile?.dob && compareAthleteDobs(row.dob, a.profile.dob).status === "different") return false;
                return true;
              });
              if (existing) {
                const tags = new Set([...(existing.profile.tags || []), impTeam.tag]);
                existing.profile.tags = Array.from(tags);
                existing.profile.groupTag = existing.profile.tags.join(", ");
                existing.profile.disciplineId = impTeam.disciplineId;
                syncPlannedRoundsToAthlete(existing, impTeam, state.labSettings);
                existing.updatedAt = Date.now();
                createdAthletes.push(existing);
              } else {
                const newAth = {
                  id: uid("ath"),
                  updatedAt: Date.now(),
                  profile: {
                    name: row.name,
                    sex: row.sex || targetSex || "Mand",
                    dob: row.dob || "",
                    email: row.email || "",
                    disciplineId: impTeam.disciplineId,
                    category: row.category || targetCat,
                    groupTag: impTeam.tag,
                    tags: [impTeam.tag],
                    aliases: row.rawAlias ? [row.rawAlias] : [],
                    externalIds: { ...(row.ezejumpId ? { ezejump: [row.ezejumpId] } : {}), ...(row.speedlightId ? { speedlight: [row.speedlightId] } : {}) },
                    consentAccepted: false,
                    consentAcceptedAt: null,
                    archived: false
                  },
                  tests: []
                };
                syncPlannedRoundsToAthlete(newAth, impTeam, state.labSettings);
                state.athletes.push(newAth);
                createdAthletes.push(newAth);
              }
            }
            const cnt = csvPreviewRows.length;
            csvPreviewRows = [];
            importOpenForTeamId = null;
            teamBannerMsg = `✓ ${cnt} deltagere blev lagt ind på "${impTeam.name}".`;
            onMutate({ athletes: createdAthletes, syncMeta: true, rerender: true });
          };
        }
      }
    }
  }

  // ==================== TAB 2: MERGE ====================
  if (activeSubTab === "merge") {
    const mCatSel = container.querySelector("#mergeCatFilterSel");
    if (mCatSel) {
      mCatSel.onchange = (e) => {
        mergeCategoryFilter = e.target.value;
        selectedTeamForMerge = "__all__";
        manualKeepId = "";
        manualMergeId = "";
        mergeNoticeMsg = "";
        rerenderSelf();
      };
    }
    container.querySelector("#mergeTeamFilterSel").onchange = (e) => {
      selectedTeamForMerge = e.target.value;
      manualKeepId = "";
      manualMergeId = "";
      mergeNoticeMsg = "";
      rerenderSelf();
    };

    const togDismBtn = container.querySelector("#toggleDismissedMergesBtn");
    if (togDismBtn) {
      togDismBtn.onclick = () => {
        showDismissedMergeDrawer = !showDismissedMergeDrawer;
        rerenderSelf();
      };
    }
    const closeDismBtn = container.querySelector("#closeDismissedMergesDrawerBtn");
    if (closeDismBtn) {
      closeDismBtn.onclick = () => {
        showDismissedMergeDrawer = false;
        rerenderSelf();
      };
    }

    container.querySelectorAll(".dismiss-merge-pair-btn").forEach((btn) => {
      btn.onclick = () => {
        const pkey = btn.dataset.pkey;
        if (!pkey) return;
        state.labSettings.dismissedMergePairs = Array.from(new Set([
          ...(state.labSettings.dismissedMergePairs || []),
          pkey
        ]));
        mergeNoticeMsg = `🚫 Markerede "${btn.dataset.names || "parret"}" som forskellige personer — fjernet fra forslagslisten.`;
        onMutate({ syncMeta: true, rerender: true });
      };
    });

    const dismAllBtn = container.querySelector("#dismissAllVisibleMergesBtn");
    if (dismAllBtn) {
      dismAllBtn.onclick = () => {
        const keys = mergeSuggestions.map((s) => s.pairKey).filter(Boolean);
        if (!keys.length) return;
        state.labSettings.dismissedMergePairs = Array.from(new Set([
          ...(state.labSettings.dismissedMergePairs || []),
          ...keys
        ]));
        mergeNoticeMsg = `🚫 Skjulte ${keys.length} par fra forslagslisten (kan altid ses eller gendannes under "🙈 Skjulte / fredede").`;
        onMutate({ syncMeta: true, rerender: true });
      };
    }

    container.querySelectorAll(".restore-merge-pair-btn").forEach((btn) => {
      btn.onclick = () => {
        const pkey = btn.dataset.pkey;
        state.labSettings.dismissedMergePairs = (state.labSettings.dismissedMergePairs || []).filter((k) => k !== pkey);
        onMutate({ syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll(".merge-lock-person-btn").forEach((btn) => {
      btn.onclick = () => {
        const aid = btn.dataset.lockath;
        if (!aid) return;
        const athName = (state.athletes || []).find((a) => a.id === aid)?.profile?.name || "Personen";
        state.labSettings.doNotMergeIds = Array.from(new Set([
          ...(state.labSettings.doNotMergeIds || []),
          String(aid)
        ]));
        mergeNoticeMsg = `🔒 "${athName}" er nu fredet og dukker ikke længere op i automatiske flet-forslag.`;
        onMutate({ syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll(".unlock-merge-person-btn").forEach((btn) => {
      btn.onclick = () => {
        const aid = String(btn.dataset.unlockath || "");
        state.labSettings.doNotMergeIds = (state.labSettings.doNotMergeIds || []).filter((id) => String(id) !== aid);
        onMutate({ syncMeta: true, rerender: true });
      };
    });
    container.querySelectorAll(".swap-merge-dir-btn").forEach((btn) => {
      btn.onclick = () => {
        const pk = btn.dataset.pkey;
        if (swappedPairs.has(pk)) swappedPairs.delete(pk);
        else swappedPairs.add(pk);
        rerenderSelf();
      };
    });
    container.querySelectorAll(".exec-sug-merge-btn").forEach((btn) => {
      btn.onclick = () => {
        const keepId = btn.dataset.keepid;
        const mergeId = btn.dataset.mergeid;
        const kName = (state.athletes || []).find((a) => a.id === keepId)?.profile?.name || "";
        const mName = (state.athletes || []).find((a) => a.id === mergeId)?.profile?.name || "";
        if (onMergeAthletes) {
          mergeNoticeMsg = `✓ Flettede "${mName}" ind i "${kName}".`;
          onMergeAthletes(keepId, mergeId);
        }
      };
    });
    if (!mergeOutsideClickBound && typeof document !== "undefined") {
      mergeOutsideClickBound = true;
      document.addEventListener("pointerdown", (e) => {
        if (!e.target?.closest?.(".manual-merge-combo")) {
          manualOpenPicker = "";
          document.querySelectorAll(".manual-merge-dd-menu:not(.hidden)").forEach((el) => el.classList.add("hidden"));
        }
      });
    }

    const getRecencyMs = (a) => {
      let best = Number(a?.updatedAt) || 0;
      for (const t of a?.tests || []) {
        const tu = Number(t?.updatedAt) || 0;
        if (tu > best) best = tu;
        if (t?.date) {
          const dm = Date.parse(t.date);
          if (Number.isFinite(dm) && dm > best) best = dm;
        }
      }
      return best;
    };

    const populateMiniMergeMenu = (role, rawQuery = "") => {
      const menuEl = container.querySelector(`.manual-merge-dd-menu[data-mmenu="${role}"]`);
      if (!menuEl) return;
      const q = String(rawQuery || "").trim().toLowerCase();
      const excludeId = role === "merge" ? manualKeepId : "";
      const basePool = mergePool.filter((a) => a.id !== excludeId);

      let matches = [];
      if (!q) {
        matches = [...basePool].sort((a, b) => {
          const diff = getRecencyMs(b) - getRecencyMs(a);
          if (diff !== 0) return diff;
          return String(a.profile?.name || "").localeCompare(String(b.profile?.name || ""), "da");
        });
      } else {
        const toks = q.split(/\s+/).filter(Boolean);
        matches = basePool
          .filter((a) => {
            const hay = `${a.profile?.name || ""} ${a.profile?.groupTag || ""} ${a.profile?.dob || ""}`.toLowerCase();
            return toks.every((t) => hay.includes(t));
          })
          .sort((a, b) => {
            const aSt = String(a.profile?.name || "").toLowerCase().startsWith(q) ? 1 : 0;
            const bSt = String(b.profile?.name || "").toLowerCase().startsWith(q) ? 1 : 0;
            if (bSt !== aSt) return bSt - aSt;
            return String(a.profile?.name || "").localeCompare(String(b.profile?.name || ""), "da");
          });
      }

      const cap = q ? 45 : 30;
      const shown = matches.slice(0, cap);
      let html = "";
      if (!q && shown.length > 0) {
        html += `<div class="help-text" style="padding:5px 10px;font-size:10.5px;font-weight:700;text-transform:uppercase;background:#f8fafc;border-bottom:1px solid #e2e8f0;color:#64748b;">Seneste ${shown.length}${basePool.length > shown.length ? ` af ${basePool.length} — skriv for at søge` : ""}</div>`;
      }
      html += shown.map((a) => `
        <button type="button" class="athlete-dd-option" data-mpickrole="${role}" data-mpickid="${esc(a.id)}">
          <span><strong>${esc(a.profile?.name)}</strong>${a.profile?.dob ? ` <span class="help-text">· 🎂 ${esc(a.profile.dob)}</span>` : ""}</span>
          <span class="help-text" style="font-size:11px;">${esc(a.profile?.groupTag || "Intet hold")} (${(a.tests || []).length})</span>
        </button>
      `).join("");

      if (matches.length > cap) {
        html += `<div class="help-text" style="padding:6px 10px;font-size:11px;border-top:1px dashed #e2e8f0;">Viser ${cap} af ${matches.length} — skriv mere i feltet for at indsnævre...</div>`;
      }
      menuEl.innerHTML = html || `<div class="help-text" style="padding:8px 10px;">Ingen matchende udøvere i puljen.</div>`;
      menuEl.classList.remove("hidden");
      manualOpenPicker = role;

      menuEl.querySelectorAll("[data-mpickid]").forEach((opt) => {
        opt.onclick = () => {
          const pickedId = opt.dataset.mpickid;
          if (role === "keep") {
            manualKeepId = pickedId;
            manualKeepQuery = "";
            if (manualMergeId === manualKeepId) manualMergeId = "";
          } else {
            manualMergeId = pickedId;
            manualMergeQuery = "";
          }
          manualOpenPicker = "";
          rerenderSelf();
        };
      });
    };

    container.querySelectorAll(".clear-manual-merge-pick-btn").forEach((btn) => {
      btn.onclick = () => {
        const role = btn.dataset.mrole;
        if (role === "keep") {
          manualKeepId = "";
          manualKeepQuery = "";
        } else {
          manualMergeId = "";
          manualMergeQuery = "";
        }
        manualOpenPicker = role;
        rerenderSelf();
        const inpEl = container.querySelector(role === "keep" ? "#manualKeepSearchInp" : "#manualMergeSearchInp");
        if (inpEl) inpEl.focus();
      };
    });

    container.querySelectorAll(".manual-merge-search-inp").forEach((inp) => {
      const role = inp.dataset.mrole;
      inp.onfocus = () => {
        container.querySelectorAll(".manual-merge-dd-menu").forEach((m) => {
          if (m.dataset.mmenu !== role) m.classList.add("hidden");
        });
        populateMiniMergeMenu(role, inp.value);
      };
      inp.oninput = () => {
        if (role === "keep") manualKeepQuery = inp.value;
        else manualMergeQuery = inp.value;
        populateMiniMergeMenu(role, inp.value);
      };
      if (manualOpenPicker === role) {
        populateMiniMergeMenu(role, inp.value);
      }
    });

    container.querySelectorAll(".manual-merge-dd-toggle").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const role = btn.dataset.mrole;
        const menuEl = container.querySelector(`.manual-merge-dd-menu[data-mmenu="${role}"]`);
        const inpEl = container.querySelector(role === "keep" ? "#manualKeepSearchInp" : "#manualMergeSearchInp");
        if (!menuEl || menuEl.classList.contains("hidden")) {
          if (inpEl) inpEl.focus();
          populateMiniMergeMenu(role, inpEl?.value || "");
        } else {
          menuEl.classList.add("hidden");
          manualOpenPicker = "";
        }
      };
    });

    container.querySelector("#execManualMergeBtn").onclick = () => {
      if (!manualKeepId || !manualMergeId || manualKeepId === manualMergeId) return;
      const kName = (state.athletes || []).find((a) => a.id === manualKeepId)?.profile?.name || "";
      const mName = (state.athletes || []).find((a) => a.id === manualMergeId)?.profile?.name || "";
      const kId = manualKeepId, mId = manualMergeId;
      manualMergeId = "";
      if (onMergeAthletes) {
        mergeNoticeMsg = `✓ Flettede "${mName}" ind i "${kName}".`;
        onMergeAthletes(kId, mId);
      }
    };
  }

  // ==================== TAB 3: DISCIPLINES (100% UNLOCKED!) ====================
  if (activeSubTab === "disciplines") {
    container.querySelector("#toggleNewDiscFormBtn").onclick = () => {
      showNewDisciplineForm = !showNewDisciplineForm;
      rerenderSelf();
    };
    const cancelNd = container.querySelector("#cancelNewDiscBtn");
    if (cancelNd) cancelNd.onclick = () => { showNewDisciplineForm = false; rerenderSelf(); };
    const saveNd = container.querySelector("#saveNewDiscBtn");
    if (saveNd) {
      saveNd.onclick = () => {
        const nameInp = container.querySelector("#newDiscNameInp");
        const emojiInp = container.querySelector("#newDiscEmojiInp");
        const name = (nameInp?.value || "").trim();
        if (!name) { if (nameInp) nameInp.focus(); return; }
        const emoji = (emojiInp?.value || "🏅").trim() || "🏅";
        state.labSettings.disciplines.push({ id: uid("disc"), name, emoji, colorClass: "disc-test_traening", defaultModules: [] });
        showNewDisciplineForm = false;
        onMutate({ syncMeta: true, rerender: true });
      };
    }

    container.querySelectorAll(".start-disc-edit-btn").forEach((btn) => {
      btn.onclick = () => { editingDisciplineId = btn.dataset.discid; confirmingDeleteDiscId = null; rerenderSelf(); };
    });
    container.querySelectorAll(".cancel-disc-edit-btn").forEach((btn) => {
      btn.onclick = () => { editingDisciplineId = null; rerenderSelf(); };
    });
    container.querySelectorAll(".save-disc-edit-btn").forEach((btn) => {
      btn.onclick = () => {
        const d = state.labSettings.disciplines.find((x) => x.id === btn.dataset.discid);
        if (!d) return;
        const card = btn.closest(".card-header");
        const nextEmoji = (card.querySelector(".edit-disc-emoji")?.value || "🏅").trim() || "🏅";
        const nextName = (card.querySelector(".edit-disc-name")?.value || "").trim();
        if (!nextName) return;
        d.emoji = nextEmoji;
        d.name = nextName;
        editingDisciplineId = null;
        onMutate({ syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll(".ask-disc-del-btn").forEach((btn) => {
      btn.onclick = () => { confirmingDeleteDiscId = btn.dataset.discid; editingDisciplineId = null; rerenderSelf(); };
    });
    container.querySelectorAll(".cancel-disc-del-btn").forEach((btn) => {
      btn.onclick = () => { confirmingDeleteDiscId = null; rerenderSelf(); };
    });
    container.querySelectorAll(".confirm-disc-del-btn").forEach((btn) => {
      btn.onclick = () => {
        const delId = String(btn.dataset.discid || "");
        if (delId) {
          state.deletedIds = state.deletedIds || {};
          state.deletedIds.disciplines = Array.from(new Set([...(state.deletedIds.disciplines || []), delId]));
        }
        state.labSettings.disciplines = state.labSettings.disciplines.filter((x) => x.id !== delId);
        confirmingDeleteDiscId = null;
        onMutate({ syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll("[data-discdnd]").forEach((listEl) => {
      const discId = listEl.dataset.discdnd;
      attachDragSort({
        container: listEl,
        itemSelector: ".disc-ordered-row",
        handleSelector: ".drag-grip",
        idAttr: "data-dndid",
        horizontal: false,
        onReorder: (newOrderIds) => {
          const d = state.labSettings.disciplines.find((x) => x.id === discId);
          if (!d) return;
          d.defaultModules = newOrderIds;
          onMutate({ syncMeta: true, rerender: true });
        }
      });
    });

    container.querySelectorAll(".tog-disc-ipad-btn").forEach((btn) => {
      btn.onclick = () => {
        const d = state.labSettings.disciplines.find((x) => x.id === btn.dataset.discid);
        if (!d) return;
        const mid = btn.dataset.modid;
        if (!Array.isArray(d.defaultIpadModules)) {
          d.defaultIpadModules = (d.defaultModules || []).filter((id) => isDefaultFloorIpadModule(id, state.labSettings));
        }
        if (d.defaultIpadModules.includes(mid)) {
          d.defaultIpadModules = d.defaultIpadModules.filter((x) => x !== mid);
        } else {
          d.defaultIpadModules.push(mid);
        }
        onMutate({ syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll(".rem-disc-mod-btn").forEach((btn) => {
      btn.onclick = () => {
        const d = state.labSettings.disciplines.find((x) => x.id === btn.dataset.discid);
        if (!d) return;
        d.defaultModules = (d.defaultModules || []).filter((x) => x !== btn.dataset.modid);
        if (Array.isArray(d.defaultIpadModules)) {
          d.defaultIpadModules = d.defaultIpadModules.filter((x) => x !== btn.dataset.modid);
        }
        onMutate({ syncMeta: true, rerender: true });
      };
    });

    container.querySelectorAll(".add-disc-mod-sel").forEach((sel) => {
      sel.onchange = () => {
        const pick = sel.value;
        if (!pick) return;
        const d = state.labSettings.disciplines.find((x) => x.id === sel.dataset.discid);
        if (!d) return;
        d.defaultModules = Array.isArray(d.defaultModules) ? d.defaultModules : [];
        if (!d.defaultModules.includes(pick)) d.defaultModules.push(pick);
        if (Array.isArray(d.defaultIpadModules) && isDefaultFloorIpadModule(pick, state.labSettings) && !d.defaultIpadModules.includes(pick)) {
          d.defaultIpadModules.push(pick);
        }
        onMutate({ syncMeta: true, rerender: true });
      };
    });
  }

  restorePendingFocus(container);
}