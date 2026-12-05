import { SKINS, TOTAL_SKINS, getSkin } from './characters/skins.js';

/**
 * DOM half of the skin screen: the list on the left, the name block and the
 * "穿戴" button. Each list item has a transparent round `.portrait` span; the
 * Showcase renders a live 3D head into exactly that spot on the canvas behind.
 */
export class SkinUI {
  constructor({ onSelect, onLocked, onEquip, onBack }) {
    this.root = document.getElementById('skinScreen');
    this.list = document.getElementById('skinList');
    this.info = document.getElementById('skinInfo');
    this.el = {
      name: document.getElementById('skinName'),
      code: document.getElementById('skinCode'),
      en: document.getElementById('skinEn'),
      type: document.getElementById('skinType'),
      tagline: document.getElementById('skinTagline'),
    };
    this.btnEquip = document.getElementById('btnEquip');
    this.equipLabel = document.getElementById('equipLabel');
    this.toastEl = document.getElementById('toast');
    this.equippedId = null;
    this.selectedId = null;
    this._toastTimer = 0;

    document.getElementById('unlockedCount').textContent = SKINS.length;
    document.getElementById('totalCount').textContent = TOTAL_SKINS;
    document.getElementById('btnBack').addEventListener('click', onBack);
    this.btnEquip.addEventListener('click', onEquip);
    this.build(onSelect, onLocked);
  }

  build(onSelect, onLocked) {
    const frag = document.createDocumentFragment();
    const head = (title, note) => {
      const h = document.createElement('div');
      h.className = 'list-head';
      const a = document.createElement('span');
      a.textContent = title;
      h.append(a);
      if (note) {
        const i = document.createElement('i');
        i.textContent = note;
        h.append(i);
      }
      return h;
    };

    frag.append(head('普通皮肤', `${SKINS.length} / ${TOTAL_SKINS}`));
    for (const s of SKINS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'skin-item';
      b.dataset.id = s.id;
      b.innerHTML = `<span class="portrait" data-portrait="${s.id}"></span><span class="meta"><span class="nm">${s.name}</span><span class="sub">${s.code} · ${s.type}皮肤</span></span>`;
      b.addEventListener('click', () => onSelect(s.id));
      frag.append(b);
    }

    const locked = TOTAL_SKINS - SKINS.length;
    if (locked > 0) {
      frag.append(head('更多皮肤', `${locked} 款即将登场`));
      for (let i = 0; i < locked; i++) {
        const d = document.createElement('div');
        d.className = 'skin-item locked';
        d.innerHTML = '<span class="portrait lock">?</span><span class="meta"><span class="nm">？？？</span><span class="sub">敬请期待</span></span>';
        d.addEventListener('click', () => {
          d.classList.remove('shake');
          void d.offsetWidth;
          d.classList.add('shake');
          onLocked?.();
        });
        frag.append(d);
      }
    }
    this.list.append(frag);
  }

  select(id, animate = true) {
    const def = getSkin(id);
    if (!def) return;
    this.selectedId = id;
    for (const el of this.list.querySelectorAll('.skin-item[data-id]')) {
      el.classList.toggle('active', el.dataset.id === id);
    }
    this.info.style.setProperty('--accent', def.accent);
    this.el.name.textContent = def.name;
    this.el.code.textContent = def.code;
    this.el.en.textContent = def.en;
    this.el.type.textContent = `${def.type}皮肤`;
    this.el.tagline.textContent = def.tagline;
    if (animate) {
      this.info.classList.remove('anim');
      void this.info.offsetWidth;
      this.info.classList.add('anim');
    }
    this.updateEquip();
  }

  setEquipped(id) {
    this.equippedId = id;
    this.updateEquip();
  }

  updateEquip() {
    const on = this.equippedId === this.selectedId;
    this.btnEquip.classList.toggle('equipped', on);
    this.equipLabel.textContent = on ? '使用中' : '穿戴';
  }

  toast(msg) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), 1500);
  }

  show() {
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
  }

  /** Viewport rects (CSS px) of every portrait window currently visible in the list. */
  getPortraits() {
    const out = [];
    const lr = this.list.getBoundingClientRect();
    for (const el of this.root.querySelectorAll('.portrait[data-portrait]')) {
      const r = el.getBoundingClientRect();
      const x0 = Math.max(r.left, lr.left);
      const y0 = Math.max(r.top, lr.top);
      const x1 = Math.min(r.right, lr.right);
      const y1 = Math.min(r.bottom, lr.bottom);
      if (x1 - x0 < 6 || y1 - y0 < 6) continue;
      out.push({ id: el.dataset.portrait, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
    return out;
  }
}
