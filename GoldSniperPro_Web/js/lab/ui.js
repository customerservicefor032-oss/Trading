/**
 * Aides de rendu du laboratoire.
 * Aucune logique métier : uniquement de la construction de DOM.
 */

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function card(title, ...children) {
  return h('article', { class: 'card' }, title ? h('h3', { text: title }) : null, ...children);
}

export function kv(rows) {
  return h('div', { class: 'kv' }, ...rows.map(([label, value, cls]) => h('div', { class: 'row' },
    h('span', { text: label }),
    h('span', { class: cls || '', text: value === null || value === undefined ? '—' : String(value) }))));
}

export function table(headers, rows) {
  return h('table', { class: 'lab-table' },
    h('thead', {}, h('tr', {}, ...headers.map((t) => h('th', { text: t })))),
    h('tbody', {}, ...rows.map((cells) => h('tr', {}, ...cells.map((c) => h('td', { text: c === null || c === undefined ? '—' : String(c) }))))));
}

export function badge(text, kind = '') {
  return h('span', { class: `badge ${kind}`.trim(), text });
}

export function button(label, { kind = 'ghost', onClick, disabled = false } = {}) {
  return h('button', {
    class: kind,
    type: 'button',
    disabled: disabled || undefined,
    onclick: onClick,
  }, label);
}

export function field(label, input) {
  return h('label', { class: 'field' }, h('span', { text: label }), input);
}

export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '—';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export function notice(text, kind = 'muted') {
  return h('p', { class: `tiny ${kind}`.trim(), text });
}
