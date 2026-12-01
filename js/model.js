// Reglas de negocio: meses, gastos/ingresos recurrentes, categorías y presupuestos.

import * as db from './db.js';
import {
  addMonths,
  amountToInput,
  currentMonth,
  dateForDay,
  daysInMonth,
  isDateISO,
  isMonthKey,
  monthLabel,
  monthRange,
  round2,
  todayISO,
  uid,
} from './format.js';

export const APP_ID = 'cuentas-claras';
export const BACKUP_FORMAT = 1;

// Mes en el que empieza el control por defecto. Se puede cambiar en Ajustes.
const DEFAULT_START_MONTH = '2026-12';

const nowISO = () => new Date().toISOString();

/**
 * Estado inicial de un movimiento:
 * - Los gastos fijos nacen pendientes (amarillo) hasta que se pagan.
 * - La nómina y los movimientos variables/puntuales nacen realizados (azul).
 * Los movimientos antiguos sin estado se migran con esta misma regla.
 */
function defaultEntryStatus(entry, month = currentMonth()) {
  if (entry.recurringId && entry.kind === 'expense' && entry.month >= month) return 'pending';
  return 'done';
}

export function entryStatus(entry) {
  return entry?.status === 'pending' ? 'pending' : 'done';
}

export function entryStatusLabel(entry) {
  if (entryStatus(entry) === 'pending') return 'Pendiente';
  return entry?.kind === 'income' ? 'Cobrado' : 'Pagado';
}

const DEFAULT_CATEGORIES = [
  { id: 'cat-vivienda', kind: 'expense', name: 'Vivienda', color: '#0f766e', order: 1 },
  { id: 'cat-suministros', kind: 'expense', name: 'Suministros', color: '#0891b2', order: 2 },
  { id: 'cat-alimentacion', kind: 'expense', name: 'Alimentación', color: '#65a30d', order: 3 },
  { id: 'cat-transporte', kind: 'expense', name: 'Transporte', color: '#2563eb', order: 4 },
  { id: 'cat-seguros', kind: 'expense', name: 'Seguros', color: '#7c3aed', order: 5 },
  { id: 'cat-salud', kind: 'expense', name: 'Salud', color: '#db2777', order: 6 },
  { id: 'cat-ocio', kind: 'expense', name: 'Ocio', color: '#ea580c', order: 7 },
  { id: 'cat-suscripciones', kind: 'expense', name: 'Suscripciones', color: '#a855f7', order: 8 },
  { id: 'cat-otros-gasto', kind: 'expense', name: 'Otros', color: '#64748b', order: 99 },
  { id: 'cat-nomina', kind: 'income', name: 'Nómina', color: '#059669', order: 1 },
  { id: 'cat-extra', kind: 'income', name: 'Extras', color: '#0d9488', order: 2 },
  { id: 'cat-otros-ingreso', kind: 'income', name: 'Otros ingresos', color: '#64748b', order: 99 },
];

// Inicialización -------------------------------------------------------------

export async function init() {
  await db.openDB();
  await migrateEntryStatuses();
  const seeded = await db.get('meta', 'seeded');
  if (seeded) return;

  // Si ya existen datos (restauración parcial, primera carga a medias), no
  // volvemos a sembrar por encima: solo marcamos la base como inicializada.
  const [categoryCount, recurringCount, entryCount] = await Promise.all([
    db.count('categories'),
    db.count('recurring'),
    db.count('entries'),
  ]);
  if (categoryCount > 0 || recurringCount > 0 || entryCount > 0) {
    await db.put('meta', { key: 'seeded', value: true });
    return;
  }

  const rows = [];
  rows.push(...DEFAULT_CATEGORIES.map((c) => ({ ...c, budget: 0, archived: false, createdAt: nowISO() })));
  rows.push(
    { key: 'seeded', value: true },
    { key: 'startMonth', value: DEFAULT_START_MONTH },
    { key: 'initialBalance', value: 0 },
    { key: 'createdAt', value: nowISO() },
  );
  await db.bulkPut('categories', rows.filter((r) => r.id));
  await db.bulkPut('meta', rows.filter((r) => r.key));
}

async function migrateEntryStatuses() {
  const migrated = await db.get('meta', 'statusMigrated');
  if (migrated?.value) return;
  const entries = await db.getAll('entries');
  const month = currentMonth();
  const writes = [];
  for (const entry of entries) {
    if (entry.status === 'pending' || entry.status === 'done') continue;
    const status = defaultEntryStatus(entry, month);
    writes.push({
      ...entry,
      status,
      doneAt: status === 'done' ? entry.doneAt || entry.updatedAt || nowISO() : null,
    });
  }
  if (writes.length) await db.bulkPut('entries', writes);
  await db.put('meta', { key: 'statusMigrated', value: true });
}

// Ajustes --------------------------------------------------------------------

export async function getSettings() {
  const rows = await db.getAll('meta');
  const values = {};
  for (const row of rows) values[row.key] = row.value;
  return {
    startMonth: isMonthKey(values.startMonth) ? values.startMonth : currentMonth(),
    initialBalance: Number(values.initialBalance) || 0,
    lastBackupAt: typeof values.lastBackupAt === 'string' ? values.lastBackupAt : null,
    createdAt: typeof values.createdAt === 'string' ? values.createdAt : null,
    seeded: Boolean(values.seeded),
  };
}

export async function saveSettings(patch) {
  const rows = [];
  if (patch.startMonth !== undefined) {
    if (!isMonthKey(patch.startMonth)) throw new Error('El mes de inicio no es válido.');
    rows.push({ key: 'startMonth', value: patch.startMonth });
  }
  if (patch.initialBalance !== undefined) {
    const value = round2(Number(patch.initialBalance));
    if (!Number.isFinite(value)) throw new Error('El saldo inicial no es válido.');
    rows.push({ key: 'initialBalance', value: value });
  }
  if (patch.lastBackupAt !== undefined) rows.push({ key: 'lastBackupAt', value: patch.lastBackupAt });
  await db.bulkPut('meta', rows);
}

// Categorías -----------------------------------------------------------------

const LEGACY_BUDGET_FROM = '2000-01';

/**
 * Normaliza el límite de una categoría:
 * - budgetHistory: [{ from, amount }] valores que rigen desde un mes.
 * - budgetOverrides: { 'YYYY-MM': amount } ajustes de un solo mes.
 * Los datos antiguos (campo budget) se convierten en un histórico continuo.
 */
function normalizeBudget(category) {
  if (!category) return category;
  const history = (Array.isArray(category.budgetHistory) ? category.budgetHistory : [])
    .filter((item) => item && isMonthKey(item.from) && Number.isFinite(Number(item.amount)))
    .map((item) => ({ from: item.from, amount: round2(Number(item.amount)) }))
    .sort((a, b) => a.from.localeCompare(b.from));

  const overrides = {};
  if (category.budgetOverrides && typeof category.budgetOverrides === 'object') {
    for (const [month, value] of Object.entries(category.budgetOverrides)) {
      if (isMonthKey(month) && Number.isFinite(Number(value))) {
        overrides[month] = round2(Number(value));
      }
    }
  }

  if (!history.length && Number(category.budget) > 0) {
    history.push({ from: LEGACY_BUDGET_FROM, amount: round2(Number(category.budget)) });
  }

  return { ...category, budgetHistory: history, budgetOverrides: overrides };
}

export async function listCategories() {
  const rows = (await db.getAll('categories')).map(normalizeBudget);
  return rows.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'expense' ? -1 : 1;
    return (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'es');
  });
}

export async function getCategory(id) {
  return normalizeBudget(await db.get('categories', id));
}

export async function saveCategory({ id, kind, name, color, archived }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('La categoría necesita un nombre.');
  const existing = id ? normalizeBudget(await db.get('categories', id)) : null;
  const all = await db.getAll('categories');
  let order = existing?.order;
  if (!order) {
    const siblings = all.filter((c) => c.kind === (existing?.kind || kind));
    order = siblings.reduce((max, c) => Math.max(max, c.order || 0), 0) + 1;
  }
  const category = {
    id: existing?.id || uid(),
    kind: existing?.kind || (kind === 'income' ? 'income' : 'expense'),
    name: cleanName.slice(0, 40),
    color: color || existing?.color || '#64748b',
    archived: archived === undefined ? Boolean(existing?.archived) : Boolean(archived),
    budget: Number(existing?.budget) || 0,
    budgetHistory: existing?.budgetHistory || [],
    budgetOverrides: existing?.budgetOverrides || {},
    order,
    createdAt: existing?.createdAt || nowISO(),
  };
  await db.put('categories', category);
  return category;
}

export async function deleteCategory(id) {
  const entries = await db.getAllByIndex('entries', 'categoryId', id);
  const recurring = (await db.getAll('recurring')).filter((r) => r.categoryId === id);
  if (entries.length || recurring.length) {
    throw new Error('Esta categoría tiene movimientos o gastos fijos. Archívala para ocultarla sin perder el histórico.');
  }
  await db.del('categories', id);
}

/** Límite efectivo de una categoría en un mes concreto. */
export function effectiveBudget(category, month) {
  if (!category || !isMonthKey(month)) return 0;
  const overrides = category.budgetOverrides || {};
  if (Object.prototype.hasOwnProperty.call(overrides, month)) {
    return round2(Number(overrides[month]) || 0);
  }
  const history = category.budgetHistory || [];
  if (history.length) {
    let best = null;
    for (const item of history) {
      if (item.from <= month && (!best || item.from >= best.from)) best = item;
    }
    return best ? round2(Number(best.amount) || 0) : 0;
  }
  return Number(category.budget) > 0 ? round2(Number(category.budget)) : 0;
}

/**
 * Fija el límite de un mes.
 * scope = 'month': solo ese mes.
 * scope = 'future': desde ese mes en adelante, sin tocar los anteriores.
 */
export async function setBudgetForMonth(categoryId, month, amount, scope = 'future') {
  if (!isMonthKey(month)) throw new Error('El mes del límite no es válido.');
  const category = await getCategory(categoryId);
  if (!category) throw new Error('La categoría no existe.');

  const value = Math.max(0, round2(Number(amount) || 0));
  const history = [...category.budgetHistory];
  const overrides = { ...category.budgetOverrides };

  if (scope === 'month') {
    overrides[month] = value;
  } else {
    const next = history.filter((item) => item.from !== month);
    next.push({ from: month, amount: value });
    next.sort((a, b) => a.from.localeCompare(b.from));
    history.length = 0;
    history.push(...next);
    for (const key of Object.keys(overrides)) {
      if (key >= month) delete overrides[key];
    }
  }

  await db.put('categories', { ...category, budgetHistory: history, budgetOverrides: overrides });
  return value;
}

/** A partir de qué porcentaje avisamos de que queda poco. */
export const BUDGET_WARN_RATIO = 0.8;

/**
 * Estado de un límite mensual.
 * level: 'ok' | 'warn' (queda poco) | 'over' (superado)
 */
export function budgetStatus(spent, budget) {
  const limit = round2(Number(budget) || 0);
  const used = round2(Number(spent) || 0);
  if (limit <= 0) {
    return { ratio: 0, level: 'ok', remaining: 0, excess: 0, limit: 0, used };
  }
  const ratio = used / limit;
  const level = ratio > 1.0001 ? 'over' : ratio >= BUDGET_WARN_RATIO ? 'warn' : 'ok';
  return {
    ratio,
    level,
    remaining: round2(limit - used),
    excess: round2(Math.max(0, used - limit)),
    limit,
    used,
  };
}

// Recurrentes ----------------------------------------------------------------

export async function listRecurring() {
  const rows = await db.getAll('recurring');
  return rows.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'income' ? -1 : 1;
    return a.startMonth.localeCompare(b.startMonth) || a.name.localeCompare(b.name, 'es');
  });
}

export function amountAt(recurring, month) {
  let best = null;
  for (const item of recurring.amountHistory || []) {
    if (!item || !isMonthKey(item.from)) continue;
    if (item.from <= month && (!best || item.from >= best.from)) best = item;
  }
  return best ? Number(best.amount) : null;
}

export function isActiveIn(recurring, month) {
  if (month < recurring.startMonth) return false;
  if (recurring.endMonth && month > recurring.endMonth) return false;
  return true;
}

function entryFromRecurring(recurring, month, amount) {
  const timestamp = nowISO();
  const status = recurring.kind === 'expense' ? 'pending' : 'done';
  return {
    // ID determinista: un solo movimiento por plantilla y mes, aunque se
    // materialice dos veces (por ejemplo, con la app abierta en dos pestañas).
    id: `rec:${recurring.id}:${month}`,
    month,
    kind: recurring.kind,
    origin: recurring.kind === 'income' ? 'recurring' : 'fixed',
    recurringId: recurring.id,
    name: recurring.name,
    amount: round2(amount),
    categoryId: recurring.categoryId,
    date: dateForDay(month, recurring.day),
    note: recurring.note || '',
    overridden: false,
    skipped: false,
    status,
    doneAt: status === 'done' ? timestamp : null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function needsSync(entry, recurring, amount, month) {
  return (
    entry.amount !== round2(amount) ||
    entry.name !== recurring.name ||
    entry.categoryId !== recurring.categoryId ||
    entry.date !== dateForDay(month, recurring.day) ||
    (entry.note || '') !== (recurring.note || '')
  );
}

/** Crea o actualiza los movimientos automáticos de todos los meses del rango. */
export async function ensureRange(from, to, recurringRows) {
  if (!isMonthKey(from) || !isMonthKey(to) || to < from) return 0;
  const months = monthRange(from, to).slice(0, 240);
  if (!months.length) return 0;
  const recurring = recurringRows || (await db.getAll('recurring'));
  if (!recurring.length) return 0;

  const existing = await db.getAllByRange('entries', 'month', months[0], months[months.length - 1]);
  const byMonth = new Map();
  for (const entry of existing) {
    if (!entry.recurringId) continue;
    if (!byMonth.has(entry.month)) byMonth.set(entry.month, new Map());
    const map = byMonth.get(entry.month);
    if (!map.has(entry.recurringId)) map.set(entry.recurringId, entry);
  }

  const writes = [];
  for (const month of months) {
    const monthEntries = byMonth.get(month) || new Map();
    for (const recurringRow of recurring) {
      if (!isActiveIn(recurringRow, month)) continue;
      const amount = amountAt(recurringRow, month);
      if (amount == null) continue;
      const current = monthEntries.get(recurringRow.id);
      if (!current) {
        const created = entryFromRecurring(recurringRow, month, amount);
        writes.push(created);
        monthEntries.set(recurringRow.id, created);
      } else if (!current.overridden && !current.skipped && needsSync(current, recurringRow, amount, month)) {
        writes.push({
          ...current,
          amount: round2(amount),
          name: recurringRow.name,
          categoryId: recurringRow.categoryId,
          date: dateForDay(month, recurringRow.day),
          note: recurringRow.note || '',
          updatedAt: nowISO(),
        });
      }
    }
  }
  if (writes.length) await db.bulkPut('entries', writes);
  return writes.length;
}

export async function ensureMonth(month) {
  return ensureRange(month, month);
}

// Lectura de meses -----------------------------------------------------------

export async function getEntry(id) {
  return db.get('entries', id);
}

function emptyTotals() {
  return { income: 0, fixed: 0, variable: 0, expense: 0, balance: 0 };
}

export async function getMonth(month) {
  await ensureRange(month, month);
  const entries = await db.getAllByIndex('entries', 'month', month);
  entries.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.name.localeCompare(b.name, 'es'));
  const totals = emptyTotals();
  const byCategory = new Map();
  for (const entry of entries) {
    if (entry.skipped) continue;
    const amount = Number(entry.amount) || 0;
    if (entry.kind === 'income') totals.income += amount;
    else if (entry.recurringId) totals.fixed += amount;
    else totals.variable += amount;
    if (entry.kind === 'expense') byCategory.set(entry.categoryId, round2((byCategory.get(entry.categoryId) || 0) + amount));
  }
  totals.expense = round2(totals.fixed + totals.variable);
  totals.income = round2(totals.income);
  totals.fixed = round2(totals.fixed);
  totals.variable = round2(totals.variable);
  totals.balance = round2(totals.income - totals.expense);
  return { month, entries, totals, byCategory };
}

export async function series(from, to) {
  const months = monthRange(from, to);
  if (!months.length) return [];
  await ensureRange(from, to);
  const rows = new Map(months.map((month) => [month, { month, ...emptyTotals() }]));
  const entries = await db.getAllByRange('entries', 'month', months[0], months[months.length - 1]);
  for (const entry of entries) {
    if (entry.skipped) continue;
    const row = rows.get(entry.month);
    if (!row) continue;
    const amount = Number(entry.amount) || 0;
    if (entry.kind === 'income') row.income += amount;
    else if (entry.recurringId) row.fixed += amount;
    else row.variable += amount;
  }
  return months.map((month) => {
    const row = rows.get(month);
    row.income = round2(row.income);
    row.fixed = round2(row.fixed);
    row.variable = round2(row.variable);
    row.expense = round2(row.fixed + row.variable);
    row.balance = round2(row.income - row.expense);
    return row;
  });
}

async function savingsSeries(from, to) {
  const months = monthRange(from, to);
  if (!months.length) return [];
  await ensureRange(from, to);
  const entries = await db.getAllByRange('entries', 'month', months[0], months[months.length - 1]);
  const categories = await listCategories();
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const rows = new Map(months.map((month) => [month, { month, income: 0, fixed: 0, limits: 0, otherVariable: 0 }]));

  for (const entry of entries) {
    if (entry.skipped) continue;
    const row = rows.get(entry.month);
    if (!row) continue;
    const amount = Number(entry.amount) || 0;
    if (entry.kind === 'income') {
      row.income += amount;
      continue;
    }
    if (entry.recurringId) {
      row.fixed += amount;
      continue;
    }
    const category = categoryById.get(entry.categoryId);
    const limit = category ? effectiveBudget(category, entry.month) : 0;
    if (category && !category.archived && limit > 0) {
      // Los gastos variables de un límite no se suman uno a uno: se usa el
      // límite completo del mes en la fila de límites.
      continue;
    }
    row.otherVariable += amount;
  }

  return months.map((month) => {
    const row = rows.get(month);
    let limits = 0;
    for (const category of categories) {
      if (category.kind !== 'expense' || category.archived) continue;
      const limit = effectiveBudget(category, month);
      if (limit > 0) limits += limit;
    }
    row.income = round2(row.income);
    row.fixed = round2(row.fixed);
    row.limits = round2(limits);
    row.otherVariable = round2(row.otherVariable);
    row.expense = round2(row.fixed + row.limits + row.otherVariable);
    row.balance = round2(row.income - row.expense);
    return row;
  });
}

export async function accumulated(month, settings) {
  const config = settings || (await getSettings());
  if (month < config.startMonth) return { value: null, projected: false };
  const rows = await savingsSeries(config.startMonth, month);
  const total = rows.reduce((sum, row) => sum + row.balance, 0);
  return { value: round2(config.initialBalance + total), projected: month > currentMonth() };
}

// Movimientos manuales -------------------------------------------------------

export async function saveEntry({ id, kind, name, amount, categoryId, date, note }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('El movimiento necesita un concepto.');
  const value = round2(Number(amount));
  if (!Number.isFinite(value) || value <= 0) throw new Error('El importe debe ser mayor que cero.');
  const iso = isDateISO(date) ? date : todayISO();
  const existing = id ? await db.get('entries', id) : null;
  if (existing?.recurringId) throw new Error('Este movimiento pertenece a un gasto fijo.');
  const timestamp = nowISO();
  const status = existing?.status === 'pending' ? 'pending' : 'done';
  const entry = {
    id: existing?.id || uid(),
    month: iso.slice(0, 7),
    kind: kind === 'income' ? 'income' : 'expense',
    origin: kind === 'income' ? 'extra' : 'variable',
    recurringId: null,
    name: cleanName.slice(0, 80),
    amount: value,
    categoryId,
    date: iso,
    note: String(note || '').trim().slice(0, 240),
    overridden: false,
    skipped: false,
    status,
    doneAt: status === 'done' ? existing?.doneAt || timestamp : null,
    createdAt: existing?.createdAt || timestamp,
    updatedAt: timestamp,
  };
  await db.put('entries', entry);
  return entry;
}

export async function deleteEntry(id) {
  await db.del('entries', id);
}

export async function createRecurring({ kind, name, amount, categoryId, day, startMonth, endMonth, note }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('El movimiento fijo necesita un concepto.');
  const value = round2(Number(amount));
  if (!Number.isFinite(value) || value <= 0) throw new Error('El importe debe ser mayor que cero.');
  if (!isMonthKey(startMonth)) throw new Error('El mes de inicio no es válido.');
  if (endMonth && (!isMonthKey(endMonth) || endMonth < startMonth)) throw new Error('El mes final debe ser posterior al inicio.');
  const timestamp = nowISO();
  const recurring = {
    id: uid(),
    kind: kind === 'income' ? 'income' : 'expense',
    name: cleanName.slice(0, 80),
    categoryId,
    day: Math.min(Math.max(Number(day) || 1, 1), 31),
    startMonth,
    endMonth: endMonth || null,
    note: String(note || '').trim().slice(0, 240),
    amountHistory: [{ from: startMonth, amount: value }],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await db.put('recurring', recurring);
  await ensureRange(startMonth, startMonth, [recurring]);
  return recurring;
}

/** Cambia la plantilla y aplica el cambio desde fromMonth (incluido) hacia delante. */
export async function updateRecurring(recurring, { fromMonth, patch }) {
  const updated = {
    ...recurring,
    name: patch.name !== undefined ? String(patch.name).trim().slice(0, 80) : recurring.name,
    categoryId: patch.categoryId || recurring.categoryId,
    day: patch.day !== undefined ? Math.min(Math.max(Number(patch.day) || 1, 1), 31) : recurring.day,
    note: patch.note !== undefined ? String(patch.note).trim().slice(0, 240) : recurring.note,
    endMonth: patch.endMonth !== undefined ? patch.endMonth || null : recurring.endMonth,
    amountHistory: [...(recurring.amountHistory || [])],
    updatedAt: nowISO(),
  };
  if (!updated.name) throw new Error('El movimiento fijo necesita un concepto.');
  if (updated.endMonth && updated.endMonth < updated.startMonth) throw new Error('El mes final debe ser posterior al inicio.');

  if (patch.amount !== undefined) {
    const value = round2(Number(patch.amount));
    if (!Number.isFinite(value) || value <= 0) throw new Error('El importe debe ser mayor que cero.');
    updated.amountHistory = updated.amountHistory.filter((item) => item.from !== fromMonth);
    updated.amountHistory.push({ from: fromMonth, amount: value });
    updated.amountHistory.sort((a, b) => a.from.localeCompare(b.from));
  }
  await db.put('recurring', updated);

  const entries = await db.getAllByIndex('entries', 'recurringId', updated.id);
  const writes = [];
  const kill = [];
  for (const entry of entries) {
    if (entry.month < fromMonth) continue;
    if (updated.endMonth && entry.month > updated.endMonth) {
      kill.push(entry.id);
      continue;
    }
    if (entry.overridden || entry.skipped) continue;
    const amount = amountAt(updated, entry.month);
    if (amount == null) continue;
    if (needsSync(entry, updated, amount, entry.month)) {
      writes.push({
        ...entry,
        amount: round2(amount),
        name: updated.name,
        categoryId: updated.categoryId,
        date: dateForDay(entry.month, updated.day),
        note: updated.note || '',
        updatedAt: nowISO(),
      });
    }
  }
  if (writes.length) await db.bulkPut('entries', writes);
  if (kill.length) await db.bulkDelete('entries', kill);

  if (!updated.endMonth || updated.endMonth >= fromMonth) {
    await ensureRange(fromMonth, fromMonth, [updated]);
  }
  return updated;
}

/** Ajusta solo el mes indicado, sin tocar la plantilla. */
export async function setEntryStatus(entryId, status) {
  const entry = await db.get('entries', entryId);
  if (!entry) throw new Error('El movimiento ya no existe.');
  const next = status === 'pending' ? 'pending' : 'done';
  const timestamp = nowISO();
  const updated = {
    ...entry,
    status: next,
    doneAt: next === 'done' ? entry.doneAt || timestamp : null,
    updatedAt: timestamp,
  };
  await db.put('entries', updated);
  return updated;
}

export async function toggleEntryStatus(entryId) {
  const entry = await db.get('entries', entryId);
  if (!entry) throw new Error('El movimiento ya no existe.');
  return setEntryStatus(entryId, entryStatus(entry) === 'done' ? 'pending' : 'done');
}

export async function overrideRecurringMonth(recurring, month, { name, amount, categoryId, date, note }) {
  const value = round2(Number(amount));
  if (!Number.isFinite(value) || value <= 0) throw new Error('El importe debe ser mayor que cero.');
  const entries = await db.getAllByIndex('entries', 'recurringId', recurring.id);
  let entry = entries.find((item) => item.month === month);
  if (!entry) entry = entryFromRecurring(recurring, month, value);
  const iso = isDateISO(date) ? date : dateForDay(month, recurring.day);
  const status =
    entry.status === 'pending' || entry.status === 'done'
      ? entry.status
      : recurring.kind === 'expense'
        ? 'pending'
        : 'done';
  const updated = {
    ...entry,
    name: String(name || recurring.name).trim().slice(0, 80),
    amount: value,
    categoryId: categoryId || recurring.categoryId,
    date: iso,
    note: String(note || '').trim().slice(0, 240),
    overridden: true,
    skipped: false,
    status,
    doneAt: status === 'done' ? entry.doneAt || nowISO() : null,
    updatedAt: nowISO(),
  };
  await db.put('entries', updated);
  return updated;
}

export async function skipRecurringMonth(recurring, month) {
  const entries = await db.getAllByIndex('entries', 'recurringId', recurring.id);
  let entry = entries.find((item) => item.month === month);
  if (!entry) {
    const amount = amountAt(recurring, month);
    entry = entryFromRecurring(recurring, month, amount == null ? 0 : amount);
  }
  await db.put('entries', { ...entry, skipped: true, updatedAt: nowISO() });
}

export async function restoreRecurringMonth(recurring, month) {
  const entries = await db.getAllByIndex('entries', 'recurringId', recurring.id);
  const entry = entries.find((item) => item.month === month);
  if (!entry) return;
  await db.put('entries', { ...entry, skipped: false, overridden: false, updatedAt: nowISO() });
  await ensureRange(month, month);
}

export async function endRecurringFrom(recurring, month) {
  const previous = addMonths(month, -1);
  if (previous < recurring.startMonth) {
    await deleteRecurring(recurring);
    return;
  }
  await db.put('recurring', { ...recurring, endMonth: previous, updatedAt: nowISO() });
  const entries = await db.getAllByIndex('entries', 'recurringId', recurring.id);
  const kill = entries.filter((entry) => entry.month >= month).map((entry) => entry.id);
  if (kill.length) await db.bulkDelete('entries', kill);
}

export async function deleteRecurring(recurring) {
  const entries = await db.getAllByIndex('entries', 'recurringId', recurring.id);
  if (entries.length) await db.bulkDelete('entries', entries.map((entry) => entry.id));
  await db.del('recurring', recurring.id);
}

// Exportación ----------------------------------------------------------------

export async function exportBackup(appVersion) {
  const data = await db.exportStores();
  const exportedAt = nowISO();
  await saveSettings({ lastBackupAt: exportedAt });
  return {
    app: APP_ID,
    format: BACKUP_FORMAT,
    version: appVersion || '',
    exportedAt,
    data,
  };
}

function sanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isMonthKey(raw.month)) return null;
  const kind = raw.kind === 'income' ? 'income' : 'expense';
  const amount = round2(Number(raw.amount));
  if (!Number.isFinite(amount) || amount < 0) return null;
  const date = isDateISO(raw.date) ? raw.date : `${raw.month}-01`;
  const recurringId = typeof raw.recurringId === 'string' ? raw.recurringId : null;
  const status =
    raw.status === 'pending' || raw.status === 'done'
      ? raw.status
      : defaultEntryStatus({ ...raw, kind, recurringId }, currentMonth());
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    month: raw.month,
    kind,
    origin: kind === 'income' ? (recurringId ? 'recurring' : 'extra') : recurringId ? 'fixed' : 'variable',
    recurringId,
    name: String(raw.name || 'Sin concepto').slice(0, 80),
    amount,
    categoryId: typeof raw.categoryId === 'string' ? raw.categoryId : kind === 'income' ? 'cat-otros-ingreso' : 'cat-otros-gasto',
    date,
    note: String(raw.note || '').slice(0, 240),
    overridden: Boolean(raw.overridden),
    skipped: Boolean(raw.skipped),
    status,
    doneAt: status === 'done' ? raw.doneAt || raw.updatedAt || nowISO() : null,
    createdAt: raw.createdAt || nowISO(),
    updatedAt: raw.updatedAt || nowISO(),
  };
}

function sanitizeRecurring(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isMonthKey(raw.startMonth)) return null;
  const kind = raw.kind === 'income' ? 'income' : 'expense';
  const history = (Array.isArray(raw.amountHistory) ? raw.amountHistory : [])
    .filter((item) => item && isMonthKey(item.from) && Number.isFinite(Number(item.amount)))
    .map((item) => ({ from: item.from, amount: round2(Number(item.amount)) }));
  if (!history.length) {
    const amount = round2(Number(raw.amount));
    if (!Number.isFinite(amount)) return null;
    history.push({ from: raw.startMonth, amount });
  }
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    kind,
    name: String(raw.name || 'Sin concepto').slice(0, 80),
    categoryId: typeof raw.categoryId === 'string' ? raw.categoryId : kind === 'income' ? 'cat-otros-ingreso' : 'cat-otros-gasto',
    day: Math.min(Math.max(Number(raw.day) || 1, 1), 31),
    startMonth: raw.startMonth,
    endMonth: isMonthKey(raw.endMonth) && raw.endMonth >= raw.startMonth ? raw.endMonth : null,
    note: String(raw.note || '').slice(0, 240),
    amountHistory: history,
    createdAt: raw.createdAt || nowISO(),
    updatedAt: raw.updatedAt || nowISO(),
  };
}

function sanitizeCategory(raw) {
  if (!raw || typeof raw !== 'object' || !raw.name) return null;
  const history = (Array.isArray(raw.budgetHistory) ? raw.budgetHistory : [])
    .filter((item) => item && isMonthKey(item.from) && Number.isFinite(Number(item.amount)))
    .map((item) => ({ from: item.from, amount: Math.max(0, round2(Number(item.amount))) }))
    .sort((a, b) => a.from.localeCompare(b.from));
  const overrides = {};
  if (raw.budgetOverrides && typeof raw.budgetOverrides === 'object') {
    for (const [month, value] of Object.entries(raw.budgetOverrides)) {
      if (isMonthKey(month) && Number.isFinite(Number(value))) {
        overrides[month] = Math.max(0, round2(Number(value)));
      }
    }
  }
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    kind: raw.kind === 'income' ? 'income' : 'expense',
    name: String(raw.name).slice(0, 40),
    color: /^#[0-9a-f]{6}$/i.test(raw.color || '') ? raw.color : '#64748b',
    archived: Boolean(raw.archived),
    budget: Math.max(0, round2(Number(raw.budget) || 0)),
    budgetHistory: history,
    budgetOverrides: overrides,
    order: Number(raw.order) || 99,
    createdAt: raw.createdAt || nowISO(),
  };
}

export async function importBackup(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('El archivo no tiene el formato esperado.');
  if (payload.app !== APP_ID || !payload.data) throw new Error('Este archivo no es una copia de Cuentas Claras.');
  const data = payload.data;
  const categories = (Array.isArray(data.categories) ? data.categories : [])
    .map(sanitizeCategory)
    .filter(Boolean)
    .map(normalizeBudget);
  if (!categories.length) throw new Error('La copia no contiene categorías válidas.');
  const knownCategories = new Set(categories.map((category) => category.id));
  const fallbackExpense = categories.find((category) => category.kind === 'expense')?.id || 'cat-otros-gasto';
  const fallbackIncome = categories.find((category) => category.kind === 'income')?.id || 'cat-otros-ingreso';

  const recurring = (Array.isArray(data.recurring) ? data.recurring : []).map(sanitizeRecurring).filter(Boolean);
  const recurringIds = new Set(recurring.map((row) => row.id));
  const entries = (Array.isArray(data.entries) ? data.entries : [])
    .map(sanitizeEntry)
    .filter(Boolean)
    .map((entry) => {
      let categoryId = entry.categoryId;
      if (!knownCategories.has(categoryId)) categoryId = entry.kind === 'income' ? fallbackIncome : fallbackExpense;
      let recurringId = entry.recurringId;
      if (recurringId && !recurringIds.has(recurringId)) recurringId = null;
      return { ...entry, categoryId, recurringId, origin: recurringId ? entry.origin : entry.kind === 'income' ? 'extra' : 'variable' };
    });

  const metaRows = (Array.isArray(data.meta) ? data.meta : []).filter((row) => row && typeof row.key === 'string');
  const meta = new Map(metaRows.map((row) => [row.key, row.value]));
  if (!isMonthKey(meta.get('startMonth'))) {
    meta.set('startMonth', entries.length ? entries.map((entry) => entry.month).sort()[0] : currentMonth());
  }
  if (!Number.isFinite(Number(meta.get('initialBalance')))) meta.set('initialBalance', 0);
  meta.set('seeded', true);
  meta.set('importedAt', nowISO());

  await db.importStores({
    entries,
    recurring,
    categories,
    meta: [...meta.entries()].map(([key, value]) => ({ key, value })),
  });
  return { entries: entries.length, recurring: recurring.length, categories: categories.length };
}

export async function wipeAll() {
  await db.clearAll();
  await init();
}

// Exportación CSV ------------------------------------------------------------

function csvCell(value) {
  const text = String(value == null ? '' : value);
  if (/[;"\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csvAmount(value) {
  return (round2(Number(value) || 0)).toFixed(2).replace('.', ',');
}

export async function buildCSV(months) {
  const categories = await listCategories();
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const range = Array.isArray(months) && months.length ? months : null;
  let entries;
  if (range) {
    entries = [];
    for (const month of range) entries.push(...(await db.getAllByIndex('entries', 'month', month)));
  } else {
    entries = await db.getAll('entries');
  }
  entries.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.name.localeCompare(b.name, 'es'));
  const lines = [['Mes', 'Fecha', 'Tipo', 'Origen', 'Categoría', 'Concepto', 'Importe', 'Estado', 'Omitido', 'Nota'].join(';')];
  for (const entry of entries) {
    lines.push(
      [
        entry.month,
        entry.date,
        entry.kind === 'income' ? 'Ingreso' : 'Gasto',
        entry.recurringId ? 'Fijo' : entry.kind === 'income' ? 'Puntual' : 'Variable',
        names.get(entry.categoryId) || 'Sin categoría',
        entry.name,
        csvAmount(entry.amount),
        entryStatusLabel(entry),
        entry.skipped ? 'Sí' : 'No',
        entry.note || '',
      ]
        .map(csvCell)
        .join(';'),
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

// Utilidades para la interfaz ------------------------------------------------

export function recurringAmountLabel(recurring) {
  const current = amountAt(recurring, currentMonth());
  return amountToInput(current == null ? 0 : current);
}

export function recurringStatus(recurring) {
  if (recurring.endMonth && recurring.endMonth < currentMonth()) {
    return `Finalizado en ${monthLabel(recurring.endMonth)}`;
  }
  if (recurring.startMonth > currentMonth()) {
    return `Empieza en ${monthLabel(recurring.startMonth)}`;
  }
  return `Activo desde ${monthLabel(recurring.startMonth)}`;
}

export function monthBounds(month, startMonth) {
  return {
    canPrev: month > startMonth,
    canNext: month < addMonths(currentMonth(), 24),
  };
}

export { daysInMonth };
