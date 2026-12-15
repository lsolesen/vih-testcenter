// js/views/lab-analytics-view.js — "📊 Analyse" v11:
// 1. Hold- & Disciplin-sammenligning (Test A vs. Test B, Gennemsnit ± SD, Median, Parret Fremgang & Effektstørrelse Cohen's d, Spaghetti-udviklingskurve, Absolut & Relativt Podium + Komplet Sammenlignings-Matrix med CSV/Excel-eksport!)
// 2. Tværgående Ranglister & Interaktivt Scatterplot (med disciplin- og holdfilter!)
// 3. "🔬 Udstyr" (Udstyr, Tester-overblik & Outlier-kvalitetstjek)
import { getAllTestModules, getModuleById, getDisciplineById, getEffectiveTeamCategory, normalizeNestedTagPath, tagMatchesFilterOrScope, buildHierarchicalTagOptions, evaluateAthleteQcAnomalies, DEFAULT_CATEGORIES, DEFAULT_TEAM_CATEGORIES } from "../storage.js?v=69";
import { renderTagPickerHtml, wireTagPicker } from "../tag-picker.js?v=69";
import {
  renderScatterPlotSvg,
  renderTeamTrajectorySvg,
  renderTeamImprovementBarsSvg,
  renderDistributionBellSvg
} from "../charts-svg.js?v=69";

let labMode = "cross"; // 'cross' | 'qc'
let crossSubTab = "team_compare"; // 'team_compare' | 'leaderboards_scatter'

// Shared sticky filters across Analyse & Udstyr (now including Discipline!)
let filterSearch = "";
let filterTeamCategory = "";
let filterDisciplineId = "";
let filterTag = "";
let filterCategory = "";
let filterSex = "";
let bestPerPerson = true;

// Sub-tab 1: Team, Sequence & Cohort Comparison state (Protocol-Aware!)
let cmpAxisMode = "rounds"; // 'rounds' (Specifikke runder) | 'sequence' (Sæson-trin: Test #1 -> Seneste på tværs af årgange) | 'cohorts' (Hold A vs. Hold B duel)
let cmpRoundAKey = "";
let cmpRoundBKey = "";
let cmpTeamATag = "";
let cmpTeamBTag = "";
let cmpCohortStage = "latest"; // 'first' (Opstart / Test #1) | 'latest' (Seneste test) | 'best' (Bedste måling)
let focusMetricKey = "";
let impBarMode = "pct"; // 'pct' | 'abs'
let matrixShowBasal = true;
let matrixOnlySharedProtocols = false;
let matrixVisibleModIds = null; // null = auto all modules with data in filtered pool
let matrixSortCol = "name"; // 'name' | `${fieldKey}__t1` | `${fieldKey}__t2` | `${fieldKey}__pct`
let matrixSortAsc = true;
const MATRIX_RENDER_STEP = 60;
let matrixRenderLimit = MATRIX_RENDER_STEP;

// Sub-tab 2: Scatterplot & QC state
let scatterXKey = "weightKg";
let scatterYKey = "cmj_mat_height";
let scatterActivated = false;
let activeOutlierFlag = "all";
let showQcResolved = false;
const QC_RENDER_STEP = 50;
let qcRenderLimit = QC_RENDER_STEP;
let distRefMode = "database"; // "database" | "official"

// Officielle / anerkendte referenceniveauer for unge idrætsudøvere (efterskole / ungdomselite, opdelt på køn)
const OFFICIAL_NORM_BANDS = {
  cmj_mat_height: {
    source: "Ungdomsidræt / Efterskole reference (CMJ uden arme, cm)",
    Mand: [
      { label: "Under middel", from: 20, to: 30, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 30, to: 36, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 36, to: 42, color: "#10b981", textColor: "#065f46" },
      { label: "Stærk / Elite", from: 42, to: 54, color: "#0284c7", textColor: "#075985" }
    ],
    Kvinde: [
      { label: "Under middel", from: 15, to: 23, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 23, to: 28, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 28, to: 33, color: "#10b981", textColor: "#065f46" },
      { label: "Stærk / Elite", from: 33, to: 44, color: "#0284c7", textColor: "#075985" }
    ]
  },
  cmj_fp_height: {
    source: "Ungdomsidræt / Kraftplatform reference (CMJ svævetid, cm)",
    Mand: [
      { label: "Under middel", from: 20, to: 30, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 30, to: 36, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 36, to: 42, color: "#10b981", textColor: "#065f46" },
      { label: "Stærk / Elite", from: 42, to: 54, color: "#0284c7", textColor: "#075985" }
    ],
    Kvinde: [
      { label: "Under middel", from: 15, to: 23, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 23, to: 28, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 28, to: 33, color: "#10b981", textColor: "#065f46" },
      { label: "Stærk / Elite", from: 33, to: 44, color: "#0284c7", textColor: "#075985" }
    ]
  },
  imtp_rel_strength: {
    source: "IMTP Relativ Styrke (kg/kg kropsvægt, netto)",
    Mand: [
      { label: "Basis", from: 1.4, to: 2.3, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 2.3, to: 2.9, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 2.9, to: 3.5, color: "#10b981", textColor: "#065f46" },
      { label: "Stærk / Elite", from: 3.5, to: 4.5, color: "#0284c7", textColor: "#075985" }
    ],
    Kvinde: [
      { label: "Basis", from: 1.1, to: 1.9, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 1.9, to: 2.4, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 2.4, to: 3.0, color: "#10b981", textColor: "#065f46" },
      { label: "Stærk / Elite", from: 3.0, to: 3.9, color: "#0284c7", textColor: "#075985" }
    ]
  },
  sprint_5m: {
    source: "5m Sprint (s — lavere er hurtigere)",
    Mand: [
      { label: "Elite", from: 0.70, to: 0.80, color: "#0284c7", textColor: "#075985" },
      { label: "God", from: 0.80, to: 0.86, color: "#10b981", textColor: "#065f46" },
      { label: "Middel", from: 0.86, to: 0.93, color: "#f59e0b", textColor: "#92400e" },
      { label: "Under middel", from: 0.93, to: 1.10, color: "#ef4444", textColor: "#991b1b" }
    ],
    Kvinde: [
      { label: "Elite", from: 0.80, to: 0.90, color: "#0284c7", textColor: "#075985" },
      { label: "God", from: 0.90, to: 0.96, color: "#10b981", textColor: "#065f46" },
      { label: "Middel", from: 0.96, to: 1.03, color: "#f59e0b", textColor: "#92400e" },
      { label: "Under middel", from: 1.03, to: 1.20, color: "#ef4444", textColor: "#991b1b" }
    ]
  },
  sprint_20m: {
    source: "20m Sprint (s — lavere er hurtigere)",
    Mand: [
      { label: "Elite", from: 2.60, to: 2.82, color: "#0284c7", textColor: "#075985" },
      { label: "God", from: 2.82, to: 2.96, color: "#10b981", textColor: "#065f46" },
      { label: "Middel", from: 2.96, to: 3.12, color: "#f59e0b", textColor: "#92400e" },
      { label: "Under middel", from: 3.12, to: 3.45, color: "#ef4444", textColor: "#991b1b" }
    ],
    Kvinde: [
      { label: "Elite", from: 2.95, to: 3.15, color: "#0284c7", textColor: "#075985" },
      { label: "God", from: 3.15, to: 3.30, color: "#10b981", textColor: "#065f46" },
      { label: "Middel", from: 3.30, to: 3.48, color: "#f59e0b", textColor: "#92400e" },
      { label: "Under middel", from: 3.48, to: 3.85, color: "#ef4444", textColor: "#991b1b" }
    ]
  },
  sprint_30m: {
    source: "30m Sprint (s — lavere er hurtigere)",
    Mand: [
      { label: "Elite", from: 3.70, to: 3.98, color: "#0284c7", textColor: "#075985" },
      { label: "God", from: 3.98, to: 4.18, color: "#10b981", textColor: "#065f46" },
      { label: "Middel", from: 4.18, to: 4.40, color: "#f59e0b", textColor: "#92400e" },
      { label: "Under middel", from: 4.40, to: 4.80, color: "#ef4444", textColor: "#991b1b" }
    ],
    Kvinde: [
      { label: "Elite", from: 4.15, to: 4.42, color: "#0284c7", textColor: "#075985" },
      { label: "God", from: 4.42, to: 4.64, color: "#10b981", textColor: "#065f46" },
      { label: "Middel", from: 4.64, to: 4.88, color: "#f59e0b", textColor: "#92400e" },
      { label: "Under middel", from: 4.88, to: 5.30, color: "#ef4444", textColor: "#991b1b" }
    ]
  },
  yoyo_ir1_m: {
    source: "Yo-Yo IR1 (Bangsbo-referencer, ungdom, meter)",
    Mand: [
      { label: "Under middel", from: 400, to: 1120, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 1120, to: 1600, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 1600, to: 2120, color: "#10b981", textColor: "#065f46" },
      { label: "Elite", from: 2120, to: 2800, color: "#0284c7", textColor: "#075985" }
    ],
    Kvinde: [
      { label: "Under middel", from: 320, to: 760, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 760, to: 1120, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 1120, to: 1560, color: "#10b981", textColor: "#065f46" },
      { label: "Elite", from: 1560, to: 2200, color: "#0284c7", textColor: "#075985" }
    ]
  },
  yoyo_ir2_m: {
    source: "Yo-Yo IR2 (Bangsbo-referencer, ungdom, meter)",
    Mand: [
      { label: "Under middel", from: 240, to: 600, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 600, to: 880, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 880, to: 1160, color: "#10b981", textColor: "#065f46" },
      { label: "Elite", from: 1160, to: 1600, color: "#0284c7", textColor: "#075985" }
    ],
    Kvinde: [
      { label: "Under middel", from: 160, to: 400, color: "#ef4444", textColor: "#991b1b" },
      { label: "Middel", from: 400, to: 640, color: "#f59e0b", textColor: "#92400e" },
      { label: "God", from: 640, to: 880, color: "#10b981", textColor: "#065f46" },
      { label: "Elite", from: 880, to: 1200, color: "#0284c7", textColor: "#075985" }
    ]
  }
};

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmtDa(val, dec = 1) {
  if (val === null || val === undefined || val === "" || !Number.isFinite(Number(val))) return "–";
  return Number(val).toFixed(dec).replace(".", ",");
}

export function setLabPageMode(mode) {
  labMode = mode === "qc" ? "qc" : "cross";
}

// Determine an athlete's effective disciplineId (via their Team tag first, else profile.disciplineId)
function resolveAthleteDisciplineId(ath, teams) {
  const tags = (ath?.profile?.tags || []).map((t) => t.toLowerCase());
  for (const tm of teams) {
    if (tm.tag && tags.includes(tm.tag.toLowerCase())) {
      return tm.disciplineId || ath?.profile?.disciplineId || "";
    }
  }
  return ath?.profile?.disciplineId || "";
}

function calcArrayStats(nums) {
  const valid = (nums || []).filter((n) => typeof n === "number" && Number.isFinite(n));
  const n = valid.length;
  if (!n) return { n: 0, mean: null, sd: null, median: null, min: null, max: null, cvPct: null };
  const sorted = [...valid].sort((a, b) => a - b);
  const sum = valid.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const variance = n > 1 ? valid.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (n - 1) : 0;
  const sd = Math.sqrt(variance);
  const mid = Math.floor(n / 2);
  const median = n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const cvPct = mean !== 0 ? (sd / Math.abs(mean)) * 100 : 0;
  return {
    n,
    mean,
    sd,
    median,
    min: sorted[0],
    max: sorted[n - 1],
    cvPct
  };
}

function getMetricOrBasalValue(testObj, fieldKey) {
  if (!testObj) return null;
  if (fieldKey === "__weightKg") {
    const w = Number(testObj.weightKg);
    return Number.isFinite(w) && w > 0 ? w : null;
  }
  if (fieldKey === "__heightCm") {
    const h = Number(testObj.heightCm);
    return Number.isFinite(h) && h > 0 ? h : null;
  }
  const v = testObj.metrics?.[fieldKey];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function renderLabAnalyticsView({
  container,
  state,
  onSelectAthleteTest,
  onToggleInvalidTest,
  onToggleApproveQcTest,
  onClosePage
}) {
  if (!container) return;

  const teams = state.labSettings?.teams || [];
  const disciplines = state.labSettings?.disciplines || [];
  const allMods = getAllTestModules(state.labSettings);

  // Build flat catalog of report-worthy metric fields (including relative metrics!)
  const allFields = [];
  const seenFieldKeys = new Set();
  allMods.forEach((m) => (m.fields || []).forEach((f) => {
    if (!seenFieldKeys.has(f.key) && !f.hideOnReport) {
      seenFieldKeys.add(f.key);
      allFields.push({ ...f, modId: m.id, modShort: m.shortName || m.name, modCat: m.category, secClass: m.sectionClass });
    }
  }));

  const teamCategories = Array.from(new Set([
    ...DEFAULT_TEAM_CATEGORIES,
    ...(state.labSettings?.knownTeamCategories || []),
    ...teams.map((t) => getEffectiveTeamCategory(t)).filter(Boolean)
  ]));

  // Filter teams dropdown by chosen Hold-kategori & discipline
  const teamsMatchingTop = teams.filter((tm) => {
    if (filterTeamCategory) {
      const ec = getEffectiveTeamCategory(tm);
      if (filterTeamCategory === "__none__" ? ec : ec !== filterTeamCategory) return false;
    }
    if (filterDisciplineId && tm.disciplineId !== filterDisciplineId) return false;
    return true;
  });
  const knownGroups = (filterDisciplineId || filterTeamCategory)
    ? teamsMatchingTop.map((tm) => tm.tag).filter(Boolean)
    : (state.labSettings?.knownGroups || []);

  const labHierTagOpts = buildHierarchicalTagOptions(knownGroups);
  if (filterTag && (filterDisciplineId || filterTeamCategory) && !labHierTagOpts.some((o) => o.low === normalizeNestedTagPath(filterTag).toLowerCase())) {
    filterTag = "";
  }
  const allowedTeamTagsLow = filterTeamCategory
    ? new Set(teamsMatchingTop.map((tm) => String(tm.tag || tm.name || "").toLowerCase()).filter(Boolean))
    : null;

  // Filter athletes & test records
  const filteredAthletes = [];
  const records = [];
  const outlierList = [];

  for (const ath of state.athletes || []) {
    if (ath.profile?.archived) continue;
    if (!state.labSettings?.showExamples && ath.profile?.category === "Eksempel") continue;

    if (allowedTeamTagsLow) {
      const aTags = (ath.profile?.tags || []).map((t) => String(t).toLowerCase());
      if (!aTags.some((t) => allowedTeamTagsLow.has(t))) continue;
    }
    const athDiscId = resolveAthleteDisciplineId(ath, teams);
    if (filterDisciplineId && athDiscId !== filterDisciplineId) continue;
    if (filterTag && !(ath.profile?.tags || []).some((tg) => tagMatchesFilterOrScope(tg, filterTag))) continue;
    if (filterCategory && (ath.profile?.category || "") !== filterCategory) continue;
    if (filterSex && ath.profile?.sex !== filterSex) continue;
    if (filterSearch && !`${ath.profile?.name} ${ath.profile?.groupTag}`.toLowerCase().includes(filterSearch.toLowerCase())) continue;

    filteredAthletes.push(ath);

    const athQcItems = evaluateAthleteQcAnomalies(ath, teams);
    for (const item of athQcItems) outlierList.push(item);

    for (const t of ath.tests || []) {
      if (!t.invalidTest) records.push({ ath, test: t });
    }
  }

  // Scope-krav til sammenligning & SVG: Man kan ikke sammenligne "alt mod alt" på tværs af hele databasen uden at vælge hold/disciplin først!
  const hasAnyTopFilter = Boolean(
    filterTag ||
    filterDisciplineId ||
    filterTeamCategory ||
    filterCategory ||
    filterSex ||
    filterSearch.trim()
  );
  const isRoundsScopeReady = cmpAxisMode === "rounds"
    ? Boolean(filterTag)
    : cmpAxisMode === "sequence"
    ? Boolean(filterTag || filterDisciplineId || filterTeamCategory)
    : false;
  const shouldRenderScatterSvg = Boolean(scatterActivated || hasAnyTopFilter);

  // Hurtig-liste med de 12 nyeste hold til 1-kliks valg når brugeren endnu ikke har valgt et sammenlignings-scope
  const quickPickTeams = [...teamsMatchingTop]
    .sort((a, b) => String(b.createdAt || b.name || "").localeCompare(String(a.createdAt || a.name || ""), "da"))
    .slice(0, 12);

  // Discover distinct Test Rounds OR Season Sequence Slots (Test #1 Opstart -> Test #2 -> Seneste) ONLY when comparison scope is chosen!
  const roundsMap = new Map();
  if (labMode === "cross" && crossSubTab !== "leaderboards_scatter" && isRoundsScopeReady && cmpAxisMode === "sequence") {
    for (const ath of filteredAthletes) {
      const validT = (ath.tests || []).filter((t) => !t.invalidTest).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
      validT.forEach((t, idx) => {
        const key = `seq_${idx + 1}`;
        const label = idx === 0 ? "Test #1 (Opstart)" : idx === 1 ? "Test #2 (Midtvejs)" : `Test #${idx + 1}`;
        if (!roundsMap.has(key)) {
          roundsMap.set(key, { key, label, orderIdx: idx + 1, earliestDate: String(idx + 1).padStart(3, "0"), count: 0, byAthId: new Map() });
        }
        const rObj = roundsMap.get(key);
        rObj.count++;
        rObj.byAthId.set(ath.id, t);
      });
      if (validT.length >= 2) {
        const latestKey = "seq_latest";
        if (!roundsMap.has(latestKey)) {
          roundsMap.set(latestKey, { key: latestKey, label: "Seneste test (Slutstatus)", orderIdx: 999, earliestDate: "999", count: 0, byAthId: new Map() });
        }
        const lObj = roundsMap.get(latestKey);
        lObj.count++;
        lObj.byAthId.set(ath.id, validT[validT.length - 1]);
      }
    }
  } else if (labMode === "cross" && crossSubTab !== "leaderboards_scatter" && isRoundsScopeReady) {
    for (const { ath, test } of records) {
      const rawLbl = (test.roundLabel || test.name || "Test #1").trim();
      const key = rawLbl.toLowerCase();
      if (!roundsMap.has(key)) {
        roundsMap.set(key, {
          key,
          label: rawLbl,
          earliestDate: test.date || "9999-99-99",
          latestDate: test.date || "",
          count: 0,
          byAthId: new Map()
        });
      }
      const rObj = roundsMap.get(key);
      rObj.count++;
      if (test.date && test.date < rObj.earliestDate) rObj.earliestDate = test.date;
      if (test.date && test.date > rObj.latestDate) rObj.latestDate = test.date;
      const prevT = rObj.byAthId.get(ath.id);
      if (!prevT || (test.date || "") >= (prevT.date || "")) {
        rObj.byAthId.set(ath.id, test);
      }
    }
  }

  const roundsList = Array.from(roundsMap.values()).sort((a, b) => a.earliestDate.localeCompare(b.earliestDate));

  if (!cmpRoundAKey || !roundsList.some((r) => r.key === cmpRoundAKey)) {
    cmpRoundAKey = roundsList[0]?.key || "";
  }
  if (!cmpRoundBKey || !roundsList.some((r) => r.key === cmpRoundBKey)) {
    cmpRoundBKey = roundsList.length >= 2 ? roundsList[roundsList.length - 1].key : (roundsList[0]?.key || "");
  }
  if (roundsList.length >= 2 && cmpRoundAKey === cmpRoundBKey) {
    cmpRoundAKey = roundsList[0].key;
    cmpRoundBKey = roundsList[roundsList.length - 1].key;
  }

  const roundA = roundsList.find((r) => r.key === cmpRoundAKey) || null;
  const roundB = roundsList.find((r) => r.key === cmpRoundBKey) || null;
  const isTwoDistinctRounds = Boolean(roundA && roundB && roundA.key !== roundB.key);

  // Discover all fields & modules that actually have data in the filtered pool
  const availableMetricFields = allFields.filter((f) =>
    records.some((rec) => typeof rec.test.metrics?.[f.key] === "number" && Number.isFinite(rec.test.metrics[f.key]))
  );

  if (!focusMetricKey || !availableMetricFields.some((f) => f.key === focusMetricKey)) {
    focusMetricKey = availableMetricFields[0]?.key || allFields[0]?.key || "cmj_mat_height";
  }
  const focusField = allFields.find((f) => f.key === focusMetricKey) || availableMetricFields[0] || {
    key: "cmj_mat_height", label: "CMJ (cm)", unit: "cm", dec: 1, dir: "higher", modShort: "CMJ"
  };

  // ==================== COMPUTE FOCUS METRIC STATS, PAIRED DELTA, EFFECT SIZE & PODIUMS ====================
  const roundsTrajectorySeries = roundsList.map((r) => {
    const athleteVals = [];
    for (const ath of filteredAthletes) {
      const t = r.byAthId.get(ath.id);
      const val = getMetricOrBasalValue(t, focusField.key);
      if (val !== null) {
        athleteVals.push({ id: ath.id, testId: t.id, name: ath.profile?.name || "Udøver", val });
      }
    }
    const st = calcArrayStats(athleteVals.map((x) => x.val));
    return {
      key: r.key,
      label: r.label,
      ...st,
      athleteVals
    };
  });

  const statsA = roundsTrajectorySeries.find((r) => r.key === roundA?.key) || calcArrayStats([]);
  const statsB = roundsTrajectorySeries.find((r) => r.key === roundB?.key) || calcArrayStats([]);

  // Paired athlete-by-athlete comparison between Round A and Round B on Focus Metric
  const pairedFocusRows = [];
  if (roundA && roundB) {
    for (const ath of filteredAthletes) {
      const t1 = roundA.byAthId.get(ath.id);
      const t2 = roundB.byAthId.get(ath.id);
      const v1 = getMetricOrBasalValue(t1, focusField.key);
      const v2 = getMetricOrBasalValue(t2, focusField.key);
      if (v1 !== null && v2 !== null && isTwoDistinctRounds) {
        const diff = v2 - v1;
        const pct = v1 !== 0 ? (diff / Math.abs(v1)) * 100 : 0;
        const isGood = focusField.dir === "lower" ? diff < 0 : focusField.dir === "higher" ? diff > 0 : diff >= 0;
        pairedFocusRows.push({
          athId: ath.id,
          testId: t2.id,
          name: ath.profile?.name || "Udøver",
          sex: ath.profile?.sex || "Mand",
          weightKg: Number(t2.weightKg) || Number(t1?.weightKg) || null,
          v1,
          v2,
          diff,
          pct,
          isGood
        });
      }
    }
  }

  const pairedDiffStats = calcArrayStats(pairedFocusRows.map((r) => r.diff));
  const pairedPctStats = calcArrayStats(pairedFocusRows.map((r) => r.pct));
  const improvedCount = pairedFocusRows.filter((r) => Math.abs(r.pct) >= 0.1 && r.isGood).length;
  // Paired Effect Size (Cohen's d_z = mean_diff / sd_diff, or pooled SD)
  let cohensD = null;
  let effectLabel = "";
  if (pairedFocusRows.length >= 2) {
    const pooledVar = (((statsA.sd || 0) ** 2) + ((statsB.sd || 0) ** 2)) / 2;
    const denom = Math.sqrt(pooledVar) || pairedDiffStats.sd || 0;
    if (denom > 1e-6) {
      const rawD = pairedDiffStats.mean / denom;
      cohensD = focusField.dir === "lower" ? -rawD : rawD; // Positive d = improvement in desired direction!
      const ad = Math.abs(cohensD);
      effectLabel = ad < 0.2 ? "Triviel effekt" : ad < 0.5 ? "Lille effekt" : ad < 0.8 ? "Moderat effekt" : "Stor effekt 🔥";
    }
  }

  // Podiums on active target round (Round B if available, else Round A):
  // 1) Best Absolute on focus metric
  // 2) Best Relative to Body Weight (value / kg, or IMTP rel strength, or speed per kg)
  // 3) Biggest Relative Progress (% improvement from Round A -> Round B)
  const targetRoundForRank = roundB || roundA;
  const absRankRows = [];
  const relBwRankRows = [];
  if (targetRoundForRank) {
    for (const ath of filteredAthletes) {
      const t = targetRoundForRank.byAthId.get(ath.id);
      const val = getMetricOrBasalValue(t, focusField.key);
      if (val === null) continue;
      absRankRows.push({ ath, test: t, val });
      const bw = Number(t?.weightKg) || 0;
      if (bw > 20 && focusField.dir !== "lower" && !focusField.unit?.includes("/kg")) {
        relBwRankRows.push({ ath, test: t, val, bw, relVal: val / bw });
      }
    }
    absRankRows.sort((a, b) => (focusField.dir === "lower" ? a.val - b.val : b.val - a.val));
    relBwRankRows.sort((a, b) => b.relVal - a.relVal);
  }
  const topImprovers = [...pairedFocusRows].sort((a, b) => (focusField.dir === "lower" ? a.pct - b.pct : b.pct - a.pct));

  // ==================== BUILD FULL TEAM MATRIX GROUPS (LIKE COACH EXCEL SHEET, WITHOUT -100% BUG!) ====================
  const activeModulesWithData = allMods.filter((m) =>
    availableMetricFields.some((f) => f.modId === m.id)
  );
  const effectiveVisibleModIds = Array.isArray(matrixVisibleModIds)
    ? matrixVisibleModIds.filter((id) => activeModulesWithData.some((m) => m.id === id))
    : activeModulesWithData.map((m) => m.id);

  const matrixGroups = [];
  if (matrixShowBasal) {
    const hasAnyBasal = records.some((r) => Number(r.test.weightKg) > 0 || Number(r.test.heightCm) > 0);
    if (hasAnyBasal) {
      matrixGroups.push({
        id: "__basal",
        title: "Basale data",
        headClass: "grp-head-basal",
        fields: [
          { key: "__weightKg", label: "Vægt (kg)", dec: 1, dir: "neutral" },
          { key: "__heightCm", label: "Højde (cm)", dec: 1, dir: "neutral" }
        ]
      });
    }
  }
  for (const mod of activeModulesWithData) {
    if (!effectiveVisibleModIds.includes(mod.id)) continue;
    const fList = availableMetricFields.filter((f) => f.modId === mod.id && (!matrixOnlySharedProtocols || !isTwoDistinctRounds || sharedProtocolFieldKeys.has(f.key)));
    if (!fList.length) continue;
    const headClass = mod.id === "imtp" ? "grp-head-imtp"
      : mod.id === "dj_force" || mod.id === "dj_mat" ? "grp-head-dj"
      : mod.category === "jump" ? "grp-head-jump"
      : mod.category === "sprint" ? "grp-head-sprint"
      : mod.category === "cond" ? "grp-head-cond"
      : "grp-head-custom";
    matrixGroups.push({
      id: mod.id,
      title: mod.shortName || mod.name,
      headClass,
      fields: fList
    });
  }

  const flatMatrixFields = [];
  matrixGroups.forEach((g) => g.fields.forEach((f) => flatMatrixFields.push(f)));

  // Build matrix athlete rows ONLY when a comparison scope is actively selected
  const matrixAthleteRows = (!isRoundsScopeReady || labMode !== "cross") ? [] : filteredAthletes.map((ath) => {
    const t1 = roundA ? roundA.byAthId.get(ath.id) : null;
    const t2 = isTwoDistinctRounds && roundB ? roundB.byAthId.get(ath.id) : null;
    const cells = {};
    for (const f of flatMatrixFields) {
      const v1 = getMetricOrBasalValue(t1, f.key);
      const v2 = isTwoDistinctRounds ? getMetricOrBasalValue(t2, f.key) : null;
      let diff = null, pct = null, cls = "delta-cell-neu";
      // CRITICAL: ONLY calculate delta & % when BOTH Test 1 AND Test 2 exist (never show -100,0% for missing Test 2!)
      if (v1 !== null && v2 !== null) {
        diff = v2 - v1;
        pct = v1 !== 0 ? (diff / Math.abs(v1)) * 100 : 0;
        if (Math.abs(pct) >= 0.35 && f.dir !== "neutral") {
          const good = f.dir === "lower" ? diff < 0 : diff > 0;
          cls = good ? "delta-cell-good" : "delta-cell-bad";
        }
      }
      cells[f.key] = { v1, v2, diff, pct, cls };
    }
    return { ath, t1, t2, cells };
  });

  // Sort matrix rows by clicked column
  matrixAthleteRows.sort((ra, rb) => {
    if (matrixSortCol === "name") {
      const cmp = (ra.ath.profile?.name || "").localeCompare(rb.ath.profile?.name || "", "da");
      return matrixSortAsc ? cmp : -cmp;
    }
    const [fKey, slot] = matrixSortCol.split("__");
    const ca = ra.cells[fKey];
    const cb = rb.cells[fKey];
    const va = slot === "t1" ? ca?.v1 : slot === "t2" ? ca?.v2 : ca?.pct;
    const vb = slot === "t1" ? cb?.v1 : slot === "t2" ? cb?.v2 : cb?.pct;
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    return matrixSortAsc ? va - vb : vb - va;
  });

  // ==================== LEADERBOARDS & SCATTERPLOT DATA ====================
  const leaderboardDefs = [
    { key: "cmj_mat_height", title: "CMJ — Springmåtte", unit: "cm", dec: 1, dir: "higher" },
    { key: "cmj_arms_height", title: "Abalakov (m. arme)", unit: "cm", dec: 1, dir: "higher" },
    { key: "cmj_fp_height", title: "CMJ — Kraftplatform", unit: "cm", dec: 1, dir: "higher" },
    { key: "imtp_max_force_n", title: "IMTP Max Force", unit: "N", dec: 0, dir: "higher" },
    { key: "imtp_rel_strength", title: "IMTP Relativ Styrke", unit: "kg/kg", dec: 2, dir: "higher" },
    { key: "sprint_5m", title: "Hurtigste 5m Sprint", unit: "s", dec: 2, dir: "lower" },
    { key: "sprint_20m", title: "Hurtigste 20m Sprint", unit: "s", dec: 2, dir: "lower" },
    { key: "sprint_30m", title: "Hurtigste 30m Sprint", unit: "s", dec: 2, dir: "lower" },
    { key: "dhf_agility_sec", title: "Hurtigste DHF Agility", unit: "s", dec: 2, dir: "lower" },
    { key: "ag5105_best", title: "Hurtigste 5-10-5 Agility", unit: "s", dec: 2, dir: "lower" },
    { key: "agility_right", title: "Arrow-test Højre", unit: "s", dec: 2, dir: "lower" },
    { key: "yoyo_ir2_vo2", title: "Kondital (Yo-Yo IR2)", unit: "ml/kg/min", dec: 1, dir: "higher" },
    { key: "yoyo_ir1_vo2", title: "Kondital (Yo-Yo IR1)", unit: "ml/kg/min", dec: 1, dir: "higher" }
  ];

  const getScatterVal = (rec, key) => {
    if (key === "weightKg") return Number(rec.test.weightKg) || null;
    if (key === "heightCm") return Number(rec.test.heightCm) || null;
    const v = rec.test.metrics?.[key];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };

  // Dynamically compute which axes actually have data in the current filtered pool!
  const scatterAxisPool = [
    { key: "weightKg", label: "Vægt (kg)", modShort: "Basal" },
    { key: "heightCm", label: "Højde (cm)", modShort: "Basal" },
    ...allFields.map((f) => ({ key: f.key, label: f.label, modShort: f.modShort }))
  ];
  const scatterAvailableAxes = scatterAxisPool
    .map((ax) => {
      let cnt = 0;
      for (const rec of records) {
        if (getScatterVal(rec, ax.key) !== null) cnt++;
      }
      return { ...ax, count: cnt };
    })
    .filter((ax) => ax.count >= 2);

  if (scatterAvailableAxes.length) {
    if (!scatterAvailableAxes.some((a) => a.key === scatterXKey)) {
      scatterXKey = scatterAvailableAxes[0].key;
    }
    const yChoices = scatterAvailableAxes.filter((a) => a.key !== "weightKg" && a.key !== "heightCm");
    if (!scatterAvailableAxes.some((a) => a.key === scatterYKey) || scatterYKey === scatterXKey) {
      const alt = yChoices.find((a) => a.key !== scatterXKey) || scatterAvailableAxes.find((a) => a.key !== scatterXKey) || scatterAvailableAxes[0];
      scatterYKey = alt.key;
    }
  }

  const scatterPts = [];
  const usedAthScatter = new Set();
  const runScatterPoints = labMode === "cross" && crossSubTab === "leaderboards_scatter" && shouldRenderScatterSvg;
  for (const rec of (runScatterPoints ? records : [])) {
    if (bestPerPerson && usedAthScatter.has(rec.ath.id)) continue;
    const xv = getScatterVal(rec, scatterXKey);
    const yv = getScatterVal(rec, scatterYKey);
    if (xv !== null && yv !== null) {
      usedAthScatter.add(rec.ath.id);
      scatterPts.push({
        athleteId: rec.ath.id,
        testId: rec.test.id,
        name: rec.ath.profile?.name || "Udøver",
        sex: rec.ath.profile?.sex || "Mand",
        date: rec.test.roundLabel || rec.test.date || "",
        x: xv,
        y: yv
      });
    }
  }

  // Pearson r & R² for Scatterplot
  let scatterPearsonR = null;
  if (scatterPts.length >= 3) {
    const n = scatterPts.length;
    const mx = scatterPts.reduce((s, p) => s + p.x, 0) / n;
    const my = scatterPts.reduce((s, p) => s + p.y, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (const p of scatterPts) {
      sxy += (p.x - mx) * (p.y - my);
      sxx += (p.x - mx) ** 2;
      syy += (p.y - my) ** 2;
    }
    if (sxx > 1e-9 && syy > 1e-9) scatterPearsonR = sxy / Math.sqrt(sxx * syy);
  }

  // Distribution & Reference Evaluation Pool (full database matching sex filter, latest test per athlete)
  const dbRefSex = filterSex || (
    filteredAthletes.length && filteredAthletes.every((a) => a.profile?.sex === "Kvinde") ? "Kvinde" :
    filteredAthletes.length && filteredAthletes.every((a) => a.profile?.sex === "Mand") ? "Mand" : ""
  );
  const fullDbLatestVals = [];
  const focusMetricValsInFilter = [];
  if (focusField) {
    const allActiveDb = (state.athletes || []).filter((a) => {
      if (a.profile?.archived) return false;
      if (!state.labSettings?.showExamples && a.profile?.category === "Eksempel") return false;
      if (dbRefSex && a.profile?.sex !== dbRefSex) return false;
      return true;
    });
    for (const ath of allActiveDb) {
      const vt = (ath.tests || []).filter((t) => !t.invalidTest).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
      for (let i = vt.length - 1; i >= 0; i--) {
        const v = getMetricOrBasalValue(vt[i], focusField.key);
        if (v !== null) { fullDbLatestVals.push(v); break; }
      }
    }
    const tgtRound = roundB || roundA;
    if (tgtRound) {
      for (const ath of filteredAthletes) {
        const v = getMetricOrBasalValue(tgtRound.byAthId.get(ath.id), focusField.key);
        if (v !== null) focusMetricValsInFilter.push(v);
      }
    }
  }
  const dbDistStats = calcArrayStats(fullDbLatestVals);
  const curGroupStats = calcArrayStats(focusMetricValsInFilter);
  const officialSpec = focusField ? OFFICIAL_NORM_BANDS[focusField.key] : null;
  const activeOfficialBands = officialSpec
    ? (dbRefSex === "Kvinde" ? officialSpec.Kvinde : officialSpec.Mand)
    : null;
  const groupZScore = (dbDistStats.mean !== null && dbDistStats.sd > 0 && curGroupStats.mean !== null)
    ? ((curGroupStats.mean - dbDistStats.mean) / dbDistStats.sd) * (focusField?.dir === "lower" ? -1 : 1)
    : null;
  const groupPercentile = (fullDbLatestVals.length >= 3 && curGroupStats.mean !== null)
    ? Math.round(
        (fullDbLatestVals.filter((v) => focusField?.dir === "lower" ? v >= curGroupStats.mean : v <= curGroupStats.mean).length / fullDbLatestVals.length) * 100
      )
    : null;
  const curOfficialTier = (activeOfficialBands && curGroupStats.mean !== null)
    ? (activeOfficialBands.find((b) => curGroupStats.mean >= b.from && curGroupStats.mean <= b.to) ||
       (curGroupStats.mean < activeOfficialBands[0].from ? activeOfficialBands[0] : activeOfficialBands[activeOfficialBands.length - 1]))
    : null;

  // QC summaries
  const plateCounts = new Map();
  const testerCounts = new Map();
  const monthCounts = new Map();
  for (const rec of records) {
    const eqMap = rec.test.moduleEquipment || {};
    const eqVals = Object.values(eqMap).map((s) => String(s || "").trim()).filter(Boolean);
    for (const eqName of new Set(eqVals)) {
      plateCounts.set(eqName, (plateCounts.get(eqName) || 0) + 1);
    }
    const te = rec.test.equipment?.tester || "Ikke angivet";
    testerCounts.set(te, (testerCounts.get(te) || 0) + 1);
    const mo = (rec.test.date || "").slice(0, 7) || "Ukendt";
    monthCounts.set(mo, (monthCounts.get(mo) || 0) + 1);
  }


  // ==================== PROTOCOL OVERLAP & COHORT-VS-COHORT (HOLD MOD HOLD) ENGINE ====================
  const sharedProtocolFieldKeys = new Set();
  const singleSideProtocolFieldKeys = new Set();
  if (isTwoDistinctRounds && roundA && roundB) {
    for (const f of availableMetricFields) {
      let hasA = false, hasB = false;
      for (const ath of filteredAthletes) {
        if (getMetricOrBasalValue(roundA.byAthId.get(ath.id), f.key) !== null) hasA = true;
        if (getMetricOrBasalValue(roundB.byAthId.get(ath.id), f.key) !== null) hasB = true;
        if (hasA && hasB) break;
      }
      if (hasA && hasB) sharedProtocolFieldKeys.add(f.key);
      else if (hasA || hasB) singleSideProtocolFieldKeys.add(f.key);
    }
  }

  // Cohort-vs-Cohort (Hold A vs. Hold B): kræv aktivt valg af Hold A og Hold B frem for at vælge to tilfældige hold automatisk
  const cohortCandidateTags = knownGroups.length ? knownGroups : (state.labSettings?.knownGroups || []);
  if (cmpTeamATag && !cohortCandidateTags.includes(cmpTeamATag)) cmpTeamATag = "";
  if (cmpTeamBTag && !cohortCandidateTags.includes(cmpTeamBTag)) cmpTeamBTag = "";
  const isCohortsScopeReady = Boolean(cmpAxisMode === "cohorts" && cmpTeamATag && cmpTeamBTag);

  const pickCohortValueForAthlete = (ath, fieldDef) => {
    const validT = (ath.tests || []).filter((t) => !t.invalidTest).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    if (!validT.length) return null;
    if (cmpCohortStage === "first") return getMetricOrBasalValue(validT[0], fieldDef.key);
    if (cmpCohortStage === "latest") return getMetricOrBasalValue(validT[validT.length - 1], fieldDef.key);
    // 'best' across all tests on that athlete
    const vals = validT.map((t) => getMetricOrBasalValue(t, fieldDef.key)).filter((v) => v !== null);
    if (!vals.length) return null;
    return fieldDef.dir === "lower" ? Math.min(...vals) : Math.max(...vals);
  };

  const cohortComparisonRows = [];
  if (cmpAxisMode === "cohorts" && cmpTeamATag && cmpTeamBTag) {
    const poolAllForCohorts = (state.athletes || []).filter((a) => {
      if (a.profile?.archived) return false;
      if (!state.labSettings?.showExamples && a.profile?.category === "Eksempel") return false;
      if (filterSex && a.profile?.sex !== filterSex) return false;
      if (filterCategory && (a.profile?.category || "") !== filterCategory) return false;
      return true;
    });
    const membersA = poolAllForCohorts.filter((a) => (a.profile?.tags || []).some((tg) => tagMatchesFilterOrScope(tg, cmpTeamATag)));
    const membersB = poolAllForCohorts.filter((a) => (a.profile?.tags || []).some((tg) => tagMatchesFilterOrScope(tg, cmpTeamBTag)));

    for (const f of allFields) {
      const valsA = membersA.map((a) => pickCohortValueForAthlete(a, f)).filter((v) => v !== null);
      const valsB = membersB.map((a) => pickCohortValueForAthlete(a, f)).filter((v) => v !== null);
      if (!valsA.length && !valsB.length) continue;
      const stA = calcArrayStats(valsA);
      const stB = calcArrayStats(valsB);
      const bothHave = stA.n > 0 && stB.n > 0;
      const diff = bothHave ? stB.mean - stA.mean : null;
      const pct = bothHave && stA.mean !== 0 ? (diff / Math.abs(stA.mean)) * 100 : null;
      let cls = "delta-cell-neu";
      if (pct !== null && Math.abs(pct) >= 0.35 && f.dir !== "neutral") {
        cls = (f.dir === "lower" ? diff < 0 : diff > 0) ? "delta-cell-good" : "delta-cell-bad";
      }
      cohortComparisonRows.push({ f, stA, stB, bothHave, diff, pct, cls });
    }
  }

  const activeScopeTitle = filterTag
    ? filterTag
    : (filterTeamCategory && filterTeamCategory !== "__none__")
    ? `${filterTeamCategory}${filterDisciplineId ? " · " + (getDisciplineById(filterDisciplineId, state.labSettings)?.name || "") : ""}`
    : filterDisciplineId
    ? (getDisciplineById(filterDisciplineId, state.labSettings)?.name || "Disciplin")
    : "Alle hold & discipliner";

  const qcUnresolvedList = outlierList.filter((o) => !o.test.invalidTest && !o.test.qcApproved);
  const qcResolvedCount = outlierList.length - qcUnresolvedList.length;
  const qcBasePool = showQcResolved ? outlierList : qcUnresolvedList;
  const qcSortedPool = [...qcBasePool].sort((a, b) => {
    const aRes = a.test.invalidTest || a.test.qcApproved ? 1 : 0;
    const bRes = b.test.invalidTest || b.test.qcApproved ? 1 : 0;
    if (aRes !== bRes) return aRes - bRes;
    if (a.hasCritical !== b.hasCritical) return a.hasCritical ? -1 : 1;
    const gtCmp = String(a.ath.profile?.groupTag || "").localeCompare(String(b.ath.profile?.groupTag || ""), "da");
    if (gtCmp !== 0) return gtCmp;
    return String(a.ath.profile?.name || "").localeCompare(String(b.ath.profile?.name || ""), "da");
  });

  const countQcForPill = (pillId) => {
    if (pillId === "all") return qcBasePool.length;
    if (pillId === "critical") return qcBasePool.filter((o) => o.hasCritical).length;
    return qcBasePool.filter((o) => o.flags.some((f) => f.type === pillId)).length;
  };

  const qcFilterPills = [
    { id: "all", label: "Alle" },
    { id: "critical", label: "🔴 Kritiske" },
    { id: "spread", label: "Spredning" },
    { id: "bio", label: "Højde / Vægt" },
    { id: "sprint", label: "Sprint" },
    { id: "cmj", label: "CMJ & Hop" },
    { id: "imtp", label: "IMTP" },
    { id: "dj", label: "Drop Jump" },
    { id: "agility", label: "Agility" },
    { id: "yoyo", label: "Yo-Yo" },
    { id: "asym", label: "Asymmetri" }
  ].map((p) => ({ ...p, cnt: countQcForPill(p.id) }));

  const qcVisibleItems = qcSortedPool.filter((o) => {
    if (activeOutlierFlag === "all") return true;
    if (activeOutlierFlag === "critical") return o.hasCritical;
    return o.flags.some((f) => f.type === activeOutlierFlag);
  });

  const rerenderSelf = () => renderLabAnalyticsView({ container, state, onSelectAthleteTest, onToggleInvalidTest, onToggleApproveQcTest, onClosePage });

  const renderScopePromptCardHtml = (modeHint = "team") => `
    <div class="card mb-12" style="border:1.5px dashed #93c5fd;background:linear-gradient(180deg,#f8fafc 0%,#f0f9ff 100%);">
      <div class="card-body" style="padding:20px;">
        <h2 style="margin:0 0 6px;font-size:16.5px;color:#0f1d2d;">
          🎯 Vælg hvad du vil sammenligne først
        </h2>
        <p class="help-text" style="font-size:13px;max-width:760px;margin-bottom:14px;">
          ${modeHint === "rounds"
            ? "For at sammenligne <strong>specifikke testrunder</strong> uden at blande årgange og testprotokoller sammen, skal du vælge <strong>ét hold</strong> i filteret øverst — eller klikke direkte på et hold herunder:"
            : "Vælg et <strong>hold</strong> (eller en <strong>disciplin / holdkategori</strong> til sæson-trin på tværs af årgange), så grafer og sammenligningstabel kun beregnes for sammenlignelige udøvere:"}
        </p>

        ${quickPickTeams.length ? `
          <div style="margin-bottom:12px;">
            <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:#0f5c8a;margin-bottom:6px;">🏟️ Hurtigvalg — Hold (${quickPickTeams.length}${teamsMatchingTop.length > quickPickTeams.length ? ` nyeste af ${teamsMatchingTop.length}` : ""}):</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${quickPickTeams.map((tm) => {
                const d = getDisciplineById(tm.disciplineId, state.labSettings);
                return `<button type="button" class="btn btn-secondary btn-xs" data-quickpick-tag="${esc(tm.tag || tm.name)}" style="font-weight:700;">${esc(d?.emoji || "🏟️")} ${esc(tm.name)}</button>`;
              }).join("")}
            </div>
          </div>
        ` : ""}

        ${disciplines.length ? `
          <div>
            <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:#475569;margin-bottom:6px;">🔄 Eller sammenlign Sæson-trin (Opstart → Seneste) inden for én disciplin:</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${disciplines.map((d) => `
                <button type="button" class="btn btn-ghost btn-xs" data-quickpick-discseq="${esc(d.id)}" style="border:1px solid #cbd5e1;background:#ffffff;font-weight:700;">
                  ${esc(d.emoji || "🏅")} ${esc(d.name)} (Sæson-trin)
                </button>
              `).join("")}
            </div>
          </div>
        ` : ""}
      </div>
    </div>
  `;

  container.innerHTML = `
    <!-- Sticky Unified Filter Deck (with Discipline + Hold/Årgang + Køn + Søg) -->
    <div class="sticky-hub-deck">
      ${labMode === "cross" ? `
        <div class="sub-nav-bar sub-nav-3col hub-prominent-nav" style="margin-top:0;margin-bottom:8px;">
          <button type="button" class="sub-nav-btn ${crossSubTab === "team_compare" ? "active" : ""}" data-anasub="team_compare">
            <span class="snav-ico">🏟️</span><span>1. Hold-overblik &amp; Fremgang</span>
          </button>
          <button type="button" class="sub-nav-btn ${crossSubTab === "complete_table" ? "active" : ""}" data-anasub="complete_table">
            <span class="snav-ico">📋</span><span>2. Komplet Sammenligningstabel</span>
          </button>
          <button type="button" class="sub-nav-btn ${crossSubTab === "leaderboards_scatter" ? "active" : ""}" data-anasub="leaderboards_scatter">
            <span class="snav-ico">🏆</span><span>3. Ranglister &amp; Scatterplot</span>
          </button>
        </div>
      ` : ""}

      <div class="hub-filter-bar-card">
        <div class="hub-filter-row">
          <span class="hub-page-badge">${labMode === "qc" ? "🔬 Udstyr" : "📊 Filter"}</span>

          <select id="labTeamCatSel" class="select-input hub-sel-xs" style="font-weight:800;${filterTeamCategory ? "border-color:#0284c7;background:#f0f9ff;" : ""}" title="Filtrér på holdkategori (VIH, VIES, Gymnasium, Ekstern)">
            <option value="">🏫 Holdkategori</option>
            ${teamCategories.map((c) => `<option value="${esc(c)}" ${filterTeamCategory === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            <option value="__none__" ${filterTeamCategory === "__none__" ? "selected" : ""}>Uden kategori</option>
          </select>

          <select id="labDiscSel" class="select-input hub-sel-sm" style="font-weight:800;${filterDisciplineId ? "border-color:#0284c7;background:#f0f9ff;" : ""}">
            <option value="">🏅 Alle discipliner</option>
            ${disciplines.map((d) => `<option value="${esc(d.id)}" ${filterDisciplineId === d.id ? "selected" : ""}>${esc(d.emoji || "")} ${esc(d.name)}</option>`).join("")}
          </select>

          ${renderTagPickerHtml({
            id: "labTagSel",
            value: filterTag,
            allLabel: "🏟️ Alle hold / årgange"
          })}

          <select id="labCatSel" class="select-input hub-sel-sm">
            <option value="">🎓 Alle kategorier</option>
            ${(state.labSettings?.knownCategories || DEFAULT_CATEGORIES).filter((c) => state.labSettings?.showExamples !== false || c !== "Eksempel").map((c) => `<option value="${esc(c)}" ${filterCategory === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
          </select>

          <select id="labSexSel" class="select-input hub-sel-xs">
            <option value="">Alle køn</option>
            <option value="Mand" ${filterSex === "Mand" ? "selected" : ""}>♂ Mænd</option>
            <option value="Kvinde" ${filterSex === "Kvinde" ? "selected" : ""}>♀ Kvinder</option>
          </select>

          <input id="labSearchInp" type="search" class="text-input hub-search-inp" placeholder="Søg udøver..." value="${esc(filterSearch)}" />

          ${labMode === "cross" && crossSubTab === "leaderboards_scatter" ? `
            <label class="hub-arch-chk">
              <input type="checkbox" id="labBestPerPersonChk" ${bestPerPerson ? "checked" : ""} />
              <span>Kun bedste pr. person</span>
            </label>
          ` : ""}

          <div class="hub-filter-right">
            <span class="badge badge-neutral">${filteredAthletes.length} personer · ${records.length} tests</span>
            <button type="button" id="labCloseBtn" class="btn btn-ghost btn-xs hub-close-x">✕</button>
          </div>
        </div>
      </div>
    </div>

    ${labMode === "cross" && crossSubTab === "team_compare" ? `
<!-- HERO COMPARISON MODE (TESTRUNDER | SÆSON-TRIN PÅ TVÆRS AF ÅRGANGE | HOLD MOD HOLD) -->
      <div class="ana-hero-controls mt-8 mb-12">
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:11px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;color:#7dd3fc;">SAMMENLIGNINGS-METODE:</span>
            <div class="sw-dist-pills">
              <button type="button" class="sw-dist-pill ${cmpAxisMode === "rounds" ? "active" : ""}" data-axismode="rounds" title="Sammenlign 2 specifikke testrunder på holdet">📅 Specifikke runder</button>
              <button type="button" class="sw-dist-pill ${cmpAxisMode === "sequence" ? "active" : ""}" data-axismode="sequence" title="Sammenlign Test #1 (Opstart) mod Seneste test på tværs af forskellige årgange i disciplinen">🔄 Sæson-trin (tværs af årgange)</button>
              <button type="button" class="sw-dist-pill ${cmpAxisMode === "cohorts" ? "active" : ""}" data-axismode="cohorts" title="Sammenlign to hold/årgange direkte mod hinanden — håndterer automatisk protokolskift!">🏟️ Hold mod Hold (Årgangs-duel)</button>
            </div>
          </div>

          ${cmpAxisMode === "cohorts" ? `
            <div class="ana-round-vs-bar">
              <select id="anaCohortTeamASel" class="ana-round-sel">
                <option value="" ${!cmpTeamATag ? "selected" : ""}>Vælg Hold A...</option>
                ${cohortCandidateTags.map((tg) => `<option value="${esc(tg)}" ${tg === cmpTeamATag ? "selected" : ""}>Hold A: ${esc(tg)}</option>`).join("")}
              </select>
              <span class="ana-vs-badge">VS.</span>
              <select id="anaCohortTeamBSel" class="ana-round-sel">
                <option value="" ${!cmpTeamBTag ? "selected" : ""}>Vælg Hold B...</option>
                ${cohortCandidateTags.map((tg) => `<option value="${esc(tg)}" ${tg === cmpTeamBTag ? "selected" : ""}>Hold B: ${esc(tg)}</option>`).join("")}
              </select>
              <select id="anaCohortStageSel" class="ana-round-sel" style="min-width:160px;background:rgba(56,189,248,0.18);border-color:#38bdf8;">
                <option value="first" ${cmpCohortStage === "first" ? "selected" : ""}>Målt ved: Opstart (Test #1)</option>
                <option value="latest" ${cmpCohortStage === "latest" ? "selected" : ""}>Målt ved: Seneste test</option>
                <option value="best" ${cmpCohortStage === "best" ? "selected" : ""}>Målt ved: Bedste resultat</option>
              </select>
            </div>
          ` : `
            <div class="ana-round-vs-bar">
              <select id="anaRoundASel" class="ana-round-sel">
                ${roundsList.length ? roundsList.map((r, i) => `<option value="${esc(r.key)}" ${r.key === cmpRoundAKey ? "selected" : ""}>Test A: ${cmpAxisMode === "rounds" ? `#${i + 1} ` : ""}${esc(r.label)} (n=${r.count})</option>`).join("") : `<option value="">Ingen runder</option>`}
              </select>
              <span class="ana-vs-badge">VS.</span>
              <select id="anaRoundBSel" class="ana-round-sel">
                ${roundsList.length ? roundsList.map((r, i) => `<option value="${esc(r.key)}" ${r.key === cmpRoundBKey ? "selected" : ""}>Test B: ${cmpAxisMode === "rounds" ? `#${i + 1} ` : ""}${esc(r.label)} (n=${r.count})</option>`).join("") : `<option value="">Ingen runder</option>`}
              </select>
            </div>
          `}
        </div>

        ${cmpAxisMode !== "cohorts" ? `
          <div style="display:flex;align-items:flex-end;gap:10px;flex-wrap:wrap;">
            <div class="sw-field" style="min-width:255px;">
              <label style="color:#bae6fd;">FOKUS-TEST TIL KURVER &amp; TOP-METRICS</label>
              <select id="anaFocusMetricSel" class="ana-round-sel" style="width:100%;background:rgba(56,189,248,0.2);border-color:#38bdf8;">
                ${availableMetricFields.map((f) => `
                  <option value="${esc(f.key)}" ${f.key === focusField.key ? "selected" : ""}>
                    ${sharedProtocolFieldKeys.has(f.key) ? "✓ " : ""}${esc(f.modShort)} — ${esc(f.label)}
                  </option>
                `).join("")}
              </select>
            </div>
            <button type="button" id="anaExportMatrixCsvBtn" class="btn btn-primary btn-sm" style="height:36px;background:#0284c7;">
              📥 Eksportér Hold-tabel (CSV / Excel)
            </button>
          </div>
        ` : ""}
      </div>

      ${cmpAxisMode === "cohorts" ? (() => {
        if (!isCohortsScopeReady) {
          return `
            <div class="card mb-12" style="border:1.5px dashed #93c5fd;background:#f8fafc;">
              <div class="card-body" style="padding:18px;">
                <strong style="font-size:14.5px;color:#0f1d2d;">🏟️ Vælg både Hold A og Hold B ovenfor for at starte årgangs-duellen</strong>
                <div class="help-text mt-4">Appen sammenligner derefter automatisk alle fælles testparametre mellem de to hold uden at blande forskellige protokoller sammen.</div>
              </div>
            </div>
          `;
        }
        const sharedCnt = cohortComparisonRows.filter((r) => r.bothHave).length;
        const diffProtoCnt = cohortComparisonRows.length - sharedCnt;
        return `
          <div class="card mb-12">
            <div class="card-header">
              <div>
                <h2>🏟️ Protokol-intelligent Hold-sammenligning: <span style="color:#0f5c8a;">${esc(cmpTeamATag)}</span> vs. <span style="color:#0284c7;">${esc(cmpTeamBTag)}</span></h2>
                <p class="card-sub">
                  Sammenligner automatisk de <strong>${sharedCnt} fælles testparametre</strong> på tværs af de to hold.
                  ${diffProtoCnt > 0 ? `<strong>${diffProtoCnt} parametre</strong> blev kun kørt på det ene hold (protokolskift / hold-override) og blandes aldrig sammen med andre protokoller.` : ""}
                </p>
              </div>
            </div>
            <div class="card-body table-responsive" style="padding:0;">
              <table class="cmp-matrix-table">
                <thead>
                  <tr>
                    <th class="sticky-col" style="background:#0f1d2d;">Test &amp; Parameter</th>
                    <th style="background:#0f5c8a;">${esc(cmpTeamATag)} (Gns ± SD)</th>
                    <th style="background:#0284c7;">${esc(cmpTeamBTag)} (Gns ± SD)</th>
                    <th style="background:#334155;">Forskel (${esc(cmpTeamBTag)} − ${esc(cmpTeamATag)})</th>
                    <th style="background:#15803d;">Forskel % &amp; Protokolstatus</th>
                  </tr>
                </thead>
                <tbody>
                  ${cohortComparisonRows.map((r) => `
                    <tr>
                      <td class="sticky-col">
                        <strong>${esc(r.f.modShort)}</strong> — ${esc(r.f.label)}
                      </td>
                      <td class="mono">
                        ${r.stA.n > 0 ? `<strong>${fmtDa(r.stA.mean, r.f.dec ?? 1)}</strong> ± ${fmtDa(r.stA.sd, r.f.dec ?? 1)} <small style="color:#64748b;">(n=${r.stA.n})</small>` : `<span style="color:#94a3b8;">Ikke i protokol</span>`}
                      </td>
                      <td class="mono">
                        ${r.stB.n > 0 ? `<strong>${fmtDa(r.stB.mean, r.f.dec ?? 1)}</strong> ± ${fmtDa(r.stB.sd, r.f.dec ?? 1)} <small style="color:#64748b;">(n=${r.stB.n})</small>` : `<span style="color:#94a3b8;">Ikke i protokol</span>`}
                      </td>
                      <td class="mono">
                        ${r.bothHave ? `${r.diff > 0 ? "+" : ""}${fmtDa(r.diff, r.f.dec ?? 1)} ${esc(r.f.unit || "")}` : "–"}
                      </td>
                      <td class="mono ${r.bothHave ? r.cls : ""}">
                        ${r.bothHave
                          ? `${r.pct > 0 ? "+" : ""}${fmtDa(r.pct, 1)} %`
                          : `<span class="badge badge-neutral" title="Kun testet på det ene hold — protokoller blandes aldrig">🔀 Kun på ${r.stA.n > 0 ? esc(cmpTeamATag) : esc(cmpTeamBTag)}</span>`
                        }
                      </td>
                    </tr>
                  `).join("") || `<tr><td colspan="5" style="text-align:left;padding:14px;" class="help-text">Ingen målinger fundet på de to valgte hold endnu.</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
        `;
      })() : ""}

      ${cmpAxisMode !== "cohorts" && !isRoundsScopeReady ? renderScopePromptCardHtml(cmpAxisMode) : ""}

      ${cmpAxisMode !== "cohorts" && isRoundsScopeReady ? `

      <!-- KPI SUMMARY STRIP FOR FOCUS METRIC -->
      <div class="ana-kpi-grid mb-12">
        <div class="ana-kpi-tile is-info">
          <span class="ana-kpi-lbl">${esc(roundA?.label || "Test A")} — Gennemsnit ± SD</span>
          <span class="ana-kpi-val">${statsA.mean !== null ? `${fmtDa(statsA.mean, focusField.dec)} ± ${fmtDa(statsA.sd, focusField.dec)}` : "–"} <small style="font-size:12px;color:#64748b;">${esc(focusField.unit || "")}</small></span>
          <span class="ana-kpi-sub">Median: ${fmtDa(statsA.median, focusField.dec)} · Min–Max: ${fmtDa(statsA.min, focusField.dec)}–${fmtDa(statsA.max, focusField.dec)} (n=${statsA.n})</span>
        </div>

        ${isTwoDistinctRounds ? `
          <div class="ana-kpi-tile is-info">
            <span class="ana-kpi-lbl">${esc(roundB?.label || "Test B")} — Gennemsnit ± SD</span>
            <span class="ana-kpi-val">${statsB.mean !== null ? `${fmtDa(statsB.mean, focusField.dec)} ± ${fmtDa(statsB.sd, focusField.dec)}` : "–"} <small style="font-size:12px;color:#64748b;">${esc(focusField.unit || "")}</small></span>
            <span class="ana-kpi-sub">Median: ${fmtDa(statsB.median, focusField.dec)} · Min–Max: ${fmtDa(statsB.min, focusField.dec)}–${fmtDa(statsB.max, focusField.dec)} (n=${statsB.n})</span>
          </div>

          <div class="ana-kpi-tile ${pairedPctStats.mean !== null ? ((focusField.dir === "lower" ? pairedDiffStats.mean < 0 : pairedDiffStats.mean > 0) ? "is-pos" : "is-neg") : ""}">
            <span class="ana-kpi-lbl">Parret Hold-fremgang (n=${pairedFocusRows.length} i begge)</span>
            <span class="ana-kpi-val">
              ${pairedDiffStats.mean !== null ? `${pairedDiffStats.mean > 0 ? "+" : ""}${fmtDa(pairedDiffStats.mean, focusField.dec)} (${pairedPctStats.mean > 0 ? "+" : ""}${fmtDa(pairedPctStats.mean, 1)} %)` : "–"}
            </span>
            <span class="ana-kpi-sub">
              ${pairedFocusRows.length ? `<strong>${improvedCount}/${pairedFocusRows.length}</strong> (${Math.round((improvedCount / pairedFocusRows.length) * 100)} %) forbedrede sig` : "Ingen parrede målinger endnu"}
            </span>
          </div>

          <div class="ana-kpi-tile is-gold">
            <span class="ana-kpi-lbl">Træningseffekt (Cohen's d) &amp; Spredning</span>
            <span class="ana-kpi-val">${cohensD !== null ? `${cohensD > 0 ? "+" : ""}${fmtDa(cohensD, 2)}` : "–"}</span>
            <span class="ana-kpi-sub">${effectLabel ? `${esc(effectLabel)} · ` : ""}Homogenitet (CV): ${statsB.cvPct !== null ? `${fmtDa(statsB.cvPct, 1)} %` : "–"}</span>
          </div>
        ` : `
          <div class="ana-kpi-tile is-gold">
            <span class="ana-kpi-lbl">Holdets Spredning / Homogenitet (CV%)</span>
            <span class="ana-kpi-val">${statsA.cvPct !== null ? `${fmtDa(statsA.cvPct, 1)} %` : "–"}</span>
            <span class="ana-kpi-sub">Spredning fra ${fmtDa(statsA.min, focusField.dec)} til ${fmtDa(statsA.max, focusField.dec)} ${esc(focusField.unit || "")}</span>
          </div>
          <div class="ana-kpi-tile is-pos">
            <span class="ana-kpi-lbl">Bedst på holdet (${esc(roundA?.label || "")})</span>
            <span class="ana-kpi-val">${absRankRows[0] ? `${fmtDa(absRankRows[0].val, focusField.dec)} ${esc(focusField.unit || "")}` : "–"}</span>
            <span class="ana-kpi-sub">${absRankRows[0] ? `🥇 ${esc(absRankRows[0].ath.profile?.name)}` : "–"}</span>
          </div>
        `}
      </div>

      <!-- TWO SIDE-BY-SIDE VISUAL CHARTS: 1. Team Longitudinal Curve + 2. Individual Improvement Waterfall -->
      <div class="grid-2col mb-12">
        <div class="card">
          <div class="card-header">
            <div>
              <h2>📈 Holdets Udviklingskurve — ${esc(focusField.modShort)}: ${esc(focusField.label)}</h2>
              <p class="card-sub">Tyk mørk kurve = <strong>Holdgennemsnit</strong> · Blåt bånd = <strong>±1 SD</strong> · Tynde linjer = hver enkelt elevs udvikling.</p>
            </div>
          </div>
          <div class="card-body" style="position:relative;" id="teamTrajChartBox">
            ${renderTeamTrajectorySvg(roundsTrajectorySeries, {
              metricLabel: focusField.label,
              unit: focusField.unit || "",
              dec: focusField.dec ?? 1,
              dir: focusField.dir || "higher"
            })}
            <div id="trajHoverTip" class="scatter-hover-tooltip hidden"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2>🚀 Individuel Forbedring (${esc(roundA?.label || "Test A")} → ${esc(roundB?.label || "Test B")})</h2>
              <p class="card-sub">Rangeret fra største fremgang til mindste (grøn = forbedring, rød = tilbagegang · klik for at åbne elev).</p>
            </div>
            <div class="file-mode-switch">
              <button type="button" class="file-mode-btn ${impBarMode === "pct" ? "active" : ""}" data-impmode="pct">Procent (%)</button>
              <button type="button" class="file-mode-btn ${impBarMode === "abs" ? "active" : ""}" data-impmode="abs">Absolut (${esc(focusField.unit || "værdi")})</button>
            </div>
          </div>
          <div class="card-body" style="max-height:330px;overflow-y:auto;" id="teamImpBarsBox">
            ${renderTeamImprovementBarsSvg(pairedFocusRows, {
              unit: focusField.unit || "",
              dec: focusField.dec ?? 1,
              dir: focusField.dir || "higher",
              mode: impBarMode
            })}
          </div>
        </div>
      </div>

      <!-- 3 PODIUM CARDS: 1. Best Absolute | 2. Best Relative to Body Weight | 3. Biggest Relative Improvement (%) -->
      <div class="grid-3col mb-12">
        <div class="toplist-card">
          <div class="toplist-header">
            <span class="toplist-title">🥇 Bedst Absolut (${esc(targetRoundForRank?.label || "")})</span>
            <span class="toplist-unit">${esc(focusField.label)}</span>
          </div>
          <div class="toplist-rows">
            ${absRankRows.slice(0, 6).map((r, i) => `
              <div class="toplist-row" data-jump-ath="${esc(r.ath.id)}" data-jump-tst="${esc(r.test.id)}">
                <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                  <span class="toplist-rank ${i === 0 ? "r1" : i === 1 ? "r2" : i === 2 ? "r3" : ""}">${i + 1}</span>
                  <span class="toplist-name">${esc(r.ath.profile?.name)}</span>
                </div>
                <span class="toplist-val">${fmtDa(r.val, focusField.dec)} ${esc(focusField.unit || "")}</span>
              </div>
            `).join("") || `<span class="help-text">Ingen målinger i runden.</span>`}
          </div>
        </div>

        <div class="toplist-card">
          <div class="toplist-header">
            <span class="toplist-title">⚖️ Bedst Relativt (pr. kg kropsvægt)</span>
            <span class="toplist-unit">${esc(focusField.unit || "værdi")}/kg</span>
          </div>
          <div class="toplist-rows">
            ${relBwRankRows.length ? relBwRankRows.slice(0, 6).map((r, i) => `
              <div class="toplist-row" data-jump-ath="${esc(r.ath.id)}" data-jump-tst="${esc(r.test.id)}">
                <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                  <span class="toplist-rank ${i === 0 ? "r1" : i === 1 ? "r2" : i === 2 ? "r3" : ""}">${i + 1}</span>
                  <span class="toplist-name">${esc(r.ath.profile?.name)} <small style="color:#64748b;font-weight:600;">(${fmtDa(r.bw, 1)} kg)</small></span>
                </div>
                <span class="toplist-val">${fmtDa(r.relVal, 2)} /kg</span>
              </div>
            `).join("") : `<span class="help-text">Kræver registreret kropsvægt (kg) på runden (eller vælg f.eks. <em>IMTP Relativ Styrke</em> direkte i Fokus-test ovenfor).</span>`}
          </div>
        </div>

        <div class="toplist-card">
          <div class="toplist-header">
            <span class="toplist-title">🚀 Største Fremgang (% forbedring)</span>
            <span class="toplist-unit">${esc(roundA?.label || "A")} → ${esc(roundB?.label || "B")}</span>
          </div>
          <div class="toplist-rows">
            ${topImprovers.length ? topImprovers.slice(0, 6).map((r, i) => `
              <div class="toplist-row" data-jump-ath="${esc(r.athId)}" data-jump-tst="${esc(r.testId)}">
                <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                  <span class="toplist-rank ${i === 0 ? "r1" : i === 1 ? "r2" : i === 2 ? "r3" : ""}">${i + 1}</span>
                  <span class="toplist-name">${esc(r.name)}</span>
                </div>
                <span class="toplist-val" style="color:${r.isGood ? "#15803d" : "#b91c1c"};">
                  ${r.pct > 0 ? "+" : ""}${fmtDa(r.pct, 1)} % <small style="color:#64748b;font-weight:600;">(${fmtDa(r.v1, focusField.dec)}→${fmtDa(r.v2, focusField.dec)})</small>
                </span>
              </div>
            `).join("") : `<span class="help-text">Vælg to forskellige testrunder med parrede data for at kåre højdespringerne.</span>`}
          </div>
        </div>
      </div>

      <!-- NORMALFORDELING & VURDERING (MOD EGEN DATABASE ELLER OFFICIELLE REFERENCER) -->
      ${focusField ? `
        <div class="card mb-12">
          <div class="card-header">
            <div>
              <h2>🔔 Normalfordeling &amp; Niveau-vurdering — ${esc(focusField.label)}</h2>
              <p class="card-sub">
                ${distRefMode === "official" && officialSpec
                  ? `${esc(officialSpec.source)} (${dbRefSex || "Mand"}-skala)`
                  : `Fordeling over hele din database${dbRefSex ? ` (${dbRefSex})` : ""} (n=${fullDbLatestVals.length}) sammenholdt med det aktuelle filter (${esc(activeScopeTitle)}).`}
              </p>
            </div>
            <div class="btn-group">
              <div class="file-mode-switch">
                <button type="button" class="file-mode-btn ${distRefMode === "database" ? "active" : ""}" data-distmode="database">📊 Egen database</button>
                <button type="button" class="file-mode-btn ${distRefMode === "official" ? "active" : ""}" data-distmode="official" ${!officialSpec ? "disabled title='Ingen officiel reference-skala defineret for denne specifikke metric'" : ""}>🏅 Officielle normer</button>
              </div>
              <button type="button" class="btn btn-secondary btn-xs" data-anasub="complete_table">📋 Åbn komplet tabel →</button>
            </div>
          </div>
          <div class="card-body">
            <div class="grid-3col mb-10" style="gap:8px;">
              <div class="kpi-stat-mini" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;padding:9px 12px;">
                <div style="font-size:10.5px;font-weight:800;color:#64748b;text-transform:uppercase;">Aktuelt filter (${esc(activeScopeTitle)})</div>
                <div style="font-size:18px;font-weight:900;color:#0f1d2d;margin-top:2px;">
                  ${curGroupStats.mean !== null ? `${fmtDa(curGroupStats.mean, focusField.dec ?? 1)} <small style="font-size:12px;color:#64748b;">${esc(focusField.unit || "")}</small>` : "–"}
                </div>
                <div style="font-size:11px;color:#64748b;">n=${curGroupStats.n} · SD=±${fmtDa(curGroupStats.sd, focusField.dec ?? 1)}</div>
              </div>
              <div class="kpi-stat-mini" style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:9px;padding:9px 12px;">
                <div style="font-size:10.5px;font-weight:800;color:#0369a1;text-transform:uppercase;">Placering i egen database</div>
                <div style="font-size:18px;font-weight:900;color:#0369a1;margin-top:2px;">
                  ${groupPercentile !== null ? `${groupPercentile}. percentil` : "–"}
                </div>
                <div style="font-size:11px;color:#475569;">
                  ${groupZScore !== null ? `Z-score: ${groupZScore >= 0 ? "+" : ""}${fmtDa(groupZScore, 2)} · DB gns: ${fmtDa(dbDistStats.mean, focusField.dec ?? 1)}` : "For få data i databasen"}
                </div>
              </div>
              <div class="kpi-stat-mini" style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:9px;padding:9px 12px;">
                <div style="font-size:10.5px;font-weight:800;color:#15803d;text-transform:uppercase;">Officiel niveau-vurdering</div>
                <div style="font-size:18px;font-weight:900;color:${curOfficialTier?.textColor || "#15803d"};margin-top:2px;">
                  ${curOfficialTier ? esc(curOfficialTier.label) : "Ikke defineret"}
                </div>
                <div style="font-size:11px;color:#475569;">
                  ${officialSpec ? `Skala: ${dbRefSex || "Mand"} (${esc(focusField.unit || "")})` : "Brug CMJ, IMTP rel., Sprint eller Yo-Yo"}
                </div>
              </div>
            </div>
            ${renderDistributionBellSvg(
              distRefMode === "official" && focusMetricValsInFilter.length >= 3 ? focusMetricValsInFilter : fullDbLatestVals,
              {
                label: focusField.label,
                unit: focusField.unit || "",
                dec: focusField.dec ?? 1,
                dir: focusField.dir || "higher",
                refBands: distRefMode === "official" ? activeOfficialBands : null,
                highlightVal: (distRefMode === "database" && filterTag && curGroupStats.mean !== null) ? curGroupStats.mean : null,
                highlightLabel: (distRefMode === "database" && filterTag && curGroupStats.mean !== null) ? `${filterTag} (${fmtDa(curGroupStats.mean, focusField.dec ?? 1)})` : ""
              }
            )}
          </div>
        </div>
      ` : ""}
      ` : ""}
    ` : labMode === "cross" && crossSubTab === "complete_table" ? `
      <!-- SUBTAB 2: DEDIKERET KOMPLET SAMMENLIGNINGSTABEL -->
      <div class="ana-hero-controls mt-8 mb-12" style="padding:11px 14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <div class="sw-dist-pills">
              <button type="button" class="sw-dist-pill ${cmpAxisMode === "rounds" ? "active" : ""}" data-axismode="rounds">📅 Specifikke runder</button>
              <button type="button" class="sw-dist-pill ${cmpAxisMode === "sequence" ? "active" : ""}" data-axismode="sequence">🔄 Sæson-trin</button>
            </div>
            <select id="anaRoundASel" class="ana-round-sel">
              ${roundsList.length ? roundsList.map((r, i) => `<option value="${esc(r.key)}" ${r.key === cmpRoundAKey ? "selected" : ""}>Test A: ${cmpAxisMode === "rounds" ? `#${i + 1} ` : ""}${esc(r.label)} (n=${r.count})</option>`).join("") : `<option value="">Ingen runder</option>`}
            </select>
            <span class="ana-vs-badge">VS.</span>
            <select id="anaRoundBSel" class="ana-round-sel">
              ${roundsList.length ? roundsList.map((r, i) => `<option value="${esc(r.key)}" ${r.key === cmpRoundBKey ? "selected" : ""}>Test B: ${cmpAxisMode === "rounds" ? `#${i + 1} ` : ""}${esc(r.label)} (n=${r.count})</option>`).join("") : `<option value="">Ingen runder</option>`}
            </select>
          </div>
          <button type="button" id="anaExportMatrixCsvBtn" class="btn btn-primary btn-sm">📥 Eksportér tabel (CSV / Excel)</button>
        </div>
      </div>

      <div class="card mb-12">
        <div class="card-header">
          <div>
            <h2>📋 Komplet Sammenlignings-tabel (${esc(activeScopeTitle)})</h2>
            <p class="card-sub">
              Klik på en kolonneoverskrift for at sortere holdet. Manglende Test 2 vises pænt som <code>–</code> (aldrig falske <code>-100 %</code>!), og nederst udregnes holdets gennemsnit, SD, min og max.
            </p>
          </div>
          <div class="mod-filter-pills">
            ${isTwoDistinctRounds && singleSideProtocolFieldKeys.size > 0 ? `
              <button type="button" class="filter-chip ${matrixOnlySharedProtocols ? "active" : ""}" id="matToggleSharedProtoBtn" title="Skjul tests der kun blev kørt i den ene runde pga. protokolskift">
                🔀 Kun fælles tests (${sharedProtocolFieldKeys.size})
              </button>
            ` : ""}
            <button type="button" class="filter-chip ${matrixShowBasal ? "active" : ""}" id="matToggleBasalBtn">Basale data</button>
            ${activeModulesWithData.map((m) => {
              const on = effectiveVisibleModIds.includes(m.id);
              return `<button type="button" class="filter-chip ${on ? "active" : ""}" data-mattogmod="${esc(m.id)}">${on ? "✓ " : ""}${esc(m.shortName || m.name)}</button>`;
            }).join("")}
          </div>
        </div>

        <div class="card-body" style="padding:0;">
          ${!isRoundsScopeReady ? `
            <div style="padding:14px;">${renderScopePromptCardHtml(cmpAxisMode)}</div>
          ` : flatMatrixFields.length && matrixAthleteRows.length ? `
            <div class="cmp-matrix-wrap">
              <table class="cmp-matrix-table">
                <thead>
                  <tr>
                    <th class="sticky-col" rowspan="1">Udøver (${matrixAthleteRows.length})</th>
                    ${matrixGroups.map((g) => {
                      const colsPerField = isTwoDistinctRounds ? 3 : 1;
                      return `<th colspan="${g.fields.length * colsPerField}" class="${g.headClass}">${esc(g.title)}</th>`;
                    }).join("")}
                  </tr>
                  <tr>
                    <th class="sticky-col" data-matsort="name">
                      Navn ${matrixSortCol === "name" ? (matrixSortAsc ? "▲" : "▼") : ""}
                    </th>
                    ${flatMatrixFields.map((f) => {
                      const shortLbl = f.label.replace(/— Springmåtte|— Kraftplatform/gi, "").trim();
                      if (!isTwoDistinctRounds) {
                        const sKey = `${f.key}__t1`;
                        return `<th data-matsort="${esc(sKey)}">${esc(shortLbl)}<br/><span style="color:#0284c7;">${esc(roundA?.label || "Test 1")}</span> ${matrixSortCol === sKey ? (matrixSortAsc ? "▲" : "▼") : ""}</th>`;
                      }
                      const s1 = `${f.key}__t1`, s2 = `${f.key}__t2`, sp = `${f.key}__pct`;
                      return `
                        <th data-matsort="${esc(s1)}">${esc(shortLbl)}<br/><span style="color:#64748b;">${esc(roundA?.label || "T1")}</span> ${matrixSortCol === s1 ? (matrixSortAsc ? "▲" : "▼") : ""}</th>
                        <th data-matsort="${esc(s2)}">${esc(shortLbl)}<br/><span style="color:#0284c7;">${esc(roundB?.label || "T2")}</span> ${matrixSortCol === s2 ? (matrixSortAsc ? "▲" : "▼") : ""}</th>
                        <th data-matsort="${esc(sp)}">Forskel %<br/><span style="color:#15803d;">T1→T2</span> ${matrixSortCol === sp ? (matrixSortAsc ? "▲" : "▼") : ""}</th>
                      `;
                    }).join("")}
                  </tr>
                </thead>
                <tbody>
                  ${matrixAthleteRows.slice(0, matrixRenderLimit).map((row) => `
                    <tr>
                      <td class="sticky-col">
                        <button type="button" class="user-name-link" style="font-size:12.5px;padding:0;" data-jump-ath="${esc(row.ath.id)}" data-jump-tst="${esc(row.t2?.id || row.t1?.id || "")}">
                          ${esc(row.ath.profile?.name)}
                        </button>
                      </td>
                      ${flatMatrixFields.map((f) => {
                        const c = row.cells[f.key];
                        if (!isTwoDistinctRounds) {
                          return `<td class="mono">${fmtDa(c.v1, f.dec ?? 1)}</td>`;
                        }
                        const pctTxt = c.pct !== null ? `${c.pct > 0 ? "+" : ""}${fmtDa(c.pct, 1)} %` : "–";
                        return `
                          <td class="mono" style="color:#475569;">${fmtDa(c.v1, f.dec ?? 1)}</td>
                          <td class="mono" style="font-weight:700;">${fmtDa(c.v2, f.dec ?? 1)}</td>
                          <td class="mono ${c.cls}">${pctTxt}</td>
                        `;
                      }).join("")}
                    </tr>
                  `).join("")}
                </tbody>
                <tfoot>
                  <tr class="foot-mean-row">
                    <td class="sticky-col"><strong>Hold Gennemsnit</strong></td>
                    ${flatMatrixFields.map((f) => {
                      const s1 = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].v1));
                      if (!isTwoDistinctRounds) return `<td class="mono">${fmtDa(s1.mean, f.dec ?? 1)}</td>`;
                      const s2 = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].v2));
                      const sp = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].pct));
                      const pStr = sp.mean !== null ? `${sp.mean > 0 ? "+" : ""}${fmtDa(sp.mean, 1)} %` : "–";
                      return `
                        <td class="mono">${fmtDa(s1.mean, f.dec ?? 1)}</td>
                        <td class="mono">${fmtDa(s2.mean, f.dec ?? 1)}</td>
                        <td class="mono">${pStr}</td>
                      `;
                    }).join("")}
                  </tr>
                  <tr>
                    <td class="sticky-col">Spredning (±SD)</td>
                    ${flatMatrixFields.map((f) => {
                      const s1 = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].v1));
                      if (!isTwoDistinctRounds) return `<td class="mono">±${fmtDa(s1.sd, f.dec ?? 1)}</td>`;
                      const s2 = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].v2));
                      const sp = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].pct));
                      return `
                        <td class="mono">±${fmtDa(s1.sd, f.dec ?? 1)}</td>
                        <td class="mono">±${fmtDa(s2.sd, f.dec ?? 1)}</td>
                        <td class="mono">${sp.sd !== null ? `±${fmtDa(sp.sd, 1)} %` : "–"}</td>
                      `;
                    }).join("")}
                  </tr>
                  <tr>
                    <td class="sticky-col">Bedste måling på holdet</td>
                    ${flatMatrixFields.map((f) => {
                      const s1 = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].v1));
                      const best1 = f.dir === "lower" ? s1.min : s1.max;
                      if (!isTwoDistinctRounds) return `<td class="mono">${fmtDa(best1, f.dec ?? 1)}</td>`;
                      const s2 = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].v2));
                      const best2 = f.dir === "lower" ? s2.min : s2.max;
                      const sp = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].pct));
                      const bestP = f.dir === "lower" ? sp.min : sp.max;
                      return `
                        <td class="mono">${fmtDa(best1, f.dec ?? 1)}</td>
                        <td class="mono">${fmtDa(best2, f.dec ?? 1)}</td>
                        <td class="mono">${bestP !== null ? `${bestP > 0 ? "+" : ""}${fmtDa(bestP, 1)} %` : "–"}</td>
                      `;
                    }).join("")}
                  </tr>
                </tfoot>
              </table>
            </div>
            ${matrixAthleteRows.length > matrixRenderLimit ? `
              <div class="flex-between" style="padding:10px 14px;background:#f8fafc;border-top:1px solid #cbd5e1;gap:10px;flex-wrap:wrap;">
                <span class="help-text">
                  Viser <strong>${matrixRenderLimit}</strong> af <strong>${matrixAthleteRows.length}</strong> udøvere i tabellen (gennemsnit/SD i bunden samt CSV-eksport dækker alle ${matrixAthleteRows.length} udøvere).
                </span>
                <div class="btn-group">
                  <button type="button" id="matShowMoreRowsBtn" class="btn btn-secondary btn-xs">
                    Vis ${Math.min(MATRIX_RENDER_STEP, matrixAthleteRows.length - matrixRenderLimit)} flere
                  </button>
                  <button type="button" id="matShowAllRowsBtn" class="btn btn-ghost btn-xs">Vis alle (${matrixAthleteRows.length})</button>
                </div>
              </div>
            ` : ""}
          ` : `<div style="padding:16px;" class="help-text">Ingen målinger matcher de valgte filtre / kolonner endnu.</div>`}
        </div>
      </div>
    ` : labMode === "cross" && crossSubTab === "leaderboards_scatter" ? `
      <!-- SUBTAB 2: CROSS-DISCIPLINE / CROSS-TEAM LEADERBOARDS & SCATTERPLOT -->
      <div class="toplist-grid mb-12 mt-8">
        ${leaderboardDefs.map((lb) => {
          const pool = [];
          const byAth = new Map();
          for (const rec of records) {
            const v = rec.test.metrics?.[lb.key];
            if (typeof v !== "number" || !Number.isFinite(v)) continue;
            if (bestPerPerson) {
              const prev = byAth.get(rec.ath.id);
              const better = !prev || (lb.dir === "lower" ? v < prev.v : v > prev.v);
              if (better) byAth.set(rec.ath.id, { rec, v });
            } else {
              pool.push({ rec, v });
            }
          }
          const rows = (bestPerPerson ? Array.from(byAth.values()) : pool)
            .sort((a, b) => (lb.dir === "lower" ? a.v - b.v : b.v - a.v))
            .slice(0, 6);
          if (!rows.length) return "";
          return `
            <div class="toplist-card">
              <div class="toplist-header">
                <span class="toplist-title">${esc(lb.title)}</span>
                <span class="toplist-unit">${esc(lb.unit)}</span>
              </div>
              <div class="toplist-rows">
                ${rows.map((item, idx) => `
                  <div class="toplist-row" data-jump-ath="${esc(item.rec.ath.id)}" data-jump-tst="${esc(item.rec.test.id)}">
                    <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                      <span class="toplist-rank ${idx === 0 ? "r1" : idx === 1 ? "r2" : idx === 2 ? "r3" : ""}">${idx + 1}</span>
                      <span class="toplist-name">${esc(item.rec.ath.profile?.name)}</span>
                    </div>
                    <span class="toplist-val">${item.v.toFixed(lb.dec).replace(".", ",")}</span>
                  </div>
                `).join("")}
              </div>
            </div>
          `;
        }).join("")}
      </div>

      <div class="card mb-12">
        <div class="card-header">
          <div>
            <h2>📈 Interaktivt Scatterplot &amp; Sammenhængsanalyse</h2>
            <p class="card-sub">
              Viser kun akser med faktiske målinger i det valgte filter.
              ${scatterPearsonR !== null ? `<strong>Sammenhæng: r = ${fmtDa(scatterPearsonR, 2)} (R² = ${fmtDa(scatterPearsonR * scatterPearsonR * 100, 0)} %) · n = ${scatterPts.length}</strong>` : `n = ${scatterPts.length} parrede punkter.`}
            </p>
          </div>
          <div class="btn-group">
            <select id="scatXSel" class="select-input hub-sel-sm">
              ${scatterAvailableAxes.map((ax) => `<option value="${esc(ax.key)}" ${scatterXKey === ax.key ? "selected" : ""}>X: ${esc(ax.modShort)} — ${esc(ax.label)} (n=${ax.count})</option>`).join("")}
            </select>
            <select id="scatYSel" class="select-input hub-sel-sm">
              ${scatterAvailableAxes.map((ax) => `<option value="${esc(ax.key)}" ${scatterYKey === ax.key ? "selected" : ""}>Y: ${esc(ax.modShort)} — ${esc(ax.label)} (n=${ax.count})</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="card-body" style="position:relative;" id="scatterPlotBox">
          ${shouldRenderScatterSvg ? `
            ${renderScatterPlotSvg(scatterPts, {
              xLabel: scatterAvailableAxes.find((a) => a.key === scatterXKey)?.label || scatterXKey,
              yLabel: scatterAvailableAxes.find((a) => a.key === scatterYKey)?.label || scatterYKey
            })}
            <div id="scatterTooltip" class="scatter-hover-tooltip hidden"></div>
          ` : `
            <div style="padding:18px;border:1.5px dashed #cbd5e1;border-radius:10px;background:#f8fafc;">
              <strong style="font-size:14px;color:#0f1d2d;">📈 Vælg et hold/disciplin i filteret øverst — eller vælg en sammenhæng herunder for at tegne scatterplottet:</strong>
              <div class="help-text mt-4 mb-10">Så undgår browseren at optegne over 1.000 SVG-punkter, før du har valgt, hvad du vil undersøge.</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn btn-primary btn-xs" id="scatActivateNowBtn">📈 Tegn scatterplot (${esc(scatterAvailableAxes.find((a) => a.key === scatterXKey)?.label || scatterXKey)} vs. ${esc(scatterAvailableAxes.find((a) => a.key === scatterYKey)?.label || scatterYKey)})</button>
                <button type="button" class="btn btn-secondary btn-xs" data-scatpreset="weightKg|imtp_max_force_n">⚖️ Vægt vs. IMTP Max Force</button>
                <button type="button" class="btn btn-secondary btn-xs" data-scatpreset="cmj_mat_height|sprint_5m">⚡ CMJ (måtte) vs. 5m Sprint</button>
                <button type="button" class="btn btn-secondary btn-xs" data-scatpreset="imtp_rel_strength|cmj_fp_height">💪 IMTP Rel. Styrke vs. CMJ (KP)</button>
              </div>
            </div>
          `}
        </div>
      </div>
    ` : `
      <!-- QC & EQUIPMENT EVALUATION VIEW (🔬 Udstyr) -->
      <div class="grid-3col mb-12 mt-8">
        <div class="qc-machine-card">
          <h3 style="font-size:13.5px;margin-bottom:8px;">🔬 Registreret udstyr på tests</h3>
          ${Array.from(plateCounts.entries()).map(([k, cnt]) => `<div class="flex-between mb-4"><span>${esc(k)}</span><span class="badge badge-neutral">${cnt} tests</span></div>`).join("") || `<span class="help-text">Ingen data</span>`}
        </div>
        <div class="qc-machine-card">
          <h3 style="font-size:13.5px;margin-bottom:8px;">🧑‍🔬 Tester-overblik</h3>
          ${Array.from(testerCounts.entries()).map(([k, cnt]) => `<div class="flex-between mb-4"><span>${esc(k)}</span><span class="badge badge-neutral">${cnt} tests</span></div>`).join("") || `<span class="help-text">Ingen data</span>`}
        </div>
        <div class="qc-machine-card">
          <h3 style="font-size:13.5px;margin-bottom:8px;">📅 Månedlig testaktivitet</h3>
          ${Array.from(monthCounts.entries()).sort().reverse().slice(0, 6).map(([k, cnt]) => `<div class="flex-between mb-4"><span class="mono">${esc(k)}</span><span class="badge badge-success">${cnt} tests</span></div>`).join("") || `<span class="help-text">Ingen data</span>`}
        </div>
      </div>

      <div class="card">
        <div class="card-header" style="flex-direction:column;align-items:stretch;gap:10px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
            <div>
              <h2>⚠️ Outlier- &amp; Kvalitetstjek (${qcUnresolvedList.length} åbne${qcResolvedCount > 0 ? ` · ${qcResolvedCount} håndterede` : ""})</h2>
              <p class="card-sub">5-lags tjek for forsøgsspredning (stikkere ml. hop/løb), byttede felter, forkert sprint-distance (f.eks. 20m i 30m), mellemtidsfejl, kraftplatform-artefakter, protokol-forvekslinger og udøverens historik.</p>
            </div>
            ${qcResolvedCount > 0 ? `
              <label class="hub-arch-chk" style="margin:0;white-space:nowrap;">
                <input type="checkbox" id="qcShowResolvedChk" ${showQcResolved ? "checked" : ""} />
                <span>Vis godkendte / dårlige tests (${qcResolvedCount})</span>
              </label>
            ` : ""}
          </div>
          <div class="outlier-pill-filter-bar">
            ${qcFilterPills.map((p) => `
              <button type="button" class="outlier-flag-pill ${activeOutlierFlag === p.id ? "active" : ""} ${p.cnt === 0 && p.id !== "all" ? "is-muted" : ""}" data-oflag="${p.id}">
                <span>${esc(p.label)}</span>
                <span class="ofp-cnt">${p.cnt}</span>
              </button>
            `).join("")}
          </div>
        </div>
        <div class="card-body">
          ${qcVisibleItems.slice(0, qcRenderLimit).map((o) => {
            const isBad = !!o.test.invalidTest;
            const isOk = !!o.test.qcApproved && !isBad;
            const gt = o.ath.profile?.groupTag || (o.ath.profile?.tags || [])[0] || "";
            const rLbl = o.test.roundLabel || o.test.name || "Test";
            return `
              <div class="user-list-item mb-8 ${isBad || isOk ? "is-archived-row" : ""}" style="${o.hasCritical && !isBad && !isOk ? "border-left:4px solid #dc2626;" : ""}">
                <div>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong>${esc(o.ath.profile?.name)}</strong>
                    ${gt ? `<span class="badge badge-tag-pill" style="cursor:default;">${esc(gt)}</span>` : ""}
                    <span class="mono" style="font-size:12px;color:var(--text-secondary);">${esc(o.test.date)} (${esc(rLbl)})</span>
                    ${isBad ? `<span class="badge badge-error">🚫 Markeret dårlig test</span>` : ""}
                    ${isOk ? `<span class="badge badge-success">✓ Godkendt i QC</span>` : ""}
                  </div>
                  <div class="mt-4" style="display:flex;gap:6px;flex-wrap:wrap;">
                    ${o.flags.map((fl) => `<span class="badge ${fl.severity === "critical" ? "badge-error" : "badge-warning"}">${fl.severity === "critical" ? "🔴 " : "🟡 "}${esc(fl.text)}</span>`).join("")}
                  </div>
                </div>
                <div class="btn-group" style="flex-shrink:0;">
                  <button type="button" class="btn btn-secondary btn-xs" data-jump-ath="${esc(o.ath.id)}" data-jump-tst="${esc(o.test.id)}">Åbn test</button>
                  ${!isBad ? `
                    <button type="button" class="btn ${isOk ? "btn-ghost" : "btn-secondary"} btn-xs" data-tog-ok-ath="${esc(o.ath.id)}" data-tog-ok-tst="${esc(o.test.id)}" title="Markér målingen som gennemset og reel, så den skjules fra advarselslisten">
                      ${isOk ? "↩ Fortryd godkend" : "✓ Godkend"}
                    </button>
                  ` : ""}
                  <button type="button" class="btn ${isBad ? "btn-primary" : "btn-danger"} btn-xs" data-tog-bad-ath="${esc(o.ath.id)}" data-tog-bad-tst="${esc(o.test.id)}">
                    ${isBad ? "✓ Gendan test" : "🚫 Dårlig test"}
                  </button>
                </div>
              </div>
            `;
          }).join("") || `<p class="help-text">Ingen åbne afvigelser fundet med de nuværende filtre.</p>`}
          ${qcVisibleItems.length > qcRenderLimit ? `
            <div class="flex-between mt-10" style="padding:10px 12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;gap:10px;flex-wrap:wrap;">
              <span class="help-text">Viser <strong>${qcRenderLimit}</strong> af <strong>${qcVisibleItems.length}</strong> kvalitets-advarsler.</span>
              <div class="btn-group">
                <button type="button" id="qcShowMoreBtn" class="btn btn-secondary btn-xs">Vis ${Math.min(QC_RENDER_STEP, qcVisibleItems.length - qcRenderLimit)} flere</button>
                <button type="button" id="qcShowAllBtn" class="btn btn-ghost btn-xs">Vis alle (${qcVisibleItems.length})</button>
              </div>
            </div>
          ` : ""}
        </div>
      </div>
    `}
  `;

  // ==================== EVENT WIRING ====================
  container.querySelectorAll("[data-anasub]").forEach((btn) => {
    btn.onclick = () => { crossSubTab = btn.dataset.anasub; rerenderSelf(); };
  });

  const resetRenderCaps = () => {
    matrixRenderLimit = MATRIX_RENDER_STEP;
    qcRenderLimit = QC_RENDER_STEP;
  };

  const labTcEl = container.querySelector("#labTeamCatSel");
  if (labTcEl) {
    labTcEl.onchange = (e) => {
      filterTeamCategory = e.target.value;
      cmpRoundAKey = "";
      cmpRoundBKey = "";
      matrixVisibleModIds = null;
      resetRenderCaps();
      rerenderSelf();
    };
  }
  container.querySelector("#labDiscSel").onchange = (e) => {
    filterDisciplineId = e.target.value;
    cmpRoundAKey = "";
    cmpRoundBKey = "";
    matrixVisibleModIds = null;
    resetRenderCaps();
    rerenderSelf();
  };
  wireTagPicker({
    container,
    id: "labTagSel",
    tags: knownGroups,
    value: filterTag,
    allLabel: "🏟️ Alle hold / årgange",
    onChange: (nextVal) => {
      filterTag = nextVal;
      cmpRoundAKey = "";
      cmpRoundBKey = "";
      matrixVisibleModIds = null;
      resetRenderCaps();
      rerenderSelf();
    }
  });
  container.querySelector("#labCatSel").onchange = (e) => { filterCategory = e.target.value; cmpRoundAKey = ""; cmpRoundBKey = ""; resetRenderCaps(); rerenderSelf(); };
  container.querySelector("#labSexSel").onchange = (e) => { filterSex = e.target.value; resetRenderCaps(); rerenderSelf(); };
  container.querySelector("#labSearchInp").oninput = (e) => { filterSearch = e.target.value; resetRenderCaps(); rerenderSelf(); };

  container.querySelectorAll("[data-quickpick-tag]").forEach((btn) => {
    btn.onclick = () => {
      filterTag = btn.dataset.quickpickTag || "";
      cmpRoundAKey = "";
      cmpRoundBKey = "";
      matrixVisibleModIds = null;
      resetRenderCaps();
      rerenderSelf();
    };
  });
  container.querySelectorAll("[data-quickpick-discseq]").forEach((btn) => {
    btn.onclick = () => {
      filterDisciplineId = btn.dataset.quickpickDiscseq || "";
      filterTag = "";
      cmpAxisMode = "sequence";
      cmpRoundAKey = "";
      cmpRoundBKey = "";
      matrixVisibleModIds = null;
      resetRenderCaps();
      rerenderSelf();
    };
  });

  const matMoreBtn = container.querySelector("#matShowMoreRowsBtn");
  if (matMoreBtn) matMoreBtn.onclick = () => { matrixRenderLimit += MATRIX_RENDER_STEP; rerenderSelf(); };
  const matAllBtn = container.querySelector("#matShowAllRowsBtn");
  if (matAllBtn) matAllBtn.onclick = () => { matrixRenderLimit = matrixAthleteRows.length + MATRIX_RENDER_STEP; rerenderSelf(); };

  const bpChk = container.querySelector("#labBestPerPersonChk");
  if (bpChk) bpChk.onchange = () => { bestPerPerson = bpChk.checked; rerenderSelf(); };
  container.querySelector("#labCloseBtn").onclick = () => onClosePage && onClosePage();

  // Team, Sequence & Cohort Comparison controls
  container.querySelectorAll("[data-axismode]").forEach((btn) => {
    btn.onclick = () => {
      cmpAxisMode = btn.dataset.axismode;
      cmpRoundAKey = "";
      cmpRoundBKey = "";
      rerenderSelf();
    };
  });
  const cTASel = container.querySelector("#anaCohortTeamASel");
  if (cTASel) cTASel.onchange = (e) => { cmpTeamATag = e.target.value; rerenderSelf(); };
  const cTBSel = container.querySelector("#anaCohortTeamBSel");
  if (cTBSel) cTBSel.onchange = (e) => { cmpTeamBTag = e.target.value; rerenderSelf(); };
  const cStgSel = container.querySelector("#anaCohortStageSel");
  if (cStgSel) cStgSel.onchange = (e) => { cmpCohortStage = e.target.value; rerenderSelf(); };

  const togSharedBtn = container.querySelector("#matToggleSharedProtoBtn");
  if (togSharedBtn) togSharedBtn.onclick = () => { matrixOnlySharedProtocols = !matrixOnlySharedProtocols; rerenderSelf(); };

  const rASel = container.querySelector("#anaRoundASel");
  if (rASel) rASel.onchange = (e) => { cmpRoundAKey = e.target.value; rerenderSelf(); };
  const rBSel = container.querySelector("#anaRoundBSel");
  if (rBSel) rBSel.onchange = (e) => { cmpRoundBKey = e.target.value; rerenderSelf(); };
  const fmSel = container.querySelector("#anaFocusMetricSel");
  if (fmSel) fmSel.onchange = (e) => { focusMetricKey = e.target.value; rerenderSelf(); };

  container.querySelectorAll("[data-impmode]").forEach((btn) => {
    btn.onclick = () => { impBarMode = btn.dataset.impmode; rerenderSelf(); };
  });
  container.querySelectorAll("[data-distmode]").forEach((btn) => {
    btn.onclick = () => {
      if (btn.disabled) return;
      distRefMode = btn.dataset.distmode;
      rerenderSelf();
    };
  });

  const togBasal = container.querySelector("#matToggleBasalBtn");
  if (togBasal) togBasal.onclick = () => { matrixShowBasal = !matrixShowBasal; rerenderSelf(); };

  container.querySelectorAll("[data-mattogmod]").forEach((btn) => {
    btn.onclick = () => {
      const mid = btn.dataset.mattogmod;
      const cur = new Set(effectiveVisibleModIds);
      if (cur.has(mid)) {
        if (cur.size > 1) cur.delete(mid);
      } else {
        cur.add(mid);
      }
      matrixVisibleModIds = Array.from(cur);
      rerenderSelf();
    };
  });

  container.querySelectorAll("[data-matsort]").forEach((thEl) => {
    thEl.onclick = () => {
      const col = thEl.dataset.matsort;
      if (matrixSortCol === col) matrixSortAsc = !matrixSortAsc;
      else {
        matrixSortCol = col;
        // Default descending for higher=better metrics, ascending for name & lower=better sprint times!
        const fKey = col.split("__")[0];
        const fDef = flatMatrixFields.find((x) => x.key === fKey);
        matrixSortAsc = col === "name" || fDef?.dir === "lower";
      }
      rerenderSelf();
    };
  });

  // Export Full Matrix to semicolon-separated CSV (opens directly in Danish Excel with comma decimals!)
  const expBtn = container.querySelector("#anaExportMatrixCsvBtn");
  if (expBtn) {
    expBtn.onclick = () => {
      const hdrCols = ["Navn", "Hold", "Køn"];
      for (const f of flatMatrixFields) {
        if (!isTwoDistinctRounds) {
          hdrCols.push(`${f.label} (${roundA?.label || "Test 1"})`);
        } else {
          hdrCols.push(`${f.label} (${roundA?.label || "T1"})`);
          hdrCols.push(`${f.label} (${roundB?.label || "T2"})`);
          hdrCols.push(`${f.label} Forskel %`);
        }
      }
      const csvRows = [hdrCols.map((h) => `"${h.replace(/"/g, '""')}"`).join(";")];
      for (const row of matrixAthleteRows) {
        const line = [
          `"${(row.ath.profile?.name || "").replace(/"/g, '""')}"`,
          `"${(row.ath.profile?.groupTag || "").replace(/"/g, '""')}"`,
          `"${row.ath.profile?.sex || ""}"`
        ];
        for (const f of flatMatrixFields) {
          const c = row.cells[f.key];
          const dec = f.dec ?? 1;
          if (!isTwoDistinctRounds) {
            line.push(c.v1 !== null ? fmtDa(c.v1, dec) : "");
          } else {
            line.push(c.v1 !== null ? fmtDa(c.v1, dec) : "");
            line.push(c.v2 !== null ? fmtDa(c.v2, dec) : "");
            line.push(c.pct !== null ? fmtDa(c.pct, 1) : "");
          }
        }
        csvRows.push(line.join(";"));
      }
      // Append Team Average row
      const avgLine = ['"HOLD GENNEMSNIT"', '""', '""'];
      for (const f of flatMatrixFields) {
        const dec = f.dec ?? 1;
        const s1 = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].v1));
        if (!isTwoDistinctRounds) {
          avgLine.push(s1.mean !== null ? fmtDa(s1.mean, dec) : "");
        } else {
          const s2 = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].v2));
          const sp = calcArrayStats(matrixAthleteRows.map((r) => r.cells[f.key].pct));
          avgLine.push(s1.mean !== null ? fmtDa(s1.mean, dec) : "");
          avgLine.push(s2.mean !== null ? fmtDa(s2.mean, dec) : "");
          avgLine.push(sp.mean !== null ? fmtDa(sp.mean, 1) : "");
        }
      }
      csvRows.push(avgLine.join(";"));

      const bom = "\uFEFF";
      const blob = new Blob([bom + csvRows.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      const safeScope = activeScopeTitle.replace(/[^a-zA-Z0-9æøåÆØÅ_-]+/g, "_");
      a.download = `Hold_Sammenligning_${safeScope}.csv`;
      a.click();
    };
  }

  // Trajectory hover tooltip & click-to-open athlete
  const trajBox = container.querySelector("#teamTrajChartBox");
  const trajTip = container.querySelector("#trajHoverTip");
  if (trajBox && trajTip) {
    trajBox.querySelectorAll(".team-traj-dot").forEach((dot) => {
      dot.onmouseenter = () => {
        trajTip.textContent = dot.dataset.tip || "";
        trajTip.classList.remove("hidden");
      };
      dot.onmousemove = (ev) => {
        const r = trajBox.getBoundingClientRect();
        trajTip.style.left = `${Math.min(r.width - 190, Math.max(8, ev.clientX - r.left + 12))}px`;
        trajTip.style.top = `${Math.max(8, ev.clientY - r.top - 28)}px`;
      };
      dot.onmouseleave = () => trajTip.classList.add("hidden");
      dot.onclick = () => onSelectAthleteTest && onSelectAthleteTest(dot.dataset.athid, null);
    });
  }

  // Improvement bar click -> open athlete
  container.querySelectorAll(".imp-bar-row").forEach((g) => {
    g.onclick = () => onSelectAthleteTest && onSelectAthleteTest(g.dataset.athid, null);
  });

  // Scatter & QC controls
  const sx = container.querySelector("#scatXSel");
  if (sx) sx.onchange = () => { scatterXKey = sx.value; scatterActivated = true; rerenderSelf(); };
  const sy = container.querySelector("#scatYSel");
  if (sy) sy.onchange = () => { scatterYKey = sy.value; scatterActivated = true; rerenderSelf(); };

  const scatActBtn = container.querySelector("#scatActivateNowBtn");
  if (scatActBtn) scatActBtn.onclick = () => { scatterActivated = true; rerenderSelf(); };
  container.querySelectorAll("[data-scatpreset]").forEach((btn) => {
    btn.onclick = () => {
      const [px, py] = String(btn.dataset.scatpreset || "").split("|");
      if (px && scatterAvailableAxes.some((a) => a.key === px)) scatterXKey = px;
      if (py && scatterAvailableAxes.some((a) => a.key === py)) scatterYKey = py;
      scatterActivated = true;
      rerenderSelf();
    };
  });

  container.querySelectorAll("[data-jump-ath]").forEach((el) => {
    el.onclick = () => onSelectAthleteTest && onSelectAthleteTest(el.dataset.jumpAth, el.dataset.jumpTst || null);
  });

  const qcResChk = container.querySelector("#qcShowResolvedChk");
  if (qcResChk) {
    qcResChk.onchange = () => { showQcResolved = qcResChk.checked; qcRenderLimit = QC_RENDER_STEP; rerenderSelf(); };
  }

  container.querySelectorAll("[data-oflag]").forEach((btn) => {
    btn.onclick = () => { activeOutlierFlag = btn.dataset.oflag; qcRenderLimit = QC_RENDER_STEP; rerenderSelf(); };
  });

  const qcMoreBtn = container.querySelector("#qcShowMoreBtn");
  if (qcMoreBtn) qcMoreBtn.onclick = () => { qcRenderLimit += QC_RENDER_STEP; rerenderSelf(); };
  const qcAllBtn = container.querySelector("#qcShowAllBtn");
  if (qcAllBtn) qcAllBtn.onclick = () => { qcRenderLimit = qcVisibleItems.length + QC_RENDER_STEP; rerenderSelf(); };

  container.querySelectorAll("[data-tog-ok-ath]").forEach((btn) => {
    btn.onclick = () => {
      if (onToggleApproveQcTest) {
        onToggleApproveQcTest(btn.dataset.togOkAth, btn.dataset.togOkTst);
      }
    };
  });

  container.querySelectorAll("[data-tog-bad-ath]").forEach((btn) => {
    btn.onclick = () => onToggleInvalidTest && onToggleInvalidTest(btn.dataset.togBadAth, btn.dataset.togBadTst);
  });

  const tip = container.querySelector("#scatterTooltip");
  const box = container.querySelector("#scatterPlotBox");
  if (tip && box) {
    box.querySelectorAll(".scatter-dot-hit").forEach((g) => {
      g.onmouseenter = () => {
        tip.textContent = g.dataset.tip || "";
        tip.classList.remove("hidden");
      };
      g.onmousemove = (ev) => {
        const r = box.getBoundingClientRect();
        tip.style.left = `${Math.min(r.width - 180, Math.max(8, ev.clientX - r.left + 12))}px`;
        tip.style.top = `${Math.max(8, ev.clientY - r.top - 28)}px`;
      };
      g.onmouseleave = () => tip.classList.add("hidden");
      g.onclick = () => onSelectAthleteTest && onSelectAthleteTest(g.dataset.athid, g.dataset.testid);
    });
  }
}
