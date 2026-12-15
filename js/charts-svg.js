// js/charts-svg.js — Biomekaniske SVG-grafer med visuelle analyse-streger (IMTP RFD, CMJ faser, DJ kontakt/svæv), Sparklines & Scatterplots
import { decodeCompactSeries, analyzeForceTrial } from "./acp-parser.js?v=69";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Kollisionsfri placering af top-labels over lodrette fasestreger (2 etager + vandret skub + pæn lederstreg)
function renderCollisionFreeTopMarkers(items, { minLeft, maxRight, topPlotY }) {
  if (!Array.isArray(items) || !items.length) return "";
  const sorted = [...items]
    .filter((it) => Number.isFinite(it.x))
    .sort((a, b) => a.x - b.x);
  if (!sorted.length) return "";

  const rowEndX = [-Infinity, -Infinity];
  const rowGap = 6;
  const placed = sorted.map((it) => {
    const estW = Math.max(36, Math.round(String(it.label || "").length * 5.9 + 11));
    let cx = Math.max(minLeft + estW / 2, Math.min(maxRight - estW / 2, it.x));
    let row = 0;

    if (cx - estW / 2 >= rowEndX[0] + rowGap) {
      row = 0;
    } else if (cx - estW / 2 >= rowEndX[1] + rowGap) {
      row = 1;
    } else {
      row = rowEndX[0] <= rowEndX[1] ? 0 : 1;
      cx = Math.min(maxRight - estW / 2, rowEndX[row] + rowGap + estW / 2);
    }
    rowEndX[row] = Math.max(rowEndX[row], cx + estW / 2);
    return { ...it, cx, estW, row };
  });

  // Hvis sidste label blev presset helt ud mod højre kant, skub overlappende naboer på samme række lidt mod venstre
  for (let r = 0; r <= 1; r++) {
    const rowItems = placed.filter((p) => p.row === r);
    for (let i = rowItems.length - 2; i >= 0; i--) {
      const cur = rowItems[i];
      const nxt = rowItems[i + 1];
      const maxCurCx = nxt.cx - nxt.estW / 2 - rowGap - cur.estW / 2;
      if (cur.cx > maxCurCx) {
        cur.cx = Math.max(minLeft + cur.estW / 2, maxCurCx);
      }
    }
  }

  let svg = "";
  for (const p of placed) {
    // Række 0 ligger tættest på grafen (nederst i topmargin), række 1 ligger en etage højere
    const boxY = p.row === 0 ? topPlotY - 17 : topPlotY - 34;
    const boxH = 14.5;
    const boxBottom = boxY + boxH;
    const fillBg = p.pillFill || "#ffffff";
    const strokeCol = p.pillStroke || p.stroke || "#cbd5e1";
    const textCol = p.textColor || "#0f1d2d";

    if (p.row === 1 || Math.abs(p.cx - p.x) > 3.5) {
      svg += `<path d="M${p.cx.toFixed(1)},${boxBottom.toFixed(1)} L${p.x.toFixed(1)},${topPlotY.toFixed(1)}" fill="none" stroke="${p.stroke || textCol}" stroke-width="1.15" stroke-opacity="0.72"/>`;
    }
    svg += `
      <rect x="${(p.cx - p.estW / 2).toFixed(1)}" y="${boxY.toFixed(1)}" width="${p.estW}" height="${boxH}" rx="3.5" fill="${fillBg}" fill-opacity="0.96" stroke="${strokeCol}" stroke-width="1"/>
      <text x="${p.cx.toFixed(1)}" y="${(boxY + 10.4).toFixed(1)}" text-anchor="middle" font-size="9.4" font-weight="800" fill="${textCol}">${esc(p.label)}</text>
    `;
  }
  return svg;
}

export function renderForceCurveSvg(trial, {
  bodyMassKg = 60,
  heightMode = "flight",
  addBodyWeight = false,
  showPowerOverlay = true,
  width = 860,
  height = 376
} = {}) {
  if (!trial) return `<div class="help-text">Intet forsøg valgt.</div>`;
  const series = Array.isArray(trial.series) && trial.series.length
    ? trial.series
    : decodeCompactSeries(trial.rowsEncoded || []);
  if (series.length < 10) return `<div class="help-text">Ingen rå kurvedata på dette forsøg.</div>`;

  const analysis = analyzeForceTrial(trial, { bodyMassKg, heightMode, addBodyWeight, moduleId: trial.moduleId || "" });
  const mk = analysis?.markers || {};
  const kind = analysis?.kind || trial.kind || "cmj";
  const offsetN = Number(mk.offsetN) || 0;
  const hasRightPowerAxis = Boolean(showPowerOverlay && kind !== "imtp");

  const padL = 74;
  const padR = hasRightPowerAxis ? 76 : 26;
  const padT = 40;
  const padB = 50;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const tMin = series[0].t;
  const tMax = series[series.length - 1].t || 1;

  const calPwr = Array.isArray(analysis?.calPwrArr) && analysis.calPwrArr.length === series.length
    ? analysis.calPwrArr
    : null;

  let fMin = 0, fMax = 500, pMin = -500, pMax = 1000;
  for (let idx = 0; idx < series.length; idx++) {
    const pt = series[idx];
    const f = pt.fz + offsetN;
    const pw = calPwr ? calPwr[idx] : pt.pwr;
    if (f < fMin) fMin = f;
    if (f > fMax) fMax = f;
    if (pw < pMin) pMin = pw;
    if (pw > pMax) pMax = pw;
  }
  fMin = Math.min(0, Math.floor(fMin / 100) * 100);
  fMax = Math.ceil((fMax * 1.12) / 200) * 200;
  pMin = Math.floor((pMin * 1.1) / 500) * 500;
  pMax = Math.ceil((pMax * 1.12) / 500) * 500;

  const xOf = (t) => padL + ((t - tMin) / Math.max(0.001, tMax - tMin)) * plotW;
  const yOfF = (f) => padT + plotH - ((f - fMin) / Math.max(1, fMax - fMin)) * plotH;
  const yOfP = (p) => padT + plotH - ((p - pMin) / Math.max(1, pMax - pMin)) * plotH;

  let gridSvg = "";
  const yTicks = 5;
  for (let i = 0; i <= yTicks; i++) {
    const fVal = fMin + ((fMax - fMin) * i) / yTicks;
    const yy = yOfF(fVal);
    gridSvg += `<line x1="${padL}" y1="${yy.toFixed(1)}" x2="${width - padR}" y2="${yy.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`;
    gridSvg += `<text x="${padL - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end" font-size="10.8" fill="#64748b" font-family="monospace">${Math.round(fVal)} N</text>`;
    if (hasRightPowerAxis) {
      const pVal = pMin + ((pMax - pMin) * i) / yTicks;
      gridSvg += `<text x="${width - padR + 8}" y="${(yy + 4).toFixed(1)}" text-anchor="start" font-size="10.5" fill="#9333ea" font-family="monospace">${Math.round(pVal)} W</text>`;
    }
  }

  const xStep = tMax - tMin > 4.5 ? 0.5 : 0.25;
  const xTickBaselineY = padT + plotH + 17;
  for (let t = Math.ceil(tMin / xStep) * xStep; t <= tMax + 0.001; t += xStep) {
    const xx = xOf(t);
    gridSvg += `<line x1="${xx.toFixed(1)}" y1="${padT}" x2="${xx.toFixed(1)}" y2="${padT + plotH}" stroke="#f1f5f9" stroke-width="1"/>`;
    gridSvg += `<text x="${xx.toFixed(1)}" y="${xTickBaselineY.toFixed(1)}" text-anchor="middle" font-size="10.8" fill="#64748b" font-family="monospace">${t.toFixed(2)}s</text>`;
  }

  // Tydelige aksetitler på både X-aksen, venstre Y-akse (Kraft) og evt. højre Y-akse (Power)
  const leftAxisCenterY = padT + plotH / 2;
  const rightAxisCenterY = padT + plotH / 2;
  const axisTitlesSvg = `
    <text x="${(padL + plotW / 2).toFixed(1)}" y="${(height - 7).toFixed(1)}" text-anchor="middle" font-size="11.2" font-weight="800" fill="#334155">Tid (sekunder, s)</text>
    <text x="15" y="${leftAxisCenterY.toFixed(1)}" text-anchor="middle" font-size="11.2" font-weight="800" fill="#0f5c8a" transform="rotate(-90 15 ${leftAxisCenterY.toFixed(1)})">Lodret kraft, Fz (N)</text>
    ${hasRightPowerAxis ? `
      <text x="${(width - 13).toFixed(1)}" y="${rightAxisCenterY.toFixed(1)}" text-anchor="middle" font-size="11.2" font-weight="800" fill="#7e22ce" transform="rotate(90 ${(width - 13).toFixed(1)} ${rightAxisCenterY.toFixed(1)})">Mekanisk effekt, Power (W)</text>
    ` : ""}
  `;

  // Hjælper til læsbar Max Force-boks inde på grafen (skifter automatisk til venstre ved pladsmangel)
  const renderMaxForceCallout = (xPf, yPf, maxValN, prefix = "Max F") => {
    const txt = `${prefix}: ${Math.round(maxValN || 0)} N`;
    const boxW = Math.round(txt.length * 6.3 + 12);
    const placeLeft = xPf + 8 + boxW > width - padR - 4;
    const bx = placeLeft ? Math.max(padL + 4, xPf - 8 - boxW) : xPf + 8;
    const by = Math.max(padT + 4, Math.min(padT + plotH - 20, yPf - 16));
    return `
      <rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${boxW}" height="16" rx="4" fill="#ffffff" fill-opacity="0.9" stroke="#bae6fd" stroke-width="1"/>
      <text x="${(bx + 6).toFixed(1)}" y="${(by + 11.5).toFixed(1)}" font-size="10.3" font-weight="800" fill="#0f5c8a">${esc(txt)}</text>
    `;
  };

  let overlaysSvg = "";
  let topMarkersSvg = "";

  if (kind === "imtp") {
    const x0 = xOf(mk.onsetSec ?? 0);
    const x100 = xOf(mk.t100Sec ?? 0.1);
    const x250 = xOf(mk.t250Sec ?? 0.25);
    const xPeak = xOf(mk.peakSec ?? 1);
    const yBase = yOfF((mk.baselineN ?? 0) + offsetN);
    const y0 = yOfF(mk.f0 ?? 0);
    const y100 = yOfF(mk.f100 ?? 0);
    const y250 = yOfF(mk.f250 ?? 0);
    const yPeak = yOfF(mk.peakForcePlotN ?? 0);

    overlaysSvg += `
      <rect x="${x0.toFixed(1)}" y="${padT}" width="${Math.max(1, x100 - x0).toFixed(1)}" height="${plotH}" fill="#fef08a" fill-opacity="0.32"/>
      <rect x="${x100.toFixed(1)}" y="${padT}" width="${Math.max(1, x250 - x100).toFixed(1)}" height="${plotH}" fill="#fed7aa" fill-opacity="0.28"/>
      <line x1="${padL}" y1="${yBase.toFixed(1)}" x2="${width - padR}" y2="${yBase.toFixed(1)}" stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="4 4"/>
      <line x1="${x0.toFixed(1)}" y1="${padT}" x2="${x0.toFixed(1)}" y2="${padT + plotH}" stroke="#dc2626" stroke-width="2"/>
      <line x1="${x100.toFixed(1)}" y1="${padT}" x2="${x100.toFixed(1)}" y2="${padT + plotH}" stroke="#d97706" stroke-width="1.5" stroke-dasharray="4 3"/>
      <line x1="${x250.toFixed(1)}" y1="${padT}" x2="${x250.toFixed(1)}" y2="${padT + plotH}" stroke="#ea580c" stroke-width="1.5" stroke-dasharray="4 3"/>
      <line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x100.toFixed(1)}" y2="${y100.toFixed(1)}" stroke="#16a34a" stroke-width="2.6"/>
      <line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x250.toFixed(1)}" y2="${y250.toFixed(1)}" stroke="#f97316" stroke-width="2.2" stroke-dasharray="5 3"/>
      <circle cx="${x0.toFixed(1)}" cy="${y0.toFixed(1)}" r="4.5" fill="#dc2626" stroke="#fff" stroke-width="1.5"/>
      <circle cx="${x100.toFixed(1)}" cy="${y100.toFixed(1)}" r="4.5" fill="#16a34a" stroke="#fff" stroke-width="1.5"/>
      <circle cx="${x250.toFixed(1)}" cy="${y250.toFixed(1)}" r="4.5" fill="#f97316" stroke="#fff" stroke-width="1.5"/>
      <line x1="${xPeak.toFixed(1)}" y1="${padT}" x2="${xPeak.toFixed(1)}" y2="${padT + plotH}" stroke="#0f5c8a" stroke-width="1.5" stroke-dasharray="3 3"/>
      <circle cx="${xPeak.toFixed(1)}" cy="${yPeak.toFixed(1)}" r="5.5" fill="#0f5c8a" stroke="#fff" stroke-width="2"/>
      ${renderMaxForceCallout(xPeak, yPeak, analysis?.metrics?.imtp_max_force_n, "Max")}
    `;
    topMarkersSvg = renderCollisionFreeTopMarkers([
      { x: x0, label: `t0 ${Number(mk.onsetSec).toFixed(2)}s`, textColor: "#ffffff", pillFill: "#dc2626", pillStroke: "#b91c1c", stroke: "#dc2626" },
      { x: x100, label: "+100ms", textColor: "#92400e", pillFill: "#fef3c7", pillStroke: "#f59e0b", stroke: "#d97706" },
      { x: x250, label: "+250ms", textColor: "#9a3412", pillFill: "#ffedd5", pillStroke: "#fb923c", stroke: "#ea580c" }
    ], { minLeft: padL, maxRight: width - padR, topPlotY: padT });
  } else if (kind === "cmj") {
    const xOn = xOf(mk.onsetSec ?? 0);
    const xVm = xOf(mk.vminSec ?? 0);
    const xVz = xOf(mk.vzeroSec ?? 0);
    const xTo = xOf(mk.takeoffSec ?? 0);
    const xLa = xOf(mk.landingSec ?? 0);
    const yBw = yOfF(mk.bwForceN ?? 600);
    const xPf = xOf(mk.peakForceSec ?? 0);
    const yPf = yOfF(mk.peakForceN ?? 0);

    overlaysSvg += `
      <rect x="${xOn.toFixed(1)}" y="${padT}" width="${Math.max(0, xVm - xOn).toFixed(1)}" height="${plotH}" fill="#fef08a" fill-opacity="0.34"/>
      <rect x="${xVm.toFixed(1)}" y="${padT}" width="${Math.max(0, xVz - xVm).toFixed(1)}" height="${plotH}" fill="#fed7aa" fill-opacity="0.34"/>
      <rect x="${xVz.toFixed(1)}" y="${padT}" width="${Math.max(0, xTo - xVz).toFixed(1)}" height="${plotH}" fill="#bae6fd" fill-opacity="0.36"/>
      <rect x="${xTo.toFixed(1)}" y="${padT}" width="${Math.max(0, xLa - xTo).toFixed(1)}" height="${plotH}" fill="#bbf7d0" fill-opacity="0.34"/>
      <line x1="${padL}" y1="${yBw.toFixed(1)}" x2="${width - padR}" y2="${yBw.toFixed(1)}" stroke="#64748b" stroke-width="1.3" stroke-dasharray="5 4"/>
      <text x="${padL + 6}" y="${(yBw - 5).toFixed(1)}" font-size="10.5" font-weight="700" fill="#475569">BW ${Math.round(mk.bwForceN || 0)} N</text>
      <line x1="${xOn.toFixed(1)}" y1="${padT}" x2="${xOn.toFixed(1)}" y2="${padT + plotH}" stroke="#ca8a04" stroke-width="1.8"/>
      <line x1="${xVm.toFixed(1)}" y1="${padT}" x2="${xVm.toFixed(1)}" y2="${padT + plotH}" stroke="#ea580c" stroke-width="1.6" stroke-dasharray="4 3"/>
      <text x="${xVm.toFixed(1)}" y="${padT + 14}" text-anchor="middle" font-size="9.3" font-weight="800" fill="#9a3412">EccDec</text>
      <line x1="${xVz.toFixed(1)}" y1="${padT}" x2="${xVz.toFixed(1)}" y2="${padT + plotH}" stroke="#0284c7" stroke-width="1.8"/>
      <line x1="${xTo.toFixed(1)}" y1="${padT}" x2="${xTo.toFixed(1)}" y2="${padT + plotH}" stroke="#16a34a" stroke-width="2"/>
      <line x1="${xLa.toFixed(1)}" y1="${padT}" x2="${xLa.toFixed(1)}" y2="${padT + plotH}" stroke="#15803d" stroke-width="1.8" stroke-dasharray="4 3"/>
      <circle cx="${xPf.toFixed(1)}" cy="${yPf.toFixed(1)}" r="5" fill="#0f5c8a" stroke="#fff" stroke-width="1.8"/>
      ${renderMaxForceCallout(xPf, yPf, analysis?.metrics?.cmj_fp_max_force_n || analysis?.metrics?.abalakov_fp_max_force_n)}
    `;
    topMarkersSvg = renderCollisionFreeTopMarkers([
      { x: xOn, label: "Start", textColor: "#854d0e", pillFill: "#fef9c3", pillStroke: "#eab308", stroke: "#ca8a04" },
      { x: xVz, label: "Bund (v=0)", textColor: "#075985", pillFill: "#e0f2fe", pillStroke: "#38bdf8", stroke: "#0284c7" },
      { x: xTo, label: "Take-off", textColor: "#166534", pillFill: "#dcfce7", pillStroke: "#4ade80", stroke: "#16a34a" },
      { x: xLa, label: "Landing", textColor: "#166534", pillFill: "#f0fdf4", pillStroke: "#86efac", stroke: "#15803d" }
    ], { minLeft: padL, maxRight: width - padR, topPlotY: padT });
  } else if (kind === "sj") {
    const xOn = xOf(mk.onsetSec ?? 0);
    const xTo = xOf(mk.takeoffSec ?? 0);
    const xLa = xOf(mk.landingSec ?? 0);
    const yBw = yOfF(mk.bwForceN ?? 600);
    const xPf = xOf(mk.peakForceSec ?? 0);
    const yPf = yOfF(mk.peakForceN ?? 0);

    overlaysSvg += `
      <rect x="${xOn.toFixed(1)}" y="${padT}" width="${Math.max(0, xTo - xOn).toFixed(1)}" height="${plotH}" fill="#bae6fd" fill-opacity="0.38"/>
      <rect x="${xTo.toFixed(1)}" y="${padT}" width="${Math.max(0, xLa - xTo).toFixed(1)}" height="${plotH}" fill="#bbf7d0" fill-opacity="0.34"/>
      <line x1="${padL}" y1="${yBw.toFixed(1)}" x2="${width - padR}" y2="${yBw.toFixed(1)}" stroke="#64748b" stroke-width="1.3" stroke-dasharray="5 4"/>
      <text x="${padL + 6}" y="${(yBw - 5).toFixed(1)}" font-size="10.5" font-weight="700" fill="#475569">BW ${Math.round(mk.bwForceN || 0)} N</text>
      <line x1="${xOn.toFixed(1)}" y1="${padT}" x2="${xOn.toFixed(1)}" y2="${padT + plotH}" stroke="#0284c7" stroke-width="2"/>
      <line x1="${xTo.toFixed(1)}" y1="${padT}" x2="${xTo.toFixed(1)}" y2="${padT + plotH}" stroke="#16a34a" stroke-width="2"/>
      <line x1="${xLa.toFixed(1)}" y1="${padT}" x2="${xLa.toFixed(1)}" y2="${padT + plotH}" stroke="#15803d" stroke-width="1.8" stroke-dasharray="4 3"/>
      <circle cx="${xPf.toFixed(1)}" cy="${yPf.toFixed(1)}" r="5" fill="#0f5c8a" stroke="#fff" stroke-width="1.8"/>
      ${renderMaxForceCallout(xPf, yPf, analysis?.metrics?.sj_fp_max_force_n)}
    `;
    topMarkersSvg = renderCollisionFreeTopMarkers([
      { x: xOn, label: "Afsæt start", textColor: "#075985", pillFill: "#e0f2fe", pillStroke: "#38bdf8", stroke: "#0284c7" },
      { x: xTo, label: "Take-off", textColor: "#166534", pillFill: "#dcfce7", pillStroke: "#4ade80", stroke: "#16a34a" },
      { x: xLa, label: "Landing", textColor: "#166534", pillFill: "#f0fdf4", pillStroke: "#86efac", stroke: "#15803d" }
    ], { minLeft: padL, maxRight: width - padR, topPlotY: padT });
  } else if (kind === "dj") {
    const xIc = xOf(mk.icSec ?? 0);
    const xVz = xOf(mk.vzeroSec ?? 0);
    const xTo = xOf(mk.takeoffSec ?? 0);
    const xLa = xOf(mk.landingSec ?? 0);
    const xPf = xOf(mk.peakForceSec ?? 0);
    const yPf = yOfF(mk.peakForceN ?? 0);

    overlaysSvg += `
      <rect x="${xIc.toFixed(1)}" y="${padT}" width="${Math.max(0, xTo - xIc).toFixed(1)}" height="${plotH}" fill="#bae6fd" fill-opacity="0.38"/>
      <rect x="${xTo.toFixed(1)}" y="${padT}" width="${Math.max(0, xLa - xTo).toFixed(1)}" height="${plotH}" fill="#bbf7d0" fill-opacity="0.34"/>
      <line x1="${xIc.toFixed(1)}" y1="${padT}" x2="${xIc.toFixed(1)}" y2="${padT + plotH}" stroke="#0284c7" stroke-width="2"/>
      <line x1="${xVz.toFixed(1)}" y1="${padT}" x2="${xVz.toFixed(1)}" y2="${padT + plotH}" stroke="#6366f1" stroke-width="1.4" stroke-dasharray="3 3"/>
      <line x1="${xTo.toFixed(1)}" y1="${padT}" x2="${xTo.toFixed(1)}" y2="${padT + plotH}" stroke="#16a34a" stroke-width="2"/>
      <line x1="${xLa.toFixed(1)}" y1="${padT}" x2="${xLa.toFixed(1)}" y2="${padT + plotH}" stroke="#15803d" stroke-width="1.8" stroke-dasharray="4 3"/>
      <circle cx="${xPf.toFixed(1)}" cy="${yPf.toFixed(1)}" r="5" fill="#0f5c8a" stroke="#fff" stroke-width="1.8"/>
      ${renderMaxForceCallout(xPf, yPf, analysis?.metrics?.dj_max_force_n)}
    `;
    topMarkersSvg = renderCollisionFreeTopMarkers([
      { x: xIc, label: "Kontakt", textColor: "#075985", pillFill: "#e0f2fe", pillStroke: "#38bdf8", stroke: "#0284c7" },
      { x: xTo, label: "Take-off", textColor: "#166534", pillFill: "#dcfce7", pillStroke: "#4ade80", stroke: "#16a34a" },
      { x: xLa, label: "Landing", textColor: "#166534", pillFill: "#f0fdf4", pillStroke: "#86efac", stroke: "#15803d" }
    ], { minLeft: padL, maxRight: width - padR, topPlotY: padT });
  }

  const fPoints = series.map((pt) => `${xOf(pt.t).toFixed(1)},${yOfF(pt.fz + offsetN).toFixed(1)}`).join(" ");
  let pwrSvg = "";
  if (hasRightPowerAxis) {
    const pPoints = series.map((pt, idx) => `${xOf(pt.t).toFixed(1)},${yOfP(calPwr ? calPwr[idx] : pt.pwr).toFixed(1)}`).join(" ");
    pwrSvg = `<polyline fill="none" stroke="#9333ea" stroke-width="1.6" stroke-opacity="0.78" stroke-dasharray="3 2" points="${pPoints}"/>`;
    if (mk.peakPosPowerSec) {
      pwrSvg += `<circle cx="${xOf(mk.peakPosPowerSec).toFixed(1)}" cy="${yOfP(mk.peakPosPowerW || 0).toFixed(1)}" r="4.2" fill="#9333ea" stroke="#fff" stroke-width="1.4"/>`;
    }
  }

  return `
    <svg class="svg-chart force-interactive-svg" viewBox="0 0 ${width} ${height}" data-tmin="${tMin}" data-tmax="${tMax}" data-padl="${padL}" data-plotw="${plotW}" data-width="${width}">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#cbd5e1" stroke-width="1"/>
      ${gridSvg}
      ${axisTitlesSvg}
      ${overlaysSvg}
      ${pwrSvg}
      <polyline fill="none" stroke="#0f5c8a" stroke-width="2.35" stroke-linejoin="round" points="${fPoints}"/>
      ${topMarkersSvg}
    </svg>
  `;
}

export function renderMiniSparkBars(values, { dir = "higher", width = 94, height = 24 } = {}) {
  const nums = values.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null));
  const pts = [];
  nums.forEach((v, idx) => {
    if (v !== null) pts.push({ idx, v });
  });
  if (pts.length < 2) return "";

  const firstV = pts[0].v;
  const lastV = pts[pts.length - 1].v;
  const diff = lastV - firstV;
  const pct = firstV !== 0 ? (diff / Math.abs(firstV)) * 100 : 0;

  let strokeColor = "#475569";
  let endFill = "#475569";
  if (Math.abs(pct) >= 0.4 && dir !== "neutral") {
    const isGood = dir === "lower" ? diff < 0 : diff > 0;
    strokeColor = isGood ? "#16a34a" : "#dc2626";
    endFill = strokeColor;
  } else if (dir === "neutral") {
    strokeColor = "#0f5c8a";
    endFill = "#0f5c8a";
  }

  const minRaw = Math.min(...pts.map((p) => p.v));
  const maxRaw = Math.max(...pts.map((p) => p.v));
  const midV = (minRaw + maxRaw) / 2;
  const minHalfSpan = Math.max(Math.abs(midV) * (dir === "neutral" ? 0.08 : 0.05), 1e-4);
  const halfSpan = Math.max((maxRaw - minRaw) / 2 * 1.18, minHalfSpan);
  const yMin = midV - halfSpan;
  const yMax = midV + halfSpan;

  const padL = 7, padR = 16, padT = 4, padB = 4;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const nSlots = Math.max(2, nums.length);

  const xOf = (idx) => padL + (idx / (nSlots - 1)) * plotW;
  const yOf = (v) => padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  const baseY = yOf(firstV);
  const polyPts = pts.map((p) => `${xOf(p.idx).toFixed(1)},${yOf(p.v).toFixed(1)}`).join(" ");

  let arrow = "";
  if (Math.abs(pct) >= 0.4) {
    const up = diff > 0;
    const ax = width - 6;
    const ay = height / 2;
    arrow = up
      ? `<path d="M${ax - 3.2},${ay + 2.2} L${ax},${ay - 2.5} L${ax + 3.2},${ay + 2.2}" fill="none" stroke="${endFill}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="M${ax - 3.2},${ay - 2.2} L${ax},${ay + 2.5} L${ax + 3.2},${ay - 2.2}" fill="none" stroke="${endFill}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else {
    arrow = `<line x1="${width - 9}" y1="${height / 2}" x2="${width - 3}" y2="${height / 2}" stroke="#94a3b8" stroke-width="1.6" stroke-linecap="round"/>`;
  }

  const dots = pts.map((p, i) => {
    const cx = xOf(p.idx).toFixed(1);
    const cy = yOf(p.v).toFixed(1);
    const isLast = i === pts.length - 1;
    return isLast
      ? `<circle cx="${cx}" cy="${cy}" r="3.2" fill="${endFill}" stroke="#ffffff" stroke-width="1.2"/>`
      : `<circle cx="${cx}" cy="${cy}" r="2.2" fill="#ffffff" stroke="${strokeColor}" stroke-width="1.4"/>`;
  }).join("");

  return `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="display:inline-block;vertical-align:middle;">
      <line x1="${padL}" y1="${baseY.toFixed(1)}" x2="${padL + plotW}" y2="${baseY.toFixed(1)}" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="2 2"/>
      <polyline points="${polyPts}" fill="none" stroke="${strokeColor}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
      ${dots}
      ${arrow}
    </svg>
  `;
}

export function renderScatterPlotSvg(points, { xLabel = "X", yLabel = "Y", width = 680, height = 310 } = {}) {
  if (!points || points.length < 2) {
    return `<div class="help-text">Vælg mindst 2 målinger med gyldige værdier for at vise scatterplot.</div>`;
  }
  const padL = 58, padR = 24, padT = 22, padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  let minX = Math.min(...xs), maxX = Math.max(...xs);
  let minY = Math.min(...ys), maxY = Math.max(...ys);
  const dx = (maxX - minX) * 0.1 || 1;
  const dy = (maxY - minY) * 0.12 || 1;
  minX -= dx; maxX += dx;
  minY -= dy; maxY += dy;

  const xOf = (x) => padL + ((x - minX) / (maxX - minX)) * plotW;
  const yOf = (y) => padT + plotH - ((y - minY) / (maxY - minY)) * plotH;

  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const yv = minY + ((maxY - minY) * i) / 4;
    const yy = yOf(yv);
    grid += `<line x1="${padL}" y1="${yy.toFixed(1)}" x2="${width - padR}" y2="${yy.toFixed(1)}" stroke="#e2e8f0"/>`;
    grid += `<text x="${padL - 7}" y="${(yy + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="monospace">${yv.toFixed(1)}</text>`;
    const xv = minX + ((maxX - minX) * i) / 4;
    const xx = xOf(xv);
    grid += `<line x1="${xx.toFixed(1)}" y1="${padT}" x2="${xx.toFixed(1)}" y2="${padT + plotH}" stroke="#f1f5f9"/>`;
    grid += `<text x="${xx.toFixed(1)}" y="${height - 18}" text-anchor="middle" font-size="10.5" fill="#64748b" font-family="monospace">${xv.toFixed(1)}</text>`;
  }

  const n = points.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (const p of points) { num += (p.x - meanX) * (p.y - meanY); den += (p.x - meanX) ** 2; }
  let trendSvg = "";
  if (den > 1e-9) {
    const slope = num / den;
    const inter = meanY - slope * meanX;
    trendSvg = `<line x1="${xOf(minX).toFixed(1)}" y1="${yOf(slope * minX + inter).toFixed(1)}" x2="${xOf(maxX).toFixed(1)}" y2="${yOf(slope * maxX + inter).toFixed(1)}" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="5 4"/>`;
  }

  const dots = points.map((p) => `
    <g class="scatter-dot-hit" data-athid="${esc(p.athleteId)}" data-testid="${esc(p.testId)}" data-tip="${esc(`${p.name} (${p.date}): ${p.x.toFixed(2)} / ${p.y.toFixed(2)}`)}" style="cursor:pointer;">
      <circle cx="${xOf(p.x).toFixed(1)}" cy="${yOf(p.y).toFixed(1)}" r="10" fill="transparent"/>
      <circle class="scatter-dot-vis" cx="${xOf(p.x).toFixed(1)}" cy="${yOf(p.y).toFixed(1)}" r="5.2" fill="${p.sex === "Kvinde" ? "#db2777" : "#0284c7"}" fill-opacity="0.82" stroke="#ffffff" stroke-width="1.4"/>
    </g>
  `).join("");

  return `
    <svg class="svg-chart" viewBox="0 0 ${width} ${height}">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#cbd5e1"/>
      ${grid}
      ${trendSvg}
      ${dots}
      <text x="${padL + plotW / 2}" y="${height - 3}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#334155">${esc(xLabel)}</text>
      <text x="14" y="${padT + plotH / 2}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#334155" transform="rotate(-90 14 ${padT + plotH / 2})">${esc(yLabel)}</text>
    </svg>
  `;
}


// ==================== TEAM LONGITUDINAL TRAJECTORY + MEAN ± SD BAND SVG ====================
export function renderTeamTrajectorySvg(roundsSeries, {
  metricLabel = "",
  unit = "",
  dec = 1,
  dir = "higher",
  width = 640,
  height = 290,
  maxSpaghettiAthletes = 100
} = {}) {
  // roundsSeries: [{ key, label, mean, sd, median, min, max, n, athleteVals: [{ id, name, val }] }]
  const validRounds = (roundsSeries || []).filter((r) => r.n > 0 && typeof r.mean === "number");
  if (!validRounds.length) {
    return `<div class="help-text">Ingen målinger for den valgte parameter på disse testrunder endnu.</div>`;
  }

  const padL = 56, padR = 24, padT = 26, padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals = [];
  validRounds.forEach((r) => {
    r.athleteVals.forEach((av) => allVals.push(av.val));
    if (typeof r.mean === "number" && typeof r.sd === "number") {
      allVals.push(r.mean - r.sd, r.mean + r.sd);
    }
  });
  let minY = Math.min(...allVals);
  let maxY = Math.max(...allVals);
  const padY = (maxY - minY) * 0.16 || Math.abs(maxY) * 0.08 || 1;
  minY -= padY;
  maxY += padY;

  const xOf = (idx) => validRounds.length === 1
    ? padL + plotW / 2
    : padL + (idx / (validRounds.length - 1)) * plotW;
  const yOf = (v) => padT + plotH - ((v - minY) / Math.max(1e-6, maxY - minY)) * plotH;

  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const yv = minY + ((maxY - minY) * i) / 4;
    const yy = yOf(yv);
    grid += `<line x1="${padL}" y1="${yy.toFixed(1)}" x2="${width - padR}" y2="${yy.toFixed(1)}" stroke="#e2e8f0"/>`;
    grid += `<text x="${padL - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="monospace">${yv.toFixed(dec).replace(".", ",")}</text>`;
  }

  // SD shaded band across rounds
  let sdBandSvg = "";
  if (validRounds.length >= 2) {
    const upperPts = validRounds.map((r, i) => `${xOf(i).toFixed(1)},${yOf(r.mean + (r.sd || 0)).toFixed(1)}`);
    const lowerPts = [...validRounds].reverse().map((r, revI) => {
      const i = validRounds.length - 1 - revI;
      return `${xOf(i).toFixed(1)},${yOf(r.mean - (r.sd || 0)).toFixed(1)}`;
    });
    sdBandSvg = `<polygon points="${[...upperPts, ...lowerPts].join(" ")}" fill="#0284c7" fill-opacity="0.11"/>`;
  }

  // Individual athlete spaghetti lines
  const byAth = new Map();
  validRounds.forEach((r, rIdx) => {
    r.athleteVals.forEach((av) => {
      if (!byAth.has(av.id)) byAth.set(av.id, { name: av.name, pts: [] });
      byAth.get(av.id).pts.push({ rIdx, val: av.val, rLabel: r.label });
    });
  });

  let spaghettiSvg = "";
  const omitSpaghetti = byAth.size > maxSpaghettiAthletes;
  if (!omitSpaghetti) {
    for (const [athId, info] of byAth.entries()) {
      if (info.pts.length >= 2) {
        const firstV = info.pts[0].val;
        const lastV = info.pts[info.pts.length - 1].val;
        const improved = dir === "lower" ? lastV < firstV : dir === "higher" ? lastV > firstV : true;
        const col = improved ? "#16a34a" : "#94a3b8";
        const poly = info.pts.map((p) => `${xOf(p.rIdx).toFixed(1)},${yOf(p.val).toFixed(1)}`).join(" ");
        spaghettiSvg += `<polyline fill="none" stroke="${col}" stroke-width="1.35" stroke-opacity="0.34" points="${poly}"/>`;
      }
      for (const p of info.pts) {
        spaghettiSvg += `
          <circle class="team-traj-dot" data-athid="${esc(athId)}" data-tip="${esc(`${info.name} (${p.rLabel}): ${p.val.toFixed(dec).replace(".", ",")} ${unit}`)}" cx="${xOf(p.rIdx).toFixed(1)}" cy="${yOf(p.val).toFixed(1)}" r="3.6" fill="#0284c7" fill-opacity="0.55" style="cursor:pointer;"/>
        `;
      }
    }
  } else {
    spaghettiSvg = `<text x="${padL + 8}" y="${padT + 14}" font-size="10.2" font-weight="700" fill="#64748b">Viser Gennemsnit ± SD (${byAth.size} udøvere — vælg et enkelt hold for individuelle elev-streger)</text>`;
  }

  // Bold Team Mean Curve + Labels
  const meanPoly = validRounds.length >= 2
    ? `<polyline fill="none" stroke="#0f1d2d" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" points="${validRounds.map((r, i) => `${xOf(i).toFixed(1)},${yOf(r.mean).toFixed(1)}`).join(" ")}"/>`
    : "";

  const meanNodes = validRounds.map((r, i) => {
    const xx = xOf(i);
    const yy = yOf(r.mean);
    return `
      <line x1="${xx.toFixed(1)}" y1="${padT}" x2="${xx.toFixed(1)}" y2="${padT + plotH}" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="1"/>
      <circle cx="${xx.toFixed(1)}" cy="${yy.toFixed(1)}" r="6" fill="#0f1d2d" stroke="#ffffff" stroke-width="2"/>
      <rect x="${(xx - 34).toFixed(1)}" y="${Math.max(2, yy - 25).toFixed(1)}" width="68" height="17" rx="4" fill="#0f1d2d"/>
      <text x="${xx.toFixed(1)}" y="${Math.max(14, yy - 13).toFixed(1)}" text-anchor="middle" font-size="10.2" font-weight="800" fill="#ffffff" font-family="monospace">Gns ${r.mean.toFixed(dec).replace(".", ",")}</text>
      <text x="${xx.toFixed(1)}" y="${height - 18}" text-anchor="middle" font-size="11.2" font-weight="800" fill="#0f1d2d">${esc(r.label)}</text>
      <text x="${xx.toFixed(1)}" y="${height - 5}" text-anchor="middle" font-size="9.8" fill="#64748b">n=${r.n} (±${(r.sd || 0).toFixed(dec).replace(".", ",")})</text>
    `;
  }).join("");

  const yAxisLbl = `${metricLabel || "Værdi"}${unit ? ` (${unit})` : ""}`;
  return `
    <svg class="svg-chart" viewBox="0 0 ${width} ${height}">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#cbd5e1" rx="4"/>
      ${grid}
      ${sdBandSvg}
      ${spaghettiSvg}
      ${meanPoly}
      ${meanNodes}
      <text x="14" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" font-size="10.8" font-weight="800" fill="#334155" transform="rotate(-90 14 ${(padT + plotH / 2).toFixed(1)})">${esc(yAxisLbl)}</text>
    </svg>
  `;
}

// ==================== PAIRED IMPROVEMENT BARS (% OR ABS CHANGE PER ATHLETE) SVG ====================
export function renderTeamImprovementBarsSvg(pairedRows, {
  unit = "",
  dec = 1,
  dir = "higher",
  mode = "pct", // 'pct' | 'abs'
  width = 640
} = {}) {
  // pairedRows: [{ athId, name, v1, v2, diff, pct, isGood }]
  if (!pairedRows || !pairedRows.length) {
    return `<div class="help-text">Vælg to testrunder hvor mindst 1 person har gennemført målingen i begge runder for at se forbedrings-grafen.</div>`;
  }

  const sorted = [...pairedRows].sort((a, b) => {
    const va = mode === "pct" ? a.pct : a.diff;
    const vb = mode === "pct" ? b.pct : b.diff;
    return dir === "lower" ? va - vb : vb - va;
  });

  const shown = sorted.slice(0, 24);
  const rowH = 22;
  const padT = 18, padB = 18, nameW = 165, valLabelW = 96;
  const height = padT + shown.length * rowH + padB;
  const barAreaW = width - nameW - valLabelW - 20;

  const vals = shown.map((r) => (mode === "pct" ? r.pct : r.diff));
  const maxAbs = Math.max(0.5, ...vals.map((v) => Math.abs(v)));
  const zeroX = nameW + barAreaW / 2;
  const halfW = (barAreaW / 2) - 8;

  let rowsSvg = `<line x1="${zeroX.toFixed(1)}" y1="${padT - 6}" x2="${zeroX.toFixed(1)}" y2="${height - padB + 4}" stroke="#475569" stroke-width="1.4"/>`;

  shown.forEach((r, idx) => {
    const yy = padT + idx * rowH;
    const v = mode === "pct" ? r.pct : r.diff;
    // Plot improvement to the RIGHT visually (or raw signed value with green/red)? Signed value where right = + and left = -, colored green when isGood!
    const w = (Math.abs(v) / maxAbs) * halfW;
    const x = v >= 0 ? zeroX : zeroX - w;
    const fill = Math.abs(r.pct) < 0.25 ? "#94a3b8" : r.isGood ? "#16a34a" : "#dc2626";
    const sign = v > 0 ? "+" : "";
    const txt = mode === "pct"
      ? `${sign}${r.pct.toFixed(1).replace(".", ",")} %`
      : `${sign}${r.diff.toFixed(dec).replace(".", ",")} ${unit}`;

    rowsSvg += `
      <g class="imp-bar-row" data-athid="${esc(r.athId)}" style="cursor:pointer;">
        <rect x="4" y="${yy}" width="${width - 8}" height="${rowH - 2}" rx="4" fill="${idx % 2 === 0 ? "transparent" : "rgba(241,245,249,0.65)"}"/>
        <text x="${nameW - 10}" y="${yy + 14}" text-anchor="end" font-size="11.2" font-weight="700" fill="#0f1d2d">${esc(r.name.length > 22 ? r.name.slice(0, 21) + "…" : r.name)}</text>
        <rect x="${x.toFixed(1)}" y="${yy + 3}" width="${Math.max(2, w).toFixed(1)}" height="${rowH - 8}" rx="3" fill="${fill}" fill-opacity="0.88"/>
        <text x="${width - 10}" y="${yy + 14}" text-anchor="end" font-size="11" font-weight="800" fill="${fill}" font-family="monospace">${esc(txt)}</text>
      </g>
    `;
  });

  return `
    <svg class="svg-chart" viewBox="0 0 ${width} ${height}">
      ${rowsSvg}
    </svg>
  `;
}


// ==================== NORMALFORDELING (HISTOGRAM + GAUSS-KURVE + REFERENCE-BÅND) ====================
export function renderDistributionBellSvg(values, {
  label = "",
  unit = "",
  dec = 1,
  dir = "higher",
  refBands = null,
  highlightVal = null,
  highlightLabel = "",
  width = 680,
  height = 250
} = {}) {
  const nums = (values || []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (nums.length < 3) {
    return `<div class="help-text">Der skal være mindst 3 gyldige målinger i det aktuelle filter for at vise normalfordelingen.</div>`;
  }

  const n = nums.length;
  const mean = nums.reduce((a, b) => a + b, 0) / n;
  const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1);
  const sd = Math.sqrt(variance) || (Math.abs(mean) * 0.05) || 1;

  let minX = Math.min(...nums, mean - 2.6 * sd);
  let maxX = Math.max(...nums, mean + 2.6 * sd);
  if (refBands && refBands.length) {
    for (const b of refBands) {
      if (Number.isFinite(b.from)) minX = Math.min(minX, b.from);
      if (Number.isFinite(b.to)) maxX = Math.max(maxX, b.to);
    }
  }
  if (highlightVal !== null && Number.isFinite(highlightVal)) {
    minX = Math.min(minX, highlightVal - 0.3 * sd);
    maxX = Math.max(maxX, highlightVal + 0.3 * sd);
  }
  const spanX = maxX - minX || 1;
  minX -= spanX * 0.04;
  maxX += spanX * 0.04;

  const padL = 44, padR = 24, padT = 32, padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const xOf = (x) => padL + ((x - minX) / (maxX - minX)) * plotW;

  const binCount = Math.max(6, Math.min(14, Math.round(Math.sqrt(n) * 1.5)));
  const binW = (maxX - minX) / binCount;
  const bins = new Array(binCount).fill(0);
  for (const v of nums) {
    const idx = Math.min(binCount - 1, Math.max(0, Math.floor((v - minX) / binW)));
    bins[idx]++;
  }

  const pdf = (x) => (1 / (sd * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * ((x - mean) / sd) ** 2);
  const peakGauss = n * binW * pdf(mean);
  const maxY = Math.max(...bins, peakGauss) * 1.16 || 1;
  const yOf = (c) => padT + plotH - (c / maxY) * plotH;

  let bandsSvg = "";
  if (refBands && refBands.length) {
    bandsSvg = refBands.map((b) => {
      const x1 = Math.max(padL, xOf(Number.isFinite(b.from) ? b.from : minX));
      const x2 = Math.min(padL + plotW, xOf(Number.isFinite(b.to) ? b.to : maxX));
      if (x2 <= x1) return "";
      const cx = (x1 + x2) / 2;
      return `
        <rect x="${x1.toFixed(1)}" y="${padT}" width="${(x2 - x1).toFixed(1)}" height="${plotH}" fill="${b.color}" fill-opacity="0.16"/>
        ${(x2 - x1) > 46 ? `<text x="${cx.toFixed(1)}" y="${padT + 14}" text-anchor="middle" font-size="9.8" font-weight="800" fill="${b.textColor || "#334155"}">${esc(b.label)}</text>` : ""}
      `;
    }).join("");
  } else {
    const xM1 = Math.max(padL, xOf(mean - sd));
    const xP1 = Math.min(padL + plotW, xOf(mean + sd));
    bandsSvg = `<rect x="${xM1.toFixed(1)}" y="${padT}" width="${Math.max(0, xP1 - xM1).toFixed(1)}" height="${plotH}" fill="#0284c7" fill-opacity="0.09"/>`;
  }

  let histSvg = "";
  bins.forEach((cnt, i) => {
    if (!cnt) return;
    const bx1 = xOf(minX + i * binW) + 1.5;
    const bx2 = xOf(minX + (i + 1) * binW) - 1.5;
    const bw = Math.max(2, bx2 - bx1);
    const by = yOf(cnt);
    const bh = padT + plotH - by;
    histSvg += `<rect x="${bx1.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="#38bdf8" fill-opacity="0.45" stroke="#0284c7" stroke-width="0.9"/>`;
  });

  const curvePts = [];
  const steps = 80;
  for (let i = 0; i <= steps; i++) {
    const xv = minX + ((maxX - minX) * i) / steps;
    const yv = n * binW * pdf(xv);
    curvePts.push(`${xOf(xv).toFixed(1)},${yOf(yv).toFixed(1)}`);
  }

  let xTicksSvg = "";
  for (let i = 0; i <= 4; i++) {
    const xv = minX + ((maxX - minX) * i) / 4;
    const xx = xOf(xv);
    xTicksSvg += `
      <line x1="${xx.toFixed(1)}" y1="${padT + plotH}" x2="${xx.toFixed(1)}" y2="${padT + plotH + 4}" stroke="#94a3b8"/>
      <text x="${xx.toFixed(1)}" y="${padT + plotH + 17}" text-anchor="middle" font-size="10.5" fill="#64748b" font-family="monospace">${xv.toFixed(dec).replace(".", ",")}</text>
    `;
  }

  const meanX = xOf(mean);
  const meanSvg = `
    <line x1="${meanX.toFixed(1)}" y1="${padT}" x2="${meanX.toFixed(1)}" y2="${padT + plotH}" stroke="#0f1d2d" stroke-width="1.8" stroke-dasharray="4 3"/>
    <rect x="${(meanX - 42).toFixed(1)}" y="6" width="84" height="19" rx="4" fill="#0f1d2d"/>
    <text x="${meanX.toFixed(1)}" y="19" text-anchor="middle" font-size="10" font-weight="800" fill="#ffffff">Gns ${mean.toFixed(dec).replace(".", ",")}</text>
  `;

  let hlSvg = "";
  if (highlightVal !== null && Number.isFinite(highlightVal)) {
    const hx = xOf(highlightVal);
    hlSvg = `
      <line x1="${hx.toFixed(1)}" y1="${padT}" x2="${hx.toFixed(1)}" y2="${padT + plotH}" stroke="#dc2626" stroke-width="2.2"/>
      <circle cx="${hx.toFixed(1)}" cy="${(padT + 8).toFixed(1)}" r="4.5" fill="#dc2626" stroke="#ffffff" stroke-width="1.5"/>
      ${highlightLabel ? `<text x="${Math.min(width - padR - 4, Math.max(padL + 4, hx + 7)).toFixed(1)}" y="${(padT + 26).toFixed(1)}" font-size="10.5" font-weight="800" fill="#b91c1c">${esc(highlightLabel)}</text>` : ""}
    `;
  }

  return `
    <svg class="svg-chart" viewBox="0 0 ${width} ${height}">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#cbd5e1"/>
      ${bandsSvg}
      ${histSvg}
      <polyline points="${curvePts.join(" ")}" fill="none" stroke="#0369a1" stroke-width="2.4" stroke-linejoin="round"/>
      ${meanSvg}
      ${hlSvg}
      ${xTicksSvg}
      <text x="${padL + plotW / 2}" y="${height - 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#334155">${esc(label)}${unit ? ` (${esc(unit)})` : ""} · n=${n} · SD=±${sd.toFixed(dec).replace(".", ",")}</text>
      <text x="14" y="${padT + plotH / 2}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#64748b" transform="rotate(-90 14 ${padT + plotH / 2})">Antal</text>
    </svg>
  `;
}
