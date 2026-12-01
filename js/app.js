// Cuentas Claras · arranque, estado, rutas y acciones.

import * as fmt from './format.js';
import { closeAllSheets, closeSheet, confirmSheet, downloadFile, esc, openSheet, toast, todayStamp } from './dom.js';
import * as model from './model.js';
import * as sheets from './sheets.js';
import { analysisView, budgetView, monthView, mountAnalysisCharts, settingsView } from './views.js';
import { repaintCharts } from './charts.js';

const VERSION = '1.4.3';
const APP_NAME = 'Cuentas Claras';
const TABS = ['mes', 'analisis', 'presupuesto', 'ajustes'];
const TAB_TITLES = { mes: 'Tu mes', analisis: 'Análisis', presupuesto: 'Límites', ajustes: 'Ajustes' };
const LAST_CATEGORY_KEY = 'cc.lastCategory';

const state = {
  tab: 'mes',
  month: fmt.currentMonth(),
  settings: null,
  categories: [],
  recurring: [],
  period: 6,
  view: {},
  installPrompt: null,
  ready: false,
};

let loadToken = 0;

// Arranque -------------------------------------------------------------------

async function boot() {
  try {
    await model.init();
    await reloadCore();
    state.tab = readHash();
    state.month = initialMonth();
    await loadView();
    render();
    bindEvents();
    registerServiceWorker();
    setupInstallPrompt();
    setupPersistentStorage();
    state.ready = true;
    document.documentElement.dataset.ready = '1';
    if (new URLSearchParams(location.search).has('debug')) {
      window.__cc = { model, state, refresh, loadAndRender, version: VERSION };
    }
  } catch (error) {
    showFatal(error);
  }
}

async function reloadCore() {
  state.settings = await model.getSettings();
  state.categories = await model.listCategories();
  state.recurring = await model.listRecurring();
}

function initialMonth() {
  const current = fmt.currentMonth();
  return state.settings.startMonth > current ? state.settings.startMonth : current;
}

function readHash() {
  const raw = location.hash.replace(/^#\/?/, '').split('?')[0];
  return TABS.includes(raw) ? raw : 'mes';
}

// Carga de datos por pestaña -------------------------------------------------

async function loadView() {
  if (state.month < state.settings.startMonth) state.month = state.settings.startMonth;
  if (state.tab === 'mes') state.view.month = await buildMonth();
  else if (state.tab === 'analisis') state.view.analysis = await buildAnalysis();
  else if (state.tab === 'presupuesto') state.view.budget = await buildBudget();
  else state.view.settings = await buildSettings();
}

async function buildMonth() {
  const settings = state.settings;
  await model.ensureRange(settings.startMonth, state.month);
  const data = await model.getMonth(state.month);
  const accum = await model.accumulated(state.month, settings);

  const budgetAlerts = [];
  for (const category of state.categories) {
    if (category.kind !== 'expense' || category.archived) continue;
    const limit = model.effectiveBudget(category, state.month);
    if (!(limit > 0)) continue;
    const spent = data.byCategory.get(category.id) || 0;
    const status = model.budgetStatus(spent, limit);
    if (status.level !== 'ok') budgetAlerts.push({ category, spent, ...status });
  }
  budgetAlerts.sort((a, b) => b.ratio - a.ratio);

  const actual = { income: 0, expense: 0, pendingExpense: 0 };
  for (const entry of data.entries) {
    if (entry.skipped) continue;
    const amount = Number(entry.amount) || 0;
    if (entry.kind === 'income') {
      if (model.entryStatus(entry) === 'done') actual.income += amount;
    } else if (model.entryStatus(entry) === 'done') {
      actual.expense += amount;
    } else {
      actual.pendingExpense += amount;
    }
  }
  actual.income = fmt.round2(actual.income);
  actual.expense = fmt.round2(actual.expense);
  actual.pendingExpense = fmt.round2(actual.pendingExpense);
  actual.balance = fmt.round2(actual.income - actual.expense);

  return {
    data,
    accum,
    actual,
    budgetAlerts,
    showBackupNote: !settings.lastBackupAt && data.entries.length > 0,
  };
}

function deltaFor(current, previous, key) {
  if (!previous) return { diff: null, pct: null };
  const diff = fmt.round2(current[key] - previous[key]);
  const pct = previous[key] ? (diff / Math.abs(previous[key])) * 100 : null;
  return { diff, pct };
}

async function buildAnalysis() {
  const endMonth = fmt.currentMonth();
  const startMonth = state.settings.startMonth;
  if (startMonth > endMonth) return { empty: true, period: state.period, endMonth, startMonth };

  const full = await model.series(startMonth, endMonth);
  if (!full.length) return { empty: true, period: state.period, endMonth, startMonth };

  const chartSeries = full.slice(-state.period);
  const current = full[full.length - 1];
  const previous = full.length > 1 ? full[full.length - 2] : null;
  const previousHasData = Boolean(previous && (previous.income > 0 || previous.expense > 0));

  const monthData = await model.getMonth(endMonth);
  const map = new Map(state.categories.map((category) => [category.id, category]));
  let slices = [...monthData.byCategory.entries()]
    .map(([id, value]) => ({
      label: map.get(id)?.name || 'Sin categoría',
      color: map.get(id)?.color || '#64748b',
      value,
    }))
    .filter((slice) => slice.value > 0)
    .sort((a, b) => b.value - a.value);
  if (slices.length > 5) {
    const rest = slices.slice(4);
    slices = slices.slice(0, 4);
    slices.push({ label: 'Otras', color: '#94a3b8', value: fmt.round2(rest.reduce((sum, slice) => sum + slice.value, 0)) });
  }
  const donutTotal = fmt.round2(slices.reduce((sum, slice) => sum + slice.value, 0));

  let running = state.settings.initialBalance;
  const withAccum = full.map((row) => {
    running = fmt.round2(running + row.balance);
    return { ...row, accum: running };
  });

  return {
    empty: false,
    period: state.period,
    endMonth,
    previousMonth: previous?.month || fmt.addMonths(endMonth, -1),
    chartSeries,
    donut: { slices, total: donutTotal },
    comparison: {
      current,
      previous: previous || { month: fmt.addMonths(endMonth, -1), income: 0, expense: 0, balance: 0 },
      income: deltaFor(current, previousHasData ? previous : null, 'income'),
      expense: deltaFor(current, previousHasData ? previous : null, 'expense'),
      balance: deltaFor(current, previousHasData ? previous : null, 'balance'),
    },
    tableRows: withAccum.slice(-12).reverse(),
  };
}

async function buildBudget() {
  const data = await model.getMonth(state.month);
  const rows = [];
  const unbudgeted = [];
  for (const category of state.categories) {
    if (category.kind !== 'expense' || category.archived) continue;
    const spent = data.byCategory.get(category.id) || 0;
    const limit = model.effectiveBudget(category, state.month);
    if (limit > 0) rows.push({ category, spent, budget: limit });
    else unbudgeted.push({ category, spent });
  }
  rows.sort((a, b) => b.budget - a.budget || a.category.name.localeCompare(b.category.name, 'es'));
  unbudgeted.sort((a, b) => b.spent - a.spent || a.category.name.localeCompare(b.category.name, 'es'));
  const totalBudget = fmt.round2(rows.reduce((sum, row) => sum + row.budget, 0));
  const totalSpent = fmt.round2(rows.reduce((sum, row) => sum + row.spent, 0));
  return {
    rows,
    unbudgeted,
    totals: {
      budget: totalBudget,
      spent: totalSpent,
      remaining: fmt.round2(totalBudget - totalSpent),
      unbudgetedSpent: fmt.round2(unbudgeted.reduce((sum, row) => sum + row.spent, 0)),
    },
  };
}

async function buildSettings() {
  let persisted = false;
  let usage = null;
  try {
    if (navigator.storage?.persisted) persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      usage = estimate?.usage ?? null;
    }
  } catch {
    /* el navegador puede no permitirlo */
  }
  return { persisted, usage, installAvailable: Boolean(state.installPrompt), version: VERSION };
}

// Render ---------------------------------------------------------------------

function render() {
  const root = document.getElementById('view');
  if (!root) return;
  let html = '';
  if (state.tab === 'mes') html = monthView(state);
  else if (state.tab === 'analisis') html = analysisView(state);
  else if (state.tab === 'presupuesto') html = budgetView(state);
  else html = settingsView(state);

  root.innerHTML = html;
  document.title = `${TAB_TITLES[state.tab]} · ${APP_NAME}`;
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('is-active', tab.dataset.tab === state.tab);
    if (tab.dataset.tab === state.tab) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  if (state.tab === 'analisis') mountAnalysisCharts(state, root);
}

async function loadAndRender() {
  const token = ++loadToken;
  try {
    await loadView();
    if (token !== loadToken) return;
    render();
  } catch (error) {
    console.error(error);
    toast(error.message || 'No se ha podido cargar la vista.', { type: 'error' });
  }
}

async function refresh() {
  await reloadCore();
  await loadAndRender();
}

// Navegación -----------------------------------------------------------------

async function onRoute() {
  const tab = readHash();
  const changed = tab !== state.tab;
  state.tab = tab;
  if (!state.ready) return;
  if (changed) window.scrollTo(0, 0);
  await loadAndRender();
}

async function goMonth(month) {
  const min = state.settings.startMonth;
  const max = fmt.addMonths(fmt.currentMonth(), 24);
  const next = month < min ? min : month > max ? max : month;
  if (next === state.month) return;
  state.month = next;
  await loadAndRender();
}

// Acciones -------------------------------------------------------------------

function lastCategory(kind) {
  try {
    const raw = localStorage.getItem(LAST_CATEGORY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const id = parsed[kind];
    const category = state.categories.find((item) => item.id === id && !item.archived && item.kind === kind);
    return category?.id;
  } catch {
    return null;
  }
}

function rememberCategory(kind, id) {
  try {
    const raw = localStorage.getItem(LAST_CATEGORY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[kind] = id;
    localStorage.setItem(LAST_CATEGORY_KEY, JSON.stringify(parsed));
  } catch {
    /* sin almacenamiento auxiliar */
  }
}

function fallbackCategory(kind) {
  const preferred = kind === 'income' ? 'cat-extra' : 'cat-otros-gasto';
  const byId = state.categories.find((category) => category.id === preferred && category.kind === kind && !category.archived);
  if (byId) return byId.id;
  return state.categories.find((category) => category.kind === kind && !category.archived)?.id;
}

const LIMIT_COLORS = ['#0f766e', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#65a30d'];

/**
 * Crea o actualiza un límite mensual. Internamente es una categoría de gasto
 * con presupuesto: así los gastos diarios se le asignan y las cuentas cuadran.
 */
async function saveLimit({ category, name, amount, scope = 'future', month }) {
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Escribe un nombre.');
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error('Escribe un límite mayor que cero.');

  let target = category;
  if (target) {
    const duplicate = state.categories.find(
      (item) => item.kind === 'expense' && item.id !== target.id && item.name.toLowerCase() === cleanName.toLowerCase(),
    );
    if (duplicate) throw new Error('Ya hay otra categoría con ese nombre.');
    if (target.name !== cleanName) {
      target = await model.saveCategory({
        id: target.id,
        kind: target.kind,
        name: cleanName,
        color: target.color,
        archived: target.archived,
      });
    }
  } else {
    const existing = state.categories.find(
      (item) => item.kind === 'expense' && !item.archived && item.name.toLowerCase() === cleanName.toLowerCase(),
    );
    target =
      existing ||
      (await model.saveCategory({
        kind: 'expense',
        name: cleanName,
        color: LIMIT_COLORS[state.categories.filter((item) => item.kind === 'expense').length % LIMIT_COLORS.length],
      }));
  }

  await model.setBudgetForMonth(target.id, month, value, scope);
  await refresh();

  if (!category) toast('Límite creado');
  else if (scope === 'month') toast(`Límite ajustado solo ${fmt.monthSentence(month)}`);
  else toast(`Límite actualizado desde ${fmt.monthSentence(month)}`);
}

async function entryContext(id) {
  const entry = await model.getEntry(id);
  if (!entry) throw new Error('Ese movimiento ya no existe.');
  return entry;
}

async function monthDataFor(month) {
  if (state.view.month?.data?.month === month) return state.view.month.data;
  return model.getMonth(month);
}

/**
 * Avisa con un toast si al guardar un gasto se ha llegado al 80 % del límite
 * o se ha superado. Devuelve true si ya se ha mostrado el aviso.
 */
async function budgetAlertFor(categoryId, month, kind) {
  if (kind !== 'expense') return false;
  const category = state.categories.find((item) => item.id === categoryId);
  if (!category) return false;
  const limit = model.effectiveBudget(category, month);
  if (!(limit > 0)) return false;
  const data = await monthDataFor(month);
  const spent = data.byCategory.get(categoryId) || 0;
  const status = model.budgetStatus(spent, limit);
  if (status.level === 'over') {
    toast(
      `${category.name}: ${fmt.money(spent)} de ${fmt.money(limit)} · te has pasado ${fmt.money(status.excess)}`,
      { type: 'error', duration: 6500 },
    );
    return true;
  }
  if (status.level === 'warn') {
    toast(
      `${category.name}: ${fmt.money(spent)} de ${fmt.money(limit)} · te quedan ${fmt.money(status.remaining)}`,
      { type: 'warn', duration: 5500 },
    );
    return true;
  }
  return false;
}

async function openEntryForm({ entry = null, kind = 'expense', categoryId = null } = {}) {
  closeAllSheets();
  sheets.openEntrySheet({
    entry,
    kind,
    month: state.month,
    categories: state.categories,
    defaultCategoryId: entry ? undefined : categoryId || lastCategory(kind) || fallbackCategory(kind),
    onSave: async (payload) => {
      const saved = await model.saveEntry(payload);
      rememberCategory(saved.kind, saved.categoryId);
      if (saved.month !== state.month) state.month = saved.month;
      await refresh();
      const alerted = await budgetAlertFor(saved.categoryId, saved.month, saved.kind);
      if (!alerted) toast(payload.id ? 'Movimiento actualizado' : 'Movimiento añadido');
    },
  });
}

async function openRecurringForm({ recurring = null, month = state.month, kind = 'expense' } = {}) {
  closeAllSheets();
  let entry = null;
  if (recurring) {
    const data = await monthDataFor(month);
    entry = data.entries.find((item) => item.recurringId === recurring.id) || null;
  }
  const isNew = !recurring;
  const recordKind = recurring?.kind || (kind === 'income' ? 'income' : 'expense');
  sheets.openRecurringSheet({
    recurring,
    entry,
    month,
    categories: state.categories,
    isNew,
    kind: recordKind,
    onSave: async (payload) => {
      let created = null;
      let message = 'Movimiento fijo actualizado';
      if (isNew) {
        created = await model.createRecurring({
          kind: recordKind,
          name: payload.name,
          amount: payload.amount,
          categoryId: payload.categoryId,
          day: payload.day,
          startMonth: payload.startMonth,
          endMonth: payload.endMonth,
          note: payload.note,
        });
        rememberCategory(created.kind, created.categoryId);
        if (created.startMonth !== state.month && created.startMonth <= fmt.currentMonth()) state.month = created.startMonth;
        message = created.kind === 'income' ? 'Ingreso fijo creado' : 'Gasto fijo creado';
      } else if (payload.scope === 'month') {
        const day = fmt.dayOfDate(payload.date);
        if (!payload.date || payload.date.slice(0, 7) !== month) throw new Error('La fecha debe estar dentro del mes.');
        await model.overrideRecurringMonth(recurring, month, {
          name: payload.name,
          amount: payload.amount,
          categoryId: payload.categoryId,
          date: fmt.dateForDay(month, day),
          note: payload.note,
        });
        message = `Ajustado solo ${fmt.monthLabel(month).toLowerCase()}`;
      } else {
        await model.updateRecurring(recurring, {
          fromMonth: month,
          patch: {
            name: payload.name,
            amount: payload.amount,
            categoryId: payload.categoryId,
            day: payload.day,
            endMonth: payload.endMonth,
            note: payload.note,
          },
        });
      }
      await refresh();
      const alertMonth = created ? created.startMonth : month;
      const alerted = await budgetAlertFor(payload.categoryId, alertMonth, recordKind);
      if (!alerted) toast(message);
    },
  });
}

function openRecurringChooser() {
  const html = `<h2 class="sheet-title">Añadir movimiento fijo</h2>
    <p class="sheet-sub">Se aplicará automáticamente en cada mes.</p>
    <div class="choices" style="margin-top:16px">
      <button type="button" class="choice" data-action="add-recurring" data-kind="expense">
        <span class="choice-body">
          <strong>Gasto fijo</strong>
          <small>Alquiler, suministros, seguros, suscripciones…</small>
        </span>
      </button>
      <button type="button" class="choice" data-action="add-recurring" data-kind="income">
        <span class="choice-body">
          <strong>Ingreso fijo</strong>
          <small>Nómina, pensión, alquiler cobrado…</small>
        </span>
      </button>
    </div>
    <div class="sheet-actions"><button type="button" class="btn btn-ghost btn-block" data-action="close-sheet">Cancelar</button></div>`;
  openSheet(html, { label: 'Añadir movimiento fijo' });
}

async function deleteRecurring(recurring, month, mode) {
  if (mode === 'skip') {
    await model.skipRecurringMonth(recurring, month);
    toast(`Omitido en ${fmt.monthLabel(month).toLowerCase()}`);
    return;
  }
  if (mode === 'end') {
    const removesAll = month <= recurring.startMonth;
    await model.endRecurringFrom(recurring, month);
    toast(removesAll ? 'Movimiento fijo eliminado' : 'El movimiento fijo deja de aplicarse');
    return;
  }
  const ok = await confirmSheet({
    title: 'Eliminar todo el histórico',
    message: `Se borrará «${esc(recurring.name)}» y todos sus movimientos, también los de meses pasados. Esta acción no se puede deshacer.`,
    confirmLabel: 'Eliminar todo',
    danger: true,
  });
  if (!ok) return;
  await model.deleteRecurring(recurring);
  toast('Movimiento fijo eliminado');
}

async function exportJSON() {
  const backup = await model.exportBackup(VERSION);
  downloadFile(`cuentas-claras-${todayStamp()}.json`, JSON.stringify(backup, null, 2), 'application/json');
  state.settings = await model.getSettings();
  toast('Copia de seguridad descargada');
  if (state.tab === 'ajustes') await loadAndRender();
}

async function exportCSV(months) {
  const csv = await model.buildCSV(months);
  const name = months && months.length ? `cuentas-claras-${months[0]}.csv` : `cuentas-claras-completo-${todayStamp()}.csv`;
  downloadFile(name, csv, 'text/csv');
  toast('CSV descargado');
}

async function importFile(file) {
  if (!file) return;
  let payload;
  try {
    payload = JSON.parse(await file.text());
  } catch {
    throw new Error('El archivo no es un JSON válido.');
  }
  if (!payload || payload.app !== 'cuentas-claras' || !payload.data) {
    throw new Error('Ese archivo no es una copia de Cuentas Claras.');
  }
  const when = payload.exportedAt ? new Date(payload.exportedAt).toLocaleString('es-ES') : 'una fecha desconocida';
  const ok = await confirmSheet({
    title: 'Restaurar copia',
    message: `Se sustituirán todos los datos actuales por los de la copia del <strong>${esc(when)}</strong>. Esta acción no se puede deshacer.`,
    confirmLabel: 'Restaurar',
    danger: true,
  });
  if (!ok) return;
  const counts = await model.importBackup(payload);
  await reloadCore();
  state.month = initialMonth();
  await loadAndRender();
  toast(`Copia restaurada: ${counts.entries} movimientos`);
}

async function wipeData() {
  const ok = await confirmSheet({
    title: 'Borrar todos los datos',
    message: 'Se eliminarán todos los movimientos, movimientos fijos y categorías de este dispositivo. <strong>No se puede deshacer.</strong> Exporta una copia antes si la necesitas.',
    confirmLabel: 'Borrar todo',
    danger: true,
  });
  if (!ok) return;
  await model.wipeAll();
  try {
    localStorage.removeItem(LAST_CATEGORY_KEY);
  } catch {
    /* ignore */
  }
  await reloadCore();
  state.month = initialMonth();
  await loadAndRender();
  toast('Datos borrados');
}

async function handleAction(action, element) {
  switch (action) {
    case 'close-sheet':
      closeSheet();
      return;
    case 'help':
      sheets.openHelpSheet();
      return;
    case 'goto': {
      const tab = element.dataset.tab;
      if (TABS.includes(tab)) {
        if (tab === state.tab) window.scrollTo(0, 0);
        else location.hash = `#/${tab}`;
      }
      return;
    }
    case 'month-prev':
      closeAllSheets();
      await goMonth(fmt.addMonths(state.month, -1));
      return;
    case 'month-next':
      closeAllSheets();
      await goMonth(fmt.addMonths(state.month, 1));
      return;
    case 'month-today':
      closeAllSheets();
      await goMonth(fmt.currentMonth());
      return;
    case 'month-pick':
      sheets.openMonthPicker({
        month: state.month,
        minMonth: state.settings.startMonth,
        maxMonth: fmt.addMonths(fmt.currentMonth(), 24),
        onPick: async (month) => {
          await goMonth(month);
        },
      });
      return;
    case 'add-entry':
      await openEntryForm({
        kind: element.dataset.kind === 'income' ? 'income' : 'expense',
        categoryId: element.dataset.category || null,
      });
      return;
    case 'add-income':
      closeAllSheets();
      sheets.openIncomeChooser();
      return;
    case 'add-recurring':
      await openRecurringForm({ month: state.month, kind: element.dataset.kind === 'income' ? 'income' : 'expense' });
      return;
    case 'add-recurring-chooser':
      closeAllSheets();
      openRecurringChooser();
      return;
    case 'toggle-entry-status': {
      const entry = await model.getEntry(element.dataset.id);
      if (!entry) return;
      const updated = await model.toggleEntryStatus(entry.id);
      await refresh();
      toast(
        updated.status === 'done'
          ? updated.kind === 'income'
            ? 'Marcado como cobrado'
            : 'Marcado como pagado'
          : 'Marcado como pendiente',
      );
      return;
    }
    case 'edit-entry': {
      const entry = await entryContext(element.dataset.id);
      if (entry.recurringId) {
        const recurring = state.recurring.find((item) => item.id === entry.recurringId);
        if (!recurring) throw new Error('El movimiento fijo ya no existe.');
        await openRecurringForm({ recurring, month: entry.month });
      } else {
        await openEntryForm({ entry });
      }
      return;
    }
    case 'edit-recurring': {
      const recurring = state.recurring.find((item) => item.id === element.dataset.id);
      if (!recurring) throw new Error('Ese movimiento fijo ya no existe.');
      await openRecurringForm({ recurring, month: state.month });
      return;
    }
    case 'restore-recurring': {
      const entry = await entryContext(element.dataset.id);
      const recurring = state.recurring.find((item) => item.id === entry.recurringId);
      if (!recurring) throw new Error('El movimiento fijo ya no existe.');
      await model.restoreRecurringMonth(recurring, entry.month);
      await refresh();
      toast('Movimiento recuperado');
      return;
    }
    case 'restore-recurring-month': {
      const recurring = state.recurring.find((item) => item.id === element.dataset.recId);
      if (!recurring) throw new Error('El movimiento fijo ya no existe.');
      await model.restoreRecurringMonth(recurring, element.dataset.month);
      closeAllSheets();
      await refresh();
      toast('Movimiento recuperado');
      return;
    }
    case 'skip-recurring': {
      const recurring = state.recurring.find((item) => item.id === element.dataset.recId);
      const month = element.dataset.month;
      if (!recurring) throw new Error('El movimiento fijo ya no existe.');
      closeAllSheets();
      const ok = await confirmSheet({
        title: `Omitir ${fmt.monthLabel(month).toLowerCase()}`,
        message: `«${esc(recurring.name)}» no contará en ${fmt.monthLabel(month).toLowerCase()}. Podrás recuperarlo desde la lista del mes.`,
        confirmLabel: 'Omitir',
      });
      if (!ok) return;
      await model.skipRecurringMonth(recurring, month);
      await refresh();
      toast('Omitido solo este mes');
      return;
    }
    case 'delete-recurring-options': {
      const recurring = state.recurring.find((item) => item.id === element.dataset.recId);
      const month = element.dataset.month;
      if (!recurring) throw new Error('El movimiento fijo ya no existe.');
      closeAllSheets();
      sheets.openDeleteRecurringSheet({
        recurring,
        month,
        onChoose: async (mode) => {
          await deleteRecurring(recurring, month, mode);
          await refresh();
        },
      });
      return;
    }
    case 'delete-entry': {
      const entry = await entryContext(element.dataset.id);
      closeAllSheets();
      const ok = await confirmSheet({
        title: 'Eliminar movimiento',
        message: `¿Seguro que quieres eliminar «${esc(entry.name)}» (${fmt.money(entry.amount)}) de ${fmt.monthLabel(entry.month).toLowerCase()}?`,
        confirmLabel: 'Eliminar',
        danger: true,
      });
      if (!ok) return;
      await model.deleteEntry(entry.id);
      await refresh();
      toast('Movimiento eliminado');
      return;
    }
    case 'open-limit': {
      const category = state.categories.find((item) => item.id === element.dataset.id);
      const limit = category ? model.effectiveBudget(category, state.month) : 0;
      if (!category || !(limit > 0)) throw new Error('Ese límite ya no existe.');
      const data = await monthDataFor(state.month);
      const spent = data.byCategory.get(category.id) || 0;
      const status = model.budgetStatus(spent, limit);
      const entries = data.entries
        .filter((entry) => entry.kind === 'expense' && entry.categoryId === category.id)
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      closeAllSheets();
      sheets.openLimitDetailSheet({ category, month: state.month, entries, status });
      return;
    }
    case 'add-budget':
      closeAllSheets();
      sheets.openLimitForm({
        category: null,
        month: state.month,
        onSave: async ({ name, amount, scope }) =>
          saveLimit({ category: null, name, amount, scope, month: state.month }),
      });
      return;
    case 'open-remove-limit': {
      const category = state.categories.find((item) => item.id === element.dataset.id);
      const month = element.dataset.month || state.month;
      if (!category) return;
      closeAllSheets();
      sheets.openRemoveLimitSheet({
        category,
        month,
        onChoose: async (scope) => {
          await model.setBudgetForMonth(category.id, month, 0, scope);
          await refresh();
          toast(
            scope === 'month'
              ? `Límite quitado solo ${fmt.monthSentence(month)}`
              : `Límite quitado desde ${fmt.monthSentence(month)}`,
          );
        },
      });
      return;
    }
    case 'edit-budget': {
      const category = state.categories.find((item) => item.id === element.dataset.id);
      if (!category) throw new Error('La categoría ya no existe.');
      closeAllSheets();
      const data = await monthDataFor(state.month);
      sheets.openLimitForm({
        category,
        month: state.month,
        spent: data.byCategory.get(category.id) || 0,
        onSave: async ({ name, amount, scope }) =>
          saveLimit({ category, name, amount, scope, month: state.month }),
      });
      return;
    }
    case 'add-category':
      sheets.openCategorySheet({
        category: null,
        kind: element.dataset.kind === 'income' ? 'income' : 'expense',
        onSave: async (payload) => {
          await model.saveCategory(payload);
          await refresh();
          toast('Categoría creada');
        },
      });
      return;
    case 'edit-category': {
      const category = state.categories.find((item) => item.id === element.dataset.id);
      if (!category) throw new Error('La categoría ya no existe.');
      sheets.openCategorySheet({
        category,
        onSave: async (payload) => {
          await model.saveCategory(payload);
          await refresh();
          toast('Categoría actualizada');
        },
      });
      return;
    }
    case 'delete-category': {
      const category = state.categories.find((item) => item.id === element.dataset.id);
      if (!category) return;
      closeAllSheets();
      const ok = await confirmSheet({
        title: 'Eliminar categoría',
        message: `¿Eliminar «${esc(category.name)}»? Solo es posible si no tiene movimientos. Si los tiene, archívala en vez de borrarla.`,
        confirmLabel: 'Eliminar',
        danger: true,
      });
      if (!ok) return;
      try {
        await model.deleteCategory(category.id);
        await refresh();
        toast('Categoría eliminada');
      } catch (error) {
        toast(error.message || 'No se ha podido eliminar.', { type: 'error' });
      }
      return;
    }
    case 'export-json':
      await exportJSON();
      return;
    case 'import-json': {
      const input = document.getElementById('import-file');
      if (input) input.click();
      return;
    }
    case 'export-csv-month':
      await exportCSV([state.month]);
      return;
    case 'export-csv-all':
      await exportCSV();
      return;
    case 'install-app': {
      if (state.installPrompt) {
        const prompt = state.installPrompt;
        state.installPrompt = null;
        await prompt.prompt();
        const choice = await prompt.userChoice;
        if (choice?.outcome === 'accepted') toast('Instalando la aplicación…');
        else toast('Instalación cancelada');
        await refresh();
      } else {
        sheets.openInstallHelp();
      }
      return;
    }
    case 'persist-storage': {
      if (!navigator.storage?.persist) {
        toast('Este navegador no permite proteger el almacenamiento.', { type: 'error' });
        return;
      }
      const granted = await navigator.storage.persist();
      toast(granted ? 'Datos protegidos' : 'El navegador no ha concedido la protección', { type: granted ? 'ok' : 'error' });
      await refresh();
      return;
    }
    case 'wipe-data':
      await wipeData();
      return;
    default:
      return;
  }
}

// Eventos --------------------------------------------------------------------

function bindEvents() {
  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    if (target.tagName === 'A') return;
    event.preventDefault();
    handleAction(target.dataset.action, target).catch((error) => {
      console.error(error);
      toast(error.message || 'No se ha podido completar la acción.', { type: 'error' });
    });
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target.matches('[data-setting]')) {
      saveSetting(target).catch((error) => {
        console.error(error);
        toast(error.message || 'No se ha podido guardar.', { type: 'error' });
      });
      return;
    }
    if (target.matches('input[name="period"]')) {
      state.period = Number(target.value) === 12 ? 12 : 6;
      loadAndRender();
      return;
    }
    if (target.id === 'import-file') {
      const file = target.files?.[0];
      target.value = '';
      importFile(file).catch((error) => {
        console.error(error);
        toast(error.message || 'No se ha podido importar.', { type: 'error' });
      });
    }
  });

  window.addEventListener('hashchange', onRoute);

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.tab === 'analisis') repaintCharts();
  });

  window.addEventListener('error', (event) => {
    if (event.error) showFatal(event.error);
  });

  window.addEventListener('unhandledrejection', (event) => {
    console.error('Promesa rechazada', event.reason);
    if (!state.ready) showFatal(event.reason);
  });
}

async function saveSetting(input) {
  const key = input.dataset.setting;
  if (state.tab !== 'ajustes') return;
  if (key === 'startMonth') {
    if (!fmt.isMonthKey(input.value)) return;
    await model.saveSettings({ startMonth: input.value });
    if (state.month < input.value) state.month = input.value;
    await refresh();
    toast('Mes de inicio actualizado');
    return;
  }
  if (key === 'initialBalance') {
    const raw = String(input.value || '').trim();
    const value = raw === '' ? 0 : fmt.parseAmount(raw);
    if (!Number.isFinite(value)) {
      toast('Ese saldo no es válido.', { type: 'error' });
      input.value = fmt.amountToInput(state.settings.initialBalance);
      return;
    }
    await model.saveSettings({ initialBalance: value });
    await refresh();
    toast('Saldo inicial actualizado');
  }
}

// PWA ------------------------------------------------------------------------

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('./sw.js').catch((error) => {
    console.warn('No se ha podido registrar el service worker:', error);
  });
}

function setupInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    if (state.ready && state.tab === 'ajustes') loadAndRender();
  });
  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    toast('Aplicación instalada en el móvil');
    if (state.ready) loadAndRender();
  });
}

async function setupPersistentStorage() {
  try {
    if (!navigator.storage?.persisted) return;
    const already = await navigator.storage.persisted();
    if (!already) await navigator.storage.persist();
  } catch {
    /* no es imprescindible */
  }
}

function showFatal(error) {
  console.error(error);
  const bar = document.getElementById('fatal');
  if (!bar) return;
  bar.hidden = false;
  bar.innerHTML = `<strong>Ha ocurrido un error</strong>${esc(error?.message || String(error))}. Recarga la página para continuar.`;
}

boot();
