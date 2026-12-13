// js/ezejump-importer.js — Universal Hold-fil Importer (EzeJump GroupExport + Swift Speedlight CSV + Excel/CSV), Dato-vælger & Historisk Multi-Runde Import, Interval->Kumulativ Split-omregning, Sorterings-præfiks rensning & Udøver-Merge Motor (v9)
import {
  getAllTestModules,
  getModuleById,
  getEffectiveModulesForTeam,
  getEffectiveTeamCategory,
  teamCategoryToDefaultAthleteCategory,
  syncPlannedRoundsToAthlete,
  upsertPlannedRoundOnTeam,
  recomputeTestSessionMetrics,
  uid
} from "./storage.js?v=46";
import {
  parseAcpFileText,
  encodeCompactSeries,
  analyzeForceTrial,
  validateAcpForTargetModule,
  extractCleanAthleteNameFromAcp
} from "./acp-parser.js?v=46";

// ==================== CSV / MATRIX PARSING ====================
export function parseDelimitedCsvMatrix(rawText) {
  const text = String(rawText || "").replace(/^\uFEFF/, "");
  const sampleLines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 12);

  const countOutsideQuotes = (line, ch) => {
    let inQ = false, cnt = 0;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') inQ = !inQ;
      else if (!inQ && line[i] === ch) cnt++;
    }
    return cnt;
  };

  let cComma = 0, cSemi = 0, cTab = 0;
  for (const sl of sampleLines) {
    cComma += countOutsideQuotes(sl, ",");
    cSemi += countOutsideQuotes(sl, ";");
    cTab += countOutsideQuotes(sl, "\t");
  }
  const delim = cTab >= cComma && cTab >= cSemi && cTab > 0 ? "\t" : (cSemi > cComma ? ";" : ",");

  const rows = [];
  let curRow = [];
  let curCell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          curCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        curCell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        curRow.push(curCell.trim());
        curCell = "";
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        curRow.push(curCell.trim());
        if (curRow.some((c) => c !== "")) rows.push(curRow);
        curRow = [];
        curCell = "";
      } else {
        curCell += ch;
      }
    }
  }
  curRow.push(curCell.trim());
  if (curRow.some((c) => c !== "")) rows.push(curRow);
  return rows;
}

// ==================== NAME NORMALIZATION & FUZZY SIMILARITY ====================
export function normName(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[._-]+/g, " ")
    .replace(/[^a-z0-9æøåäöüß\s]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function compactAlpha(str) {
  return normName(str).replace(/\s+/g, "");
}

export function diceSimilarity(a, b) {
  const s1 = compactAlpha(a);
  const s2 = compactAlpha(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return s1 === s2 ? 1 : 0;

  const bigrams1 = new Map();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    bigrams1.set(bg, (bigrams1.get(bg) || 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const cnt = bigrams1.get(bg) || 0;
    if (cnt > 0) {
      bigrams1.set(bg, cnt - 1);
      intersection++;
    }
  }
  return (2 * intersection) / ((s1.length - 1) + (s2.length - 1));
}

export function stripAlphabeticalOrderPrefix(nameStr) {
  const s = String(nameStr || "").replace(/\s+/g, " ").trim();
  const m = s.match(/^([A-Za-z]|[Zz]{2,12})\s+(.+)$/);
  return m ? m[2].trim() : s;
}

function foldAsciiLetters(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function computeNameMatchScore(importedCleanName, importedRawName, candidateAth, onActiveTeam = true) {
  const candName = candidateAth?.profile?.name || "";
  const candNorm = normName(candName);
  const impNorm = normName(importedCleanName);
  const rawNorm = normName(importedRawName);
  if (!candNorm || !impNorm) return { score: 0, kind: "none", reason: "" };

  const aliases = (candidateAth?.profile?.aliases || []).map(normName).filter(Boolean);
  if (candNorm === impNorm || candNorm === rawNorm) {
    return { score: onActiveTeam ? 1.0 : 0.96, kind: "exact", reason: "Eksakt navnematch" };
  }
  if (aliases.includes(impNorm) || aliases.includes(rawNorm)) {
    return { score: onActiveTeam ? 0.99 : 0.95, kind: "alias", reason: "Tidligere gemt alias" };
  }

  const impTokens = impNorm.split(" ").filter(Boolean);
  const candTokens = candNorm.split(" ").filter(Boolean);

  const firstFoldImp = foldAsciiLetters(impTokens[0] || "");
  const firstFoldCand = foldAsciiLetters(candTokens[0] || "");
  const firstTokenExact = Boolean(impTokens[0] && candTokens[0] && (candTokens[0] === impTokens[0] || firstFoldCand === firstFoldImp));
  const firstTokenMatches = Boolean(
    firstTokenExact ||
    (impTokens[0] && candTokens[0] && impTokens[0].length >= 3 && candTokens[0][0] === impTokens[0][0] && diceSimilarity(firstFoldImp, firstFoldCand) >= 0.80)
  );

  // Tjek fornavn + mellem-/efternavns-initialer (f.eks. "Camilla LP" -> "Camilla Lundgaard Petersen",
  // "Kirstine MSS" -> "Kirstine Mette Schnell Svanhede", "Karoline PH" -> "Karoline Hammond Petz", "Mathilde P" -> "Mathilde ... Pedersen")
  if (firstTokenMatches && impTokens.length >= 2 && candTokens.length >= 2) {
    const restImpTokens = impTokens.slice(1);
    const restCandTokens = candTokens.slice(1);
    const restImpJoined = restImpTokens.join("");
    const candInitials = restCandTokens.map((t) => t[0]).join("");
    const candFoldInitials = restCandTokens.map((t) => foldAsciiLetters(t)[0] || "").join("");

    // Alle øvrige tokens i importen er korte initial-grupper (f.eks. ["lp"], ["b", "j"], ["mss"], ["t"])
    const looksLikeInitials =
      restImpJoined.length >= 1 &&
      restImpJoined.length <= 5 &&
      restImpTokens.every((t) => t.length <= 4) &&
      !restCandTokens.some((ct) => ct === restImpJoined && restImpJoined.length >= 4);

    if (looksLikeInitials) {
      const initMatchExact =
        candInitials === restImpJoined ||
        candFoldInitials === foldAsciiLetters(restImpJoined);

      if (initMatchExact) {
        const base = firstTokenExact ? 0.975 : 0.93;
        return {
          score: onActiveTeam ? base : base - 0.16,
          kind: "initials_exact",
          reason: `Fornavn + initialer (${restImpJoined.toUpperCase()}) matcher`
        };
      }

      // Efternavns-initial alene (f.eks. "Mathilde P" -> "Mathilde Sofie Ernst Pedersen", "Flora T" -> "Flora Bøhild Thomsen")
      if (restImpJoined.length === 1) {
        const ch = foldAsciiLetters(restImpJoined);
        const lastCh = foldAsciiLetters(restCandTokens[restCandTokens.length - 1])[0];
        const anyCh = restCandTokens.some((t) => foldAsciiLetters(t)[0] === ch);
        if (lastCh === ch) {
          const base = firstTokenExact ? 0.955 : 0.90;
          return {
            score: onActiveTeam ? base : base - 0.16,
            kind: "last_initial",
            reason: `Fornavn + efternavns-initial (${restImpJoined.toUpperCase()}) matcher`
          };
        }
        if (anyCh) {
          const base = firstTokenExact ? 0.92 : 0.87;
          return {
            score: onActiveTeam ? base : base - 0.16,
            kind: "mid_initial",
            reason: `Fornavn + mellemnavns-initial (${restImpJoined.toUpperCase()}) matcher`
          };
        }
      } else {
        // Byt rundt eller delmængde af initialer (f.eks. "Karoline PH" vs "Karoline Hammond Petz" -> HP vs PH)
        const impChars = foldAsciiLetters(restImpJoined).split("");
        const candChars = candFoldInitials.split("");
        const sortedSame =
          impChars.length === candChars.length &&
          impChars.slice().sort().join("") === candChars.slice().sort().join("");

        if (sortedSame) {
          const base = firstTokenExact ? 0.95 : 0.90;
          return {
            score: onActiveTeam ? base : base - 0.16,
            kind: "initials_swapped",
            reason: `Fornavn + initialer (${restImpJoined.toUpperCase()}) matcher`
          };
        }

        // Ordnet delmængde af initialer (f.eks. 2 af 3 initialer matcher i rækkefølge)
        let cPos = 0;
        let orderedHits = 0;
        for (const ic of impChars) {
          while (cPos < candChars.length && candChars[cPos] !== ic) cPos++;
          if (cPos < candChars.length) {
            orderedHits++;
            cPos++;
          }
        }
        if (orderedHits === impChars.length && impChars.length >= 2) {
          const base = firstTokenExact ? 0.94 : 0.89;
          return {
            score: onActiveTeam ? base : base - 0.16,
            kind: "initials_subset",
            reason: `Fornavn + initialer (${restImpJoined.toUpperCase()}) matcher`
          };
        }
      }
    }
  }

  const allTokensContained = impTokens.every((it) =>
    candTokens.some((ct) =>
      ct === it ||
      foldAsciiLetters(ct) === foldAsciiLetters(it) ||
      (it.length >= 3 && (ct.startsWith(it) || foldAsciiLetters(ct).startsWith(foldAsciiLetters(it))))
    )
  );

  if (allTokensContained && firstTokenMatches) {
    const score = impTokens.length >= 2 ? 0.95 : 0.86;
    return {
      score: onActiveTeam ? score : score - 0.15,
      kind: impTokens.length >= 2 ? "partial_full" : "first_name",
      reason: impTokens.length >= 2 ? "Delnavn matcher på holdet" : "Fornavn matcher"
    };
  }

  const reverseContained = candTokens.every((ct) =>
    impTokens.some((it) => ct === ct && (it === ct || (ct.length >= 4 && it.startsWith(ct))))
  );
  // VIGTIGT: Et kort 1-ords navn på et ANDET hold (f.eks. "Clara" på Atletik) må ALDRIG stjæle matchet fra "Clara BC" på aktivt hold!
  if (reverseContained && firstTokenMatches && (onActiveTeam || candTokens.length >= 2)) {
    return {
      score: onActiveTeam ? 0.87 : 0.73,
      kind: "reverse_partial",
      reason: "Kort navn på holdet matcher"
    };
  }

  const fullDice = diceSimilarity(impNorm, candNorm);
  if (fullDice >= 0.78 || (firstTokenMatches && fullDice >= 0.68 && (onActiveTeam || candTokens.length >= 2))) {
    // Hvis vi ikke er på det aktive hold, kræv meget høj lighed (>= 86%), så korte navne fra andre årgange ikke forstyrrer!
    if (!onActiveTeam && fullDice < 0.86) {
      return { score: 0, kind: "none", reason: "" };
    }
    return {
      score: onActiveTeam ? Math.min(0.91, fullDice + 0.05) : fullDice - 0.12,
      kind: "fuzzy",
      reason: `Ligner ${Math.round(fullDice * 100)}% (stavefejl/mellemrum)`
    };
  }

  return { score: 0, kind: "none", reason: "" };
}

// ==================== TIMESTAMPS (EZEJUMP + SWIFT SPEEDLIGHT) ====================
const EN_MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, maj: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12
};
const DA_ROUND_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Maj", "Jun", "Jul", "Aug", "Sept", "Okt", "Nov", "Dec"];

export function isoDateToShortDanishRoundLabel(isoDate) {
  const m = String(isoDate || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "Test #1";
  const mo = DA_ROUND_MONTHS[Math.max(0, Math.min(11, Number(m[2]) - 1))];
  return `${mo} '${m[1].slice(2)}`;
}

function parseFlexibleDateAndTime(dateStr, timeStr = "") {
  const ds = String(dateStr || "").trim();
  const ts = String(timeStr || "").trim();
  if (!ds) return { epochMs: 0, isoDate: "", rawDateLabel: "" };

  // 1. Swift Speedlight format: "dec 07 2026" + "4:31pm"
  const sm = ds.match(/^([a-zA-Z]{3,4})\s+(\d{1,2})[,\s]+(\d{4})$/);
  if (sm) {
    const mo = EN_MONTHS[sm[1].slice(0, 3).toLowerCase()] || 1;
    const dd = Number(sm[2]);
    const yyyy = Number(sm[3]);
    let hh = 12, min = 0, sec = 0;
    const tm = ts.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i);
    if (tm) {
      hh = Number(tm[1]);
      min = Number(tm[2]);
      sec = Number(tm[3] || 0);
      const ap = (tm[4] || "").toLowerCase();
      if (ap === "pm" && hh < 12) hh += 12;
      if (ap === "am" && hh === 12) hh = 0;
    }
    const isoDate = `${yyyy}-${String(mo).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    const epochMs = new Date(yyyy, mo - 1, dd, hh, min, sec).getTime() || 0;
    return { epochMs, isoDate, rawDateLabel: ds };
  }

  // 2. EzeJump format: "17/09/2026T08:48:04 AM"
  const em = ds.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[T\s]+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)?/i);
  if (em) {
    const dd = Number(em[1]);
    const mm = Number(em[2]);
    const yyyy = Number(em[3]);
    let hh = Number(em[4]);
    const min = Number(em[5]);
    const sec = Number(em[6]);
    const ampm = (em[7] || "").toUpperCase();
    if (ampm === "PM" && hh < 12) hh += 12;
    if (ampm === "AM" && hh === 12) hh = 0;
    const isoDate = `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    const epochMs = new Date(yyyy, mm - 1, dd, hh, min, sec).getTime() || 0;
    return { epochMs, isoDate, rawDateLabel: isoDate };
  }

  // 3. ISO YYYY-MM-DD
  const im = ds.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (im) {
    const isoDate = `${im[1]}-${im[2]}-${im[3]}`;
    return { epochMs: Date.parse(ts ? `${isoDate}T${ts}` : ds) || 0, isoDate, rawDateLabel: isoDate };
  }

  return { epochMs: 0, isoDate: "", rawDateLabel: ds };
}

export function guessTargetModuleForActivity(activityTitle, labSettings, { splitCount = 0 } = {}) {
  const t = String(activityTitle || "").toLowerCase().trim();
  const allMods = getAllTestModules(labSettings);

  // Dummy / sensor calibration tests in Swift Speedlight
  if (t === "test" || t === "demo" || t === "kalibrering" || t === "calibration") {
    return { moduleId: "__ignore__", fieldKey: "" };
  }

  if (t.includes("m/arm") || t.includes("m. arm") || t.includes("med arm") || t.includes("abalakov") || t.includes("with arm")) {
    return { moduleId: "cmj_arms", fieldKey: "cmj_arms_height" };
  }
  if (t.includes("u/arm") || t.includes("u. arm") || t.includes("uden arm") || t.includes("no arm") || t === "cmj" || t.includes("countermovement")) {
    return { moduleId: "cmj_simple", fieldKey: "cmj_mat_height" };
  }
  if (t.includes("squat") || /\bsj\b/.test(t)) {
    return { moduleId: "sj_mat", fieldKey: "sj_mat_height" };
  }
  if (t.includes("drop") || /\bdj\b/.test(t) || t.includes("rsi")) {
    return { moduleId: "dj_mat", fieldKey: "dj_mat_height" };
  }
  if (t.includes("5-10-5") || t.includes("5 10 5") || t.includes("5105") || t.includes("pro agility") || t.includes("pro-agility")) {
    return {
      moduleId: "agility_5105",
      fieldKey: (t.includes("venstre") || t.includes("left")) ? "ag5105_left" : "ag5105_right"
    };
  }
  if (t.includes("dhf") || (t.includes("håndbold") && t.includes("agility")) || (t.includes("handball") && t.includes("agility"))) {
    return { moduleId: "dhf_agility", fieldKey: "dhf_agility_sec" };
  }
  if (t.includes("agility") || t.includes("arrow")) {
    if (t.includes("højre") || t.includes("venstre") || t.includes("right") || t.includes("left") || t.includes("h/v")) {
      return { moduleId: "agility_lr", fieldKey: t.includes("venstre") || t.includes("left") ? "agility_left" : "agility_right" };
    }
    return { moduleId: "agility_single", fieldKey: "agility_sec" };
  }
  if ((t.includes("20") && (t.includes("m") || t.includes("sprint") || t.includes("håndbold"))) || (t.includes("håndbold") && splitCount >= 2)) {
    return { moduleId: "sprint_handball", fieldKey: "sprint_20m" };
  }
  if ((t.includes("30") && (t.includes("m") || t.includes("sprint") || t.includes("fodbold"))) || (t.includes("sprint") && splitCount >= 2)) {
    return { moduleId: "sprint_football", fieldKey: "sprint_30m" };
  }

  for (const cm of allMods) {
    if (normName(cm.name).includes(normName(t)) || normName(t).includes(normName(cm.shortName || cm.name))) {
      return { moduleId: cm.id, fieldKey: cm.primaryMetric };
    }
  }
  return splitCount >= 2
    ? { moduleId: "sprint_handball", fieldKey: "sprint_20m" }
    : { moduleId: "cmj_simple", fieldKey: "cmj_mat_height" };
}

function toNum(v) {
  if (v === null || v === undefined || v === "" || v === "-") return null;
  const n = Number(String(v).replace(",", ".").trim());
  return Number.isFinite(n) ? n : null;
}

// Convert Swift Speedlight trailing splits (interval vs cumulative) into cumulative gate splits for 20m or 30m sprint!
export function buildSprintSplitsForModule(trial, targetModuleId) {
  if (trial.namedSplits) return trial.namedSplits;
  const rawSplits = Array.isArray(trial.rawExtraSplits) ? trial.rawExtraSplits : [];
  const totalSec = trial.totalTimeSec;

  if (!rawSplits.length && totalSec === null) return null;

  // Determine if rawSplits are interval times (sum ≈ Total) or already cumulative (last ≈ Total)
  let cum = [];
  if (rawSplits.length >= 2) {
    const sumS = rawSplits.reduce((a, b) => a + b, 0);
    const lastS = rawSplits[rawSplits.length - 1];
    const isInterval = totalSec !== null
      ? Math.abs(sumS - totalSec) <= Math.abs(lastS - totalSec) + 0.08
      : rawSplits[1] < rawSplits[0] * 1.35; // 5-10m interval (~0.75s) is smaller/similar to 0-5m (~0.82s), whereas cumulative 10m (~1.58s) is ~2x!

    if (isInterval) {
      let acc = 0;
      for (const s of rawSplits) {
        acc += s;
        cum.push(acc);
      }
    } else {
      cum = [...rawSplits];
    }
  } else if (rawSplits.length === 1) {
    cum = [rawSplits[0]];
  }

  const finalTotal = totalSec !== null && totalSec > 0
    ? +totalSec.toFixed(2)
    : (cum.length ? +cum[cum.length - 1].toFixed(2) : null);

  if (targetModuleId === "sprint_handball") {
    // 5m, 10m, 20m
    if (cum.length >= 3) {
      return {
        sprint_5m: +cum[0].toFixed(2),
        sprint_10m: +cum[1].toFixed(2),
        sprint_20m: finalTotal ?? +cum[2].toFixed(2)
      };
    }
    if (cum.length === 2) {
      return { sprint_10m: +cum[0].toFixed(2), sprint_20m: finalTotal ?? +cum[1].toFixed(2) };
    }
    return finalTotal ? { sprint_20m: finalTotal } : null;
  }

  if (targetModuleId === "sprint_football") {
    // 5m, 10m, 30m (+ optional max speed km/t if 4 gates 0-5-10-20-30m)
    if (cum.length >= 4) {
      const out = {
        sprint_5m: +cum[0].toFixed(2),
        sprint_10m: +cum[1].toFixed(2),
        sprint_30m: finalTotal ?? +cum[3].toFixed(2)
      };
      const last10mInterval = cum[3] - cum[2];
      if (last10mInterval > 0.9 && last10mInterval < 2.2) {
        out.sprint_max_kmh = +((10 / last10mInterval) * 3.6).toFixed(1);
      }
      return out;
    }
    if (cum.length === 3) {
      return {
        sprint_5m: +cum[0].toFixed(2),
        sprint_10m: +cum[1].toFixed(2),
        sprint_30m: finalTotal ?? +cum[2].toFixed(2)
      };
    }
    return finalTotal ? { sprint_30m: finalTotal } : null;
  }

  return finalTotal ? { total: finalTotal } : null;
}

// ==================== MASTER TEAM FILE PARSER (EZEJUMP + SWIFT SPEEDLIGHT + GENERIC CSV) ====================
export function parseTeamResultMatrix(matrix, { state, team } = {}) {
  if (!Array.isArray(matrix) || matrix.length < 2) {
    throw new Error("Filen indeholder ingen datarækker.");
  }

  // Locate actual header row (skips Swift Speedlight preamble lines like "Results for squads: ..." and "Squad: ...")
  let hdrRowIdx = 0;
  let preambleSquadName = "";

  for (let r = 0; r < Math.min(20, matrix.length); r++) {
    const joined = matrix[r].join(" ").trim();
    const sqMatch = joined.match(/^Squad:\s*(.+)$/i);
    if (sqMatch) preambleSquadName = sqMatch[1].trim();

    const low = matrix[r].map((c) => String(c || "").toLowerCase().trim());
    const looksLikeSpeedlightHdr = low.includes("id") && low.includes("name") && (low.includes("test date") || low.includes("test name") || low.includes("total"));
    const looksLikeEzeHdr = low.includes("athleteid") || (low.includes("firstname") && low.includes("lastname"));
    const looksLikeGenericHdr = low.some((h) => ["navn", "name", "udøver", "spiller", "fornavn"].includes(h)) && matrix[r].length >= 2;

    if (looksLikeSpeedlightHdr || looksLikeEzeHdr || looksLikeGenericHdr) {
      hdrRowIdx = r;
      break;
    }
  }

  const rawHeaders = matrix[hdrRowIdx].map((h) => String(h || "").trim());
  const lowHeaders = rawHeaders.map((h) => h.toLowerCase());
  const col = (candidates) => lowHeaders.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const isSpeedlightFormat = lowHeaders.includes("id") && lowHeaders.includes("name") && lowHeaders.includes("test name") && lowHeaders.includes("total");

  const idxAthId = isSpeedlightFormat ? lowHeaders.indexOf("id") : col(["athleteid", "athlete_id", "externalid", "uuid"]);
  const idxFirst = col(["firstname", "first_name", "fornavn"]);
  const idxMid = col(["middlename", "middle_name", "mellemnavn"]);
  const idxLast = col(["lastname", "last_name", "efternavn"]);
  const idxFullName = isSpeedlightFormat ? lowHeaders.indexOf("name") : col(["navn", "name", "athlete", "udøver", "spiller"]);
  const idxActTitle = isSpeedlightFormat ? lowHeaders.indexOf("test name") : col(["acitivitytitle", "activitytitle", "activity_title", "testtype", "test", "øvelse", "protocol"]);
  const idxDate = isSpeedlightFormat ? lowHeaders.indexOf("test date") : col(["activitytimestamp", "timestamp", "datetime", "date", "dato"]);
  const idxTime = isSpeedlightFormat ? lowHeaders.indexOf("test time") : -1;
  const idxTotalTime = isSpeedlightFormat ? lowHeaders.indexOf("total") : -1;
  const idxReaction = isSpeedlightFormat ? lowHeaders.indexOf("reaction") : -1;

  const idxJumpH = isSpeedlightFormat ? -1 : col(["jumpheight", "jump_height", "hoppehøjde", "cmj", "height_cm", "resultat", "værdi", "value"]);
  const idxContactT = col(["contacttime", "contact_time", "kontakttid"]);
  const idxFlightT = col(["flighttime", "flight_time", "svævetid"]);
  const idxRsi = col(["rsi"]);
  const idxSquad = col(["squadsummary", "squad", "hold", "group"]);

  const idxSplit5 = isSpeedlightFormat ? -1 : lowHeaders.findIndex((h) => /\b5\s*m\b|split\s*1|gate\s*1/.test(h));
  const idxSplit10 = isSpeedlightFormat ? -1 : lowHeaders.findIndex((h) => /\b10\s*m\b|split\s*2|gate\s*2/.test(h));
  const idxSplit20 = isSpeedlightFormat ? -1 : lowHeaders.findIndex((h) => /\b20\s*m\b/.test(h));
  const idxSplit30 = isSpeedlightFormat ? -1 : lowHeaders.findIndex((h) => /\b30\s*m\b|split\s*3|gate\s*3|total\s*time|sluttid/.test(h));

  const isEzeJumpFormat = !isSpeedlightFormat && idxAthId >= 0 && idxFirst >= 0 && idxLast >= 0;
  const sourceFormat = isSpeedlightFormat ? "speedlight" : isEzeJumpFormat ? "ezejump" : "generic";

  // 1. Detect EzeJump shared FirstName squad prefix ("Fodd") OR Swift Speedlight alphabetical prefix ("A ", "B ", ..., "Zzzzzz ")
  const firstCounts = new Map();
  let nonEmptyFirstRows = 0;
  const uniqueRawNames = new Set();

  for (let r = hdrRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || !row.length) continue;
    const c0 = String(row[0] || "").trim();
    if (/^(Results for squads:|Squad:)/i.test(c0)) continue;
    if (c0.toLowerCase() === "id" && String(row[1] || "").toLowerCase().trim() === "name") continue;

    if (!isSpeedlightFormat && idxFirst >= 0 && idxLast >= 0) {
      const fn = String(row[idxFirst] || "").trim();
      const ln = String(row[idxLast] || "").trim();
      if (fn && ln) {
        nonEmptyFirstRows++;
        const k = fn.toLowerCase();
        firstCounts.set(k, { raw: fn, count: (firstCounts.get(k)?.count || 0) + 1 });
      }
    }
    if (idxFullName >= 0 && row[idxFullName]) {
      uniqueRawNames.add(String(row[idxFullName]).replace(/\s+/g, " ").trim());
    }
  }

  let detectedSharedPrefix = "";
  for (const [, info] of firstCounts.entries()) {
    if (nonEmptyFirstRows >= 3 && info.count / nonEmptyFirstRows >= 0.6 && info.raw.length <= 14) {
      detectedSharedPrefix = info.raw;
      break;
    }
  }

  let detectedAlphaOrderPrefix = false;
  if (uniqueRawNames.size >= 3) {
    const alphaHits = Array.from(uniqueRawNames).filter((nm) => /^([A-Za-z]|[Zz]{2,12})\s+\S+/.test(nm)).length;
    if (alphaHits / uniqueRawNames.size >= 0.5) {
      detectedAlphaOrderPrefix = true;
    }
  }

  // 2. Collect all raw trial records across all dates & athletes
  const allRawRecords = [];
  const datesCountMap = new Map(); // isoDate -> { isoDate, rawLabel, rowCount, suggestedRoundLabel }
  const activitiesMaxSplits = new Map();
  let detectedSquadName = preambleSquadName;

  for (let r = hdrRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || !row.length) continue;
    const c0 = String(row[0] || "").trim();
    if (/^Results for squads:/i.test(c0)) continue;
    const sqLine = c0.match(/^Squad:\s*(.+)$/i);
    if (sqLine) {
      if (!detectedSquadName) detectedSquadName = sqLine[1].trim();
      continue;
    }
    if (c0.toLowerCase() === "id" && String(row[1] || "").toLowerCase().trim() === "name") continue;

    const extId = idxAthId >= 0 ? String(row[idxAthId] || "").trim() : "";
    const fn = idxFirst >= 0 ? String(row[idxFirst] || "").trim() : "";
    const mn = idxMid >= 0 ? String(row[idxMid] || "").trim() : "";
    const ln = idxLast >= 0 ? String(row[idxLast] || "").trim() : "";
    const fullFallback = idxFullName >= 0 ? String(row[idxFullName] || "").replace(/\s+/g, " ").trim() : "";

    let rawName = "";
    let baseCleanName = "";
    if (!isSpeedlightFormat && (fn || ln)) {
      rawName = [fn, mn, ln].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      if (detectedSharedPrefix && fn.toLowerCase() === detectedSharedPrefix.toLowerCase() && ln) {
        baseCleanName = [mn, ln].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      } else {
        baseCleanName = rawName;
      }
    } else {
      rawName = fullFallback;
      baseCleanName = fullFallback;
    }
    if (!baseCleanName && !extId) continue;

    if (!detectedSquadName && idxSquad >= 0 && row[idxSquad]) {
      detectedSquadName = String(row[idxSquad]).split("|")[0].trim();
    }

    const actTitle = (idxActTitle >= 0 && row[idxActTitle]) ? String(row[idxActTitle]).trim() : "Importeret test";
    const dtInfo = parseFlexibleDateAndTime(
      idxDate >= 0 ? row[idxDate] : "",
      idxTime >= 0 ? row[idxTime] : ""
    );
    const isoDate = dtInfo.isoDate || new Date().toISOString().slice(0, 10);

    // Extract numeric measurements
    let jh = idxJumpH >= 0 ? toNum(row[idxJumpH]) : null;
    const ct = idxContactT >= 0 ? toNum(row[idxContactT]) : null;
    const ft = idxFlightT >= 0 ? toNum(row[idxFlightT]) : null;
    const rsi = idxRsi >= 0 ? toNum(row[idxRsi]) : null;

    let totalTimeSec = idxTotalTime >= 0 ? toNum(row[idxTotalTime]) : null;
    let rawExtraSplits = [];
    if (isSpeedlightFormat) {
      const startExtra = idxReaction >= 0 ? idxReaction + 1 : 9;
      rawExtraSplits = row.slice(startExtra).map(toNum).filter((v) => v !== null);
      // If Total is rounded to 2 decimals (8.32) and single precision split is 3 decimals (8.317), keep 2-dec Total for consistency
    }

    const s5 = idxSplit5 >= 0 ? toNum(row[idxSplit5]) : null;
    const s10 = idxSplit10 >= 0 ? toNum(row[idxSplit10]) : null;
    const s20 = idxSplit20 >= 0 ? toNum(row[idxSplit20]) : null;
    const s30 = idxSplit30 >= 0 ? toNum(row[idxSplit30]) : null;
    const namedSplits = (s5 !== null || s10 !== null || s20 !== null || s30 !== null)
      ? { sprint_5m: s5, sprint_10m: s10, sprint_20m: s20, sprint_30m: s30 }
      : null;

    if (jh === null && totalTimeSec === null && !rawExtraSplits.length && !namedSplits && rsi === null) {
      continue;
    }

    if (!datesCountMap.has(isoDate)) {
      datesCountMap.set(isoDate, {
        isoDate,
        rawLabel: dtInfo.rawDateLabel || isoDate,
        rowCount: 0,
        suggestedRoundLabel: isoDateToShortDanishRoundLabel(isoDate)
      });
    }
    datesCountMap.get(isoDate).rowCount++;
    activitiesMaxSplits.set(actTitle, Math.max(activitiesMaxSplits.get(actTitle) || 0, rawExtraSplits.length));

    allRawRecords.push({
      rowOrder: r,
      extId,
      rawName,
      baseCleanName,
      actTitle,
      isoDate,
      epochMs: dtInfo.epochMs || r,
      jumpHeight: jh,
      contactTime: ct,
      flightTime: ft,
      rsi,
      totalTimeSec,
      rawExtraSplits,
      namedSplits
    });
  }

  const availableDates = Array.from(datesCountMap.values()).sort((a, b) => b.isoDate.localeCompare(a.isoDate));
  const defaultSelectedDates = availableDates.length ? [availableDates[0].isoDate] : [];

  // Build activity mappings once
  const activities = [];
  const seenAct = new Set();
  for (const rec of allRawRecords) {
    if (seenAct.has(rec.actTitle)) continue;
    seenAct.add(rec.actTitle);
    const maxSp = activitiesMaxSplits.get(rec.actTitle) || 0;
    const guess = guessTargetModuleForActivity(rec.actTitle, state?.labSettings, { splitCount: maxSp });
    activities.push({
      activityTitle: rec.actTitle,
      targetModuleId: guess.moduleId,
      maxSplits: maxSp,
      trialCount: 0
    });
  }

  const parsedObj = {
    sourceFormat, // 'speedlight' | 'ezejump' | 'generic'
    isSpeedlightFormat,
    isEzeJumpFormat,
    detectedSharedPrefix,
    detectedAlphaOrderPrefix,
    stripAlphaPrefixEnabled: detectedAlphaOrderPrefix,
    detectedSquadName,
    availableDates,
    selectedDates: defaultSelectedDates,
    multiRoundPerDateMode: false, // false = merge selected dates into 1 target round | true = create/update 1 test round per selected date!
    detectedIsoDate: availableDates[0]?.isoDate || new Date().toISOString().slice(0, 10),
    equipmentSuggestion: isSpeedlightFormat ? "Swift Speedlight" : isEzeJumpFormat ? "EzeJump" : "",
    activities,
    _allRawRecords: allRawRecords,
    athletes: []
  };

  rebuildFilteredImportView(parsedObj, { state, team, rematchNames: true });
  return parsedObj;
}

// Rebuilds `parsedObj.athletes` and activity counts whenever `selectedDates` or `stripAlphaPrefixEnabled` changes!
export function rebuildFilteredImportView(parsedObj, { state, team, rematchNames = false } = {}) {
  const selSet = new Set(parsedObj.selectedDates || []);
  const prevChoiceByKey = new Map();
  if (!rematchNames && Array.isArray(parsedObj.athletes)) {
    for (const a of parsedObj.athletes) {
      prevChoiceByKey.set(a.groupKey, {
        matchedAthleteId: a.matchedAthleteId,
        matchConfidence: a.matchConfidence,
        matchReason: a.matchReason,
        newAthleteName: a.newAthleteName
      });
    }
  }

  for (const act of parsedObj.activities) act.trialCount = 0;
  const actMap = new Map(parsedObj.activities.map((a) => [a.activityTitle, a]));
  const athletesDict = new Map();

  for (const rec of parsedObj._allRawRecords || []) {
    if (selSet.size > 0 && !selSet.has(rec.isoDate)) continue;

    const actObj = actMap.get(rec.actTitle);
    if (actObj) actObj.trialCount++;

    const cleanName = parsedObj.stripAlphaPrefixEnabled
      ? stripAlphabeticalOrderPrefix(rec.baseCleanName)
      : rec.baseCleanName;

    const groupKey = rec.extId ? `${parsedObj.sourceFormat}_${rec.extId}` : normName(rec.rawName);
    if (!athletesDict.has(groupKey)) {
      athletesDict.set(groupKey, {
        groupKey,
        externalId: rec.extId,
        externalSystem: parsedObj.sourceFormat, // 'speedlight' | 'ezejump'
        rawName: rec.rawName || cleanName,
        cleanName: cleanName || rec.rawName,
        activities: {}
      });
    }
    const athEntry = athletesDict.get(groupKey);
    athEntry.cleanName = cleanName || rec.rawName;
    if (!athEntry.activities[rec.actTitle]) athEntry.activities[rec.actTitle] = [];

    if (rec.bodyMassKg && (!athEntry.bodyMassKg || rec.bodyMassKg > 0)) {
      athEntry.bodyMassKg = rec.bodyMassKg;
    }
    athEntry.activities[rec.actTitle].push({
      trialId: `imp_${rec.rowOrder}`,
      epochMs: rec.epochMs,
      isoDate: rec.isoDate,
      timeShort: rec.timeShort || "",
      fileName: rec.fileName || "",
      bodyMassKg: rec.bodyMassKg || null,
      forcePeakN: rec.forcePeakN ?? null,
      acpPayload: rec.acpPayload || null,
      jumpHeight: rec.jumpHeight,
      contactTime: rec.contactTime,
      flightTime: rec.flightTime,
      rsi: rec.rsi,
      totalTimeSec: rec.totalTimeSec,
      rawExtraSplits: rec.rawExtraSplits,
      namedSplits: rec.namedSplits,
      excluded: false,
      flagReason: ""
    });
  }

  // Sort chronologically & auto-flag false gate triggers / micro-jumps / outliers!
  const importedAthletes = Array.from(athletesDict.values());
  for (const ath of importedAthletes) {
    for (const [actTitle, trials] of Object.entries(ath.activities)) {
      trials.sort((a, b) => (a.epochMs || 0) - (b.epochMs || 0));
      const targetModId = actMap.get(actTitle)?.targetModuleId || "";

      // A) Jump height false-trigger & outlier check
      const validHeights = trials.map((t) => t.jumpHeight).filter((h) => typeof h === "number" && h >= 5.0).sort((a, b) => a - b);
      const medH = validHeights.length ? validHeights[Math.floor(validHeights.length / 2)] : null;

      // B) Timing gate (Sprint & Agility) false-trigger & outlier check
      const isSprint = targetModId === "sprint_handball" || targetModId === "sprint_football";
      const isAgility = targetModId === "agility_single" || targetModId === "agility_lr" || actTitle.toLowerCase().includes("agility");
      const minPlausibleSec = isSprint ? 1.8 : isAgility ? 5.2 : 0.25;
      const maxPlausibleSec = isSprint ? 7.2 : isAgility ? 20.0 : 999;

      const validTimes = trials
        .map((t) => t.totalTimeSec)
        .filter((s) => typeof s === "number" && s >= minPlausibleSec && s <= maxPlausibleSec)
        .sort((a, b) => a - b);
      const medT = validTimes.length ? validTimes[Math.floor(validTimes.length / 2)] : null;

      for (const tr of trials) {
        if (typeof tr.jumpHeight === "number") {
          if (tr.jumpHeight < 5.0) {
            tr.excluded = true;
            tr.flagReason = "micro";
          } else if (medH && validHeights.length >= 3 && (tr.jumpHeight > medH * 1.32 || tr.jumpHeight < medH * 0.68)) {
            tr.flagReason = "outlier";
          }
        } else if (typeof tr.totalTimeSec === "number") {
          // Also check if first sprint split was a delayed beam break (e.g. 5.8s on 5m!)
          const badFirstSplit = isSprint && tr.rawExtraSplits?.[0] > 2.2;
          if (tr.totalTimeSec < minPlausibleSec || tr.totalTimeSec > maxPlausibleSec || badFirstSplit) {
            tr.excluded = true;
            tr.flagReason = "false_gate";
          } else if (medT && validTimes.length >= 2 && tr.totalTimeSec > medT * 1.25) {
            tr.flagReason = "outlier";
          }
        }
      }
    }
  }

  matchAllImportedAthletes(importedAthletes, { state, team });

  // Restore manual user dropdown selections if user just switched date pill without toggling name-prefix stripping
  if (!rematchNames && prevChoiceByKey.size) {
    for (const imp of importedAthletes) {
      const prev = prevChoiceByKey.get(imp.groupKey);
      if (prev) {
        imp.matchedAthleteId = prev.matchedAthleteId;
        imp.matchConfidence = prev.matchConfidence;
        imp.matchReason = prev.matchReason;
        imp.newAthleteName = prev.newAthleteName;
      }
    }
  }

  parsedObj.athletes = importedAthletes;
  if (parsedObj.selectedDates?.length === 1) {
    parsedObj.detectedIsoDate = parsedObj.selectedDates[0];
  }
  return parsedObj;
}

export function matchAllImportedAthletes(importedAthletes, { state, team } = {}) {
  const allDbAthletes = (state?.athletes || []).filter((a) => !a.profile?.archived && a.profile?.category !== "Eksempel");
  const teamTag = String(team?.tag || team?.name || "").trim().toLowerCase();

  const isOnTeam = (a) => {
    if (!teamTag) return true;
    const tags = Array.isArray(a.profile?.tags) ? a.profile.tags : [];
    if (tags.some((t) => String(t || "").trim().toLowerCase() === teamTag)) return true;
    const gt = String(a.profile?.groupTag || "").toLowerCase();
    return gt.split(",").map((s) => s.trim()).includes(teamTag);
  };
  const teamPool = allDbAthletes.filter(isOnTeam);
  const otherPool = teamTag ? allDbAthletes.filter((a) => !isOnTeam(a)) : [];
  const usedTargetIds = new Set();

  // Pass 1: Deterministic EzeJump UUID or Swift Speedlight ID match + Exact Name / Saved Alias match
  for (const imp of importedAthletes) {
    imp.matchedAthleteId = "__create_new__";
    imp.matchConfidence = "new";
    imp.matchReason = "Ny person på holdet";
    imp.newAthleteName = imp.cleanName;

    if (imp.externalId && (imp.externalSystem === "ezejump" || imp.externalSystem === "speedlight")) {
      const sysKey = imp.externalSystem;
      const idHit = allDbAthletes.find((a) => {
        // For short numeric Speedlight IDs ("176"), require athlete to be on the active team OR share first name token so IDs across unrelated clubs never collide
        const ext = a.profile?.externalIds?.[sysKey];
        const hasId = Array.isArray(ext) ? ext.includes(imp.externalId) : ext === imp.externalId;
        if (!hasId) return false;
        if (sysKey === "speedlight" && !isOnTeam(a)) {
          return computeNameMatchScore(imp.cleanName, imp.rawName, a, true).score >= 0.65;
        }
        return true;
      });
      if (idHit) {
        imp.matchedAthleteId = idHit.id;
        imp.matchConfidence = "id";
        imp.matchReason = sysKey === "speedlight" ? "🔗 100% Speedlight-ID match" : "🔗 100% EzeJump-ID match";
        usedTargetIds.add(idHit.id);
        continue;
      }
    }

    let bestExact = null;
    let bestExactScore = 0;
    for (const cand of allDbAthletes) {
      if (usedTargetIds.has(cand.id)) continue;
      const dobCmp = imp.dob ? compareAthleteDobs(imp.dob, cand.profile?.dob) : { status: "none" };
      if (dobCmp.status === "different") continue;
      const res = computeNameMatchScore(imp.cleanName, imp.rawName, cand, isOnTeam(cand));
      const bonus = dobCmp.status === "exact_match" ? 0.03 : 0;
      if ((res.kind === "exact" || res.kind === "alias") && (res.score + bonus) > bestExactScore) {
        bestExact = cand;
        bestExactScore = res.score + bonus;
      }
    }
    if (bestExact) {
      imp.matchedAthleteId = bestExact.id;
      imp.matchConfidence = "exact";
      imp.matchReason = isOnTeam(bestExact) ? "✓ Eksakt match på holdet" : "✓ Eksakt match (andet hold)";
      usedTargetIds.add(bestExact.id);
    }
  }

  // Pass 2: Smart Initials / Partial / Fuzzy match — SØG ALTID PÅ DET AKTUELLE HOLD FØRST!
  for (const imp of importedAthletes) {
    if (imp.matchedAthleteId !== "__create_new__") continue;

    const collectCandidates = (pool, onTm, minScore) => {
      const list = [];
      for (const cand of pool) {
        if (usedTargetIds.has(cand.id)) continue;
        const dobCmp = imp.dob ? compareAthleteDobs(imp.dob, cand.profile?.dob) : { status: "none" };
        if (dobCmp.status === "different") continue;
        const res = computeNameMatchScore(imp.cleanName, imp.rawName, cand, onTm);
        const score = dobCmp.status === "exact_match" ? Math.min(0.99, res.score + 0.08) : res.score;
        if (score >= minScore) {
          list.push({ cand, onTm, ...res, score });
        }
      }
      list.sort((a, b) => b.score - a.score);
      return list;
    };

    // 1) Prøv først kun mod spillerne på det valgte hold (teamPool)
    let candidates = collectCandidates(teamPool, true, 0.72);

    // 2) Kun hvis der SLET INGEN kandidater er på holdet, kig efter meget stærke navnematch (>= 0.88) på andre hold
    if (!candidates.length && otherPool.length) {
      candidates = collectCandidates(otherPool, false, 0.88);
    }

    if (candidates.length === 1) {
      const hit = candidates[0];
      const highConf = hit.kind === "initials_exact" || hit.kind === "partial_full" || hit.score >= 0.94;
      imp.matchedAthleteId = hit.cand.id;
      imp.matchConfidence = highConf ? "exact" : "fuzzy";
      imp.matchReason = highConf ? `✓ ${hit.reason}` : `⚡ ${hit.reason}`;
      usedTargetIds.add(hit.cand.id);
    } else if (candidates.length >= 2) {
      if (candidates[0].score - candidates[1].score >= 0.04) {
        const hit = candidates[0];
        const highConf = hit.kind === "initials_exact" || hit.kind === "partial_full" || hit.score >= 0.94;
        imp.matchedAthleteId = hit.cand.id;
        imp.matchConfidence = highConf ? "exact" : "fuzzy";
        imp.matchReason = highConf ? `✓ ${hit.reason}` : `⚡ ${hit.reason}`;
        usedTargetIds.add(hit.cand.id);
      } else {
        imp.matchedAthleteId = "__create_new__";
        imp.matchConfidence = "ambiguous";
        imp.matchReason = `⚠️ Flere mulige (${candidates.slice(0, 2).map((c) => c.cand.profile.name).join(" / ")}) — vælg på listen`;
      }
    }
  }

  importedAthletes.sort((a, b) => a.cleanName.localeCompare(b.cleanName, "da"));
}

// ==================== COMMIT IMPORT INTO TEAM TEST ROUND(S) ====================
export function applyParsedImportToTeamRound({
  parsedImport,
  state,
  team,
  roundLabel,
  roundDate,
  tester = "",
  equipmentName = "",
  newAthleteSex = ""
}) {
  const activeActs = (parsedImport.activities || []).filter((a) => a.targetModuleId && a.targetModuleId !== "__ignore__");
  if (!activeActs.length) return { touchedAthletes: [], createdCount: 0, updatedCount: 0, roundsTouched: [] };

  const mappedModIds = Array.from(new Set(activeActs.map((a) => a.targetModuleId)));
  const multiRoundMode = Boolean(parsedImport.multiRoundPerDateMode && (parsedImport.selectedDates?.length || 0) > 1);
  const chronologicalDates = [...(parsedImport.selectedDates || [roundDate])].sort((a, b) => a.localeCompare(b));

  // Use explicit chosen sex for new players if provided, else infer from file squad / team name!
  const inferSexFromNames = () => {
    const sq = String(parsedImport.detectedSquadName || "");
    const tm = String(team?.name || "");
    if (/dreng|herre|mænd|mand|boys|men/i.test(sq)) return "Mand";
    if (/pige|dame|kvinde|girls|women/i.test(sq)) return "Kvinde";
    if (/pige|dame|kvinde|girls|women/i.test(tm)) return "Kvinde";
    return "Mand";
  };
  const defaultNewSex = newAthleteSex || inferSexFromNames();

  const touchedAthletes = [];
  const roundsTouchedSet = new Set();
  let createdCount = 0;
  let updatedCount = 0;

  for (const imp of parsedImport.athletes || []) {
    if (imp.matchedAthleteId === "__skip__") continue;

    let ath = null;
    const sysKey = imp.externalSystem === "speedlight" ? "speedlight" : imp.externalSystem === "ezejump" ? "ezejump" : "";

    if (imp.matchedAthleteId === "__create_new__") {
      const finalName = (imp.newAthleteName || imp.cleanName || imp.rawName || "Udøver").trim();
      if (!finalName) continue;
      const aliases = [];
      if (imp.rawName && normName(imp.rawName) !== normName(finalName)) aliases.push(imp.rawName);
      ath = {
        id: uid("ath"),
        updatedAt: Date.now(),
        profile: {
          name: finalName,
          sex: defaultNewSex,
          dob: "",
          email: "",
          disciplineId: team?.disciplineId || "fodbold",
          category: teamCategoryToDefaultAthleteCategory(getEffectiveTeamCategory(team)),
          groupTag: team?.tag || "",
          tags: team?.tag ? [team.tag] : [],
          aliases,
          externalIds: (sysKey && imp.externalId) ? { [sysKey]: [imp.externalId] } : {},
          consentAccepted: false,
          consentAcceptedAt: null,
          archived: false
        },
        tests: []
      };
      state.athletes.push(ath);
      createdCount++;
    } else {
      ath = (state.athletes || []).find((a) => a.id === imp.matchedAthleteId);
      if (!ath) continue;
      if (team?.tag) {
        const hasTag = (ath.profile.tags || []).some((t) => t.toLowerCase() === team.tag.toLowerCase());
        if (!hasTag) {
          ath.profile.tags = [...(ath.profile.tags || []), team.tag];
          ath.profile.groupTag = ath.profile.tags.join(", ");
        }
      }
      ath.profile.externalIds = ath.profile.externalIds || {};
      if (sysKey && imp.externalId) {
        const curExt = Array.isArray(ath.profile.externalIds[sysKey])
          ? ath.profile.externalIds[sysKey]
          : (ath.profile.externalIds[sysKey] ? [ath.profile.externalIds[sysKey]] : []);
        if (!curExt.includes(imp.externalId)) curExt.push(imp.externalId);
        ath.profile.externalIds[sysKey] = curExt;
      }
      ath.profile.aliases = Array.isArray(ath.profile.aliases) ? ath.profile.aliases : [];
      for (const candAlias of [imp.cleanName, imp.rawName]) {
        if (candAlias && normName(candAlias) !== normName(ath.profile.name) && !ath.profile.aliases.some((al) => normName(al) === normName(candAlias))) {
          ath.profile.aliases.push(candAlias);
        }
      }
      updatedCount++;
    }

    // Ensure athlete inherits any pre-planned test rounds on the team (with their configured activeModules/ipadModules/tester)
    if (team) {
      syncPlannedRoundsToAthlete(ath, team, state.labSettings);
    }

    // Build target buckets: either 1 bucket (all selected dates -> roundLabel) OR 1 bucket per isoDate!
    const dateBuckets = multiRoundMode
      ? chronologicalDates.map((iso) => ({
          filterDate: iso,
          rLabel: isoDateToShortDanishRoundLabel(iso),
          rDate: iso
        }))
      : [{
          filterDate: null,
          rLabel: roundLabel || isoDateToShortDanishRoundLabel(roundDate || parsedImport.detectedIsoDate),
          rDate: roundDate || parsedImport.detectedIsoDate || new Date().toISOString().slice(0, 10)
        }];

    // Make unique round labels if two dates in the same month were selected in multiRoundMode (e.g. Aug 06 & Aug 27)
    const usedBucketLabels = new Map();
    for (const b of dateBuckets) {
      const cnt = (usedBucketLabels.get(b.rLabel) || 0) + 1;
      usedBucketLabels.set(b.rLabel, cnt);
      if (cnt > 1 && b.filterDate) {
        b.rLabel = `${b.rLabel} (${b.filterDate.slice(8, 10)}.)`;
      }
    }

    const cleanEq = String(equipmentName || "").trim();

    for (const bucket of dateBuckets) {
      // Check if this athlete actually has any non-excluded trials in this bucket
      let hasBucketData = false;
      for (const actCfg of activeActs) {
        const trs = (imp.activities?.[actCfg.activityTitle] || []).filter(
          (tr) => !tr.excluded && (!bucket.filterDate || tr.isoDate === bucket.filterDate)
        );
        if (trs.length) { hasBucketData = true; break; }
      }
      if (!hasBucketData) continue;

      roundsTouchedSet.add(bucket.rLabel);
      const rKey = bucket.rLabel.trim().toLowerCase();
      ath.tests = ath.tests || [];
      let targetTest = ath.tests.find((t) => (t.roundLabel || t.name || "").trim().toLowerCase() === rKey);

      if (!targetTest) {
        const prev = ath.tests[ath.tests.length - 1] || null;
        const stdDisciplineMods = getEffectiveModulesForTeam(team, state.labSettings);
        const initialMods = Array.from(new Set([...stdDisciplineMods, ...mappedModIds]));

        targetTest = {
          id: uid("tst"),
          updatedAt: Date.now(),
          name: `Test #${ath.tests.length + 1} — ${bucket.rLabel}`,
          roundLabel: bucket.rLabel,
          date: bucket.rDate,
          weightKg: prev?.weightKg ?? "",
          heightCm: prev?.heightCm ?? "",
          invalidTest: false,
          equipment: { tester: tester || state.labSettings?.lastTester || "" },
          moduleEquipment: { ...(prev?.moduleEquipment || {}) },
          jumpReachVariants: prev?.jumpReachVariants ? [...prev.jumpReachVariants] : ["jr_both_two_standing"],
          activeModules: initialMods,
          metrics: {},
          scalarTrials: {},
          coupledTrials: {},
          collapsedModules: [],
          trialsByModule: {}
        };
        ath.tests.push(targetTest);
      } else {
        for (const mid of mappedModIds) {
          if (!targetTest.activeModules.includes(mid)) targetTest.activeModules.push(mid);
        }
      }

      for (const actCfg of activeActs) {
        const mod = getModuleById(actCfg.targetModuleId, state.labSettings);
        if (!mod) continue;
        const includedTrials = (imp.activities?.[actCfg.activityTitle] || []).filter(
          (tr) => !tr.excluded && (!bucket.filterDate || tr.isoDate === bucket.filterDate)
        );
        if (!includedTrials.length) continue;

        if (cleanEq) {
          targetTest.moduleEquipment = targetTest.moduleEquipment || {};
          targetTest.moduleEquipment[mod.id] = cleanEq;
          const cat = mod.equipCategory || "custom";
          state.labSettings.knownEquipmentByCat = state.labSettings.knownEquipmentByCat || {};
          const eqArr = state.labSettings.knownEquipmentByCat[cat] || [];
          if (!eqArr.includes(cleanEq)) state.labSettings.knownEquipmentByCat[cat] = [...eqArr, cleanEq];
        }

        if (mod.supportsAcp && includedTrials.some((tr) => tr.acpPayload)) {
          // Multi-file AccuPower (.acp / .acp2) Force Platform Trials -> full 200 Hz curves + multi-trial best/avg!
          targetTest.trialsByModule = targetTest.trialsByModule || {};
          if (!targetTest.trialsByModule[mod.id]) {
            targetTest.trialsByModule[mod.id] = { selectionMode: "best", trials: [] };
          }
          const modTrialsArr = targetTest.trialsByModule[mod.id].trials;
          targetTest.collapsedModules = (targetTest.collapsedModules || []).filter((x) => x !== mod.id);

          for (const tr of includedTrials) {
            if (!tr.acpPayload) continue;
            if (tr.acpPayload.bodyMassKg && (!targetTest.weightKg || Number(targetTest.weightKg) <= 0)) {
              targetTest.weightKg = +Number(tr.acpPayload.bodyMassKg).toFixed(1);
            }
            const fnLow = String(tr.acpPayload.fileName || "").trim().toLowerCase();
            const existingTrIdx = fnLow
              ? modTrialsArr.findIndex((ex) => String(ex.fileName || "").trim().toLowerCase() === fnLow)
              : -1;
            const trialKind = mod.acpKind || tr.acpPayload.kind;
            const timeSuffix = tr.timeShort ? ` (${tr.timeShort})` : "";

            if (existingTrIdx !== -1) {
              modTrialsArr[existingTrIdx] = {
                ...modTrialsArr[existingTrIdx],
                moduleId: mod.id,
                kind: trialKind,
                bodyMassKg: tr.acpPayload.bodyMassKg,
                acp2Summary: tr.acpPayload.acp2Summary || modTrialsArr[existingTrIdx].acp2Summary || null,
                rowsEncoded: tr.acpPayload.rowsEncoded
              };
            } else {
              modTrialsArr.push({
                id: uid("tr"),
                moduleId: mod.id,
                label: `Forsøg ${modTrialsArr.length + 1}${timeSuffix}`,
                fileName: tr.acpPayload.fileName,
                kind: trialKind,
                bodyMassKg: tr.acpPayload.bodyMassKg,
                acp2Summary: tr.acpPayload.acp2Summary || null,
                rowsEncoded: tr.acpPayload.rowsEncoded
              });
            }
          }
        } else if (mod.coupledRunTrials) {
          // Coupled Multi-Gate Sprint (Swift Speedlight 20m / 30m or generic split CSV!)
          targetTest.coupledTrials = targetTest.coupledTrials || {};
          const runs = includedTrials
            .map((tr) => buildSprintSplitsForModule(tr, mod.id))
            .filter(Boolean);
          if (runs.length) targetTest.coupledTrials[mod.id] = runs;
        } else if (mod.id === "dj_mat") {
          targetTest.scalarTrials = targetTest.scalarTrials || {};
          const hs = includedTrials.map((tr) => tr.jumpHeight).filter((v) => v !== null);
          const cts = includedTrials.map((tr) => tr.contactTime).filter((v) => v !== null && v > 0);
          const fts = includedTrials.map((tr) => tr.flightTime).filter((v) => v !== null && v > 0);
          if (hs.length) targetTest.scalarTrials.dj_mat_height = hs;
          if (cts.length) targetTest.scalarTrials.dj_mat_contact_time = cts;
          if (fts.length) targetTest.scalarTrials.dj_mat_flight_time = fts;
        } else if (mod.id === "agility_lr" || mod.id === "agility_5105") {
          const isLeft = /venstre|left/i.test(actCfg.activityTitle);
          const fk = mod.id === "agility_5105"
            ? (isLeft ? "ag5105_left" : "ag5105_right")
            : (isLeft ? "agility_left" : "agility_right");
          const vals = includedTrials
            .map((tr) => tr.totalTimeSec ?? tr.jumpHeight)
            .filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0)
            .map((v) => +v.toFixed(2));
          if (vals.length) {
            targetTest.scalarTrials = targetTest.scalarTrials || {};
            targetTest.scalarTrials[fk] = vals;
          }
        } else {
          // Jump mat height OR Single Agility time (e.g. Swift Speedlight "Håndbold agility" -> agility_sec)
          const targetFieldKey = mod.primaryMetric;
          const dec = mod.fields?.find((f) => f.key === targetFieldKey)?.dec ?? 2;
          const vals = includedTrials
            .map((tr) => tr.jumpHeight ?? tr.totalTimeSec)
            .filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0)
            .map((v) => +v.toFixed(dec));
          if (vals.length && targetFieldKey) {
            targetTest.scalarTrials = targetTest.scalarTrials || {};
            targetTest.scalarTrials[targetFieldKey] = vals;
          }
        }
      }

      targetTest.updatedAt = Date.now();
      recomputeTestSessionMetrics(targetTest, state.labSettings);
    }

    // Keep test rounds chronologically ordered & numbered cleanly if multiple historical rounds were imported
    if (multiRoundMode && ath.tests.length > 1) {
      ath.tests.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
      ath.tests.forEach((t, idx) => {
        if (t.roundLabel) t.name = `Test #${idx + 1} — ${t.roundLabel}`;
      });
    }

    ath.updatedAt = Date.now();
    touchedAthletes.push(ath);
  }

  if (team && Array.isArray(team.plannedRounds) && roundsTouchedSet.size) {
    for (const rLbl of roundsTouchedSet) {
      const existingPr = team.plannedRounds.find((p) => String(p.roundLabel || p.name || "").trim().toLowerCase() === rLbl.trim().toLowerCase());
      if (existingPr) {
        const mergedMods = Array.from(new Set([...(existingPr.activeModules || []), ...mappedModIds]));
        upsertPlannedRoundOnTeam(team, { ...existingPr, roundLabel: existingPr.roundLabel, activeModules: mergedMods }, existingPr.roundLabel.toLowerCase());
      }
    }
  }

  return {
    touchedAthletes,
    createdCount,
    updatedCount,
    roundsTouched: Array.from(roundsTouchedSet)
  };
}

// ==================== TEAM ATHLETE MERGE ENGINE (WITH DOB CHECK & DISMISS / LOCK SUPPORT) ====================
export function makeCanonicalMergePairKey(idA, idB) {
  const a = String(idA || "").trim();
  const b = String(idB || "").trim();
  return a < b ? `${a}__${b}` : `${b}__${a}`;
}

export function normalizeIsoDob(rawDob) {
  const s = String(rawDob || "").trim();
  if (!s) return "";
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const dm = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (dm) return `${dm[3]}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`;
  return "";
}

export function compareAthleteDobs(dobARaw, dobBRaw) {
  const dA = normalizeIsoDob(dobARaw);
  const dB = normalizeIsoDob(dobBRaw);
  if (!dA && !dB) return { status: "none", dA, dB };
  if (!dA || !dB) return { status: "one_missing", dA, dB };
  if (dA === dB) return { status: "exact_match", dA, dB };

  const [yA, mA, dayA] = dA.split("-");
  const [yB, mB, dayB] = dB.split("-");
  if (yA === yB && mA === dayB && dayA === mB) {
    return { status: "near_typo", dA, dB, detail: "dag/måned byttet?" };
  }
  const tA = Date.parse(dA);
  const tB = Date.parse(dB);
  const diffDays = (Number.isFinite(tA) && Number.isFinite(tB)) ? Math.round(Math.abs(tA - tB) / 86400000) : 9999;
  if (yA === yB && (mA === mB || dayA === dayB) && diffDays <= 31) {
    return { status: "near_typo", dA, dB, detail: "lille datoafvigelse i samme fødselsår" };
  }
  return { status: "different", dA, dB, diffDays };
}

const _mergeSuggestionsCache = new Map();
export function findTeamMergeSuggestions(athletes, options = {}) {
  const list = (athletes || []).filter((a) => !a.profile?.archived);
  if (list.length < 2) return [];
  const labSettings = options?.labSettings || null;
  const dismissedPairs = Array.isArray(options?.dismissedPairs)
    ? options.dismissedPairs
    : (Array.isArray(labSettings?.dismissedMergePairs) ? labSettings.dismissedMergePairs : []);
  const doNotMergeIds = Array.isArray(options?.doNotMergeIds)
    ? options.doNotMergeIds
    : (Array.isArray(labSettings?.doNotMergeIds) ? labSettings.doNotMergeIds : []);
  const includeDismissed = Boolean(options?.includeDismissed);

  const sig = [
    includeDismissed ? "ALL" : "ACT",
    dismissedPairs.length,
    dismissedPairs[dismissedPairs.length - 1] || "",
    doNotMergeIds.length,
    doNotMergeIds[doNotMergeIds.length - 1] || "",
    list.length,
    list.map((a) => `${a.id}:${a.updatedAt || 0}`).join("|")
  ].join("::");
  if (_mergeSuggestionsCache.has(sig)) return _mergeSuggestionsCache.get(sig);
  const res = _computeTeamMergeSuggestions(list, {
    dismissedSet: new Set(dismissedPairs.map(String)),
    lockedIdSet: new Set(doNotMergeIds.map(String)),
    includeDismissed
  });
  if (_mergeSuggestionsCache.size > 160) {
    const firstKey = _mergeSuggestionsCache.keys().next().value;
    if (firstKey !== undefined) _mergeSuggestionsCache.delete(firstKey);
  }
  _mergeSuggestionsCache.set(sig, res);
  return res;
}

function _computeTeamMergeSuggestions(athletesList, { dismissedSet, lockedIdSet, includeDismissed }) {
  const active = (athletesList || []).filter((a) => !a.profile?.archived);
  const n = active.length;
  if (n < 2) return [];
  const suggestions = [];

  // Fast O(N) token/prefix blocking index so 1.000+ athletes on the Merge Tab evaluate in <12 ms instead of 459.000 O(N^2) pairs!
  const candidatePairKeys = new Set();
  const candidatePairs = [];
  if (n <= 45) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) candidatePairs.push([i, j]);
    }
  } else {
    const buckets = new Map();
    const addBucket = (bKey, idx) => {
      let arr = buckets.get(bKey);
      if (!arr) { arr = []; buckets.set(bKey, arr); }
      arr.push(idx);
    };
    for (let i = 0; i < n; i++) {
      const a = active[i];
      const nm = normName(a.profile?.name || "");
      const toks = nm ? nm.split(" ") : [];
      if (toks[0]) {
        addBucket("f2_" + toks[0].slice(0, 2), i);
        if (toks[0].length >= 3) addBucket("t3_" + toks[0].slice(0, 3), i);
      }
      for (let t = 1; t < toks.length; t++) {
        if (toks[t].length >= 3) addBucket("t3_" + toks[t].slice(0, 3), i);
      }
      for (const al of (a.profile?.aliases || [])) {
        const alToks = normName(al).split(" ").filter(Boolean);
        for (const at of alToks) {
          if (at.length >= 3) addBucket("t3_" + at.slice(0, 3), i);
        }
      }
      const dIso = normalizeIsoDob(a.profile?.dob);
      if (dIso) addBucket("dob_" + dIso, i);
    }
    for (const idxs of buckets.values()) {
      if (idxs.length < 2 || idxs.length > 260) continue;
      for (let x = 0; x < idxs.length; x++) {
        const u = idxs[x];
        for (let y = x + 1; y < idxs.length; y++) {
          const v = idxs[y];
          const pk = u < v ? u * 100000 + v : v * 100000 + u;
          if (!candidatePairKeys.has(pk)) {
            candidatePairKeys.add(pk);
            candidatePairs.push(u < v ? [u, v] : [v, u]);
          }
        }
      }
    }
  }

  for (let p = 0; p < candidatePairs.length; p++) {
    const [i, j] = candidatePairs[p];
    {
      const a = active[i];
      const b = active[j];
      const canonicalKey = makeCanonicalMergePairKey(a.id, b.id);
      const isDismissedPair = dismissedSet.has(canonicalKey) || dismissedSet.has(`${a.id}__${b.id}`) || dismissedSet.has(`${b.id}__${a.id}`);
      const isLockedPerson = lockedIdSet.has(String(a.id)) || lockedIdSet.has(String(b.id));
      if (!includeDismissed && (isDismissedPair || isLockedPerson)) continue;

      const resAB = computeNameMatchScore(a.profile?.name, a.profile?.name, b, true);
      const resBA = computeNameMatchScore(b.profile?.name, b.profile?.name, a, true);
      const nameScore = Math.max(resAB.score, resBA.score);
      const baseReason = resAB.score >= resBA.score ? resAB.reason : resBA.reason;

      const dobCmp = compareAthleteDobs(a.profile?.dob, b.profile?.dob);
      let adjustedScore = nameScore;
      let dobStatus = dobCmp.status;
      let dobBadge = "";

      if (dobCmp.status === "exact_match") {
        if (nameScore >= 0.65) {
          adjustedScore = Math.min(1.0, Math.max(nameScore + 0.08, 0.88));
          dobBadge = `🎂 Samme fødselsdato (${dobCmp.dA})`;
        }
      } else if (dobCmp.status === "near_typo") {
        if (nameScore >= 0.78) {
          adjustedScore = Math.min(0.96, nameScore + 0.02);
          dobBadge = `📅 Tjek fødselsdato (${dobCmp.dA} vs. ${dobCmp.dB})`;
        }
      } else if (dobCmp.status === "different") {
        if (nameScore < 0.96) {
          continue;
        }
        adjustedScore = 0.79;
        dobBadge = `⚠️ Forskellig fødselsdato (${dobCmp.dA} ≠ ${dobCmp.dB})`;
      } else if (dobCmp.status === "one_missing") {
        dobBadge = `📅 Fødselsdato kun på én (${dobCmp.dA || dobCmp.dB})`;
      }

      if (adjustedScore >= 0.78) {
        const richnessA = (a.profile?.name || "").trim().length + (dobCmp.dA ? 8 : 0) + Math.min(6, (a.tests || []).length * 2);
        const richnessB = (b.profile?.name || "").trim().length + (dobCmp.dB ? 8 : 0) + Math.min(6, (b.tests || []).length * 2);
        const keep = richnessA >= richnessB ? a : b;
        const dup = keep === a ? b : a;
        suggestions.push({
          pairKey: canonicalKey,
          keepAth: keep,
          mergeAth: dup,
          score: adjustedScore,
          reason: baseReason || "Navnelighed",
          dobStatus,
          dobBadge,
          isDismissedPair,
          isLockedPerson
        });
      }
    }
  }
  suggestions.sort((x, y) => y.score - x.score);
  return suggestions;
}

export function mergeAthletesInState(state, keepId, mergeId) {
  if (!keepId || !mergeId || keepId === mergeId) return null;
  const keepAth = (state.athletes || []).find((a) => a.id === keepId);
  const mergeIdx = (state.athletes || []).findIndex((a) => a.id === mergeId);
  if (!keepAth || mergeIdx === -1) return null;
  const mergeAth = state.athletes[mergeIdx];

  state.trash = state.trash || { athletes: [], tests: [] };
  state.trash.athletes.unshift({
    trashId: uid("tr_merge"),
    deletedAt: Date.now(),
    athlete: JSON.parse(JSON.stringify(mergeAth))
  });
  state.deletedIds = state.deletedIds || { athletes: [], tests: [] };
  if (!state.deletedIds.athletes.includes(mergeId)) {
    state.deletedIds.athletes.push(mergeId);
  }

  if (!keepAth.profile.dob && mergeAth.profile?.dob) keepAth.profile.dob = mergeAth.profile.dob;
  if (!keepAth.profile.email && mergeAth.profile?.email) keepAth.profile.email = mergeAth.profile.email;
  if (!keepAth.profile.category && mergeAth.profile?.category) keepAth.profile.category = mergeAth.profile.category;
  if (!keepAth.profile.consentAccepted && mergeAth.profile?.consentAccepted) {
    keepAth.profile.consentAccepted = true;
    keepAth.profile.consentAcceptedAt = mergeAth.profile.consentAcceptedAt || Date.now();
  }

  const tagSet = new Set([...(keepAth.profile.tags || []), ...(mergeAth.profile?.tags || [])]);
  keepAth.profile.tags = Array.from(tagSet).filter(Boolean);
  keepAth.profile.groupTag = keepAth.profile.tags.join(", ");

  keepAth.profile.aliases = Array.isArray(keepAth.profile.aliases) ? keepAth.profile.aliases : [];
  const candidateAliases = [mergeAth.profile?.name, ...(mergeAth.profile?.aliases || [])].filter(Boolean);
  for (const al of candidateAliases) {
    if (normName(al) !== normName(keepAth.profile.name) && !keepAth.profile.aliases.some((x) => normName(x) === normName(al))) {
      keepAth.profile.aliases.push(al);
    }
  }

  keepAth.profile.externalIds = keepAth.profile.externalIds || {};
  for (const [sysKey, extVal] of Object.entries(mergeAth.profile?.externalIds || {})) {
    const arrA = Array.isArray(keepAth.profile.externalIds[sysKey])
      ? keepAth.profile.externalIds[sysKey]
      : (keepAth.profile.externalIds[sysKey] ? [keepAth.profile.externalIds[sysKey]] : []);
    const arrB = Array.isArray(extVal) ? extVal : (extVal ? [extVal] : []);
    keepAth.profile.externalIds[sysKey] = Array.from(new Set([...arrA, ...arrB]));
  }

  keepAth.tests = keepAth.tests || [];
  for (const srcTest of mergeAth.tests || []) {
    const srcLbl = (srcTest.roundLabel || srcTest.name || "").trim().toLowerCase();
    const matchTarget = keepAth.tests.find((kt) => {
      const ktLbl = (kt.roundLabel || kt.name || "").trim().toLowerCase();
      if (srcLbl && ktLbl && srcLbl === ktLbl) return true;
      if (srcTest.date && kt.date && srcTest.date === kt.date) return true;
      return false;
    });

    if (!matchTarget) {
      keepAth.tests.push(JSON.parse(JSON.stringify(srcTest)));
    } else {
      if ((!matchTarget.weightKg || Number(matchTarget.weightKg) <= 0) && srcTest.weightKg) matchTarget.weightKg = srcTest.weightKg;
      if ((!matchTarget.heightCm || Number(matchTarget.heightCm) <= 0) && srcTest.heightCm) matchTarget.heightCm = srcTest.heightCm;
      if (!matchTarget.comment && srcTest.comment) matchTarget.comment = srcTest.comment;

      matchTarget.activeModules = Array.from(new Set([...(matchTarget.activeModules || []), ...(srcTest.activeModules || [])]));
      matchTarget.jumpReachVariants = Array.from(new Set([...(matchTarget.jumpReachVariants || []), ...(srcTest.jumpReachVariants || [])]));
      matchTarget.moduleEquipment = { ...(srcTest.moduleEquipment || {}), ...(matchTarget.moduleEquipment || {}) };

      matchTarget.scalarTrials = matchTarget.scalarTrials || {};
      for (const [fk, arr] of Object.entries(srcTest.scalarTrials || {})) {
        const existingArr = matchTarget.scalarTrials[fk] || [];
        const hasExistingValid = existingArr.some((v) => v !== "" && v !== null && Number(v) > 0);
        if (!hasExistingValid && Array.isArray(arr) && arr.length) {
          matchTarget.scalarTrials[fk] = [...arr];
        }
      }

      matchTarget.coupledTrials = matchTarget.coupledTrials || {};
      for (const [mid, runs] of Object.entries(srcTest.coupledTrials || {})) {
        if (!matchTarget.coupledTrials[mid]?.length && Array.isArray(runs) && runs.length) {
          matchTarget.coupledTrials[mid] = JSON.parse(JSON.stringify(runs));
        }
      }

      matchTarget.trialsByModule = matchTarget.trialsByModule || {};
      for (const [mid, modObj] of Object.entries(srcTest.trialsByModule || {})) {
        if (!matchTarget.trialsByModule[mid]?.trials?.length && modObj?.trials?.length) {
          matchTarget.trialsByModule[mid] = JSON.parse(JSON.stringify(modObj));
        }
      }

      matchTarget.metrics = matchTarget.metrics || {};
      for (const [mk, mv] of Object.entries(srcTest.metrics || {})) {
        if ((matchTarget.metrics[mk] === undefined || matchTarget.metrics[mk] === null || matchTarget.metrics[mk] === "") && mv !== undefined && mv !== null) {
          matchTarget.metrics[mk] = mv;
        }
      }

      matchTarget.updatedAt = Date.now();
      recomputeTestSessionMetrics(targetTestSafe(matchTarget), state.labSettings);
    }
  }

  keepAth.tests.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  keepAth.updatedAt = Date.now();

  state.athletes.splice(mergeIdx, 1);
  if (state.activeAthleteId === mergeId) {
    state.activeAthleteId = keepAth.id;
    state.activeTestId = keepAth.tests[keepAth.tests.length - 1]?.id || null;
  }

  return keepAth;
}

function targetTestSafe(t) { return t; }

// ==================== MULTI-FILE .ACP / .ACP2 TEAM BATCH PARSER ====================
const ACP_KIND_META = {
  imtp: { title: "IMTP — Isometrisk Mid-Thigh Pull (.acp)", moduleId: "imtp" },
  cmj: { title: "CMJ — Kraftplatform (.acp)", moduleId: "cmj_force" },
  abalakov: { title: "Abalakov / CMJ m. arme — Kraftplatform (.acp)", moduleId: "abalakov_force" },
  sj: { title: "Squat Jump (SJ) — Kraftplatform (.acp)", moduleId: "sj_force" },
  dj: { title: "Drop Jump (DJ) — Kraftplatform (.acp)", moduleId: "dj_force" }
};

export function isAcpFileList(fileList) {
  const arr = Array.from(fileList || []);
  return arr.some((f) => /\.(acp|acp2)$/i.test(f?.name || ""));
}

// Rekursiv udpakning når brugeren trækker en hel mappe (eller undermapper) ind i dropzonen
export async function extractDroppedFilesFromDataTransfer(dataTransfer) {
  if (!dataTransfer) return [];
  const directFiles = Array.from(dataTransfer.files || []);
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((it) => (typeof it.webkitGetAsEntry === "function" ? it.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (!entries.length || !entries.some((en) => en.isDirectory)) {
    return directFiles;
  }

  const collected = [];
  const readEntry = (entry) =>
    new Promise((resolve) => {
      if (entry.isFile) {
        entry.file(
          (file) => {
            collected.push(file);
            resolve();
          },
          () => resolve()
        );
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readAllBatches = () => {
          reader.readEntries(
            async (batch) => {
              if (!batch || !batch.length) {
                resolve();
                return;
              }
              for (const child of batch) {
                await readEntry(child);
              }
              readAllBatches();
            },
            () => resolve()
          );
        };
        readAllBatches();
      } else {
        resolve();
      }
    });

  for (const en of entries) {
    await readEntry(en);
  }
  return collected.length ? collected : directFiles;
}

export async function parseTeamAcpBatchFiles(fileList, { state, team, existingParsed = null } = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) throw new Error("Ingen filer valgt.");

  const acp2Map = new Map();
  const acpFiles = [];
  for (const f of files) {
    const nm = String(f.name || "");
    if (/\.acp2$/i.test(nm)) {
      acp2Map.set(nm.replace(/\.acp2$/i, ".acp").toLowerCase(), await f.text());
    } else if (/\.(acp|txt|tsv)$/i.test(nm)) {
      acpFiles.push(f);
    }
  }

  if (!acpFiles.length && acp2Map.size > 0) {
    throw new Error("Du valgte kun .acp2-opsummeringsfiler. Vælg også selve .acp-rådatafilerne (du kan markere både .acp og .acp2 på én gang).");
  }
  if (!acpFiles.length) {
    throw new Error("Ingen gyldige .acp-filer fundet i udvalget.");
  }

  const seedRecords = (existingParsed?.isAcpBatchFormat && Array.isArray(existingParsed._allRawRecords))
    ? [...existingParsed._allRawRecords]
    : [];
  const seenFileNames = new Set(seedRecords.map((r) => String(r.fileName || "").toLowerCase()).filter(Boolean));

  const allRawRecords = [...seedRecords];
  const parseErrors = [...(existingParsed?.parseErrors || [])];
  let orderCounter = allRawRecords.length + 1;

  for (const f of acpFiles) {
    const fnKey = f.name.toLowerCase();
    if (seenFileNames.has(fnKey)) continue;
    try {
      const rawTxt = await f.text();
      const acp2Txt = acp2Map.get(fnKey) || "";
      const parsed = parseAcpFileText(rawTxt, f.name, acp2Txt);

      let kind = parsed.kind || "cmj";
      let targetModId = ACP_KIND_META[kind]?.moduleId || "cmj_force";
      const vCheck = validateAcpForTargetModule(parsed, targetModId);
      if (!vCheck.ok && vCheck.suggestedModuleId) {
        targetModId = vCheck.suggestedModuleId;
        kind = vCheck.detectedKind || kind;
      }

      const meta = ACP_KIND_META[kind] || ACP_KIND_META.cmj;
      const actTitle = meta.title;
      const { rawName, cleanName } = extractCleanAthleteNameFromAcp(parsed.athleteRaw, f.name);
      const isoDate = parsed.isoDate || new Date().toISOString().slice(0, 10);

      const rowsEncoded = encodeCompactSeries(parsed.series, 800);
      const analysis = analyzeForceTrial(
        {
          kind,
          bodyMassKg: parsed.bodyMassKg || 65,
          acp2Summary: parsed.acp2Summary,
          series: parsed.series
        },
        {
          bodyMassKg: parsed.bodyMassKg || 65,
          heightMode: "flight",
          moduleId: meta.moduleId
        }
      );

      const m = analysis?.metrics || {};
      let jumpHeight = null;
      let forcePeakN = null;
      let contactTime = null;
      let rsi = null;

      if (kind === "imtp") {
        forcePeakN = m.imtp_max_force_n ?? null;
      } else if (kind === "dj") {
        jumpHeight = m.dj_height ?? null;
        contactTime = m.dj_contact_time ?? null;
        rsi = m.dj_rsi ?? null;
      } else if (kind === "sj") {
        jumpHeight = m.sj_fp_height ?? null;
      } else if (kind === "abalakov") {
        jumpHeight = m.abalakov_fp_height ?? null;
      } else {
        jumpHeight = m.cmj_fp_height ?? null;
      }

      let epochMs = Date.parse(`${isoDate}T${parsed.timeShort ? parsed.timeShort + ":00" : "12:00:00"}`);
      if (!Number.isFinite(epochMs)) epochMs = orderCounter;

      seenFileNames.add(fnKey);
      allRawRecords.push({
        rowOrder: orderCounter++,
        extId: "",
        rawName,
        baseCleanName: cleanName,
        actTitle,
        defaultTargetModuleId: meta.moduleId,
        isoDate,
        timeShort: parsed.timeShort || "",
        epochMs,
        fileName: f.name,
        bodyMassKg: parsed.bodyMassKg || null,
        forcePeakN,
        jumpHeight,
        contactTime,
        flightTime: null,
        rsi,
        totalTimeSec: null,
        rawExtraSplits: [],
        namedSplits: null,
        acpPayload: {
          fileName: f.name,
          kind,
          bodyMassKg: parsed.bodyMassKg || null,
          acp2Summary: parsed.acp2Summary || null,
          rowsEncoded
        }
      });
    } catch (err) {
      parseErrors.push(`${f.name}: ${err.message}`);
    }
  }

  if (!allRawRecords.length) {
    throw new Error(parseErrors.length ? `Kunne ikke læse .acp-filerne (${parseErrors[0]})` : "Ingen gyldige målinger fundet i .acp-filerne.");
  }

  const datesCountMap = new Map();
  for (const rec of allRawRecords) {
    if (!datesCountMap.has(rec.isoDate)) {
      datesCountMap.set(rec.isoDate, {
        isoDate: rec.isoDate,
        rawLabel: rec.isoDate,
        rowCount: 0,
        suggestedRoundLabel: isoDateToShortDanishRoundLabel(rec.isoDate)
      });
    }
    datesCountMap.get(rec.isoDate).rowCount++;
  }
  const availableDates = Array.from(datesCountMap.values()).sort((a, b) => b.isoDate.localeCompare(a.isoDate));
  let defaultSelectedDates = availableDates.map((d) => d.isoDate);
  if (availableDates.length > 1) {
    const newestMs = Date.parse(availableDates[0].isoDate);
    const oldestMs = Date.parse(availableDates[availableDates.length - 1].isoDate);
    if (Number.isFinite(newestMs) && Number.isFinite(oldestMs) && Math.abs(newestMs - oldestMs) > 14 * 86400000) {
      defaultSelectedDates = [availableDates[0].isoDate];
    }
  }

  const activities = [];
  const seenAct = new Set();
  for (const rec of allRawRecords) {
    if (seenAct.has(rec.actTitle)) continue;
    seenAct.add(rec.actTitle);
    activities.push({
      activityTitle: rec.actTitle,
      targetModuleId: rec.defaultTargetModuleId || "cmj_force",
      maxSplits: 0,
      trialCount: 0
    });
  }

  const uniqueBaseNames = Array.from(new Set(allRawRecords.map((r) => r.baseCleanName)));
  const alphaHits = uniqueBaseNames.filter((n) => /^([A-Za-z]|[Zz]{2,12})\s+.+$/.test(n)).length;
  const detectedAlphaOrderPrefix = uniqueBaseNames.length >= 4 && alphaHits / uniqueBaseNames.length >= 0.55;

  const parsedObj = {
    sourceFormat: "acp",
    isAcpBatchFormat: true,
    isSpeedlightFormat: false,
    isEzeJumpFormat: false,
    fileCount: allRawRecords.length,
    acp2MatchedCount: allRawRecords.filter((r) => Boolean(r.acpPayload?.acp2Summary)).length,
    parseErrors,
    detectedSharedPrefix: "",
    detectedAlphaOrderPrefix,
    stripAlphaPrefixEnabled: detectedAlphaOrderPrefix,
    detectedSquadName: "",
    availableDates,
    selectedDates: defaultSelectedDates,
    multiRoundPerDateMode: false,
    detectedIsoDate: availableDates[0]?.isoDate || new Date().toISOString().slice(0, 10),
    equipmentSuggestion: "AccuPower Kraftplatform",
    activities,
    _allRawRecords: allRawRecords,
    athletes: []
  };

  rebuildFilteredImportView(parsedObj, { state, team, rematchNames: true });
  return parsedObj;
}
