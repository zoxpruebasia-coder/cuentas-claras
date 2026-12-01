// Vistas de las cuatro pestañas. Devuelven HTML y montan los gráficos al final.

import * as fmt from './format.js';
import { esc, icon } from './dom.js';
import { renderBars, renderDonut } from './charts.js';
import { amountAt, budgetStatus, effectiveBudget, entryStatus, entryStatusLabel } from './model.js';

const PALETTE_FALLBACK = '#64748b';

function categoryMap(categories) {
  return new Map(categories.map((category) => [category.id, category]));
}

function colorOf(map, id) {
  return map.get(id)?.color || PALETTE_FALLBACK;
}

function nameOf(map, id) {
  return map.get(id)?.name || 'Sin categoría';
}

function sumAmount(entries) {
  return entries.reduce((total, entry) => total + (entry.skipped ? 0 : Number(entry.amount) || 0), 0);
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${Math.round(bytes || 0)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function relativeDate(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const diffMs = Date.now() - date.getTime();
  const days = Math.floor(diffMs / 86400000);
  if (days <= 0) return 'hoy';
  if (days === 1) return 'ayer';
  if (days < 30) return `hace ${days} días`;
  const settings = { day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' };
  return date.toLocaleDateString('es-ES', settings);
}

function pageHead(eyebrow, title, { sub = '', action = '' } = {}) {
  return `<header class="page-head">
    <div>
      <p class="eyebrow">${esc(eyebrow)}</p>
      <h1 class="page-title">${esc(title)}</h1>
      ${sub ? `<p class="page-sub">${sub}</p>` : ''}
    </div>
    ${action ? `<div class="head-actions">${action}</div>` : ''}
  </header>`;
}

function monthNav(state) {
  const { month, settings } = state;
  const isCurrent = month === fmt.currentMonth();
  const canPrev = month > settings.startMonth;
  const canNext = month < fmt.addMonths(fmt.currentMonth(), 24);
  const showToday = !isCurrent && fmt.currentMonth() >= settings.startMonth;
  return `<div class="month-nav">
    <button type="button" class="nav-arrow" data-action="month-prev" aria-label="Mes anterior" ${canPrev ? '' : 'disabled'}>
      ${icon('chevron-left')}
    </button>
    <button type="button" class="month-label" data-action="month-pick" aria-haspopup="dialog">
      ${esc(fmt.monthLabel(month))}
      ${icon('chevron-down')}
    </button>
    ${showToday ? '<button type="button" class="today-chip" data-action="month-today">Hoy</button>' : ''}
    <button type="button" class="nav-arrow" data-action="month-next" aria-label="Mes siguiente" ${canNext ? '' : 'disabled'}>
      ${icon('chevron-right')}
    </button>
  </div>`;
}

function entryRow(entry, map, { compact = false } = {}) {
  const color = colorOf(map, entry.categoryId);
  const category = nameOf(map, entry.categoryId);
  const meta = [compact ? null : category && category !== entry.name ? category : null, fmt.dateLabel(entry.date)].filter(Boolean).join(' · ');
  const status = entryStatus(entry);
  const statusClass = status === 'pending' ? 'is-pending' : 'is-done';
  const statusLabel = entryStatusLabel(entry);
  const statusAction =
    status === 'done' ? 'Marcar como pendiente' : entry.kind === 'income' ? 'Marcar como cobrado' : 'Marcar como pagado';
  let tag = '';
  if (entry.skipped) tag = '<span class="tag tag-neutral">Omitido</span>';
  else if (entry.overridden) tag = '<span class="tag">Ajustado</span>';
  else if (entry.kind === 'income') tag = entry.recurringId ? '<span class="tag tag-neutral">Fijo</span>' : '<span class="tag tag-neutral">Puntual</span>';
  const restore =
    entry.skipped && entry.recurringId
      ? `<button type="button" class="row-side" data-action="restore-recurring" data-id="${esc(entry.id)}">Deshacer</button>`
      : '';
  const statusButton = entry.skipped
    ? ''
    : `<button type="button" class="status-toggle ${statusClass}" data-action="toggle-entry-status" data-id="${esc(entry.id)}" aria-pressed="${status === 'done'}" aria-label="${statusAction}" title="${statusAction}">${icon(status === 'done' ? 'check' : 'clock')}</button>`;
  const statusTag = entry.skipped ? '' : `<span class="row-status ${statusClass}">${statusLabel}</span>`;
  const rowIcon = compact
    ? ''
    : `<span class="row-icon" style="--c:${esc(color)}" aria-hidden="true"></span>`;
  return `<li class="row ${entry.skipped ? 'is-skipped' : `has-status ${statusClass}`} ${compact ? 'is-compact' : ''}">
    ${statusButton}
    <button type="button" class="row-main" data-action="edit-entry" data-id="${esc(entry.id)}">
      ${rowIcon}
      <span class="row-text">
        <span class="row-title">${esc(entry.name)}</span>
        <span class="row-meta row-meta-status"><span class="row-meta-text">${esc(meta)}</span> ${tag} ${statusTag}</span>
      </span>
      <span class="row-amount ${entry.kind === 'income' ? 'is-income' : ''}">${entry.kind === 'income' ? '+' : ''}${fmt.money(entry.amount)}</span>
    </button>
    ${restore}
  </li>`;
}

function emptyState({ iconName, title, text, action = '' }) {
  return `<div class="empty">
    <span class="empty-icon">${icon(iconName)}</span>
    <p class="empty-title">${esc(title)}</p>
    <p class="empty-text">${esc(text)}</p>
    ${action}
  </div>`;
}

// Mes ------------------------------------------------------------------------

export function monthView(state) {
  const { month, categories, settings } = state;
  const view = state.view.month;
  const data = view.data;
  const map = categoryMap(categories);
  const incomes = data.entries.filter((entry) => entry.kind === 'income');
  const fixed = data.entries.filter((entry) => entry.kind === 'expense' && entry.recurringId);
  const variableAll = data.entries.filter((entry) => entry.kind === 'expense' && !entry.recurringId);
  const totals = data.totals;
  const actual = view.actual || { balance: totals.balance, expense: totals.expense, pendingExpense: 0 };
  const isNegative = actual.balance < 0;
  const startsHere = month === settings.startMonth && month > fmt.currentMonth();
  const monthSub = startsHere ? `Empiezas en ${fmt.monthSentence(month)}` : fmt.relativeMonthLabel(month);

  const limits = categories
    .filter((category) => category.kind === 'expense' && !category.archived && effectiveBudget(category, month) > 0)
    .map((category) => {
      const limit = effectiveBudget(category, month);
      const spent = data.byCategory.get(category.id) || 0;
      const entries = variableAll.filter((entry) => entry.categoryId === category.id);
      return { category, spent, limit, entries, status: budgetStatus(spent, limit) };
    })
    .sort((a, b) => {
      const rank = { over: 0, warn: 1, ok: 2 };
      const byLevel = rank[a.status.level] - rank[b.status.level];
      if (byLevel !== 0) return byLevel;
      if (a.status.level === 'ok') return (b.category.createdAt || '').localeCompare(a.category.createdAt || '');
      return b.status.ratio - a.status.ratio;
    });

  const limitCategoryIds = new Set(limits.map((item) => item.category.id));
  const variable = variableAll.filter((entry) => !limitCategoryIds.has(entry.categoryId));

  const limitCards = limits
    .map(({ category, spent, limit, status, entries }) => {
      const levelClass = status.level === 'over' ? 'is-over' : status.level === 'warn' ? 'is-warn' : '';
      const entryList = entries.length
        ? `<div class="card limit-entries"><ul class="list">${entries
            .map((entry) => entryRow(entry, map, { compact: true }))
            .join('')}</ul></div>`
        : '';
      return `<div class="limit-block">
        <div class="limit-card ${levelClass}">
          <button type="button" class="limit-main" data-action="open-limit" data-id="${esc(category.id)}">
            <span class="limit-top">
              <span class="limit-name"><span class="dot" style="--c:${esc(category.color)}" aria-hidden="true"></span>${esc(category.name)}</span>
              <span class="limit-values">${fmt.money(spent)} <small>/ ${fmt.money(limit)}</small></span>
            </span>
            <span class="bar ${levelClass}"><span style="width:${Math.min(100, Math.max(0, status.ratio * 100))}%"></span></span>
            <span class="limit-foot">
              <span>${Math.round(status.ratio * 100)} % usado</span>
              <span class="${status.level === 'over' ? 'over' : ''}">${status.level === 'over' ? `Excedido ${fmt.money(status.excess)}` : `Quedan ${fmt.money(status.remaining)}`}</span>
            </span>
          </button>
          <button type="button" class="limit-add" data-action="add-entry" data-kind="expense" data-category="${esc(category.id)}" aria-label="Añadir gasto a ${esc(category.name)}">${icon('plus')}</button>
        </div>
        ${entryList}
      </div>`;
    })
    .join('');

  const limitsSection = `<section class="section">
    <div class="section-head">
      <h2 class="section-title">Límites de gasto <span class="count">${limits.length}</span></h2>
      <button type="button" class="add-btn" data-action="add-budget">${icon('plus')}Nuevo</button>
    </div>
    ${
      limits.length
        ? `<div class="limit-cards">${limitCards}</div>`
        : `<div class="note">Crea un límite mensual, por ejemplo 150 € para gastos diarios, y ve sumando gastos.
            <button type="button" class="btn btn-ghost btn-sm" style="margin-top:10px" data-action="add-budget">${icon('plus')}Crear límite</button>
          </div>`
    }
  </section>`;

  const budgetAlerts = view.budgetAlerts || [];
  const bannerOver = budgetAlerts.some((alert) => alert.level === 'over');
  const budgetBanner = budgetAlerts.length
    ? `<div class="budget-banner ${bannerOver ? 'is-over' : 'is-warn'}">
        <span class="budget-banner-icon">${icon('alert')}</span>
        <div class="budget-banner-body">
          <p class="budget-banner-title">${bannerOver ? 'Límite superado' : 'Cerca del límite'}</p>
          ${budgetAlerts
            .slice(0, 2)
            .map(
              (alert) =>
                `<p class="budget-banner-item"><strong>${esc(alert.category.name)}</strong> ${fmt.money(alert.spent)} de ${fmt.money(alert.limit)} · ${
                  alert.level === 'over' ? `te pasas ${fmt.money(alert.excess)}` : `quedan ${fmt.money(alert.remaining)}`
                }</p>`,
            )
            .join('')}
          ${budgetAlerts.length > 2 ? `<p class="budget-banner-more">y ${budgetAlerts.length - 2} más</p>` : ''}
        </div>
        <button type="button" class="budget-banner-link" data-action="goto" data-tab="presupuesto">Ver</button>
      </div>`
    : '';

  const incomeSection = `<section class="section">
    <div class="section-head">
      <h2 class="section-title">Ingresos <span class="count">${incomes.length}</span></h2>
      <span class="section-total">${fmt.money(totals.income)}</span>
      <button type="button" class="add-btn" data-action="add-income">${icon('plus')}Añadir</button>
    </div>
    <div class="card">
      ${
        incomes.length
          ? `<ul class="list">${incomes.map((entry) => entryRow(entry, map)).join('')}</ul>`
          : emptyState({
              iconName: 'wallet',
              title: 'Sin ingresos este mes',
              text: 'Añade tu nómina como ingreso fijo y se repetirá cada mes.',
              action: '<button type="button" class="btn btn-ghost btn-sm" data-action="add-income">Añadir ingreso</button>',
            })
      }
    </div>
  </section>`;

  const fixedSection = `<section class="section">
    <div class="section-head">
      <h2 class="section-title">Gastos fijos <span class="count">${fixed.length}</span></h2>
      <span class="section-total">${fmt.money(sumAmount(fixed))}</span>
      <button type="button" class="add-btn" data-action="add-recurring" data-kind="expense">${icon('plus')}Añadir</button>
    </div>
    <div class="card">
      ${
        fixed.length
          ? `<ul class="list">${fixed.map((entry) => entryRow(entry, map)).join('')}</ul>`
          : emptyState({
              iconName: 'refresh',
              title: 'Sin gastos fijos',
              text: 'Alquiler, luz, seguros… se aplican solos en cada mes.',
              action: '<button type="button" class="btn btn-ghost btn-sm" data-action="add-recurring" data-kind="expense">Añadir gasto fijo</button>',
            })
      }
    </div>
  </section>`;

  const variableEmptyTitle = limits.length ? 'Sin gastos fuera de los límites' : 'Sin gastos variables';
  const variableEmptyText = limits.length
    ? 'Los gastos de cada límite aparecen bajo su tarjeta.'
    : 'Supermercado, ocio, gasolina… apúntalos aquí.';
  const variableSection = `<section class="section">
    <div class="section-head">
      <h2 class="section-title">Otros gastos variables <span class="count">${variable.length}</span></h2>
      <span class="section-total">${fmt.money(sumAmount(variable))}</span>
      <button type="button" class="add-btn" data-action="add-entry" data-kind="expense">${icon('plus')}Añadir</button>
    </div>
    <div class="card">
      ${
        variable.length
          ? `<ul class="list">${variable.map((entry) => entryRow(entry, map)).join('')}</ul>`
          : emptyState({
              iconName: 'wallet',
              title: variableEmptyTitle,
              text: variableEmptyText,
              action: '<button type="button" class="btn btn-ghost btn-sm" data-action="add-entry" data-kind="expense">Añadir gasto</button>',
            })
      }
    </div>
  </section>`;

  const backupNote = view.showBackupNote
    ? `<div class="note note-warn" style="margin-top:18px">
        <strong>Todavía no has hecho ninguna copia.</strong> Los datos solo existen en este móvil.
        <button type="button" class="btn btn-ghost btn-sm" style="margin-top:10px" data-action="export-json">${icon('download')}Descargar copia</button>
      </div>`
    : '';

  return `<div class="page">
    ${pageHead('Contabilidad', 'Tu mes', {
      sub: monthSub,
      action: `<button type="button" class="icon-btn" data-action="help" aria-label="Cómo funciona">${icon('info')}</button>`,
    })}
    ${monthNav(state)}
    <section class="hero">
      <p class="hero-label">Balance en cuenta (ingresos - pagos)</p>
      <p class="hero-amount ${isNegative ? 'is-negative' : ''}">${fmt.money(actual.balance)}</p>
      <div class="hero-split">
        <div>
          <span class="hero-k">Ingresos</span>
          <span class="hero-v">${fmt.money(totals.income)}</span>
        </div>
        <div>
          <span class="hero-k">Gastos</span>
          <span class="hero-v">${fmt.money(totals.expense)}</span>
          <span class="hero-sub">
            <span class="is-pending">Pendientes ${fmt.money(actual.pendingExpense)}</span>
            <span class="is-done">Realizados ${fmt.money(actual.expense)}</span>
          </span>
        </div>
      </div>
      <div class="hero-foot">
        <span>Ahorro acumulado (ingresos - gastos fijos - límites)</span>
        <strong>${view.accum.value == null ? '—' : fmt.money(view.accum.value)}</strong>
      </div>
    </section>
    ${budgetBanner}
    ${incomeSection}
    ${fixedSection}
    ${limitsSection}
    ${variableSection}
    ${backupNote}
  </div>`;
}

// Análisis -------------------------------------------------------------------

export function analysisView(state) {
  const analysis = state.view.analysis;
  const head = pageHead('Evolución', 'Análisis', {
    sub: analysis.empty ? 'Aún no hay datos suficientes' : `Últimos ${analysis.period} meses · hasta ${fmt.monthLabel(analysis.endMonth).toLowerCase()}`,
  });

  if (analysis.empty) {
    const futureStart = analysis.startMonth && analysis.startMonth > fmt.currentMonth();
    return `<div class="page">
      ${head}
      <section class="card" style="margin-top:18px">
        ${emptyState({
          iconName: 'chart',
          title: futureStart ? 'Todavía no toca' : 'Todavía no hay nada que analizar',
          text: futureStart
            ? `Tu control empieza en ${fmt.monthSentence(analysis.startMonth)}. Aquí verás la evolución a partir de entonces.`
            : 'Registra tus ingresos y gastos del mes y aquí verás la evolución.',
          action: '<button type="button" class="btn btn-primary btn-sm" data-action="goto" data-tab="mes">Ir a mi mes</button>',
        })}
      </section>
    </div>`;
  }

  const legend = `<div class="legend">
    <span class="legend-item"><span class="legend-dot" style="--c:var(--income)"></span>Ingresos</span>
    <span class="legend-item"><span class="legend-dot" style="--c:var(--chart-fixed)"></span>Fijos</span>
    <span class="legend-item"><span class="legend-dot" style="--c:var(--chart-variable)"></span>Variables</span>
  </div>`;

  const donutLegend = analysis.donut.slices.length
    ? analysis.donut.slices
        .map(
          (slice) => `<div class="donut-item">
            <span class="donut-dot" style="--c:${esc(slice.color)}"></span>
            <span class="name">${esc(slice.label)} <small style="color:var(--muted)">${Math.round((slice.value / analysis.donut.total) * 100)} %</small></span>
            <span class="value">${fmt.money(slice.value)}</span>
          </div>`,
        )
        .join('')
    : '<p class="card-sub">Sin gastos registrados este mes.</p>';

  const comparison = analysis.comparison;
  const deltaHtml = (delta, { goodWhenUp = true } = {}) => {
    if (!delta || delta.diff == null) return '<span class="stat-delta is-neutral">Sin datos previos</span>';
    const up = delta.diff > 0;
    const flat = Math.abs(delta.diff) < 0.005;
    const className = flat ? 'is-neutral' : up === goodWhenUp ? 'is-up' : 'is-down';
    const sign = up ? '+' : '−';
    const pct = delta.pct == null ? '' : ` · ${up ? '+' : '−'}${Math.abs(Math.round(delta.pct))} %`;
    return `<span class="stat-delta ${className}">${sign}${fmt.money(Math.abs(delta.diff))}${pct}</span>`;
  };

  const tableRows = analysis.tableRows
    .map(
      (row) => `<tr>
        <td class="month-cell">${esc(fmt.monthLabel(row.month, { short: true }))}</td>
        <td>${fmt.money(row.income)}</td>
        <td>${fmt.money(row.expense)}</td>
        <td class="${row.balance >= 0 ? 'pos' : 'neg'}">${fmt.money(row.balance)}</td>
        <td>${fmt.money(row.accum)}</td>
      </tr>`,
    )
    .join('');

  return `<div class="page">
    ${head}
    <div class="segmented period-switch" role="group" aria-label="Periodo del gráfico">
      <label>
        <input type="radio" name="period" value="6" ${analysis.period === 6 ? 'checked' : ''} />
        <span>6 meses</span>
      </label>
      <label>
        <input type="radio" name="period" value="12" ${analysis.period === 12 ? 'checked' : ''} />
        <span>12 meses</span>
      </label>
    </div>

    <section class="card card-pad" style="margin-top:14px">
      <div class="card-head">
        <div>
          <h2 class="card-title">Ingresos y gastos</h2>
          <p class="card-sub">${esc(fmt.monthLabel(analysis.chartSeries[0]?.month || analysis.endMonth))} – ${esc(fmt.monthLabel(analysis.endMonth))}</p>
        </div>
      </div>
      <div class="chart-wrap">
        <canvas id="chart-months" role="img" aria-label="Gráfico de ingresos y gastos de los últimos meses"></canvas>
      </div>
      ${legend}
    </section>

    <section class="card card-pad" style="margin-top:14px">
      <div class="card-head">
        <div>
          <h2 class="card-title">Gastos por categoría</h2>
          <p class="card-sub">${esc(fmt.monthLabel(analysis.endMonth))}</p>
        </div>
      </div>
      <div class="donut-grid">
        <canvas id="chart-donut" class="donut-canvas" role="img" aria-label="Distribución de gastos por categoría"></canvas>
        <div class="donut-legend">${donutLegend}</div>
      </div>
    </section>

    <section class="card card-pad" style="margin-top:14px">
      <div class="card-head">
        <div>
          <h2 class="card-title">Comparativa</h2>
          <p class="card-sub">${esc(fmt.monthLabel(analysis.endMonth))} frente a ${esc(fmt.monthLabel(analysis.previousMonth))}</p>
        </div>
      </div>
      <div class="stats">
        <div class="stat">
          <div class="stat-label">
            <span>Ingresos</span>
            <small>${esc(fmt.monthLabel(analysis.previousMonth))}: ${fmt.money(comparison.previous.income)}</small>
          </div>
          <div>
            <div class="stat-value">${fmt.money(comparison.current.income)}</div>
            ${deltaHtml(comparison.income, { goodWhenUp: true })}
          </div>
        </div>
        <div class="stat">
          <div class="stat-label">
            <span>Gastos</span>
            <small>${esc(fmt.monthLabel(analysis.previousMonth))}: ${fmt.money(comparison.previous.expense)}</small>
          </div>
          <div>
            <div class="stat-value">${fmt.money(comparison.current.expense)}</div>
            ${deltaHtml(comparison.expense, { goodWhenUp: false })}
          </div>
        </div>
        <div class="stat">
          <div class="stat-label">
            <span>Ahorro del mes</span>
            <small>${esc(fmt.monthLabel(analysis.previousMonth))}: ${fmt.money(comparison.previous.balance)}</small>
          </div>
          <div>
            <div class="stat-value">${fmt.money(comparison.current.balance)}</div>
            ${deltaHtml(comparison.balance, { goodWhenUp: true })}
          </div>
        </div>
      </div>
    </section>

    <section class="card card-pad" style="margin-top:14px">
      <div class="card-head">
        <div>
          <h2 class="card-title">Mes a mes</h2>
          <p class="card-sub">Últimos ${analysis.tableRows.length} meses</p>
        </div>
        <button type="button" class="add-btn" data-action="export-csv-all">${icon('download')}CSV</button>
      </div>
      <div class="table-scroll">
        <table class="table">
          <thead>
            <tr><th>Mes</th><th>Ingresos</th><th>Gastos</th><th>Balance</th><th>Acumulado</th></tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </section>
  </div>`;
}

export function mountAnalysisCharts(state, root) {
  const analysis = state.view.analysis;
  if (!analysis || analysis.empty) return;
  const bars = root.querySelector('#chart-months');
  if (bars) renderBars(bars, analysis.chartSeries);
  const donut = root.querySelector('#chart-donut');
  if (donut) renderDonut(donut, analysis.donut.slices, { centerLabel: 'Gastos', centerValue: fmt.money0(analysis.donut.total) });
}

// Presupuesto ----------------------------------------------------------------

export function budgetView(state) {
  const { view, month, settings } = state;
  const budget = view.budget;
  const head = pageHead('Presupuesto', 'Límites', {
    sub: 'Cada mes puede tener su propio importe',
    action: `<button type="button" class="btn btn-ghost btn-sm" data-action="add-budget">${icon('plus')}Límite</button>`,
  });
  const nav = monthNav(state);

  if (!budget.rows.length && !budget.unbudgeted.length) {
    return `<div class="page">
      ${head}
      ${nav}
      <section class="card">
        ${emptyState({
          iconName: 'target',
          title: 'Sin límites todavía',
          text: 'Crea un límite mensual por categoría y verás cuánto te queda.',
          action: '<button type="button" class="btn btn-primary btn-sm" data-action="goto" data-tab="ajustes">Gestionar categorías</button>',
        })}
      </section>
    </div>`;
  }

  const budgetRows = budget.rows
    .map((row) => {
      const status = budgetStatus(row.spent, row.budget);
      const barClass = status.level === 'over' ? 'is-over' : status.level === 'warn' ? 'is-warn' : '';
      return `<li class="row budget-row">
        <button type="button" class="row-main" data-action="edit-budget" data-id="${esc(row.category.id)}">
          <span class="budget-top">
            <span class="budget-name"><span class="dot" style="--c:${esc(row.category.color)}" aria-hidden="true"></span>${esc(row.category.name)}</span>
            <span class="budget-values">${fmt.money(row.spent)} <small>/ ${fmt.money(row.budget)}</small></span>
          </span>
          <span class="bar ${barClass}"><span style="width:${Math.min(100, Math.max(2, status.ratio * 100))}%"></span></span>
          <span class="budget-foot">
            <span>${Math.round(status.ratio * 100)} % usado</span>
            <span class="${status.level === 'over' ? 'over' : ''}">${status.level === 'over' ? `Excedido ${fmt.money(status.excess)}` : `Quedan ${fmt.money(status.remaining)}`}</span>
          </span>
        </button>
      </li>`;
    })
    .join('');

  const unbudgetedRows = budget.unbudgeted
    .map(
      (row) => `<li class="row">
        <button type="button" class="row-main" data-action="edit-budget" data-id="${esc(row.category.id)}">
          <span class="row-icon" style="--c:${esc(row.category.color)}" aria-hidden="true"></span>
          <span class="row-text">
            <span class="row-title">${esc(row.category.name)}</span>
            <span class="row-meta">${row.spent > 0 ? `Gastado ${fmt.money(row.spent)}` : 'Sin gastos este mes'}</span>
          </span>
          <span class="row-amount" style="color:var(--muted);font-weight:600;font-size:12px">Definir</span>
        </button>
      </li>`,
    )
    .join('');

  const totalStatus = budgetStatus(budget.totals.spent, budget.totals.budget);
  const totalClass = totalStatus.level === 'over' ? 'is-over' : totalStatus.level === 'warn' ? 'is-warn' : '';

  return `<div class="page">
    ${head}
    ${nav}
    <div class="budget-summary">
      <div class="budget-kpi"><span>Límites</span><strong>${fmt.money(budget.totals.budget)}</strong></div>
      <div class="budget-kpi"><span>Gastado</span><strong>${fmt.money(budget.totals.spent)}</strong></div>
      <div class="budget-kpi ${totalStatus.level === 'over' ? 'is-over' : ''}"><span>Disponible</span><strong>${fmt.money(budget.totals.remaining)}</strong></div>
    </div>
    ${
      budget.rows.length
        ? `<section class="card" style="margin-top:14px">
            <div class="card-pad" style="padding-bottom:6px">
              <div class="bar ${totalClass}"><span style="width:${Math.max(2, Math.min(100, totalStatus.ratio * 100))}%"></span></div>
              <p class="help">${budget.totals.unbudgetedSpent > 0 ? `Además hay ${fmt.money(budget.totals.unbudgetedSpent)} en categorías sin límite.` : 'Todo el gasto está asignado a categorías con límite.'}</p>
            </div>
            <ul class="list budget-list">${budgetRows}</ul>
          </section>`
        : `<div class="note" style="margin-top:14px">Todavía no has puesto límite a ninguna categoría.</div>`
    }
    ${
      budget.unbudgeted.length
        ? `<section class="section">
            <div class="section-head"><h2 class="section-title">Sin límite</h2><span class="section-total">${budget.unbudgeted.length}</span></div>
            <div class="card"><ul class="list">${unbudgetedRows}</ul></div>
          </section>`
        : ''
    }
  </div>`;
}

// Ajustes --------------------------------------------------------------------

export function settingsView(state) {
  const { settings, categories, recurring, view } = state;
  const extra = view.settings;
  const head = pageHead('Configuración', 'Ajustes');

  const recurringRows = recurring.length
    ? recurring
        .map((row) => {
          const amount = amountAt(row, state.month) ?? amountAt(row, fmt.currentMonth()) ?? row.amountHistory?.[0]?.amount ?? 0;
          const ended = row.endMonth && row.endMonth < fmt.currentMonth();
          return `<li class="row">
            <button type="button" class="row-main" data-action="edit-recurring" data-id="${esc(row.id)}">
              <span class="row-icon" style="--c:${esc(categories.find((c) => c.id === row.categoryId)?.color || '#64748b')}" aria-hidden="true"></span>
              <span class="row-text">
                <span class="row-title">${esc(row.name)}</span>
                <span class="row-meta">${row.kind === 'income' ? 'Ingreso fijo' : 'Gasto fijo'} · ${ended ? `hasta ${esc(fmt.monthLabel(row.endMonth, { short: true }))}` : `desde ${esc(fmt.monthLabel(row.startMonth, { short: true }))}`} ${ended ? '<span class="tag tag-neutral">Finalizado</span>' : ''}</span>
              </span>
              <span class="row-amount ${row.kind === 'income' ? 'is-income' : ''}">${fmt.money(amount)}</span>
            </button>
          </li>`;
        })
        .join('')
    : '';

  const categoryRows = (kind) => {
    const list = categories.filter((category) => category.kind === kind);
    if (!list.length) return '<p class="help" style="padding:0 16px 12px">No hay categorías.</p>';
    return list
      .map((category) => {
        const limit = effectiveBudget(category, state.month);
        return `<li class="row">
          <button type="button" class="row-main" data-action="edit-category" data-id="${esc(category.id)}">
            <span class="cat-swatch" style="--c:${esc(category.color)}" aria-hidden="true"></span>
            <span class="row-text">
              <span class="row-title">${esc(category.name)}</span>
              ${category.archived ? '<span class="row-meta">Archivada</span>' : limit > 0 ? `<span class="row-meta">Límite ${fmt.money(limit)}/mes</span>` : ''}
            </span>
            ${icon('chevron-right')}
          </button>
        </li>`;
      })
      .join('');
  };

  const lastBackup = settings.lastBackupAt ? `Última copia: ${relativeDate(settings.lastBackupAt)}` : 'Todavía no has exportado ninguna copia';
  const persistedBadge = extra.persisted ? '<span class="badge-status">Protegido</span>' : '<span class="badge-status is-off">Sin proteger</span>';

  return `<div class="page">
    ${head}

    <section class="settings-group">
      <h2 class="card-title">Tu contabilidad</h2>
      <div class="card">
        <label class="setting-row">
          <span class="setting-label">
            <span class="setting-title">Mes de inicio</span>
            <span class="setting-sub">El primer mes que cuenta</span>
          </span>
          <input class="setting-input" type="month" value="${esc(settings.startMonth)}" data-setting="startMonth" />
        </label>
        <label class="setting-row">
          <span class="setting-label">
            <span class="setting-title">Saldo inicial</span>
            <span class="setting-sub">Dinero disponible al empezar</span>
          </span>
          <input class="setting-input" type="text" inputmode="decimal" value="${esc(fmt.amountToInput(settings.initialBalance))}" data-setting="initialBalance" aria-label="Saldo inicial en euros" />
        </label>
      </div>
      ${
        settings.startMonth > fmt.currentMonth()
          ? `<p class="help">Tu control empieza en ${esc(fmt.monthSentence(settings.startMonth))}. Los meses anteriores no cuentan para el ahorro acumulado.</p>`
          : ''
      }
    </section>

    <section class="settings-group">
      <h2 class="card-title">Movimientos fijos</h2>
      <div class="card">
        ${
          recurringRows
            ? `<ul class="list">${recurringRows}</ul>`
            : '<p class="help" style="padding:14px 16px 6px">Aquí aparecerán la nómina, el alquiler y todo lo que se repite cada mes.</p>'
        }
        <button type="button" class="setting-row" data-action="add-recurring-chooser">
          <span class="setting-title" style="color:var(--brand)">${icon('plus')} Añadir movimiento fijo</span>
        </button>
      </div>
    </section>

    <section class="settings-group">
      <h2 class="card-title">Categorías</h2>
      <div class="card">
        <ul class="list">${categoryRows('expense')}</ul>
        <button type="button" class="setting-row" data-action="add-category" data-kind="expense">
          <span class="setting-title" style="color:var(--brand)">${icon('plus')} Nueva categoría de gasto</span>
        </button>
      </div>
      <div class="card" style="margin-top:10px">
        <ul class="list">${categoryRows('income')}</ul>
        <button type="button" class="setting-row" data-action="add-category" data-kind="income">
          <span class="setting-title" style="color:var(--brand)">${icon('plus')} Nueva categoría de ingreso</span>
        </button>
      </div>
    </section>

    <section class="settings-group">
      <h2 class="card-title">Copia de seguridad</h2>
      <div class="card">
        <button type="button" class="setting-row" data-action="export-json">
          <span class="setting-label">
            <span class="setting-title">Exportar copia (JSON)</span>
            <span class="setting-sub">${esc(lastBackup)}</span>
          </span>
          ${icon('download')}
        </button>
        <button type="button" class="setting-row" data-action="import-json">
          <span class="setting-label">
            <span class="setting-title">Restaurar desde copia</span>
            <span class="setting-sub">Sustituye los datos actuales</span>
          </span>
          ${icon('upload')}
        </button>
        <button type="button" class="setting-row" data-action="export-csv-month">
          <span class="setting-label">
            <span class="setting-title">Exportar CSV del mes</span>
            <span class="setting-sub">${esc(fmt.monthLabel(state.month))}</span>
          </span>
          ${icon('download')}
        </button>
        <button type="button" class="setting-row" data-action="export-csv-all">
          <span class="setting-label">
            <span class="setting-title">Exportar CSV completo</span>
            <span class="setting-sub">Todos los movimientos</span>
          </span>
          ${icon('download')}
        </button>
      </div>
      <p class="help">La base de datos vive solo en este navegador. Si borras los datos del navegador o cambias de móvil, necesitarás esta copia.</p>
    </section>

    <section class="settings-group">
      <h2 class="card-title">Aplicación</h2>
      <div class="card">
        <button type="button" class="setting-row" data-action="install-app">
          <span class="setting-label">
            <span class="setting-title">Instalar en el móvil</span>
            <span class="setting-sub">${extra.installAvailable ? 'Disponible ahora' : 'Instrucciones para Android'}</span>
          </span>
          ${icon('download')}
        </button>
        <div class="setting-row">
          <span class="setting-label">
            <span class="setting-title">Almacenamiento</span>
            <span class="setting-sub">${extra.usage != null ? `${formatBytes(extra.usage)} en uso` : 'Sin datos'} · ${persistedBadge}</span>
          </span>
          ${extra.persisted ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-action="persist-storage">Proteger</button>'}
        </div>
        <div class="setting-row">
          <span class="setting-label">
            <span class="setting-title">Versión</span>
            <span class="setting-sub">Cuentas Claras ${esc(extra.version)}</span>
          </span>
        </div>
        <button type="button" class="setting-row" data-action="wipe-data">
          <span class="setting-label">
            <span class="setting-title link-danger">Borrar todos los datos</span>
            <span class="setting-sub">No se puede deshacer</span>
          </span>
          ${icon('trash')}
        </button>
      </div>
    </section>

    <p class="version">
      Cuentas Claras · datos solo en tu dispositivo<br />
      Sin cuentas, sin nube, sin publicidad
    </p>
    <input type="file" id="import-file" accept="application/json,.json" hidden />
  </div>`;
}
