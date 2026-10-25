/** Tiny DOM UI kit: collapsible panels, sections, sliders, button groups, key/value readouts. */

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export class Panel {
  root: HTMLDivElement;
  body: HTMLDivElement;
  constructor(title: string, pos: 'left' | 'right' | 'bottom', parent?: HTMLElement) {
    this.root = el('div', `panel ${pos}`);
    // left/right panels stack in a column per side (they share the height instead of overlapping)
    if (!parent) parent = pos === 'bottom' ? document.getElementById('ui')! : Panel.column(pos);
    const head = el('div', 'head');
    head.append(el('span', 't', title), el('span', 'chev', '▾'));
    head.onclick = () => this.root.classList.toggle('collapsed');
    this.body = el('div', 'body');
    this.root.append(head, this.body);
    parent.append(this.root);
  }
  section(title: string, closed = false): Section { return new Section(this.body, title, closed); }
  private static column(side: 'left' | 'right'): HTMLElement {
    const ui = document.getElementById('ui')!;
    let c = ui.querySelector<HTMLElement>(`.col.${side}`);
    if (!c) { c = el('div', `col ${side}`); ui.append(c); }
    return c;
  }
}

export class Section {
  root: HTMLDivElement;
  body: HTMLDivElement;
  head: HTMLDivElement;
  constructor(parent: HTMLElement, title: string, closed = false) {
    this.root = el('div', `section${closed ? ' closed' : ''}`);
    this.head = el('div', 'st');
    this.head.append(el('span', '', title), el('span', '', ''));
    this.head.onclick = () => this.root.classList.toggle('closed');
    this.body = el('div', 'sb');
    this.root.append(this.head, this.body);
    parent.append(this.root);
  }
  headerButton(label: string, fn: () => void) {
    const b = el('span', '', label);
    b.style.cursor = 'pointer'; b.style.color = 'var(--dim)';
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    this.head.lastElementChild!.replaceWith(b);
  }
  slider(label: string, min: number, max: number, step: number, value: number, onInput: (v: number) => void, fmt: (v: number) => string = (v) => v.toFixed(2)) {
    const row = el('div', 'row');
    const lab = el('label', '', label);
    lab.title = label;
    const inp = el('input');
    inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.value = String(value);
    const val = el('span', 'val', fmt(value));
    inp.oninput = () => { const v = Number(inp.value); val.textContent = fmt(v); onInput(v); };
    row.append(lab, inp, val);
    this.body.append(row);
    return {
      row, input: inp,
      set: (v: number, silent = true) => { inp.value = String(v); val.textContent = fmt(v); if (!silent) onInput(v); },
      setLabel: (t: string) => { val.textContent = t; },
    };
  }
  buttons(items: { label: string; onClick: () => void; id?: string }[], toggleGroup = false) {
    const wrap = el('div', 'btns');
    const bs: HTMLButtonElement[] = [];
    for (const it of items) {
      const b = el('button', 'b', it.label);
      if (it.id) b.dataset.id = it.id;
      b.onclick = () => {
        if (toggleGroup) { bs.forEach((x) => x.classList.remove('on')); b.classList.add('on'); }
        it.onClick();
      };
      bs.push(b);
      wrap.append(b);
    }
    this.body.append(wrap);
    return {
      wrap, buttons: bs,
      select: (id: string) => { bs.forEach((x) => x.classList.toggle('on', x.dataset.id === id)); },
    };
  }
  kv(): { set: (pairs: [string, string][]) => void; root: HTMLDivElement } {
    const root = el('div', 'kv');
    this.body.append(root);
    let cells: HTMLSpanElement[] = [];
    let keys = '';
    return {
      root,
      set: (pairs) => {
        const k = pairs.map((p) => p[0]).join('|');
        if (k !== keys) {
          root.innerHTML = ''; cells = [];
          for (const [a] of pairs) { root.append(el('span', 'k', a)); const v = el('span', '', ''); root.append(v); cells.push(v); }
          keys = k;
        }
        pairs.forEach((p, i) => { if (cells[i].textContent !== p[1]) cells[i].textContent = p[1]; });
      },
    };
  }
  note(text: string) { const n = el('div', 'note', text); this.body.append(n); return n; }
  add(e: HTMLElement) { this.body.append(e); return e; }
}
