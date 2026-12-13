// js/views/users-view.js — Udøveroversigt v16:
// - Filter på Hold, Kategori (fx Højskoleelev / Efterskoleelev), Køn & Søg
// - Rigtige Hold/Tag-chips med × og "+ Hold ▾" popover-vælger (aldrig afskårne tekstbokse!)
// - Fungerende "← Tilbage til Hold"-knap + genvej til at importere deltagere på holdet
import { DEFAULT_CATEGORIES, DEFAULT_TEAM_CATEGORIES, getEffectiveTeamCategory, parseAthleteTags, syncTeamPlannedRoundsForAllTags } from "../storage.js?v=46";
import { captureCurrentFocusBeforeRender, restorePendingFocus } from "../focus-guard.js?v=46";

let showArchivedMode = false;
let userSearch = "";
let userTeamCategoryFilter = "";
let userGroupFilter = "";
let userCategoryFilter = "";
let userSexFilter = "";
let openDropdownAthId = null;
let openTagPopoverAthId = null;
let pendingBulkSex = null;
let openedFromTeamsHub = false;
let userRenderLimit = 120;

let outsideUsersClickBound = false;

export function setUsersViewTeamFilter(teamTag, fromTeams = false) {
  showArchivedMode = false;
  userSearch = "";
  userTeamCategoryFilter = "";
  userCategoryFilter = "";
  userSexFilter = "";
  userGroupFilter = String(teamTag || "").trim();
  openedFromTeamsHub = Boolean(fromTeams);
  pendingBulkSex = null;
  openDropdownAthId = null;
  openTagPopoverAthId = null;
  userRenderLimit = 120;
}

export function clearUsersFromTeamsFlag() {
  openedFromTeamsHub = false;
}

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function renderUsersView({
  container,
  state,
  onSelectAthleteTest,
  onOpenEditAthleteModal,
  onCreateTestForAthlete,
  onDeleteAthlete,
  onBackToTeams,
  onJumpToTeamRosterImport,
  onMutate,
  onClosePage
}) {
  if (!container) return;
  captureCurrentFocusBeforeRender(container);

  if (!outsideUsersClickBound && typeof document !== "undefined") {
    outsideUsersClickBound = true;
    document.addEventListener("pointerdown", (e) => {
      if (openTagPopoverAthId && !e.target?.closest?.(".user-tags-editor-wrap")) {
        openTagPopoverAthId = null;
        document.querySelectorAll(".user-tag-popover").forEach((el) => el.classList.add("hidden"));
      }
      if (openDropdownAthId && !e.target?.closest?.(".user-tests-dd-wrap")) {
        openDropdownAthId = null;
        document.querySelectorAll(".user-tests-dd-menu").forEach((el) => el.classList.add("hidden"));
      }
    });
  }

  const allAthletes = (state.athletes || []).filter((a) => {
    if (!state.labSettings?.showExamples && a.profile?.category === "Eksempel") return false;
    return true;
  });

  const activeCount = allAthletes.filter((a) => !a.profile?.archived).length;
  const archivedCount = allAthletes.filter((a) => Boolean(a.profile?.archived)).length;

  const teams = state.labSettings?.teams || [];
  const teamCategories = Array.from(new Set([
    ...DEFAULT_TEAM_CATEGORIES,
    ...(state.labSettings?.knownTeamCategories || []),
    ...teams.map((t) => getEffectiveTeamCategory(t)).filter(Boolean)
  ]));
  const teamsForDropdown = userTeamCategoryFilter
    ? teams.filter((tm) => {
        const ec = getEffectiveTeamCategory(tm);
        return userTeamCategoryFilter === "__none__" ? !ec : ec === userTeamCategoryFilter;
      })
    : teams;
  const allTeamAndGroupTags = Array.from(new Set([
    ...teamsForDropdown.map((tm) => (tm.tag || tm.name || "").trim()),
    ...(!userTeamCategoryFilter ? (state.labSettings?.knownGroups || []).map((g) => String(g || "").trim()) : [])
  ])).filter(Boolean);
  if (userGroupFilter && userTeamCategoryFilter && !allTeamAndGroupTags.some((g) => g.toLowerCase() === userGroupFilter.toLowerCase())) {
    userGroupFilter = "";
  }

  // If userGroupFilter matches a known tag case-insensitively, normalize it so <select> highlights properly
  if (userGroupFilter) {
    const matchCanonical = allTeamAndGroupTags.find((g) => g.toLowerCase() === userGroupFilter.toLowerCase());
    if (matchCanonical) userGroupFilter = matchCanonical;
  }

  const categories = (state.labSettings?.knownCategories || DEFAULT_CATEGORIES).filter(
    (c) => state.labSettings?.showExamples !== false || c !== "Eksempel"
  );

  const allowedTagsSetForTeamCat = userTeamCategoryFilter
    ? new Set(teamsForDropdown.map((tm) => (tm.tag || tm.name || "").trim().toLowerCase()).filter(Boolean))
    : null;

  const filtered = allAthletes.filter((a) => {
    if (Boolean(a.profile?.archived) !== showArchivedMode) return false;
    if (allowedTagsSetForTeamCat) {
      const aTagsLow = (a.profile?.tags || []).map((t) => String(t).toLowerCase());
      if (!aTagsLow.some((t) => allowedTagsSetForTeamCat.has(t))) return false;
    }
    if (userGroupFilter) {
      const gf = userGroupFilter.toLowerCase();
      const hasTag = (a.profile?.tags || []).some((t) => String(t).toLowerCase() === gf);
      if (!hasTag) return false;
    }
    if (userCategoryFilter) {
      if (userCategoryFilter === "__none__") {
        if (a.profile?.category) return false;
      } else if ((a.profile?.category || "") !== userCategoryFilter) {
        return false;
      }
    }
    if (userSexFilter && a.profile?.sex !== userSexFilter) return false;
    if (userSearch && !`${a.profile?.name} ${a.profile?.groupTag} ${a.profile?.category}`.toLowerCase().includes(userSearch.toLowerCase())) return false;
    return true;
  });

  const matchedTeamObj = userGroupFilter
    ? teams.find((tm) => (tm.tag || tm.name || "").toLowerCase() === userGroupFilter.toLowerCase())
    : null;

  const rerenderSelf = () => renderUsersView({
    container,
    state,
    onSelectAthleteTest,
    onOpenEditAthleteModal,
    onCreateTestForAthlete,
    onDeleteAthlete,
    onBackToTeams,
    onJumpToTeamRosterImport,
    onMutate,
    onClosePage
  });

  container.innerHTML = `
    <div class="sticky-hub-deck">
      <div class="hub-filter-bar-card">
        <div class="hub-filter-row">
          ${(openedFromTeamsHub || userGroupFilter) ? `
            <button type="button" id="uvBackToTeamsBtn" class="btn btn-secondary btn-xs" style="font-weight:800;border-color:#93c5fd;background:#eff6ff;color:#0f5c8a;">
              ← Tilbage til Hold
            </button>
          ` : ""}

          <div class="archive-mode-switch">
            <button type="button" class="archive-mode-btn ${!showArchivedMode ? "active" : ""}" id="uvActiveTabBtn">Aktive (${activeCount})</button>
            <button type="button" class="archive-mode-btn ${showArchivedMode ? "active" : ""}" id="uvArchTabBtn">📦 Arkiv (${archivedCount})</button>
          </div>

          <input id="uvSearchInp" type="search" class="text-input hub-search-inp" placeholder="Søg navn eller hold..." value="${esc(userSearch)}" />

          <select id="uvTeamCatSel" class="select-input hub-sel-xs" style="${userTeamCategoryFilter ? "font-weight:800;border-color:#0284c7;background:#f0f9ff;" : ""}" title="Filtrér på holdets kategori (VIH, VIES, Gymnasium, Ekstern)">
            <option value="">🏫 Holdkategori</option>
            ${teamCategories.map((c) => `<option value="${esc(c)}" ${userTeamCategoryFilter === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            <option value="__none__" ${userTeamCategoryFilter === "__none__" ? "selected" : ""}>Uden holdkategori</option>
          </select>

          <select id="uvGroupSel" class="select-input hub-sel-sm" style="${userGroupFilter ? "font-weight:800;border-color:#0284c7;background:#f0f9ff;" : ""}">
            <option value="">🏟️ Alle hold / tags</option>
            ${allTeamAndGroupTags.map((g) => `<option value="${esc(g)}" ${userGroupFilter === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
          </select>

          <select id="uvCatFilterSel" class="select-input hub-sel-sm" style="${userCategoryFilter ? "font-weight:800;border-color:#0284c7;background:#f0f9ff;" : ""}">
            <option value="">🎓 Alle kategorier</option>
            ${categories.map((c) => `<option value="${esc(c)}" ${userCategoryFilter === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            <option value="__none__" ${userCategoryFilter === "__none__" ? "selected" : ""}>Uden kategori</option>
          </select>

          <select id="uvSexFilterSel" class="select-input hub-sel-xs">
            <option value="">Alle køn</option>
            <option value="Mand" ${userSexFilter === "Mand" ? "selected" : ""}>♂ Mænd</option>
            <option value="Kvinde" ${userSexFilter === "Kvinde" ? "selected" : ""}>♀ Kvinder</option>
          </select>

          ${filtered.length > 0 ? `
            <div class="bulk-sex-bar">
              ${pendingBulkSex ? `
                <span style="font-size:11.5px;font-weight:800;color:#0f1d2d;">Sæt alle ${filtered.length} viste til ${pendingBulkSex === "Mand" ? "♂ Mand" : "♀ Kvinde"}?</span>
                <button type="button" id="uvConfirmBulkSexBtn" class="btn btn-primary btn-xs">Ja</button>
                <button type="button" id="uvCancelBulkSexBtn" class="btn btn-ghost btn-xs">Nej</button>
              ` : `
                <span style="font-size:11px;font-weight:700;color:#64748b;">Sæt viste (${filtered.length}):</span>
                <button type="button" class="sex-toggle-pill is-male" id="uvBulkSetMaleBtn" title="Sæt køn til Mand på alle ${filtered.length} viste udøvere">♂ M</button>
                <button type="button" class="sex-toggle-pill is-female" id="uvBulkSetFemaleBtn" title="Sæt køn til Kvinde på alle ${filtered.length} viste udøvere">♀ K</button>
              `}
            </div>
          ` : ""}

          <label class="hub-arch-chk" title="Skjul eksempeludøvere i hele appen (Udøvere, Hold &amp; Analyse)">
            <input type="checkbox" id="uvHideExamplesChk" ${state.labSettings?.showExamples === false ? "checked" : ""} />
            <span>Skjul eksempler</span>
          </label>

          <div class="hub-filter-right">
            ${matchedTeamObj ? `
              <button type="button" id="uvImportToFilteredTeamBtn" class="btn btn-primary btn-xs" title="Importér nye personer ind på ${esc(matchedTeamObj.name)}">
                👥+ Importér personer til holdet
              </button>
            ` : ""}
            <button type="button" id="uvCloseBtn" class="btn btn-ghost btn-xs hub-close-x">✕</button>
          </div>
        </div>
      </div>
    </div>

    <div style="display:flex;flex-direction:column;gap:7px;" class="mt-8">
      ${filtered.slice(0, userRenderLimit).map((ath) => {
        const tests = ath.tests || [];
        const isOpen = openDropdownAthId === ath.id;
        const isTagPopOpen = openTagPopoverAthId === ath.id;
        const isFemale = ath.profile?.sex === "Kvinde";
        const ezeIds = ath.profile?.externalIds?.ezejump || [];
        const spdIds = ath.profile?.externalIds?.speedlight || [];
        const athTags = parseAthleteTags(ath.profile);

        return `
          <div class="user-list-item user-list-item-slim ${ath.id === state.activeAthleteId ? "active-user" : ""} ${ath.profile?.archived ? "is-archived-row" : ""}">
            <div class="user-row-mainline">
              <button type="button" class="user-name-link" data-pickath="${esc(ath.id)}">
                ${esc(ath.profile?.name || "Udøver")}
              </button>

              <button
                type="button"
                class="sex-toggle-pill ${isFemale ? "is-female" : "is-male"}"
                data-togsexath="${esc(ath.id)}"
                title="Klik for at skifte køn mellem ♂ Mand og ♀ Kvinde"
              >
                ${isFemale ? "♀ K" : "♂ M"}
              </button>

              ${ezeIds.length ? `<span class="badge badge-success" style="font-size:10px;" title="Koblet til EzeJump ID (${esc(ezeIds.join(", "))})">🔗 EzeJump</span>` : ""}
              ${spdIds.length ? `<span class="badge badge-neutral" style="font-size:10px;border:1px solid #93c5fd;background:#eff6ff;color:#1e40af;" title="Koblet til Swift Speedlight ID (${esc(spdIds.join(", "))})">🔗 Speedlight</span>` : ""}

              <select class="inline-cat-select" data-catath="${esc(ath.id)}" data-uid="${esc(ath.id)}">
                <option value="">Ingen kategori</option>
                ${(state.labSettings?.knownCategories || DEFAULT_CATEGORIES).map((c) => `<option value="${esc(c)}" ${ath.profile?.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
              </select>

              <!-- Crisp Interactive Hold / Tag Chips + Popover Picker (never truncates!) -->
              <div class="user-tags-editor-wrap">
                ${athTags.map((tg) => `
                  <span class="user-tag-chip">
                    <span>${esc(tg)}</span>
                    <button type="button" class="user-tag-chip-del" data-remtagath="${esc(ath.id)}" data-tagval="${esc(tg)}" title="Fjern fra '${esc(tg)}'">×</button>
                  </span>
                `).join("")}

                <button type="button" class="user-add-tag-btn ${isTagPopOpen ? "is-open" : ""}" data-open-tagpop="${esc(ath.id)}">
                  + Hold ▾
                </button>

                ${isTagPopOpen ? `
                  <div class="user-tag-popover">
                    <div style="font-size:10.5px;font-weight:800;color:#64748b;text-transform:uppercase;padding:2px 6px 4px;">Tilknyt hold / tags:</div>
                    <div class="user-tag-pop-list">
                      ${allTeamAndGroupTags.length ? allTeamAndGroupTags.map((gName) => {
                        const hasIt = athTags.some((t) => t.toLowerCase() === gName.toLowerCase());
                        return `
                          <button type="button" class="user-tag-pop-opt ${hasIt ? "is-selected" : ""}" data-togtagath="${esc(ath.id)}" data-tagval="${esc(gName)}">
                            <span>🏟️ ${esc(gName)}</span>
                            <span>${hasIt ? "✓" : "+"}</span>
                          </button>
                        `;
                      }).join("") : `<div class="help-text" style="padding:4px 6px;">Ingen hold oprettet endnu.</div>`}
                    </div>
                    <div style="border-top:1px dashed #cbd5e1;margin-top:5px;padding-top:6px;display:flex;gap:5px;">
                      <input type="text" class="compact-input new-custom-tag-inp" data-newtaginp="${esc(ath.id)}" style="flex:1;height:27px;font-size:11.5px;" placeholder="+ Nyt tag / hold..." autocomplete="off" />
                      <button type="button" class="btn btn-primary btn-xs save-custom-tag-btn" data-athid="${esc(ath.id)}">Tilføj</button>
                    </div>
                  </div>
                ` : ""}
              </div>
            </div>

            <div class="user-row-actions">
              <div class="user-tests-dd-wrap">
                <button type="button" class="user-tests-count-btn ${isOpen ? "is-open" : ""}" data-ddath="${esc(ath.id)}">
                  <span>${tests.length} test${tests.length === 1 ? "" : "s"}</span>
                  <span class="dd-caret">▾</span>
                </button>
                ${isOpen ? `
                  <div class="user-tests-dd-menu">
                    ${tests.map((t) => `
                      <button type="button" class="user-tests-dd-item" data-jump-ath="${esc(ath.id)}" data-jump-tst="${esc(t.id)}">
                        <span>${esc(t.name)}</span>
                        <span class="utd-date">${esc(t.roundLabel || t.date || "")}</span>
                      </button>
                    `).join("")}
                    <button type="button" class="user-tests-dd-item user-tests-dd-new" data-newtst-ath="${esc(ath.id)}">
                      <span>+ Opret ny testrunde</span>
                    </button>
                  </div>
                ` : ""}
              </div>

              <button type="button" class="btn btn-secondary btn-xs" data-sheet-ath="${esc(ath.id)}" title="Åbn samlet feedbackark">📄 Ark</button>
              <button type="button" class="btn btn-ghost btn-xs" data-edit-ath="${esc(ath.id)}" title="Redigér profil">✎</button>
              <button type="button" class="btn btn-ghost btn-xs" data-arch-ath="${esc(ath.id)}" title="${ath.profile?.archived ? "Gendan fra arkiv" : "Sæt i arkiv"}">📦</button>
              <button type="button" class="btn btn-danger btn-xs" data-del-ath="${esc(ath.id)}" title="Flyt til papirkurv">🗑</button>
            </div>
          </div>
        `;
      }).join("") || `
        <div class="card">
          <div class="card-body flex-between">
            <span class="help-text">Ingen udøvere matcher de valgte filtre${matchedTeamObj ? ` på "${esc(matchedTeamObj.name)}"` : ""}.</span>
            ${matchedTeamObj ? `
              <button type="button" id="uvEmptyImportTeamBtn" class="btn btn-primary btn-sm">👥+ Importér personer til ${esc(matchedTeamObj.name)}</button>
            ` : ""}
          </div>
        </div>
      `}
      ${filtered.length > userRenderLimit ? `
        <div class="card" style="background:#f8fafc;border-style:dashed;">
          <div class="card-body flex-between" style="padding:10px 14px;">
            <span class="help-text">Viser <strong>${userRenderLimit}</strong> ud af <strong>${filtered.length}</strong> udøvere (filtrér eller søg ovenfor for straks at finde en bestemt person).</span>
            <div class="btn-group">
              <button type="button" id="uvShowMoreUsersBtn" class="btn btn-secondary btn-sm">+ Vis 150 flere</button>
              <button type="button" id="uvShowAllUsersBtn" class="btn btn-ghost btn-sm">Vis alle (${filtered.length})</button>
            </div>
          </div>
        </div>
      ` : ""}
    </div>
  `;

  container.querySelector("#uvActiveTabBtn").onclick = () => { showArchivedMode = false; pendingBulkSex = null; rerenderSelf(); };
  container.querySelector("#uvArchTabBtn").onclick = () => { showArchivedMode = true; pendingBulkSex = null; rerenderSelf(); };
  container.querySelector("#uvSearchInp").oninput = (e) => { userSearch = e.target.value; userRenderLimit = 120; pendingBulkSex = null; rerenderSelf(); };
  const moreBtn = container.querySelector("#uvShowMoreUsersBtn");
  if (moreBtn) moreBtn.onclick = () => { userRenderLimit += 150; rerenderSelf(); };
  const allBtn = container.querySelector("#uvShowAllUsersBtn");
  if (allBtn) allBtn.onclick = () => { userRenderLimit = filtered.length + 100; rerenderSelf(); };

  const b2t = container.querySelector("#uvBackToTeamsBtn");
  if (b2t) {
    b2t.onclick = () => {
      openedFromTeamsHub = false;
      userGroupFilter = "";
      if (onBackToTeams) onBackToTeams();
    };
  }

  const impTeamBtn = container.querySelector("#uvImportToFilteredTeamBtn");
  if (impTeamBtn && matchedTeamObj) {
    impTeamBtn.onclick = () => onJumpToTeamRosterImport && onJumpToTeamRosterImport(matchedTeamObj.id);
  }
  const empImpBtn = container.querySelector("#uvEmptyImportTeamBtn");
  if (empImpBtn && matchedTeamObj) {
    empImpBtn.onclick = () => onJumpToTeamRosterImport && onJumpToTeamRosterImport(matchedTeamObj.id);
  }

  const uvTcSel = container.querySelector("#uvTeamCatSel");
  if (uvTcSel) {
    uvTcSel.onchange = (e) => {
      userTeamCategoryFilter = e.target.value;
      pendingBulkSex = null;
      rerenderSelf();
    };
  }
  container.querySelector("#uvGroupSel").onchange = (e) => {
    userGroupFilter = e.target.value;
    if (!userGroupFilter) openedFromTeamsHub = false;
    pendingBulkSex = null;
    rerenderSelf();
  };
  container.querySelector("#uvCatFilterSel").onchange = (e) => {
    userCategoryFilter = e.target.value;
    pendingBulkSex = null;
    rerenderSelf();
  };
  container.querySelector("#uvSexFilterSel").onchange = (e) => { userSexFilter = e.target.value; pendingBulkSex = null; rerenderSelf(); };
  const hideExChk = container.querySelector("#uvHideExamplesChk");
  if (hideExChk) {
    hideExChk.onchange = (e) => {
      state.labSettings.showExamples = !e.target.checked;
      onMutate && onMutate({ syncMeta: true, rerender: true });
    };
  }
  container.querySelector("#uvCloseBtn").onclick = () => onClosePage && onClosePage();

  // 1-click toggle sex on individual row
  container.querySelectorAll("[data-togsexath]").forEach((btn) => {
    btn.onclick = () => {
      const ath = (state.athletes || []).find((a) => a.id === btn.dataset.togsexath);
      if (!ath) return;
      ath.profile.sex = ath.profile.sex === "Kvinde" ? "Mand" : "Kvinde";
      ath.updatedAt = Date.now();
      onMutate({ athlete: ath, rerender: true });
    };
  });

  // Bulk set sex
  const bulkM = container.querySelector("#uvBulkSetMaleBtn");
  if (bulkM) bulkM.onclick = () => { pendingBulkSex = "Mand"; rerenderSelf(); };
  const bulkF = container.querySelector("#uvBulkSetFemaleBtn");
  if (bulkF) bulkF.onclick = () => { pendingBulkSex = "Kvinde"; rerenderSelf(); };
  const cancelBulk = container.querySelector("#uvCancelBulkSexBtn");
  if (cancelBulk) cancelBulk.onclick = () => { pendingBulkSex = null; rerenderSelf(); };
  const confirmBulk = container.querySelector("#uvConfirmBulkSexBtn");
  if (confirmBulk) {
    confirmBulk.onclick = () => {
      const targetSex = pendingBulkSex;
      pendingBulkSex = null;
      if (!targetSex) return;
      const touched = [];
      for (const ath of filtered) {
        if (ath.profile.sex !== targetSex) {
          ath.profile.sex = targetSex;
          ath.updatedAt = Date.now();
          touched.push(ath);
        }
      }
      onMutate({ athletes: touched, rerender: true });
    };
  }

  // Interactive Hold / Tag Chips & Popover wiring!
  const updateAthleteTags = (ath, nextTagsArray) => {
    const clean = Array.from(new Set(nextTagsArray.map((t) => String(t || "").trim()).filter(Boolean)));
    ath.profile.tags = clean;
    ath.profile.groupTag = clean.join(", ");
    // Sync disciplineId & inherit any plannedRounds on teams matching the athlete's tags!
    const firstTm = teams.find((tm) => clean.some((t) => t.toLowerCase() === (tm.tag || tm.name || "").toLowerCase()));
    if (firstTm?.disciplineId) ath.profile.disciplineId = firstTm.disciplineId;
    syncTeamPlannedRoundsForAllTags(ath, state.labSettings);
    ath.updatedAt = Date.now();
    onMutate({ athlete: ath, rerender: true });
  };

  container.querySelectorAll("[data-remtagath]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const ath = (state.athletes || []).find((a) => a.id === btn.dataset.remtagath);
      if (!ath) return;
      const rmVal = btn.dataset.tagval.toLowerCase();
      const next = parseAthleteTags(ath.profile).filter((t) => t.toLowerCase() !== rmVal);
      updateAthleteTags(ath, next);
    };
  });

  container.querySelectorAll("[data-open-tagpop]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const aid = btn.dataset.openTagpop;
      openTagPopoverAthId = openTagPopoverAthId === aid ? null : aid;
      openDropdownAthId = null;
      rerenderSelf();
      if (openTagPopoverAthId) {
        const inp = container.querySelector(`[data-newtaginp="${openTagPopoverAthId}"]`);
        if (inp) setTimeout(() => inp.focus(), 10);
      }
    };
  });

  container.querySelectorAll("[data-togtagath]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const ath = (state.athletes || []).find((a) => a.id === btn.dataset.togtagath);
      if (!ath) return;
      const tVal = btn.dataset.tagval;
      const cur = parseAthleteTags(ath.profile);
      const exists = cur.some((x) => x.toLowerCase() === tVal.toLowerCase());
      const next = exists
        ? cur.filter((x) => x.toLowerCase() !== tVal.toLowerCase())
        : [...cur, tVal];
      updateAthleteTags(ath, next);
    };
  });

  container.querySelectorAll(".save-custom-tag-btn").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const aid = btn.dataset.athid;
      const ath = (state.athletes || []).find((a) => a.id === aid);
      const inp = container.querySelector(`[data-newtaginp="${aid}"]`);
      const val = (inp?.value || "").trim();
      if (!ath || !val) return;
      openTagPopoverAthId = null;
      updateAthleteTags(ath, [...parseAthleteTags(ath.profile), val]);
    };
  });

  container.querySelectorAll("[data-newtaginp]").forEach((inp) => {
    inp.onkeydown = (e) => {
      if (e.key === "Enter" && inp.value.trim()) {
        e.preventDefault();
        const aid = inp.dataset.newtaginp;
        const ath = (state.athletes || []).find((a) => a.id === aid);
        if (!ath) return;
        const val = inp.value.trim();
        openTagPopoverAthId = null;
        updateAthleteTags(ath, [...parseAthleteTags(ath.profile), val]);
      }
    };
  });

  container.querySelectorAll("[data-pickath]").forEach((btn) => {
    btn.onclick = () => onSelectAthleteTest && onSelectAthleteTest(btn.dataset.pickath, null, "data");
  });
  container.querySelectorAll("[data-sheet-ath]").forEach((btn) => {
    btn.onclick = () => onSelectAthleteTest && onSelectAthleteTest(btn.dataset.sheetAth, null, "overview");
  });
  container.querySelectorAll("[data-catath]").forEach((sel) => {
    sel.onchange = () => {
      const ath = (state.athletes || []).find((a) => a.id === sel.dataset.catath);
      if (!ath) return;
      ath.profile.category = sel.value;
      ath.updatedAt = Date.now();
      onMutate({ athlete: ath, rerender: true });
    };
  });

  container.querySelectorAll("[data-ddath]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      openDropdownAthId = openDropdownAthId === btn.dataset.ddath ? null : btn.dataset.ddath;
      openTagPopoverAthId = null;
      rerenderSelf();
    };
  });
  container.querySelectorAll("[data-jump-ath]").forEach((btn) => {
    btn.onclick = () => {
      openDropdownAthId = null;
      if (onSelectAthleteTest) onSelectAthleteTest(btn.dataset.jumpAth, btn.dataset.jumpTst, "data");
    };
  });
  container.querySelectorAll("[data-newtst-ath]").forEach((btn) => {
    btn.onclick = () => {
      openDropdownAthId = null;
      if (onCreateTestForAthlete) onCreateTestForAthlete(btn.dataset.newtstAth);
    };
  });
  container.querySelectorAll("[data-edit-ath]").forEach((btn) => {
    btn.onclick = () => onOpenEditAthleteModal && onOpenEditAthleteModal(btn.dataset.editAth);
  });
  container.querySelectorAll("[data-arch-ath]").forEach((btn) => {
    btn.onclick = () => {
      const ath = (state.athletes || []).find((a) => a.id === btn.dataset.archAth);
      if (!ath) return;
      ath.profile.archived = !ath.profile.archived;
      ath.updatedAt = Date.now();
      onMutate({ athlete: ath, rerender: true });
    };
  });
  container.querySelectorAll("[data-del-ath]").forEach((btn) => {
    btn.onclick = () => onDeleteAthlete && onDeleteAthlete(btn.dataset.delAth);
  });

  restorePendingFocus(container);
}
