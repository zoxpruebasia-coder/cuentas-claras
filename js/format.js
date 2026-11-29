// Formatos y utilidades de fecha/importe. Español (es-ES) y euros.

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const eur2 = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const eur0 = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function capitalize(text) {
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

export function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function isMonthKey(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function isDateISO(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function monthKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export function currentMonth() {
  return monthKey(new Date());
}

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function splitMonth(key) {
  const [year, month] = key.split('-').map(Number);
  return { year, month };
}

export function monthStartDate(key) {
  const { year, month } = splitMonth(key);
  return new Date(year, month - 1, 1);
}

export function addMonths(key, amount) {
  const { year, month } = splitMonth(key);
  const d = new Date(year, month - 1 + amount, 1);
  return monthKey(d);
}

export function monthsBetween(from, to) {
  const a = splitMonth(from);
  const b = splitMonth(to);
  return (b.year - a.year) * 12 + (b.month - a.month);
}

export function monthRange(from, to) {
  const out = [];
  if (!isMonthKey(from) || !isMonthKey(to) || to < from) return out;
  let cursor = from;
  let guard = 0;
  while (cursor <= to && guard < 600) {
    out.push(cursor);
    cursor = addMonths(cursor, 1);
    guard += 1;
  }
  return out;
}

export function daysInMonth(key) {
  const { year, month } = splitMonth(key);
  return new Date(year, month, 0).getDate();
}

export function dateForDay(month, day) {
  const d = clamp(Number(day) || 1, 1, daysInMonth(month));
  return `${month}-${pad2(d)}`;
}

export function dayOfDate(iso) {
  return Number(String(iso).slice(8, 10)) || 1;
}

export function monthLabel(key, { short = false } = {}) {
  if (!isMonthKey(key)) return '';
  const { year, month } = splitMonth(key);
  const name = short ? MONTHS_SHORT[month - 1] : MONTHS[month - 1];
  return short ? `${name} ${String(year).slice(2)}` : `${capitalize(name)} ${year}`;
}

export function monthName(key) {
  if (!isMonthKey(key)) return '';
  return capitalize(MONTHS[splitMonth(key).month - 1]);
}

/** «diciembre de 2026», para usar dentro de una frase. */
export function monthSentence(key) {
  if (!isMonthKey(key)) return '';
  const { year, month } = splitMonth(key);
  return `${MONTHS[month - 1]} de ${year}`;
}

export function monthShortName(key) {
  if (!isMonthKey(key)) return '';
  return MONTHS_SHORT[splitMonth(key).month - 1];
}

export function dateLabel(iso) {
  if (!isDateISO(iso)) return '';
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

export function longDateLabel(iso) {
  if (!isDateISO(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} de ${MONTHS[m - 1]} de ${y}`;
}

export function relativeMonthLabel(key) {
  const diff = monthsBetween(currentMonth(), key);
  if (diff === 0) return 'Este mes';
  if (diff === -1) return 'Mes anterior';
  if (diff === 1) return 'Mes siguiente';
  return monthLabel(key);
}

// Importes ------------------------------------------------------------------

export function money(value) {
  return eur2.format(Number(value) || 0);
}

export function money0(value) {
  return eur0.format(Number(value) || 0);
}

export function signedMoney(value, { plus = true } = {}) {
  const n = Number(value) || 0;
  if (n === 0) return money(0);
  const text = money(Math.abs(n));
  return `${n > 0 && plus ? '+' : '−'}${text}`;
}

export function compactMoney(value) {
  const n = Number(value) || 0;
  const abs = Math.abs(n);
  if (abs >= 1000) {
    const units = n / 1000;
    const rounded = Math.abs(units) >= 10 ? units.toFixed(0) : units.toFixed(1);
    return `${rounded.replace('.', ',').replace(',0', '')} k`;
  }
  return String(Math.round(n));
}

export function amountToInput(value) {
  const n = round2(Number(value) || 0);
  return String(n).replace('.', ',');
}

/**
 * Acepta "1234,56", "1.234,56", "1234.56", "1.234" o "12,5".
 * Devuelve NaN si no es un número válido.
 */
export function parseAmount(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? round2(raw) : NaN;
  if (raw == null) return NaN;
  let s = String(raw).trim().replace(/[\s\u00A0€]/g, '');
  if (!s) return NaN;
  s = s.replace(/^\+/, '');
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(/,/g, '.');
    else s = s.replace(/,/g, '');
  } else if (hasComma) {
    s = s.replace(/,/g, '.');
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length > 2 || parts[parts.length - 1].length === 3) s = parts.join('');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  const n = Number.parseFloat(s);
  if (!Number.isFinite(n)) return NaN;
  return round2(n);
}

export function percent(value) {
  const n = Number(value) || 0;
  return `${Math.round(n)} %`;
}

export function dayLabel(day) {
  return `${Number(day) || 1}`;
}
