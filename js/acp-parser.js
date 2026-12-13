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

  return {
    kind: "imtp",
    markers: {
      baselineN: +baselineN.toFixed(1),
      baselineSdN: +sdN.toFixed(1),
      prePullDipN,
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

export function analyzeCmjSeries(series, {
  bodyMassKg = 60,
  heightMode = "flight",
  customOnsetSec = null,
  acp2Summary = null,
  metricPrefix = "cmj_fp" // 'cmj_fp' | 'abalakov_fp'
} = {}) {
  if (!series || series.length < 40) return null;

  const quietN = Math.min(80, Math.floor(series.length * 0.2));
  let bwSum = 0;
  for (let i = 0; i < quietN; i++) bwSum += series[i].fz;
  const bwForceN = bwSum / Math.max(1, quietN);
  let varSum = 0;
  for (let i = 0; i < quietN; i++) varSum += (series[i].fz - bwForceN) ** 2;
  const bwSd = Math.sqrt(varSum / Math.max(1, quietN));

  // Estimate unloaded baseline in case of minor zero-offset drift, then locate true takeoff -> landing window
  let minRoll = Infinity;
  for (let i = 0; i <= series.length - 12; i += 3) {
    let s = 0;
    for (let k = 0; k < 12; k++) s += series[i + k].fz;
    const m = s / 12;
    if (m < minRoll) minRoll = m;
  }
  const dynamicFlightThresh = Math.max(22, (Number.isFinite(minRoll) && minRoll > 0 && minRoll < 65 ? minRoll : 0) + 20);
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

  const hasNativeVel = series.slice(0, toIdx).some((p) => Math.abs(p.vel) > 0.05);
  const velArr = new Array(series.length).fill(0);
  const pwrArr = new Array(series.length).fill(0);
  const massKg = bwForceN > 200 ? bwForceN / G : (Number(bodyMassKg) || 60);

  if (hasNativeVel) {
    for (let i = 0; i < series.length; i++) {
      velArr[i] = series[i].vel;
      pwrArr[i] = series[i].pwr;
    }
  } else {
    let v = 0;
    for (let i = 1; i < series.length; i++) {
      const dt = series[i].t - series[i - 1].t;
      const a = ((series[i].fz + series[i - 1].fz) * 0.5 - bwForceN) / massKg;
      v += a * dt;
      velArr[i] = v;
      pwrArr[i] = series[i].fz * v;
    }
  }

  let vminIdx = 0;
  for (let i = 5; i < toIdx - 3; i++) {
    if (velArr[i] < velArr[vminIdx]) vminIdx = i;
  }

  let vzeroIdx = vminIdx;
  for (let i = vminIdx; i < toIdx; i++) {
    if (velArr[i] >= 0) {
      vzeroIdx = i;
      break;
    }
  }

  let onsetSec = typeof customOnsetSec === "number" && Number.isFinite(customOnsetSec) ? customOnsetSec : null;
  let onsetIdx = 0;
  if (onsetSec !== null) {
    onsetIdx = series.findIndex((p) => p.t >= onsetSec);
    if (onsetIdx < 0) onsetIdx = 0;
  } else {
    const unweightThresh = bwForceN - Math.max(15, 5 * bwSd);
    let k = vminIdx;
    while (k > 1 && series[k].fz < unweightThresh) k--;
    let guard = 0;
    while (k > 1 && guard < 25 && velArr[k] < -0.025) { k--; guard++; }
    onsetIdx = k;
    onsetSec = series[onsetIdx].t;
  }

  const tVmin = series[vminIdx].t;
  const tVzero = series[vzeroIdx].t;

  const timeEccAcc = Math.max(0, +(tVmin - onsetSec).toFixed(3));
  const timeEccDec = Math.max(0, +(tVzero - tVmin).toFixed(3));
  const timeCon = Math.max(0, +(tTakeoff - tVzero).toFixed(3));
  const timeTotal = Math.max(0.001, +(tTakeoff - onsetSec).toFixed(3));
  const timeSvaeve = +tFlight.toFixed(3);
  const ratioSvaeveTotal = +(timeSvaeve / timeTotal).toFixed(2);

  let peakFIdx = onsetIdx, peakPosPIdx = onsetIdx, peakNegPIdx = onsetIdx, peakVelTo = 0;
  for (let i = onsetIdx; i <= toIdx; i++) {
    if (series[i].fz > series[peakFIdx].fz) peakFIdx = i;
    if (pwrArr[i] > pwrArr[peakPosPIdx]) peakPosPIdx = i;
    if (pwrArr[i] < pwrArr[peakNegPIdx]) peakNegPIdx = i;
    if (velArr[i] > peakVelTo) peakVelTo = velArr[i];
  }

  const hFlightCm = +(0.5 * G * ((tFlight / 2) ** 2) * 100).toFixed(1);
  const hImpulseCm = acp2Summary?.["Jump Height"]
    ? +acp2Summary["Jump Height"].toFixed(1)
    : +(((peakVelTo ** 2) / (2 * G)) * 100).toFixed(1);

  const jumpHeightCm = heightMode === "acp2" ? hImpulseCm : hFlightCm;
  const maxForceN = Math.round(acp2Summary?.["Max Force"] ?? series[peakFIdx].fz);
  const maxPosPowerW = Math.round(acp2Summary?.["Max +Power"] ?? pwrArr[peakPosPIdx]);
  const maxNegPowerW = Math.round(acp2Summary?.["Max -Power"] ?? pwrArr[peakNegPIdx]);

  const p = metricPrefix;
  return {
    kind: "cmj",
    markers: {
      bwForceN: +bwForceN.toFixed(1),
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
      hImpulseCm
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
    }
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

  const quietN = Math.min(80, Math.floor(series.length * 0.2));
  let bwSum = 0;
  for (let i = 0; i < quietN; i++) bwSum += series[i].fz;
  const bwForceN = bwSum / Math.max(1, quietN);
  let varSum = 0;
  for (let i = 0; i < quietN; i++) varSum += (series[i].fz - bwForceN) ** 2;
  const bwSd = Math.sqrt(varSum / Math.max(1, quietN));

  // Estimate unloaded baseline in case of minor zero-offset drift, then locate true takeoff -> landing window
  let minRoll = Infinity;
  for (let i = 0; i <= series.length - 12; i += 3) {
    let s = 0;
    for (let k = 0; k < 12; k++) s += series[i + k].fz;
    const m = s / 12;
    if (m < minRoll) minRoll = m;
  }
  const dynamicFlightThresh = Math.max(22, (Number.isFinite(minRoll) && minRoll > 0 && minRoll < 65 ? minRoll : 0) + 20);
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

  const hasNativeVel = series.slice(0, toIdx).some((p) => Math.abs(p.vel) > 0.05);
  const velArr = new Array(series.length).fill(0);
  const pwrArr = new Array(series.length).fill(0);
  const massKg = bwForceN > 200 ? bwForceN / G : (Number(bodyMassKg) || 60);

  if (hasNativeVel) {
    for (let i = 0; i < series.length; i++) { velArr[i] = series[i].vel; pwrArr[i] = series[i].pwr; }
  } else {
    let v = 0;
    for (let i = 1; i < series.length; i++) {
      const dt = series[i].t - series[i - 1].t;
      const a = ((series[i].fz + series[i - 1].fz) * 0.5 - bwForceN) / massKg;
      v += a * dt;
      velArr[i] = v;
      pwrArr[i] = series[i].fz * v;
    }
  }

  // Peak force before takeoff
  let peakFIdx = 0;
  for (let i = 5; i <= toIdx; i++) {
    if (series[i].fz > series[peakFIdx].fz) peakFIdx = i;
  }

  // Concentric push-off onset: walk backwards from peakFIdx until Fz drops back to BW + max(18N, 5*SD)
  let onsetSec = typeof customOnsetSec === "number" && Number.isFinite(customOnsetSec) ? customOnsetSec : null;
  let onsetIdx = 0;
  if (onsetSec !== null) {
    onsetIdx = Math.max(0, series.findIndex((p) => p.t >= onsetSec));
  } else {
    const pushThresh = bwForceN + Math.max(18, 5 * bwSd);
    let k = peakFIdx;
    while (k > 1 && series[k].fz > pushThresh) k--;
    onsetIdx = k;
    onsetSec = series[onsetIdx].t;
  }

  // Detect any unwanted pre-jump countermovement dip > 5% BW
  let minPreF = bwForceN;
  for (let i = Math.max(0, onsetIdx - 40); i <= onsetIdx; i++) {
    if (series[i].fz < minPreF) minPreF = series[i].fz;
  }
  const sjDipN = Math.max(0, +(bwForceN - minPreF).toFixed(1));
  const hadDipWarning = sjDipN > Math.max(35, bwForceN * 0.06);

  let peakPosPIdx = onsetIdx, peakVelTo = 0;
  for (let i = onsetIdx; i <= toIdx; i++) {
    if (pwrArr[i] > pwrArr[peakPosPIdx]) peakPosPIdx = i;
    if (velArr[i] > peakVelTo) peakVelTo = velArr[i];
  }

  const timeCon = Math.max(0.01, +(tTakeoff - onsetSec).toFixed(3));
  const timeSvaeve = +tFlight.toFixed(3);
  const ratioSvaeveCon = +(timeSvaeve / timeCon).toFixed(2);

  const hFlightCm = +(0.5 * G * ((tFlight / 2) ** 2) * 100).toFixed(1);
  const hImpulseCm = acp2Summary?.["Jump Height"]
    ? +acp2Summary["Jump Height"].toFixed(1)
    : +(((peakVelTo ** 2) / (2 * G)) * 100).toFixed(1);

  const jumpHeightCm = heightMode === "acp2" ? hImpulseCm : hFlightCm;
  const maxForceN = Math.round(acp2Summary?.["Max Force"] ?? series[peakFIdx].fz);
  const maxPosPowerW = Math.round(acp2Summary?.["Max +Power"] ?? pwrArr[peakPosPIdx]);

  return {
    kind: "sj",
    markers: {
      bwForceN: +bwForceN.toFixed(1),
      onsetSec: +onsetSec.toFixed(3),
      takeoffSec: +tTakeoff.toFixed(3),
      landingSec: +tLanding.toFixed(3),
      peakForceSec: +series[peakFIdx].t.toFixed(3),
      peakForceN: +series[peakFIdx].fz.toFixed(1),
      peakPosPowerSec: +series[peakPosPIdx].t.toFixed(3),
      peakPosPowerW: Math.round(pwrArr[peakPosPIdx]),
      hadDipWarning,
      sjDipN,
      hFlightCm,
      hImpulseCm
    },
    metrics: {
      sj_fp_height: jumpHeightCm,
      sj_fp_time_con: timeCon,
      sj_fp_time_flight: timeSvaeve,
      sj_fp_flight_con_ratio: ratioSvaeveCon,
      sj_fp_max_force_n: maxForceN,
      sj_fp_max_pos_power: maxPosPowerW
    }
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
      hAcp2Cm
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
