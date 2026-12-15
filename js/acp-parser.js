// js/acp-parser.js — Biomekanisk AccuPower (.acp / .acp2) 200 Hz Parser & Kurveanalyse med visuelle streger (IMTP, CMJ, Abalakov, Squat Jump & Drop Jump)
const G = 9.81;

function num(v, fallback = 0) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(String(v).replace(",", ".").trim());
  return Number.isFinite(n) ? n : fallback;
}

export function parseAcp2Summary(rawText) {
  const lines = String(rawText || "").split(/\r?\n/).map((l) => l.trim());
  const sumIdx = lines.findIndex((l) => /^Summary Data/i.test(l));
  if (sumIdx === -1 || sumIdx + 3 >= lines.length) return null;
  const headers = lines[sumIdx + 1].split("\t").map((s) => s.trim());
  const values = lines[sumIdx + 3].split("\t").map((s) => s.trim());
  const out = {};
  headers.forEach((h, i) => {
    if (!h) return;
    const rawVal = (values[i] || "").split(",")[0];
    const v = num(rawVal, null);
    if (v !== null) out[h] = v;
  });
  return out;
}

export function decodeCompactSeries(encodedRows) {
  if (!Array.isArray(encodedRows)) return [];
  return encodedRows.map((row) => {
    if (typeof row === "string") {
      const p = row.split("|");
      return {
        t: Number(p[0]) || 0,
        fz: Number(p[1]) || 0,
        rawFz: Number(p[2] ?? p[1]) || 0,
        vel: Number(p[3]) || 0,
        pwr: Number(p[4]) || 0
      };
    }
    return row;
  });
}

export function encodeCompactSeries(series, maxPoints = 800) {
  if (!Array.isArray(series) || !series.length) return [];
  const stride = series.length > maxPoints ? Math.ceil(series.length / maxPoints) : 1;
  const out = [];
  for (let i = 0; i < series.length; i += stride) {
    const pt = series[i];
    out.push(
      `${(+pt.t).toFixed(3)}|${(+pt.fz).toFixed(1)}|${(+(pt.rawFz ?? pt.fz)).toFixed(1)}|${(+pt.vel).toFixed(4)}|${(+pt.pwr).toFixed(1)}`
    );
  }
  return out;
}

export function detectAcpKind(headerLine, fileName = "") {
  const s = `${headerLine} ${fileName}`.toLowerCase();
  if (s.includes("drop jump") || /\bdj\b/.test(s)) return "dj";
  if (s.includes("squat jump") || /\bsj\b/.test(s)) return "sj";
  if (s.includes("abalakov") || s.includes("arm")) return "abalakov";
  if (s.includes("countermovement") || /\bcmj\b/.test(s)) return "cmj";
  if (s.includes("forces only") || s.includes("imtp") || s.includes("isometric")) return "imtp";
  return "cmj";
}

export function parseAcpFileText(rawText, fileName = "", acp2Text = "") {
  const lines = String(rawText || "").split(/\r?\n/);
  if (lines.length < 10) throw new Error("Ugyldig eller tom .acp-fil.");

  const nonEmptyTop = lines.slice(0, 22).map((l) => l.trim()).filter(Boolean);
  const kindHeader = nonEmptyTop[0] || "";
  const athleteRaw = nonEmptyTop[1] || "";
  const dateTimeRaw = nonEmptyTop.find((l) => /\d{2}-\d{2}-\d{4}/.test(l)) || nonEmptyTop[2] || "";

  let sampleRate = 200;
  const rateLine = nonEmptyTop.find((l) => /(\d+)\s*@\s*(\d+)/.test(l)) || "";
  const rateMatch = rateLine.match(/(\d+)\s*@\s*(\d+)/);
  if (rateMatch) sampleRate = Number(rateMatch[2]) || 200;

  let bodyMassKg = null;
  for (const l of nonEmptyTop) {
    if (l.toLowerCase().includes("body and load")) {
      const bw = num(l.split(/\s+/)[0], null);
      if (bw && bw > 15 && bw < 250) bodyMassKg = +bw.toFixed(2);
    }
  }

  const hdrIdx = lines.findIndex((l) => /^Time\s*\(s\)/i.test(l.trim()));
  if (hdrIdx === -1) throw new Error("Kunne ikke finde kolonneoverskriften 'Time (s)' i .acp-filen.");

  const cols = lines[hdrIdx].split("\t").map((c) => c.trim().toLowerCase());
  const idxTime = cols.findIndex((c) => c.startsWith("time"));
  const idxRawFz = cols.findIndex((c) => c.startsWith("raw fz"));
  const idxFiltFz = cols.findIndex((c) => c.startsWith("filt fz"));
  const idxVel = cols.findIndex((c) => c.includes("vel"));
  const idxPwr = cols.findIndex((c) => c.startsWith("power"));

  const series = [];
  for (let i = hdrIdx + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 4) continue;
    const t = num(parts[idxTime], null);
    if (t === null) continue;
    const rawFz = idxRawFz >= 0 ? num(parts[idxRawFz], 0) : 0;
    const fz = idxFiltFz >= 0 ? num(parts[idxFiltFz], rawFz) : rawFz;
    const vel = idxVel >= 0 ? num(parts[idxVel], 0) : 0;
    const pwr = idxPwr >= 0 ? num(parts[idxPwr], 0) : 0;
    series.push({ t, fz, rawFz, vel, pwr });
  }
  if (series.length < 20) throw new Error("For få målepunkter i .acp-filen.");

  let isoDate = "";
  let timeShort = "";
  const dtSrc = `${dateTimeRaw} ${fileName}`;
  const dm = dtSrc.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (dm) {
    const a = parseInt(dm[1], 10);
    const b = parseInt(dm[2], 10);
    const yyyy = dm[3];
    let mm = a, dd = b;
    if (a > 12 && b <= 12) {
      dd = a;
      mm = b;
    } else if (b > 12 && a <= 12) {
      mm = a;
      dd = b;
    }
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      isoDate = `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    }
  } else {
    const isoM = dtSrc.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (isoM) isoDate = `${isoM[1]}-${isoM[2]}-${isoM[3]}`;
  }
  const tmMatch = dtSrc.match(/\b(\d{2})[:-](\d{2})[:-](\d{2})\b/);
  if (tmMatch) timeShort = `${tmMatch[1]}:${tmMatch[2]}`;

  const kind = detectAcpKind(kindHeader, fileName);
  const acp2Summary = acp2Text ? parseAcp2Summary(acp2Text) : null;

  return {
    fileName,
    kind,
    kindHeader,
    athleteRaw,
    dateTimeRaw,
    isoDate,
    timeShort,
    sampleRate,
    bodyMassKg,
    acp2Summary,
    series
  };
}

function interpForceAtTime(series, targetT) {
  if (!series.length) return 0;
  if (targetT <= series[0].t) return series[0].fz;
  if (targetT >= series[series.length - 1].t) return series[series.length - 1].fz;
  for (let i = 1; i < series.length; i++) {
    if (series[i].t >= targetT) {
      const p0 = series[i - 1];
      const p1 = series[i];
      const span = p1.t - p0.t || 0.005;
      const alpha = (targetT - p0.t) / span;
      return p0.fz + alpha * (p1.fz - p0.fz);
    }
  }
  return series[series.length - 1].fz;
}

export function analyzeImtpSeries(series, {
  bodyMassKg = 60,
  customOnsetSec = null,
  addBodyWeight = false,
  acp2Summary = null
} = {}) {
  if (!series || series.length < 20) return null;
  const bwN = (Number(bodyMassKg) || 0) * G;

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

  let onsetSec = typeof customOnsetSec === "number" && Number.isFinite(customOnsetSec) ? customOnsetSec : null;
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

  let peakPt = series[0];
  for (const pt of series) {
    if (pt.fz > peakPt.fz) peakPt = pt;
  }

  const offsetN = addBodyWeight ? bwN : 0;
  const rawPeakMeasured = acp2Summary?.["Max Force"] && !addBodyWeight
    ? acp2Summary["Max Force"]
    : peakPt.fz;

  const maxForceN = +(rawPeakMeasured + offsetN).toFixed(1);
  const maxForceKg = +(maxForceN / G).toFixed(1);
  const relForceKgPerBw = bodyMassKg > 0 ? +(maxForceKg / bodyMassKg).toFixed(2) : null;

  const f0 = interpForceAtTime(series, onsetSec);
  const f100 = interpForceAtTime(series, onsetSec + 0.100);
  const f250 = interpForceAtTime(series, onsetSec + 0.250);

  const rfd100 = Math.round(Math.max(0, (f100 - f0) / 0.100));
  const rfd250 = Math.round(Math.max(0, (f250 - f0) / 0.250));

  const calcNetImpulse = (durSec) => {
    const tStart = onsetSec;
    const steps = Math.max(20, Math.round(durSec * 400));
    const dt = durSec / steps;
    let area = 0;
    let prevF = Math.max(0, interpForceAtTime(series, tStart) - f0);
    for (let i = 1; i <= steps; i++) {
      const curF = Math.max(0, interpForceAtTime(series, tStart + i * dt) - f0);
      area += 0.5 * (prevF + curF) * dt;
      prevF = curF;
    }
    return +area.toFixed(1);
  };
  const imp100 = calcNetImpulse(0.100);
  const imp200 = calcNetImpulse(0.200);
  const imp250 = calcNetImpulse(0.250);

  // Detektér evt. nedadgående bevægelse (countermovement / vægtaflastnings-dyk under hvile-baseline lige før t0)
  let prePullDipN = 0;
  let prePullDipSec = null;
  if (onsetSec > 0.08) {
    const preWin = series.filter((p) => p.t >= Math.max(0.03, onsetSec - 0.50) && p.t <= onsetSec + 0.01);
    if (preWin.length >= 3) {
      let minPt = preWin[0];
      for (const p of preWin) {
        if (p.fz < minPt.fz) minPt = p;
      }
      const beforeMin = series.filter((p) => p.t >= Math.max(0, minPt.t - 0.35) && p.t <= Math.max(0.02, minPt.t - 0.08));
      const localBaseN = beforeMin.length >= 3
        ? beforeMin.reduce((acc, p) => acc + p.fz, 0) / beforeMin.length
        : baselineN;
      const dipFromBase = baselineN - minPt.fz;
      const dipFromLocal = localBaseN - minPt.fz;
      const effDip = Math.max(dipFromBase, dipFromLocal);
      if (effDip > 0) {
        prePullDipN = +effDip.toFixed(1);
        prePullDipSec = +minPt.t.toFixed(3);
      }
    }
  }

  // Mål reel ro / oscillation i forspændingen FØR et evt. dyk / træk-start (fanger når udøveren står og pumper/vipper før trækket!)
  const refBwN = bwN > 250 ? bwN : 60 * G;
  const prePullDipPctBw = prePullDipN > 0 ? +((prePullDipN / refBwN) * 100).toFixed(1) : 0;
  let preBaselineSdN = +sdN.toFixed(1);
  let preBaselineRangeN = 0;
  if (onsetSec >= 0.16) {
    const quietEndSec = (prePullDipSec !== null && prePullDipN >= 25)
      ? Math.max(0.10, prePullDipSec - 0.06)
      : Math.max(0.10, onsetSec - 0.05);
    const quietPts = series.filter((p) => p.t >= 0.01 && p.t <= quietEndSec);
    if (quietPts.length >= 8) {
      let qSum = 0;
      let qMin = Infinity;
      let qMax = -Infinity;
      for (const p of quietPts) {
        qSum += p.fz;
        if (p.fz < qMin) qMin = p.fz;
        if (p.fz > qMax) qMax = p.fz;
      }
      const qMean = qSum / quietPts.length;
      let qVar = 0;
      for (const p of quietPts) qVar += (p.fz - qMean) ** 2;
      preBaselineSdN = +Math.sqrt(qVar / quietPts.length).toFixed(1);
      preBaselineRangeN = +Math.max(0, qMax - qMin).toFixed(1);
    }
  }

  return {
    kind: "imtp",
    markers: {
      baselineN: +baselineN.toFixed(1),
      baselineSdN: +sdN.toFixed(1),
      preBaselineSdN,
      preBaselineRangeN,
      prePullDipN,
      prePullDipPctBw,
      prePullDipSec,
      onsetSec: +onsetSec.toFixed(3),
      t100Sec: +(onsetSec + 0.100).toFixed(3),
      t200Sec: +(onsetSec + 0.200).toFixed(3),
      t250Sec: +(onsetSec + 0.250).toFixed(3),
      f0: +(f0 + offsetN).toFixed(1),
      f100: +(f100 + offsetN).toFixed(1),
      f250: +(f250 + offsetN).toFixed(1),
      peakSec: +peakPt.t.toFixed(3),
      peakForcePlotN: +(peakPt.fz + offsetN).toFixed(1),
      offsetN: +offsetN.toFixed(1)
    },
    metrics: {
      imtp_max_force_n: maxForceN,
      imtp_max_force_kg: maxForceKg,
      imtp_rel_strength: relForceKgPerBw,
      imtp_rfd_100: rfd100,
      imtp_rfd_250: rfd250,
      imtp_imp_100: imp100,
      imtp_imp_200: imp200,
      imtp_imp_250: imp250
    }
  };
}

function findValidJumpFlightWindow(series, {
  flightThresh = 22,
  minFlightSec = 0.12,
  maxFlightSec = 0.95
} = {}) {
  if (!Array.isArray(series) || series.length < 30) return null;
  const n = series.length;
  const candidates = [];
  let curStart = -1;

  for (let i = 0; i < n; i++) {
    if (series[i].fz < flightThresh) {
      if (curStart === -1) curStart = i;
    } else if (curStart !== -1) {
      // Only push windows that actually CLOSED before the recording ended (athlete re-landed on plate!)
      candidates.push([curStart, i - 1]);
      curStart = -1;
    }
  }

  let best = null;
  let bestDur = -1;
  for (const [sIdx, eIdx] of candidates) {
    const landIdx = Math.min(n - 1, eIdx + 1);
    const dur = series[landIdx].t - series[sIdx].t;
    if (dur < minFlightSec || dur > maxFlightSec) continue;

    // Require genuine push-off force (> 250 N) within ~0.8 s prior to takeoff
    const preLo = Math.max(0, sIdx - 160);
    let prePeak = 0;
    for (let k = preLo; k < sIdx; k++) {
      if (series[k].fz > prePeak) prePeak = series[k].fz;
    }
    if (prePeak < 250) continue;

    // Require genuine landing impact (> 250 N) within ~0.25 s after landing
    const postHi = Math.min(n, landIdx + 40);
    let postPeak = 0;
    for (let k = landIdx; k < postHi; k++) {
      if (series[k].fz > postPeak) postPeak = series[k].fz;
    }
    if (postPeak < 250) continue;

    if (dur > bestDur) {
      bestDur = dur;
      best = { toIdx: sIdx, landIdx };
    }
  }
  return best;
}

// Finder KUN en efter-landings hvilevægt, hvis udøveren faktisk står helt stille i et fladt plateau (>= 0,45 s med SD <= 18 N og spænd <= 65 N) FØR vedkommende træder af pladen!
function findStablePostLandingPlateauBw(series, landIdx) {
  if (!Array.isArray(series) || landIdx < 0 || landIdx >= series.length - 25) return null;
  const tLand = series[landIdx].t;
  const dtEst = series.length >= 3 ? Math.max(0.001, (series[series.length - 1].t - series[0].t) / (series.length - 1)) : 0.005;
  const winLen = Math.max(18, Math.round(0.45 / dtEst));
  const startIdx = series.findIndex((pt, idx) => idx > landIdx && pt.t >= tLand + 0.45);
  if (startIdx === -1 || startIdx + winLen > series.length) return null;

  let bestMean = null;
  let bestSd = Infinity;
  const step = Math.max(2, Math.floor(winLen / 5));

  for (let s = startIdx; s + winLen <= series.length; s += step) {
    if (series[s].t > tLand + 3.2) break;
    let sum = 0;
    let minF = Infinity;
    let maxF = -Infinity;
    let aborted = false;
    for (let k = s; k < s + winLen; k++) {
      const f = series[k].fz;
      if (f < 280) { aborted = true; break; }
      sum += f;
      if (f < minF) minF = f;
      if (f > maxF) maxF = f;
    }
    if (aborted) continue;
    const rng = maxF - minF;
    if (rng > 65) continue;
    const mean = sum / winLen;
    let vSum = 0;
    for (let k = s; k < s + winLen; k++) vSum += (series[k].fz - mean) ** 2;
    const sd = Math.sqrt(vSum / winLen);
    if (sd <= 18 && sd < bestSd) {
      bestSd = sd;
      bestMean = +mean.toFixed(1);
    }
  }
  return bestMean;
}

// Finder den tomme kraftplades nul-niveau (i tilfælde af 5–35 N nul-offset drift i .acp-filen)
function estimateUnloadedPlateOffsetN(series) {
  if (!Array.isArray(series) || series.length < 20) return 0;
  let minRoll = Infinity;
  for (let i = 0; i <= series.length - 12; i += 3) {
    let s = 0;
    for (let k = 0; k < 12; k++) s += series[i + k].fz;
    const m = s / 12;
    if (m < minRoll) minRoll = m;
  }
  if (!Number.isFinite(minRoll) || Math.abs(minRoll) > 65) return 0;
  return +minRoll.toFixed(2);
}

// Adaptiv detektion af udøverens ÆGTE stille kropsvægts-plateau i starten af kurven:
// Stopper øjeblikkeligt lige før en nedadgående vægtaflastning (så de første 80 samples ALDRIG kommer til at sluge starten af dykket, når hoppet starter omkring 0,6–0,8 s!)
function measureAdaptiveQuietBaseline(series, { unloadedZeroN = 0, maxSearchIdx = null } = {}) {
  const n = series.length;
  const capIdx = Math.max(12, Math.min(n - 1, maxSearchIdx ?? Math.floor(n * 0.45)));
  const dtEst = n >= 3 ? Math.max(0.001, (series[n - 1].t - series[0].t) / (n - 1)) : 0.005;

  // Start med et kort ankervindue (~0,22 s, maks. 35 samples), hvor vi finder median og støjniveau (MAD -> SD)
  const seedLen = Math.max(10, Math.min(35, Math.round(0.22 / dtEst), Math.floor(capIdx * 0.6)));
  const seedForces = [];
  for (let i = 0; i < seedLen; i++) seedForces.push(series[i].fz - unloadedZeroN);
  const sortedSeed = [...seedForces].sort((a, b) => a - b);
  const seedMed = sortedSeed[Math.floor(sortedSeed.length / 2)] ?? 600;
  const absDevs = seedForces.map((v) => Math.abs(v - seedMed)).sort((a, b) => a - b);
  const mad = absDevs[Math.floor(absDevs.length / 2)] || 1.5;
  const robustSeedSd = Math.max(2.0, mad * 1.4826);

  // Udvid hvilevinduet fremad KUN så længe kraften stadig ligger fladt omkring anker-medianen (stopper straks når kurven bøjer ned i countermovement!)
  const stayTolN = Math.min(32, Math.max(12, 3.8 * robustSeedSd));
  let quietEndIdx = seedLen - 1;
  while (quietEndIdx + 1 < capIdx) {
    const fNext = series[quietEndIdx + 1].fz - unloadedZeroN;
    const fLook = series[Math.min(capIdx, quietEndIdx + 4)].fz - unloadedZeroN;
    if (Math.abs(fNext - seedMed) <= stayTolN && Math.abs(fLook - seedMed) <= stayTolN * 1.15) {
      quietEndIdx++;
    } else {
      break;
    }
  }

  // Skær de sidste ~30 ms (ca. 3–6 samples) før bruddet fra selve BW-gennemsnittet, så den allerførste mikrobøjning ikke trækker BW ned eller blæser SD op!
  const safeCount = Math.max(8, quietEndIdx + 1 - Math.min(6, Math.floor((quietEndIdx + 1) * 0.15)));
  let sum = 0;
  let qMin = Infinity;
  let qMax = -Infinity;
  for (let i = 0; i < safeCount; i++) {
    const f = series[i].fz - unloadedZeroN;
    sum += f;
    if (f < qMin) qMin = f;
    if (f > qMax) qMax = f;
  }
  const bwNetN = sum / safeCount;
  let vSum = 0;
  for (let i = 0; i < safeCount; i++) {
    const f = series[i].fz - unloadedZeroN;
    vSum += (f - bwNetN) ** 2;
  }
  const bwSd = Math.sqrt(vSum / safeCount);
  const quietDurSec = Math.max(0, +(series[safeCount - 1].t - series[0].t).toFixed(2));

  return {
    bwNetN: +bwNetN.toFixed(2),
    bwPlotN: +(bwNetN + unloadedZeroN).toFixed(1),
    bwSd: +bwSd.toFixed(2),
    quietRangeN: +Math.max(0, qMax - qMin).toFixed(1),
    quietEndIdx: safeCount - 1,
    quietDurSec
  };
}

// Integrerer hastighed og power KUN fra bevægelsesstart (onsetIdx, hvor v(t0) = 0 m/s!) frem til Take-off,
// med nul-offset korrigeret kraft (fz - unloadedZeroN) og udøverens præcise hvilevægt (bwNetN).
function buildCalibratedJumpKinematics(series, {
  bwNetN,
  unloadedZeroN = 0,
  bwSd,
  massKg,
  onsetIdx = 0,
  toIdx,
  landIdx
}) {
  const n = series.length;
  const intVel = new Array(n).fill(0);
  const intPwr = new Array(n).fill(0);
  const effMassKg = bwNetN > 200 ? bwNetN / G : Math.max(25, Number(massKg) || 60);
  const startI = Math.max(0, Math.min(toIdx, onsetIdx));

  // Før t0 står udøveren i ro: v = 0 m/s, P = 0 W (eliminerer 100 % enhver numerisk drift i ventetiden før hoppet!)
  let v = 0;
  for (let i = startI + 1; i < n; i++) {
    const dt = Math.max(0, series[i].t - series[i - 1].t);
    if (i > toIdx && i < landIdx) {
      v -= G * dt;
      intVel[i] = v;
      intPwr[i] = 0;
    } else {
      const fCur = Math.max(0, series[i].fz - unloadedZeroN);
      const fPrev = Math.max(0, series[i - 1].fz - unloadedZeroN);
      if (i > landIdx && fCur < 25) {
        v = 0;
        intVel[i] = 0;
        intPwr[i] = 0;
      } else {
        const fMid = (fCur + fPrev) * 0.5;
        const a = (fMid - bwNetN) / effMassKg;
        v += a * dt;
        intVel[i] = v;
        intPwr[i] = fCur * v;
      }
    }
  }

  // Ægte afsætshastighed ved Take-off (Fz -> 0) giver h_impuls = v_takeoff^2 / (2g)
  const vTakeoff = Math.max(0, intVel[toIdx] || 0);
  const hTakeoffImpulseCm = +(((vTakeoff ** 2) / (2 * G)) * 100).toFixed(1);

  const hasNativeVel = series.slice(0, toIdx).some((p) => Math.abs(p.vel) > 0.05);
  let nativeHasDrift = false;
  if (hasNativeVel) {
    const natVTo = series[toIdx]?.vel ?? 0;
    if (bwSd < 28 && Math.abs(natVTo - vTakeoff) > 0.14) {
      nativeHasDrift = true;
    }
    const preOnsetDrift = startI > 10
      ? Math.max(...series.slice(0, startI).map((p) => Math.abs(p.vel)))
      : 0;
    if (preOnsetDrift > 0.10) nativeHasDrift = true;
    const postStandPts = series.slice(landIdx + 10).filter((p) => p.fz > 300 && Math.abs((p.fz - unloadedZeroN) - bwNetN) < 40);
    if (postStandPts.length >= 15) {
      const avgPostNatPwr = postStandPts.reduce((s, p) => s + Math.abs(p.pwr), 0) / postStandPts.length;
      if (avgPostNatPwr > 180) nativeHasDrift = true;
    }
  }

  const useNative = hasNativeVel && !nativeHasDrift;
  const velArr = useNative ? series.map((p) => p.vel) : intVel;
  const pwrArr = useNative
    ? series.map((p, idx) => ((idx > toIdx && idx < landIdx) || (idx > landIdx && (p.fz - unloadedZeroN) < 25) ? 0 : p.pwr))
    : intPwr;

  return {
    velArr,
    pwrArr,
    intVel,
    intPwr,
    nativeHasDrift,
    vTakeoff,
    hTakeoffImpulseCm
  };
}

export function analyzeCmjSeries(series, {
  bodyMassKg = 60,
  heightMode = "flight",
  customOnsetSec = null,
  acp2Summary = null,
  metricPrefix = "cmj_fp" // 'cmj_fp' | 'abalakov_fp'
} = {}) {
  if (!series || series.length < 40) return null;

  // 1) Find pladens evt. nul-offset (i svævet / tom plade) samt Take-off -> Landing vinduet FØRST
  const unloadedZeroN = estimateUnloadedPlateOffsetN(series);
  const dynamicFlightThresh = Math.max(22, Math.max(0, unloadedZeroN) + 20);
  const validWin = findValidJumpFlightWindow(series, { flightThresh: dynamicFlightThresh });

  let toIdx, landIdx;
  if (validWin) {
    toIdx = validWin.toIdx;
    landIdx = validWin.landIdx;
  } else {
    toIdx = Math.floor(series.length * 0.5);
    landIdx = Math.min(series.length - 1, toIdx + 40);
  }
  const tTakeoff = series[toIdx].t;
  const tLanding = series[landIdx].t;
  const tFlight = Math.max(0, tLanding - tTakeoff);

  // 2) Mål adaptiv, ren kropsvægts-baseline INDEN nedadgående bevægelse begynder (aldrig forurenet af tidligt dyk!)
  const baseInfo = measureAdaptiveQuietBaseline(series, {
    unloadedZeroN,
    maxSearchIdx: Math.max(12, toIdx - 15)
  });
  const bwNetN = baseInfo.bwNetN;
  const bwForceN = baseInfo.bwPlotN;
  const bwSd = baseInfo.bwSd;
  const massKg = bwNetN > 200 ? bwNetN / G : (Number(bodyMassKg) || 60);

  // 3) Find først selve afsættets krafttop (prePeakFIdx) før Take-off, og søg KUN efter for-dyk FØR krafttoppen
  // — så det naturlige fald ned mod 0 N lige før Take-off aldrig kan kapre Start (t0) på rolige/moderate CMJ'er!
  let prePeakFIdx = Math.max(1, baseInfo.quietEndIdx);
  for (let i = Math.max(1, baseInfo.quietEndIdx); i < toIdx; i++) {
    if (series[i].fz > series[prePeakFIdx].fz) prePeakFIdx = i;
  }
  const unweightSearchEnd = prePeakFIdx > baseInfo.quietEndIdx + 3
    ? prePeakFIdx
    : Math.max(baseInfo.quietEndIdx + 1, toIdx - 4);

  let minUnweightIdx = Math.max(baseInfo.quietEndIdx, 1);
  for (let i = Math.max(1, baseInfo.quietEndIdx - 4); i < unweightSearchEnd; i++) {
    if (series[i].fz < series[minUnweightIdx].fz) minUnweightIdx = i;
  }

  let onsetSec = typeof customOnsetSec === "number" && Number.isFinite(customOnsetSec) ? customOnsetSec : null;
  let onsetIdx = 0;
  if (onsetSec !== null) {
    onsetIdx = series.findIndex((p) => p.t >= onsetSec);
    if (onsetIdx < 0) onsetIdx = 0;
  } else {
    // 1. Find det sikre gennembrud under BW - max(15 N, 5 * SD)
    const confirmDropThresh = bwForceN - Math.max(15, 5 * bwSd);
    let k = minUnweightIdx;
    while (k > 1 && series[k].fz < confirmDropThresh) k--;
    // 2. Følg den glatte start på nedgangen helt op til BW - max(5 N, 1.8 * SD) (standard biomekanisk 30 ms back-search til sand bevægelsesstart!)
    const fineOnsetThresh = bwForceN - Math.max(5, 1.8 * bwSd);
    let backSteps = 0;
    while (k > 1 && backSteps < 35 && series[k].fz < fineOnsetThresh && series[k - 1].fz >= series[k].fz - 1.5) {
      k--;
      backSteps++;
    }
    onsetIdx = k;
    onsetSec = series[onsetIdx].t;
  }

  // Hvis brugeren manuelt flyttede t0 senere end det automatiske hvilevindue, opdatér ro-statistikken frem til t0 - 0,04 s
  let preQuietSdN = baseInfo.bwSd;
  let preQuietRangeN = baseInfo.quietRangeN;
  let preQuietDurSec = baseInfo.quietDurSec;
  if (customOnsetSec !== null && onsetSec >= 0.16) {
    const qEnd = Math.max(0.08, onsetSec - 0.04);
    const qPts = series.filter((pt) => pt.t >= 0.01 && pt.t <= qEnd);
    if (qPts.length >= 8) {
      let qs = 0, qMin = Infinity, qMax = -Infinity;
      for (const pt of qPts) {
        const fn = pt.fz - unloadedZeroN;
        qs += fn;
        if (fn < qMin) qMin = fn;
        if (fn > qMax) qMax = fn;
      }
      const qm = qs / qPts.length;
      let qv = 0;
      for (const pt of qPts) qv += ((pt.fz - unloadedZeroN) - qm) ** 2;
      preQuietSdN = +Math.sqrt(qv / qPts.length).toFixed(1);
      preQuietRangeN = +Math.max(0, qMax - qMin).toFixed(1);
      preQuietDurSec = +(qPts[qPts.length - 1].t - qPts[0].t).toFixed(2);
    }
  }

  // 4) Integrér hastighed & power fra v(t0) = 0 m/s ved onsetIdx med netto-kraft (Fz - unloadedZeroN - bwNetN)
  const kin = buildCalibratedJumpKinematics(series, {
    bwNetN,
    unloadedZeroN,
    bwSd: preQuietSdN,
    massKg,
    onsetIdx,
    toIdx,
    landIdx
  });
  const { velArr, pwrArr, nativeHasDrift, hTakeoffImpulseCm } = kin;

  let vminIdx = onsetIdx;
  for (let i = Math.max(1, onsetIdx); i < toIdx - 2; i++) {
    if (velArr[i] < velArr[vminIdx]) vminIdx = i;
  }

  let vzeroIdx = vminIdx;
  for (let i = vminIdx; i < toIdx; i++) {
    if (velArr[i] >= 0) {
      vzeroIdx = i;
      break;
    }
  }

  const tVmin = series[vminIdx].t;
  const tVzero = series[vzeroIdx].t;

  const timeEccAcc = Math.max(0, +(tVmin - onsetSec).toFixed(3));
  const timeEccDec = Math.max(0, +(tVzero - tVmin).toFixed(3));
  const timeCon = Math.max(0, +(tTakeoff - tVzero).toFixed(3));
  const timeTotal = Math.max(0.001, +(tTakeoff - onsetSec).toFixed(3));
  const timeSvaeve = +tFlight.toFixed(3);
  const ratioSvaeveTotal = +(timeSvaeve / timeTotal).toFixed(2);

  let peakFIdx = onsetIdx, peakPosPIdx = onsetIdx, peakNegPIdx = onsetIdx;
  for (let i = onsetIdx; i <= toIdx; i++) {
    if (series[i].fz > series[peakFIdx].fz) peakFIdx = i;
    if (pwrArr[i] > pwrArr[peakPosPIdx]) peakPosPIdx = i;
    if (pwrArr[i] < pwrArr[peakNegPIdx]) peakNegPIdx = i;
  }

  const hFlightCm = +(0.5 * G * ((tFlight / 2) ** 2) * 100).toFixed(1);
  const hImpulseCm = (acp2Summary?.["Jump Height"] && !nativeHasDrift)
    ? +acp2Summary["Jump Height"].toFixed(1)
    : hTakeoffImpulseCm;

  const jumpHeightCm = heightMode === "acp2" ? hImpulseCm : hFlightCm;
  const maxForceN = Math.round(acp2Summary?.["Max Force"] ?? (series[peakFIdx].fz - unloadedZeroN));
  const maxPosPowerW = Math.round((acp2Summary?.["Max +Power"] && !nativeHasDrift) ? acp2Summary["Max +Power"] : pwrArr[peakPosPIdx]);
  const maxNegPowerW = Math.round((acp2Summary?.["Max -Power"] && !nativeHasDrift) ? acp2Summary["Max -Power"] : pwrArr[peakNegPIdx]);

  const hIntegratedImpCm = hTakeoffImpulseCm;
  const refImpulseCm = hImpulseCm > 0 ? hImpulseCm : hIntegratedImpCm;
  const tuckDiffCm = (hFlightCm > 0 && refImpulseCm > 0) ? +(hFlightCm - refImpulseCm).toFixed(1) : 0;

  // Mål kun vægtaflastnings-dykket FØR selve krafttoppen (peakFIdx) — aldrig det naturlige fald ned mod 0 N lige før Take-off!
  let minUnweightFz = bwForceN;
  const cmjSearchStart = Math.max(0, Math.min(onsetIdx, peakFIdx - 140));
  const cmjSearchEnd = Math.max(cmjSearchStart + 1, peakFIdx);
  for (let i = cmjSearchStart; i < cmjSearchEnd; i++) {
    if (series[i].fz < minUnweightFz) minUnweightFz = series[i].fz;
  }
  const cmjUnweightDipN = Math.max(0, +(bwForceN - minUnweightFz).toFixed(1));
  const cmjRefBwN = bwNetN > 250 ? bwNetN : (Number(bodyMassKg) || 60) * G;
  const cmjUnweightDipPctBw = cmjUnweightDipN > 0 ? +((cmjUnweightDipN / cmjRefBwN) * 100).toFixed(1) : 0;

  const postLandPlateBw = findStablePostLandingPlateauBw(series, landIdx);
  const postLandBwN = postLandPlateBw !== null ? +(postLandPlateBw - unloadedZeroN).toFixed(1) : null;

  const p = metricPrefix;
  return {
    kind: "cmj",
    markers: {
      bwForceN: +bwForceN.toFixed(1),
      bwNetN: +bwNetN.toFixed(1),
      unloadedZeroN,
      bwSdN: +bwSd.toFixed(1),
      preQuietSdN: +preQuietSdN.toFixed(1),
      preQuietRangeN,
      preQuietDurSec,
      nativeHasDrift,
      cmjUnweightDipN,
      cmjUnweightDipPctBw,
      postLandBwN,
      onsetSec: +onsetSec.toFixed(3),
      vminSec: +tVmin.toFixed(3),
      vzeroSec: +tVzero.toFixed(3),
      takeoffSec: +tTakeoff.toFixed(3),
      landingSec: +tLanding.toFixed(3),
      peakForceSec: +series[peakFIdx].t.toFixed(3),
      peakForceN: +series[peakFIdx].fz.toFixed(1),
      peakPosPowerSec: +series[peakPosPIdx].t.toFixed(3),
      peakPosPowerW: Math.round(pwrArr[peakPosPIdx]),
      peakNegPowerSec: +series[peakNegPIdx].t.toFixed(3),
      peakNegPowerW: Math.round(pwrArr[peakNegPIdx]),
      hFlightCm,
      hImpulseCm,
      hIntegratedImpCm,
      tuckDiffCm
    },
    metrics: {
      [`${p}_height`]: jumpHeightCm,
      [`${p}_time_ecc_acc`]: timeEccAcc,
      [`${p}_time_ecc_dec`]: timeEccDec,
      [`${p}_time_con`]: timeCon,
      [`${p}_time_total`]: timeTotal,
      [`${p}_time_flight`]: timeSvaeve,
      [`${p}_flight_total_ratio`]: ratioSvaeveTotal,
      [`${p}_max_force_n`]: maxForceN,
      [`${p}_max_pos_power`]: maxPosPowerW,
      [`${p}_max_neg_power`]: maxNegPowerW
    },
    calPwrArr: pwrArr,
    calVelArr: velArr
  };
}

// Squat Jump (SJ) — starter fra statisk knæbøjning uden countermovement (kun koncentrisk afsæt + svæv)
export function analyzeSjSeries(series, {
  bodyMassKg = 60,
  heightMode = "flight",
  customOnsetSec = null,
  acp2Summary = null
} = {}) {
  if (!series || series.length < 40) return null;

  const unloadedZeroN = estimateUnloadedPlateOffsetN(series);
  const dynamicFlightThresh = Math.max(22, Math.max(0, unloadedZeroN) + 20);
  const validWin = findValidJumpFlightWindow(series, { flightThresh: dynamicFlightThresh });

  let toIdx, landIdx;
  if (validWin) {
    toIdx = validWin.toIdx;
    landIdx = validWin.landIdx;
  } else {
    toIdx = Math.floor(series.length * 0.5);
    landIdx = Math.min(series.length - 1, toIdx + 40);
  }
  const tTakeoff = series[toIdx].t;
  const tLanding = series[landIdx].t;
  const tFlight = Math.max(0, tLanding - tTakeoff);

  const baseInfo = measureAdaptiveQuietBaseline(series, {
    unloadedZeroN,
    maxSearchIdx: Math.max(12, toIdx - 12)
  });
  const bwNetN = baseInfo.bwNetN;
  const bwForceN = baseInfo.bwPlotN;
  const bwSd = baseInfo.bwSd;
  const massKg = bwNetN > 200 ? bwNetN / G : (Number(bodyMassKg) || 60);

  // Peak force before takeoff
  let peakFIdx = 0;
  for (let i = 5; i <= toIdx; i++) {
    if (series[i].fz > series[peakFIdx].fz) peakFIdx = i;
  }

  // Concentric push-off onset: walk backwards across the entire continuous push-off above BW (handles bimodal peaks cleanly!)
  let onsetSec = typeof customOnsetSec === "number" && Number.isFinite(customOnsetSec) ? customOnsetSec : null;
  let onsetIdx = 0;
  if (onsetSec !== null) {
    onsetIdx = Math.max(0, series.findIndex((p) => p.t >= onsetSec));
  } else {
    const finePushThresh = bwForceN + Math.max(12, 3.0 * bwSd);
    let k = peakFIdx;
    while (k > 1 && series[k].fz > bwForceN + 8) k--;
    while (k < peakFIdx && series[k].fz < finePushThresh) k++;
    if (k > 1 && series[k].fz >= finePushThresh) k--;
    onsetIdx = k;
    onsetSec = series[onsetIdx].t;
  }

  // Detektér uønsket countermovement-dyk før afsæt skaleret til kropsvægt (🟡 >= 4,5 % KV / 28 N · 🔴 >= 10 % KV / 75 N)
  const refSjBwN = bwNetN > 250 ? bwNetN : (Number(bodyMassKg) || 60) * G;
  let minPreF = bwForceN;
  let minPreIdx = onsetIdx;
  const dipLookbackStart = series.findIndex((p) => p.t >= Math.max(0.02, onsetSec - 0.55));
  const dipFromIdx = dipLookbackStart >= 0 ? dipLookbackStart : Math.max(0, onsetIdx - 110);
  for (let i = dipFromIdx; i <= onsetIdx; i++) {
    if (series[i].fz < minPreF) {
      minPreF = series[i].fz;
      minPreIdx = i;
    }
  }
  const sjDipN = Math.max(0, +(bwForceN - minPreF).toFixed(1));
  const sjDipPctBw = sjDipN > 0 ? +((sjDipN / refSjBwN) * 100).toFixed(1) : 0;
  const hadDipWarning = sjDipN >= Math.max(28, refSjBwN * 0.045);
  const hadCriticalDip = sjDipN >= Math.max(75, refSjBwN * 0.10);

  // For impuls-integration på et SJ med uønsket for-dyk skal v=0 starte FØR dykket, så dykkets bremseimpuls medregnes fysisk korrekt
  let kinStartIdx = onsetIdx;
  if (sjDipN >= 15 && minPreIdx < onsetIdx) {
    let dIdx = minPreIdx;
    while (dIdx > 1 && series[dIdx].fz < bwForceN - 5) dIdx--;
    kinStartIdx = dIdx;
  }

  const kin = buildCalibratedJumpKinematics(series, {
    bwNetN,
    unloadedZeroN,
    bwSd,
    massKg,
    onsetIdx: kinStartIdx,
    toIdx,
    landIdx
  });
  const { velArr, pwrArr, nativeHasDrift, hTakeoffImpulseCm } = kin;

  let preHoldSdN = +bwSd.toFixed(1);
  if (kinStartIdx > 14) {
    const holdSlice = series.slice(Math.max(0, kinStartIdx - 65), Math.max(4, kinStartIdx - 6));
    if (holdSlice.length >= 8) {
      const hm = holdSlice.reduce((s, x) => s + x.fz, 0) / holdSlice.length;
      const hv = holdSlice.reduce((s, x) => s + (x.fz - hm) ** 2, 0) / holdSlice.length;
      preHoldSdN = +Math.sqrt(hv).toFixed(1);
    }
  }

  let peakPosPIdx = onsetIdx;
  for (let i = onsetIdx; i <= toIdx; i++) {
    if (pwrArr[i] > pwrArr[peakPosPIdx]) peakPosPIdx = i;
  }

  const timeCon = Math.max(0.01, +(tTakeoff - onsetSec).toFixed(3));
  const timeSvaeve = +tFlight.toFixed(3);
  const ratioSvaeveCon = +(timeSvaeve / timeCon).toFixed(2);

  const hFlightCm = +(0.5 * G * ((tFlight / 2) ** 2) * 100).toFixed(1);
  const hImpulseCm = (acp2Summary?.["Jump Height"] && !nativeHasDrift)
    ? +acp2Summary["Jump Height"].toFixed(1)
    : hTakeoffImpulseCm;
  const tuckDiffCm = (hFlightCm > 0 && hImpulseCm > 0) ? +(hFlightCm - hImpulseCm).toFixed(1) : 0;

  const jumpHeightCm = heightMode === "acp2" ? hImpulseCm : hFlightCm;
  const maxForceN = Math.round(acp2Summary?.["Max Force"] ?? (series[peakFIdx].fz - unloadedZeroN));
  const maxPosPowerW = Math.round((acp2Summary?.["Max +Power"] && !nativeHasDrift) ? acp2Summary["Max +Power"] : pwrArr[peakPosPIdx]);

  return {
    kind: "sj",
    markers: {
      bwForceN: +bwForceN.toFixed(1),
      bwNetN: +bwNetN.toFixed(1),
      unloadedZeroN,
      bwSdN: +bwSd.toFixed(1),
      preHoldSdN,
      onsetSec: +onsetSec.toFixed(3),
      takeoffSec: +tTakeoff.toFixed(3),
      landingSec: +tLanding.toFixed(3),
      peakForceSec: +series[peakFIdx].t.toFixed(3),
      peakForceN: +series[peakFIdx].fz.toFixed(1),
      peakPosPowerSec: +series[peakPosPIdx].t.toFixed(3),
      peakPosPowerW: Math.round(pwrArr[peakPosPIdx]),
      hadDipWarning,
      hadCriticalDip,
      sjDipN,
      sjDipPctBw,
      hFlightCm,
      hImpulseCm,
      tuckDiffCm
    },
    metrics: {
      sj_fp_height: jumpHeightCm,
      sj_fp_time_con: timeCon,
      sj_fp_time_flight: timeSvaeve,
      sj_fp_flight_con_ratio: ratioSvaeveCon,
      sj_fp_max_force_n: maxForceN,
      sj_fp_max_pos_power: maxPosPowerW
    },
    calPwrArr: pwrArr,
    calVelArr: velArr
  };
}

export function analyzeDjSeries(series, {
  heightMode = "flight",
  acp2Summary = null
} = {}) {
  if (!series || series.length < 40) return null;

  // Measure unloaded plate zero level prior to box drop impact (> 150 N) so minor zero-offset drift (~25-35 N) never triggers false IC at t=0.04s!
  const firstImpactIdx = series.findIndex((p, idx) => idx > 3 && p.fz > 150);
  let unloadedBase = 0;
  if (firstImpactIdx > 8) {
    const preSlice = [];
    for (let k = Math.max(0, firstImpactIdx - 50); k < Math.max(4, firstImpactIdx - 4); k++) {
      preSlice.push(series[k].fz);
    }
    if (preSlice.length) {
      preSlice.sort((a, b) => a - b);
      unloadedBase = preSlice[Math.floor(preSlice.length / 2)];
    }
  }
  const contactThresh = Math.max(25, unloadedBase + 22);

  const icIdx = series.findIndex(
    (p, idx) => idx > 3 && p.fz > contactThresh && series[Math.min(series.length - 1, idx + 4)].fz > contactThresh + 60
  );
  if (icIdx === -1) return analyzeCmjSeries(series, { heightMode, acp2Summary });

  let toIdx = -1;
  for (let i = icIdx + 8; i < series.length - 5; i++) {
    if (series[i].fz < contactThresh && series[i + 4].fz < contactThresh) {
      toIdx = i;
      break;
    }
  }
  if (toIdx === -1) toIdx = Math.min(series.length - 10, icIdx + 50);

  let landIdx = series.length - 1;
  for (let i = toIdx + 8; i < series.length; i++) {
    if (series[i].fz > contactThresh && series[Math.min(series.length - 1, i + 3)].fz > contactThresh + 60) {
      landIdx = i;
      break;
    }
  }

  let vzeroIdx = Math.floor((icIdx + toIdx) / 2);
  for (let i = icIdx + 3; i < toIdx; i++) {
    if (series[i - 1].vel < 0 && series[i].vel >= 0) {
      vzeroIdx = i;
      break;
    }
  }

  const tIc = series[icIdx].t;
  const tVzero = series[vzeroIdx].t;
  const tTo = series[toIdx].t;
  const tLand = series[landIdx].t;

  const timeTotal = Math.max(0.01, +(tTo - tIc).toFixed(3));
  const timeSvaeve = Math.max(0, +(tLand - tTo).toFixed(3));
  const ratioSvaeveTotal = +(timeSvaeve / timeTotal).toFixed(2);

  let peakFIdx = icIdx, peakPosPIdx = icIdx, peakNegPIdx = icIdx;
  for (let i = icIdx; i <= toIdx; i++) {
    if (series[i].fz > series[peakFIdx].fz) peakFIdx = i;
    if (series[i].pwr > series[peakPosPIdx].pwr) peakPosPIdx = i;
    if (series[i].pwr < series[peakNegPIdx].pwr) peakNegPIdx = i;
  }

  const hFlightCm = +(0.5 * G * ((timeSvaeve / 2) ** 2) * 100).toFixed(1);
  const hAcp2Cm = acp2Summary?.["Jump Height"] ? +acp2Summary["Jump Height"].toFixed(1) : hFlightCm;
  const jumpHeightCm = heightMode === "acp2" ? hAcp2Cm : hFlightCm;

  const maxForceN = Math.round(acp2Summary?.["Max Force"] ?? series[peakFIdx].fz);
  const maxPosPowerW = Math.round(acp2Summary?.["Max +Power"] ?? series[peakPosPIdx].pwr);
  const maxNegPowerW = Math.round(acp2Summary?.["Max -Power"] ?? series[peakNegPIdx].pwr);
  const rsiMPerS = timeTotal > 0 ? +((jumpHeightCm / 100) / timeTotal).toFixed(2) : null;

  return {
    kind: "dj",
    markers: {
      icSec: +tIc.toFixed(3),
      vzeroSec: +tVzero.toFixed(3),
      takeoffSec: +tTo.toFixed(3),
      landingSec: +tLand.toFixed(3),
      peakForceSec: +series[peakFIdx].t.toFixed(3),
      peakForceN: +series[peakFIdx].fz.toFixed(1),
      peakPosPowerSec: +series[peakPosPIdx].t.toFixed(3),
      peakPosPowerW: Math.round(series[peakPosPIdx].pwr),
      peakNegPowerSec: +series[peakNegPIdx].t.toFixed(3),
      peakNegPowerW: Math.round(series[peakNegPIdx].pwr),
      hFlightCm,
      hAcp2Cm,
      hasCompleteLanding: Boolean(landIdx < series.length - 2 && timeSvaeve >= 0.08)
    },
    metrics: {
      dj_height: jumpHeightCm,
      dj_contact_time: timeTotal,
      dj_flight_time: timeSvaeve,
      dj_flight_contact_ratio: ratioSvaeveTotal,
      dj_rsi: rsiMPerS,
      dj_max_force_n: maxForceN,
      dj_max_pos_power: maxPosPowerW,
      dj_max_neg_power: maxNegPowerW
    }
  };
}

function fmtQDa(v, dec = 1) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "–";
  return Number(v).toFixed(dec).replace(".", ",");
}

/**
 * Fælles biomekanisk kvalitetsmotor for alle kraftplatform-forsøg (IMTP, CMJ, Abalakov, Squat Jump & Drop Jump).
 * Bruges ensartet på tværs af ★ Bedst-udvælgelse, 📈 Kraft-analyse, 📊 Data & Tests, ⚖️ Live-styring og 🔬 Udstyr/QC.
 */
export function diagnoseForceTrialQuality(trial, analysis = null, { moduleId = "", bodyMassKg = 60 } = {}) {
  const issues = [];
  if (!trial && !analysis) {
    return { status: "clean", hasCritical: false, hasWarn: false, issues };
  }
  const mk = analysis?.markers || trial?.markers || {};
  const m = analysis?.metrics || trial?.metrics || {};
  const kind = analysis?.kind || trial?.kind || (moduleId === "imtp" ? "imtp" : moduleId === "sj_force" ? "sj" : moduleId === "dj_force" ? "dj" : "cmj");
  const bwKg = Number(bodyMassKg) || Number(trial?.bodyMassKg) || 60;
  const refBwN = Math.max(380, bwKg * G);
  const push = (severity, code, text, shortBadge = "") => issues.push({ severity, code, text, shortBadge });

  if (kind === "imtp" || moduleId === "imtp") {
    const maxN = m.imtp_max_force_n;
    const rfd100 = m.imtp_rfd_100;
    const rfd250 = m.imtp_rfd_250;
    if (typeof maxN === "number" && maxN > 0) {
      if ((typeof rfd100 === "number" && rfd100 <= 0) || (typeof rfd250 === "number" && rfd250 <= 0)) {
        push(
          "critical",
          "imtp_zero_rfd",
          `RFD er 0 N/s ved t0 = ${fmtQDa(mk.onsetSec, 3)}s — klik på kurven lige før den stejle kraftstigning for at sætte startstregen (t0)`,
          "RFD = 0 N/s"
        );
      } else {
        if (typeof mk.onsetSec === "number" && mk.onsetSec <= 0.05) {
          push(
            "warn",
            "imtp_early_t0",
            `Startstreg t0 ligger helt i starten (${fmtQDa(mk.onsetSec, 3)}s) — optagelsen mangler rolig hvile-baseline før træk-start`,
            "Kort baseline"
          );
        }
        if (typeof rfd100 === "number" && rfd100 > 0 && rfd100 < 550 && maxN > 1000) {
          push(
            "warn",
            "imtp_low_rfd",
            `Lav RFD 0–100 ms (${fmtQDa(rfd100, 0)} N/s) ift. Max Force — t0 (${fmtQDa(mk.onsetSec, 3)}s) står muligvis lidt for tidligt før selve rykket`,
            "Tidlig t0"
          );
        }
        if (typeof rfd100 === "number" && rfd100 > 18000) {
          push(
            "warn",
            "imtp_spike_rfd",
            `Usædvanlig høj RFD 0–100 ms (${fmtQDa(rfd100, 0)} N/s) — tjek for slæk/stød i stangen ved t0`,
            "Ryk i stang"
          );
        }
      }

      // 1) Kropsvægt-skaleret countermovement-dyk før t0 (🟡 >= max(30 N, 4,5 % KV) · 🔴 >= max(95 N, 12,5 % KV))
      const dipN = typeof mk.prePullDipN === "number" ? mk.prePullDipN : 0;
      const dipPct = typeof mk.prePullDipPctBw === "number" && mk.prePullDipPctBw > 0
        ? mk.prePullDipPctBw
        : (dipN > 0 ? +((dipN / refBwN) * 100).toFixed(1) : 0);
      const dipSec = mk.prePullDipSec ?? null;
      const warnDipN = Math.max(30, refBwN * 0.045);
      const critDipN = Math.max(95, refBwN * 0.125);

      if (dipN >= critDipN) {
        push(
          "critical",
          "imtp_crit_dip",
          `Kraftigt countermovement-dyk før træk-start: -${fmtQDa(dipN, 0)} N (${fmtQDa(dipPct, 1)} % af KV)${dipSec !== null ? ` ved ${fmtQDa(dipSec, 2)}s` : ""} før t0 (${fmtQDa(mk.onsetSec, 2)}s) — giver kunstigt tilløb og ugyldiggør RFD`,
          `Dyk -${fmtQDa(dipN, 0)} N`
        );
      } else if (dipN >= warnDipN) {
        push(
          "warn",
          "imtp_warn_dip",
          `Let nedadgående bevægelse før træk-start: -${fmtQDa(dipN, 0)} N (${fmtQDa(dipPct, 1)} % af KV)${dipSec !== null ? ` ved ${fmtQDa(dipSec, 2)}s` : ""} før t0 (${fmtQDa(mk.onsetSec, 2)}s) — Max Force er valid, men tidlig RFD kan være let påvirket`,
          `Let dyk -${fmtQDa(dipN, 0)} N`
        );
      }

      // 2) Ro / stabilitet i forspændingen FØR et evt. dyk / træk-start (fanger vip/pump som i Forsøg #2)
      const preSd = typeof mk.preBaselineSdN === "number" ? mk.preBaselineSdN : (typeof mk.baselineSdN === "number" ? mk.baselineSdN : 0);
      const preRng = typeof mk.preBaselineRangeN === "number" ? mk.preBaselineRangeN : 0;
      if ((typeof mk.onsetSec !== "number" || mk.onsetSec >= 0.18) && (preSd >= 22 || preRng >= 85)) {
        if (preSd >= 45 || preRng >= 165) {
          push(
            "critical",
            "imtp_crit_baseline",
            `Ustabil baseline før træk-start (SD ${fmtQDa(preSd, 0)} N${preRng > 0 ? ` · udsving ${fmtQDa(preRng, 0)} N` : ""}) — udøveren stod ikke stille i forspændingen (krav: ≥ 1 s ro inden start)`,
            `Urolig start (SD ${fmtQDa(preSd, 0)} N)`
          );
        } else {
          push(
            "warn",
            "imtp_warn_baseline",
            `Urolig forspænding før træk-start (SD ${fmtQDa(preSd, 0)} N${preRng > 0 ? ` · udsving ${fmtQDa(preRng, 0)} N` : ""}) — tjek at udøveren holdt jævn spænding inden rykket`,
            `Urolig baseline`
          );
        }
      }
    }
  } else if (kind === "cmj") {
    const tTot = m.cmj_fp_time_total ?? m.abalakov_fp_time_total;
    const rat = m.cmj_fp_flight_total_ratio ?? m.abalakov_fp_flight_total_ratio;
    const pwr = m.cmj_fp_max_pos_power ?? m.abalakov_fp_max_pos_power;

    if (typeof tTot === "number" && (tTot < 0.30 || tTot > 1.50)) {
      push("critical", "cmj_phase_time", `Usædvanlig afsætstid (${fmtQDa(tTot, 2)}s) — klik på kurven før vægtaflastningen for at justere t0`, "Fase-tid");
    }
    if (typeof rat === "number" && rat > 1.35) {
      push("critical", "cmj_ratio", `Svæv/afsæt-ratio (${fmtQDa(rat, 2)}) uden for normal — t0 ligger sandsynligvis for sent i afsættet`, "Skæv t0");
    }
    if (typeof pwr === "number" && pwr <= 500) {
      push("critical", "cmj_no_power", `Manglende positiv power (${fmtQDa(pwr, 0)} W) på kurven`, "Mangler power");
    }

    const qSd = typeof mk.preQuietSdN === "number" ? mk.preQuietSdN : (typeof mk.bwSdN === "number" ? mk.bwSdN : 0);
    const qRng = typeof mk.preQuietRangeN === "number" ? mk.preQuietRangeN : 0;
    if ((typeof mk.onsetSec !== "number" || mk.onsetSec >= 0.16) && (qSd >= 24 || (qSd >= 18 && qRng >= 115))) {
      if (qSd >= 50 || qRng >= 200) {
        push(
          "critical",
          "cmj_crit_baseline",
          `Ustabil kropsvægts-baseline før afsæt (SD ${fmtQDa(qSd, 0)} N) — uro ved start forvrænger hastigheds- og power-beregningen`,
          `Ustabil BW (SD ${fmtQDa(qSd, 0)} N)`
        );
      } else {
        push(
          "warn",
          "cmj_warn_baseline",
          `Let uro på platformen før afsæt (SD ${fmtQDa(qSd, 0)} N) — kontrollér at udøveren stod stille inden hoppet`,
          "Let uro ved start"
        );
      }
    }

    // Optrukne ben i landing (tucking): Svævetids-højde markant højere end Impuls-højde fra selve afsættet
    const hFl = mk.hFlightCm;
    const hImp = mk.hImpulseCm ?? mk.hIntegratedImpCm;
    if (qSd < 45 && typeof hFl === "number" && typeof hImp === "number" && hFl > 8 && hImp > 5) {
      const diffCm = +(hFl - hImp).toFixed(1);
      if (diffCm >= 8.5) {
        push(
          "critical",
          "cmj_crit_tuck",
          `Stor forskel ml. svævetid (${fmtQDa(hFl, 1)} cm) og afsætsimpuls (${fmtQDa(hImp, 1)} cm, +${fmtQDa(diffCm, 1)} cm) — kraftigt optrukne knæ i landing (tucking) eller skæv baseline`,
          `Tucking +${fmtQDa(diffCm, 1)} cm`
        );
      } else if (diffCm >= 4.2) {
        push(
          "warn",
          "cmj_warn_tuck",
          `Mulig optrukne ben i landing (tucking): Svævetids-højde (${fmtQDa(hFl, 1)} cm) er +${fmtQDa(diffCm, 1)} cm højere end impuls-højde fra afsættet (${fmtQDa(hImp, 1)} cm)`,
          `Tucking +${fmtQDa(diffCm, 1)} cm`
        );
      } else if (diffCm <= -6.0) {
        const rockSolidStart = (typeof mk.preQuietDurSec === "number" && mk.preQuietDurSec >= 0.45 && qSd <= 14);
        const hasTruePostMismatch = !rockSolidStart &&
          typeof mk.postLandBwN === "number" &&
          typeof (mk.bwNetN ?? mk.bwForceN) === "number" &&
          Math.abs(mk.postLandBwN - (mk.bwNetN ?? mk.bwForceN)) >= 60;
        const postBwHint = hasTruePostMismatch
          ? ` (start-BW ${fmtQDa(mk.bwForceN, 0)} N afviger fra stabil hvile efter landing ${fmtQDa(mk.postLandBwN, 0)} N — udøveren var i bevægelse da optagelsen startede)`
          : " — svævetids-højden er mere pålidelig på denne kurve";
        push(
          "warn",
          "cmj_imp_drift",
          `Impuls-højde (${fmtQDa(hImp, 1)} cm) overstiger svævetids-højde (${fmtQDa(hFl, 1)} cm)${postBwHint}`,
          "Impuls/svæv afviger"
        );
      }
    }

    // Fanger forveksling mellem CMJ og Squat Jump: hvis der næsten intet vægtaflastnings-dyk er (< 5,5 % KV), ligner kurven et statisk Squat Jump!
    const cmjDipPct = typeof mk.cmjUnweightDipPctBw === "number" ? mk.cmjUnweightDipPctBw : null;
    const cmjDipN = typeof mk.cmjUnweightDipN === "number" ? mk.cmjUnweightDipN : null;
    if (cmjDipPct !== null && cmjDipPct < 5.5 && (m.cmj_fp_height > 8 || m.abalakov_fp_height > 8)) {
      push(
        "warn",
        "cmj_looks_like_sj",
        `Næsten intet for-dyk registreret (-${fmtQDa(cmjDipN, 0)} N / ${fmtQDa(cmjDipPct, 1)} % af KV) — kurven ligner et statisk Squat Jump (tjek om CMJ og SJ er byttet rundt i testen)`,
        "Ligner Squat Jump"
      );
    }
  } else if (kind === "sj") {
    const sjBw = (typeof mk.bwForceN === "number" && mk.bwForceN > 250) ? mk.bwForceN : refBwN;
    const sjDip = typeof mk.sjDipN === "number" ? mk.sjDipN : 0;
    const sjPct = typeof mk.sjDipPctBw === "number" && mk.sjDipPctBw > 0
      ? mk.sjDipPctBw
      : (sjDip > 0 ? +((sjDip / sjBw) * 100).toFixed(1) : 0);
    const isCritSjDip = mk.hadCriticalDip || sjDip >= Math.max(75, sjBw * 0.10);
    const isWarnSjDip = mk.hadDipWarning || sjDip >= Math.max(28, sjBw * 0.045);

    if (isCritSjDip) {
      push(
        "critical",
        "sj_crit_dip",
        `Ugyldigt Squat Jump: Countermovement-dyk på -${fmtQDa(sjDip, 0)} N (${fmtQDa(sjPct, 1)} % af KV) før afsæt — udført som CMJ frem for statisk SJ`,
        `CMJ-dyk -${fmtQDa(sjDip, 0)} N`
      );
    } else if (isWarnSjDip) {
      push(
        "warn",
        "sj_warn_dip",
        `Let for-dyk på Squat Jump (-${fmtQDa(sjDip, 0)} N / ${fmtQDa(sjPct, 1)} % af KV) før afsæt — bør startes helt roligt fra bundposition`,
        `Let dyk -${fmtQDa(sjDip, 0)} N`
      );
    }

    if (!isCritSjDip && ((typeof mk.preHoldSdN === "number" && mk.preHoldSdN >= 40) || (typeof mk.onsetSec === "number" && mk.onsetSec < 0.15))) {
      push(
        "warn",
        "sj_unsteady_hold",
        `Manglende ro i bundposition før Squat Jump (${typeof mk.onsetSec === "number" && mk.onsetSec < 0.15 ? `t0 = ${fmtQDa(mk.onsetSec, 2)}s` : `SD ${fmtQDa(mk.preHoldSdN, 0)} N`}) — hold 2–3 sek. stille pause i squat før hop`,
        "Kort/urolig bund"
      );
    }

    const hFl = mk.hFlightCm;
    const hImp = mk.hImpulseCm;
    if (typeof hFl === "number" && typeof hImp === "number" && hFl > 8 && hImp > 5) {
      const diffCm = +(hFl - hImp).toFixed(1);
      if (diffCm >= 8.5) {
        push("critical", "sj_crit_tuck", `Stor forskel ml. svævetid (${fmtQDa(hFl, 1)} cm) og afsætsimpuls (${fmtQDa(hImp, 1)} cm, +${fmtQDa(diffCm, 1)} cm) — kraftigt optrukne ben i landing`, `Tucking +${fmtQDa(diffCm, 1)} cm`);
      } else if (diffCm >= 4.2) {
        push("warn", "sj_warn_tuck", `Mulig optrukne ben i landing: Svævetids-højde (${fmtQDa(hFl, 1)} cm) er +${fmtQDa(diffCm, 1)} cm højere end impuls-højde (${fmtQDa(hImp, 1)} cm)`, `Tucking +${fmtQDa(diffCm, 1)} cm`);
      }
    }
  } else if (kind === "dj") {
    if (mk.hasCompleteLanding === false) {
      push("critical", "dj_no_landing", `Landing efter Drop Jump blev ikke registreret inden optagelsen sluttede`, "Mangler landing");
    }
    const ct = m.dj_contact_time;
    if (typeof ct === "number") {
      if (ct < 0.11) {
        push("critical", "dj_short_ct", `Urealistisk kort DJ kontakttid (${fmtQDa(ct, 2)}s < 0,11s) — sandsynligvis fejlregistrering`, `CT ${fmtQDa(ct, 2)}s`);
      } else if (ct > 0.50) {
        push("critical", "dj_slow_crit_ct", `For lang DJ kontakttid (${fmtQDa(ct, 2)}s > 0,50s) — ikke et reaktivt drop jump`, `Lang CT ${fmtQDa(ct, 2)}s`);
      } else if (ct > 0.25) {
        push("warn", "dj_slow_ssc", `Langsom kontakttid på Drop Jump (${fmtQDa(ct, 2)}s > 0,25s) — langsom SSC / blødt afsæt frem for hurtigt reaktivt spring`, `Langsom SSC (${fmtQDa(ct, 2)}s)`);
      }
    }
    if (typeof m.dj_height === "number" && (m.dj_height < 10 || m.dj_height > 60)) {
      push(m.dj_height < 8 || m.dj_height > 68 ? "critical" : "warn", "dj_height_range", `Usædvanlig Drop Jump højde (${fmtQDa(m.dj_height, 1)} cm)`, `${fmtQDa(m.dj_height, 1)} cm`);
    }
  }

  const hasCritical = issues.some((x) => x.severity === "critical");
  const hasWarn = issues.some((x) => x.severity === "warn");
  const status = hasCritical ? "critical" : hasWarn ? "warn" : "clean";
  return { status, hasCritical, hasWarn, issues };
}

/**
 * Kvalitets-vægtet ★ Bedst-udvælgelse:
 * Et forsøg med en 🔴 kritisk protokolfejl (f.eks. stort countermovement-tilløb i IMTP/SJ eller ødelagt baseline)
 * kan ALDRIG automatisk stjæle ★ Bedst fra et teknisk gyldigt forsøg (🟢 eller 🟡).
 */
export function pickBestForceTrial(trials = [], { primKey = "cmj_fp_height", dir = "higher" } = {}) {
  if (!Array.isArray(trials) || !trials.length) {
    return { bestTrial: null, skippedHigherCriticalIds: [] };
  }
  const isBetter = (vCand, vRef) => (dir === "lower" ? vCand < vRef : vCand > vRef);
  const finiteTrials = trials.filter((tr) => Number.isFinite(Number(tr?.metrics?.[primKey])));
  if (!finiteTrials.length) {
    return { bestTrial: trials[0], skippedHigherCriticalIds: [] };
  }

  const validPool = finiteTrials.filter((tr) => !tr?.quality?.hasCritical);
  const candidatePool = validPool.length > 0 ? validPool : finiteTrials;

  let bestTrial = candidatePool[0];
  for (const tr of candidatePool) {
    const vCur = Number(tr.metrics?.[primKey]);
    const vBest = Number(bestTrial.metrics?.[primKey]);
    if (isBetter(vCur, vBest)) bestTrial = tr;
  }

  const skippedHigherCriticalIds = [];
  if (validPool.length > 0 && bestTrial) {
    const bestVal = Number(bestTrial.metrics?.[primKey]);
    for (const tr of finiteTrials) {
      if (tr?.quality?.hasCritical && isBetter(Number(tr.metrics?.[primKey]), bestVal)) {
        skippedHigherCriticalIds.push(tr.id);
      }
    }
  }

  return { bestTrial, skippedHigherCriticalIds };
}

export function analyzeForceTrial(trial, { bodyMassKg = 60, heightMode = "flight", addBodyWeight = false, moduleId = "" } = {}) {
  if (!trial) return null;
  const series = Array.isArray(trial.series) && trial.series.length
    ? trial.series
    : decodeCompactSeries(trial.rowsEncoded || []);
  if (!series.length) return null;
  const bw = Number(bodyMassKg) || Number(trial.bodyMassKg) || 60;

  if (trial.kind === "imtp" || moduleId === "imtp") {
    return analyzeImtpSeries(series, {
      bodyMassKg: bw,
      customOnsetSec: trial.customOnsetSec ?? null,
      addBodyWeight: Boolean(addBodyWeight || trial.addBodyWeight),
      acp2Summary: trial.acp2Summary || null
    });
  }
  if (trial.kind === "dj" || moduleId === "dj_force") {
    return analyzeDjSeries(series, {
      heightMode: trial.heightMode || heightMode,
      acp2Summary: trial.acp2Summary || null
    });
  }
  if (trial.kind === "sj" || moduleId === "sj_force") {
    return analyzeSjSeries(series, {
      bodyMassKg: bw,
      heightMode: trial.heightMode || heightMode,
      customOnsetSec: trial.customOnsetSec ?? null,
      acp2Summary: trial.acp2Summary || null
    });
  }
  const prefix = (trial.kind === "abalakov" || moduleId === "abalakov_force") ? "abalakov_fp" : "cmj_fp";
  return analyzeCmjSeries(series, {
    bodyMassKg: bw,
    heightMode: trial.heightMode || heightMode,
    customOnsetSec: trial.customOnsetSec ?? null,
    acp2Summary: trial.acp2Summary || null,
    metricPrefix: prefix
  });
}


// ==================== BIOMECHANICAL & HEADER FORMAT VALIDATION FOR .ACP UPLOADS ====================
const KIND_LABELS = {
  imtp: "IMTP (Forces Only / Isometrisk træk)",
  cmj: "CMJ (Countermovement Jump)",
  abalakov: "Abalakov (CMJ med arme)",
  sj: "Squat Jump (SJ)",
  dj: "Drop Jump (DJ)"
};

export function validateAcpForTargetModule(parsed, targetModuleId, targetModuleName = "") {
  if (!parsed || !Array.isArray(parsed.series) || parsed.series.length < 20) {
    return { ok: false, reason: "Filen mangler gyldige 200 Hz kraftdata." };
  }
  if (!targetModuleId) return { ok: true };

  const series = parsed.series;
  const quietN = Math.min(70, Math.floor(series.length * 0.15));
  let startMeanFz = 0;
  for (let i = 0; i < quietN; i++) startMeanFz += series[i].fz;
  startMeanFz /= Math.max(1, quietN);

  const hasVelocityCol = series.some((p) => Math.abs(p.vel) > 0.08);

  // Count longest flight window (Fz < 22 N AFTER the athlete has been on the plate with Fz > 200 N!)
  let seenLoadAbove200 = false;
  let longestFlightSamples = 0;
  let curFlight = 0;
  let seenReLandingAfterFlight = false;
  for (let i = 0; i < series.length; i++) {
    const f = series[i].fz;
    if (f > 200) {
      if (longestFlightSamples >= 20) seenReLandingAfterFlight = true;
      seenLoadAbove200 = true;
      curFlight = 0;
    } else if (seenLoadAbove200 && f < 22) {
      curFlight++;
      if (curFlight > longestFlightSamples) longestFlightSamples = curFlight;
    } else if (seenLoadAbove200) {
      curFlight = 0;
    }
  }
  const flightDurationSec = longestFlightSamples / (parsed.sampleRate || 200);
  const hasRealJumpFlight = flightDurationSec >= 0.14 && seenReLandingAfterFlight;

  const detectedLabel = parsed.kindHeader
    ? `"${parsed.kindHeader}" (${KIND_LABELS[parsed.kind] || parsed.kind})`
    : (KIND_LABELS[parsed.kind] || parsed.kind);
  const targetLabel = targetModuleName || KIND_LABELS[targetModuleId] || targetModuleId;

  // 1. Uploading into IMTP
  if (targetModuleId === "imtp") {
    const isExplicitJumpHeader = ["cmj", "dj", "sj", "abalakov"].includes(parsed.kind) &&
      !/forces only|imtp|isometric/i.test(parsed.kindHeader || "");
    if (isExplicitJumpHeader || (hasRealJumpFlight && hasVelocityCol)) {
      return {
        ok: false,
        detectedKind: parsed.kind,
        suggestedModuleId: parsed.kind === "dj" ? "dj_force" : parsed.kind === "sj" ? "sj_force" : parsed.kind === "abalakov" ? "abalakov_force" : "cmj_force",
        reason: `Filen "${parsed.fileName}" er en springtest (${detectedLabel} med svævefase på ${flightDurationSec.toFixed(2).replace(".", ",")} s) og kan ikke indlæses under ${targetLabel}.`
      };
    }
    return { ok: true };
  }

  // 2. Uploading into Drop Jump (dj_force)
  if (targetModuleId === "dj_force") {
    if (parsed.kind === "imtp" || (!hasRealJumpFlight && !hasVelocityCol)) {
      return {
        ok: false,
        detectedKind: "imtp",
        suggestedModuleId: "imtp",
        reason: `Filen "${parsed.fileName}" er en ${detectedLabel} (ingen svævefase/afsæt) og kan ikke indlæses under ${targetLabel}.`
      };
    }
    // In Drop Jump, the plate starts empty (~0 N, < 90 N) before the athlete drops from the box; in CMJ/SJ the athlete stands on the plate (> 250 N)!
    if (parsed.kind !== "dj" && startMeanFz > 220) {
      return {
        ok: false,
        detectedKind: parsed.kind,
        suggestedModuleId: parsed.kind === "sj" ? "sj_force" : parsed.kind === "abalakov" ? "abalakov_force" : "cmj_force",
        reason: `Filen "${parsed.fileName}" er ${detectedLabel} (udøveren står på pladen fra start med ${Math.round(startMeanFz)} N — ikke et Drop Jump fra kasse).`
      };
    }
    return { ok: true };
  }

  // 3. Uploading into CMJ, Abalakov or Squat Jump (cmj_force, abalakov_force, sj_force)
  if (["cmj_force", "abalakov_force", "sj_force", "cmj_simple"].includes(targetModuleId)) {
    if (parsed.kind === "imtp" || (!hasRealJumpFlight && !hasVelocityCol)) {
      return {
        ok: false,
        detectedKind: "imtp",
        suggestedModuleId: "imtp",
        reason: `Filen "${parsed.fileName}" er en ${detectedLabel} uden hop/svævefase og kan ikke indlæses under ${targetLabel}.`
      };
    }
    if (parsed.kind === "dj" || (startMeanFz < 80 && hasRealJumpFlight)) {
      return {
        ok: false,
        detectedKind: "dj",
        suggestedModuleId: "dj_force",
        reason: `Filen "${parsed.fileName}" er et Drop Jump (${detectedLabel} — pladen starter ubelastet på ${Math.round(startMeanFz)} N) og hører ikke under ${targetLabel}.`
      };
    }
    if (targetModuleId === "sj_force" && /countermovement|\bcmj\b/i.test(parsed.kindHeader || "")) {
      return {
        ok: false,
        detectedKind: "cmj",
        suggestedModuleId: "cmj_force",
        reason: `Filen "${parsed.fileName}" er markeret som ${detectedLabel} i AccuPower og ikke et Squat Jump.`
      };
    }
    if ((targetModuleId === "cmj_force" || targetModuleId === "abalakov_force") && /squat jump|\bsj\b/i.test(parsed.kindHeader || "")) {
      return {
        ok: false,
        detectedKind: "sj",
        suggestedModuleId: "sj_force",
        reason: `Filen "${parsed.fileName}" er markeret som ${detectedLabel} i AccuPower og ikke et Countermovement Jump.`
      };
    }
    return { ok: true };
  }

  return { ok: true };
}


export function extractCleanAthleteNameFromAcp(athleteRaw = "", fileName = "") {
  let raw = String(athleteRaw || "").trim();
  if (/^\d+\s*@\s*\d+/i.test(raw) || /body and load/i.test(raw) || /^\d{1,2}[./-]\d{1,2}[./-]\d{4}/.test(raw)) {
    raw = "";
  }
  if (!raw && fileName) {
    raw = String(fileName)
      .replace(/\.acp2?$/i, "")
      .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}(?:\s+\d{2}[:-]\d{2}[:-]\d{2})?\b/g, "")
      .replace(/\b(single\s+countermovement\s+jump|countermovement\s+jump|forces\s+only|drop\s+jump|squat\s+jump|abalakov|imtp|cmj|dj|sj)\b/gi, "")
      .replace(/[_]+/g, " ")
      .trim();
  }
  if (!raw) return { rawName: "Ukendt udøver", cleanName: "Ukendt udøver" };

  let clean = raw.replace(/\s+/g, " ").trim();
  if (clean.includes(",")) {
    const parts = clean.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length === 2) {
      const [p1, p2] = parts;
      const p1Clean = p1.replace(/[.\s-]+/g, "");
      const p2NoDots = p2.replace(/\./g, "").trim();
      const p2Compact = p2NoDots.replace(/[\s-]+/g, "");
      // Dansk AccuPower-konvention: AccuPower har felterne "Last Name, First Name",
      // men i Danmark tastes Fornavn næsten altid i felt 1 og Initialer/Efternavn i felt 2:
      // f.eks. "Camilla, LP", "Clara, BC", "Kirstine, MSS", "Flora, T", "Christian, Munk", "Luna, B-J".
      const p2IsInitials =
        p2Compact.length <= 1 ||
        (/^[A-ZÆØÅ]{2,4}$/.test(p2Compact) && p2NoDots === p2NoDots.toUpperCase()) ||
        /^([A-Za-zÆØÅæøå]\s*[-.]?\s*){1,4}$/.test(p2) && p2Compact.length <= 4 && p2NoDots === p2NoDots.toUpperCase();
      const p1IsSingleGivenName = !p1.includes(" ") && p1Clean.length >= 2;

      if (p2IsInitials || p1IsSingleGivenName) {
        clean = `${p1} ${p2}`;
      } else {
        clean = `${p2} ${p1}`;
      }
    } else if (parts.length > 2) {
      clean = parts.join(" ");
    }
  }
  clean = clean.replace(/\s+/g, " ").trim();
  return { rawName: raw, cleanName: clean || raw };
}
