// Gráficos en canvas, sin librerías externas.

import { compactMoney, monthShortName } from './format.js';

const registry = new Map();

function readVar(styles, name, fallback) {
  const value = (styles.getPropertyValue(name) || '').trim();
  return value || fallback;
}

function palette() {
  const styles = getComputedStyle(document.documentElement);
  return {
    income: readVar(styles, '--income', '#0f9f6e'),
    fixed: readVar(styles, '--chart-fixed', '#be123c'),
    variable: readVar(styles, '--chart-variable', '#fb7185'),
    grid: readVar(styles, '--chart-grid', '#e2e8f0'),
    axis: readVar(styles, '--chart-axis', '#64748b'),
    track: readVar(styles, '--chart-track', '#eef2f6'),
    ink: readVar(styles, '--ink-strong', '#0f172a'),
    surface: readVar(styles, '--surface', '#ffffff'),
  };
}

function axisMax(value, divisions = 4) {
  if (!(value > 0)) return divisions * 25;
  const rawStep = value / divisions;
  const exponent = Math.floor(Math.log10(rawStep));
  const base = Math.pow(10, exponent);
  const norm = rawStep / base;
  const multiplier = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return multiplier * base * divisions;
}

function paint(canvas, draw) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  draw(ctx, width, height);
}

function setup(canvas, draw) {
  if (!canvas) return;
  registry.set(canvas, draw);
  if (canvas._chartObserver) canvas._chartObserver.disconnect();
  const observer = new ResizeObserver(() => paint(canvas, draw));
  observer.observe(canvas);
  canvas._chartObserver = observer;
  paint(canvas, draw);
}

export function repaintCharts() {
  for (const [canvas, draw] of registry.entries()) {
    if (!canvas.isConnected) {
      registry.delete(canvas);
      if (canvas._chartObserver) canvas._chartObserver.disconnect();
      continue;
    }
    paint(canvas, draw);
  }
}

function bar(ctx, x, y, w, h, radius, color, roundTop, roundBottom) {
  if (h <= 0) return;
  const rTop = roundTop ? Math.min(radius, w / 2, h) : 0;
  const rBottom = roundBottom ? Math.min(radius, w / 2, h) : 0;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + h - rBottom);
  ctx.lineTo(x, y + rTop);
  ctx.quadraticCurveTo(x, y, x + rTop, y);
  ctx.lineTo(x + w - rTop, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rTop);
  ctx.lineTo(x + w, y + h - rBottom);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rBottom, y + h);
  ctx.lineTo(x + rBottom, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rBottom);
  ctx.closePath();
  ctx.fill();
}

/** Barras agrupadas: ingresos + gastos (fijos y variables apilados). */
export function renderBars(canvas, rows) {
  setup(canvas, (ctx, width, height) => {
    const colors = palette();
    const pad = { top: 14, right: 4, bottom: 24, left: 40 };
    const plotWidth = Math.max(10, width - pad.left - pad.right);
    const plotHeight = Math.max(10, height - pad.top - pad.bottom);
    const maxValue = axisMax(Math.max(1, ...rows.map((row) => Math.max(row.income, row.expense))), 4);
    const divisions = 4;

    ctx.font = '500 10px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= divisions; i += 1) {
      const y = Math.round(pad.top + plotHeight * (1 - i / divisions)) + 0.5;
      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotWidth, y);
      ctx.stroke();
      ctx.fillStyle = colors.axis;
      ctx.textAlign = 'right';
      ctx.fillText(compactMoney((maxValue * i) / divisions), pad.left - 8, y);
    }

    const groupWidth = plotWidth / Math.max(1, rows.length);
    const barWidth = Math.max(4, Math.min(14, groupWidth * 0.3));
    const radius = Math.min(4, barWidth / 2);
    const gap = Math.min(3, groupWidth * 0.06);

    rows.forEach((row, index) => {
      const center = pad.left + groupWidth * (index + 0.5);
      const incomeHeight = row.income > 0 ? Math.max(2, (row.income / maxValue) * plotHeight) : 0;
      const fixedHeight = row.fixed > 0 ? Math.max(2, (row.fixed / maxValue) * plotHeight) : 0;
      const variableHeight = row.variable > 0 ? Math.max(2, (row.variable / maxValue) * plotHeight) : 0;

      const incomeX = center - barWidth - gap / 2;
      bar(ctx, incomeX, pad.top + plotHeight - incomeHeight, barWidth, incomeHeight, radius, colors.income, true, false);

      const expenseX = center + gap / 2;
      const expenseTotal = fixedHeight + variableHeight;
      const bottom = pad.top + plotHeight;
      if (fixedHeight > 0) {
        bar(ctx, expenseX, bottom - fixedHeight, barWidth, fixedHeight, radius, colors.fixed, variableHeight === 0, true);
      }
      if (variableHeight > 0) {
        bar(ctx, expenseX, bottom - expenseTotal, barWidth, variableHeight, radius, colors.variable, true, fixedHeight === 0);
      }

      ctx.fillStyle = colors.axis;
      ctx.textAlign = 'center';
      ctx.font = `${rows.length > 9 ? '500 9.5px' : '500 10.5px'} system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      ctx.fillText(monthShortName(row.month), center, height - 9);
    });
  });
}

export function renderDonut(canvas, slices, { centerLabel = 'Gastos', centerValue = '' } = {}) {
  setup(canvas, (ctx, width, height) => {
    const colors = palette();
    const total = slices.reduce((sum, slice) => sum + slice.value, 0);
    const centerX = width / 2;
    const centerY = height / 2;
    const radius = Math.max(20, Math.min(width, height) / 2 - 8);
    const thickness = Math.max(14, radius * 0.3);

    ctx.lineWidth = thickness;
    ctx.strokeStyle = colors.track;
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius - thickness / 2, 0, Math.PI * 2);
    ctx.stroke();

    if (total > 0) {
      const gap = slices.filter((slice) => slice.value > 0).length > 1 ? 0.03 : 0;
      let angle = -Math.PI / 2;
      for (const slice of slices) {
        if (slice.value <= 0) continue;
        const sweep = (slice.value / total) * Math.PI * 2;
        ctx.strokeStyle = slice.color || colors.fixed;
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius - thickness / 2, angle + gap / 2, angle + sweep - gap / 2);
        ctx.stroke();
        angle += sweep;
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colors.axis;
    ctx.font = '500 11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(centerLabel, centerX, centerY - 11);
    ctx.fillStyle = colors.ink;
    ctx.font = '700 17px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(centerValue, centerX, centerY + 9);
  });
}
