// Formularios en hojas modales.

import * as fmt from './format.js';
import { esc, icon, openSheet, closeSheet } from './dom.js';
import { amountAt, budgetStatus, effectiveBudget, entryStatus, entryStatusLabel, getMonth } from './model.js';

const COLORS = ['#0f766e', '#0891b2', '#2563eb', '#7c3aed', '#a855f7', '#db2777', '#e11d48', '#ea580c', '#ca8a04', '#65a30d', '#64748b'];

function categoryChips(categories, kind, selectedId) {
  const list = categories.filter((category) => category.kind === kind && !category.archived);
  if (!list.length) return '<p class="help">No hay categorías. Crea una en Ajustes.</p>';
  return list
    .map(
      (category) => `<label class="chip">
        <input type="radio" name="categoryId" value="${esc(category.id)}" ${category.id === selectedId ? 'checked' : ''} />
        <span><span class="dot" style="--c:${esc(category.color)}"></span>${esc(category.name)}</span>
      </label>`,
    )
    .join('');
}

function wireForm(layer, handler) {
  const form = layer.querySelector('form');
  const errorBox = layer.querySelector('[data-error]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    if (submit?.disabled) return;
    if (errorBox) errorBox.hidden = true;
    if (submit) submit.disabled = true;
    try {
      await handler(new FormData(form), form);
      closeSheet();
    } catch (error) {
      if (errorBox) {
        errorBox.textContent = error.message || 'No se ha podido guardar.';
        errorBox.hidden = false;
      }
      if (submit) submit.disabled = false;
    }
  });
}

function sectionTitle(text) {
  return `<p class="sheet-section-title">${esc(text)}</p>`;
}

// Movimiento suelto ----------------------------------------------------------

export function openEntrySheet({ entry, kind = 'expense', month, categories, onSave, onDelete, defaultCategoryId }) {
  const isEdit = Boolean(entry);
  const initialKind = entry?.kind || kind;
  const selected = entry?.categoryId || defaultCategoryId || categories.find((category) => category.kind === initialKind)?.id;
  const date = entry?.date || (month === fmt.currentMonth() ? fmt.todayISO() : `${month}-01`);
  const title = isEdit ? 'Editar movimiento' : initialKind === 'income' ? 'Nuevo ingreso' : 'Nuevo gasto';

  const html = `<h2 class="sheet-title">${title}</h2>
    <p class="sheet-sub">${isEdit ? `Guardado en ${esc(fmt.monthLabel(entry.month).toLowerCase())}` : `Se guarda en ${esc(fmt.monthLabel(month).toLowerCase())}`}</p>
    <form class="form" novalidate>
      <div class="segmented" role="radiogroup" aria-label="Tipo de movimiento">
        <label>
          <input type="radio" name="kind" value="expense" ${initialKind === 'expense' ? 'checked' : ''} />
          <span>Gasto</span>
        </label>
        <label>
          <input type="radio" name="kind" value="income" ${initialKind === 'income' ? 'checked' : ''} />
          <span>Ingreso</span>
        </label>
      </div>

      <div class="field">
        <label for="entry-name">Concepto</label>
        <input class="input" id="entry-name" name="name" type="text" required maxlength="80" placeholder="Ej. Supermercado" value="${esc(entry?.name || '')}" autofocus />
      </div>

      <div class="field">
        <label for="entry-amount">Importe</label>
        <div class="amount-field">
          <input class="input" id="entry-amount" name="amount" inputmode="decimal" placeholder="0,00" value="${entry ? esc(fmt.amountToInput(entry.amount)) : ''}" />
          <span class="amount-suffix">€</span>
        </div>
        <div class="budget-hint" data-budget-hint hidden>
          <div class="budget-hint-top">
            <span data-budget-label></span>
            <span data-budget-remaining></span>
          </div>
          <div class="bar"><span data-budget-bar></span></div>
        </div>
      </div>

      <div class="field">
        <span class="field-label">Categoría</span>
        <div class="chips" data-chips="expense">${categoryChips(categories, 'expense', selected)}</div>
        <div class="chips" data-chips="income" hidden>${categoryChips(categories, 'income', selected)}</div>
      </div>

      <div class="field">
        <label for="entry-date">Fecha</label>
        <input class="input" id="entry-date" name="date" type="date" required value="${esc(date)}" />
      </div>

      <div class="field">
        <label for="entry-note">Nota <span style="font-weight:400">(opcional)</span></label>
        <textarea class="input" id="entry-note" name="note" maxlength="240">${esc(entry?.note || '')}</textarea>
      </div>

      <div class="form-error" data-error hidden></div>
      <div class="form-foot">
        <button type="button" class="btn btn-ghost" data-action="close-sheet">Cancelar</button>
        <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Añadir movimiento'}</button>
      </div>
    </form>
    ${
      isEdit
        ? `<div class="sheet-section"><button type="button" class="danger-link" data-action="delete-entry" data-id="${esc(entry.id)}">${icon('trash')}Eliminar movimiento</button></div>`
        : ''
    }`;

  const layer = openSheet(html, { label: title });

  const form = layer.querySelector('form');
  const hint = layer.querySelector('[data-budget-hint]');
  const hintLabel = layer.querySelector('[data-budget-label]');
  const hintRemaining = layer.querySelector('[data-budget-remaining]');
  const hintBar = layer.querySelector('[data-budget-bar]');
  const monthCache = new Map();
  let hintToken = 0;

  // Mostrar solo las categorías del tipo seleccionado.
  const syncKind = () => {
    const current = form.querySelector('input[name="kind"]:checked')?.value || 'expense';
    for (const group of layer.querySelectorAll('[data-chips]')) {
      const active = group.dataset.chips === current;
      group.hidden = !active;
      const inputs = [...group.querySelectorAll('input')];
      for (const input of inputs) input.disabled = !active;
      if (active && !inputs.some((input) => input.checked) && inputs[0]) inputs[0].checked = true;
    }
  };

  const readMonth = async (monthKey) => {
    if (!monthCache.has(monthKey)) monthCache.set(monthKey, await getMonth(monthKey));
    return monthCache.get(monthKey);
  };

  // Muestra, mientras se escribe, cuánto queda del límite de la categoría.
  const updateBudgetHint = async () => {
    if (!hint) return;
    const token = ++hintToken;
    const currentKind = form.querySelector('input[name="kind"]:checked')?.value || 'expense';
    const categoryId = form.querySelector('input[name="categoryId"]:not(:disabled):checked')?.value;
    const category = categories.find((item) => item.id === categoryId);
    if (currentKind !== 'expense' || !category) {
      hint.hidden = true;
      return;
    }

    const iso = form.elements.date.value;
    const targetMonth = fmt.isDateISO(iso) ? iso.slice(0, 7) : month;
    const limit = effectiveBudget(category, targetMonth);
    if (!(limit > 0)) {
      hint.hidden = true;
      return;
    }
    let data;
    try {
      data = await readMonth(targetMonth);
    } catch {
      hint.hidden = true;
      return;
    }
    if (token !== hintToken) return;

    let spent = data.byCategory.get(category.id) || 0;
    if (entry && entry.month === targetMonth && entry.categoryId === category.id) {
      spent = Math.max(0, fmt.round2(spent - entry.amount));
    }
    const typed = fmt.parseAmount(form.elements.amount.value);
    const amount = Number.isFinite(typed) && typed > 0 ? typed : 0;
    const projected = fmt.round2(spent + amount);
    const status = budgetStatus(projected, limit);
    const level = status.level;

    hint.hidden = false;
    hint.classList.toggle('is-warn', level === 'warn');
    hint.classList.toggle('is-over', level === 'over');
    hintLabel.textContent = `${category.name} · ${fmt.money(projected)} de ${fmt.money(limit)}`;
    hintRemaining.textContent = level === 'over' ? `Te pasas ${fmt.money(status.excess)}` : `Quedan ${fmt.money(status.remaining)}`;
    hintBar.style.width = `${Math.min(100, Math.max(0, status.ratio * 100))}%`;
    hintBar.parentElement.classList.toggle('is-warn', level === 'warn');
    hintBar.parentElement.classList.toggle('is-over', level === 'over');
  };

  for (const input of form.querySelectorAll('input[name="kind"]')) {
    input.addEventListener('change', () => {
      syncKind();
      updateBudgetHint();
    });
  }
  syncKind();
  updateBudgetHint();

  form.elements.amount.addEventListener('input', updateBudgetHint);
  form.elements.date.addEventListener('change', updateBudgetHint);
  form.addEventListener('change', (event) => {
    if (event.target.name === 'categoryId') updateBudgetHint();
  });

  wireForm(layer, async (data) => {
    const amount = fmt.parseAmount(data.get('amount'));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Escribe un importe mayor que cero.');
    const payload = {
      id: entry?.id,
      kind: data.get('kind') === 'income' ? 'income' : 'expense',
      name: String(data.get('name') || '').trim(),
      amount,
      categoryId: data.get('categoryId'),
      date: data.get('date'),
      note: data.get('note'),
    };
    if (!payload.name) throw new Error('Escribe un concepto.');
    if (!payload.categoryId) throw new Error('Elige una categoría.');
    if (!fmt.isDateISO(payload.date)) throw new Error('Elige una fecha válida.');
    await onSave(payload);
  });

  return layer;
}

// Ingreso: elegir fijo o puntual --------------------------------------------

export function openIncomeChooser() {
  const html = `<h2 class="sheet-title">Añadir ingreso</h2>
    <p class="sheet-sub">La nómina se repite sola; los extras se apuntan cuando llegan.</p>
    <div class="choices" style="margin-top:16px">
      <button type="button" class="choice" data-action="add-recurring" data-kind="income">
        <span class="choice-body">
          <strong>Ingreso fijo mensual</strong>
          <small>Nómina, alquiler cobrado, pensión… se aplica automáticamente cada mes.</small>
        </span>
      </button>
      <button type="button" class="choice" data-action="add-entry" data-kind="income">
        <span class="choice-body">
          <strong>Ingreso puntual</strong>
          <small>Paga extra, devolución, venta de algo… solo cuenta en su mes.</small>
        </span>
      </button>
    </div>
    <div class="sheet-actions"><button type="button" class="btn btn-ghost btn-block" data-action="close-sheet">Cancelar</button></div>`;
  return openSheet(html, { label: 'Añadir ingreso' });
}

// Movimiento fijo ------------------------------------------------------------

export function openRecurringSheet({ recurring, entry, month, categories, isNew, kind = 'expense', onSave }) {
  const isIncome = (recurring ? recurring.kind : kind) === 'income';
  const label = isIncome ? 'ingreso fijo' : 'gasto fijo';
  const title = isNew ? (isIncome ? 'Nuevo ingreso fijo' : 'Nuevo gasto fijo') : `Editar ${label}`;
  const futureAmount = recurring ? (amountAt(recurring, month) ?? amountAt(recurring, fmt.currentMonth()) ?? 0) : 0;
  const monthAmount = entry?.amount ?? futureAmount;
  const selected = recurring?.categoryId || categories.find((category) => category.kind === (isIncome ? 'income' : 'expense'))?.id;
  const day = recurring?.day || (isNew ? 1 : 1);
  const startMonth = recurring?.startMonth || month;

  const scopeBlock = !isNew
    ? `<div class="field">
        <span class="field-label">¿A qué meses afecta el cambio?</span>
        <div class="segmented" role="radiogroup" aria-label="Alcance del cambio">
          <label>
            <input type="radio" name="scope" value="future" checked />
            <span>Desde este mes</span>
          </label>
          <label>
            <input type="radio" name="scope" value="month" />
            <span>Solo este mes</span>
          </label>
        </div>
        <p class="help" data-scope-help>El cambio se aplica desde ${esc(fmt.monthLabel(month))} y los meses anteriores no se tocan.</p>
      </div>`
    : '';

  const html = `<h2 class="sheet-title">${title}</h2>
    <p class="sheet-sub">${isNew ? 'Se repetirá automáticamente cada mes' : `Editando ${esc(fmt.monthLabel(month).toLowerCase())}`}</p>
    <form class="form" novalidate>
      ${scopeBlock}

      <div class="field">
        <label for="rec-name">Concepto</label>
        <input class="input" id="rec-name" name="name" type="text" required maxlength="80" placeholder="${isIncome ? 'Ej. Nómina' : 'Ej. Alquiler'}" value="${esc(recurring?.name || '')}" autofocus />
      </div>

      <div class="field">
        <label for="rec-amount">Importe</label>
        <div class="amount-field">
          <input class="input" id="rec-amount" name="amount" inputmode="decimal" placeholder="0,00" value="${esc(fmt.amountToInput(isNew ? 0 : futureAmount))}" data-future-value="${esc(fmt.amountToInput(futureAmount))}" data-month-value="${esc(fmt.amountToInput(monthAmount))}" />
          <span class="amount-suffix">€</span>
        </div>
      </div>

      <div class="field">
        <span class="field-label">Categoría</span>
        <div class="chips" data-chips="expense">${categoryChips(categories, 'expense', selected)}</div>
        <div class="chips" data-chips="income" ${isIncome ? '' : 'hidden'}>${categoryChips(categories, 'income', selected)}</div>
      </div>

      <div data-scope-block="future">
        ${
          isNew
            ? `<div class="field-row">
                <div class="field">
                  <label for="rec-start">Desde</label>
                  <input class="input" id="rec-start" name="startMonth" type="month" value="${esc(startMonth)}" required />
                </div>
                <div class="field">
                  <label for="rec-day">Día de ${isIncome ? 'cobro' : 'pago'}</label>
                  <input class="input" id="rec-day" name="day" type="number" inputmode="numeric" min="1" max="31" value="${day}" />
                </div>
              </div>`
            : `<div class="field-row">
                <div class="field">
                  <label for="rec-day">Día de ${isIncome ? 'cobro' : 'pago'}</label>
                  <input class="input" id="rec-day" name="day" type="number" inputmode="numeric" min="1" max="31" value="${day}" />
                </div>
                <div class="field">
                  <label for="rec-end">Hasta</label>
                  <input class="input" id="rec-end" name="endMonth" type="month" value="${esc(recurring?.endMonth || '')}" />
                </div>
              </div>
              <p class="help" style="margin-top:-6px">Deja «Hasta» vacío para que se repita siempre.</p>`
        }
      </div>

      <div data-scope-block="month" ${isNew ? 'hidden' : ''}>
        <div class="field">
          <label for="rec-date">Fecha de este mes</label>
          <input class="input" id="rec-date" name="date" type="date" min="${esc(month)}-01" max="${esc(month)}-${String(fmt.daysInMonth(month)).padStart(2, '0')}" value="${esc(entry?.date || fmt.dateForDay(month, day))}" />
        </div>
      </div>

      <div class="field">
        <label for="rec-note">Nota <span style="font-weight:400">(opcional)</span></label>
        <textarea class="input" id="rec-note" name="note" maxlength="240">${esc(recurring?.note || '')}</textarea>
      </div>

      <div class="form-error" data-error hidden></div>
      <div class="form-foot">
        <button type="button" class="btn btn-ghost" data-action="close-sheet">Cancelar</button>
        <button type="submit" class="btn btn-primary">${isNew ? 'Crear movimiento fijo' : 'Guardar cambios'}</button>
      </div>
    </form>
    ${
      isNew
        ? ''
        : `<div class="sheet-section">
            ${
              entry?.skipped
                ? `<button type="button" class="danger-link" data-action="restore-recurring-month" data-rec-id="${esc(recurring.id)}" data-month="${esc(month)}">${icon('refresh')}Incluir de nuevo este mes</button>`
                : `<button type="button" class="danger-link" data-action="skip-recurring" data-rec-id="${esc(recurring.id)}" data-month="${esc(month)}">${icon('x')}Omitir este mes</button>`
            }
            <button type="button" class="danger-link" data-action="delete-recurring-options" data-rec-id="${esc(recurring.id)}" data-month="${esc(month)}">${icon('trash')}Eliminar…</button>
          </div>`
    }`;

  const layer = openSheet(html, { label: title });

  const form = layer.querySelector('form');
  const amountInput = form.elements.amount;

  // Categorías del tipo correcto (un fijo nunca cambia de tipo).
  for (const group of layer.querySelectorAll('[data-chips]')) {
    const active = group.dataset.chips === (isIncome ? 'income' : 'expense');
    group.hidden = !active;
    for (const input of group.querySelectorAll('input')) input.disabled = !active;
  }

  const scopeInputs = layer.querySelectorAll('input[name="scope"]');
  if (scopeInputs.length) {
    const syncScope = () => {
      const scope = form.querySelector('input[name="scope"]:checked')?.value || 'future';
      for (const block of layer.querySelectorAll('[data-scope-block]')) {
        const active = block.dataset.scopeBlock === scope;
        block.hidden = !active;
        for (const field of block.querySelectorAll('input, textarea, select')) field.disabled = !active;
      }
      if (amountInput) {
        const next = scope === 'month' ? amountInput.dataset.monthValue : amountInput.dataset.futureValue;
        if (next) amountInput.value = next;
      }
      const help = layer.querySelector('[data-scope-help]');
      if (help) {
        help.textContent =
          scope === 'month'
            ? `Solo cambia ${fmt.monthLabel(month).toLowerCase()}. El movimiento fijo seguirá igual los demás meses.`
            : `El cambio se aplica desde ${fmt.monthLabel(month).toLowerCase()} y los meses anteriores no se tocan.`;
      }
    };
    for (const input of scopeInputs) input.addEventListener('change', syncScope);
    syncScope();
  }

  wireForm(layer, async (data) => {
    const amount = fmt.parseAmount(data.get('amount'));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Escribe un importe mayor que cero.');
    const payload = {
      scope: data.get('scope') === 'month' ? 'month' : 'future',
      name: String(data.get('name') || '').trim(),
      amount,
      categoryId: data.get('categoryId'),
      day: Number(data.get('day')) || 1,
      startMonth: data.get('startMonth') || startMonth,
      endMonth: data.get('endMonth') || null,
      date: data.get('date') || fmt.dateForDay(month, Number(data.get('day')) || 1),
      note: data.get('note'),
    };
    if (!payload.name) throw new Error('Escribe un concepto.');
    if (!payload.categoryId) throw new Error('Elige una categoría.');
    await onSave(payload);
  });

  return layer;
}

// Eliminar un fijo: tres alcances -------------------------------------------

export function openDeleteRecurringSheet({ recurring, month, onChoose }) {
  const nextMonth = fmt.addMonths(month, 1);
  const html = `<h2 class="sheet-title">Eliminar «${esc(recurring.name)}»</h2>
    <p class="sheet-text">Elige qué quieres hacer. Los meses ya cerrados pueden conservarse.</p>
    <form class="form">
      <div class="choices">
        <label class="choice">
          <input type="radio" name="mode" value="skip" checked />
          <span class="choice-body">
            <strong>Omitir solo ${esc(fmt.monthLabel(month).toLowerCase())}</strong>
            <small>Este mes no se aplica, pero el movimiento fijo sigue en los demás.</small>
          </span>
        </label>
        <label class="choice">
          <input type="radio" name="mode" value="end" />
          <span class="choice-body">
            <strong>Dejar de aplicar desde ${esc(fmt.monthLabel(month).toLowerCase())}</strong>
            <small>Se mantiene el histórico anterior y desaparece de ${esc(fmt.monthLabel(nextMonth).toLowerCase())} en adelante.</small>
          </span>
        </label>
        <label class="choice is-danger">
          <input type="radio" name="mode" value="all" />
          <span class="choice-body">
            <strong>Eliminar todo el histórico</strong>
            <small>Borra el movimiento fijo y todos sus meses, también los pasados. No se puede deshacer.</small>
          </span>
        </label>
      </div>
      <div class="sheet-actions">
        <button type="button" class="btn btn-ghost" data-action="close-sheet">Cancelar</button>
        <button type="submit" class="btn btn-danger">Continuar</button>
      </div>
    </form>`;
  const layer = openSheet(html, { label: `Eliminar ${recurring.name}` });
  const form = layer.querySelector('form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const mode = new FormData(form).get('mode');
    closeSheet();
    onChoose?.(mode);
  });
  return layer;
}

// Elegir mes -----------------------------------------------------------------

export function openMonthPicker({ month, minMonth, maxMonth, onPick }) {
  const canGoToday = fmt.currentMonth() >= minMonth;
  const todayLabel = canGoToday ? 'Mes actual' : 'Mes de inicio';
  const html = `<h2 class="sheet-title">Ir a un mes</h2>
    <form class="form">
      <div class="field">
        <label for="picker-month">Mes</label>
        <input class="input" id="picker-month" name="month" type="month" value="${esc(month)}" min="${esc(minMonth)}" max="${esc(maxMonth)}" required />
      </div>
      <div class="sheet-actions three">
        <button type="button" class="btn btn-ghost btn-sm" data-action="month-today">${todayLabel}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="close-sheet">Cancelar</button>
        <button type="submit" class="btn btn-primary btn-sm">Ir</button>
      </div>
    </form>`;
  const layer = openSheet(html, { label: 'Ir a un mes' });
  const form = layer.querySelector('form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = new FormData(form).get('month');
    if (!fmt.isMonthKey(value)) return;
    closeSheet();
    onPick?.(value);
  });
  return layer;
}

// Límites --------------------------------------------------------------------

export function openLimitForm({ category = null, month = fmt.currentMonth(), spent = 0, onSave }) {
  const isEdit = Boolean(category);
  const currentLimit = category ? effectiveBudget(category, month) : 0;
  const hasLimit = isEdit && currentLimit > 0;
  const title = hasLimit ? 'Editar límite' : isEdit ? 'Añadir límite' : 'Nuevo límite mensual';
  const scopeBlock = hasLimit
    ? `<div class="field">
        <span class="field-label">¿A qué meses afecta el cambio?</span>
        <div class="segmented" role="radiogroup" aria-label="Alcance del límite">
          <label>
            <input type="radio" name="scope" value="month" checked />
            <span>Solo este mes</span>
          </label>
          <label>
            <input type="radio" name="scope" value="future" />
            <span>Desde este mes</span>
          </label>
        </div>
        <p class="help" data-scope-help>Solo cambia ${fmt.monthSentence(month)}. Los demás meses mantienen su límite.</p>
      </div>`
    : '';

  const html = `<h2 class="sheet-title">${title}</h2>
    <p class="sheet-sub">${
      hasLimit
        ? `${esc(category.name)} · ${spent > 0 ? `este mes llevas ${fmt.money(spent)}` : 'sin gastos este mes'}`
        : isEdit
          ? `${esc(category.name)} · se aplicará desde ${fmt.monthSentence(month)}`
          : `Se aplicará desde ${fmt.monthSentence(month)}. Podrás ajustarlo mes a mes.`
    }</p>
    <form class="form" novalidate>
      ${scopeBlock}
      <div class="field">
        <label for="limit-name">Nombre</label>
        <input class="input" id="limit-name" name="name" type="text" required maxlength="40" placeholder="Ej. Gastos diarios" value="${esc(category?.name || '')}" autofocus />
        <p class="help">El nombre es el mismo en todos los meses; el importe es el que puedes ajustar.</p>
      </div>
      <div class="field">
        <label for="limit-amount">Límite de ${fmt.monthSentence(month)}</label>
        <div class="amount-field">
          <input class="input" id="limit-amount" name="amount" inputmode="decimal" placeholder="0,00" value="${currentLimit > 0 ? esc(fmt.amountToInput(currentLimit)) : ''}" />
          <span class="amount-suffix">€</span>
        </div>
        <p class="help">${hasLimit ? 'Elige si el cambio vale solo para este mes o desde este mes en adelante.' : 'Podrás ajustarlo o quitarlo cuando quieras.'}</p>
      </div>
      <div class="form-error" data-error hidden></div>
      <div class="form-foot">
        <button type="button" class="btn btn-ghost" data-action="close-sheet">Cancelar</button>
        <button type="submit" class="btn btn-primary">${hasLimit ? 'Guardar límite' : 'Crear límite'}</button>
      </div>
    </form>
    ${
      hasLimit
        ? `<div class="sheet-section"><button type="button" class="danger-link" data-action="open-remove-limit" data-id="${esc(category.id)}" data-month="${esc(month)}">${icon('trash')}Quitar límite…</button></div>`
        : ''
    }`;
  const layer = openSheet(html, { label: title });
  const form = layer.querySelector('form');

  const scopeInputs = form.querySelectorAll('input[name="scope"]');
  if (scopeInputs.length) {
    const help = layer.querySelector('[data-scope-help]');
    const syncScope = () => {
      const scope = form.querySelector('input[name="scope"]:checked')?.value || 'month';
      help.textContent =
        scope === 'month'
          ? `Solo cambia ${fmt.monthSentence(month)}. Los demás meses mantienen su límite.`
          : `Cambia ${fmt.monthSentence(month)} y los siguientes. Los meses anteriores no se tocan.`;
    };
    for (const input of scopeInputs) input.addEventListener('change', syncScope);
    syncScope();
  }

  wireForm(layer, async (data) => {
    const name = String(data.get('name') || '').trim();
    if (!name) throw new Error('Escribe un nombre.');
    const amount = fmt.parseAmount(data.get('amount'));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Escribe un límite mayor que cero.');
    const scope = hasLimit && data.get('scope') !== 'future' ? 'month' : 'future';
    await onSave({ name, amount, scope });
  });
  return layer;
}

export function openRemoveLimitSheet({ category, month, onChoose }) {
  const label = fmt.monthSentence(month);
  const html = `<h2 class="sheet-title">Quitar límite de ${esc(category.name)}</h2>
    <p class="sheet-text">Elige si quieres quitar el límite solo en ${esc(label)} o desde ese mes en adelante. Los meses anteriores conservan su límite.</p>
    <form class="form">
      <div class="choices">
        <label class="choice">
          <input type="radio" name="scope" value="month" checked />
          <span class="choice-body">
            <strong>Solo ${esc(label)}</strong>
            <small>Ese mes no tendrá límite; los demás siguen igual.</small>
          </span>
        </label>
        <label class="choice">
          <input type="radio" name="scope" value="future" />
          <span class="choice-body">
            <strong>Desde ${esc(label)}</strong>
            <small>Deja de aplicarse desde ese mes. Los meses anteriores conservan su límite.</small>
          </span>
        </label>
      </div>
      <div class="sheet-actions">
        <button type="button" class="btn btn-ghost" data-action="close-sheet">Cancelar</button>
        <button type="submit" class="btn btn-danger">Quitar</button>
      </div>
    </form>`;
  const layer = openSheet(html, { label: `Quitar límite de ${category.name}` });
  const form = layer.querySelector('form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const scope = new FormData(form).get('scope') === 'future' ? 'future' : 'month';
    closeSheet();
    onChoose?.(scope);
  });
  return layer;
}

export function openLimitDetailSheet({ category, month, entries, status }) {
  const barClass = status.level === 'over' ? 'is-over' : status.level === 'warn' ? 'is-warn' : '';
  const rows = entries.length
    ? entries
        .map((entry) => {
          const status = entryStatus(entry);
          const statusClass = status === 'pending' ? 'is-pending' : 'is-done';
          const statusLabel = entryStatusLabel(entry);
          const statusMark = entry.skipped
            ? ''
            : `<span class="status-toggle is-static ${statusClass}" aria-hidden="true">${icon(status === 'done' ? 'check' : 'clock')}</span>`;
          return `<li class="row ${entry.skipped ? 'is-skipped' : `has-status ${statusClass}`}">
            ${statusMark}
            <button type="button" class="row-main" data-action="edit-entry" data-id="${esc(entry.id)}">
              <span class="row-text">
                <span class="row-title">${esc(entry.name)}</span>
                <span class="row-meta row-meta-status"><span class="row-meta-text">${esc(fmt.dateLabel(entry.date))}${entry.recurringId ? ' · Fijo' : ''}${
                  entry.skipped ? ' · Omitido' : ''
                }</span> ${entry.skipped ? '' : `<span class="row-status ${statusClass}">${statusLabel}</span>`}</span>
              </span>
              <span class="row-amount">${fmt.money(entry.amount)}</span>
            </button>
          </li>`;
        })
        .join('')
    : '';

  const html = `<h2 class="sheet-title">${esc(category.name)}</h2>
    <p class="sheet-sub">Límite de ${fmt.money(status.limit)} al mes · ${esc(fmt.monthSentence(month))}</p>
    <div class="limit-detail">
      <div class="limit-detail-top">
        <strong>${fmt.money(status.used)}</strong>
        <span>de ${fmt.money(status.limit)}</span>
      </div>
      <div class="bar ${barClass}"><span style="width:${Math.min(100, Math.max(0, status.ratio * 100))}%"></span></div>
      <p class="limit-detail-foot ${status.level === 'over' ? 'over' : ''}">
        ${status.level === 'over' ? `Te has pasado ${fmt.money(status.excess)}` : `Quedan ${fmt.money(status.remaining)}`} · ${Math.round(status.ratio * 100)} % usado
      </p>
    </div>
    <div class="sheet-actions">
      <button type="button" class="btn btn-ghost" data-action="edit-budget" data-id="${esc(category.id)}">Editar límite</button>
      <button type="button" class="btn btn-primary" data-action="add-entry" data-kind="expense" data-category="${esc(category.id)}">Añadir gasto</button>
    </div>
    <div class="sheet-section">
      <p class="sheet-section-title">Gastos de ${esc(fmt.monthSentence(month))}</p>
      ${
        rows
          ? `<div class="card"><ul class="list">${rows}</ul></div>`
          : '<p class="help">Aún no hay gastos este mes. Añade el primero y empezará a contar para el límite.</p>'
      }
    </div>
    <div class="sheet-section">
      <button type="button" class="danger-link" data-action="open-remove-limit" data-id="${esc(category.id)}" data-month="${esc(month)}">${icon('trash')}Quitar límite…</button>
    </div>`;
  return openSheet(html, { label: category.name });
}

// Categoría ------------------------------------------------------------------

export function openCategorySheet({ category, kind, onSave, onDelete }) {
  const isNew = !category;
  const categoryKind = category?.kind || kind || 'expense';
  const title = isNew ? (categoryKind === 'income' ? 'Nueva categoría de ingreso' : 'Nueva categoría de gasto') : 'Editar categoría';
  const html = `<h2 class="sheet-title">${title}</h2>
    <form class="form" novalidate>
      <div class="field">
        <label for="cat-name">Nombre</label>
        <input class="input" id="cat-name" name="name" type="text" required maxlength="40" placeholder="Ej. Mascotas" value="${esc(category?.name || '')}" autofocus />
      </div>
      <div class="field">
        <span class="field-label">Color</span>
        <div class="swatches">
          ${COLORS.map(
            (color) => `<label class="swatch">
              <input type="radio" name="color" value="${color}" ${(!category && color === '#64748b') || category?.color === color ? 'checked' : ''} />
              <span style="--c:${color}"></span>
            </label>`,
          ).join('')}
        </div>
      </div>
      ${
        isNew
          ? ''
          : `<label class="setting-row" style="padding:12px 0;border-top:1px solid var(--line)">
              <span class="setting-label">
                <span class="setting-title">Archivar categoría</span>
                <span class="setting-sub">Deja de aparecer al apuntar, pero conserva el histórico</span>
              </span>
              <input type="checkbox" name="archived" value="1" ${category.archived ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--brand)" />
            </label>`
      }
      <div class="form-error" data-error hidden></div>
      <div class="form-foot">
        <button type="button" class="btn btn-ghost" data-action="close-sheet">Cancelar</button>
        <button type="submit" class="btn btn-primary">${isNew ? 'Crear categoría' : 'Guardar cambios'}</button>
      </div>
    </form>
    ${
      isNew
        ? ''
        : `<div class="sheet-section"><button type="button" class="danger-link" data-action="delete-category" data-id="${esc(category.id)}">${icon('trash')}Eliminar categoría</button></div>`
    }`;
  const layer = openSheet(html, { label: title });
  wireForm(layer, async (data) => {
    const name = String(data.get('name') || '').trim();
    if (!name) throw new Error('Escribe un nombre.');
    await onSave({
      id: category?.id,
      kind: categoryKind,
      name,
      color: data.get('color') || '#64748b',
      archived: data.get('archived') === '1',
    });
  });
  return layer;
}

// Ayuda ----------------------------------------------------------------------

export function openHelpSheet() {
  const html = `<h2 class="sheet-title">Cómo funciona</h2>
    <p class="sheet-text">Cuentas Claras lleva tus cuentas mes a mes y guarda todo dentro de este navegador. No hay cuentas, ni nube, ni publicidad.</p>

    <div class="sheet-section">
      ${sectionTitle('Tres tipos de movimiento')}
      <p class="sheet-text"><strong>Ingresos.</strong> La nómina se puede crear como ingreso fijo y se repite sola; las pagas o extras se apuntan como puntuales.</p>
      <p class="sheet-text"><strong>Gastos fijos.</strong> Alquiler, luz, seguros… Se crean una vez y cada mes aparecen automáticamente.</p>
      <p class="sheet-text"><strong>Gastos variables.</strong> Compra, ocio, gasolina… Se apuntan cuando ocurren.</p>
    </div>

    <div class="sheet-section">
      ${sectionTitle('Cambiar un gasto fijo')}
      <p class="sheet-text">Al editarlo puedes elegir <strong>«solo este mes»</strong> (un ajuste puntual) o <strong>«desde este mes»</strong> (el cambio vale para los siguientes y no toca los meses pasados).</p>
    </div>

    <div class="sheet-section">
      ${sectionTitle('Tus datos')}
      <p class="sheet-text">Viven en el almacenamiento local del móvil. Si borras los datos del navegador o cambias de dispositivo, se pierden: exporta una copia de vez en cuando desde Ajustes.</p>
    </div>

    <div class="sheet-actions">
      <button type="button" class="btn btn-primary btn-block" data-action="close-sheet">Entendido</button>
    </div>`;
  return openSheet(html, { label: 'Cómo funciona' });
}

export function openInstallHelp() {
  const html = `<h2 class="sheet-title">Instalar en el móvil</h2>
    <p class="sheet-text">En Android, con Chrome:</p>
    <ol class="steps">
      <li>Abre la dirección de la app en Chrome.</li>
      <li>Toca el menú <strong>⋮</strong> (arriba a la derecha).</li>
      <li>Elige <strong>«Instalar aplicación»</strong> o <strong>«Añadir a pantalla de inicio»</strong>.</li>
      <li>Confirma. Aparecerá como una app más y funcionará sin conexión.</li>
    </ol>
    <p class="help">Si no aparece la opción, espera a que la página termine de cargar o recárgala.</p>
    <div class="sheet-actions">
      <button type="button" class="btn btn-primary btn-block" data-action="close-sheet">Entendido</button>
    </div>`;
  return openSheet(html, { label: 'Instalar en el móvil' });
}
