// Utilidades de interfaz: escape, iconos, hojas modales, avisos y descargas.

export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ICONS = {
  calendar: '<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M8 2v4M16 2v4M3 10h18"/>',
  chart: '<path d="M3 20h18"/><path d="M6 20v-6M12 20V8M18 20v-9"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  sliders: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  'chevron-left': '<path d="M15 18l-6-6 6-6"/>',
  'chevron-right': '<path d="M9 18l6-6-6-6"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/>',
  download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 21h16"/>',
  upload: '<path d="M12 21V9"/><path d="M7 14l5-5 5 5"/><path d="M4 3h16"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alert: '<path d="M12 3l9 17H3L12 3z"/><path d="M12 9v5M12 17h.01"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  pencil: '<path d="M4 20h4L20 8l-4-4L4 16v4z"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M16 15h2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  refresh: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v12h14V8"/><path d="M10 12h4"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>',
};

export function icon(name, className = '') {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

// Hojas modales --------------------------------------------------------------

const layers = [];

export function openSheet(html, { label = '', className = '', onMount, onClose } = {}) {
  document.getElementById('toast')?.classList.remove('is-visible');
  const root = document.getElementById('sheet-root');
  const layer = document.createElement('div');
  layer.className = 'sheet-layer';
  layer.innerHTML = `
    <div class="sheet-backdrop" data-sheet-close></div>
    <section class="sheet ${className}" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">
      <div class="sheet-grip" aria-hidden="true"></div>
      <div class="sheet-content">${html}</div>
    </section>`;
  root.appendChild(layer);
  const previousFocus = document.activeElement;
  layers.push({ layer, previousFocus, onClose });
  document.body.classList.add('sheet-open');
  layer.querySelector('[data-sheet-close]').addEventListener('click', () => closeSheet());
  requestAnimationFrame(() => layer.classList.add('is-open'));
  if (onMount) onMount(layer);
  const target = layer.querySelector('[autofocus]') || layer.querySelector('input:not([type="hidden"]), select, textarea, button');
  window.setTimeout(() => {
    if (!target) return;
    if (target.tagName === 'INPUT' && target.type !== 'checkbox' && target.type !== 'radio' && target.type !== 'date' && target.type !== 'month') {
      target.focus();
      if (target.setSelectionRange && target.type === 'text') target.setSelectionRange(target.value.length, target.value.length);
    } else {
      target.focus();
    }
  }, 80);
  return layer;
}

export function closeSheet() {
  const top = layers.pop();
  if (!top) return;
  const { layer, previousFocus, onClose } = top;
  layer.classList.add('is-closing');
  layer.classList.remove('is-open');
  window.setTimeout(() => layer.remove(), 220);
  if (!layers.length) document.body.classList.remove('sheet-open');
  if (typeof onClose === 'function') onClose();
  if (previousFocus && typeof previousFocus.focus === 'function') {
    const focusTarget = previousFocus;
    window.setTimeout(() => {
      try {
        focusTarget.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }, 20);
  }
}

export function closeAllSheets() {
  while (layers.length) closeSheet();
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && layers.length) {
    event.preventDefault();
    closeSheet();
  }
});

export function confirmSheet({ title, message, confirmLabel = 'Aceptar', cancelLabel = 'Cancelar', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const layer = openSheet(
      `<h2 class="sheet-title">${esc(title)}</h2>
       <p class="sheet-text">${message}</p>
       <div class="sheet-actions">
         <button type="button" class="btn btn-ghost" data-confirm="no">${esc(cancelLabel)}</button>
         <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm="yes">${esc(confirmLabel)}</button>
       </div>`,
      { label: title, onClose: () => finish(false) },
    );
    layer.addEventListener('click', (event) => {
      const button = event.target.closest('[data-confirm]');
      if (!button) return;
      const answer = button.dataset.confirm === 'yes';
      finish(answer);
      closeSheet();
    });
  });
}

// Avisos ---------------------------------------------------------------------

let toastTimer = null;

export function toast(message, { type = 'ok', duration = 3200 } = {}) {
  const element = document.getElementById('toast');
  if (!element) return;
  const iconName = type === 'error' || type === 'warn' ? 'alert' : 'check';
  element.innerHTML = `${icon(iconName)}<span>${esc(message)}</span>`;
  element.className = `toast toast-${type} is-visible`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => element.classList.remove('is-visible'), duration);
}

// Descargas ------------------------------------------------------------------

export function downloadFile(filename, content, type = 'application/json') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function todayStamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
