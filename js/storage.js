// js/storage.js — Local-First State, Springmåtte vs. Kraftplatform-katalog, Yo-Yo Trin/Shuttle-omregning, Jump & Reach varianter & Forsøg pr. test (v3)
import { analyzeForceTrial, decodeCompactSeries, diagnoseForceTrialQuality, pickBestForceTrial } from "./acp-parser.js?v=70";

export const STORAGE_KEY = "force_lab_state_v1";
export const APP_ID = "vih-kraft-test-lab";
export const APP_NAME = "Kraft & Test-Lab";
export const SCHEMA_VERSION = 1;

export const STATIC_DEFAULT_LOGO_CANDIDATES = [
  "./assets/logo.png",
  "assets/logo.png",
  "./assets/logo.svg",
  "assets/logo.svg",
  "./assets/default-logo.png",
  "assets/default-logo.png",
  "./assets/default-logo.svg",
  "assets/default-logo.svg",
  "/assets/logo.png",
  "/assets/default-logo.svg"
];

export const DEFAULT_CATEGORIES = ["Eksempel", "Efterskoleelev", "Højskoleelev", "Klub / Elite", "Gymnasie", "Ekstern"];
export const DEFAULT_TEAM_CATEGORIES = ["VIH", "VIES", "Gymnasium", "Ekstern"];

// ==================== YO-YO IR1 & IR2 TRIN.SHUTTLE <-> METER TABELLER (Bangsbo 2008) ====================
function buildYoyoTable(levelsSpec) {
  const rows = [];
  let cumM = 0;
  for (const [lvl, maxShuttles] of levelsSpec) {
    for (let sh = 1; sh <= maxShuttles; sh++) {
      cumM += 40;
      rows.push({ level: lvl, shuttle: sh, code: `${lvl}.${sh}`, meters: cumM, maxShuttles });
    }
  }
  return rows;
}

export const YOYO_IR1_TABLE = buildYoyoTable([
  [5, 1], [9, 1], [11, 2], [12, 3], [13, 4],
  [14, 8], [15, 8], [16, 8], [17, 8], [18, 8],
  [19, 8], [20, 8], [21, 8], [22, 8], [23, 8]
]);

export const YOYO_IR2_TABLE = buildYoyoTable([
  [11, 1], [15, 1], [17, 2], [18, 3], [19, 4],
  [20, 8], [21, 8], [22, 8], [23, 8], [24, 8],
  [25, 8], [26, 8], [27, 8], [28, 8], [29, 8]
]);

export function yoyoLevelShuttleToMeters(irKind, level, shuttle) {
  const tbl = irKind === "ir2" ? YOYO_IR2_TABLE : YOYO_IR1_TABLE;
  const lv = Math.round(Number(level) || 0);
  const sh = Math.round(Number(shuttle) || 1);
  if (!lv) return null;
  const exact = tbl.find((r) => r.level === lv && r.shuttle === sh);
  if (exact) return exact.meters;
  // Clamp to valid shuttle on that level if user typed e.g. level 15 before typing shuttle
  const onLvl = tbl.filter((r) => r.level === lv);
  if (onLvl.length) {
    const clamped = onLvl[Math.min(onLvl.length - 1, Math.max(0, sh - 1))];
    return clamped.meters;
  }
  return null;
}

export function yoyoMetersToLevelShuttle(irKind, meters) {
  const tbl = irKind === "ir2" ? YOYO_IR2_TABLE : YOYO_IR1_TABLE;
  const m = Number(meters);
  if (!Number.isFinite(m) || m <= 0) return null;
  let best = tbl[0];
  let bestDiff = Math.abs(tbl[0].meters - m);
  for (const r of tbl) {
    const d = Math.abs(r.meters - m);
    if (d < bestDiff) {
      best = r;
      bestDiff = d;
    }
  }
  return best;
}

// ==================== JUMP & REACH VARIANT DEFINITIONER ====================
export const JUMP_REACH_OPTIONS = {
  legs: [
    { id: "both", label: "Begge ben (2-bens)", short: "Begge ben" },
    { id: "best_leg", label: "Bedste springben", short: "Bedste ben" },
    { id: "left", label: "Venstre ben (V)", short: "Venstre ben" },
    { id: "right", label: "Højre ben (H)", short: "Højre ben" }
  ],
  arms: [
    { id: "one", label: "1 arm", short: "1 arm" },
    { id: "two", label: "2 arme", short: "2 arme" }
  ],
  approach: [
    { id: "standing", label: "Uden tilløb", short: "U. tilløb" },
    { id: "three_step", label: "3 skridts tilløb", short: "3 skridt" },
    { id: "runup", label: "Med tilløb", short: "M. tilløb" }
  ]
};

export const COMMON_JUMP_REACH_PRESETS = [
  { key: "jr_both_two_standing", label: "Begge ben · 2 arme · Uden tilløb (fx målmand)" },
  { key: "jr_best_leg_one_three_step", label: "Bedste ben · 1 arm · 3 skridts tilløb (fx markspiller)" },
  { key: "jr_both_one_standing", label: "Begge ben · 1 arm · Uden tilløb" },
  { key: "jr_both_two_runup", label: "Begge ben · 2 arme · Med tilløb" },
  { key: "jr_best_leg_one_standing", label: "Bedste ben · 1 arm · Uden tilløb" },
  { key: "jr_left_one_three_step", label: "Venstre ben · 1 arm · 3 skridts tilløb" },
  { key: "jr_right_one_three_step", label: "Højre ben · 1 arm · 3 skridts tilløb" }
];

export function makeJumpReachVariantKey(legs = "both", arms = "two", approach = "standing") {
  return `jr_${legs}_${arms}_${approach}`;
}

export function describeJumpReachVariantKey(vKey) {
  const m = String(vKey || "").match(/^jr_(both|best_leg|left|right)_(two|one)_(standing|three_step|runup)$/);
  if (!m) return "Jump & Reach (cm)";
  const l = JUMP_REACH_OPTIONS.legs.find((x) => x.id === m[1])?.short || m[1];
  const a = JUMP_REACH_OPTIONS.arms.find((x) => x.id === m[2])?.short || m[2];
  const ap = JUMP_REACH_OPTIONS.approach.find((x) => x.id === m[3])?.short || m[3];
  return `Jump & Reach — ${l} · ${a} · ${ap} (cm)`;
}

// ==================== KOMPLET TESTKATALOG (TYDELIG ADSKILLELSE AF SPRINGMÅTTE VS. KRAFTPLATFORM) ====================
export const BUILTIN_TEST_MODULES = [
  // --- KRAFTPLATFORM (.acp + manuel) ---
  {
    id: "imtp",
    name: "IMTP-test",
    shortName: "IMTP-test",
    subtitle: "Isometric Mid-Thigh Pull — maks. isometrisk træk & RFD",
    surfaceBadge: "⚖️ Kraftplatform",
    surfaceType: "force_plate",
    equipCategory: "force_plate",
    defaultEquipment: "",
    category: "force",
    sectionClass: "sec-imtp",
    supportsAcp: true,
    multiTrialScalar: true,
    acpKind: "imtp",
    primaryMetric: "imtp_max_force_n",
    fields: [
      { key: "imtp_max_force_n", label: "Max force (N)", unit: "N", dec: 0, dir: "higher", editable: true },
      { key: "imtp_max_force_kg", label: "Max force (kg)", unit: "kg", dec: 1, dir: "higher", editable: true },
      { key: "imtp_rel_strength", label: "Max force (kg) / kg kropsvægt", unit: "kg/kg", dec: 2, dir: "higher", derived: true },
      { key: "imtp_rfd_100", label: "Rate of Force Development (RFD) 0-100 ms", unit: "N/s", dec: 0, dir: "higher", editable: true },
      { key: "imtp_rfd_250", label: "Rate of Force Development (RFD) 0-250 ms", unit: "N/s", dec: 0, dir: "higher", editable: true },
      { key: "imtp_imp_100", label: "Impuls 0-100 ms", unit: "N·s", dec: 1, dir: "higher", editable: true },
      { key: "imtp_imp_200", label: "Impuls 0-200 ms", unit: "N·s", dec: 1, dir: "higher", editable: true },
      { key: "imtp_imp_250", label: "Impuls 0-250 ms", unit: "N·s", dec: 1, dir: "higher", editable: true },
      { key: "dsi_ratio", label: "Max force CMJ / Max Force IMTP (DSI)", unit: "ratio", dec: 2, dir: "neutral", derived: true }
    ]
  },
  {
    id: "cmj_force",
    name: "CMJ",
    shortName: "CMJ",
    subtitle: "Countermovement Jump — arme på hoften (.acp kurveanalyse)",
    surfaceBadge: "⚖️ Kraftplatform",
    surfaceType: "force_plate",
    equipCategory: "force_plate",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-jump",
    supportsAcp: true,
    multiTrialScalar: true,
    acpKind: "cmj",
    primaryMetric: "cmj_fp_height",
    fields: [
      { key: "cmj_fp_height", label: "Hoppehøjde (cm)", unit: "cm", dec: 1, dir: "higher", editable: true },
      { key: "cmj_fp_time_ecc_acc", label: "TimeEccAcc (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "cmj_fp_time_ecc_dec", label: "TimeEccDec (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "cmj_fp_time_con", label: "TimeCon (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "cmj_fp_time_total", label: "TimeTotal (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "cmj_fp_time_flight", label: "TimeSvæve (s)", unit: "s", dec: 3, dir: "higher", editable: true },
      { key: "cmj_fp_flight_total_ratio", label: "TimeSvæve/TimeTotal", unit: "", dec: 2, dir: "higher", derived: true },
      { key: "cmj_fp_max_force_n", label: "Max Force (N)", unit: "N", dec: 0, dir: "higher", editable: true },
      { key: "cmj_fp_max_pos_power", label: "Max +Power (W)", unit: "W", dec: 0, dir: "higher", editable: true },
      { key: "cmj_fp_max_neg_power", label: "Max -Power (W)", unit: "W", dec: 0, dir: "neutral", editable: true }
    ]
  },
  {
    id: "abalakov_force",
    name: "Abalakov",
    shortName: "Abalakov",
    subtitle: "CMJ med armtræk (.acp kurveanalyse)",
    surfaceBadge: "⚖️ Kraftplatform",
    surfaceType: "force_plate",
    equipCategory: "force_plate",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-jump",
    supportsAcp: true,
    multiTrialScalar: true,
    acpKind: "abalakov",
    primaryMetric: "abalakov_fp_height",
    fields: [
      { key: "abalakov_fp_height", label: "Hoppehøjde (cm)", unit: "cm", dec: 1, dir: "higher", editable: true },
      { key: "abalakov_fp_time_ecc_acc", label: "TimeEccAcc (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "abalakov_fp_time_ecc_dec", label: "TimeEccDec (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "abalakov_fp_time_con", label: "TimeCon (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "abalakov_fp_time_total", label: "TimeTotal (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "abalakov_fp_time_flight", label: "TimeSvæve (s)", unit: "s", dec: 3, dir: "higher", editable: true },
      { key: "abalakov_fp_flight_total_ratio", label: "TimeSvæve/TimeTotal", unit: "", dec: 2, dir: "higher", derived: true },
      { key: "abalakov_fp_max_force_n", label: "Max Force (N)", unit: "N", dec: 0, dir: "higher", editable: true },
      { key: "abalakov_fp_max_pos_power", label: "Max +Power (W)", unit: "W", dec: 0, dir: "higher", editable: true },
      { key: "abalakov_fp_max_neg_power", label: "Max -Power (W)", unit: "W", dec: 0, dir: "neutral", editable: true }
    ]
  },
  {
    id: "sj_force",
    name: "Squat Jump (SJ)",
    shortName: "Squat Jump (SJ)",
    subtitle: "Start fra knæbøjning uden forspænding (.acp kurveanalyse)",
    surfaceBadge: "⚖️ Kraftplatform",
    surfaceType: "force_plate",
    equipCategory: "force_plate",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-jump",
    supportsAcp: true,
    multiTrialScalar: true,
    acpKind: "sj",
    primaryMetric: "sj_fp_height",
    fields: [
      { key: "sj_fp_height", label: "Hoppehøjde (cm)", unit: "cm", dec: 1, dir: "higher", editable: true },
      { key: "sj_fp_time_con", label: "TimeCon / Afsætstid (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "sj_fp_time_flight", label: "TimeSvæve (s)", unit: "s", dec: 3, dir: "higher", editable: true },
      { key: "sj_fp_flight_con_ratio", label: "TimeSvæve/TimeCon", unit: "", dec: 2, dir: "higher", derived: true },
      { key: "sj_fp_max_force_n", label: "Max Force (N)", unit: "N", dec: 0, dir: "higher", editable: true },
      { key: "sj_fp_max_pos_power", label: "Max +Power (W)", unit: "W", dec: 0, dir: "higher", editable: true }
    ]
  },
  {
    id: "dj_force",
    name: "Drop Jump (DJ)",
    shortName: "Drop Jump (DJ)",
    subtitle: "Nedspring fra kasse — reaktiv styrke, kontakttid & RSI (.acp)",
    surfaceBadge: "⚖️ Kraftplatform",
    surfaceType: "force_plate",
    equipCategory: "force_plate",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-dj",
    supportsAcp: true,
    multiTrialScalar: true,
    acpKind: "dj",
    primaryMetric: "dj_height",
    fields: [
      { key: "dj_height", label: "Hoppehøjde (cm)", unit: "cm", dec: 1, dir: "higher", editable: true },
      { key: "dj_contact_time", label: "TimeTotal / Kontakttid (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "dj_flight_time", label: "TimeSvæve (s)", unit: "s", dec: 3, dir: "higher", editable: true },
      { key: "dj_flight_contact_ratio", label: "TimeSvæve/TimeTotal", unit: "", dec: 2, dir: "higher", derived: true },
      { key: "dj_rsi", label: "RSI (m/s)", unit: "m/s", dec: 2, dir: "higher", derived: true },
      { key: "dj_max_force_n", label: "Max Force (N)", unit: "N", dec: 0, dir: "higher", editable: true },
      { key: "dj_max_pos_power", label: "Max +Power (W)", unit: "W", dec: 0, dir: "higher", editable: true },
      { key: "dj_max_neg_power", label: "Max -Power (W)", unit: "W", dec: 0, dir: "neutral", editable: true }
    ]
  },

  // --- SPRINGMÅTTE / GULV (simpel indtastning med flere forsøg) ---
  {
    id: "cmj_simple",
    name: "CMJ",
    shortName: "CMJ",
    subtitle: "Countermovement Jump — arme på hoften",
    surfaceBadge: "🟦 Springmåtte",
    surfaceType: "jump_mat",
    equipCategory: "jump_mat",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-jump",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "cmj_mat_height",
    fields: [
      { key: "cmj_mat_height", label: "Hoppehøjde (cm)", unit: "cm", dec: 1, dir: "higher", editable: true },
      { key: "cmj_mat_power", label: "Power CMJ (W)", unit: "W", dec: 0, dir: "higher", derived: true }
    ]
  },
  {
    id: "cmj_arms",
    name: "Abalakov",
    shortName: "Abalakov",
    subtitle: "Countermovement Jump med armtræk",
    surfaceBadge: "🟦 Springmåtte",
    surfaceType: "jump_mat",
    equipCategory: "jump_mat",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-jump",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "cmj_arms_height",
    fields: [
      { key: "cmj_arms_height", label: "Hoppehøjde (cm)", unit: "cm", dec: 1, dir: "higher", editable: true }
    ]
  },
  {
    id: "sj_mat",
    name: "Squat Jump (SJ)",
    shortName: "Squat Jump (SJ)",
    subtitle: "Start fra statisk knæbøjning — arme på hoften",
    surfaceBadge: "🟦 Springmåtte",
    surfaceType: "jump_mat",
    equipCategory: "jump_mat",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-jump",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "sj_mat_height",
    fields: [
      { key: "sj_mat_height", label: "Hoppehøjde (cm)", unit: "cm", dec: 1, dir: "higher", editable: true },
      { key: "sj_mat_power", label: "Power Squat Jump (W)", unit: "W", dec: 0, dir: "higher", derived: true }
    ]
  },
  {
    id: "dj_mat",
    name: "Drop Jump (DJ)",
    shortName: "Drop Jump (DJ)",
    subtitle: "Nedspring fra kasse — hoppehøjde, kontakttid & RSI",
    surfaceBadge: "🟦 Springmåtte",
    surfaceType: "jump_mat",
    equipCategory: "jump_mat",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-dj",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "dj_mat_rsi",
    fields: [
      { key: "dj_mat_height", label: "Hoppehøjde (cm)", unit: "cm", dec: 1, dir: "higher", editable: true },
      { key: "dj_mat_contact_time", label: "Kontakttid (s)", unit: "s", dec: 3, dir: "lower", editable: true },
      { key: "dj_mat_flight_time", label: "Svævetid (s)", unit: "s", dec: 3, dir: "higher", editable: true },
      { key: "dj_mat_rsi", label: "RSI (m/s eller Ft/Ct)", unit: "", dec: 2, dir: "higher", derived: true }
    ]
  },
  {
    id: "jump_reach",
    name: "Jump & Reach",
    shortName: "Jump & Reach",
    subtitle: "Rækkehøjde i spring — vælg ben, arme & tilløb",
    surfaceBadge: "📏 Jump & Reach",
    surfaceType: "jump_reach",
    equipCategory: "jump_reach",
    defaultEquipment: "",
    category: "jump",
    sectionClass: "sec-jump",
    supportsAcp: false,
    isJumpReachCard: true,
    multiTrialScalar: true,
    primaryMetric: "jr_both_two_standing",
    fields: [
      "jr_both_two_standing",
      "jr_best_leg_one_three_step",
      "jr_both_one_standing",
      "jr_both_two_runup",
      "jr_best_leg_one_standing",
      "jr_left_one_three_step",
      "jr_right_one_three_step",
      "jr_left_one_runup",
      "jr_right_one_runup",
      "jr_left_two_runup",
      "jr_right_two_runup",
      "jr_left_one_standing",
      "jr_right_one_standing",
      "jr_left_two_standing",
      "jr_right_two_standing"
    ].map((k) => ({ key: k, label: describeJumpReachVariantKey(k), unit: "cm", dec: 1, dir: "higher", editable: true }))
  },

  // --- SPRINT & ARROW-TEST (flere løb/forsøg) ---
  {
    id: "sprint_football",
    coupledRunTrials: true,
    name: "Sprint 5/10/30m",
    shortName: "Sprint 5/10/30m",
    subtitle: "30 m lineær sprint med mellemtider ved 5 m og 10 m",
    surfaceBadge: "⏱️ Tidtagning",
    surfaceType: "timing",
    equipCategory: "timing",
    defaultEquipment: "",
    category: "sprint",
    sectionClass: "sec-sprint",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "sprint_30m",
    fields: [
      { key: "sprint_5m", label: "5m tid (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "sprint_5m_power", label: "Power 5m (W)", unit: "W", dec: 0, dir: "higher", derived: true },
      { key: "sprint_10m", label: "10m tid (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "sprint_30m", label: "30m tid (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "sprint_max_kmh", label: "Max hastighed (km/t)", unit: "km/t", dec: 1, dir: "higher", editable: true }
    ]
  },
  {
    id: "sprint_handball",
    coupledRunTrials: true,
    name: "Sprint 5/10/20m",
    shortName: "Sprint 5/10/20m",
    subtitle: "20 m lineær sprint med mellemtider ved 5 m og 10 m",
    surfaceBadge: "⏱️ Tidtagning",
    surfaceType: "timing",
    equipCategory: "timing",
    defaultEquipment: "",
    category: "sprint",
    sectionClass: "sec-sprint",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "sprint_20m",
    fields: [
      { key: "sprint_5m", label: "5m tid (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "sprint_5m_power", label: "Power 5m (W)", unit: "W", dec: 0, dir: "higher", derived: true },
      { key: "sprint_10m", label: "10m tid (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "sprint_20m", label: "20m tid (s)", unit: "s", dec: 2, dir: "lower", editable: true }
    ]
  },
  {
    id: "agility_lr",
    name: "Arrow-test",
    shortName: "Arrow-test (H/V)",
    subtitle: "Arrowhead agility — retningsskifte til højre & venstre",
    surfaceBadge: "⏱️ Tidtagning",
    surfaceType: "timing",
    equipCategory: "timing",
    defaultEquipment: "",
    category: "sprint",
    sectionClass: "sec-sprint",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "agility_right",
    fields: [
      { key: "agility_right", label: "Arrow-test højre (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "agility_left", label: "Arrow-test venstre (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "agility_asym_pct", label: "Asymmetri H/V (%)", unit: "%", dec: 1, dir: "lower", derived: true }
    ]
  },
  {
    id: "agility_single",
    name: "Arrow-test",
    shortName: "Arrow-test (enkelt)",
    subtitle: "Arrowhead agility — samlet tid",
    surfaceBadge: "⏱️ Tidtagning",
    surfaceType: "timing",
    equipCategory: "timing",
    defaultEquipment: "",
    category: "sprint",
    sectionClass: "sec-sprint",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "agility_sec",
    fields: [
      { key: "agility_sec", label: "Arrow-test (s)", unit: "s", dec: 2, dir: "lower", editable: true }
    ]
  },
  {
    id: "dhf_agility",
    name: "DHF Agility-test",
    shortName: "DHF Agility",
    subtitle: "Dansk Håndbolds agility-bane — retningsskifte & fodarbejde",
    surfaceBadge: "⏱️ Tidtagning",
    surfaceType: "timing",
    equipCategory: "timing",
    defaultEquipment: "",
    category: "sprint",
    sectionClass: "sec-sprint",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "dhf_agility_sec",
    fields: [
      { key: "dhf_agility_sec", label: "DHF Agility tid (s)", unit: "s", dec: 2, dir: "lower", editable: true }
    ]
  },
  {
    id: "agility_5105",
    name: "5-10-5 Agility-test",
    shortName: "5-10-5 Agility",
    subtitle: "Pro-Agility shuttle (5-10-5 m) — start mod højre & venstre",
    surfaceBadge: "⏱️ Tidtagning",
    surfaceType: "timing",
    equipCategory: "timing",
    defaultEquipment: "",
    category: "sprint",
    sectionClass: "sec-sprint",
    supportsAcp: false,
    multiTrialScalar: true,
    primaryMetric: "ag5105_best",
    fields: [
      { key: "ag5105_right", label: "5-10-5 højre (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "ag5105_left", label: "5-10-5 venstre (s)", unit: "s", dec: 2, dir: "lower", editable: true },
      { key: "ag5105_best", label: "5-10-5 bedste tid (s)", unit: "s", dec: 2, dir: "lower", derived: true },
      { key: "ag5105_asym_pct", label: "5-10-5 Asymmetri H/V (%)", unit: "%", dec: 1, dir: "lower", derived: true }
    ]
  },

  // --- KONDITION (Yo-Yo IR1 & Yo-Yo IR2 — 1 forsøg) ---
  {
    id: "yoyo_ir1",
    name: "Yo-Yo IR1",
    shortName: "Yo-Yo IR1",
    subtitle: "Intermittent Recovery Level 1 — udholdenhed & kondital",
    surfaceBadge: "🔊 Yo-Yo (1 forsøg)",
    surfaceType: "yoyo",
    equipCategory: "yoyo",
    defaultEquipment: "",
    category: "cond",
    sectionClass: "sec-cond",
    supportsAcp: false,
    isYoyoCard: true,
    yoyoKind: "ir1",
    multiTrialScalar: false,
    primaryMetric: "yoyo_ir1_m",
    fields: [
      { key: "yoyo_ir1_level", label: "Trin (Level)", unit: "trin", dec: 0, dir: "higher", editable: true, hideOnReport: true },
      { key: "yoyo_ir1_shuttle", label: "Shuttles", unit: "shuttle", dec: 0, dir: "higher", editable: true, hideOnReport: true },
      { key: "yoyo_ir1_m", label: "Antal meter (IR1)", unit: "m", dec: 0, dir: "higher", editable: true },
      { key: "yoyo_ir1_vo2", label: "Kondital (ml/min/kg)", unit: "ml/kg/min", dec: 1, dir: "higher", derived: true }
    ]
  },
  {
    id: "yoyo_ir2",
    name: "Yo-Yo IR2",
    shortName: "Yo-Yo IR2",
    subtitle: "Intermittent Recovery Level 2 — højintens udholdenhed",
    surfaceBadge: "🔊 Yo-Yo (1 forsøg)",
    surfaceType: "yoyo",
    equipCategory: "yoyo",
    defaultEquipment: "",
    category: "cond",
    sectionClass: "sec-cond",
    supportsAcp: false,
    isYoyoCard: true,
    yoyoKind: "ir2",
    multiTrialScalar: false,
    primaryMetric: "yoyo_ir2_m",
    fields: [
      { key: "yoyo_ir2_level", label: "Trin (Level)", unit: "trin", dec: 0, dir: "higher", editable: true, hideOnReport: true },
      { key: "yoyo_ir2_shuttle", label: "Shuttles", unit: "shuttle", dec: 0, dir: "higher", editable: true, hideOnReport: true },
      { key: "yoyo_ir2_m", label: "Antal meter (IR2)", unit: "m", dec: 0, dir: "higher", editable: true },
      { key: "yoyo_ir2_vo2", label: "Kondital (ml/min/kg)", unit: "ml/kg/min", dec: 1, dir: "higher", derived: true }
    ]
  }
];

// Clean Discipline Defaults — 100% user-editable & deletable (zero hardcoding!)
export const DEFAULT_DISCIPLINES = [
  {
    id: "fodbold",
    name: "Fodbold",
    emoji: "⚽",
    colorClass: "disc-fodbold",
    defaultModules: ["cmj_simple", "cmj_arms", "sprint_football", "agility_lr", "yoyo_ir2"]
  },
  {
    id: "haandbold",
    name: "Håndbold",
    emoji: "🤾",
    colorClass: "disc-haandbold",
    defaultModules: ["jump_reach", "cmj_simple", "imtp", "sprint_handball", "dhf_agility", "yoyo_ir1"]
  },
  {
    id: "atletik",
    name: "Atletik",
    emoji: "🏃‍♀️",
    colorClass: "disc-atletik",
    defaultModules: ["imtp", "cmj_force", "dj_force"]
  },
  {
    id: "test_traening",
    name: "Test & Træning",
    emoji: "🏋️",
    colorClass: "disc-test_traening",
    defaultModules: ["imtp", "cmj_force", "sprint_handball", "yoyo_ir1"]
  }
];

export const DEFAULT_LAB_SETTINGS = {
  knownCategories: [...DEFAULT_CATEGORIES],
  knownTeamCategories: [...DEFAULT_TEAM_CATEGORIES],
  knownGroups: [],
  disciplines: JSON.parse(JSON.stringify(DEFAULT_DISCIPLINES)),
  teams: [
    { id: "team_fodbold_2526", name: "Fodbold VIES 25/26", tag: "Fodbold VIES 25/26", disciplineId: "fodbold", teamCategory: "VIES", customModules: null },
    { id: "team_hb_piger_2526", name: "Håndbold piger 25/26", tag: "Håndbold piger 25/26", disciplineId: "haandbold", teamCategory: "VIES", customModules: null },
    { id: "team_atletik", name: "VIES Atletik", tag: "VIES Atletik", disciplineId: "atletik", teamCategory: "VIES", customModules: null },
    { id: "team_tt_2526", name: "Test & Træning 25/26", tag: "Test & Træning 25/26", disciplineId: "test_traening", teamCategory: "VIH", customModules: null }
  ],
  customTestModules: [],
  branding: {
    showLogoOnReport: true,
    customLogoDataUrl: "",
    orgName: "Vejle Idrætsskolers Testcenter"
  },
  defaultEquipmentByModule: {},
  knownEquipmentByCat: {
    force_plate: [],
    jump_mat: [],
    jump_reach: [],
    timing: [],
    yoyo: [],
    custom: []
  },
  lastTester: "",
  knownTesters: [],
  dismissedMergePairs: [],
  doNotMergeIds: [],
  showExamples: true,
  enableAccuPowerBridge: true
};

export function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeSexValue(rawSex) {
  const s = String(rawSex || "").trim().toLowerCase();
  if (!s) return "Mand";
  if (["mand", "m", "male", "herre", "dreng", "drenge"].includes(s)) return "Mand";
  if (["kvinde", "k", "female", "f", "w", "dame", "pige", "piger"].includes(s)) return "Kvinde";
  return "Mand";
}

// ==================== NESTED TAGS (ÅRGANGSSIKKER), VIRTUELLE OVER-TAGS & HURTIG OMDØBNING ====================
// Standard-separator er "/", mens ":" og "::" også understøttes og normaliseres til "/".
// VIGTIGT: Årgange som "19/20", "24/25" og "25/26" beskyttes, så "Håndbold piger 19/20" forbliver ét tag,
// og "VIES Fodbold/25/26" splittes korrekt i ["VIES Fodbold", "25/26"]!
const SEASON_SLASH_SENTINEL = "\uE000";

function protectSeasonSlashes(str) {
  return String(str || "").replace(/\b(\d{2})\/(\d{2})\b/g, `$1${SEASON_SLASH_SENTINEL}$2`);
}

function restoreSeasonSlashes(str) {
  return String(str || "").split(SEASON_SLASH_SENTINEL).join("/");
}

export function splitNestedTagSegments(rawTag) {
  const s = String(rawTag || "").replace(/\s+/g, " ").trim();
  if (!s) return [];
  const protectedStr = protectSeasonSlashes(s);
  return protectedStr
    .split(/(?:\s*\/\s*|\s*::\s*|\s*:\s*)/)
    .map((seg) => restoreSeasonSlashes(seg).trim())
    .filter(Boolean);
}

export function normalizeNestedTagPath(rawTag, { canonicalSep = "/" } = {}) {
  const segs = splitNestedTagSegments(rawTag);
  if (!segs.length) return String(rawTag || "").trim();
  return segs.join(canonicalSep);
}

export function getNestedTagAncestors(rawTag) {
  const segs = splitNestedTagSegments(rawTag);
  if (segs.length <= 1) return [];
  const res = [];
  for (let i = 1; i < segs.length; i++) {
    res.push(segs.slice(0, i).join("/"));
  }
  return res;
}

export function tagMatchesFilterOrScope(candidateTag, filterTag) {
  const fSegs = splitNestedTagSegments(filterTag).map((x) => x.toLowerCase());
  if (!fSegs.length) return true;
  const cSegs = splitNestedTagSegments(candidateTag).map((x) => x.toLowerCase());
  if (cSegs.length < fSegs.length) return false;
  for (let i = 0; i < fSegs.length; i++) {
    if (cSegs[i] !== fSegs[i]) return false;
  }
  return true;
}

// Bygger en flad, hierarkisk sorteret liste til tag-vælgere med virtuelle forælder-tags (f.eks. "VIES Fodbold (alle)")
export function buildHierarchicalTagOptions(rawTags = []) {
  const exactMap = new Map(); // low -> canonical
  const childrenCountByParent = new Map(); // parentLow -> Set of childLows

  for (const raw of rawTags || []) {
    const norm = normalizeNestedTagPath(raw);
    if (!norm) continue;
    const low = norm.toLowerCase();
    if (!exactMap.has(low)) exactMap.set(low, norm);

    const ancestors = getNestedTagAncestors(norm);
    for (const anc of ancestors) {
      const ancLow = anc.toLowerCase();
      if (!exactMap.has(ancLow)) exactMap.set(ancLow, anc);
      if (!childrenCountByParent.has(ancLow)) childrenCountByParent.set(ancLow, new Set());
      childrenCountByParent.get(ancLow).add(low);
    }
  }

  const items = Array.from(exactMap.entries()).map(([low, value]) => {
    const segs = splitNestedTagSegments(value);
    const childCount = childrenCountByParent.get(low)?.size || 0;
    return {
      value,
      low,
      segs,
      depth: Math.max(0, segs.length - 1),
      shortLabel: segs[segs.length - 1] || value,
      parentPath: segs.length > 1 ? segs.slice(0, -1).join("/") : "",
      isParent: childCount > 0,
      childCount
    };
  });

  items.sort((a, b) => {
    const minLen = Math.min(a.segs.length, b.segs.length);
    for (let i = 0; i < minLen; i++) {
      const cmp = a.segs[i].localeCompare(b.segs[i], "da", { numeric: true, sensitivity: "base" });
      if (cmp !== 0) return cmp;
    }
    return a.segs.length - b.segs.length;
  });

  return items;
}

export function parseAthleteTags(profileOrRaw) {
  let raw = "";
  if (typeof profileOrRaw === "string") {
    raw = profileOrRaw;
  } else if (profileOrRaw && typeof profileOrRaw === "object") {
    const cleanArr = Array.isArray(profileOrRaw.tags)
      ? profileOrRaw.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : [];
    if (cleanArr.length) raw = cleanArr.join(", ");
    else raw = profileOrRaw.groupTag || profileOrRaw.teamTag || profileOrRaw.teamName || "";
  }
  const seen = new Set();
  const out = [];
  for (const part of String(raw || "").split(/[,;]+/)) {
    const t = normalizeNestedTagPath(part, { canonicalSep: "/" });
    if (!t || t.includes("@")) continue;
    const low = t.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(t);
    }
  }
  return out;
}

function buildTagRemapper(fromNorm, toNorm, cascadeChildren = true) {
  const fromSegsLow = splitNestedTagSegments(fromNorm).map((x) => x.toLowerCase());
  const toSegs = splitNestedTagSegments(toNorm);
  return (tRaw) => {
    const curSegs = splitNestedTagSegments(tRaw);
    if (!curSegs.length) return String(tRaw || "").trim();
    if (curSegs.length < fromSegsLow.length) return curSegs.join("/");
    for (let i = 0; i < fromSegsLow.length; i++) {
      if (curSegs[i].toLowerCase() !== fromSegsLow[i]) return curSegs.join("/");
    }
    if (curSegs.length === fromSegsLow.length) {
      return toSegs.join("/");
    }
    if (cascadeChildren) {
      return [...toSegs, ...curSegs.slice(fromSegsLow.length)].join("/");
    }
    return curSegs.join("/");
  };
}

export function previewRenameTagAcrossWorkspace(stateObj, oldTagRaw, newTagRaw, { cascadeChildren = true } = {}) {
  const fromNorm = normalizeNestedTagPath(oldTagRaw, { canonicalSep: "/" });
  const toNorm = normalizeNestedTagPath(newTagRaw, { canonicalSep: "/" });
  if (!fromNorm || !toNorm) {
    return { ok: false, fromTag: fromNorm, toTag: toNorm, athletesCount: 0, teamsCount: 0 };
  }
  if (fromNorm.toLowerCase() === toNorm.toLowerCase() && fromNorm === toNorm) {
    return { ok: true, fromTag: fromNorm, toTag: toNorm, athletesCount: 0, teamsCount: 0 };
  }
  const remapOneTag = buildTagRemapper(fromNorm, toNorm, cascadeChildren);

  let teamsCount = 0;
  for (const tm of stateObj?.labSettings?.teams || []) {
    const curTag = String(tm.tag || tm.name || "").trim();
    const nextTag = remapOneTag(curTag);
    if (nextTag && nextTag !== curTag) teamsCount++;
  }

  let athletesCount = 0;
  for (const ath of stateObj?.athletes || []) {
    const curTags = parseAthleteTags(ath.profile);
    if (curTags.some((tg) => remapOneTag(tg) !== tg)) athletesCount++;
  }
  return { ok: true, fromTag: fromNorm, toTag: toNorm, athletesCount, teamsCount };
}

export function renameTagAcrossWorkspace(
  stateObj,
  oldTagRaw,
  newTagRaw,
  { cascadeChildren = true, touchAthleteTimestamps = true } = {}
) {
  const fromNorm = normalizeNestedTagPath(oldTagRaw, { canonicalSep: "/" });
  const toNorm = normalizeNestedTagPath(newTagRaw, { canonicalSep: "/" });
  if (!fromNorm || !toNorm) {
    return { ok: false, reason: "Angiv både nuværende og nyt tag.", athletesUpdated: 0, teamsUpdated: 0, touchedAthletes: [] };
  }
  const fromLow = fromNorm.toLowerCase();
  if (fromLow === toNorm.toLowerCase() && fromNorm === toNorm) {
    return { ok: true, athletesUpdated: 0, teamsUpdated: 0, fromTag: fromNorm, toTag: toNorm, touchedAthletes: [] };
  }

  const remapOneTag = buildTagRemapper(fromNorm, toNorm, cascadeChildren);

  let teamsUpdated = 0;
  for (const tm of stateObj?.labSettings?.teams || []) {
    const curTag = String(tm.tag || tm.name || "").trim();
    const nextTag = remapOneTag(curTag);
    if (nextTag && nextTag !== curTag) {
      tm.tag = nextTag;
      if (!tm.name || normalizeNestedTagPath(tm.name).toLowerCase() === fromLow || tm.name === curTag) {
        tm.name = nextTag;
      }
      tm.updatedAt = Date.now();
      teamsUpdated++;
    }
  }

  let athletesUpdated = 0;
  const touchedAthletes = [];
  const nowMs = Date.now();
  for (const ath of stateObj?.athletes || []) {
    const curTags = parseAthleteTags(ath.profile);
    if (!curTags.length) continue;
    let changedHere = false;
    const mapped = [];
    const seenLow = new Set();
    for (const tg of curTags) {
      const mappedTg = remapOneTag(tg);
      if (mappedTg !== tg) changedHere = true;
      const mLow = mappedTg.toLowerCase();
      if (mappedTg && !seenLow.has(mLow)) {
        seenLow.add(mLow);
        mapped.push(mappedTg);
      }
    }
    if (changedHere) {
      ath.profile.tags = mapped;
      ath.profile.groupTag = mapped.join(", ");
      if (touchAthleteTimestamps) ath.updatedAt = nowMs;
      athletesUpdated++;
      touchedAthletes.push(ath);
    }
  }

  const grpSet = new Set();
  for (const g of stateObj?.labSettings?.knownGroups || []) {
    const mappedG = remapOneTag(g);
    if (mappedG) grpSet.add(mappedG);
  }
  for (const tm of stateObj?.labSettings?.teams || []) {
    const tVal = normalizeNestedTagPath(tm.tag || tm.name || "");
    if (tVal) grpSet.add(tVal);
  }
  for (const ath of stateObj?.athletes || []) {
    for (const tg of parseAthleteTags(ath.profile)) grpSet.add(tg);
  }
  stateObj.labSettings.knownGroups = Array.from(grpSet);

  return {
    ok: true,
    fromTag: fromNorm,
    toTag: toNorm,
    athletesUpdated,
    teamsUpdated,
    touchedAthletes
  };
}

export function getAllTestModules(labSettings) {
  const custom = Array.isArray(labSettings?.customTestModules) ? labSettings.customTestModules : [];
  return [...BUILTIN_TEST_MODULES, ...custom];
}

const COMPACT_FIELD_HEADER_OVERRIDES = {
  imtp_max_force_n: { title: "Max force", unit: "N" },
  imtp_max_force_kg: { title: "Max force", unit: "kg" },
  imtp_rel_strength: { title: "Rel. styrke", unit: "kg / kg KV" },
  imtp_rfd_100: { title: "RFD 0–100 ms", unit: "N/s" },
  imtp_rfd_250: { title: "RFD 0–250 ms", unit: "N/s" },
  imtp_imp_100: { title: "Impuls 0–100 ms", unit: "N·s" },
  imtp_imp_200: { title: "Impuls 0–200 ms", unit: "N·s" },
  imtp_imp_250: { title: "Impuls 0–250 ms", unit: "N·s" },
  dsi_ratio: { title: "DSI Ratio", unit: "CMJ / IMTP" },
  cmj_fp_flight_total_ratio: { title: "Svæve / Total", unit: "ratio" },
  abalakov_fp_flight_total_ratio: { title: "Svæve / Total", unit: "ratio" },
  dj_flight_contact_ratio: { title: "Svæve / Total", unit: "ratio" },
  sj_fp_flight_con_ratio: { title: "Svæve / Con", unit: "ratio" },
  sj_fp_time_con: { title: "TimeCon", unit: "s" },
  dj_contact_time: { title: "Kontakttid", unit: "s" },
  dj_mat_rsi: { title: "RSI", unit: "Ft / Ct" },
  yoyo_ir1_vo2: { title: "Kondital", unit: "ml/kg/min" },
  yoyo_ir2_vo2: { title: "Kondital", unit: "ml/kg/min" }
};

export function splitFieldHeaderParts(field) {
  if (!field) return { title: "", unit: "", fullLabel: "" };
  const fullLabel = String(field.label || field.key || "").trim();
  const ov = COMPACT_FIELD_HEADER_OVERRIDES[field.key];
  if (ov) {
    return { title: ov.title, unit: ov.unit, fullLabel };
  }
  let rawTitle = fullLabel.replace(/Rate of Force Development\s*\(RFD\)/gi, "RFD").trim();
  let unit = String(field.unit || "").trim();

  // Fjern afsluttende parentes-enhed i titlen (f.eks. "Hoppehøjde (cm)" -> titel "Hoppehøjde", enhed "cm")
  const parenMatch = rawTitle.match(/^(.*?)\s*\(([^()]{1,16})\)\s*$/);
  if (parenMatch) {
    const pContent = parenMatch[2].trim();
    if (!unit || pContent.toLowerCase() === unit.toLowerCase() || /^(?:n|kg|s|ms|cm|m|w|%|km\/t|m\/s|n\/s|n·s|ml\/.*|level)$/i.test(pContent)) {
      rawTitle = parenMatch[1].trim();
      if (!unit) unit = pContent;
    }
  }
  return { title: rawTitle || fullLabel, unit, fullLabel };
}

export function formatModuleOptionLabel(mod) {
  if (!mod) return "";
  const subTag = mod.surfaceType === "force_plate"
    ? " · Kraftplatform"
    : mod.surfaceType === "jump_mat"
    ? " · Springmåtte"
    : mod.id === "agility_lr"
    ? " · Højre & Venstre"
    : mod.id === "agility_single"
    ? " · Enkelt tid"
    : "";
  return `${mod.name}${subTag}`;
}

export function getModuleById(modId, labSettings) {
  return getAllTestModules(labSettings).find((m) => m.id === modId) || null;
}

export function getDisciplineById(discId, labSettings) {
  const list = labSettings?.disciplines || DEFAULT_DISCIPLINES;
  return list.find((d) => d.id === discId) || list[0] || DEFAULT_DISCIPLINES[0];
}

export function getEffectiveModulesForTeam(team, labSettings) {
  if (team && Array.isArray(team.customModules) && team.customModules.length > 0) {
    return [...team.customModules];
  }
  const disc = getDisciplineById(team?.disciplineId || "fodbold", labSettings);
  return [...(disc?.defaultModules || [])];
}

export function getEffectiveIpadModulesForTeam(team, labSettings) {
  const effMods = getEffectiveModulesForTeam(team, labSettings);
  const disc = getDisciplineById(team?.disciplineId, labSettings);
  if (disc && Array.isArray(disc.defaultIpadModules)) {
    return effMods.filter((id) => disc.defaultIpadModules.includes(id));
  }
  return effMods.filter((id) => isDefaultFloorIpadModule(id, labSettings));
}

export function getStandardModulesForAthlete(athlete, labSettings) {
  const tags = parseAthleteTags(athlete?.profile);
  const teams = labSettings?.teams || [];
  for (const tag of tags) {
    const team = teams.find((tm) => tm.tag.toLowerCase() === tag.toLowerCase() || tm.name.toLowerCase() === tag.toLowerCase());
    if (team) {
      return getEffectiveModulesForTeam(team, labSettings);
    }
  }
  const disc = getDisciplineById(athlete?.profile?.disciplineId || "fodbold", labSettings);
  return [...(disc?.defaultModules || ["cmj_simple"])];
}

export function isDefaultFloorIpadModule(modId, labSettings) {
  const m = getModuleById(modId, labSettings);
  if (!m) return true;
  // Pure .acp force-plate tests are normally run via Kraftplatform Live/File upload, so default OFF on hall entry iPad (coach can toggle ON anytime!)
  return m.surfaceType !== "force_plate";
}

export function getModuleEquipment(session, modId, labSettings) {
  if (session?.moduleEquipment && session.moduleEquipment[modId] !== undefined) {
    return session.moduleEquipment[modId];
  }
  if (labSettings?.defaultEquipmentByModule?.[modId]) {
    return labSettings.defaultEquipmentByModule[modId];
  }
  const mod = getModuleById(modId, labSettings);
  return mod?.defaultEquipment || "";
}

export function getKnownEquipmentForModule(modId, labSettings) {
  const mod = getModuleById(modId, labSettings);
  const cat = mod?.equipCategory || "custom";
  const list = labSettings?.knownEquipmentByCat?.[cat] || [];
  const def = mod?.defaultEquipment ? [mod.defaultEquipment] : [];
  return Array.from(new Set([...def, ...list])).filter(Boolean);
}

export function recomputeTestSessionMetrics(session, labSettings = null) {
  if (!session) return session;
  if (!session.metrics || typeof session.metrics !== "object") session.metrics = {};
  if (!session.trialsByModule || typeof session.trialsByModule !== "object") session.trialsByModule = {};
  if (!session.scalarTrials || typeof session.scalarTrials !== "object") session.scalarTrials = {};
  if (!session.scalarTrialModes || typeof session.scalarTrialModes !== "object") session.scalarTrialModes = {};
  if (!session.coupledTrials || typeof session.coupledTrials !== "object") session.coupledTrials = {};
  if (!session.coupledTrialModes || typeof session.coupledTrialModes !== "object") session.coupledTrialModes = {};
  if (!Array.isArray(session.collapsedModules)) session.collapsedModules = [];
  if (!session.moduleEquipment || typeof session.moduleEquipment !== "object") session.moduleEquipment = {};
  if (!Array.isArray(session.activeModules)) session.activeModules = [];

  const m = session.metrics;
  const bw = Number(session.weightKg) || 0;

  // Legacy migration: jump_reach_cm -> jr_both_two_standing
  if (m.jump_reach_cm !== undefined && m.jr_both_two_standing === undefined) {
    m.jr_both_two_standing = m.jump_reach_cm;
  }
  delete m.jump_reach_cm;

  // Legacy migration: split old shared cmj_height / cmj_* into strictly separate cmj_fp_* (Kraftplatform) vs cmj_mat_* (Springmåtte)
  const hasLegacyCmj = m.cmj_height !== undefined || session.scalarTrials?.cmj_height !== undefined || m.cmj_max_force_n !== undefined;
  if (hasLegacyCmj) {
    const hasFpTrials = (session.trialsByModule?.cmj_force?.trials?.length || 0) > 0;
    const hasFpSubMetrics = m.cmj_max_force_n !== undefined || m.cmj_time_flight !== undefined || m.cmj_time_con !== undefined;
    const isForcePlateOnly = hasFpTrials || hasFpSubMetrics || (session.activeModules.includes("cmj_force") && !session.activeModules.includes("cmj_simple"));

    if (isForcePlateOnly) {
      if (m.cmj_height !== undefined && m.cmj_fp_height === undefined) m.cmj_fp_height = m.cmj_height;
      if (m.cmj_time_ecc_acc !== undefined && m.cmj_fp_time_ecc_acc === undefined) m.cmj_fp_time_ecc_acc = m.cmj_time_ecc_acc;
      if (m.cmj_time_ecc_dec !== undefined && m.cmj_fp_time_ecc_dec === undefined) m.cmj_fp_time_ecc_dec = m.cmj_time_ecc_dec;
      if (m.cmj_time_con !== undefined && m.cmj_fp_time_con === undefined) m.cmj_fp_time_con = m.cmj_time_con;
      if (m.cmj_time_total !== undefined && m.cmj_fp_time_total === undefined) m.cmj_fp_time_total = m.cmj_time_total;
      if (m.cmj_time_flight !== undefined && m.cmj_fp_time_flight === undefined) m.cmj_fp_time_flight = m.cmj_time_flight;
      if (m.cmj_max_force_n !== undefined && m.cmj_fp_max_force_n === undefined) m.cmj_fp_max_force_n = m.cmj_max_force_n;
      if (m.cmj_max_pos_power !== undefined && m.cmj_fp_max_pos_power === undefined) m.cmj_fp_max_pos_power = m.cmj_max_pos_power;
      if (m.cmj_max_neg_power !== undefined && m.cmj_fp_max_neg_power === undefined) m.cmj_fp_max_neg_power = m.cmj_max_neg_power;
      if (session.scalarTrials?.cmj_height && !session.scalarTrials.cmj_fp_height) {
        session.scalarTrials.cmj_fp_height = session.scalarTrials.cmj_height;
      }
    } else if (session.activeModules.includes("cmj_simple")) {
      if (m.cmj_height !== undefined && m.cmj_mat_height === undefined) m.cmj_mat_height = m.cmj_height;
      if (session.scalarTrials?.cmj_height && !session.scalarTrials.cmj_mat_height) {
        session.scalarTrials.cmj_mat_height = session.scalarTrials.cmj_height;
      }
    }
    delete m.cmj_height;
    delete m.cmj_harman_power;
    delete m.cmj_time_ecc_acc;
    delete m.cmj_time_ecc_dec;
    delete m.cmj_time_con;
    delete m.cmj_time_total;
    delete m.cmj_time_flight;
    delete m.cmj_flight_total_ratio;
    delete m.cmj_max_force_n;
    delete m.cmj_max_pos_power;
    delete m.cmj_max_neg_power;
    if (session.scalarTrials) delete session.scalarTrials.cmj_height;
  }
  if (!Array.isArray(session.jumpReachVariants) || !session.jumpReachVariants.length) {
    const activeJr = BUILTIN_TEST_MODULES.find((x) => x.id === "jump_reach").fields
      .map((f) => f.key)
      .filter((k) => m[k] !== undefined && m[k] !== null && m[k] !== "" || (session.scalarTrials?.[k]?.length > 0));
    session.jumpReachVariants = activeJr.length ? activeJr : ["jr_both_two_standing"];
  }

  // 1. Re-evaluate any force-platform (.acp) trials
  for (const [modId, modData] of Object.entries(session.trialsByModule)) {
    const trials = Array.isArray(modData?.trials) ? modData.trials : [];
    if (!trials.length) continue;

    const modDef = getModuleById(modId, labSettings);
    const primKey = modDef?.primaryMetric || "cmj_fp_height";
    const selectionMode = modData.selectionMode || "best";

    const effBw = bw || 60;
    for (const tr of trials) {
      tr.moduleId = modId;
      let analysisRes = null;
      if (Array.isArray(tr.rowsEncoded) && tr.rowsEncoded.length) {
        analysisRes = analyzeForceTrial(tr, {
          bodyMassKg: bw || tr.bodyMassKg || 60,
          heightMode: session.heightMode || "flight",
          addBodyWeight: tr.source === "accupower-lab" ? false : Boolean(session.imtpAddBodyWeight),
          moduleId: modId
        });
        if (analysisRes) {
          tr.metrics = { ...(tr.metrics || {}), ...analysisRes.metrics };
          tr.markers = analysisRes.markers;
        }
      }
      // Bevar direkte nøgletal fra AccuPower Lab (medmindre brugeren manuelt har flyttet t0 på kurven)
      if (tr.externalMetrics && typeof tr.externalMetrics === "object" && (tr.customOnsetSec === null || tr.customOnsetSec === undefined)) {
        tr.metrics = tr.metrics || {};
        for (const [ek, ev] of Object.entries(tr.externalMetrics)) {
          if (ev !== undefined && ev !== null && Number.isFinite(Number(ev))) {
            // Respektér Svævetid vs. Impuls-valg på hop med rå kurvedata
            if (analysisRes && (session.heightMode || "flight") === "acp2" && /_height$/.test(ek)) continue;
            tr.metrics[ek] = Number(ev);
          }
        }
      }

      let qDiag = (Array.isArray(tr.rowsEncoded) && tr.rowsEncoded.length)
        ? diagnoseForceTrialQuality(tr, analysisRes, {
            moduleId: modId,
            bodyMassKg: bw || tr.bodyMassKg || effBw
          })
        : { status: "clean", hasCritical: false, hasWarn: false, issues: [] };

      if (tr.externalQuality && typeof tr.externalQuality === "object") {
        const extIssues = Array.isArray(tr.externalQuality.issues) ? tr.externalQuality.issues : [];
        const seenLow = new Set((qDiag.issues || []).map((x) => String(x.text || "").toLowerCase()));
        const mergedIssues = [...(qDiag.issues || [])];
        for (const iss of extIssues) {
          if (!iss?.text) continue;
          const sev = (iss.severity === "error" || iss.severity === "critical") ? "critical" : "warn";
          if (!seenLow.has(iss.text.toLowerCase())) {
            seenLow.add(iss.text.toLowerCase());
            mergedIssues.push({
              severity: sev,
              code: iss.code || "accupower_qc",
              text: iss.text,
              shortBadge: "AccuPower QC"
            });
          }
        }
        const hasCritical = mergedIssues.some((x) => x.severity === "critical") || tr.externalQuality.status === "error";
        const hasWarn = mergedIssues.some((x) => x.severity === "warn") || (!hasCritical && tr.externalQuality.status === "warn");
        qDiag = {
          status: hasCritical ? "critical" : hasWarn ? "warn" : "clean",
          hasCritical,
          hasWarn,
          issues: mergedIssues
        };
      }
      tr.quality = qDiag;
    }

    const primFieldDef = modDef?.fields?.find((f) => f.key === primKey);
    const { bestTrial, skippedHigherCriticalIds } = pickBestForceTrial(trials, {
      primKey,
      dir: primFieldDef?.dir || "higher"
    });
    modData.bestTrialId = bestTrial?.id || null;
    modData.skippedHigherCriticalIds = skippedHigherCriticalIds;

    if (selectionMode === "avg") {
      const validAvgPool = trials.filter((tr) => !tr?.quality?.hasCritical);
      const avgSource = validAvgPool.length > 0 ? validAvgPool : trials;
      const keys = new Set();
      avgSource.forEach((tr) => Object.keys(tr.metrics || {}).forEach((k) => keys.add(k)));
      for (const k of keys) {
        const vals = avgSource.map((tr) => Number(tr.metrics?.[k])).filter(Number.isFinite);
        if (vals.length) {
          const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
          const fieldDef = modDef?.fields?.find((f) => f.key === k);
          m[k] = +avg.toFixed(fieldDef?.dec ?? 2);
        }
      }
    } else {
      const chosen = selectionMode === "best"
        ? bestTrial
        : (trials.find((t) => t.id === selectionMode) || bestTrial);
      if (chosen?.metrics) Object.assign(m, chosen.metrics);
    }
  }

  // 2. Multi-trial scalar fields (Springmåtte, Jump & Reach, Sprint, Agility, manual IMTP) -> automatic Best or Average!
  const allMods = getAllTestModules(labSettings);
  const fieldMap = new Map();
  allMods.forEach((mod) => (mod.fields || []).forEach((f) => fieldMap.set(f.key, f)));

  for (const [fKey, arr] of Object.entries(session.scalarTrials)) {
    if (!Array.isArray(arr)) continue;
    const nums = arr
      .map((v) => (v === "" || v === null || v === undefined ? NaN : Number(String(v).replace(",", "."))))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (!nums.length) continue;
    const fDef = fieldMap.get(fKey);
    const mode = session.scalarTrialModes[fKey] || "best";
    let chosenVal;
    if (mode === "avg") {
      chosenVal = +(nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(fDef?.dec ?? 2);
    } else {
      chosenVal = fDef?.dir === "lower" ? Math.min(...nums) : Math.max(...nums);
    }
    m[fKey] = chosenVal;
    if (fKey === "imtp_max_force_kg") m.imtp_max_force_n = Math.round(chosenVal * 9.81);
    if (fKey === "imtp_max_force_n") m.imtp_max_force_kg = +(chosenVal / 9.81).toFixed(1);
  }

  // 2b. Coupled multi-gate Sprint Runs (1 løb = samlet række med 5m, 10m, 20m/30m & Max km/t!)
  for (const mod of allMods) {
    if (!mod.coupledRunTrials) continue;
    const editF = (mod.fields || []).filter((f) => f.editable && !f.derived);

    // Auto-migrate legacy per-gate scalarTrials into coupledTrials rows once if coupledTrials is not yet set
    if (!Array.isArray(session.coupledTrials[mod.id]) && session.activeModules.includes(mod.id)) {
      const hasLegacyGateTrials = editF.some((f) => Array.isArray(session.scalarTrials?.[f.key]) && session.scalarTrials[f.key].length > 0);
      if (hasLegacyGateTrials) {
        const maxLen = Math.max(2, ...editF.map((f) => (session.scalarTrials?.[f.key] || []).length));
        const migratedRuns = [];
        for (let r = 0; r < maxLen; r++) {
          const rowObj = {};
          editF.forEach((f) => {
            const v = session.scalarTrials?.[f.key]?.[r];
            rowObj[f.key] = v !== undefined && v !== null ? v : "";
          });
          migratedRuns.push(rowObj);
        }
        session.coupledTrials[mod.id] = migratedRuns;
        editF.forEach((f) => { delete session.scalarTrials[f.key]; });
      }
    }

    const runs = session.coupledTrials[mod.id];
    if (!Array.isArray(runs) || !runs.length) continue;

    // Parse valid numbers per run
    const parsedRuns = runs.map((r, idx) => {
      const vals = {};
      let any = false;
      for (const f of editF) {
        const raw = r?.[f.key];
        const n = raw === "" || raw === null || raw === undefined ? NaN : Number(String(raw).replace(",", "."));
        if (Number.isFinite(n) && n > 0) {
          vals[f.key] = n;
          any = true;
        }
      }
      return { idx, vals, any };
    }).filter((r) => r.any);

    if (!parsedRuns.length) continue;

    const cMode = session.coupledTrialModes[mod.id] || "best_run"; // 'best_run' | 'best_splits'
    const primKey = mod.primaryMetric; // 'sprint_30m' or 'sprint_20m'

    // Pick best whole run based on fastest primary distance (fallback 10m -> 5m)
    let bestRun = parsedRuns[0];
    const rankOrder = [primKey, "sprint_10m", "sprint_5m"];
    for (const cand of parsedRuns.slice(1)) {
      const rk = rankOrder.find((k) => cand.vals[k] !== undefined && bestRun.vals[k] !== undefined);
      if (rk) {
        if (cand.vals[rk] < bestRun.vals[rk]) bestRun = cand;
      } else if (cand.vals[primKey] !== undefined && bestRun.vals[primKey] === undefined) {
        bestRun = cand;
      }
    }
    session._bestCoupledRunIdx = session._bestCoupledRunIdx || {};
    session._bestCoupledRunIdx[mod.id] = bestRun.idx;

    if (cMode === "best_splits") {
      for (const f of editF) {
        const list = parsedRuns.map((r) => r.vals[f.key]).filter((v) => v !== undefined);
        if (list.length) {
          m[f.key] = f.dir === "lower" ? Math.min(...list) : Math.max(...list);
        }
      }
    } else {
      for (const f of editF) {
        if (bestRun.vals[f.key] !== undefined) {
          m[f.key] = bestRun.vals[f.key];
        }
      }
    }
  }

  const numOrNull = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(String(v).replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };

  // 3. Derived IMTP (two-way N <-> kg + relative strength)
  const legacyPullKg = numOrNull(m.pull_strength_kg);
  if (legacyPullKg !== null && legacyPullKg > 0 && numOrNull(m.imtp_max_force_kg) === null && numOrNull(m.imtp_max_force_n) === null) {
    m.imtp_max_force_kg = +legacyPullKg.toFixed(1);
  }
  delete m.pull_strength_kg;
  delete m.pull_rel_bw;

  let imtpN = numOrNull(m.imtp_max_force_n);
  let imtpKg = numOrNull(m.imtp_max_force_kg);
  if (imtpN !== null && imtpN > 0) {
    imtpKg = +(imtpN / 9.81).toFixed(1);
    m.imtp_max_force_kg = imtpKg;
    m.imtp_rel_strength = bw > 0 ? +((imtpN / 9.81) / bw).toFixed(2) : null;
  } else if (imtpKg !== null && imtpKg > 0) {
    imtpN = Math.round(imtpKg * 9.81);
    m.imtp_max_force_n = imtpN;
    m.imtp_rel_strength = bw > 0 ? +(imtpKg / bw).toFixed(2) : null;
  } else {
    m.imtp_max_force_n = null;
    m.imtp_max_force_kg = null;
    m.imtp_rel_strength = null;
  }

  // 4. Derived Jump Power & Ratios (100% adskilt: cmj_mat_* for Springmåtte vs cmj_fp_* for Kraftplatform!)
  const cmjMatH = numOrNull(m.cmj_mat_height);
  m.cmj_mat_power = (cmjMatH !== null && cmjMatH > 0 && bw > 0) ? Math.round(Math.max(0, 21.2 * cmjMatH + 23.0 * bw - 1393)) : null;

  const sjMatH = numOrNull(m.sj_mat_height);
  m.sj_mat_power = (sjMatH !== null && sjMatH > 0 && bw > 0) ? Math.round(Math.max(0, 21.2 * sjMatH + 23.0 * bw - 1393)) : null;

  const cmjFpTf = numOrNull(m.cmj_fp_time_flight);
  const cmjFpTt = numOrNull(m.cmj_fp_time_total);
  if (cmjFpTf !== null && cmjFpTt !== null && cmjFpTt > 0) m.cmj_fp_flight_total_ratio = +(cmjFpTf / cmjFpTt).toFixed(2);

  const abTf = numOrNull(m.abalakov_fp_time_flight);
  const abTt = numOrNull(m.abalakov_fp_time_total);
  if (abTf !== null && abTt !== null && abTt > 0) m.abalakov_fp_flight_total_ratio = +(abTf / abTt).toFixed(2);

  const sjTf = numOrNull(m.sj_fp_time_flight);
  const sjTc = numOrNull(m.sj_fp_time_con);
  if (sjTf !== null && sjTc !== null && sjTc > 0) m.sj_fp_flight_con_ratio = +(sjTf / sjTc).toFixed(2);

  const cmjFpMaxF = numOrNull(m.cmj_fp_max_force_n);
  m.dsi_ratio = (cmjFpMaxF !== null && cmjFpMaxF > 0 && imtpN !== null && imtpN > 0) ? +(cmjFpMaxF / imtpN).toFixed(2) : null;

  const djH = numOrNull(m.dj_height);
  const djCt = numOrNull(m.dj_contact_time);
  const djFt = numOrNull(m.dj_flight_time);
  if (djFt !== null && djCt !== null && djCt > 0) m.dj_flight_contact_ratio = +(djFt / djCt).toFixed(2);
  if (djH !== null && djCt !== null && djCt > 0) m.dj_rsi = +((djH / 100) / djCt).toFixed(2);

  const djMatH = numOrNull(m.dj_mat_height);
  const djMatCt = numOrNull(m.dj_mat_contact_time);
  const djMatFt = numOrNull(m.dj_mat_flight_time);
  if (djMatH !== null && djMatCt !== null && djMatCt > 0) {
    m.dj_mat_rsi = +((djMatH / 100) / djMatCt).toFixed(2);
  } else if (djMatFt !== null && djMatCt !== null && djMatCt > 0) {
    m.dj_mat_rsi = +(djMatFt / djMatCt).toFixed(2);
  }

  // 5. Sprint & Agility
  const t5 = numOrNull(m.sprint_5m);
  m.sprint_5m_power = (t5 !== null && t5 > 0.3 && bw > 0) ? Math.round(25 * bw / (t5 ** 3)) : null;

  const agR = numOrNull(m.agility_right);
  const agL = numOrNull(m.agility_left);
  m.agility_asym_pct = (agR !== null && agL !== null && agR > 0 && agL > 0)
    ? +((Math.abs(agR - agL) / Math.min(agR, agL)) * 100).toFixed(1)
    : null;

  const p5R = numOrNull(m.ag5105_right);
  const p5L = numOrNull(m.ag5105_left);
  if (p5R !== null && p5R > 0 && p5L !== null && p5L > 0) {
    m.ag5105_best = +Math.min(p5R, p5L).toFixed(2);
    m.ag5105_asym_pct = +((Math.abs(p5R - p5L) / Math.min(p5R, p5L)) * 100).toFixed(1);
  } else if (p5R !== null && p5R > 0) {
    m.ag5105_best = +p5R.toFixed(2);
    m.ag5105_asym_pct = null;
  } else if (p5L !== null && p5L > 0) {
    m.ag5105_best = +p5L.toFixed(2);
    m.ag5105_asym_pct = null;
  } else {
    m.ag5105_best = null;
    m.ag5105_asym_pct = null;
  }

  // 6. Yo-Yo IR1 & IR2: Two-way sync between Trin + Shuttles <-> Antal meter + Kondital!
  let ir1M = numOrNull(m.yoyo_ir1_m);
  const ir1Lv = numOrNull(m.yoyo_ir1_level);
  const ir1Sh = numOrNull(m.yoyo_ir1_shuttle);
  if (ir1M === null && ir1Lv !== null) {
    ir1M = yoyoLevelShuttleToMeters("ir1", ir1Lv, ir1Sh || 1);
    if (ir1M !== null) m.yoyo_ir1_m = ir1M;
  } else if (ir1M !== null && ir1M > 0 && ir1Lv === null) {
    const ls = yoyoMetersToLevelShuttle("ir1", ir1M);
    if (ls) { m.yoyo_ir1_level = ls.level; m.yoyo_ir1_shuttle = ls.shuttle; }
  }
  m.yoyo_ir1_vo2 = ir1M !== null && ir1M > 0 ? +(ir1M * 0.0084 + 36.4).toFixed(1) : null;

  let ir2M = numOrNull(m.yoyo_ir2_m);
  const ir2Lv = numOrNull(m.yoyo_ir2_level);
  const ir2Sh = numOrNull(m.yoyo_ir2_shuttle);
  if (ir2M === null && ir2Lv !== null) {
    ir2M = yoyoLevelShuttleToMeters("ir2", ir2Lv, ir2Sh || 1);
    if (ir2M !== null) m.yoyo_ir2_m = ir2M;
  } else if (ir2M !== null && ir2M > 0 && ir2Lv === null) {
    const ls = yoyoMetersToLevelShuttle("ir2", ir2M);
    if (ls) { m.yoyo_ir2_level = ls.level; m.yoyo_ir2_shuttle = ls.shuttle; }
  }
  m.yoyo_ir2_vo2 = ir2M !== null && ir2M > 0 ? +(ir2M * 0.0136 + 45.3).toFixed(1) : null;

  session._metricsReadyV36 = true;
  session._flightWindowFixedV44 = true;
  return session;
}

export function createNewTestSession(athlete, labSettings, overrides = {}) {
  const existing = athlete?.tests || [];
  const nextNum = existing.length + 1;
  const lastTest = existing[existing.length - 1] || null;
  const todayIso = new Date().toISOString().slice(0, 10);
  const stdModules = overrides.activeModules || getStandardModulesForAthlete(athlete, labSettings);

  const moduleEquipment = {};
  for (const mid of stdModules) {
    moduleEquipment[mid] = lastTest?.moduleEquipment?.[mid]
      ?? labSettings?.defaultEquipmentByModule?.[mid]
      ?? getModuleById(mid, labSettings)?.defaultEquipment
      ?? "";
  }

  const session = {
    id: uid("tst"),
    updatedAt: Date.now(),
    name: overrides.name || `Test #${nextNum}`,
    roundLabel: overrides.roundLabel || "",
    date: overrides.date || todayIso,
    weightKg: overrides.weightKg ?? lastTest?.weightKg ?? "",
    heightCm: overrides.heightCm ?? lastTest?.heightCm ?? "",
    invalidTest: false,
    heightMode: "flight",
    imtpAddBodyWeight: false,
    comment: overrides.comment || "",
    equipment: {
      tester: overrides.tester ?? labSettings?.lastTester ?? ""
    },
    moduleEquipment,
    jumpReachVariants: lastTest?.jumpReachVariants ? [...lastTest.jumpReachVariants] : ["jr_both_two_standing"],
    activeModules: [...new Set(stdModules)],
    metrics: { ...(overrides.metrics || {}) },
    scalarTrials: {},
    scalarTrialModes: {},
    coupledTrials: {},
    coupledTrialModes: {},
    collapsedModules: [],
    trialsByModule: {}
  };
  return recomputeTestSessionMetrics(session, labSettings);
}

const SEED_IMTP_ROWS = ["0.000|-0.4|-0.4|0.0000|0.0", "0.010|-0.4|-0.4|0.0000|0.0", "0.020|-0.4|-0.4|0.0000|0.0", "0.030|-0.4|4.0|0.0000|0.0", "0.040|-0.9|-0.4|0.0000|0.0", "0.050|-2.2|4.0|0.0000|0.0", "0.060|-4.0|-9.8|0.0000|0.0", "0.070|-4.5|-0.4|0.0000|0.0", "0.080|-4.5|-5.4|0.0000|0.0", "0.090|-4.5|-0.4|0.0000|0.0", "0.100|-4.5|-0.4|0.0000|0.0", "0.110|-4.5|-0.4|0.0000|0.0", "0.120|-5.4|-5.4|0.0000|0.0", "0.130|-5.8|-5.4|0.0000|0.0", "0.140|-5.8|-5.4|0.0000|0.0", "0.150|-5.8|-5.4|0.0000|0.0", "0.160|-5.8|-5.4|0.0000|0.0", "0.170|-5.4|-5.4|0.0000|0.0", "0.180|-5.4|-5.4|0.0000|0.0", "0.190|-5.4|-5.4|0.0000|0.0", "0.200|-5.4|-5.4|0.0000|0.0", "0.210|-4.9|-5.4|0.0000|0.0", "0.220|-4.5|-5.4|0.0000|0.0", "0.230|-4.0|-5.4|0.0000|0.0", "0.240|-2.7|-0.4|0.0000|0.0", "0.250|-1.8|-0.4|0.0000|0.0", "0.260|-1.3|-0.4|0.0000|0.0", "0.270|-1.8|-0.4|0.0000|0.0", "0.280|-2.7|-0.4|0.0000|0.0", "0.290|-4.0|-5.4|0.0000|0.0", "0.300|-4.9|-5.4|0.0000|0.0", "0.310|-5.8|-5.4|0.0000|0.0", "0.320|-6.2|-5.4|0.0000|0.0", "0.330|-6.7|-5.4|0.0000|0.0", "0.340|-8.0|-9.8|0.0000|0.0", "0.350|-8.9|-9.8|0.0000|0.0", "0.360|-9.4|-9.8|0.0000|0.0", "0.370|-9.8|-9.8|0.0000|0.0", "0.380|-9.8|-9.8|0.0000|0.0", "0.390|-10.3|-9.8|0.0000|0.0", "0.400|-10.3|-9.8|0.0000|0.0", "0.410|-11.1|-9.8|0.0000|0.0", "0.420|-12.0|-14.3|0.0000|0.0", "0.430|-12.5|-9.8|0.0000|0.0", "0.440|-13.4|-14.3|0.0000|0.0", "0.450|-13.8|-14.3|0.0000|0.0", "0.460|-13.8|-14.3|0.0000|0.0", "0.470|-13.8|-14.3|0.0000|0.0", "0.480|-13.8|-14.3|0.0000|0.0", "0.490|-13.8|-14.3|0.0000|0.0", "0.500|-12.9|-14.3|0.0000|0.0", "0.510|-11.6|-14.3|0.0000|0.0", "0.520|-8.9|-9.8|0.0000|0.0", "0.530|-4.5|-9.4|0.0000|0.0", "0.540|2.2|-4.9|0.0000|0.0", "0.550|12.5|4.0|0.0000|0.0", "0.560|28.1|22.3|0.0000|0.0", "0.570|47.7|40.6|0.0000|0.0", "0.580|73.1|58.9|0.0000|0.0", "0.590|104.8|95.4|0.0000|0.0", "0.600|142.7|131.5|0.0000|0.0", "0.610|185.1|177.5|0.0000|0.0", "0.620|231.9|227.4|0.0000|0.0", "0.630|283.2|272.9|0.0000|0.0", "0.640|337.6|336.7|0.0000|0.0", "0.650|395.1|387.0|0.0000|0.0", "0.660|456.2|450.8|0.0000|0.0", "0.670|520.4|514.1|0.0000|0.0", "0.680|586.8|587.3|0.0000|0.0", "0.690|654.6|650.6|0.0000|0.0", "0.700|724.2|723.7|0.0000|0.0", "0.710|794.2|796.4|0.0000|0.0", "0.720|863.3|874.0|0.0000|0.0", "0.730|927.5|942.2|0.0000|0.0", "0.740|985.5|1001.5|0.0000|0.0", "0.750|1035.8|1056.4|0.0000|0.0", "0.760|1077.8|1097.4|0.0000|0.0", "0.770|1110.3|1133.9|0.0000|0.0", "0.780|1132.6|1156.7|0.0000|0.0", "0.790|1146.0|1161.1|0.0000|0.0", "0.800|1153.1|1156.2|0.0000|0.0", "0.810|1158.9|1160.3|0.0000|0.0", "0.820|1165.2|1159.8|0.0000|0.0", "0.830|1173.6|1173.2|0.0000|0.0", "0.840|1184.3|1176.8|0.0000|0.0", "0.850|1197.7|1199.0|0.0000|0.0", "0.860|1212.0|1212.4|0.0000|0.0", "0.870|1227.6|1220.9|0.0000|0.0", "0.880|1247.2|1239.2|0.0000|0.0", "0.890|1269.9|1275.3|0.0000|0.0", "0.900|1290.9|1307.0|0.0000|0.0", "0.910|1306.1|1325.2|0.0000|0.0", "0.920|1314.1|1325.2|0.0000|0.0", "0.930|1316.8|1329.7|0.0000|0.0", "0.940|1315.0|1320.3|0.0000|0.0", "0.950|1310.1|1311.4|0.0000|0.0", "0.960|1306.5|1297.6|0.0000|0.0", "0.970|1306.5|1298.0|0.0000|0.0", "0.980|1311.0|1311.4|0.0000|0.0", "0.990|1315.9|1320.8|0.0000|0.0", "1.000|1320.8|1321.2|0.0000|0.0", "1.010|1326.1|1326.1|0.0000|0.0", "1.020|1330.6|1340.4|0.0000|0.0", "1.030|1331.9|1336.4|0.0000|0.0", "1.040|1331.0|1332.8|0.0000|0.0", "1.050|1330.1|1328.4|0.0000|0.0", "1.060|1331.0|1328.8|0.0000|0.0", "1.070|1335.1|1324.3|0.0000|0.0", "1.080|1343.1|1337.7|0.0000|0.0", "1.090|1353.8|1351.1|0.0000|0.0", "1.100|1366.7|1364.9|0.0000|0.0", "1.110|1380.5|1378.3|0.0000|0.0", "1.120|1395.2|1401.0|0.0000|0.0", "1.130|1406.8|1423.8|0.0000|0.0", "1.140|1412.2|1423.8|0.0000|0.0", "1.150|1411.3|1423.8|0.0000|0.0", "1.160|1406.0|1405.5|0.0000|0.0", "1.170|1398.8|1396.1|0.0000|0.0", "1.180|1392.6|1391.7|0.0000|0.0", "1.190|1387.2|1378.3|0.0000|0.0", "1.200|1386.3|1373.4|0.0000|0.0", "1.210|1389.9|1382.3|0.0000|0.0", "1.220|1395.7|1400.6|0.0000|0.0", "1.230|1400.2|1404.6|0.0000|0.0", "1.240|1404.2|1404.6|0.0000|0.0", "1.250|1407.7|1413.5|0.0000|0.0", "1.260|1410.0|1413.5|0.0000|0.0", "1.270|1411.7|1413.5|0.0000|0.0", "1.280|1413.5|1408.6|0.0000|0.0", "1.290|1417.5|1413.1|0.0000|0.0", "1.300|1424.7|1422.0|0.0000|0.0", "1.310|1433.2|1435.4|0.0000|0.0", "1.320|1442.1|1444.7|0.0000|0.0", "1.330|1451.0|1453.7|0.0000|0.0", "1.340|1458.6|1467.0|0.0000|0.0", "1.350|1464.4|1471.5|0.0000|0.0", "1.360|1468.8|1467.0|0.0000|0.0", "1.370|1472.4|1476.4|0.0000|0.0", "1.380|1475.1|1480.9|0.0000|0.0", "1.390|1475.1|1476.0|0.0000|0.0", "1.400|1475.1|1476.0|0.0000|0.0", "1.410|1474.2|1476.0|0.0000|0.0", "1.420|1472.8|1471.5|0.0000|0.0", "1.430|1472.4|1462.1|0.0000|0.0", "1.440|1476.0|1476.0|0.0000|0.0", "1.450|1481.8|1480.4|0.0000|0.0", "1.460|1488.4|1494.2|0.0000|0.0", "1.470|1493.8|1494.2|0.0000|0.0", "1.480|1500.5|1499.1|0.0000|0.0", "1.490|1507.6|1513.0|0.0000|0.0", "1.500|1513.0|1521.9|0.0000|0.0", "1.510|1515.6|1517.9|0.0000|0.0", "1.520|1517.0|1522.3|0.0000|0.0", "1.530|1517.4|1517.9|0.0000|0.0", "1.540|1517.0|1522.3|0.0000|0.0", "1.550|1515.6|1517.4|0.0000|0.0", "1.560|1513.4|1513.0|0.0000|0.0", "1.570|1513.0|1504.1|0.0000|0.0", "1.580|1517.0|1508.1|0.0000|0.0", "1.590|1525.5|1521.9|0.0000|0.0", "1.600|1535.7|1535.7|0.0000|0.0", "1.610|1545.5|1550.0|0.0000|0.0", "1.620|1554.0|1558.9|0.0000|0.0", "1.630|1559.8|1563.8|0.0000|0.0", "1.640|1562.0|1573.2|0.0000|0.0", "1.650|1560.2|1568.3|0.0000|0.0", "1.660|1554.9|1568.3|0.0000|0.0", "1.670|1545.5|1550.0|0.0000|0.0", "1.680|1533.9|1536.6|0.0000|0.0", "1.690|1521.9|1517.9|0.0000|0.0", "1.700|1510.7|1504.1|0.0000|0.0", "1.710|1503.6|1494.7|0.0000|0.0", "1.720|1500.5|1489.8|0.0000|0.0", "1.730|1503.6|1494.2|0.0000|0.0", "1.740|1510.7|1512.5|0.0000|0.0", "1.750|1518.8|1521.9|0.0000|0.0", "1.760|1525.5|1526.8|0.0000|0.0", "1.770|1532.1|1535.7|0.0000|0.0", "1.780|1537.9|1540.6|0.0000|0.0", "1.790|1541.5|1545.5|0.0000|0.0", "1.800|1542.8|1545.5|0.0000|0.0", "1.810|1543.3|1545.5|0.0000|0.0", "1.820|1543.7|1545.5|0.0000|0.0", "1.830|1543.7|1545.5|0.0000|0.0", "1.840|1542.8|1545.1|0.0000|0.0", "1.850|1542.0|1531.3|0.0000|0.0", "1.860|1544.6|1535.7|0.0000|0.0", "1.870|1551.3|1554.0|0.0000|0.0", "1.880|1557.6|1562.9|0.0000|0.0", "1.890|1562.0|1562.9|0.0000|0.0", "1.900|1564.7|1572.3|0.0000|0.0", "1.910|1564.7|1572.3|0.0000|0.0", "1.920|1561.6|1567.8|0.0000|0.0", "1.930|1555.3|1558.5|0.0000|0.0", "1.940|1548.6|1540.6|0.0000|0.0", "1.950|1544.2|1544.6|0.0000|0.0", "1.960|1540.6|1540.2|0.0000|0.0", "1.970|1536.6|1530.8|0.0000|0.0", "1.980|1534.8|1530.8|0.0000|0.0", "1.990|1535.3|1530.8|0.0000|0.0", "2.000|1537.5|1535.3|0.0000|0.0", "2.010|1540.6|1535.3|0.0000|0.0", "2.020|1546.0|1540.2|0.0000|0.0", "2.030|1554.0|1549.1|0.0000|0.0", "2.040|1562.9|1567.4|0.0000|0.0", "2.050|1570.0|1581.2|0.0000|0.0", "2.060|1572.3|1581.2|0.0000|0.0", "2.070|1570.5|1576.7|0.0000|0.0", "2.080|1566.0|1567.4|0.0000|0.0", "2.090|1561.6|1567.4|0.0000|0.0", "2.100|1555.8|1553.5|0.0000|0.0", "2.110|1550.4|1544.6|0.0000|0.0", "2.120|1548.2|1544.6|0.0000|0.0", "2.130|1548.2|1549.1|0.0000|0.0", "2.140|1548.2|1544.2|0.0000|0.0", "2.150|1549.5|1544.2|0.0000|0.0", "2.160|1552.7|1553.5|0.0000|0.0", "2.170|1554.9|1558.0|0.0000|0.0", "2.180|1556.7|1562.5|0.0000|0.0", "2.190|1555.8|1562.9|0.0000|0.0", "2.200|1553.1|1553.5|0.0000|0.0", "2.210|1550.9|1549.1|0.0000|0.0", "2.220|1548.6|1554.0|0.0000|0.0", "2.230|1546.4|1549.1|0.0000|0.0", "2.240|1543.7|1544.6|0.0000|0.0", "2.250|1541.5|1540.2|0.0000|0.0", "2.260|1541.1|1535.3|0.0000|0.0", "2.270|1542.8|1539.7|0.0000|0.0", "2.280|1546.4|1549.1|0.0000|0.0", "2.290|1550.9|1557.6|0.0000|0.0", "2.300|1555.3|1557.6|0.0000|0.0", "2.310|1558.9|1562.5|0.0000|0.0", "2.320|1561.1|1562.5|0.0000|0.0", "2.330|1562.9|1562.5|0.0000|0.0", "2.340|1564.7|1566.9|0.0000|0.0", "2.350|1566.5|1571.8|0.0000|0.0", "2.360|1567.4|1571.8|0.0000|0.0", "2.370|1565.6|1571.8|0.0000|0.0", "2.380|1562.0|1562.9|0.0000|0.0", "2.390|1558.5|1553.5|0.0000|0.0", "2.400|1555.8|1553.5|0.0000|0.0", "2.410|1554.0|1558.0|0.0000|0.0", "2.420|1552.7|1548.6|0.0000|0.0", "2.430|1554.0|1544.2|0.0000|0.0", "2.440|1558.5|1558.0|0.0000|0.0", "2.450|1563.4|1566.9|0.0000|0.0", "2.460|1567.4|1566.9|0.0000|0.0", "2.470|1572.3|1571.8|0.0000|0.0", "2.480|1578.1|1581.2|0.0000|0.0", "2.490|1582.5|1590.1|0.0000|0.0", "2.500|1584.3|1594.6|0.0000|0.0", "2.510|1582.5|1585.7|0.0000|0.0", "2.520|1578.5|1585.7|0.0000|0.0", "2.530|1573.6|1576.3|0.0000|0.0", "2.540|1569.6|1567.4|0.0000|0.0", "2.550|1568.3|1562.5|0.0000|0.0", "2.560|1570.5|1566.9|0.0000|0.0", "2.570|1575.0|1576.3|0.0000|0.0", "2.580|1580.3|1576.3|0.0000|0.0", "2.590|1587.0|1589.7|0.0000|0.0", "2.600|1594.1|1599.0|0.0000|0.0", "2.610|1598.6|1603.5|0.0000|0.0", "2.620|1599.9|1608.4|0.0000|0.0", "2.630|1599.0|1608.4|0.0000|0.0", "2.640|1595.5|1594.6|0.0000|0.0", "2.650|1591.9|1590.6|0.0000|0.0", "2.660|1588.8|1594.6|0.0000|0.0", "2.670|1585.2|1585.7|0.0000|0.0", "2.680|1583.4|1580.7|0.0000|0.0", "2.690|1583.9|1580.7|0.0000|0.0", "2.700|1586.5|1585.2|0.0000|0.0", "2.710|1591.4|1589.7|0.0000|0.0", "2.720|1598.1|1594.1|0.0000|0.0", "2.730|1605.3|1607.9|0.0000|0.0", "2.740|1611.5|1612.4|0.0000|0.0", "2.750|1616.4|1626.2|0.0000|0.0", "2.760|1618.2|1621.8|0.0000|0.0", "2.770|1618.2|1622.2|0.0000|0.0", "2.780|1616.4|1617.3|0.0000|0.0", "2.790|1614.2|1612.9|0.0000|0.0", "2.800|1614.2|1617.3|0.0000|0.0", "2.810|1614.2|1617.8|0.0000|0.0", "2.820|1612.9|1612.9|0.0000|0.0", "2.830|1612.0|1612.9|0.0000|0.0", "2.840|1610.2|1612.9|0.0000|0.0", "2.850|1609.3|1603.5|0.0000|0.0", "2.860|1611.5|1603.5|0.0000|0.0", "2.870|1616.9|1612.4|0.0000|0.0", "2.880|1624.9|1621.8|0.0000|0.0", "2.890|1633.4|1635.1|0.0000|0.0", "2.900|1640.9|1644.5|0.0000|0.0", "2.910|1646.3|1653.9|0.0000|0.0", "2.920|1647.6|1662.8|0.0000|0.0", "2.930|1644.1|1649.4|0.0000|0.0", "2.940|1636.9|1635.6|0.0000|0.0", "2.950|1628.0|1631.1|0.0000|0.0", "2.960|1619.5|1617.3|0.0000|0.0", "2.970|1612.4|1607.9|0.0000|0.0", "2.980|1607.9|1594.1|0.0000|0.0", "2.990|1608.8|1594.1|0.0000|0.0", "3.000|1615.1|1612.4|0.0000|0.0", "3.010|1622.2|1630.7|0.0000|0.0", "3.020|1627.6|1630.7|0.0000|0.0", "3.030|1629.8|1635.6|0.0000|0.0", "3.040|1629.4|1635.1|0.0000|0.0", "3.050|1627.1|1631.1|0.0000|0.0", "3.060|1623.6|1631.1|0.0000|0.0", "3.070|1619.1|1612.9|0.0000|0.0", "3.080|1616.4|1617.3|0.0000|0.0", "3.090|1614.6|1617.3|0.0000|0.0", "3.100|1612.0|1612.4|0.0000|0.0", "3.110|1608.8|1612.4|0.0000|0.0", "3.120|1606.2|1603.0|0.0000|0.0", "3.130|1604.8|1603.0|0.0000|0.0", "3.140|1605.3|1603.0|0.0000|0.0", "3.150|1606.6|1607.9|0.0000|0.0", "3.160|1608.4|1607.9|0.0000|0.0", "3.170|1610.6|1607.9|0.0000|0.0", "3.180|1613.3|1616.9|0.0000|0.0", "3.190|1615.5|1616.9|0.0000|0.0", "3.200|1617.8|1621.8|0.0000|0.0", "3.210|1620.0|1621.8|0.0000|0.0", "3.220|1622.2|1621.8|0.0000|0.0", "3.230|1623.1|1635.6|0.0000|0.0", "3.240|1619.5|1621.8|0.0000|0.0", "3.250|1615.1|1612.4|0.0000|0.0", "3.260|1612.9|1607.9|0.0000|0.0", "3.270|1612.4|1607.9|0.0000|0.0", "3.280|1614.2|1607.9|0.0000|0.0", "3.290|1618.2|1621.8|0.0000|0.0", "3.300|1623.1|1621.8|0.0000|0.0", "3.310|1628.0|1626.2|0.0000|0.0", "3.320|1632.5|1640.1|0.0000|0.0", "3.330|1633.8|1644.5|0.0000|0.0", "3.340|1632.5|1631.1|0.0000|0.0", "3.350|1631.1|1631.1|0.0000|0.0", "3.360|1630.7|1622.2|0.0000|0.0", "3.370|1633.4|1636.0|0.0000|0.0", "3.380|1635.6|1640.1|0.0000|0.0", "3.390|1638.3|1635.6|0.0000|0.0", "3.400|1641.8|1640.1|0.0000|0.0", "3.410|1646.7|1644.5|0.0000|0.0", "3.420|1652.5|1644.5|0.0000|0.0", "3.430|1658.8|1667.3|0.0000|0.0", "3.440|1662.8|1667.3|0.0000|0.0", "3.450|1664.6|1667.3|0.0000|0.0", "3.460|1664.1|1667.3|0.0000|0.0", "3.470|1661.9|1667.3|0.0000|0.0", "3.480|1658.8|1662.8|0.0000|0.0", "3.490|1655.2|1653.9|0.0000|0.0", "3.500|1652.5|1658.3|0.0000|0.0", "3.510|1648.5|1645.0|0.0000|0.0", "3.520|1645.9|1640.5|0.0000|0.0", "3.530|1645.9|1635.6|0.0000|0.0", "3.540|1649.9|1644.5|0.0000|0.0", "3.550|1656.1|1653.9|0.0000|0.0", "3.560|1663.7|1667.3|0.0000|0.0", "3.570|1670.4|1676.6|0.0000|0.0", "3.580|1673.9|1686.0|0.0000|0.0", "3.590|1673.1|1681.1|0.0000|0.0", "3.600|1669.5|1676.6|0.0000|0.0", "3.610|1663.7|1663.2|0.0000|0.0", "3.620|1658.8|1658.3|0.0000|0.0", "3.630|1653.4|1658.3|0.0000|0.0", "3.640|1648.5|1640.1|0.0000|0.0", "3.650|1647.2|1640.1|0.0000|0.0", "3.660|1648.5|1644.5|0.0000|0.0", "3.670|1652.1|1653.9|0.0000|0.0", "3.680|1656.1|1658.3|0.0000|0.0", "3.690|1659.7|1658.3|0.0000|0.0", "3.700|1662.3|1671.7|0.0000|0.0", "3.710|1662.3|1672.2|0.0000|0.0", "3.720|1657.9|1667.3|0.0000|0.0", "3.730|1650.8|1653.9|0.0000|0.0", "3.740|1642.3|1649.0|0.0000|0.0", "3.750|1632.9|1626.2|0.0000|0.0", "3.760|1625.8|1617.3|0.0000|0.0", "3.770|1622.2|1617.3|0.0000|0.0", "3.780|1621.8|1617.3|0.0000|0.0", "3.790|1623.6|1621.8|0.0000|0.0", "3.800|1626.7|1621.8|0.0000|0.0", "3.810|1631.6|1631.1|0.0000|0.0", "3.820|1637.4|1631.1|0.0000|0.0", "3.830|1644.5|1645.0|0.0000|0.0", "3.840|1651.6|1662.8|0.0000|0.0", "3.850|1655.7|1667.7|0.0000|0.0", "3.860|1654.8|1662.8|0.0000|0.0", "3.870|1650.3|1662.8|0.0000|0.0", "3.880|1641.8|1644.5|0.0000|0.0", "3.890|1633.4|1631.1|0.0000|0.0", "3.900|1625.8|1626.2|0.0000|0.0", "3.910|1620.0|1617.3|0.0000|0.0", "3.920|1616.9|1608.4|0.0000|0.0", "3.930|1616.4|1617.3|0.0000|0.0", "3.940|1616.9|1617.3|0.0000|0.0", "3.950|1616.9|1617.3|0.0000|0.0", "3.960|1616.9|1617.8|0.0000|0.0", "3.970|1616.0|1622.2|0.0000|0.0", "3.980|1613.7|1613.3|0.0000|0.0", "3.990|1612.0|1608.8|0.0000|0.0", "4.000|1612.0|1613.3|0.0000|0.0", "4.010|1612.9|1608.8|0.0000|0.0", "4.020|1616.0|1608.8|0.0000|0.0", "4.030|1620.0|1622.7|0.0000|0.0", "4.040|1623.1|1631.6|0.0000|0.0", "4.050|1625.3|1622.7|0.0000|0.0", "4.060|1628.0|1636.0|0.0000|0.0", "4.070|1629.4|1627.1|0.0000|0.0", "4.080|1631.1|1636.0|0.0000|0.0", "4.090|1631.6|1636.0|0.0000|0.0", "4.100|1630.7|1627.1|0.0000|0.0", "4.110|1631.1|1636.0|0.0000|0.0", "4.120|1631.1|1631.6|0.0000|0.0", "4.130|1630.7|1631.6|0.0000|0.0", "4.140|1629.8|1636.5|0.0000|0.0", "4.150|1627.6|1631.6|0.0000|0.0", "4.160|1624.0|1622.7|0.0000|0.0", "4.170|1619.5|1627.1|0.0000|0.0", "4.180|1615.5|1609.3|0.0000|0.0", "4.190|1613.3|1609.3|0.0000|0.0", "4.200|1614.2|1609.3|0.0000|0.0", "4.210|1616.9|1613.7|0.0000|0.0", "4.220|1620.4|1622.7|0.0000|0.0", "4.230|1624.0|1622.7|0.0000|0.0", "4.240|1627.6|1627.1|0.0000|0.0", "4.250|1632.0|1636.5|0.0000|0.0", "4.260|1635.6|1640.9|0.0000|0.0", "4.270|1636.0|1645.4|0.0000|0.0", "4.280|1633.4|1636.0|0.0000|0.0", "4.290|1629.4|1631.6|0.0000|0.0", "4.300|1623.6|1631.6|0.0000|0.0", "4.310|1615.1|1622.2|0.0000|0.0", "4.320|1605.7|1595.0|0.0000|0.0", "4.330|1599.9|1590.6|0.0000|0.0", "4.340|1597.2|1595.0|0.0000|0.0", "4.350|1595.9|1595.0|0.0000|0.0", "4.360|1594.6|1595.0|0.0000|0.0", "4.370|1592.8|1599.5|0.0000|0.0", "4.380|1588.8|1599.5|0.0000|0.0", "4.390|1579.4|1599.9|0.0000|0.0", "4.400|1560.7|1581.2|0.0000|0.0", "4.410|1532.6|1554.0|0.0000|0.0", "4.420|1495.6|1513.0|0.0000|0.0", "4.430|1452.3|1462.6|0.0000|0.0", "4.440|1405.1|1417.1|0.0000|0.0", "4.450|1353.8|1362.7|0.0000|0.0", "4.460|1298.5|1299.4|0.0000|0.0", "4.470|1244.1|1236.5|0.0000|0.0", "4.480|1192.8|1191.5|0.0000|0.0", "4.490|1142.9|1146.9|0.0000|0.0", "4.500|1092.0|1092.0|0.0000|0.0", "4.510|1042.1|1046.5|0.0000|0.0", "4.520|990.4|992.1|0.0000|0.0", "4.530|936.9|932.8|0.0000|0.0", "4.540|884.2|882.5|0.0000|0.0", "4.550|831.6|841.4|0.0000|0.0", "4.560|776.3|782.1|0.0000|0.0", "4.570|718.8|718.4|0.0000|0.0", "4.580|661.3|659.1|0.0000|0.0", "4.590|604.7|609.1|0.0000|0.0", "4.600|548.5|536.9|0.0000|0.0", "4.610|495.9|482.0|0.0000|0.0", "4.620|448.1|441.4|0.0000|0.0", "4.630|404.4|396.0|0.0000|0.0", "4.640|364.3|359.4|0.0000|0.0", "4.650|325.5|327.7|0.0000|0.0", "4.660|287.6|282.3|0.0000|0.0", "4.670|251.9|240.8|0.0000|0.0", "4.680|220.3|208.7|0.0000|0.0", "4.690|194.0|185.9|0.0000|0.0", "4.700|172.1|167.7|0.0000|0.0", "4.710|153.4|149.4|0.0000|0.0", "4.720|137.3|140.5|0.0000|0.0", "4.730|121.3|126.6|0.0000|0.0", "4.740|104.8|108.4|0.0000|0.0", "4.750|87.0|90.1|0.0000|0.0", "4.760|67.8|71.8|0.0000|0.0", "4.770|47.3|48.6|0.0000|0.0", "4.780|27.6|21.0|0.0000|0.0", "4.790|11.6|2.7|0.0000|0.0", "4.800|-0.4|-11.1|0.0000|0.0", "4.810|-6.7|-11.1|0.0000|0.0", "4.820|-8.5|-16.1|0.0000|0.0", "4.830|-6.7|-6.7|0.0000|0.0", "4.840|-3.1|-6.7|0.0000|0.0", "4.850|0.4|6.7|0.0000|0.0", "4.860|0.9|11.6|0.0000|0.0", "4.870|-1.8|2.2|0.0000|0.0", "4.880|-6.7|-2.7|0.0000|0.0", "4.890|-13.4|-11.6|0.0000|0.0", "4.900|-20.5|-29.9|0.0000|0.0", "4.910|-25.0|-30.3|0.0000|0.0", "4.920|-27.2|-29.9|0.0000|0.0", "4.930|-28.1|-30.3|0.0000|0.0", "4.940|-26.3|-30.3|0.0000|0.0", "4.950|-23.2|-25.4|0.0000|0.0", "4.960|-19.6|-21.0|0.0000|0.0", "4.970|-16.1|-12.0|0.0000|0.0", "4.980|-14.3|-12.0|0.0000|0.0", "4.990|-14.3|-7.6|0.0000|0.0", "5.000|-15.6|-12.0|0.0000|0.0", "5.010|-17.8|-21.0|0.0000|0.0", "5.020|-18.7|-16.5|0.0000|0.0", "5.030|-18.7|-25.4|0.0000|0.0", "5.040|-16.1|-21.0|0.0000|0.0", "5.050|-10.7|-16.5|0.0000|0.0", "5.060|-3.6|-2.7|0.0000|0.0", "5.070|4.0|6.2|0.0000|0.0", "5.080|10.3|15.6|0.0000|0.0", "5.090|15.6|20.1|0.0000|0.0", "5.100|19.6|24.5|0.0000|0.0", "5.110|22.3|24.5|0.0000|0.0", "5.120|24.5|25.0|0.0000|0.0", "5.130|27.6|25.0|0.0000|0.0", "5.140|31.2|33.9|0.0000|0.0", "5.150|33.9|38.3|0.0000|0.0", "5.160|36.1|38.3|0.0000|0.0", "5.170|38.3|33.9|0.0000|0.0", "5.180|41.5|38.8|0.0000|0.0", "5.190|45.9|43.3|0.0000|0.0", "5.200|49.9|52.6|0.0000|0.0", "5.210|53.1|52.6|0.0000|0.0", "5.220|55.3|57.5|0.0000|0.0", "5.230|57.1|57.5|0.0000|0.0", "5.240|58.0|62.0|0.0000|0.0", "5.250|57.1|57.5|0.0000|0.0", "5.260|54.8|53.1|0.0000|0.0", "5.270|52.6|48.6|0.0000|0.0", "5.280|50.4|49.0|0.0000|0.0", "5.290|49.0|53.5|0.0000|0.0", "5.300|46.8|49.0|0.0000|0.0", "5.310|45.0|49.0|0.0000|0.0", "5.320|41.9|39.7|0.0000|0.0", "5.330|38.8|39.7|0.0000|0.0", "5.340|35.7|35.2|0.0000|0.0", "5.350|32.1|35.2|0.0000|0.0", "5.360|28.1|26.3|0.0000|0.0", "5.370|23.6|21.8|0.0000|0.0", "5.380|20.5|17.4|0.0000|0.0", "5.390|17.8|17.4|0.0000|0.0", "5.400|15.2|17.4|0.0000|0.0", "5.410|12.5|12.9|0.0000|0.0", "5.420|9.8|8.0|0.0000|0.0", "5.430|8.0|8.0|0.0000|0.0", "5.440|6.2|8.0|0.0000|0.0", "5.450|4.5|3.6|0.0000|0.0", "5.460|3.1|3.6|0.0000|0.0", "5.470|2.7|3.6|0.0000|0.0", "5.480|2.2|8.5|0.0000|0.0", "5.490|-0.0|-0.4|0.0000|0.0", "5.500|-2.2|-4.9|0.0000|0.0", "5.510|-4.9|-4.9|0.0000|0.0", "5.520|-6.7|-4.9|0.0000|0.0", "5.530|-9.4|-9.8|0.0000|0.0", "5.540|-11.1|-14.3|0.0000|0.0", "5.550|-12.0|-14.3|0.0000|0.0", "5.560|-11.6|-14.3|0.0000|0.0", "5.570|-10.3|-4.9|0.0000|0.0", "5.580|-9.4|-4.9|0.0000|0.0", "5.590|-9.4|-4.9|0.0000|0.0", "5.600|-11.1|-13.8|0.0000|0.0", "5.610|-12.9|-13.8|0.0000|0.0", "5.620|-14.3|-13.8|0.0000|0.0", "5.630|-16.1|-13.8|0.0000|0.0", "5.640|-18.7|-18.3|0.0000|0.0", "5.650|-21.8|-22.7|0.0000|0.0", "5.660|-24.1|-23.2|0.0000|0.0", "5.670|-25.9|-27.2|0.0000|0.0", "5.680|-27.2|-27.6|0.0000|0.0", "5.690|-27.6|-32.1|0.0000|0.0", "5.700|-27.6|-27.6|0.0000|0.0", "5.710|-27.6|-27.6|0.0000|0.0", "5.720|-27.6|-27.6|0.0000|0.0", "5.730|-27.6|-27.6|0.0000|0.0", "5.740|-27.6|-27.6|0.0000|0.0", "5.750|-27.2|-27.6|0.0000|0.0", "5.760|-26.8|-27.6|0.0000|0.0", "5.770|-25.9|-27.6|0.0000|0.0", "5.780|-24.1|-27.6|0.0000|0.0", "5.790|-21.0|-18.3|0.0000|0.0", "5.800|-17.4|-18.3|0.0000|0.0", "5.810|-13.8|-18.3|0.0000|0.0", "5.820|-8.9|-9.4|0.0000|0.0", "5.830|-4.9|-4.5|0.0000|0.0", "5.840|-0.4|-4.5|0.0000|0.0", "5.850|5.4|4.5|0.0000|0.0", "5.860|11.6|9.4|0.0000|0.0", "5.870|17.4|18.3|0.0000|0.0", "5.880|23.2|32.1|0.0000|0.0", "5.890|26.3|27.6|0.0000|0.0", "5.900|28.5|32.1|0.0000|0.0", "5.910|29.4|32.1|0.0000|0.0", "5.920|29.0|28.1|0.0000|0.0", "5.930|28.5|32.6|0.0000|0.0", "5.940|26.8|32.6|0.0000|0.0", "5.950|23.2|28.1|0.0000|0.0", "5.960|17.8|19.2|0.0000|0.0", "5.970|12.9|10.3|0.0000|0.0", "5.980|8.5|5.8|0.0000|0.0", "5.990|6.2|6.2|0.0000|0.0"];
const SEED_CMJ_ROWS = ["0.000|585.0|585.0|-0.0000|-0.0", "0.010|582.8|585.0|-0.0000|-0.0", "0.020|580.6|580.1|-0.0000|-0.0", "0.030|578.3|575.7|-0.0000|-0.1", "0.040|577.9|575.7|-0.0003|-0.2", "0.050|577.5|575.7|-0.0006|-0.3", "0.060|577.5|580.1|-0.0009|-0.5", "0.070|577.0|580.1|-0.0012|-0.7", "0.080|577.0|580.1|-0.0015|-0.9", "0.090|577.5|575.7|-0.0018|-1.1", "0.100|577.9|580.1|-0.0021|-1.3", "0.110|578.8|580.1|-0.0024|-1.3", "0.120|579.7|580.1|-0.0024|-1.3", "0.130|579.7|580.6|-0.0021|-1.3", "0.140|580.1|580.1|-0.0021|-1.2", "0.150|580.1|585.0|-0.0018|-1.1", "0.160|580.1|580.1|-0.0018|-1.0", "0.170|579.2|580.1|-0.0018|-1.0", "0.180|579.2|575.7|-0.0018|-1.0", "0.190|580.1|580.1|-0.0018|-1.0", "0.200|581.0|580.1|-0.0015|-0.8", "0.210|581.9|585.0|-0.0012|-0.6", "0.220|581.9|580.1|-0.0006|-0.3", "0.230|581.9|585.0|-0.0000|-0.1", "0.240|580.6|585.0|0.0003|0.1", "0.250|579.7|575.7|0.0003|0.2", "0.260|579.2|580.6|0.0003|0.2", "0.270|579.2|585.0|0.0003|0.2", "0.280|578.8|575.7|0.0003|0.1", "0.290|578.8|575.7|0.0000|0.0", "0.300|578.8|575.7|0.0000|0.0", "0.310|578.8|580.1|-0.0000|-0.0", "0.320|579.2|580.1|-0.0000|-0.0", "0.330|579.2|575.7|-0.0000|-0.0", "0.340|579.2|585.0|-0.0000|-0.0", "0.350|578.8|575.7|-0.0000|-0.1", "0.360|577.9|580.1|-0.0003|-0.2", "0.370|577.5|575.7|-0.0006|-0.4", "0.380|578.3|580.1|-0.0009|-0.5", "0.390|580.1|580.1|-0.0009|-0.5", "0.400|582.4|580.1|-0.0003|-0.2", "0.410|585.9|584.6|0.0006|0.4", "0.420|589.0|594.0|0.0021|1.3", "0.430|590.8|594.0|0.0040|2.4", "0.440|591.7|594.0|0.0061|3.6", "0.450|592.2|594.0|0.0082|4.9", "0.460|590.8|589.0|0.0104|6.1", "0.470|589.9|593.5|0.0122|7.2", "0.480|589.0|594.0|0.0137|8.1", "0.490|587.7|589.0|0.0152|9.0", "0.500|587.3|589.0|0.0168|9.8", "0.510|586.4|584.6|0.0180|10.5", "0.520|586.4|584.6|0.0192|11.2", "0.530|587.3|584.6|0.0000|0.0", "0.540|589.0|589.0|0.0000|0.0", "0.550|590.8|589.0|0.0000|0.0", "0.560|593.1|598.4|0.0000|0.0", "0.570|594.0|598.4|0.0000|0.0", "0.580|593.5|593.5|0.0000|0.0", "0.590|592.6|593.5|0.0000|0.0", "0.600|591.3|593.5|0.0000|0.0", "0.610|589.0|589.0|0.0000|0.0", "0.620|585.5|589.0|0.0000|0.0", "0.630|581.0|580.1|0.0000|0.0", "0.640|576.6|575.7|0.0000|0.0", "0.650|572.5|571.2|0.0000|0.0", "0.660|569.0|566.8|0.0000|0.0", "0.670|566.3|566.8|0.0000|0.0", "0.680|564.1|562.3|0.0000|0.0", "0.690|562.3|562.3|0.0000|0.0", "0.700|560.5|562.3|0.0000|0.0", "0.710|558.3|562.3|0.0000|0.0", "0.720|555.6|557.4|0.0000|0.0", "0.730|552.5|557.4|0.0000|0.0", "0.740|548.0|552.9|0.0000|0.0", "0.750|540.9|548.5|0.0000|0.0", "0.760|531.1|534.6|0.0000|0.0", "0.770|519.0|525.7|-0.0098|-5.0", "0.780|503.4|516.4|-0.0219|-11.0", "0.790|483.4|494.1|-0.0372|-18.0", "0.800|458.8|471.3|-0.0564|-25.9", "0.810|429.4|439.7|-0.0805|-34.6", "0.820|395.5|398.6|-0.1103|-43.6", "0.830|361.2|353.2|-0.1457|-52.6", "0.840|328.6|321.5|-0.1868|-61.4", "0.850|298.8|289.8|-0.2332|-69.7", "0.860|273.3|262.6|-0.2841|-77.6", "0.870|252.4|244.8|-0.3383|-85.5", "0.880|236.3|222.5|-0.3959|-93.6", "0.890|224.7|213.1|-0.4554|-102.4", "0.900|217.6|213.1|-0.5166|-112.3", "0.910|212.7|208.7|-0.5785|-123.1", "0.920|210.9|199.8|-0.6407|-135.1", "0.930|213.1|204.2|-0.7029|-149.9", "0.940|220.7|208.7|-0.7641|-168.6", "0.950|234.1|222.5|-0.8233|-192.7", "0.960|255.1|231.4|-0.8790|-224.2", "0.970|285.4|272.0|-0.9302|-265.3", "0.980|320.6|321.5|-0.9757|-312.6", "0.990|354.1|366.5|-1.0153|-359.5", "1.000|383.9|388.8|-1.0494|-402.8", "1.010|410.7|416.5|-1.0793|-443.2", "1.020|436.5|425.4|-1.1046|-482.1", "1.030|465.5|452.6|-1.1250|-523.6", "1.040|499.0|489.2|-1.1403|-568.9", "1.050|537.3|525.3|-1.1488|-617.5", "1.060|580.1|575.2|-1.1506|-667.5", "1.070|624.7|624.7|-1.1448|-715.2", "1.080|668.0|674.7|-1.1314|-755.9", "1.090|707.7|710.8|-1.1116|-786.4", "1.100|743.8|747.3|-1.0851|-807.1", "1.110|777.2|783.5|-1.0528|-818.4", "1.120|807.5|810.7|-1.0156|-820.0", "1.130|835.6|837.9|-0.9732|-813.3", "1.140|863.3|861.1|-0.9263|-799.7", "1.150|891.4|892.3|-0.8745|-779.6", "1.160|918.6|915.5|-0.8181|-751.7", "1.170|946.2|947.1|-0.7571|-716.6", "1.180|975.6|969.9|-0.6913|-674.4", "1.190|1008.2|996.6|-0.6200|-625.1", "1.200|1044.8|1042.1|-0.5425|-566.9", "1.210|1082.2|1092.0|-0.4590|-496.7", "1.220|1115.7|1132.6|-0.3694|-412.2", "1.230|1141.5|1155.8|-0.2752|-314.3", "1.240|1161.1|1174.5|-0.1774|-206.0", "1.250|1174.5|1183.9|-0.0771|-90.5", "1.260|1183.4|1193.7|0.0250|29.6", "1.270|1189.7|1194.1|0.1283|152.5", "1.280|1193.3|1203.5|0.2320|276.9", "1.290|1193.3|1199.5|0.3362|401.1", "1.300|1190.6|1195.5|0.4398|523.8", "1.310|1186.6|1191.0|0.5428|644.2", "1.320|1180.8|1182.6|0.6453|761.8", "1.330|1173.6|1173.6|0.7462|875.8", "1.340|1166.1|1165.2|0.8458|986.4", "1.350|1158.5|1156.2|0.9443|1093.9", "1.360|1150.4|1151.8|1.0415|1198.2", "1.370|1142.0|1138.0|1.1372|1298.9", "1.380|1135.7|1129.0|1.2317|1398.9", "1.390|1133.1|1124.6|1.3256|1501.8", "1.400|1133.9|1129.0|1.4195|1609.5", "1.410|1137.5|1129.0|1.5139|1722.5", "1.420|1144.6|1142.4|1.6096|1842.7", "1.430|1153.1|1156.2|1.7063|1967.7", "1.440|1158.9|1174.5|1.8044|2091.4", "1.450|1158.0|1179.0|1.9026|2203.2", "1.460|1146.4|1174.5|1.9995|2292.1", "1.470|1121.5|1161.1|2.0925|2346.6", "1.480|1078.7|1129.5|2.1790|2350.9", "1.490|1014.0|1070.6|2.2558|2287.7", "1.500|923.5|988.6|2.3183|2140.4", "1.510|803.1|870.4|2.3616|1896.3", "1.520|653.3|706.8|2.3808|1555.0", "1.530|480.7|497.2|2.3716|1139.7", "1.540|305.4|218.9|2.3323|712.2", "1.550|165.9|41.0|2.2677|375.9", "1.560|0.0|-4.5|2.1793|0.0", "1.570|0.0|-4.5|2.0812|0.0", "1.580|0.0|-4.5|1.9830|0.0", "1.590|0.0|-4.5|1.8849|0.0", "1.600|0.0|-4.5|1.7867|0.0", "1.610|0.0|-4.5|1.6886|0.0", "1.620|0.0|-4.5|1.5904|0.0", "1.630|0.0|-4.5|1.4923|0.0", "1.640|0.0|-4.5|1.3942|0.0", "1.650|0.0|-4.5|1.2960|0.0", "1.660|0.0|-4.5|1.1979|0.0", "1.670|0.0|-4.5|1.0997|0.0", "1.680|0.0|-8.9|1.0016|0.0", "1.690|0.0|-8.9|0.9034|0.0", "1.700|0.0|-8.9|0.8053|0.0", "1.710|0.0|-8.9|0.7071|0.0", "1.720|0.0|-8.9|0.6090|0.0", "1.730|0.0|-8.9|0.5108|0.0", "1.740|0.0|-8.9|0.4127|0.0", "1.750|0.0|-8.9|0.3146|0.0", "1.760|0.0|-8.9|0.2164|0.0", "1.770|0.0|-8.9|0.1183|0.0", "1.780|0.0|-8.9|0.0201|0.0", "1.790|0.0|-8.9|-0.0780|0.0", "1.800|0.0|-8.9|-0.1762|0.0", "1.810|0.0|-8.9|-0.2743|0.0", "1.820|0.0|-8.9|-0.3725|0.0", "1.830|0.0|-8.9|-0.4706|0.0", "1.840|0.0|-8.9|-0.5688|0.0", "1.850|0.0|-8.9|-0.6669|0.0", "1.860|0.0|-8.9|-0.7650|0.0", "1.870|0.0|-8.9|-0.8632|0.0", "1.880|0.0|-8.9|-0.9613|0.0", "1.890|0.0|-8.9|-1.0595|0.0", "1.900|0.0|-8.9|-1.1576|0.0", "1.910|0.0|-8.9|-1.2558|0.0", "1.920|0.0|-8.9|-1.3539|0.0", "1.930|0.0|-8.9|-1.4521|0.0", "1.940|0.0|-8.9|-1.5502|0.0", "1.950|0.0|-8.9|-1.6484|0.0", "1.960|0.0|-8.9|-1.7465|0.0", "1.970|0.0|-8.9|-1.8446|0.0", "1.980|0.0|-8.9|-1.9428|0.0", "1.990|0.0|-8.9|-2.0409|0.0", "2.000|0.0|-4.9|-2.1379|0.0", "2.010|0.0|-8.9|-2.2330|0.0", "2.020|150.3|-8.9|-2.3153|-348.4", "2.030|306.8|-8.9|-2.3689|-726.7", "2.040|592.2|610.0|-2.3780|-1407.8", "2.050|935.5|737.5|-2.3378|-2186.6", "2.060|1320.8|1163.8|-2.2449|-2964.4", "2.070|1704.3|2246.5|-2.0693|-3526.4", "2.080|1876.4|2435.1|-1.8538|-3478.2", "2.090|1791.2|2046.7|-1.6426|-2942.7", "2.100|1595.5|1445.6|-1.4621|-2332.4", "2.110|1440.7|1278.4|-1.3103|-1888.0", "2.120|1359.6|1278.4|-1.1753|-1598.1", "2.130|1327.5|1256.1|-1.0476|-1390.6", "2.140|1325.7|1319.4|-0.9211|-1221.3", "2.150|1329.7|1351.1|-0.7943|-1056.1", "2.160|1327.0|1336.8|-0.6672|-885.5", "2.170|1317.7|1336.4|-0.5416|-713.8", "2.180|1302.1|1313.2|-0.4185|-544.8", "2.190|1282.4|1281.1|-0.2984|-382.7", "2.200|1261.9|1249.4|-0.1820|-229.5", "2.210|1244.5|1240.5|-0.0686|-85.2", "2.220|1227.6|1226.2|0.0421|51.7", "2.230|1211.5|1212.9|0.1500|181.6", "2.240|1194.1|1198.6|0.2548|304.4", "2.250|1175.9|1175.9|0.3566|419.4", "2.260|1156.2|1161.6|0.4554|526.5", "2.270|1134.4|1143.3|0.5505|624.2", "2.280|1108.1|1120.1|0.6410|710.4", "2.290|1075.5|1101.4|0.7266|781.4", "2.300|1032.7|1055.5|0.8053|831.6", "2.310|979.2|1000.6|0.8757|857.5", "2.320|917.7|927.5|0.9357|858.7", "2.330|851.2|858.4|0.9845|838.3", "2.340|782.6|785.2|1.0220|799.5", "2.350|712.1|712.1|1.0473|745.7", "2.360|642.1|634.1|1.0610|681.3", "2.370|576.6|556.5|1.0631|613.1", "2.380|518.6|501.6|1.0552|547.1", "2.390|466.9|460.6|1.0385|484.7", "2.400|418.7|419.6|1.0132|424.1", "2.410|371.0|369.2|0.9799|363.5", "2.420|323.7|314.4|0.9388|304.0", "2.430|279.1|277.8|0.8897|248.4", "2.440|237.7|218.5|0.8336|198.1", "2.450|203.3|182.4|0.7711|156.8", "2.460|177.0|164.1|0.7041|124.6", "2.470|157.0|145.8|0.6334|99.4", "2.480|142.2|127.5|0.5599|79.7", "2.490|132.9|123.1|0.4846|64.4", "2.500|128.0|118.2|0.4084|52.3", "2.510|128.4|118.2|0.3319|42.6", "2.520|133.3|118.2|0.2560|34.1", "2.530|144.0|127.5|0.1817|26.2", "2.540|161.4|145.4|0.1100|17.8", "2.550|185.5|168.6|0.0424|7.9", "2.560|217.6|195.8|-0.0204|-4.4", "2.570|260.4|227.4|-0.0765|-19.9", "2.580|317.9|273.3|-0.1234|-39.2", "2.590|396.9|323.3|-0.1579|-62.6", "2.600|505.7|472.7|-0.1753|-88.6", "2.610|629.6|671.5|-0.1719|-108.2", "2.620|737.1|816.5|-0.1494|-110.1", "2.630|807.5|907.4|-0.1134|-91.5", "2.640|833.9|916.3|-0.0707|-59.1", "2.650|824.5|871.3|-0.0287|-23.6", "2.660|793.3|803.5|0.0091|7.2", "2.670|754.9|744.7|0.0405|30.6", "2.680|718.8|704.1|0.0655|47.1", "2.690|689.4|676.9|0.0853|58.9", "2.700|666.6|654.1|0.1012|67.4", "2.710|648.8|649.2|0.1137|73.7", "2.720|631.4|640.3|0.1231|77.8", "2.730|611.3|613.1|0.1295|79.2", "2.740|589.0|585.5|0.1323|77.9", "2.750|567.6|558.3|0.1311|74.4", "2.760|550.3|544.9|0.1268|69.9", "2.770|538.2|526.6|0.1204|64.8", "2.780|532.0|517.7|0.1125|59.9", "2.790|532.9|517.7|0.1045|55.8", "2.800|540.0|531.5|0.0978|52.8", "2.810|551.6|549.8|0.0924|51.0", "2.820|563.2|563.6|0.0893|50.3", "2.830|572.1|586.4|0.0878|50.2", "2.840|576.1|577.5|0.0872|50.2", "2.850|577.9|573.0|0.0869|50.2", "2.860|579.7|577.5|0.0869|50.4", "2.870|582.8|581.9|0.0875|50.9", "2.880|587.3|586.8|0.0884|51.9", "2.890|591.3|591.3|0.0902|53.4", "2.900|595.3|595.7|0.0930|55.3", "2.910|598.4|600.6|0.0960|57.5", "2.920|599.7|605.1|0.0994|59.6", "2.930|598.9|600.6|0.1027|61.6", "2.940|596.2|600.6|0.1058|63.1", "2.950|592.2|591.7|0.1082|64.0", "2.960|588.2|587.3|0.1097|64.6", "2.970|584.1|582.8|0.1109|64.7", "2.980|580.6|578.3|0.1113|64.6", "2.990|577.9|578.3|0.1109|64.2", "3.000|574.3|578.3|0.1103|63.4", "3.010|570.3|569.4|0.1091|62.2", "3.020|566.8|565.0|0.1070|60.7", "3.030|564.1|560.5|0.1045|59.0", "3.040|563.2|560.5|0.1018|57.4", "3.050|563.2|560.5|0.0994|55.9", "3.060|564.1|560.5|0.0966|54.5", "3.070|566.3|565.4|0.0945|53.4", "3.080|569.0|565.4|0.0924|52.6", "3.090|572.1|574.3|0.0911|52.2", "3.100|574.3|578.8|0.0902|51.8", "3.110|575.2|578.8|0.0896|51.5", "3.120|575.7|569.9|0.0890|51.2", "3.130|577.0|579.2|0.0884|51.0", "3.140|577.9|579.2|0.0881|51.0", "3.150|578.8|579.2|0.0881|50.9", "3.160|578.8|579.2|0.0881|50.9", "3.170|578.8|579.2|0.0878|50.9", "3.180|578.3|579.2|0.0878|50.7", "3.190|576.1|574.3|0.0875|50.3", "3.200|573.4|574.3|0.0866|49.6", "3.210|570.3|574.3|0.0850|48.5", "3.220|566.8|565.4|0.0000|0.0", "3.230|563.6|560.5|0.0000|0.0", "3.240|561.4|556.0|0.0000|0.0", "3.250|560.5|556.0|0.0000|0.0", "3.260|561.8|556.0|0.0000|0.0", "3.270|564.5|560.1|0.0000|0.0", "3.280|569.0|569.4|0.0000|0.0", "3.290|573.4|573.4|0.0000|0.0", "3.300|577.9|577.9|0.0000|0.0", "3.310|581.5|587.3|0.0000|0.0", "3.320|584.1|586.8|0.0000|0.0", "3.330|585.0|586.8|0.0000|0.0", "3.340|585.9|581.9|0.0000|0.0", "3.350|589.0|590.8|0.0000|0.0", "3.360|592.6|590.8|0.0000|0.0", "3.370|595.7|590.4|0.0000|0.0", "3.380|598.9|599.3|0.0000|0.0", "3.390|601.1|603.8|0.0000|0.0", "3.400|602.9|603.3|0.0000|0.0", "3.410|603.3|607.8|0.0000|0.0", "3.420|602.0|602.9|0.0000|0.0", "3.430|599.7|598.0|0.0000|0.0", "3.440|598.4|598.0|0.0000|0.0", "3.450|598.0|593.1|0.0000|0.0", "3.460|597.5|597.5|0.0000|0.0", "3.470|596.6|597.1|0.0000|0.0", "3.480|594.8|592.6|0.0000|0.0", "3.490|594.0|592.6|0.0000|0.0", "3.500|592.6|592.6|0.0000|0.0", "3.510|590.8|592.6|0.0000|0.0", "3.520|588.6|592.6|0.0000|0.0", "3.530|584.6|578.8|0.0000|0.0", "3.540|580.6|578.8|0.0000|0.0", "3.550|577.0|574.3|0.0000|0.0", "3.560|575.2|574.3|0.0000|0.0", "3.570|573.9|574.3|0.0000|0.0", "3.580|573.0|569.9|0.0000|0.0", "3.590|573.0|569.9|0.0000|0.0", "3.600|573.4|574.3|0.0000|0.0", "3.610|573.4|574.3|0.0000|0.0", "3.620|572.5|574.3|0.0000|0.0", "3.630|571.7|569.9|0.0000|0.0", "3.640|570.3|569.9|0.0000|0.0", "3.650|569.9|565.4|0.0000|0.0", "3.660|569.9|569.9|0.0000|0.0", "3.670|569.9|569.9|0.0000|0.0", "3.680|569.4|569.9|0.0000|0.0", "3.690|568.5|569.9|0.0000|0.0", "3.700|567.6|565.4|0.0000|0.0", "3.710|566.8|565.4|0.0000|0.0", "3.720|566.3|556.0|0.0000|0.0", "3.730|569.0|560.5|0.0000|0.0", "3.740|573.4|565.0|0.0000|0.0", "3.750|581.5|569.4|0.0000|0.0", "3.760|593.5|592.2|0.0000|0.0", "3.770|606.4|610.4|0.0000|0.0", "3.780|617.1|628.7|0.0000|0.0", "3.790|622.9|628.3|0.0000|0.0", "3.800|623.8|633.2|0.0000|0.0", "3.810|620.7|623.8|0.0000|0.0", "3.820|614.9|619.8|0.0000|0.0", "3.830|606.4|610.9|0.0000|0.0", "3.840|596.6|592.6|0.0000|0.0", "3.850|587.7|579.2|0.0000|0.0", "3.860|581.5|579.7|0.0000|0.0", "3.870|576.1|565.9|0.0000|0.0", "3.880|573.4|570.8|0.0000|0.0", "3.890|572.1|566.3|0.0000|0.0", "3.900|571.7|570.8|0.0000|0.0", "3.910|571.7|570.8|0.0000|0.0", "3.920|571.7|575.2|0.0000|0.0", "3.930|571.7|571.2|0.0000|0.0", "3.940|572.1|571.2|0.0000|0.0", "3.950|572.5|575.7|0.0000|0.0", "3.960|573.4|571.2|0.0000|0.0", "3.970|574.3|571.7|0.0000|0.0", "3.980|575.2|576.1|0.0000|0.0", "3.990|576.1|576.1|0.0000|0.0"];
const SEED_DJ_ROWS = ["0.000|4.9|4.9|0.0000|0.0", "0.010|3.6|4.9|0.0000|0.0", "0.020|2.7|4.9|0.0000|0.0", "0.030|2.7|4.9|0.0000|0.0", "0.040|3.1|4.9|0.0000|0.0", "0.050|3.1|0.0|0.0000|0.0", "0.060|2.7|4.9|0.0000|0.0", "0.070|1.8|4.9|0.0000|0.0", "0.080|0.9|0.0|0.0000|0.0", "0.090|1.3|4.9|0.0000|0.0", "0.100|1.8|4.9|0.0000|0.0", "0.110|2.7|4.9|0.0000|0.0", "0.120|4.0|4.9|0.0000|0.0", "0.130|4.0|4.9|0.0000|0.0", "0.140|3.6|4.9|0.0000|0.0", "0.150|2.7|4.9|0.0000|0.0", "0.160|2.7|0.0|0.0000|0.0", "0.170|3.6|4.9|0.0000|0.0", "0.180|3.1|0.0|0.0000|0.0", "0.190|3.6|4.9|0.0000|0.0", "0.200|2.7|0.0|0.0000|0.0", "0.210|2.7|4.9|0.0000|0.0", "0.220|2.7|4.9|0.0000|0.0", "0.230|2.7|0.0|0.0000|0.0", "0.240|2.7|4.9|0.0000|0.0", "0.250|3.1|0.0|0.0000|0.0", "0.260|3.1|4.9|0.0000|0.0", "0.270|2.2|0.0|0.0000|0.0", "0.280|2.2|0.0|0.0000|0.0", "0.290|3.1|4.9|0.0000|0.0", "0.300|3.6|4.9|0.0000|0.0", "0.310|3.6|4.9|0.0000|0.0", "0.320|2.7|4.9|0.0000|0.0", "0.330|1.3|-4.5|0.0000|0.0", "0.340|1.8|0.0|0.0000|0.0", "0.350|2.2|4.9|0.0000|0.0", "0.360|2.2|4.9|0.0000|0.0", "0.370|0.9|-4.5|0.0000|0.0", "0.380|1.8|0.0|0.0000|0.0", "0.390|2.7|4.9|0.0000|0.0", "0.400|2.7|0.0|0.0000|0.0", "0.410|2.2|4.9|0.0000|0.0", "0.420|2.2|0.0|0.0000|0.0", "0.430|3.1|4.9|0.0000|0.0", "0.440|2.7|4.9|0.0000|0.0", "0.450|1.8|0.0|0.0000|0.0", "0.460|2.2|4.9|0.0000|0.0", "0.470|2.2|4.9|0.0000|0.0", "0.480|1.8|0.0|0.0000|0.0", "0.490|1.3|0.0|0.0000|0.0", "0.500|1.3|0.0|0.0000|0.0", "0.510|1.3|0.0|0.0000|0.0", "0.520|2.2|4.9|0.0000|0.0", "0.530|2.7|4.9|0.0000|0.0", "0.540|1.8|0.0|0.0000|0.0", "0.550|2.2|0.0|0.0000|0.0", "0.560|3.6|4.9|0.0000|0.0", "0.570|3.6|4.9|0.0000|0.0", "0.580|2.2|0.0|0.0000|0.0", "0.590|1.8|0.0|0.0000|0.0", "0.600|1.3|0.0|0.0000|0.0", "0.610|1.3|4.9|0.0000|0.0", "0.620|0.9|0.0|0.0000|0.0", "0.630|0.9|0.0|0.0000|0.0", "0.640|1.3|4.9|0.0000|0.0", "0.650|1.3|0.0|0.0000|0.0", "0.660|1.8|4.9|0.0000|0.0", "0.670|1.8|0.0|0.0000|0.0", "0.680|1.8|4.9|0.0000|0.0", "0.690|1.8|4.9|0.0000|0.0", "0.700|1.8|4.9|0.0000|0.0", "0.710|1.3|4.9|0.0000|0.0", "0.720|0.9|0.0|0.0000|0.0", "0.730|1.8|4.9|0.0000|0.0", "0.740|2.2|4.9|0.0000|0.0", "0.750|2.7|4.9|0.0000|0.0", "0.760|2.7|4.9|0.0000|0.0", "0.770|3.6|4.9|0.0000|0.0", "0.780|4.0|4.9|0.0000|0.0", "0.790|3.6|4.9|0.0000|0.0", "0.800|2.7|4.9|0.0000|0.0", "0.810|2.7|4.9|0.0000|0.0", "0.820|2.2|4.9|0.0000|0.0", "0.830|2.2|4.9|0.0000|0.0", "0.840|1.8|4.9|0.0000|0.0", "0.850|1.3|0.0|0.0000|0.0", "0.860|2.2|0.0|0.0000|0.0", "0.870|3.6|4.9|0.0000|0.0", "0.880|3.6|4.9|0.0000|0.0", "0.890|3.6|4.9|0.0000|0.0", "0.900|3.6|4.9|0.0000|0.0", "0.910|3.1|4.9|0.0000|0.0", "0.920|2.7|4.9|0.0000|0.0", "0.930|3.1|4.9|0.0000|0.0", "0.940|3.6|4.9|0.0000|0.0", "0.950|2.2|0.0|0.0000|0.0", "0.960|1.8|0.0|0.0000|0.0", "0.970|2.7|4.9|0.0000|0.0", "0.980|2.7|4.9|0.0000|0.0", "0.990|1.8|0.0|0.0000|0.0", "1.000|2.2|4.9|0.0000|0.0", "1.010|2.7|4.9|0.0000|0.0", "1.020|3.1|4.9|0.0000|0.0", "1.030|3.1|4.9|0.0000|0.0", "1.040|2.2|4.9|0.0000|0.0", "1.050|1.8|0.0|0.0000|0.0", "1.060|1.3|4.9|0.0000|0.0", "1.070|0.9|0.0|0.0000|0.0", "1.080|0.9|4.9|0.0000|0.0", "1.090|1.3|4.9|0.0000|0.0", "1.100|1.8|0.0|0.0000|0.0", "1.110|2.7|4.9|0.0000|0.0", "1.120|2.7|4.9|0.0000|0.0", "1.130|2.7|4.9|0.0000|0.0", "1.140|3.6|4.9|0.0000|0.0", "1.150|4.0|4.9|0.0000|0.0", "1.160|3.6|4.9|0.0000|0.0", "1.170|2.7|4.9|0.0000|0.0", "1.180|1.8|4.9|0.0000|0.0", "1.190|1.3|4.9|0.0000|0.0", "1.200|2.2|4.9|0.0000|0.0", "1.210|2.7|4.9|0.0000|0.0", "1.220|2.2|4.9|0.0000|0.0", "1.230|1.8|4.9|0.0000|0.0", "1.240|0.4|0.0|0.0000|0.0", "1.250|-0.0|-4.5|0.0000|0.0", "1.260|0.4|4.9|0.0000|0.0", "1.270|1.3|4.9|0.0000|0.0", "1.280|1.8|4.9|0.0000|0.0", "1.290|1.8|4.9|0.0000|0.0", "1.300|2.2|0.0|0.0000|0.0", "1.310|3.6|4.9|0.0000|0.0", "1.320|5.8|4.9|0.0000|0.0", "1.330|10.7|0.0|0.0000|0.0", "1.340|25.0|4.9|0.0000|0.0", "1.350|61.5|4.9|0.0000|0.0", "1.360|157.0|4.9|0.0000|0.0", "1.370|411.1|4.9|-2.3616|-970.4", "1.380|947.1|1108.1|-2.3698|-2244.5", "1.390|1558.0|1370.3|-2.2817|-3554.8", "1.400|2233.6|2044.5|-2.0885|-4664.6", "1.410|2948.4|3435.7|-1.7773|-5239.7", "1.420|3351.5|3896.4|-1.3539|-4537.9", "1.430|3329.2|3530.7|-0.8818|-2935.9", "1.440|3117.8|3040.2|-0.4249|-1324.3", "1.450|2929.6|2888.6|-0.0037|-10.4", "1.460|2782.0|2784.7|0.3880|1079.2", "1.470|2642.5|2671.9|0.7550|1995.2", "1.480|2485.9|2536.8|1.0982|2730.0", "1.490|2288.0|2346.8|1.4131|3233.1", "1.500|2035.6|2112.3|1.6922|3444.5", "1.510|1721.2|1773.8|1.9260|3314.9", "1.520|1359.6|1390.3|2.1046|2861.5", "1.530|979.2|961.8|2.2205|2174.2", "1.540|618.5|555.6|2.2726|1405.6", "1.550|318.4|185.1|2.2656|721.6", "1.560|130.7|0.0|2.2119|289.2", "1.570|52.6|9.4|2.1318|112.6", "1.580|24.5|8.9|2.0412|49.9", "1.590|14.3|8.9|1.9465|0.0", "1.600|10.3|13.8|1.8507|0.0", "1.610|7.1|4.9|1.7541|0.0", "1.620|5.8|4.9|1.6572|0.0", "1.630|6.2|13.8|1.5600|0.0", "1.640|5.8|4.9|1.4627|0.0", "1.650|5.4|4.9|1.3658|0.0", "1.660|4.9|8.9|1.2683|0.0", "1.670|3.1|4.9|1.1710|0.0", "1.680|2.2|0.0|1.0735|0.0", "1.690|3.1|4.9|0.9757|0.0", "1.700|3.6|4.9|0.8781|0.0", "1.710|3.6|4.9|0.7806|0.0", "1.720|4.0|4.9|0.6831|0.0", "1.730|4.0|4.9|0.5855|0.0", "1.740|3.6|4.9|0.4880|0.0", "1.750|3.1|4.9|0.3904|0.0", "1.760|3.1|4.9|0.2929|0.0", "1.770|3.1|4.9|0.1951|0.0", "1.780|3.1|4.9|0.0975|0.0", "1.790|2.7|4.9|-0.0000|0.0", "1.800|2.7|4.9|-0.0978|0.0", "1.810|2.7|4.9|-0.1954|0.0", "1.820|3.1|4.9|-0.2929|0.0", "1.830|3.6|4.9|-0.3908|0.0", "1.840|4.5|4.9|-0.4880|0.0", "1.850|4.9|4.9|-0.5855|0.0", "1.860|4.9|4.9|-0.6828|0.0", "1.870|4.5|4.9|-0.7800|0.0", "1.880|4.0|4.9|-0.8775|0.0", "1.890|4.0|9.4|-0.9751|0.0", "1.900|4.0|4.9|-1.0726|0.0", "1.910|3.6|4.9|-1.1701|0.0", "1.920|2.7|4.9|-1.2677|0.0", "1.930|2.2|4.9|-1.3655|0.0", "1.940|1.8|0.0|-1.4633|0.0", "1.950|3.1|4.9|-1.5609|0.0", "1.960|3.6|4.9|-1.6584|0.0", "1.970|4.0|4.9|-1.7560|0.0", "1.980|5.8|4.9|-1.8532|0.0", "1.990|9.8|4.9|-1.9498|0.0", "2.000|19.6|4.9|-2.0452|0.0", "2.010|45.5|4.9|-2.1373|-96.8", "2.020|114.2|4.9|-2.2196|-253.8", "2.030|296.5|13.8|-2.2769|-675.0", "2.040|649.2|726.8|-2.2811|-1481.0", "2.050|956.0|634.5|-2.2293|-2131.2", "2.060|1302.5|1044.8|-2.1232|-2765.5", "2.070|1826.9|1690.4|-1.9361|-3537.1", "2.080|2400.8|2848.9|-1.6505|-3962.8", "2.090|2675.9|3165.1|-1.3027|-3485.9", "2.100|2538.1|2772.7|-0.9613|-2440.3", "2.110|2198.3|2038.7|-0.6727|-1478.8", "2.120|1935.2|1820.2|-0.4334|-838.6", "2.130|1773.4|1711.8|-0.2249|-399.1", "2.140|1669.0|1630.2|-0.0366|-61.1", "2.150|1596.8|1598.1|0.1387|221.3", "2.160|1527.2|1539.3|0.3021|461.4", "2.170|1448.8|1471.1|0.4526|656.0", "2.180|1356.0|1380.1|0.5883|797.9", "2.190|1246.8|1266.8|0.7062|880.5", "2.200|1122.8|1135.7|0.8035|902.3", "2.210|989.0|990.8|0.8787|868.8", "2.220|851.7|850.8|0.9306|792.3", "2.230|716.1|706.3|0.9592|687.0", "2.240|589.9|579.2|0.9662|570.2", "2.250|476.7|462.0|0.9534|454.7", "2.260|379.0|362.5|0.9235|350.0", "2.270|298.3|280.9|0.8790|262.1", "2.280|235.4|212.7|0.8233|193.9", "2.290|191.3|172.1|0.7593|145.1", "2.300|162.8|149.4|0.6898|112.1", "2.310|145.4|140.5|0.6169|89.8", "2.320|135.6|127.1|0.5419|73.4", "2.330|131.5|127.1|0.4660|61.3", "2.340|132.4|127.1|0.3904|51.7", "2.350|138.7|131.1|0.3155|43.8", "2.360|150.7|144.9|0.2423|36.5", "2.370|169.0|158.7|0.1719|29.1", "2.380|196.2|185.5|0.1058|20.8", "2.390|232.8|222.1|0.0454|10.6", "2.400|278.7|267.1|-0.0076|-2.1", "2.410|333.5|326.0|-0.0518|-17.2", "2.420|393.7|393.7|-0.0856|-33.8", "2.430|457.5|456.6|-0.1091|-49.9", "2.440|522.2|524.8|-0.1216|-63.5", "2.450|584.1|592.6|-0.1234|-72.1", "2.460|639.9|651.5|-0.1155|-73.9", "2.470|687.6|701.0|-0.0991|-68.1", "2.480|725.5|741.5|-0.0759|-55.1", "2.490|751.4|768.7|-0.0479|-35.9", "2.500|764.3|782.1|-0.0168|-12.9", "2.510|763.4|777.2|0.0146|11.1", "2.520|750.9|763.8|0.0442|33.2", "2.530|729.5|736.6|0.0704|51.5", "2.540|704.1|705.0|0.0927|65.3", "2.550|678.2|682.2|0.1106|74.9", "2.560|653.3|650.6|0.1241|81.0", "2.570|632.3|627.8|0.1338|84.6", "2.580|616.7|618.9|0.1408|86.8", "2.590|603.3|596.2|0.1454|87.6", "2.600|594.8|596.2|0.1481|88.1", "2.610|587.7|591.7|0.1500|88.1", "2.620|579.7|582.4|0.1503|87.0", "2.630|570.3|573.4|0.1490|85.0", "2.640|559.6|560.1|0.1463|81.8", "2.650|548.5|551.1|0.1414|77.6", "2.660|538.2|542.2|0.1347|72.6", "2.670|529.3|528.4|0.1268|67.1", "2.680|522.2|519.5|0.1173|61.2", "2.690|515.9|515.0|0.1067|55.1", "2.700|511.0|510.6|0.0954|48.7", "2.710|508.3|510.6|0.0835|42.4", "2.720|506.6|505.7|0.0710|36.0", "2.730|507.0|505.7|0.0588|29.8", "2.740|508.3|510.1|0.0466|23.7", "2.750|510.1|510.1|0.0347|17.7", "2.760|513.2|510.1|0.0235|12.0", "2.770|519.0|510.1|0.0128|6.7", "2.780|532.9|519.0|0.0043|2.3", "2.790|561.4|537.8|-0.0003|-0.1", "2.800|612.2|574.8|0.0027|1.8", "2.810|684.0|690.3|0.0174|11.9", "2.820|753.1|782.1|0.0442|33.2", "2.830|798.2|832.5|0.0796|63.4", "2.840|813.3|842.3|0.1189|96.6", "2.850|800.0|829.4|0.1570|125.5", "2.860|764.7|775.0|0.1899|145.2", "2.870|721.0|721.0|0.2158|155.6", "2.880|678.2|676.0|0.2344|158.9", "2.890|638.5|640.3|0.2460|157.0", "2.900|600.2|595.7|0.2512|150.7", "2.910|565.4|555.2|0.2499|141.3", "2.920|537.8|523.9|0.2441|131.2", "2.930|521.7|515.9|0.2347|122.5", "2.940|517.3|503.0|0.2243|116.0", "2.950|524.4|517.3|0.2146|112.5", "2.960|539.1|531.5|0.2070|111.6", "2.970|557.4|554.7|0.2024|112.8", "2.980|575.2|582.4|0.2009|115.6", "2.990|591.3|596.2|0.2024|119.6", "3.000|606.0|610.4|0.2060|124.9", "3.010|615.4|624.3|0.2118|130.4", "3.020|618.0|628.7|0.2185|135.0", "3.030|615.4|619.8|0.2246|138.3", "3.040|610.9|610.4|0.2301|140.6", "3.050|606.0|606.0|0.2347|142.3", "3.060|602.4|601.1|0.2390|143.9", "3.070|600.2|601.1|0.2423|145.5", "3.080|597.1|601.1|0.2457|146.7", "3.090|593.1|592.2|0.0000|0.0", "3.100|589.5|592.2|0.0000|0.0", "3.110|585.5|582.8|0.0000|0.0", "3.120|581.5|582.8|0.0000|0.0", "3.130|577.0|578.3|0.0000|0.0", "3.140|571.7|573.4|0.0000|0.0", "3.150|566.8|564.5|0.0000|0.0", "3.160|563.2|564.5|0.0000|0.0", "3.170|559.6|560.1|0.0000|0.0", "3.180|556.9|555.2|0.0000|0.0", "3.190|555.6|555.2|0.0000|0.0", "3.200|555.2|555.2|0.0000|0.0", "3.210|556.0|555.2|0.0000|0.0", "3.220|558.7|555.2|0.0000|0.0", "3.230|561.8|564.5|0.0000|0.0", "3.240|563.6|564.5|0.0000|0.0", "3.250|563.6|564.5|0.0000|0.0", "3.260|563.2|564.5|0.0000|0.0", "3.270|561.0|564.5|0.0000|0.0", "3.280|557.4|555.2|0.0000|0.0", "3.290|553.8|555.2|0.0000|0.0", "3.300|550.7|555.2|0.0000|0.0", "3.310|547.1|550.7|0.0000|0.0", "3.320|545.3|546.2|0.0000|0.0", "3.330|544.5|541.8|0.0000|0.0", "3.340|544.5|546.2|0.0000|0.0", "3.350|543.1|546.2|0.0000|0.0", "3.360|538.7|536.9|0.0000|0.0", "3.370|534.6|532.4|0.0000|0.0", "3.380|531.1|536.9|0.0000|0.0", "3.390|525.3|527.5|0.0000|0.0", "3.400|519.0|518.6|0.0000|0.0", "3.410|514.1|513.7|0.0000|0.0", "3.420|509.2|509.2|0.0000|0.0", "3.430|503.9|504.3|0.0000|0.0", "3.440|499.4|495.0|0.0000|0.0", "3.450|497.6|495.0|0.0000|0.0", "3.460|497.2|499.4|0.0000|0.0", "3.470|497.2|499.4|0.0000|0.0", "3.480|496.3|499.4|0.0000|0.0", "3.490|492.7|490.5|0.0000|0.0", "3.500|488.3|490.5|0.0000|0.0", "3.510|481.6|486.0|0.0000|0.0", "3.520|470.9|481.1|0.0000|0.0", "3.530|454.8|457.9|0.0000|0.0", "3.540|435.7|435.2|0.0000|0.0", "3.550|418.3|407.1|0.0000|0.0", "3.560|405.3|402.7|0.0000|0.0", "3.570|395.5|393.3|0.0000|0.0", "3.580|387.5|388.8|0.0000|0.0", "3.590|379.5|384.4|0.0000|0.0", "3.600|367.9|370.1|0.0000|0.0", "3.610|353.6|356.3|0.0000|0.0", "3.620|338.9|338.0|0.0000|0.0", "3.630|322.4|328.6|0.0000|0.0", "3.640|302.3|305.4|0.0000|0.0", "3.650|278.2|282.3|0.0000|0.0", "3.660|250.2|250.2|0.0000|0.0", "3.670|221.2|227.0|0.0000|0.0", "3.680|189.1|185.5|0.0000|0.0", "3.690|157.9|161.9|0.0000|0.0", "3.700|128.4|125.3|0.0000|0.0", "3.710|102.1|97.2|0.0000|0.0", "3.720|79.8|78.9|0.0000|0.0", "3.730|60.6|55.7|0.0000|0.0", "3.740|45.0|41.9|0.0000|0.0", "3.750|32.6|32.6|0.0000|0.0", "3.760|21.4|23.2|0.0000|0.0", "3.770|11.1|4.5|0.0000|0.0", "3.780|5.4|4.5|0.0000|0.0", "3.790|2.2|0.0|0.0000|0.0", "3.800|1.3|0.0|0.0000|0.0", "3.810|1.3|0.0|0.0000|0.0", "3.820|2.7|4.5|0.0000|0.0", "3.830|3.1|4.5|0.0000|0.0", "3.840|3.1|0.0|0.0000|0.0", "3.850|3.1|0.0|0.0000|0.0", "3.860|4.0|4.5|0.0000|0.0", "3.870|4.5|4.5|0.0000|0.0", "3.880|5.4|4.5|0.0000|0.0", "3.890|5.4|4.5|0.0000|0.0", "3.900|4.9|4.5|0.0000|0.0", "3.910|4.5|4.5|0.0000|0.0", "3.920|4.5|4.5|0.0000|0.0", "3.930|4.5|4.5|0.0000|0.0", "3.940|4.0|4.5|0.0000|0.0", "3.950|3.6|4.5|0.0000|0.0", "3.960|3.6|4.5|0.0000|0.0", "3.970|4.0|4.5|0.0000|0.0", "3.980|4.5|4.5|0.0000|0.0", "3.990|4.5|4.5|0.0000|0.0"];

export function buildSeedAthletes(labSettings = DEFAULT_LAB_SETTINGS) {
  const now = Date.now();

  const claraT1 = {
    id: "seed_clara_t1",
    updatedAt: now - 86400000 * 120,
    name: "Test #1 — Marts '25",
    roundLabel: "Marts '25",
    date: "2025-03-18",
    weightKg: 59.1,
    heightCm: 169.0,
    invalidTest: false,
    heightMode: "flight",
    imtpAddBodyWeight: false,
    comment: "Flot eksplosiv profil på kraftplatformen. Fokus på lidt kortere kontakttid i Drop Jump frem mod næste test.",
    equipment: { tester: "" },
    moduleEquipment: {},
    activeModules: ["imtp", "cmj_force", "dj_force"],
    metrics: {},
    scalarTrials: {},
    trialsByModule: {
      imtp: {
        selectionMode: "best",
        trials: [{
          id: "tr_clara_imtp_1",
          label: "Forsøg 1 (08:57)",
          fileName: "Clara, W Forces Only 03-18-2025 08-57-52.acp",
          kind: "imtp",
          bodyMassKg: 59.09,
          acp2Summary: { "Max Force": 1670.53 },
          rowsEncoded: SEED_IMTP_ROWS
        }]
      },
      cmj_force: {
        selectionMode: "best",
        trials: [{
          id: "tr_clara_cmj_1",
          label: "Forsøg 1 (08:29)",
          fileName: "Clara, W Single Countermovement Jump 03-18-2025 08-29-11.acp",
          kind: "cmj",
          bodyMassKg: 59.08,
          acp2Summary: { "Jump Height": 25.4, "Max Force": 1191.27, "Max +Power": 2356, "Max -Power": -820 },
          rowsEncoded: SEED_CMJ_ROWS
        }]
      },
      dj_force: {
        selectionMode: "best",
        trials: [{
          id: "tr_clara_dj_1",
          label: "Forsøg 3 (08:43)",
          fileName: "Clara, W Drop Jump 03-18-2025 08-43-16.acp",
          kind: "dj",
          bodyMassKg: 59.08,
          acp2Summary: { "Jump Height": 24.89, "Max Force": 3375.77, "Max +Power": 3444, "Max -Power": -5239 },
          rowsEncoded: SEED_DJ_ROWS
        }]
      }
    }
  };

  const claraT2 = {
    id: "seed_clara_t2",
    updatedAt: now - 86400000 * 15,
    name: "Test #2 — Nov '25",
    roundLabel: "Nov '25",
    date: "2025-11-12",
    weightKg: 60.2,
    heightCm: 169.5,
    invalidTest: false,
    heightMode: "flight",
    imtpAddBodyWeight: false,
    comment: "Markant fremgang i RFD 0-100 ms og hoppehøjde i både CMJ (+2,2 cm) og Drop Jump (+2,6 cm)!",
    equipment: { tester: "" },
    moduleEquipment: {},
    activeModules: ["imtp", "cmj_force", "dj_force"],
    metrics: {
      imtp_max_force_n: 1785,
      imtp_rfd_100: 7120,
      imtp_rfd_250: 4690,
      cmj_fp_height: 27.6,
      cmj_fp_time_ecc_acc: 0.320,
      cmj_fp_time_ecc_dec: 0.190,
      cmj_fp_time_con: 0.275,
      cmj_fp_time_total: 0.785,
      cmj_fp_time_flight: 0.474,
      cmj_fp_max_force_n: 1340,
      cmj_fp_max_pos_power: 2540,
      cmj_fp_max_neg_power: -890,
      dj_height: 24.8,
      dj_contact_time: 0.215,
      dj_flight_time: 0.450,
      dj_max_force_n: 3560,
      dj_max_pos_power: 3710,
      dj_max_neg_power: -5490
    },
    scalarTrials: {},
    trialsByModule: {}
  };

  const sebTests = [
    {
      id: "seed_seb_t1",
      updatedAt: now - 86400000 * 220,
      name: "Test #1 — Sept '25",
      roundLabel: "Sept '25",
      date: "2025-09-10",
      weightKg: 50.2,
      heightCm: 172.0,
      invalidTest: false,
      equipment: { tester: "" },
      moduleEquipment: {},
      activeModules: ["cmj_simple", "cmj_arms", "sprint_football", "agility_lr", "yoyo_ir2"],
      metrics: { cmj_mat_height: 30.8, cmj_arms_height: 35.8, sprint_5m: 0.87, sprint_10m: 1.68, sprint_30m: 4.36, sprint_max_kmh: 28.2, agility_right: 8.77, agility_left: 8.73, yoyo_ir2_m: 1120 },
      scalarTrials: { cmj_mat_height: [29.9, 30.8, 30.4], cmj_arms_height: [35.1, 35.8] },
      trialsByModule: {}
    },
    {
      id: "seed_seb_t2",
      updatedAt: now - 86400000 * 100,
      name: "Test #2 — Feb '26",
      roundLabel: "Feb '26",
      date: "2026-02-11",
      weightKg: 57.7,
      heightCm: 172.8,
      invalidTest: false,
      equipment: { tester: "" },
      moduleEquipment: {},
      activeModules: ["cmj_simple", "cmj_arms", "sprint_football", "agility_lr", "yoyo_ir2"],
      metrics: { cmj_mat_height: 31.3, cmj_arms_height: 35.5, sprint_5m: 0.89, sprint_10m: 1.68, sprint_30m: 4.38, sprint_max_kmh: 27.6, agility_right: 8.91, agility_left: 8.82, yoyo_ir2_m: 920 },
      scalarTrials: { cmj_mat_height: [30.5, 31.3], cmj_arms_height: [34.9, 35.5] },
      trialsByModule: {}
    },
    {
      id: "seed_seb_t3",
      updatedAt: now - 86400000 * 10,
      name: "Test #3 — Juni '26",
      roundLabel: "Juni '26",
      date: "2026-06-08",
      weightKg: 58.1,
      heightCm: 173.0,
      invalidTest: false,
      comment: "Stor fysisk udvikling (+7,9 kg muskelmasse), +12,7 % i CMJ på springmåtte samt ny PR på 5m, 10m, 30m og agility!",
      equipment: { tester: "" },
      moduleEquipment: {},
      activeModules: ["cmj_simple", "cmj_arms", "sprint_football", "agility_lr", "yoyo_ir2"],
      metrics: { cmj_mat_height: 34.7, cmj_arms_height: 39.0, sprint_5m: 0.86, sprint_10m: 1.67, sprint_30m: 4.34, sprint_max_kmh: 28.2, agility_right: 8.68, agility_left: 8.75, yoyo_ir2_m: 800 },
      scalarTrials: { cmj_mat_height: [33.8, 34.2, 34.7], cmj_arms_height: [38.2, 39.0] },
      trialsByModule: {}
    }
  ];

  const annaTests = [
    {
      id: "seed_anna_t1",
      updatedAt: now - 86400000 * 190,
      name: "Test #1 — Aug '25",
      roundLabel: "Aug '25",
      date: "2025-08-22",
      weightKg: 57.4,
      heightCm: 170.5,
      invalidTest: false,
      equipment: { tester: "" },
      moduleEquipment: {},
      jumpReachVariants: ["jr_both_two_standing"],
      activeModules: ["jump_reach", "cmj_simple", "imtp", "sprint_handball", "agility_single", "yoyo_ir1"],
      metrics: { jr_both_two_standing: 42, cmj_mat_height: 25.4, imtp_max_force_kg: 128, sprint_5m: 0.96, sprint_10m: 1.80, sprint_20m: 3.31, agility_sec: 9.14, yoyo_ir1_m: 960 },
      scalarTrials: { jr_both_two_standing: [40, 42], cmj_mat_height: [24.8, 25.4] },
      trialsByModule: {}
    },
    {
      id: "seed_anna_t2",
      updatedAt: now - 86400000 * 40,
      name: "Test #2 — Jan '26",
      roundLabel: "Jan '26",
      date: "2026-01-20",
      weightKg: 60.5,
      heightCm: 170.9,
      invalidTest: false,
      comment: "Imponerende styrkefremgang i IMTP (+44,4 %) og hurtigere tider på både 5m, 10m og 20m sprint.",
      equipment: { tester: "" },
      moduleEquipment: {},
      jumpReachVariants: ["jr_both_two_standing"],
      activeModules: ["jump_reach", "cmj_simple", "imtp", "sprint_handball", "agility_single", "yoyo_ir1"],
      metrics: { jr_both_two_standing: 46, cmj_mat_height: 26.4, imtp_max_force_kg: 185, sprint_5m: 0.95, sprint_10m: 1.79, sprint_20m: 3.27, agility_sec: 9.47, yoyo_ir1_m: 1000 },
      scalarTrials: { jr_both_two_standing: [45, 46], cmj_mat_height: [25.9, 26.4] },
      trialsByModule: {}
    }
  ];

  return [
    {
      id: "seed_clara",
      updatedAt: now - 1000,
      profile: {
        name: "Clara W. (Atletik eksempel)",
        sex: "Kvinde",
        dob: "2008-05-14",
        email: "",
        disciplineId: "atletik",
        category: "Eksempel",
        groupTag: "VIES Atletik",
        tags: ["VIES Atletik"],
        consentAccepted: true,
        consentAcceptedAt: now - 86400000 * 120,
        archived: false
      },
      tests: [claraT1, claraT2].map((t) => recomputeTestSessionMetrics(t, labSettings))
    },
    {
      id: "seed_sebastian",
      updatedAt: now - 2000,
      profile: {
        name: "Sebastian Friis Hansen",
        sex: "Mand",
        dob: "2009-03-21",
        email: "",
        disciplineId: "fodbold",
        category: "Eksempel",
        groupTag: "Fodbold VIES 25/26",
        tags: ["Fodbold VIES 25/26"],
        consentAccepted: true,
        consentAcceptedAt: now - 86400000 * 220,
        archived: false
      },
      tests: sebTests.map((t) => recomputeTestSessionMetrics(t, labSettings))
    },
    {
      id: "seed_anna",
      updatedAt: now - 3000,
      profile: {
        name: "Anna Margrethe Kjær Johansen",
        sex: "Kvinde",
        dob: "2009-07-11",
        email: "",
        disciplineId: "haandbold",
        category: "Eksempel",
        groupTag: "Håndbold piger 25/26",
        tags: ["Håndbold piger 25/26"],
        consentAccepted: true,
        consentAcceptedAt: now - 86400000 * 190,
        archived: false
      },
      tests: annaTests.map((t) => recomputeTestSessionMetrics(t, labSettings))
    }
  ];
}

export function ensureLabSettings(state) {
  state.appId = APP_ID;
  state.schemaVersion = SCHEMA_VERSION;
  if (!state.labSettings) {
    state.labSettings = JSON.parse(JSON.stringify(DEFAULT_LAB_SETTINGS));
  } else {
    state.labSettings = {
      ...DEFAULT_LAB_SETTINGS,
      ...state.labSettings,
      branding: { ...DEFAULT_LAB_SETTINGS.branding, ...(state.labSettings.branding || {}) },
      defaultEquipmentByModule: state.labSettings.defaultEquipmentByModule || {},
      knownEquipmentByCat: {
        ...DEFAULT_LAB_SETTINGS.knownEquipmentByCat,
        ...(state.labSettings.knownEquipmentByCat || {})
      },
      disciplines: Array.isArray(state.labSettings.disciplines)
        ? state.labSettings.disciplines
        : JSON.parse(JSON.stringify(DEFAULT_DISCIPLINES)),
      teams: Array.isArray(state.labSettings.teams) ? state.labSettings.teams : JSON.parse(JSON.stringify(DEFAULT_LAB_SETTINGS.teams)),
      knownTeamCategories: Array.isArray(state.labSettings.knownTeamCategories) && state.labSettings.knownTeamCategories.length
        ? Array.from(new Set([...DEFAULT_TEAM_CATEGORIES, ...state.labSettings.knownTeamCategories]))
        : [...DEFAULT_TEAM_CATEGORIES],
      customTestModules: Array.isArray(state.labSettings.customTestModules) ? state.labSettings.customTestModules : [],
      dismissedMergePairs: Array.isArray(state.labSettings.dismissedMergePairs) ? state.labSettings.dismissedMergePairs : [],
      doNotMergeIds: Array.isArray(state.labSettings.doNotMergeIds) ? state.labSettings.doNotMergeIds : [],
      enableAccuPowerBridge: state.labSettings.enableAccuPowerBridge !== false
    };
  }
  if (!state.trash) state.trash = { athletes: [], tests: [], rounds: [] };
  if (!Array.isArray(state.trash.athletes)) state.trash.athletes = [];
  if (!Array.isArray(state.trash.tests)) state.trash.tests = [];
  if (!Array.isArray(state.trash.rounds)) state.trash.rounds = [];
  if (!state.deletedIds) state.deletedIds = { athletes: [], tests: [], trials: [], teams: [], disciplines: [], plannedRounds: [] };
  if (!Array.isArray(state.deletedIds.athletes)) state.deletedIds.athletes = [];
  if (!Array.isArray(state.deletedIds.tests)) state.deletedIds.tests = [];
  if (!Array.isArray(state.deletedIds.trials)) state.deletedIds.trials = [];
  if (!Array.isArray(state.deletedIds.teams)) state.deletedIds.teams = [];
  if (!Array.isArray(state.deletedIds.disciplines)) state.deletedIds.disciplines = [];
  if (!Array.isArray(state.deletedIds.plannedRounds)) state.deletedIds.plannedRounds = [];

  // Automatisk 90-dages oprydning i Papirkurven, så gamle slettede kurver ikke vokser uendeligt over flere skoleår
  const TRASH_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
  const trashCutoff = Date.now() - TRASH_MAX_AGE_MS;
  const keepRecentTrash = (item) => !item?.deletedAt || Number(item.deletedAt) >= trashCutoff;
  state.trash.athletes = state.trash.athletes.filter(keepRecentTrash);
  state.trash.tests = state.trash.tests.filter(keepRecentTrash);
  state.trash.rounds = state.trash.rounds.filter(keepRecentTrash);

  // One-time cleanup of old "(Springmåtte-pakke)" / "(Kraftplatform-pakke)" suffixes — NEVER override user discipline names again!
  if (!state.labSettings._discNamesUnlockedV15) {
    state.labSettings._discNamesUnlockedV15 = true;
    for (const d of state.labSettings.disciplines || []) {
      d.name = String(d.name || "").replace(/\s*\((?:Springmåtte|Kraftplatform)-pakke\)/gi, "").trim() || d.name;
    }
  }
  for (const d of state.labSettings.disciplines || []) {
    if (Array.isArray(d.defaultModules) && d.defaultModules.includes("strength_pull")) {
      d.defaultModules = Array.from(new Set(d.defaultModules.map((id) => (id === "strength_pull" ? "imtp" : id))));
    }
  }
  for (const tm of state.labSettings.teams || []) {
    const cleanName = String(tm.name || tm.tag || "").trim();
    const oldTag = String(tm.tag || "").trim();
    if (cleanName) {
      tm.name = cleanName;
      if (!oldTag) {
        tm.tag = cleanName;
      } else if (oldTag !== cleanName) {
        const oldLow = oldTag.toLowerCase();
        for (const ath of state.athletes || []) {
          const curTags = parseAthleteTags(ath.profile);
          if (curTags.some((t) => t.toLowerCase() === oldLow)) {
            ath.profile.tags = Array.from(new Set(curTags.map((t) => (t.toLowerCase() === oldLow ? cleanName : t))));
            ath.profile.groupTag = ath.profile.tags.join(", ");
          }
        }
        tm.tag = cleanName;
      }
    }
    if (!tm.sex || !["Mand", "Kvinde", "Begge"].includes(tm.sex)) {
      tm.sex = getEffectiveTeamSex(tm);
    }
    if (tm.teamCategory === undefined) {
      tm.teamCategory = inferTeamCategoryFromName(tm);
    }
    if (!tm.createdAt || !/^\d{4}-\d{2}-\d{2}$/.test(String(tm.createdAt).trim())) {
      const inferred = getEffectiveTeamStartDate(tm, state);
      if (inferred) tm.createdAt = inferred;
    }
    if (Array.isArray(tm.customModules)) {
      tm.customModules = tm.customModules.filter((id) => Boolean(getModuleById(id, state.labSettings)));
      if (!tm.customModules.length) tm.customModules = null;
    } else {
      tm.customModules = null;
    }
    if (!Array.isArray(tm.plannedRounds)) {
      tm.plannedRounds = [];
    } else {
      const seenKeys = new Set();
      tm.plannedRounds = tm.plannedRounds
        .filter((pr) => pr && String(pr.roundLabel || pr.name || "").trim())
        .map((pr) => {
          const lbl = String(pr.roundLabel || pr.name || "Test #1").trim();
          return {
            id: pr.id || uid("pround"),
            roundLabel: lbl,
            name: String(pr.name || lbl).trim(),
            date: String(pr.date || "").trim(),
            tester: String(pr.tester || "").trim(),
            activeModules: Array.isArray(pr.activeModules)
              ? pr.activeModules.filter((id) => Boolean(getModuleById(id, state.labSettings)))
              : [],
            ipadModules: Array.isArray(pr.ipadModules) ? [...pr.ipadModules] : null,
            allowedJrVariants: Array.isArray(pr.allowedJrVariants) && pr.allowedJrVariants.length
              ? [...pr.allowedJrVariants]
              : undefined,
            updatedAt: Number(pr.updatedAt) || Date.now()
          };
        })
        .filter((pr) => {
          const k = pr.roundLabel.toLowerCase();
          if (seenKeys.has(k)) return false;
          seenKeys.add(k);
          return true;
        });
    }
  }

  // One-time cleanup of legacy placeholder "Testleder" so ONLY testers explicitly typed by the user ever appear!
  const INVENTED_LEGACY_TESTERS = new Set(["Testleder"]);
  if (!state.labSettings._testerCleanedV12) {
    state.labSettings._testerCleanedV12 = true;
    if (INVENTED_LEGACY_TESTERS.has(String(state.labSettings.lastTester || "").trim())) {
      state.labSettings.lastTester = "";
    }
    state.labSettings.knownTesters = (state.labSettings.knownTesters || []).filter(
      (x) => !INVENTED_LEGACY_TESTERS.has(String(x || "").trim())
    );
    for (const ath of state.athletes || []) {
      for (const t of ath.tests || []) {
        if (t.equipment && INVENTED_LEGACY_TESTERS.has(String(t.equipment.tester || "").trim())) {
          t.equipment.tester = "";
        }
      }
    }
  }

  // Rebuild known testers STRICTLY from user-saved testers & active tests (never invented placeholders!)
  const activeTesters = new Set(
    [
      ...(Array.isArray(state.labSettings.knownTesters) ? state.labSettings.knownTesters : []),
      state.labSettings.lastTester || ""
    ]
      .map((s) => String(s || "").trim())
      .filter((s) => Boolean(s) && !INVENTED_LEGACY_TESTERS.has(s))
  );
  const activeGroups = new Set();
  const INVENTED_LEGACY_EQUIP = new Set([
    "AccuPower Kraftplatform #1",
    "Chronojump / Springmåtte",
    "OptoJump",
    "OptoJump / Gulv",
    "Vertec / Væg-måler",
    "Witty Fotoceller",
    "Witty / Fotoceller",
    "Yo-Yo Audio / Hal"
  ]);
  // Clean one-time legacy invented equipment if not explicitly re-saved by user
  if (!state.labSettings._equipCleanedV4) {
    state.labSettings._equipCleanedV4 = true;
    state.labSettings.defaultEquipmentByModule = {};
    for (const ath of state.athletes || []) {
      for (const t of ath.tests || []) {
        if (t.moduleEquipment) {
          for (const [k, v] of Object.entries(t.moduleEquipment)) {
            if (INVENTED_LEGACY_EQUIP.has(String(v || "").trim())) delete t.moduleEquipment[k];
          }
        }
        if (t.equipment) {
          delete t.equipment.forcePlate;
          delete t.equipment.timingSystem;
        }
      }
    }
  }

  const equipByCat = {
    force_plate: new Set(),
    jump_mat: new Set(),
    jump_reach: new Set(),
    timing: new Set(),
    yoyo: new Set(),
    custom: new Set()
  };
  for (const [mid, eqVal] of Object.entries(state.labSettings.defaultEquipmentByModule || {})) {
    const clean = String(eqVal || "").trim();
    if (!clean) continue;
    const cat = getModuleById(mid, state.labSettings)?.equipCategory || "custom";
    if (equipByCat[cat]) equipByCat[cat].add(clean);
  }

  (state.labSettings.teams || []).forEach((tm) => { if (tm.tag?.trim()) activeGroups.add(tm.tag.trim()); });

  for (const ath of state.athletes || []) {
    if (!ath.profile) ath.profile = { name: "Udøver", sex: "Mand", dob: "", email: "", category: "", groupTag: "" };
    ath.profile.sex = normalizeSexValue(ath.profile.sex);
    if (!Array.isArray(ath.profile.aliases)) ath.profile.aliases = [];
    if (!ath.profile.externalIds || typeof ath.profile.externalIds !== "object") ath.profile.externalIds = {};
    const tags = parseAthleteTags(ath.profile);
    ath.profile.tags = tags;
    ath.profile.groupTag = tags.join(", ");
    tags.forEach((tg) => activeGroups.add(tg));

    for (const t of ath.tests || []) {
      if (!t.equipment) t.equipment = { tester: "" };
      if (!t.moduleEquipment || typeof t.moduleEquipment !== "object") t.moduleEquipment = {};

      for (const [mid, rawEq] of Object.entries(t.moduleEquipment || {})) {
        const eqVal = String(rawEq || "").trim();
        if (!eqVal) continue;
        const mod = getModuleById(mid, state.labSettings);
        const cat = mod?.equipCategory || "custom";
        if (equipByCat[cat]) equipByCat[cat].add(eqVal);
        else equipByCat.custom.add(eqVal);
      }

      if (t.equipment.tester?.trim() && !INVENTED_LEGACY_TESTERS.has(t.equipment.tester.trim())) activeTesters.add(t.equipment.tester.trim());
      if (Array.isArray(t.activeModules) && t.activeModules.includes("strength_pull")) {
        t.activeModules = Array.from(new Set(t.activeModules.map((id) => (id === "strength_pull" ? "imtp" : id))));
      }
      const hasForceCurves = Boolean(
        t.trialsByModule &&
        Object.values(t.trialsByModule).some((b) => Array.isArray(b?.trials) && b.trials.some((tr) => tr?.rowsEncoded?.length))
      );
      const needsLegacyFix =
        !t.metrics ||
        typeof t.metrics !== "object" ||
        t.metrics.cmj_height !== undefined ||
        t.metrics.jump_reach_cm !== undefined ||
        t.metrics.pull_strength_kg !== undefined ||
        !t._metricsReadyV36 ||
        (hasForceCurves && (!t._flightWindowFixedV44 || !t._qualityEngineV57 || !t._sjOnsetFixedV59 || !t._impulseCalibratedV60 || !t._adaptiveBwFixedV61 || !t._sjDetectFixedV63 || !t._cmjUnweightFixedV65));
      if (needsLegacyFix) {
        recomputeTestSessionMetrics(t, state.labSettings);
        if (hasForceCurves) {
          t._flightWindowFixedV44 = true;
          t._qualityEngineV57 = true;
          t._sjOnsetFixedV59 = true;
          t._impulseCalibratedV60 = true;
          t._adaptiveBwFixedV61 = true;
          t._sjDetectFixedV63 = true;
          t._cmjUnweightFixedV65 = true;
        }
      }
    }
  }

  state.labSettings.knownEquipmentByCat = {
    force_plate: Array.from(equipByCat.force_plate).filter(Boolean),
    jump_mat: Array.from(equipByCat.jump_mat).filter(Boolean),
    jump_reach: Array.from(equipByCat.jump_reach).filter(Boolean),
    timing: Array.from(equipByCat.timing).filter(Boolean),
    yoyo: Array.from(equipByCat.yoyo).filter(Boolean),
    custom: Array.from(equipByCat.custom).filter(Boolean)
  };
  state.labSettings.knownTesters = Array.from(activeTesters).filter(Boolean);
  state.labSettings.knownGroups = Array.from(activeGroups).filter(Boolean);

  return state;
}

// ==================== PER-ATHLETE INDEXEDDB ENGINE (v2: O(1) INKR. SKRIVNING + AUTOMATISK v1-MIGRERING) ====================
const IDB_DB_NAME = "force_spring_test_lab_idb";
const IDB_DB_VERSION = 2;
const IDB_LEGACY_STORE = "app_state_store";
const IDB_LEGACY_KEY = "primary_state";
const IDB_ATHLETES_STORE = "athletes_store"; // keyPath: "id" -> 1 record pr. udøver
const IDB_META_STORE = "meta_store";         // key: "workspace_meta" -> labSettings, trash, deletedIds, activeAthleteId, athleteOrder

const IDB_META_KEY = "workspace_meta";
const TAB_SYNC_CHANNEL_NAME = "vih_kraft_test_lab_tab_sync_v1";
export const CURRENT_TAB_INSTANCE_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
let _tabBroadcastChannel = null;
const _sameOriginSyncListeners = [];
let _idbDbPromise = null;
let _knownSavedAthleteIds = new Set(); // holder styr på hvilke udøver-ID'er der aktuelt ligger i athletes_store

function getTabBroadcastChannel() {
  if (_tabBroadcastChannel) return _tabBroadcastChannel;
  if (typeof window === "undefined" || typeof window.BroadcastChannel !== "function") return null;
  try {
    _tabBroadcastChannel = new window.BroadcastChannel(TAB_SYNC_CHANNEL_NAME);
    _tabBroadcastChannel.onmessage = (ev) => {
      const msg = ev?.data;
      if (!msg || msg.senderTabId === CURRENT_TAB_INSTANCE_ID) return;
      for (const fn of _sameOriginSyncListeners) {
        try { fn(msg); } catch {}
      }
    };
  } catch {
    _tabBroadcastChannel = null;
  }
  return _tabBroadcastChannel;
}

export function onSameOriginTabSync(listenerFn) {
  _sameOriginSyncListeners.push(listenerFn);
  getTabBroadcastChannel();
}

function broadcastTabMutation(writeOpts = {}, stateObj = null) {
  const ch = getTabBroadcastChannel();
  if (!ch) return;
  try {
    const dirtyIds = Array.isArray(writeOpts.dirtyAthletes)
      ? writeOpts.dirtyAthletes.map((a) => String(a?.id || "")).filter(Boolean)
      : null;
    const deletedIds = Array.isArray(writeOpts.deletedAthleteIds)
      ? writeOpts.deletedAthleteIds.map(String).filter(Boolean)
      : [];
    ch.postMessage({
      senderTabId: CURRENT_TAB_INSTANCE_ID,
      at: Date.now(),
      fullRewrite: Boolean(writeOpts.fullRewrite || dirtyIds === null),
      metaOnly: Boolean(writeOpts.metaOnly),
      dirtyAthleteIds: dirtyIds || [],
      deletedAthleteIds: deletedIds,
      activeAthleteId: stateObj?.activeAthleteId || null,
      activeTestId: stateObj?.activeTestId || null
    });
  } catch {}
}

function openIdbDatabase(attempt = 0) {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  if (_idbDbPromise) return _idbDbPromise;
  _idbDbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_DB_NAME, IDB_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_LEGACY_STORE)) {
          db.createObjectStore(IDB_LEGACY_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_ATHLETES_STORE)) {
          db.createObjectStore(IDB_ATHLETES_STORE, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(IDB_META_STORE)) {
          db.createObjectStore(IDB_META_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try { db.close(); } catch {}
          _idbDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        _idbDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        _idbDbPromise = null;
        if (attempt < 3) {
          setTimeout(() => {
            openIdbDatabase(attempt + 1).then(resolve);
          }, 300 * (attempt + 1));
        } else {
          console.warn("IndexedDB opgradering blokeret af en anden åben fane. Luk øvrige faner og genindlæs.");
          resolve(null);
        }
      };
    } catch {
      _idbDbPromise = null;
      resolve(null);
    }
  });
  return _idbDbPromise;
}

function buildMetaRecordFromState(stateObj) {
  const athletes = Array.isArray(stateObj?.athletes) ? stateObj.athletes : [];
  return {
    appId: APP_ID,
    schemaVersion: SCHEMA_VERSION,
    storageFormat: "per_athlete_v2",
    savedAt: Date.now(),
    activeAthleteId: stateObj.activeAthleteId || null,
    activeTestId: stateObj.activeTestId || null,
    labSettings: stateObj.labSettings || DEFAULT_LAB_SETTINGS,
    trash: stateObj.trash || { athletes: [], tests: [], rounds: [] },
    deletedIds: stateObj.deletedIds || { athletes: [], tests: [] },
    athleteOrder: athletes.map((a) => a?.id).filter(Boolean)
  };
}

// Læser fra per-udøver stores (athletes_store + meta_store). Hvis v2 endnu er tom, læses og migreres v1 automatisk!
export async function readStateFromIndexedDb() {
  const db = await openIdbDatabase();
  if (!db) return null;

  const v2Result = await new Promise((resolve) => {
    try {
      const tx = db.transaction([IDB_META_STORE, IDB_ATHLETES_STORE], "readonly");
      const metaReq = tx.objectStore(IDB_META_STORE).get(IDB_META_KEY);
      const athReq = tx.objectStore(IDB_ATHLETES_STORE).getAll();
      let metaVal = null;
      let athList = null;
      metaReq.onsuccess = () => { metaVal = metaReq.result || null; };
      athReq.onsuccess = () => { athList = Array.isArray(athReq.result) ? athReq.result : []; };
      tx.oncomplete = () => {
        if (metaVal && typeof metaVal === "object") {
          resolve({ meta: metaVal, athletes: athList || [] });
        } else if (Array.isArray(athList) && athList.length > 0) {
          resolve({ meta: null, athletes: athList });
        } else {
          resolve(null);
        }
      };
      tx.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (v2Result && Array.isArray(v2Result.athletes) && v2Result.athletes.length > 0) {
    const { meta, athletes } = v2Result;
    const byId = new Map();
    for (const a of athletes) {
      if (a?.id) byId.set(String(a.id), a);
    }
    const ordered = [];
    const seen = new Set();
    for (const id of meta?.athleteOrder || []) {
      const sId = String(id);
      if (byId.has(sId) && !seen.has(sId)) {
        ordered.push(byId.get(sId));
        seen.add(sId);
      }
    }
    for (const [sId, a] of byId.entries()) {
      if (!seen.has(sId)) ordered.push(a);
    }
    _knownSavedAthleteIds = new Set(ordered.map((a) => String(a.id)));

    return {
      appId: meta?.appId || APP_ID,
      schemaVersion: meta?.schemaVersion || SCHEMA_VERSION,
      activeAthleteId: meta?.activeAthleteId || ordered[0]?.id || null,
      activeTestId: meta?.activeTestId || ordered[0]?.tests?.[0]?.id || null,
      labSettings: meta?.labSettings || JSON.parse(JSON.stringify(DEFAULT_LAB_SETTINGS)),
      trash: meta?.trash || { athletes: [], tests: [], rounds: [] },
      deletedIds: meta?.deletedIds || { athletes: [], tests: [] },
      athletes: ordered
    };
  }

  // Fallback til v1 monolitisk blob ("primary_state") og migrér straks til per-udøver format + slet den gamle 35 MB dublet-blob!
  if (!db.objectStoreNames.contains(IDB_LEGACY_STORE)) return null;
  const legacyBlob = await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_LEGACY_STORE, "readonly");
      const req = tx.objectStore(IDB_LEGACY_STORE).get(IDB_LEGACY_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (legacyBlob && typeof legacyBlob === "object") {
    delete legacyBlob._storedInIndexedDb;
    delete legacyBlob._isUnsavedSeedFallback;
    const migratedOk = await writeStateToIndexedDb(legacyBlob, { fullRewrite: true, cleanupLegacyBlob: true });
    if (migratedOk) {
      console.info(`✓ IndexedDB migreret fra monolitisk v1 til per-udøver v2 (${(legacyBlob.athletes || []).length} udøvere).`);
    }
    return legacyBlob;
  }
  if (v2Result && v2Result.meta) {
    const { meta } = v2Result;
    return {
      appId: meta?.appId || APP_ID,
      schemaVersion: meta?.schemaVersion || SCHEMA_VERSION,
      activeAthleteId: meta?.activeAthleteId || null,
      activeTestId: meta?.activeTestId || null,
      labSettings: meta?.labSettings || JSON.parse(JSON.stringify(DEFAULT_LAB_SETTINGS)),
      trash: meta?.trash || { athletes: [], tests: [], rounds: [] },
      deletedIds: meta?.deletedIds || { athletes: [], tests: [] },
      athletes: []
    };
  }
  return null;
}

// O(K) målrettet læsning til multi-fane synkronisering på samme PC (læser kun de 1-2 ændrede udøvere + meta på < 1 ms!)
export async function readTargetedSyncFromIndexedDb({ athleteIds = [], includeMeta = true } = {}) {
  const db = await openIdbDatabase();
  if (!db) return null;
  const cleanIds = Array.from(new Set((athleteIds || []).map(String).filter(Boolean)));
  return new Promise((resolve) => {
    try {
      const stores = includeMeta ? [IDB_META_STORE, IDB_ATHLETES_STORE] : [IDB_ATHLETES_STORE];
      const tx = db.transaction(stores, "readonly");
      let metaVal = null;
      const fetchedAthletes = [];

      if (includeMeta) {
        const mReq = tx.objectStore(IDB_META_STORE).get(IDB_META_KEY);
        mReq.onsuccess = () => { metaVal = mReq.result || null; };
      }
      if (cleanIds.length > 0) {
        const aStore = tx.objectStore(IDB_ATHLETES_STORE);
        for (const idStr of cleanIds) {
          const aReq = aStore.get(idStr);
          aReq.onsuccess = () => {
            if (aReq.result && aReq.result.id) fetchedAthletes.push(aReq.result);
          };
        }
      }
      tx.oncomplete = () => resolve({ meta: metaVal, athletes: fetchedAthletes });
      tx.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

// Skriver enten KUN de berørte udøvere + meta (O(1), typisk < 2 ms) eller fuld synkronisering ved import/nulstilling
export async function writeStateToIndexedDb(
  stateObj,
  { dirtyAthletes = null, deletedAthleteIds = null, metaOnly = false, fullRewrite = false, cleanupLegacyBlob = false } = {}
) {
  if (!stateObj) return false;
  const db = await openIdbDatabase();
  if (!db) return false;

  const allAthletes = Array.isArray(stateObj.athletes) ? stateObj.athletes : [];
  const currentIds = new Set(allAthletes.map((a) => (a?.id ? String(a.id) : "")).filter(Boolean));

  const implicitRemovals = [];
  if (!fullRewrite && _knownSavedAthleteIds.size > 0) {
    for (const oldId of _knownSavedAthleteIds) {
      if (!currentIds.has(oldId)) implicitRemovals.push(oldId);
    }
  }
  const mustFullSync = fullRewrite || (_knownSavedAthleteIds.size === 0 && !metaOnly && !Array.isArray(dirtyAthletes));

  return new Promise((resolve) => {
    try {
      const storeNames = [IDB_META_STORE, IDB_ATHLETES_STORE];
      if (cleanupLegacyBlob && db.objectStoreNames.contains(IDB_LEGACY_STORE)) {
        storeNames.push(IDB_LEGACY_STORE);
      }
      const tx = db.transaction(storeNames, "readwrite");
      const metaStore = tx.objectStore(IDB_META_STORE);
      const athStore = tx.objectStore(IDB_ATHLETES_STORE);

      metaStore.put(buildMetaRecordFromState(stateObj), IDB_META_KEY);

      if (mustFullSync) {
        const keysReq = athStore.getAllKeys();
        keysReq.onsuccess = () => {
          const existingKeys = Array.isArray(keysReq.result) ? keysReq.result : [];
          for (const k of existingKeys) {
            if (!currentIds.has(String(k))) athStore.delete(k);
          }
          for (const ath of allAthletes) {
            if (ath?.id) athStore.put(ath);
          }
        };
      } else {
        const idsToRemove = new Set([
          ...(Array.isArray(deletedAthleteIds) ? deletedAthleteIds.map(String) : []),
          ...implicitRemovals
        ]);
        for (const remId of idsToRemove) {
          if (remId && !currentIds.has(remId)) {
            athStore.delete(remId);
          }
        }
        if (!metaOnly) {
          const listToPut = Array.isArray(dirtyAthletes) ? dirtyAthletes : allAthletes;
          for (const ath of listToPut) {
            if (ath?.id && currentIds.has(String(ath.id))) {
              athStore.put(ath);
            }
          }
        }
      }

      if (cleanupLegacyBlob && storeNames.includes(IDB_LEGACY_STORE)) {
        tx.objectStore(IDB_LEGACY_STORE).delete(IDB_LEGACY_KEY);
      }

      tx.oncomplete = () => {
        _knownSavedAthleteIds = currentIds;
        resolve(true);
      };
      tx.onerror = (err) => {
        console.error("IndexedDB transaktionsfejl:", tx.error || err);
        resolve(false);
      };
      tx.onabort = (err) => {
        console.error("IndexedDB skrivning afbrudt:", tx.error || err);
        resolve(false);
      };
    } catch (err) {
      console.error("IndexedDB put-fejl:", err);
      resolve(false);
    }
  });
}

export async function clearIndexedDbState() {
  const db = await openIdbDatabase();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const stores = [IDB_META_STORE, IDB_ATHLETES_STORE];
      if (db.objectStoreNames.contains(IDB_LEGACY_STORE)) stores.push(IDB_LEGACY_STORE);
      const tx = db.transaction(stores, "readwrite");
      tx.objectStore(IDB_META_STORE).clear();
      tx.objectStore(IDB_ATHLETES_STORE).clear();
      if (stores.includes(IDB_LEGACY_STORE)) tx.objectStore(IDB_LEGACY_STORE).clear();
      tx.oncomplete = () => {
        _knownSavedAthleteIds = new Set();
        resolve(true);
      };
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function buildCompactLocalStoragePointer(stateObj) {
  try {
    const slimSettings = { ...(stateObj.labSettings || {}) };
    if (slimSettings.branding && String(slimSettings.branding.customLogoDataUrl || "").length > 60000) {
      slimSettings.branding = { ...slimSettings.branding, customLogoDataUrl: "" };
    }
    const slim = {
      appId: APP_ID,
      schemaVersion: SCHEMA_VERSION,
      activeAthleteId: stateObj.activeAthleteId || null,
      activeTestId: stateObj.activeTestId || null,
      labSettings: slimSettings,
      trash: {
        athletes: [],
        tests: [],
        rounds: Array.isArray(stateObj.trash?.rounds) ? stateObj.trash.rounds : []
      },
      deletedIds: stateObj.deletedIds || { athletes: [], tests: [] },
      _storedInIndexedDb: true,
      _senderTabId: CURRENT_TAB_INSTANCE_ID,
      _savedAt: Date.now(),
      athletes: []
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
  } catch {
    // Ignorér localStorage-kvote; fuldt datasæt + kraftkurver ligger i IndexedDB
  }
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seedSettings = JSON.parse(JSON.stringify(DEFAULT_LAB_SETTINGS));
      const athletes = buildSeedAthletes(seedSettings);
      return ensureLabSettings({
        activeAthleteId: athletes[0]?.id || null,
        activeTestId: athletes[0]?.tests?.[0]?.id || null,
        labSettings: seedSettings,
        trash: { athletes: [], tests: [], rounds: [] },
        deletedIds: { athletes: [], tests: [] },
        _isUnsavedSeedFallback: true,
        athletes
      });
    }
    const parsed = JSON.parse(raw);
    return ensureLabSettings(parsed);
  } catch {
    const athletes = buildSeedAthletes();
    return ensureLabSettings({
      activeAthleteId: athletes[0]?.id || null,
      activeTestId: athletes[0]?.tests?.[0]?.id || null,
      labSettings: JSON.parse(JSON.stringify(DEFAULT_LAB_SETTINGS)),
      trash: { athletes: [], tests: [], rounds: [] },
      deletedIds: { athletes: [], tests: [] },
      _isUnsavedSeedFallback: true,
      athletes
    });
  }
}

export async function hydrateStateFromIndexedDb(currentState) {
  try {
    const savedIdb = await readStateFromIndexedDb();
    const curIsLegacyRealData =
      Array.isArray(currentState?.athletes) &&
      currentState.athletes.length > 0 &&
      !currentState._storedInIndexedDb &&
      !currentState._isUnsavedSeedFallback;

    if (!savedIdb || typeof savedIdb !== "object") {
      // SIKKERHEDSLÅS: Overskriv ALDRIG IndexedDB med en tom localStorage-peger (`_storedInIndexedDb: true`, `athletes: []`)!
      if (currentState && !currentState._storedInIndexedDb) {
        delete currentState._isUnsavedSeedFallback;
        await writeStateToIndexedDb(currentState, { fullRewrite: true });
        buildCompactLocalStoragePointer(currentState);
      }
      return { state: currentState, hydratedFromIdb: false };
    }

    delete savedIdb._storedInIndexedDb;
    delete savedIdb._isUnsavedSeedFallback;
    const normalized = ensureLabSettings(savedIdb);
    const idbCount = Array.isArray(normalized?.athletes) ? normalized.athletes.length : 0;
    const curCount = curIsLegacyRealData ? currentState.athletes.length : 0;

    if (curIsLegacyRealData && curCount > idbCount) {
      await writeStateToIndexedDb(currentState, { fullRewrite: true });
      buildCompactLocalStoragePointer(currentState);
      return { state: currentState, hydratedFromIdb: false };
    }

    return { state: normalized, hydratedFromIdb: true };
  } catch (err) {
    console.error("IndexedDB hydreringsfejl:", err);
    return { state: currentState, hydratedFromIdb: false };
  }
}

let _pendingSaveState = null;
let _pendingDirtyAthletesMap = new Map();
let _pendingDeletedAthleteIds = new Set();
let _pendingFullRewrite = false;
let _pendingHasUnspecifiedMutation = false;
let _saveStateTimer = null;
let _saveFlushListenersBound = false;

async function writeStateNow(target, writeOpts = {}) {
  if (!target) return false;
  if (!target?.labSettings) ensureLabSettings(target);
  delete target._storedInIndexedDb;
  delete target._isUnsavedSeedFallback;

  const ok = await writeStateToIndexedDb(target, writeOpts);
  if (ok) {
    buildCompactLocalStoragePointer(target);
    broadcastTabMutation(writeOpts, target);
    return true;
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(target));
    return true;
  } catch {
    buildCompactLocalStoragePointer(target);
    return false;
  }
}

function consumeQueuedIdbWriteOpts(forceFullRewrite = false) {
  const fullRewrite = Boolean(forceFullRewrite || _pendingFullRewrite);
  const dirtyAthletes = (!fullRewrite && !_pendingHasUnspecifiedMutation)
    ? Array.from(_pendingDirtyAthletesMap.values())
    : null;
  const deletedAthleteIds = Array.from(_pendingDeletedAthleteIds);
  const metaOnly = !fullRewrite && !_pendingHasUnspecifiedMutation && dirtyAthletes.length === 0;

  _pendingDirtyAthletesMap.clear();
  _pendingDeletedAthleteIds.clear();
  _pendingFullRewrite = false;
  _pendingHasUnspecifiedMutation = false;

  return {
    fullRewrite,
    dirtyAthletes,
    deletedAthleteIds,
    metaOnly
  };
}

export function flushSaveStateNow(explicitState = null, { fullRewrite = false } = {}) {
  const target = explicitState || _pendingSaveState;
  if (_saveStateTimer) {
    clearTimeout(_saveStateTimer);
    _saveStateTimer = null;
  }
  _pendingSaveState = null;
  const isDirectFullStateCall = Boolean(explicitState) && _pendingDirtyAthletesMap.size === 0 && !_pendingHasUnspecifiedMutation;
  const opts = consumeQueuedIdbWriteOpts(fullRewrite || isDirectFullStateCall);
  if (!target) return Promise.resolve(false);
  return writeStateNow(target, opts);
}

export function saveState(
  state,
  { immediate = false, athlete = null, athletes = null, deletedAthleteIds = null, metaOnly = false, fullRewrite = false } = {}
) {
  if (!state) return Promise.resolve(false);
  if (!state?.labSettings) ensureLabSettings(state);

  if (fullRewrite) {
    _pendingFullRewrite = true;
  } else {
    const hasScopedHints = Boolean(
      athlete ||
      (Array.isArray(athletes) && athletes.length > 0) ||
      (Array.isArray(deletedAthleteIds) && deletedAthleteIds.length > 0) ||
      metaOnly
    );
    if (hasScopedHints) {
      if (athlete?.id) _pendingDirtyAthletesMap.set(String(athlete.id), athlete);
      if (Array.isArray(athletes)) {
        for (const a of athletes) {
          if (a?.id) _pendingDirtyAthletesMap.set(String(a.id), a);
        }
      }
      if (Array.isArray(deletedAthleteIds)) {
        for (const id of deletedAthleteIds) {
          if (id) {
            const sId = String(id);
            _pendingDeletedAthleteIds.add(sId);
            _pendingDirtyAthletesMap.delete(sId);
          }
        }
      }
    } else {
      _pendingHasUnspecifiedMutation = true;
    }
  }

  if (immediate || typeof window === "undefined") {
    return flushSaveStateNow(state, { fullRewrite });
  }
  _pendingSaveState = state;
  if (!_saveFlushListenersBound) {
    _saveFlushListenersBound = true;
    window.addEventListener("pagehide", () => { void flushSaveStateNow(); });
    window.addEventListener("beforeunload", () => { void flushSaveStateNow(); });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void flushSaveStateNow();
    });
  }
  if (_saveStateTimer) return Promise.resolve(true);
  // Kort debounce (90 ms): kun ændrede udøvere (~10-50 KB) skrives til IndexedDB (< 2 ms)
  _saveStateTimer = setTimeout(() => {
    _saveStateTimer = null;
    const toWrite = _pendingSaveState;
    _pendingSaveState = null;
    if (!toWrite) return;
    const opts = consumeQueuedIdbWriteOpts(false);
    void writeStateNow(toWrite, opts);
  }, 90);
  return Promise.resolve(true);
}


export function getEffectiveTeamSex(team) {
  if (!team) return "Begge";
  const raw = String(team.sex || "").trim();
  if (raw === "Mand" || raw === "Kvinde" || raw === "Begge") return raw;
  const nm = String(team.name || team.tag || "").toLowerCase();
  if (/\b(drenge|dreng|herre|herrer|mænd|mand)\b/.test(nm)) return "Mand";
  if (/\b(piger|pige|dame|damer|kvinder|kvinde)\b/.test(nm)) return "Kvinde";
  return "Begge";
}

export function getEffectiveTeamStartDate(team, state) {
  if (!team) return "";
  if (team.createdAt && /^\d{4}-\d{2}-\d{2}$/.test(String(team.createdAt).trim())) {
    return String(team.createdAt).trim();
  }
  const tg = String(team.tag || team.name || "").toLowerCase();
  let earliest = "";
  if (tg && state && Array.isArray(state.athletes)) {
    for (const a of state.athletes) {
      if (a.profile?.archived) continue;
      if (!(a.profile?.tags || []).some((t) => String(t || "").toLowerCase() === tg)) continue;
      for (const tst of a.tests || []) {
        const d = String(tst.date || "").slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!earliest || d < earliest)) earliest = d;
      }
    }
  }
  if (earliest) return earliest;
  const m = String(team.name || "").match(/\b(\d{2})\/(\d{2})\b/);
  if (m) {
    const yy = parseInt(m[1], 10);
    const fullY = yy >= 70 ? 1900 + yy : 2000 + yy;
    return `${fullY}-08-01`;
  }
  return "";
}


export function inferTeamCategoryFromName(team) {
  if (!team) return "";
  const nm = String(team.name || team.tag || "").toLowerCase();
  if (/\bvies\b|efterskole/.test(nm)) return "VIES";
  if (/\bvih\b|højskole|hojskole/.test(nm)) return "VIH";
  if (/\bgymnasi(um|e|et)?\b|\bhf\b|\bstx\b|\bhhx\b|\bhtx\b/.test(nm)) return "Gymnasium";
  if (/\bekstern\b|\bklub\b/.test(nm)) return "Ekstern";
  return "";
}

export function getEffectiveTeamCategory(team) {
  if (!team) return "";
  if (typeof team.teamCategory === "string") return team.teamCategory.trim();
  return inferTeamCategoryFromName(team);
}

export function formatTeamCategoryBadge(catVal) {
  const c = String(catVal || "").trim();
  if (c === "VIH") return { label: "🏫 VIH", short: "VIH", bg: "#fff7ed", border: "#fed7aa", color: "#c2410c" };
  if (c === "VIES") return { label: "🏫 VIES", short: "VIES", bg: "#ecfdf5", border: "#a7f3d0", color: "#047857" };
  if (c === "Gymnasium") return { label: "🎓 Gymnasium", short: "Gymnasium", bg: "#eef2ff", border: "#c7d2fe", color: "#4338ca" };
  if (c === "Ekstern") return { label: "🌐 Ekstern", short: "Ekstern", bg: "#f1f5f9", border: "#cbd5e1", color: "#334155" };
  if (c) return { label: `🏷️ ${c}`, short: c, bg: "#f8fafc", border: "#cbd5e1", color: "#334155" };
  return null;
}

export function teamCategoryToDefaultAthleteCategory(teamCat) {
  const c = String(teamCat || "").trim();
  if (c === "VIES") return "Efterskoleelev";
  if (c === "VIH") return "Højskoleelev";
  if (c === "Gymnasium") return "Gymnasie";
  if (c === "Ekstern") return "Ekstern";
  return "Efterskoleelev";
}


export function upsertPlannedRoundOnTeam(team, roundSpec = {}, oldKeyLow = "", state = null) {
  if (!team) return null;
  if (!Array.isArray(team.plannedRounds)) team.plannedRounds = [];
  const lbl = String(roundSpec.roundLabel || roundSpec.name || "Test #1").trim() || "Test #1";
  const newKey = lbl.toLowerCase();
  const matchKey = String(oldKeyLow || newKey).trim().toLowerCase();

  let entry = team.plannedRounds.find((pr) => String(pr.roundLabel || pr.name || "").trim().toLowerCase() === matchKey)
    || team.plannedRounds.find((pr) => String(pr.roundLabel || pr.name || "").trim().toLowerCase() === newKey);

  if (!entry) {
    entry = {
      id: roundSpec.id || uid("pround"),
      roundLabel: lbl,
      name: roundSpec.name || lbl,
      date: roundSpec.date || new Date().toISOString().slice(0, 10),
      tester: roundSpec.tester || "",
      activeModules: Array.isArray(roundSpec.activeModules) ? [...roundSpec.activeModules] : [],
      ipadModules: Array.isArray(roundSpec.ipadModules) ? [...roundSpec.ipadModules] : null,
      allowedJrVariants: Array.isArray(roundSpec.allowedJrVariants) ? [...roundSpec.allowedJrVariants] : undefined,
      updatedAt: Date.now()
    };
    team.plannedRounds.push(entry);
  } else {
    entry.roundLabel = lbl;
    entry.name = roundSpec.name || lbl;
    if (roundSpec.date !== undefined) entry.date = roundSpec.date;
    if (roundSpec.tester !== undefined) entry.tester = roundSpec.tester;
    if (Array.isArray(roundSpec.activeModules)) entry.activeModules = [...roundSpec.activeModules];
    if (roundSpec.ipadModules !== undefined) {
      entry.ipadModules = Array.isArray(roundSpec.ipadModules) ? [...roundSpec.ipadModules] : null;
    }
    if (Array.isArray(roundSpec.allowedJrVariants)) {
      entry.allowedJrVariants = [...roundSpec.allowedJrVariants];
    }
    entry.updatedAt = Date.now();
  }

  const dedup = [];
  const seen = new Set();
  for (const pr of team.plannedRounds) {
    const k = String(pr.roundLabel || pr.name || "").trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    dedup.push(pr);
  }
  team.plannedRounds = dedup;
  team.plannedRounds.sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  team.updatedAt = Date.now();
  if (state && Array.isArray(state.deletedIds?.plannedRounds)) {
    const kLow = lbl.toLowerCase();
    const k1 = makePlannedRoundTombstoneKey(team.id, kLow);
    const k2 = makePlannedRoundTombstoneKey(team.tag || team.name, kLow);
    state.deletedIds.plannedRounds = state.deletedIds.plannedRounds.filter((x) => x !== k1 && x !== k2);
  }
  return entry;
}

export function makePlannedRoundTombstoneKey(teamIdOrTag, roundLabelOrKey) {
  const tPart = String(teamIdOrTag || "").trim().toLowerCase();
  const rPart = String(roundLabelOrKey || "").trim().toLowerCase();
  return tPart && rPart ? `${tPart}::${rPart}` : "";
}

const FORCE_MOD_TO_ACP_KIND = {
  cmj_force: "cmj",
  abalakov_force: "abalakov",
  sj_force: "sj",
  dj_force: "dj",
  imtp: "imtp"
};

/**
 * Flytter ét eller flere kraftplatform-forsøg (.acp) fra ét modul (f.eks. cmj_force) til et andet (f.eks. sj_force),
 * opdaterer trial.kind / moduleId, tombstoner det gamle trialId (så Cloud Sync aldrig duplikerer forsøget under det gamle modul),
 * rydder gamle nøgletal hvis kildemodulet tømmes, og genberegner begge moduler med det samme.
 */
export function moveForceTrialsToModule({
  state,
  athlete,
  test,
  fromModId,
  toModId,
  trialIds = []
} = {}) {
  if (!test || !fromModId || !toModId || fromModId === toModId) {
    return { ok: false, movedCount: 0, newTrialIds: [] };
  }
  const srcModObj = test.trialsByModule?.[fromModId];
  if (!srcModObj || !Array.isArray(srcModObj.trials) || !srcModObj.trials.length) {
    return { ok: false, movedCount: 0, newTrialIds: [] };
  }
  const toModDef = getModuleById(toModId, state?.labSettings);
  if (!toModDef || !toModDef.supportsAcp) {
    return { ok: false, movedCount: 0, newTrialIds: [] };
  }

  const targetIdSet = new Set((Array.isArray(trialIds) ? trialIds : [trialIds]).filter(Boolean).map(String));
  const movingTrials = targetIdSet.size > 0
    ? srcModObj.trials.filter((tr) => tr && targetIdSet.has(String(tr.id)))
    : [...srcModObj.trials];

  if (!movingTrials.length) {
    return { ok: false, movedCount: 0, newTrialIds: [] };
  }

  const nowMs = Date.now();
  const nextKind = toModDef.acpKind || FORCE_MOD_TO_ACP_KIND[toModId] || "cmj";

  if (!test.trialsByModule[toModId] || typeof test.trialsByModule[toModId] !== "object") {
    test.trialsByModule[toModId] = { selectionMode: "best", bestTrialId: null, trials: [] };
  }
  if (!Array.isArray(test.trialsByModule[toModId].trials)) {
    test.trialsByModule[toModId].trials = [];
  }

  // Sørg for at mål-modulet er aktivt på testrunden, og nulstil evt. gamle felt-tombstones på mål-modulets nøgletal
  if (!Array.isArray(test.activeModules)) test.activeModules = [];
  if (!test.activeModules.includes(toModId)) {
    test.activeModules.push(toModId);
  }
  const destFieldKeys = (toModDef.fields || []).map((f) => f.key);
  if (toModId === "imtp") destFieldKeys.push("imtp_imp_100", "imtp_imp_200", "imtp_imp_250");
  clearFieldTombstoneOnSet(test, destFieldKeys);

  // Kopiér evt. udstyrsvalg fra kildemodulet, hvis målmodulet ikke har et sat endnu
  if (test.moduleEquipment?.[fromModId] && !test.moduleEquipment?.[toModId]) {
    test.moduleEquipment[toModId] = test.moduleEquipment[fromModId];
  }

  const movingOldIds = new Set(movingTrials.map((tr) => String(tr.id)));
  const newTrialIds = [];

  for (const origTr of movingTrials) {
    recordTrialTombstone(state, test, origTr.id);
    const newId = uid("trial");
    newTrialIds.push(newId);
    const cloned = JSON.parse(JSON.stringify(origTr));
    cloned.id = newId;
    cloned.kind = nextKind;
    cloned.moduleId = toModId;
    cloned.customOnsetSec = null; // Lad mål-protokollens egen t0-detektor finde rigtig startstreg
    cloned.metrics = {};
    cloned.markers = {};
    delete cloned.quality;
    test.trialsByModule[toModId].trials.push(cloned);
  }

  // Fjern de flyttede forsøg fra kildemodulet
  srcModObj.trials = srcModObj.trials.filter((tr) => tr && !movingOldIds.has(String(tr.id)));
  if (srcModObj.selectionMode && movingOldIds.has(String(srcModObj.selectionMode))) {
    srcModObj.selectionMode = "best";
  }

  // Hvis kildemodulet nu er helt tomt for kurver (og ikke har manuelle scalarTrials), ryd kildemodulets nøgletal pænt
  const fromModDef = getModuleById(fromModId, state?.labSettings);
  if (srcModObj.trials.length === 0 && fromModDef) {
    const hasManualScalars = (fromModDef.fields || []).some(
      (f) => Array.isArray(test.scalarTrials?.[f.key]) && test.scalarTrials[f.key].some((v) => v !== "" && v !== null && v !== undefined)
    );
    if (!hasManualScalars) {
      const clearedKeys = (fromModDef.fields || []).map((f) => f.key);
      if (fromModId === "imtp") clearedKeys.push("imtp_imp_100", "imtp_imp_200", "imtp_imp_250");
      for (const ck of clearedKeys) {
        if (test.metrics && ck in test.metrics) {
          test.metrics[ck] = null;
        }
      }
      recordClearedMetricStamp(test, clearedKeys, nowMs);
      // Hvis kildemodulet nu står helt tomt efter flytning, fjern det fra activeModules så der ikke efterlades et spøgelseskort
      test.activeModules = (test.activeModules || []).filter((mId) => mId !== fromModId);
    }
  }

  test.updatedAt = nowMs;
  if (athlete) athlete.updatedAt = nowMs;
  recomputeTestSessionMetrics(test, state?.labSettings);

  return {
    ok: true,
    movedCount: newTrialIds.length,
    newTrialIds,
    sourceEmpty: srcModObj.trials.length === 0
  };
}

export function recordTrialTombstone(state, testObj, trialId) {
  if (!trialId) return;
  const sId = String(trialId);
  if (testObj && typeof testObj === "object") {
    testObj._deletedTrialIds = Array.isArray(testObj._deletedTrialIds) ? testObj._deletedTrialIds : [];
    if (!testObj._deletedTrialIds.includes(sId)) testObj._deletedTrialIds.push(sId);
  }
  if (state) {
    state.deletedIds = state.deletedIds || {};
    state.deletedIds.trials = Array.isArray(state.deletedIds.trials) ? state.deletedIds.trials : [];
    if (!state.deletedIds.trials.includes(sId)) {
      state.deletedIds.trials.push(sId);
      if (state.deletedIds.trials.length > 2000) {
        state.deletedIds.trials = state.deletedIds.trials.slice(-2000);
      }
    }
  }
}

export function recordClearedMetricStamp(testObj, metricKeys = [], atMs = Date.now()) {
  if (!testObj || typeof testObj !== "object") return;
  testObj._clearedFields = (testObj._clearedFields && typeof testObj._clearedFields === "object")
    ? { ...testObj._clearedFields }
    : {};
  const keys = Array.isArray(metricKeys) ? metricKeys : [metricKeys];
  for (const k of keys) {
    if (k) testObj._clearedFields[String(k)] = atMs;
  }
}

export function clearFieldTombstoneOnSet(testObj, metricKeys = []) {
  if (!testObj?._clearedFields) return;
  const keys = Array.isArray(metricKeys) ? metricKeys : [metricKeys];
  for (const k of keys) {
    if (k && k in testObj._clearedFields) delete testObj._clearedFields[k];
  }
}

export function removePlannedRoundFromTeam(team, roundKeyLow, state = null) {
  if (!team || !Array.isArray(team.plannedRounds)) return null;
  const k = String(roundKeyLow || "").trim().toLowerCase();
  const idx = team.plannedRounds.findIndex((pr) => String(pr.roundLabel || pr.name || "").trim().toLowerCase() === k);
  if (idx === -1) return null;
  const [removed] = team.plannedRounds.splice(idx, 1);
  team.updatedAt = Date.now();
  if (state) {
    state.deletedIds = state.deletedIds || {};
    state.deletedIds.plannedRounds = Array.isArray(state.deletedIds.plannedRounds) ? state.deletedIds.plannedRounds : [];
    for (const tk of [makePlannedRoundTombstoneKey(team.id, k), makePlannedRoundTombstoneKey(team.tag || team.name, k)]) {
      if (tk && !state.deletedIds.plannedRounds.includes(tk)) {
        state.deletedIds.plannedRounds.push(tk);
      }
    }
  }
  return removed;
}

export function syncPlannedRoundsToAthlete(ath, team, labSettings = null) {
  if (!ath || !team || !Array.isArray(team.plannedRounds) || !team.plannedRounds.length) return false;
  ath.tests = Array.isArray(ath.tests) ? ath.tests : [];
  let addedAny = false;
  for (const pr of team.plannedRounds) {
    const lbl = String(pr.roundLabel || pr.name || "").trim();
    if (!lbl) continue;
    const rKey = lbl.toLowerCase();
    const exists = ath.tests.some((t) => String(t.roundLabel || t.name || "").trim().toLowerCase() === rKey);
    if (!exists) {
      const prev = ath.tests[ath.tests.length - 1] || null;
      const mods = Array.isArray(pr.activeModules) && pr.activeModules.length
        ? [...pr.activeModules]
        : getEffectiveModulesForTeam(team, labSettings);
      const newT = {
        id: uid("tst"),
        updatedAt: Date.now(),
        _metricsReadyV36: true,
        name: `Test #${ath.tests.length + 1} — ${lbl}`,
        roundLabel: lbl,
        date: pr.date || new Date().toISOString().slice(0, 10),
        weightKg: "",
        heightCm: prev?.heightCm ?? "",
        invalidTest: false,
        equipment: { tester: pr.tester || labSettings?.lastTester || "" },
        moduleEquipment: { ...(prev?.moduleEquipment || {}) },
        jumpReachVariants: prev?.jumpReachVariants ? [...prev.jumpReachVariants] : ["jr_both_two_standing"],
        ...(Array.isArray(pr.allowedJrVariants) && pr.allowedJrVariants.length ? { allowedJrVariants: [...pr.allowedJrVariants] } : {}),
        activeModules: mods,
        ...(Array.isArray(pr.ipadModules) ? { ipadModules: [...pr.ipadModules] } : {}),
        metrics: {},
        scalarTrials: {},
        coupledTrials: {},
        collapsedModules: [],
        trialsByModule: {}
      };
      recomputeTestSessionMetrics(newT, labSettings);
      ath.tests.push(newT);
      addedAny = true;
    }
  }
  if (addedAny) {
    ath.tests.sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
    ath.updatedAt = Date.now();
  }
  return addedAny;
}

export function syncTeamPlannedRoundsForAllTags(ath, labSettings = null) {
  if (!ath || !labSettings?.teams?.length) return false;
  const aTagsLow = (ath.profile?.tags || []).map((t) => String(t || "").trim().toLowerCase()).filter(Boolean);
  if (!aTagsLow.length) return false;
  let changed = false;
  for (const tm of labSettings.teams) {
    const tgLow = String(tm.tag || tm.name || "").trim().toLowerCase();
    if (tgLow && aTagsLow.includes(tgLow)) {
      if (syncPlannedRoundsToAthlete(ath, tm, labSettings)) changed = true;
    }
  }
  return changed;
}


// ==================== 5-LAGS KVALITETSTJEK & OUTLIER-DETEKTOR (QC) ====================
function fmtQcDa(val, dec = 1) {
  if (val === null || val === undefined || val === "" || !Number.isFinite(Number(val))) return "–";
  return Number(val).toFixed(dec).replace(".", ",");
}

/**
 * Evaluerer spredning på tværs af forsøg (Springmåtte, Jump & Reach, Sprint-løb, Agility, .acp-forsøg).
 * Returnerer { outlierMap: Map<idx, { severity, reason }>, summaryFlag: { severity, text } | null }
 */
/**
 * Måler nedadgående bevægelse (countermovement / vægtaflastnings-dyk i N under hvile-baseline) i de sidste 0,50 s før træk-start t0 på et IMTP-forsøg.
 * Tærskel kalibreret på databasen: < 25 N er normal stå-ro (p75 = 25 N), >= 25 N er tydeligt dyk (🟡 advarsel), >= 75 N er kraftigt countermovement (🔴 kritisk).
 */
export function measureImtpTrialPrePullDip(tr) {
  if (!tr) return { dipN: 0, dipSec: null, onsetSec: null };
  if (typeof tr.markers?.prePullDipN === "number" && Number.isFinite(tr.markers.prePullDipN) && tr.customOnsetSec == null) {
    return {
      dipN: tr.markers.prePullDipN,
      dipSec: tr.markers.prePullDipSec ?? null,
      onsetSec: tr.markers.onsetSec ?? null
    };
  }
  const rows = tr.rowsEncoded;
  if (!Array.isArray(rows) || rows.length < 20) return { dipN: 0, dipSec: null, onsetSec: null };
  const series = decodeCompactSeries(rows);
  if (series.length < 20) return { dipN: 0, dipSec: null, onsetSec: null };

  const maxQuiet = Math.max(6, Math.min(70, Math.floor(series.length * 0.15)));
  const seedLen = Math.max(5, Math.min(15, Math.floor(series.length * 0.03)));
  const seedVals = series.slice(0, seedLen).map((p) => p.fz).sort((a, b) => a - b);
  const seedMed = seedVals[Math.floor(seedVals.length / 2)] ?? series[0].fz;
  let quietCount = seedLen;
  while (quietCount < maxQuiet && Math.abs(series[quietCount].fz - seedMed) <= 45) {
    quietCount++;
  }
  let baseSum = 0;
  for (let i = 0; i < quietCount; i++) baseSum += series[i].fz;
  const baselineN = baseSum / Math.max(1, quietCount);
  let varSum = 0;
  for (let i = 0; i < quietCount; i++) varSum += (series[i].fz - baselineN) ** 2;
  const sdN = Math.sqrt(varSum / Math.max(1, quietCount));

  let onsetSec = typeof tr.customOnsetSec === "number" && Number.isFinite(tr.customOnsetSec)
    ? tr.customOnsetSec
    : (typeof tr.markers?.onsetSec === "number" && tr.markers.onsetSec > 0 ? tr.markers.onsetSec : null);

  if (onsetSec === null) {
    const thresh = baselineN + Math.max(22, 5 * sdN);
    let firstCrossIdx = series.findIndex((pt, idx) => idx > 5 && pt.fz > thresh && series[Math.min(series.length - 1, idx + 8)].fz > thresh + 120);
    if (firstCrossIdx === -1) firstCrossIdx = series.findIndex((pt) => pt.fz > thresh);
    if (firstCrossIdx > 0) {
      const fineThresh = baselineN + Math.max(7.5, 2.5 * sdN);
      let k = firstCrossIdx;
      while (k > 1 && series[k].fz > fineThresh) k--;
      onsetSec = series[k].t;
    } else {
      onsetSec = series[0].t;
    }
  }

  if (onsetSec <= 0.08) return { dipN: 0, dipSec: null, onsetSec };
  const preWin = series.filter((p) => p.t >= Math.max(0.03, onsetSec - 0.50) && p.t <= onsetSec + 0.01);
  if (preWin.length < 3) return { dipN: 0, dipSec: null, onsetSec };

  let minPt = preWin[0];
  for (const p of preWin) {
    if (p.fz < minPt.fz) minPt = p;
  }
  const beforeMin = series.filter((p) => p.t >= Math.max(0, minPt.t - 0.35) && p.t <= Math.max(0.02, minPt.t - 0.08));
  const localBaseN = beforeMin.length >= 3
    ? beforeMin.reduce((acc, p) => acc + p.fz, 0) / beforeMin.length
    : baselineN;
  const effDip = Math.max(baselineN - minPt.fz, localBaseN - minPt.fz);
  if (effDip <= 0) return { dipN: 0, dipSec: null, onsetSec };
  return {
    dipN: +effDip.toFixed(1),
    dipSec: +minPt.t.toFixed(3),
    onsetSec: +onsetSec.toFixed(3)
  };
}

export function evaluateTrialSpreadOutliers(rawValues, {
  dir = "higher",
  unit = "cm",
  dec = 1,
  mode = "best",
  label = "Måling",
  pickedIdx = null
} = {}) {
  const outlierMap = new Map();
  if (!Array.isArray(rawValues) || rawValues.length < 2) {
    return { outlierMap, summaryFlag: null };
  }

  const parsed = rawValues
    .map((raw, idx) => {
      const n = raw === "" || raw === null || raw === undefined ? NaN : Number(String(raw).replace(",", "."));
      return Number.isFinite(n) && n > 0 ? { idx, val: n } : null;
    })
    .filter(Boolean);

  if (parsed.length < 2) {
    return { outlierMap, summaryFlag: null };
  }

  // Sortér fra bedste til dårligste forsøg
  const ordered = [...parsed].sort((a, b) => (dir === "lower" ? a.val - b.val : b.val - a.val));
  const best = ordered[0];
  const second = ordered[1];
  const worst = ordered[ordered.length - 1];
  const secondWorst = ordered[ordered.length - 2];
  const uStr = unit && unit !== "ratio" ? ` ${unit}` : "";

  let minPct = 22;
  let critPct = 38;
  let minAbs = 0;
  let critAbs = Infinity;

  if (unit === "cm") {
    minPct = 20;
    critPct = 35;
    minAbs = 6.0;
    critAbs = 11.0;
  } else if (unit === "s") {
    minPct = 12;
    critPct = 20;
    const refT = second.val;
    if (refT < 1.3) { minAbs = 0.10; critAbs = 0.18; }
    else if (refT < 2.4) { minAbs = 0.18; critAbs = 0.30; }
    else if (refT < 6.0) { minAbs = 0.32; critAbs = 0.55; }
    else { minAbs = 0.75; critAbs = 1.25; }
  } else if (unit === "N") {
    minPct = 28;
    critPct = 50;
    minAbs = 350;
    critAbs = 700;
  } else if (unit === "kg") {
    minPct = 28;
    critPct = 50;
    minAbs = 35;
    critAbs = 70;
  } else {
    minPct = 25;
    critPct = 42;
    minAbs = 0;
  }

  let summaryFlag = null;

  // 1. Tjek om det BEDSTE forsøg stikker mistænkeligt langt af fra næstbedste (rammer ★ Bedst og Gns.)
  const absBestDiff = Math.abs(best.val - second.val);
  const pctBestDiff = second.val > 0 ? (absBestDiff / second.val) * 100 : 0;

  if (pctBestDiff >= minPct && absBestDiff >= minAbs) {
    const sev = (pctBestDiff >= critPct || absBestDiff >= critAbs) ? "critical" : "warn";
    const dirWord = dir === "lower" ? "hurtigere" : "højere";
    const signStr = dir === "lower" ? "-" : "+";
    const reason = `Forsøg #${best.idx + 1} (${fmtQcDa(best.val, dec)}${uStr}) er ${signStr}${fmtQcDa(absBestDiff, dec)}${uStr} (${signStr}${fmtQcDa(pctBestDiff, 0)}%) ${dirWord} end næstbedste (${fmtQcDa(second.val, dec)}${uStr})`;
    outlierMap.set(best.idx, { severity: sev, reason });

    // Hvis brugeren manuelt har valgt et ANDET forsøg end stikkeren på .acp, skal runden ikke flagges i QC
    const affectsChosen = pickedIdx === null || pickedIdx === undefined || mode === "avg" || mode === "best" || pickedIdx === best.idx;
    if (affectsChosen) {
      summaryFlag = {
        severity: sev,
        text: `Stor forsøgsspredning på ${label}: ${reason}`
      };
    }
  }

  // 2. Tjek om det DÅRLIGSTE forsøg er et tydeligt fejlforsøg (påvirker runden hvis Gns. er valgt, og vises altid som gul markering på selve boksen ved >= 3 forsøg)
  const absWorstDiff = Math.abs(worst.val - secondWorst.val);
  const pctWorstDiff = secondWorst.val > 0 ? (absWorstDiff / secondWorst.val) * 100 : 0;
  const worstMinPct = unit === "s" ? 18 : 26;
  const worstMinAbs = unit === "cm" ? 7.5 : unit === "s" ? Math.max(0.25, minAbs * 1.4) : minAbs * 1.15;

  if (parsed.length >= 3 && !outlierMap.has(worst.idx) && pctWorstDiff >= worstMinPct && absWorstDiff >= worstMinAbs) {
    const badWord = dir === "lower" ? "langsommere" : "lavere";
    const reason = `Forsøg #${worst.idx + 1} (${fmtQcDa(worst.val, dec)}${uStr}) er ${fmtQcDa(absWorstDiff, dec)}${uStr} (${fmtQcDa(pctWorstDiff, 0)}%) ${badWord} end øvrige forsøg (muligt fejlforsøg)`;
    outlierMap.set(worst.idx, { severity: "warn", reason });
    if (mode === "avg" && !summaryFlag) {
      summaryFlag = {
        severity: "warn",
        text: `Fejlforsøg trækker gennemsnit skævt på ${label}: ${reason}`
      };
    }
  } else if (parsed.length === 2 && mode === "avg" && !summaryFlag && pctWorstDiff >= Math.max(25, minPct * 1.25) && absWorstDiff >= Math.max(minAbs, unit === "cm" ? 7.5 : 0)) {
    const reason = `Stor forskel mellem de 2 forsøg (${fmtQcDa(best.val, dec)} vs. ${fmtQcDa(worst.val, dec)}${uStr}) med Gns. valgt`;
    summaryFlag = {
      severity: "warn",
      text: `Stor forsøgsspredning på ${label}: ${reason}`
    };
  }

  return { outlierMap, summaryFlag };
}

export function resolveAthleteEffectiveDisciplineId(ath, labSettingsOrTeams = null) {
  const teams = Array.isArray(labSettingsOrTeams)
    ? labSettingsOrTeams
    : (labSettingsOrTeams?.teams || []);
  const tags = (ath?.profile?.tags || []).map((t) => String(t || "").toLowerCase());
  for (const tm of teams) {
    if (tm.tag && tags.includes(String(tm.tag).toLowerCase())) {
      return tm.disciplineId || ath?.profile?.disciplineId || "";
    }
  }
  return ath?.profile?.disciplineId || "";
}

const _qcMemoByAthlete = new WeakMap();

function buildAthleteQcSignature(ath, labSettingsOrTeams) {
  const tests = ath?.tests || [];
  let tSig = "";
  for (let i = 0; i < tests.length; i++) {
    const t = tests[i];
    tSig += `${t?.id || i}:${t?.updatedAt || 0}:${t?.weightKg ?? ""}:${t?.heightCm ?? ""}:${t?.invalidTest ? 1 : 0}:${t?.qcApproved ? 1 : 0};`;
  }
  const customModsLen = Array.isArray(labSettingsOrTeams?.customTestModules) ? labSettingsOrTeams.customTestModules.length : 0;
  return `${ath?.updatedAt || 0}|${ath?.profile?.sex || ""}|${ath?.profile?.disciplineId || ""}|${ath?.profile?.groupTag || ""}|${customModsLen}|${tests.length}|${tSig}`;
}

// Returnerer liste af { ath, test, flags: [{ type, severity, text, modIds }], hasCritical } pr. test med afvigelser
export function evaluateAthleteQcAnomalies(ath, labSettingsOrTeams = null) {
  const results = [];
  if (!ath) return results;
  const memoSig = buildAthleteQcSignature(ath, labSettingsOrTeams);
  const cached = _qcMemoByAthlete.get(ath);
  if (cached && cached.sig === memoSig) {
    return cached.results;
  }
  const labSettingsObj = Array.isArray(labSettingsOrTeams) ? null : labSettingsOrTeams;
  const allModsCatalog = getAllTestModules(labSettingsObj);
  const fieldMetaMap = new Map();
  for (const mod of allModsCatalog) {
    for (const f of mod.fields || []) {
      if (!fieldMetaMap.has(f.key)) {
        fieldMetaMap.set(f.key, { field: f, mod });
      }
    }
  }
  const athDiscId = resolveAthleteEffectiveDisciplineId(ath, labSettingsOrTeams);
  const sex = ath?.profile?.sex || "";
  const sortedTests = [...(ath?.tests || [])].sort((a, b) => String(a?.date || "").localeCompare(String(b?.date || "")));

  let prevW = null;
  let prevH = null;
  let prevLbl = "";

  const isFin = (v) => typeof v === "number" && Number.isFinite(v);
  const parsePos = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(String(v).replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  for (const t of sortedTests) {
    const m = t.metrics || {};
    const flags = [];
    const pushFlag = (type, severity, text, modIds = [], extra = {}) => flags.push({ type, severity, text, modIds, ...extra });

    const w = parsePos(t.weightKg);
    const h = parsePos(t.heightCm);
    const curLbl = (t.roundLabel || t.name || t.date || "Test").trim();

    // LAG 1: Antropometri & udøverens egen historik
    const isSwapped = w !== null && h !== null && w > 120 && h < 120;
    if (isSwapped) {
      pushFlag("bio", "critical", `Byttet rundt: Vægt (${fmtQcDa(w, 1)} kg) og højde (${fmtQcDa(h, 1)} cm)`, []);
    } else {
      if (w !== null && (w < 35 || w > 140)) {
        pushFlag("bio", w < 28 || w > 155 ? "critical" : "warn", `Usædvanlig vægt (${fmtQcDa(w, 1)} kg)`, []);
      }
      if (h !== null && (h < 135 || h > 215)) {
        pushFlag("bio", h < 125 || h > 225 ? "critical" : "warn", `Usædvanlig højde (${fmtQcDa(h, 1)} cm)`, []);
      }
      if (prevH !== null && h !== null) {
        const dh = h - prevH;
        if (dh < -2.5) {
          pushFlag("bio", dh <= -5.0 ? "critical" : "warn", `Højde faldet ${fmtQcDa(prevH, 1)} → ${fmtQcDa(h, 1)} cm (${fmtQcDa(dh, 1)} cm ift. ${prevLbl})`, []);
        } else if (dh > 12.0) {
          pushFlag("bio", "warn", `Stor højdestigning ${fmtQcDa(prevH, 1)} → ${fmtQcDa(h, 1)} cm (+${fmtQcDa(dh, 1)} cm ift. ${prevLbl})`, []);
        }
      }
      if (prevW !== null && w !== null) {
        const dw = w - prevW;
        if (Math.abs(dw) > 16.0) {
          pushFlag("bio", Math.abs(dw) > 25.0 ? "critical" : "warn", `Stor vægtændring ${fmtQcDa(prevW, 1)} → ${fmtQcDa(w, 1)} kg (${dw > 0 ? "+" : ""}${fmtQcDa(dw, 1)} kg ift. ${prevLbl})`, []);
        }
      }
    }
    if (!isSwapped) {
      if (w !== null && w >= 35 && w <= 140) prevW = w;
      if (h !== null && h >= 135 && h <= 215) prevH = h;
      if ((w !== null && w >= 35 && w <= 140) || (h !== null && h >= 135 && h <= 215)) prevLbl = curLbl;
    }

    // LAG 2: Sprint-fysik, mellemtider & forkert distance (20m vs. 30m)
    const sprintMods = ["sprint_football", "sprint_handball"];
    const s5 = isFin(m.sprint_5m) && m.sprint_5m > 0 ? m.sprint_5m : null;
    const s10 = isFin(m.sprint_10m) && m.sprint_10m > 0 ? m.sprint_10m : null;
    const s20 = isFin(m.sprint_20m) && m.sprint_20m > 0 ? m.sprint_20m : null;
    const s30 = isFin(m.sprint_30m) && m.sprint_30m > 0 ? m.sprint_30m : null;
    const kmh = isFin(m.sprint_max_kmh) && m.sprint_max_kmh > 0 ? m.sprint_max_kmh : null;

    if (s5 !== null && (s5 < 0.65 || s5 > 1.45)) {
      pushFlag("sprint", s5 < 0.58 || s5 > 1.65 ? "critical" : "warn", `Usædvanlig 5m tid (${fmtQcDa(s5, 2)} s)`, sprintMods);
    }
    if (s10 !== null && (s10 < 1.25 || s10 > 2.45)) {
      pushFlag("sprint", s10 < 1.15 || s10 > 2.75 ? "critical" : "warn", `Usædvanlig 10m tid (${fmtQcDa(s10, 2)} s)`, sprintMods);
    }
    if (s20 !== null && (s20 < 2.35 || s20 > 4.30)) {
      pushFlag("sprint", s20 < 2.15 || s20 > 4.80 ? "critical" : "warn", `Usædvanlig 20m tid (${fmtQcDa(s20, 2)} s)`, ["sprint_handball"]);
    }
    if (s30 !== null) {
      if (s30 < 3.45) {
        pushFlag("sprint", "critical", `30m tid for lav (${fmtQcDa(s30, 2)} s — sandsynligvis 20m distance i 30m-felt)`, sprintMods, { code: "sprint_30m_likely_20m" });
      } else if (s10 !== null && (s30 - s10) < 1.95) {
        const dt1030 = s30 - s10;
        pushFlag("sprint", "critical", `Urealistisk 10–30m split (${fmtQcDa(dt1030, 2)} s: 10m=${fmtQcDa(s10, 2)}s, 30m=${fmtQcDa(s30, 2)}s — ligner 20m tid)`, sprintMods, { code: "sprint_30m_likely_20m" });
      } else if (athDiscId === "haandbold" && s20 === null && !(t.activeModules || []).includes("sprint_football")) {
        pushFlag("sprint", "warn", `30m sprint (${fmtQcDa(s30, 2)} s) registreret på håndboldspiller uden 20m tid`, sprintMods, { code: "sprint_30m_likely_20m" });
      } else if (s30 > 5.80) {
        pushFlag("sprint", "warn", `Meget høj 30m tid (${fmtQcDa(s30, 2)} s)`, ["sprint_football"]);
      }
    }
    if (s5 !== null && s10 !== null) {
      const dt510 = s10 - s5;
      if (dt510 <= 0) {
        pushFlag("sprint", "critical", `Mellemtidsfejl: 10m (${fmtQcDa(s10, 2)} s) ≤ 5m (${fmtQcDa(s5, 2)} s)`, sprintMods);
      } else if (dt510 < 0.48 || dt510 > 1.35) {
        pushFlag("sprint", dt510 < 0.40 ? "critical" : "warn", `Usædvanlig 5–10m split (${fmtQcDa(dt510, 2)} s)`, sprintMods);
      }
    }
    if (s10 !== null && s20 !== null) {
      const dt1020 = s20 - s10;
      if (dt1020 <= 0) {
        pushFlag("sprint", "critical", `Mellemtidsfejl: 20m (${fmtQcDa(s20, 2)} s) ≤ 10m (${fmtQcDa(s10, 2)} s)`, ["sprint_handball"]);
      } else if (dt1020 < 0.88 || dt1020 > 2.25) {
        pushFlag("sprint", dt1020 < 0.75 ? "critical" : "warn", `Usædvanlig 10–20m split (${fmtQcDa(dt1020, 2)} s)`, ["sprint_handball"]);
      }
    }
    if (s20 !== null && s30 !== null && s30 >= s20) {
      const dt2030 = s30 - s20;
      if (dt2030 < 0.80) {
        pushFlag("sprint", "critical", `Usædvanlig 20–30m split (${fmtQcDa(dt2030, 2)} s)`, sprintMods);
      }
    } else if (s20 !== null && s30 !== null && s30 < s20) {
      pushFlag("sprint", "critical", `Mellemtidsfejl: 30m (${fmtQcDa(s30, 2)} s) < 20m (${fmtQcDa(s20, 2)} s)`, sprintMods);
    }
    if (kmh !== null && (kmh < 18.0 || kmh > 37.5)) {
      pushFlag("sprint", kmh > 40.0 || kmh < 14.0 ? "critical" : "warn", `Usædvanlig topfart (${fmtQcDa(kmh, 1)} km/t)`, ["sprint_football"]);
    }

    // LAG 3: Hop, Kraftplatform-artefakter & Biomekanik (CMJ, Abalakov, Jump & Reach, DJ, IMTP)
    const cmjMat = isFin(m.cmj_mat_height) && m.cmj_mat_height > 0 ? m.cmj_mat_height : null;
    const cmjArms = isFin(m.cmj_arms_height) && m.cmj_arms_height > 0 ? m.cmj_arms_height : null;
    const cmjFp = isFin(m.cmj_fp_height) && m.cmj_fp_height > 0 ? m.cmj_fp_height : null;
    const jr = isFin(m.jr_both_two_standing) && m.jr_both_two_standing > 0 ? m.jr_both_two_standing : null;

    if (cmjMat !== null && (cmjMat < 12 || cmjMat > 68)) {
      pushFlag("cmj", cmjMat < 9 || cmjMat > 75 ? "critical" : "warn", `Usædvanlig CMJ Springmåtte (${fmtQcDa(cmjMat, 1)} cm)`, ["cmj_simple"]);
    }
    if (cmjArms !== null && (cmjArms < 15 || cmjArms > 78)) {
      pushFlag("cmj", cmjArms < 10 || cmjArms > 85 ? "critical" : "warn", `Usædvanlig Abalakov m. arme (${fmtQcDa(cmjArms, 1)} cm)`, ["cmj_arms"]);
    }
    if (cmjMat !== null && cmjArms !== null) {
      if (cmjArms < cmjMat - 1.5) {
        pushFlag("cmj", "warn", `CMJ m. arme (${fmtQcDa(cmjArms, 1)} cm) er lavere end CMJ u. arme (${fmtQcDa(cmjMat, 1)} cm)`, ["cmj_simple", "cmj_arms"]);
      } else if (cmjArms - cmjMat > 18.0) {
        pushFlag("cmj", "warn", `Meget stor forskel på CMJ m./u. arme (+${fmtQcDa(cmjArms - cmjMat, 1)} cm)`, ["cmj_simple", "cmj_arms"]);
      }
    }
    if (jr !== null && (jr < 18 || jr > 95)) {
      pushFlag("cmj", jr < 12 || jr > 105 ? "critical" : "warn", `Usædvanlig Jump & Reach (${fmtQcDa(jr, 1)} cm)`, ["jump_reach"]);
    }
    if (jr !== null && cmjMat !== null && jr < cmjMat - 2.0) {
      pushFlag("cmj", "warn", `Jump & Reach (${fmtQcDa(jr, 1)} cm) er lavere end CMJ u. arme på måtte (${fmtQcDa(cmjMat, 1)} cm)`, ["jump_reach", "cmj_simple"]);
    }

    if (cmjFp !== null && (cmjFp < 10 || cmjFp > 72)) {
      pushFlag("cmj", cmjFp < 8 || cmjFp > 78 ? "critical" : "warn", `Usædvanlig CMJ Kraftplatform (${fmtQcDa(cmjFp, 1)} cm)`, ["cmj_force"]);
    }
    if (isFin(m.cmj_fp_time_total) && (m.cmj_fp_time_total < 0.30 || m.cmj_fp_time_total > 1.50)) {
      pushFlag("cmj", "critical", `CMJ Kraftplatform fase-artefakt (total tid ${fmtQcDa(m.cmj_fp_time_total, 2)} s)`, ["cmj_force"]);
    } else if (isFin(m.cmj_fp_flight_total_ratio) && m.cmj_fp_flight_total_ratio > 1.30) {
      pushFlag("cmj", "critical", `CMJ Kraftplatform ratio-fejl (svæv/afsæt ${fmtQcDa(m.cmj_fp_flight_total_ratio, 2)})`, ["cmj_force"]);
    } else if (cmjFp !== null && isFin(m.cmj_fp_max_pos_power) && m.cmj_fp_max_pos_power <= 500) {
      pushFlag("cmj", "critical", `CMJ Kraftplatform mangler positiv power (${fmtQcDa(m.cmj_fp_max_pos_power, 0)} W)`, ["cmj_force"]);
    }

    if (isFin(m.dj_contact_time) && m.dj_contact_time > 0 && (m.dj_contact_time < 0.12 || m.dj_contact_time > 0.45)) {
      pushFlag("dj", m.dj_contact_time < 0.10 || m.dj_contact_time > 0.55 ? "critical" : "warn", `DJ kontakttid uden for normal (${fmtQcDa(m.dj_contact_time, 2)} s)`, ["dj_force", "dj_mat"]);
    }
    if (isFin(m.dj_height) && m.dj_height > 0 && (m.dj_height < 10 || m.dj_height > 60)) {
      pushFlag("dj", m.dj_height < 7 || m.dj_height > 68 ? "critical" : "warn", `Usædvanlig Drop Jump højde (${fmtQcDa(m.dj_height, 1)} cm)`, ["dj_force", "dj_mat"]);
    }

    const imtpN = isFin(m.imtp_max_force_n) && m.imtp_max_force_n > 0 ? m.imtp_max_force_n : null;
    if (imtpN !== null && (imtpN < 550 || imtpN > 4800)) {
      pushFlag("imtp", imtpN < 450 || imtpN > 5500 ? "critical" : "warn", `Usædvanlig IMTP Max Force (${fmtQcDa(imtpN, 0)} N)`, ["imtp"]);
    }
    if (imtpN !== null && ((isFin(m.imtp_rfd_100) && m.imtp_rfd_100 <= 0) || (isFin(m.imtp_rfd_250) && m.imtp_rfd_250 <= 0))) {
      pushFlag("imtp", "critical", `IMTP RFD er 0 N/s trods kraftmåling (justér t0-startstreg på kurven)`, ["imtp"]);
    } else if ((isFin(m.imtp_rfd_100) && m.imtp_rfd_100 > 18000) || (isFin(m.imtp_rfd_250) && m.imtp_rfd_250 > 14000)) {
      pushFlag("imtp", "warn", `Meget høj IMTP RFD (${fmtQcDa(m.imtp_rfd_100 || m.imtp_rfd_250, 0)} N/s)`, ["imtp"]);
    }

    // Kør den fælles biomekaniske kvalitetsmotor på KUN det gældende/valgte .acp-forsøg pr. modul (så fravalgte dårlige forsøg aldrig forurener testrunden!)
    if (t.trialsByModule && typeof t.trialsByModule === "object") {
      const bwForQc = w || 60;
      for (const [fpModId, fpModObj] of Object.entries(t.trialsByModule)) {
        const trArr = Array.isArray(fpModObj?.trials) ? fpModObj.trials : [];
        if (!trArr.length) continue;
        const selM = fpModObj.selectionMode || "best";
        const activeTrialsForQc = selM === "avg"
          ? (trArr.filter((x) => !x?.quality?.hasCritical).length ? trArr.filter((x) => !x?.quality?.hasCritical) : trArr)
          : [
              (selM === "best"
                ? trArr.find((x) => x.id === fpModObj.bestTrialId)
                : trArr.find((x) => x.id === selM)) || trArr[0]
            ].filter(Boolean);

        const qType = fpModId === "imtp" ? "imtp" : fpModId === "dj_force" ? "dj" : "cmj";
        const seenCodes = new Set();
        for (const tr of activeTrialsForQc) {
          const qRes = tr.quality || diagnoseForceTrialQuality(tr, null, { moduleId: fpModId, bodyMassKg: bwForQc });
          for (const iss of qRes.issues || []) {
            if (seenCodes.has(iss.code)) continue;
            seenCodes.add(iss.code);
            // Undgå dobbelt-flag hvis generisk 0-RFD / fase-tid allerede blev sat ovenfor
            if (iss.code === "imtp_zero_rfd" || iss.code === "cmj_phase_time" || iss.code === "cmj_ratio" || iss.code === "cmj_no_power") continue;
            pushFlag(qType, iss.severity, iss.text, [fpModId], { isCurveFlag: true, code: iss.code });
          }
        }
      }
    }

    // LAG 4: Agility, Asymmetri & Yo-Yo protokol-tjek
    if (isFin(m.dhf_agility_sec) && m.dhf_agility_sec > 0 && (m.dhf_agility_sec < 6.80 || m.dhf_agility_sec > 12.50)) {
      pushFlag("agility", m.dhf_agility_sec < 6.30 || m.dhf_agility_sec > 14.0 ? "critical" : "warn", `Usædvanlig DHF Agility tid (${fmtQcDa(m.dhf_agility_sec, 2)} s — mulig fotocelle-fejl)`, ["dhf_agility"]);
    }
    if (isFin(m.agility_sec) && m.agility_sec > 0 && (m.agility_sec < 6.80 || m.agility_sec > 12.50)) {
      pushFlag("agility", m.agility_sec < 6.30 || m.agility_sec > 14.0 ? "critical" : "warn", `Usædvanlig Agility tid (${fmtQcDa(m.agility_sec, 2)} s)`, ["agility_single"]);
    }
    if (isFin(m.agility_right) && m.agility_right > 0 && (m.agility_right < 7.00 || m.agility_right > 11.80)) {
      pushFlag("agility", m.agility_right < 6.40 || m.agility_right > 13.0 ? "critical" : "warn", `Usædvanlig Arrow Højre (${fmtQcDa(m.agility_right, 2)} s)`, ["agility_lr"]);
    }
    if (isFin(m.agility_left) && m.agility_left > 0 && (m.agility_left < 7.00 || m.agility_left > 11.80)) {
      pushFlag("agility", m.agility_left < 6.40 || m.agility_left > 13.0 ? "critical" : "warn", `Usædvanlig Arrow Venstre (${fmtQcDa(m.agility_left, 2)} s)`, ["agility_lr"]);
    }
    if (isFin(m.agility_asym_pct) && m.agility_asym_pct > 10) {
      pushFlag("asym", m.agility_asym_pct > 16 ? "critical" : "warn", `Høj Arrow H/V asymmetri (${fmtQcDa(m.agility_asym_pct, 1)} %)`, ["agility_lr"]);
    }
    if (isFin(m.ag5105_asym_pct) && m.ag5105_asym_pct > 10) {
      pushFlag("asym", m.ag5105_asym_pct > 16 ? "critical" : "warn", `Høj 5-10-5 H/V asymmetri (${fmtQcDa(m.ag5105_asym_pct, 1)} %)`, ["agility_5105"]);
    }

    const ir1 = isFin(m.yoyo_ir1_m) && m.yoyo_ir1_m > 0 ? m.yoyo_ir1_m : null;
    const ir2 = isFin(m.yoyo_ir2_m) && m.yoyo_ir2_m > 0 ? m.yoyo_ir2_m : null;
    if (ir1 !== null) {
      if (ir1 < 160 || ir1 > 3200) pushFlag("yoyo", "warn", `Usædvanlig Yo-Yo IR1 distance (${fmtQcDa(ir1, 0)} m)`, ["yoyo_ir1"]);
      else if (Math.round(ir1) % 40 !== 0) pushFlag("yoyo", "warn", `Yo-Yo IR1 (${fmtQcDa(ir1, 0)} m) går ikke op i 40 m shuttles`, ["yoyo_ir1"]);
    }
    if (ir2 !== null) {
      if (ir2 < 160 || ir2 > 2400) pushFlag("yoyo", "warn", `Usædvanlig Yo-Yo IR2 distance (${fmtQcDa(ir2, 0)} m)`, ["yoyo_ir2"]);
      else if (Math.round(ir2) % 40 !== 0) pushFlag("yoyo", "warn", `Yo-Yo IR2 (${fmtQcDa(ir2, 0)} m) går ikke op i 40 m shuttles`, ["yoyo_ir2"]);
      if (sex === "Kvinde" && ir2 >= 1200) {
        pushFlag("yoyo", "warn", `Kvinde med høj Yo-Yo IR2 (${fmtQcDa(ir2, 0)} m — sandsynligvis løbet IR1)`, ["yoyo_ir2"], { code: "yoyo_ir2_likely_ir1" });
      }
    }

    // LAG 5: Forsøgs-spredning inden for samme test (Springmåtte, Jump & Reach, Sprint-løb, Agility & .acp-forsøg)
    if (t.scalarTrials && typeof t.scalarTrials === "object") {
      for (const [fKey, arr] of Object.entries(t.scalarTrials)) {
        if (!Array.isArray(arr) || arr.length < 2) continue;
        const meta = fieldMetaMap.get(fKey);
        const fDef = meta?.field || (fKey.startsWith("jr_") ? { key: fKey, label: describeJumpReachVariantKey(fKey), unit: "cm", dec: 1, dir: "higher" } : null);
        const modObj = meta?.mod || (fKey.startsWith("jr_") ? allModsCatalog.find((x) => x.id === "jump_reach") : null);
        // Hvis der allerede findes coupledTrials eller .acp-forsøg på modulet, håndteres spredningen dér
        if (modObj && Array.isArray(t.coupledTrials?.[modObj.id]) && t.coupledTrials[modObj.id].length > 0) continue;
        if (modObj && Array.isArray(t.trialsByModule?.[modObj.id]?.trials) && t.trialsByModule[modObj.id].trials.length > 0) continue;

        const mode = t.scalarTrialModes?.[fKey] || "best";
        const lbl = modObj ? (modObj.shortName || modObj.name) : (fDef?.label || fKey);
        const { summaryFlag } = evaluateTrialSpreadOutliers(arr, {
          dir: fDef?.dir || "higher",
          unit: fDef?.unit || "cm",
          dec: fDef?.dec ?? 1,
          mode,
          label: fDef && modObj && (modObj.fields || []).filter((x) => x.editable && !x.derived).length > 1 ? `${lbl} (${fDef.label})` : lbl
        });
        if (summaryFlag) {
          pushFlag("spread", summaryFlag.severity, summaryFlag.text, modObj ? [modObj.id] : []);
        }
      }
    }

    if (t.coupledTrials && typeof t.coupledTrials === "object") {
      for (const [modId, runs] of Object.entries(t.coupledTrials)) {
        if (!Array.isArray(runs) || runs.length < 2) continue;
        const modObj = allModsCatalog.find((x) => x.id === modId);
        if (!modObj) continue;
        const cMode = t.coupledTrialModes?.[modId] || "best_run";
        const bestRunIdx = typeof t._bestCoupledRunIdx?.[modId] === "number" ? t._bestCoupledRunIdx[modId] : null;
        const editFields = (modObj.fields || []).filter((f) => f.editable && !f.derived);
        let bestSpreadFlag = null;
        for (const fDef of editFields) {
          const colVals = runs.map((r) => r?.[fDef.key]);
          const { summaryFlag } = evaluateTrialSpreadOutliers(colVals, {
            dir: fDef.dir || "lower",
            unit: fDef.unit || "s",
            dec: fDef.dec ?? 2,
            mode: cMode === "best_splits" ? "best" : "best",
            pickedIdx: cMode === "best_run" ? bestRunIdx : null,
            label: `${modObj.shortName || modObj.name} (${fDef.label})`
          });
          if (summaryFlag) {
            if (!bestSpreadFlag || (summaryFlag.severity === "critical" && bestSpreadFlag.severity !== "critical")) {
              bestSpreadFlag = summaryFlag;
            }
          }
        }
        if (bestSpreadFlag) {
          pushFlag("spread", bestSpreadFlag.severity, bestSpreadFlag.text, [modId]);
        }
      }
    }

    if (t.trialsByModule && typeof t.trialsByModule === "object") {
      for (const [modId, mObj] of Object.entries(t.trialsByModule)) {
        const trList = Array.isArray(mObj?.trials) ? mObj.trials : [];
        if (trList.length < 2) continue;
        const modObj = allModsCatalog.find((x) => x.id === modId);
        const primKey = modObj?.primaryMetric;
        if (!primKey) continue;
        const fDef = (modObj.fields || []).find((f) => f.key === primKey);
        const selMode = mObj.selectionMode || "best";
        const pickedIdx = (selMode !== "best" && selMode !== "avg")
          ? trList.findIndex((tr) => tr.id === selMode)
          : null;
        const hasValidNonCrit = selMode === "best" && trList.some((tr) => !tr?.quality?.hasCritical);
        const vals = trList.map((tr) => (hasValidNonCrit && tr?.quality?.hasCritical ? null : tr?.metrics?.[primKey]));
        const { summaryFlag } = evaluateTrialSpreadOutliers(vals, {
          dir: fDef?.dir || "higher",
          unit: fDef?.unit || "cm",
          dec: fDef?.dec ?? 1,
          mode: selMode === "avg" ? "avg" : "best",
          pickedIdx: pickedIdx !== null && pickedIdx >= 0 ? pickedIdx : null,
          label: `${modObj.shortName || modObj.name} (.acp)`
        });
        if (summaryFlag) {
          pushFlag("spread", summaryFlag.severity, summaryFlag.text, [modId]);
        }
      }
    }

    if (flags.length) {
      const hasCritical = flags.some((f) => f.severity === "critical");
      results.push({ ath, test: t, flags, hasCritical });
    }
  }
  _qcMemoByAthlete.set(ath, { sig: memoSig, results });
  return results;
}

export function getTestQcEntry(ath, testId, labSettingsOrTeams = null) {
  if (!ath || !testId) return null;
  const all = evaluateAthleteQcAnomalies(ath, labSettingsOrTeams);
  return all.find((x) => x.test.id === testId) || null;
}



// ==================== GRANULAR FIELD- & TEST-LEVEL CLOUD MERGE (ZERO DATA LOSS + TOMBSTONE-SAFE DELETES) ====================
function hasDefinedMetricVal(v) {
  return v !== null && v !== undefined && v !== "";
}

export function mergeTestSessionGranular(
  localT,
  remoteT,
  labSettings = null,
  { isLocalDirty = false, globalDeletedTrialIdsSet = new Set() } = {}
) {
  if (!localT || !remoteT) return false;
  const locTime = Number(localT.updatedAt) || 0;
  const remTime = Number(remoteT.updatedAt) || 0;
  const remNewer = remTime >= locTime;
  const remStrictlyNewerAndCleanLocal = !isLocalDirty && remTime > locTime;
  let changed = false;

  const mergedCleared = {
    ...(localT._clearedFields || {}),
    ...(remoteT._clearedFields || {})
  };
  for (const [ck, cTs] of Object.entries(localT._clearedFields || {})) {
    const rTs = Number(remoteT._clearedFields?.[ck]) || 0;
    mergedCleared[ck] = Math.max(Number(cTs) || 0, rTs);
  }
  if (Object.keys(mergedCleared).length > 0) {
    if (JSON.stringify(localT._clearedFields || {}) !== JSON.stringify(mergedCleared)) {
      localT._clearedFields = mergedCleared;
      changed = true;
    }
  }

  const testDelTrialsSet = new Set([
    ...Array.from(globalDeletedTrialIdsSet),
    ...(Array.isArray(localT._deletedTrialIds) ? localT._deletedTrialIds.map(String) : []),
    ...(Array.isArray(remoteT._deletedTrialIds) ? remoteT._deletedTrialIds.map(String) : [])
  ]);
  if (testDelTrialsSet.size > 0) {
    const nextDelArr = Array.from(testDelTrialsSet);
    const prevDelArr = Array.isArray(localT._deletedTrialIds) ? localT._deletedTrialIds : [];
    if (nextDelArr.length !== prevDelArr.length) {
      localT._deletedTrialIds = nextDelArr;
      changed = true;
    }
  }

  const mergeScalarProp = (prop) => {
    const clearTs = Number(mergedCleared[prop]) || 0;
    if (hasDefinedMetricVal(remoteT[prop])) {
      if (clearTs > remTime) return;
      if (!hasDefinedMetricVal(localT[prop]) || (remNewer && localT[prop] !== remoteT[prop])) {
        localT[prop] = remoteT[prop];
        changed = true;
      }
    } else if ((clearTs > locTime || remStrictlyNewerAndCleanLocal) && hasDefinedMetricVal(localT[prop])) {
      if (prop === "weightKg" || prop === "heightCm" || prop === "comment") {
        localT[prop] = "";
        changed = true;
      }
    }
  };

  mergeScalarProp("weightKg");
  mergeScalarProp("heightCm");
  mergeScalarProp("date");
  mergeScalarProp("roundLabel");
  mergeScalarProp("name");
  mergeScalarProp("comment");
  mergeScalarProp("heightMode");

  if (typeof remoteT.imtpAddBodyWeight === "boolean" && remNewer && localT.imtpAddBodyWeight !== remoteT.imtpAddBodyWeight) {
    localT.imtpAddBodyWeight = remoteT.imtpAddBodyWeight;
    changed = true;
  }
  if (typeof remoteT.invalidTest === "boolean" && remNewer && localT.invalidTest !== remoteT.invalidTest) {
    localT.invalidTest = remoteT.invalidTest;
    changed = true;
  }
  if (typeof remoteT.qcApproved === "boolean" && remNewer && localT.qcApproved !== remoteT.qcApproved) {
    localT.qcApproved = remoteT.qcApproved;
    changed = true;
  }

  if (Array.isArray(remoteT.activeModules)) {
    if (remStrictlyNewerAndCleanLocal) {
      if (JSON.stringify(localT.activeModules || []) !== JSON.stringify(remoteT.activeModules)) {
        localT.activeModules = [...remoteT.activeModules];
        changed = true;
      }
    } else if (remoteT.activeModules.length) {
      const mergedMods = Array.from(new Set([...(localT.activeModules || []), ...remoteT.activeModules]));
      if (mergedMods.length !== (localT.activeModules || []).length) {
        localT.activeModules = mergedMods;
        changed = true;
      }
    }
  }

  if (Array.isArray(remoteT.jumpReachVariants)) {
    if (remStrictlyNewerAndCleanLocal) {
      if (JSON.stringify(localT.jumpReachVariants || []) !== JSON.stringify(remoteT.jumpReachVariants)) {
        localT.jumpReachVariants = [...remoteT.jumpReachVariants];
        changed = true;
      }
    } else if (remoteT.jumpReachVariants.length) {
      const mergedJr = Array.from(new Set([...(localT.jumpReachVariants || []), ...remoteT.jumpReachVariants]));
      if (mergedJr.length !== (localT.jumpReachVariants || []).length) {
        localT.jumpReachVariants = mergedJr;
        changed = true;
      }
    }
  }
  if (Array.isArray(remoteT.allowedJrVariants) && remoteT.allowedJrVariants.length) {
    const mergedAllowedJr = Array.from(new Set([...(localT.allowedJrVariants || []), ...remoteT.allowedJrVariants]));
    if (mergedAllowedJr.length !== (localT.allowedJrVariants || []).length) {
      localT.allowedJrVariants = mergedAllowedJr;
      changed = true;
    }
  }

  localT.equipment = { ...(localT.equipment || {}) };
  if (hasDefinedMetricVal(remoteT.equipment?.tester)) {
    if (!hasDefinedMetricVal(localT.equipment.tester) || (remNewer && localT.equipment.tester !== remoteT.equipment.tester)) {
      localT.equipment.tester = remoteT.equipment.tester;
      changed = true;
    }
  }
  localT.moduleEquipment = { ...(localT.moduleEquipment || {}) };
  for (const [mk, mv] of Object.entries(remoteT.moduleEquipment || {})) {
    if (hasDefinedMetricVal(mv) && (!hasDefinedMetricVal(localT.moduleEquipment[mk]) || (remNewer && localT.moduleEquipment[mk] !== mv))) {
      localT.moduleEquipment[mk] = mv;
      changed = true;
    }
  }

  localT.metrics = { ...(localT.metrics || {}) };
  const allMetricKeys = new Set([
    ...Object.keys(localT.metrics),
    ...Object.keys(remoteT.metrics || {})
  ]);
  for (const k of allMetricKeys) {
    const rVal = remoteT.metrics?.[k];
    const lVal = localT.metrics?.[k];
    const clearTs = Number(mergedCleared[k]) || 0;

    if (hasDefinedMetricVal(rVal)) {
      if (clearTs > remTime) {
        if (hasDefinedMetricVal(lVal)) {
          delete localT.metrics[k];
          changed = true;
        }
        continue;
      }
      if (!hasDefinedMetricVal(lVal) || (remNewer && lVal !== rVal)) {
        localT.metrics[k] = rVal;
        changed = true;
      }
    } else if (hasDefinedMetricVal(lVal)) {
      if (clearTs > locTime || remStrictlyNewerAndCleanLocal) {
        delete localT.metrics[k];
        changed = true;
      }
    }
  }

  localT.scalarTrials = { ...(localT.scalarTrials || {}) };
  const allScalarKeys = new Set([
    ...Object.keys(localT.scalarTrials),
    ...Object.keys(remoteT.scalarTrials || {})
  ]);
  for (const k of allScalarKeys) {
    const rArr = remoteT.scalarTrials?.[k];
    const lArr = localT.scalarTrials?.[k];
    const rHas = Array.isArray(rArr) && rArr.some(hasDefinedMetricVal);
    const lHas = Array.isArray(lArr) && lArr.some(hasDefinedMetricVal);
    const clearTs = Number(mergedCleared[k]) || 0;

    if (rHas) {
      if (clearTs > remTime) {
        if (lHas) {
          delete localT.scalarTrials[k];
          changed = true;
        }
        continue;
      }
      if (!lHas || (remNewer && JSON.stringify(lArr) !== JSON.stringify(rArr))) {
        localT.scalarTrials[k] = [...rArr];
        changed = true;
      }
    } else if (lHas && (clearTs > locTime || remStrictlyNewerAndCleanLocal)) {
      delete localT.scalarTrials[k];
      changed = true;
    }
  }
  if (remoteT.scalarTrialModes && typeof remoteT.scalarTrialModes === "object") {
    localT.scalarTrialModes = { ...(localT.scalarTrialModes || {}) };
    for (const [k, mode] of Object.entries(remoteT.scalarTrialModes)) {
      if (mode && (!localT.scalarTrialModes[k] || remNewer) && localT.scalarTrialModes[k] !== mode) {
        localT.scalarTrialModes[k] = mode;
        changed = true;
      }
    }
  }

  localT.coupledTrials = { ...(localT.coupledTrials || {}) };
  const allCoupledMods = new Set([
    ...Object.keys(localT.coupledTrials),
    ...Object.keys(remoteT.coupledTrials || {})
  ]);
  for (const modId of allCoupledMods) {
    const rRuns = remoteT.coupledTrials?.[modId];
    const lRuns = localT.coupledTrials?.[modId];
    const rHas = Array.isArray(rRuns) && rRuns.length > 0;
    const lHas = Array.isArray(lRuns) && lRuns.length > 0;
    const clearTs = Number(mergedCleared[`__coupled_${modId}`]) || 0;

    if (rHas) {
      if (clearTs > remTime) {
        if (lHas) {
          localT.coupledTrials[modId] = [];
          changed = true;
        }
        continue;
      }
      if (!lHas || (remNewer && JSON.stringify(lRuns) !== JSON.stringify(rRuns))) {
        localT.coupledTrials[modId] = JSON.parse(JSON.stringify(rRuns));
        changed = true;
      }
    } else if (lHas && (clearTs > locTime || remStrictlyNewerAndCleanLocal)) {
      localT.coupledTrials[modId] = [];
      changed = true;
    }
  }
  if (remoteT.coupledTrialModes && typeof remoteT.coupledTrialModes === "object") {
    localT.coupledTrialModes = { ...(localT.coupledTrialModes || {}) };
    for (const [k, mode] of Object.entries(remoteT.coupledTrialModes)) {
      if (mode && (!localT.coupledTrialModes[k] || remNewer) && localT.coupledTrialModes[k] !== mode) {
        localT.coupledTrialModes[k] = mode;
        changed = true;
      }
    }
  }

  localT.trialsByModule = { ...(localT.trialsByModule || {}) };
  const allFpModIds = new Set([
    ...Object.keys(localT.trialsByModule),
    ...Object.keys(remoteT.trialsByModule || {})
  ]);

  for (const modId of allFpModIds) {
    const remModObj = remoteT.trialsByModule?.[modId];
    const locModObj = localT.trialsByModule?.[modId];
    const remTrials = (Array.isArray(remModObj?.trials) ? remModObj.trials : []).filter(
      (tr) => tr && !testDelTrialsSet.has(String(tr.id || ""))
    );
    const locTrialsRaw = Array.isArray(locModObj?.trials) ? locModObj.trials : [];
    const locTrialsClean = locTrialsRaw.filter((tr) => tr && !testDelTrialsSet.has(String(tr.id || "")));

    if (locTrialsClean.length !== locTrialsRaw.length && locModObj) {
      locModObj.trials = locTrialsClean;
      changed = true;
    }

    if (!remTrials.length) {
      if (locTrialsClean.length > 0 && remStrictlyNewerAndCleanLocal) {
        localT.trialsByModule[modId] = { ...(remModObj || locModObj), selectionMode: "best", trials: [] };
        changed = true;
      }
      continue;
    }

    if (!locModObj || !locTrialsClean.length) {
      localT.trialsByModule[modId] = {
        ...JSON.parse(JSON.stringify(remModObj)),
        trials: JSON.parse(JSON.stringify(remTrials))
      };
      changed = true;
      continue;
    }

    let nextList = [];
    if (remStrictlyNewerAndCleanLocal) {
      nextList = remTrials.map((rTr) => {
        const lMatch = locTrialsClean.find(
          (x) => (rTr.id && x.id === rTr.id) || (rTr.fileName && x.fileName && x.fileName === rTr.fileName)
        );
        if (!lMatch) return JSON.parse(JSON.stringify(rTr));
        const lRows = Array.isArray(lMatch.rowsEncoded) ? lMatch.rowsEncoded : [];
        const rRows = Array.isArray(rTr.rowsEncoded) ? rTr.rowsEncoded : [];
        return {
          ...lMatch,
          ...JSON.parse(JSON.stringify(rTr)),
          rowsEncoded: lRows.length >= rRows.length ? lRows : rRows
        };
      });
    } else {
      nextList = [...locTrialsClean];
      for (const rTr of remTrials) {
        const matchIdx = nextList.findIndex(
          (x) => (rTr.id && x.id === rTr.id) || (rTr.fileName && x.fileName && x.fileName === rTr.fileName)
        );
        if (matchIdx === -1) {
          nextList.push(JSON.parse(JSON.stringify(rTr)));
        } else if (remNewer) {
          const lTr = nextList[matchIdx];
          const lRows = Array.isArray(lTr.rowsEncoded) ? lTr.rowsEncoded : [];
          const rRows = Array.isArray(rTr.rowsEncoded) ? rTr.rowsEncoded : [];
          nextList[matchIdx] = {
            ...lTr,
            ...JSON.parse(JSON.stringify(rTr)),
            rowsEncoded: lRows.length >= rRows.length ? lRows : rRows
          };
        }
      }
    }

    const nextMode = (remNewer && remModObj?.selectionMode) ? remModObj.selectionMode : locModObj.selectionMode;
    const nextSelId = (remNewer && remModObj?.selectedTrialId !== undefined) ? remModObj.selectedTrialId : locModObj.selectedTrialId;

    if (
      JSON.stringify(locModObj.trials) !== JSON.stringify(nextList) ||
      locModObj.selectionMode !== nextMode ||
      locModObj.selectedTrialId !== nextSelId
    ) {
      locModObj.trials = nextList;
      if (nextMode) locModObj.selectionMode = nextMode;
      if (nextSelId !== undefined) locModObj.selectedTrialId = nextSelId;
      changed = true;
    }
  }

  if (changed) {
    localT.updatedAt = Math.max(locTime, remTime, 1);
    try {
      recomputeTestSessionMetrics(localT, labSettings);
    } catch {}
  }
  return changed;
}

export function mergeSingleRemoteAthleteIntoLocal(
  localAth,
  remoteAth,
  { deletedTestIdsSet = new Set(), deletedTrialIdsSet = new Set(), isLocalDirty = false, labSettings = null } = {}
) {
  if (!localAth || !remoteAth) return false;
  const locAthTime = Number(localAth.updatedAt) || 0;
  const remAthTime = Number(remoteAth.updatedAt) || 0;
  const remAthNewer = remAthTime > locAthTime;
  let changed = false;

  localAth.profile = localAth.profile || {};
  const lp = localAth.profile;
  const rp = remoteAth.profile || {};

  for (const field of ["name", "sex", "dob", "email", "disciplineId", "category"]) {
    if (hasDefinedMetricVal(rp[field])) {
      if (!hasDefinedMetricVal(lp[field]) || (remAthNewer && lp[field] !== rp[field])) {
        lp[field] = rp[field];
        changed = true;
      }
    } else if (!isLocalDirty && remAthNewer && (field === "dob" || field === "email") && hasDefinedMetricVal(lp[field])) {
      lp[field] = "";
      changed = true;
    }
  }

  if (typeof rp.archived === "boolean" && remAthNewer && lp.archived !== rp.archived) {
    lp.archived = rp.archived;
    changed = true;
  }
  if (typeof rp.consentAccepted === "boolean") {
    if (rp.consentAccepted && !lp.consentAccepted) {
      lp.consentAccepted = true;
      lp.consentAcceptedAt = lp.consentAcceptedAt || rp.consentAcceptedAt || Date.now();
      changed = true;
    } else if (!rp.consentAccepted && lp.consentAccepted && !isLocalDirty && remAthNewer) {
      lp.consentAccepted = false;
      lp.consentAcceptedAt = null;
      changed = true;
    }
  }

  const locTags = parseAthleteTags(lp);
  const remTags = parseAthleteTags(rp);
  if (!isLocalDirty && remAthNewer) {
    if (JSON.stringify(locTags) !== JSON.stringify(remTags)) {
      lp.tags = [...remTags];
      lp.groupTag = remTags.join(", ");
      changed = true;
    }
  } else if (remTags.length) {
    const seenLow = new Set(locTags.map((t) => t.toLowerCase()));
    let tagAdded = false;
    for (const rt of remTags) {
      if (!seenLow.has(rt.toLowerCase())) {
        seenLow.add(rt.toLowerCase());
        locTags.push(rt);
        tagAdded = true;
      }
    }
    if (tagAdded) {
      lp.tags = locTags;
      lp.groupTag = locTags.join(", ");
      changed = true;
    }
  }

  if (Array.isArray(rp.aliases) && rp.aliases.length) {
    const mergedAliases = Array.from(new Set([...(lp.aliases || []), ...rp.aliases]));
    if (mergedAliases.length !== (lp.aliases || []).length) {
      lp.aliases = mergedAliases;
      changed = true;
    }
  }
  if (rp.externalIds && typeof rp.externalIds === "object") {
    lp.externalIds = { ...(lp.externalIds || {}) };
    for (const [sys, vals] of Object.entries(rp.externalIds)) {
      const rArr = Array.isArray(vals) ? vals : (vals ? [vals] : []);
      const lArr = Array.isArray(lp.externalIds[sys]) ? lp.externalIds[sys] : (lp.externalIds[sys] ? [lp.externalIds[sys]] : []);
      const unionArr = Array.from(new Set([...lArr, ...rArr]));
      if (unionArr.length !== lArr.length) {
        lp.externalIds[sys] = unionArr;
        changed = true;
      }
    }
  }

  localAth.tests = Array.isArray(localAth.tests) ? localAth.tests : [];
  if (deletedTestIdsSet.size > 0) {
    const bLen = localAth.tests.length;
    localAth.tests = localAth.tests.filter((t) => !deletedTestIdsSet.has(String(t?.id || "")));
    if (localAth.tests.length !== bLen) changed = true;
  }

  const normLbl = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

  for (const remT of remoteAth.tests || []) {
    if (!remT || (remT.id && deletedTestIdsSet.has(String(remT.id)))) continue;
    const remRl = normLbl(remT.roundLabel || remT.name);

    const existingT = localAth.tests.find((t) => {
      if (remT.id && t.id === remT.id) return true;
      const locRl = normLbl(t.roundLabel || t.name);
      if (remRl && locRl && remRl === locRl) return true;
      return false;
    });

    if (!existingT) {
      const copyT = JSON.parse(JSON.stringify(remT));
      if (deletedTrialIdsSet.size > 0 && copyT.trialsByModule) {
        for (const bucket of Object.values(copyT.trialsByModule)) {
          if (Array.isArray(bucket?.trials)) {
            bucket.trials = bucket.trials.filter((tr) => !deletedTrialIdsSet.has(String(tr?.id || "")));
          }
        }
      }
      try { recomputeTestSessionMetrics(copyT, labSettings); } catch {}
      localAth.tests.push(copyT);
      changed = true;
    } else {
      const testChanged = mergeTestSessionGranular(existingT, remT, labSettings, {
        isLocalDirty,
        globalDeletedTrialIdsSet: deletedTrialIdsSet
      });
      if (testChanged) changed = true;
    }
  }

  if (changed) {
    localAth.tests.sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
    localAth.updatedAt = Math.max(locAthTime, remAthTime, 1);
  } else if (remAthTime > locAthTime) {
    localAth.updatedAt = remAthTime;
  }

  return changed;
}

export function mergeRemoteLabSettingsIntoLocal(localSettings, remoteSync, { deletedIds = null, isLocalMetaDirty = false } = {}) {
  if (!localSettings || !remoteSync) return false;
  let changed = false;
  const normKey = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

  const delTeamsSet = new Set((deletedIds?.teams || []).map(String));
  const delDiscsSet = new Set((deletedIds?.disciplines || []).map(String));
  const delPrSet = new Set((deletedIds?.plannedRounds || []).map((s) => String(s || "").toLowerCase()));

  if (delTeamsSet.size > 0 && Array.isArray(localSettings.teams)) {
    const before = localSettings.teams.length;
    localSettings.teams = localSettings.teams.filter((t) => !delTeamsSet.has(String(t?.id || "")));
    if (localSettings.teams.length !== before) changed = true;
  }
  if (delDiscsSet.size > 0 && Array.isArray(localSettings.disciplines)) {
    const before = localSettings.disciplines.length;
    localSettings.disciplines = localSettings.disciplines.filter((d) => !delDiscsSet.has(String(d?.id || "")));
    if (localSettings.disciplines.length !== before) changed = true;
  }

  if (Array.isArray(remoteSync.teams) && remoteSync.teams.length) {
    localSettings.teams = Array.isArray(localSettings.teams) ? localSettings.teams : [];
    for (const rTm of remoteSync.teams) {
      if (!rTm || (!rTm.name && !rTm.tag)) continue;
      if (rTm.id && delTeamsSet.has(String(rTm.id))) continue;

      const rTagKey = normKey(rTm.tag || rTm.name);
      const locTm = localSettings.teams.find(
        (t) => (rTm.id && t.id === rTm.id) || normKey(t.tag || t.name) === rTagKey
      );
      const isRoundTombstoned = (tmObj, prObj) => {
        const rk = normKey(prObj?.roundLabel || prObj?.name);
        if (!rk) return false;
        return (
          delPrSet.has(makePlannedRoundTombstoneKey(tmObj?.id, rk)) ||
          delPrSet.has(makePlannedRoundTombstoneKey(tmObj?.tag || tmObj?.name, rk))
        );
      };

      if (!locTm) {
        const copyTm = JSON.parse(JSON.stringify(rTm));
        if (Array.isArray(copyTm.plannedRounds) && delPrSet.size > 0) {
          copyTm.plannedRounds = copyTm.plannedRounds.filter((pr) => !isRoundTombstoned(copyTm, pr));
        }
        localSettings.teams.push(copyTm);
        changed = true;
      } else {
        const rUpd = Number(rTm.updatedAt) || 0;
        const lUpd = Number(locTm.updatedAt) || 0;
        if (rUpd > lUpd || (!isLocalMetaDirty && rUpd >= lUpd)) {
          for (const k of ["name", "tag", "disciplineId", "teamCategory", "sex", "createdAt"]) {
            if (hasDefinedMetricVal(rTm[k]) && locTm[k] !== rTm[k]) {
              locTm[k] = rTm[k];
              changed = true;
            }
          }
          if (Array.isArray(rTm.customModules) || rTm.customModules === null) {
            if (JSON.stringify(locTm.customModules) !== JSON.stringify(rTm.customModules)) {
              locTm.customModules = rTm.customModules ? [...rTm.customModules] : null;
              changed = true;
            }
          }
          if (rUpd > lUpd) locTm.updatedAt = rUpd;
        } else if (!locTm.teamCategory && rTm.teamCategory) {
          locTm.teamCategory = rTm.teamCategory;
          changed = true;
        }

        locTm.plannedRounds = Array.isArray(locTm.plannedRounds) ? locTm.plannedRounds : [];
        if (delPrSet.size > 0) {
          const bPr = locTm.plannedRounds.length;
          locTm.plannedRounds = locTm.plannedRounds.filter((pr) => !isRoundTombstoned(locTm, pr));
          if (locTm.plannedRounds.length !== bPr) changed = true;
        }

        if (Array.isArray(rTm.plannedRounds)) {
          for (const rPr of rTm.plannedRounds) {
            if (isRoundTombstoned(locTm, rPr) || isRoundTombstoned(rTm, rPr)) continue;
            const rLbl = normKey(rPr?.roundLabel || rPr?.name);
            if (!rLbl) continue;
            const exPrIdx = locTm.plannedRounds.findIndex((p) => normKey(p?.roundLabel || p?.name) === rLbl);
            if (exPrIdx === -1) {
              locTm.plannedRounds.push(JSON.parse(JSON.stringify(rPr)));
              changed = true;
            } else {
              const exPr = locTm.plannedRounds[exPrIdx];
              if ((Number(rPr.updatedAt) || 0) > (Number(exPr.updatedAt) || 0) && JSON.stringify(exPr) !== JSON.stringify(rPr)) {
                locTm.plannedRounds[exPrIdx] = JSON.parse(JSON.stringify(rPr));
                changed = true;
              }
            }
          }
        }
      }
    }
  }

  if (Array.isArray(remoteSync.disciplines) && remoteSync.disciplines.length) {
    localSettings.disciplines = Array.isArray(localSettings.disciplines) ? localSettings.disciplines : [];
    for (const rD of remoteSync.disciplines) {
      if (!rD?.id || delDiscsSet.has(String(rD.id))) continue;
      const idx = localSettings.disciplines.findIndex((d) => d.id === rD.id);
      if (idx === -1) {
        localSettings.disciplines.push(JSON.parse(JSON.stringify(rD)));
        changed = true;
      } else if ((Number(rD.updatedAt) || 0) >= (Number(localSettings.disciplines[idx].updatedAt) || 0) && !isLocalMetaDirty) {
        if (JSON.stringify(localSettings.disciplines[idx]) !== JSON.stringify(rD)) {
          localSettings.disciplines[idx] = JSON.parse(JSON.stringify(rD));
          changed = true;
        }
      } else if ((Number(rD.updatedAt) || 0) > (Number(localSettings.disciplines[idx].updatedAt) || 0)) {
        if (JSON.stringify(localSettings.disciplines[idx]) !== JSON.stringify(rD)) {
          localSettings.disciplines[idx] = JSON.parse(JSON.stringify(rD));
          changed = true;
        }
      }
    }
  }

  if (Array.isArray(remoteSync.customTestModules) && remoteSync.customTestModules.length) {
    localSettings.customTestModules = Array.isArray(localSettings.customTestModules) ? localSettings.customTestModules : [];
    for (const rM of remoteSync.customTestModules) {
      if (!rM?.id) continue;
      const idx = localSettings.customTestModules.findIndex((m) => m.id === rM.id);
      if (idx === -1) {
        localSettings.customTestModules.push(JSON.parse(JSON.stringify(rM)));
        changed = true;
      } else if ((Number(rM.updatedAt) || 0) > (Number(localSettings.customTestModules[idx].updatedAt) || 0)) {
        localSettings.customTestModules[idx] = JSON.parse(JSON.stringify(rM));
        changed = true;
      }
    }
  }

  if (remoteSync.knownEquipmentByCat && typeof remoteSync.knownEquipmentByCat === "object") {
    localSettings.knownEquipmentByCat = { ...(localSettings.knownEquipmentByCat || {}) };
    for (const [cat, arr] of Object.entries(remoteSync.knownEquipmentByCat)) {
      if (!Array.isArray(arr)) continue;
      const cur = Array.isArray(localSettings.knownEquipmentByCat[cat]) ? localSettings.knownEquipmentByCat[cat] : [];
      const union = Array.from(new Set([...cur, ...arr])).filter(Boolean);
      if (union.length !== cur.length) {
        localSettings.knownEquipmentByCat[cat] = union;
        changed = true;
      }
    }
  }

  const mergeStringSetField = (key) => {
    if (!Array.isArray(remoteSync[key])) return;
    const cur = Array.isArray(localSettings[key]) ? localSettings[key] : [];
    const union = Array.from(new Set([...cur, ...remoteSync[key]])).filter(Boolean);
    if (union.length !== cur.length) {
      localSettings[key] = union;
      changed = true;
    }
  };
  mergeStringSetField("knownTesters");
  mergeStringSetField("knownTeamCategories");
  mergeStringSetField("dismissedMergePairs");
  mergeStringSetField("doNotMergeIds");

  return changed;
}

// ==================== APP-ID & SCHEMA-VERSION SIKRING VED JSON EKSPORT / IMPORT ====================
export function summarizeBackupJson(obj) {
  const athletes = Array.isArray(obj?.athletes) ? obj.athletes : [];
  const teams = Array.isArray(obj?.labSettings?.teams) ? obj.labSettings.teams : [];
  let testsCount = 0;
  let acpCurvesCount = 0;
  for (const a of athletes) {
    const tList = Array.isArray(a?.tests) ? a.tests : [];
    testsCount += tList.length;
    for (const t of tList) {
      for (const bucket of Object.values(t?.trialsByModule || {})) {
        if (Array.isArray(bucket?.trials)) {
          acpCurvesCount += bucket.trials.length;
        }
      }
    }
  }
  return {
    appId: obj?.appId || obj?.meta?.appId || null,
    appName: obj?.appName || obj?.meta?.appName || null,
    schemaVersion: obj?.schemaVersion ?? obj?.meta?.schemaVersion ?? null,
    appVersion: obj?.appVersion || obj?.meta?.appVersion || null,
    exportedAt: obj?.exportedAt || obj?.meta?.exportedAt || null,
    athletesCount: athletes.length,
    teamsCount: teams.length,
    testsCount,
    acpCurvesCount
  };
}

export function stampBackupEnvelope(stateObj, appVersion = "v70") {
  const cleanCopy = { ...(stateObj || {}) };
  delete cleanCopy._storedInIndexedDb;
  delete cleanCopy._isUnsavedSeedFallback;
  delete cleanCopy.appId;
  delete cleanCopy.appName;
  delete cleanCopy.schemaVersion;
  delete cleanCopy.appVersion;
  delete cleanCopy.exportedAt;

  return {
    appId: APP_ID,
    appName: APP_NAME,
    schemaVersion: SCHEMA_VERSION,
    appVersion,
    exportedAt: new Date().toISOString(),
    ...cleanCopy
  };
}

export function validateIncomingBackupJson(incoming) {
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
    return {
      ok: false,
      reason: "Filen er ikke et gyldigt JSON-backupobjekt (forventede et objekt i roden)."
    };
  }

  // 1. Eksplicit appId-lås: afvis øjeblikkeligt filer stemplet af en anden app
  const incomingAppId =
    incoming.appId ||
    incoming.meta?.appId ||
    incoming.app?.id ||
    incoming.applicationId ||
    incoming.sourceApp ||
    null;
  const incomingAppName =
    incoming.appName ||
    incoming.meta?.appName ||
    incoming.app?.name ||
    null;

  if (incomingAppId !== null && String(incomingAppId).trim() !== APP_ID) {
    return {
      ok: false,
      reason:
        `Forkert app! Denne JSON-fil kommer fra "${incomingAppName || incomingAppId}" ` +
        `(appId: "${incomingAppId}") — ikke ${APP_NAME} (kræver appId: "${APP_ID}").`
    };
  }

  // 2. Skemaversion-lås: afvis ukendte eller nyere inkompatible versioner
  const rawSchemaVer = incoming.schemaVersion ?? incoming.meta?.schemaVersion ?? null;
  if (rawSchemaVer !== null && rawSchemaVer !== undefined) {
    const ver = Number(rawSchemaVer);
    if (!Number.isInteger(ver) || ver < 1) {
      return {
        ok: false,
        reason: `Ugyldig schemaVersion i filen ("${rawSchemaVer}").`
      };
    }
    if (ver > SCHEMA_VERSION) {
      return {
        ok: false,
        reason:
          `Backupfilen bruger schemaVersion ${ver}, men denne version af ${APP_NAME} understøtter kun op til schemaVersion ${SCHEMA_VERSION}. ` +
          `Opdatér appen før du indlæser denne fil.`
      };
    }
  }

  // 3. Strukturelt skema-tjek på indholdet (fanger også JSON-filer fra lignende apps uden appId!)
  if (!Array.isArray(incoming.athletes)) {
    const foreignKeys = Object.keys(incoming).slice(0, 8).join(", ");
    return {
      ok: false,
      reason:
        `Filen mangler "athletes"-listen og stammer sandsynligvis fra en anden app ` +
        `(fundne nøgler i roden: ${foreignKeys || "ingen"}).`
    };
  }

  for (let i = 0; i < incoming.athletes.length; i++) {
    const a = incoming.athletes[i];
    if (
      !a ||
      typeof a !== "object" ||
      !a.profile ||
      typeof a.profile !== "object" ||
      typeof a.profile.name !== "string" ||
      !Array.isArray(a.tests)
    ) {
      return {
        ok: false,
        reason:
          `Udøver #${i + 1} i filen matcher ikke ${APP_NAME}-skemaet (hver person skal have "profile.name" og et "tests"-array). ` +
          `Filen kommer sandsynligvis fra en anden lignende app.`
      };
    }
    for (let j = 0; j < a.tests.length; j++) {
      const t = a.tests[j];
      if (!t || typeof t !== "object" || Array.isArray(t)) {
        return {
          ok: false,
          reason: `Test #${j + 1} på "${a.profile.name}" har ugyldigt format.`
        };
      }
    }
  }

  const knownModIds = new Set(BUILTIN_TEST_MODULES.map((m) => m.id));
  ["strength_pull", "agility_single", "agility_5105", "sj_mat", "dj_mat"].forEach((k) => knownModIds.add(k));
  const knownMetricKeys = new Set();
  for (const m of BUILTIN_TEST_MODULES) {
    for (const f of m.fields || []) knownMetricKeys.add(f.key);
  }

  // 4. Hvis filen er fra før appId blev indført, kræv strengt Kraft & Test-Lab-fingeraftryk
  if (!incomingAppId) {
    const ls = incoming.labSettings;
    const hasLabSettingsShape =
      Boolean(ls && typeof ls === "object" && !Array.isArray(ls)) &&
      (Array.isArray(ls.disciplines) || Array.isArray(ls.teams) || Array.isArray(ls.knownCategories));

    if (!hasLabSettingsShape) {
      return {
        ok: false,
        reason:
          `Filen mangler både appId ("${APP_ID}") og "labSettings" fra ${APP_NAME}. ` +
          `Importen blev afvist for at forhindre sammenblanding af data fra en anden app.`
      };
    }

    const customModIds = new Set(
      Array.isArray(ls.customTestModules) ? ls.customTestModules.map((m) => m?.id).filter(Boolean) : []
    );
    const isKnownMod = (id) => knownModIds.has(id) || customModIds.has(id);

    const hasDiscFingerprint =
      Array.isArray(ls.disciplines) &&
      ls.disciplines.some((d) => Array.isArray(d?.defaultModules) && d.defaultModules.some(isKnownMod));

    const hasTestFingerprint = incoming.athletes.some((a) =>
      (a.tests || []).some((t) =>
        (Array.isArray(t.activeModules) && t.activeModules.some(isKnownMod)) ||
        (t.metrics && typeof t.metrics === "object" && Object.keys(t.metrics).some((k) => knownMetricKeys.has(k) || k.startsWith("jr_"))) ||
        (t.trialsByModule && typeof t.trialsByModule === "object" && Object.keys(t.trialsByModule).some(isKnownMod))
      )
    );

    const hasTotalTests = incoming.athletes.some((a) => (a.tests || []).length > 0);
    if (!hasDiscFingerprint && (!hasTestFingerprint && hasTotalTests)) {
      return {
        ok: false,
        reason:
          `Filen mangler appId ("${APP_ID}") og indeholder ingen genkendelige testmoduler eller målinger fra ${APP_NAME}. ` +
          `Importen blev blokeret.`
      };
    }

    return {
      ok: true,
      isLegacyUnstamped: true,
      schemaVersion: 1,
      summary: summarizeBackupJson(incoming)
    };
  }

  return {
    ok: true,
    isLegacyUnstamped: false,
    schemaVersion: Number(rawSchemaVer ?? 1),
    summary: summarizeBackupJson(incoming)
  };
}
