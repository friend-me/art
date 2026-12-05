// Keyboard / mouse-look / touch input. Pure state collection: no game logic lives here.

// value is the axis the key pushes: 'y' forward, 'x' right (negated for the opposite key)
const MOVE = {
  KeyW: 'y', ArrowUp: 'y', KeyS: '-y', ArrowDown: '-y',
  KeyD: 'x', ArrowRight: 'x', KeyA: '-x', ArrowLeft: '-x',
};
const GAME_KEYS = new Set([...Object.keys(MOVE), 'Space', 'ShiftLeft', 'ShiftRight']);

export class Input {
  constructor(canvas, ui = {}) {
    this.canvas = canvas;
    this.keys = new Set();
    this.look = { x: 0, y: 0 }; // accumulated look delta in px since the last consumeLook()
    this.stick = { x: 0, y: 0 }; // virtual joystick, -1..1 (y = forward)
    this.jumpHeld = false;
    this._jumpQueued = false;
    this.locked = false; // pointer lock is active
    this.freeLook = false; // mouse-look without pointer lock (fallback mode)
    this.touchEnabled = true; // false while a screen other than the lobby owns touch input
    this.isTouch = window.matchMedia('(pointer: coarse)').matches;
    this.onLockChange = null; // (locked, error) => void
    this.onKeyDown = null; // (KeyboardEvent) => void

    window.addEventListener('keydown', (e) => {
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space') {
        this.jumpHeld = true;
        this._jumpQueued = true;
      }
      this.onKeyDown?.(e);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.jumpHeld = false;
    });
    window.addEventListener('blur', () => this.releaseAll());

    document.addEventListener('mousemove', (e) => {
      if (!(this.locked || this.freeLook)) return;
      this.look.x += e.movementX || 0;
      this.look.y += e.movementY || 0;
    });

    document.addEventListener('pointerlockchange', () => {
      this._setLock(document.pointerLockElement === this.canvas, false);
    });
    document.addEventListener('pointerlockerror', () => this._setLock(false, true));

    this._setupTouch(ui);
  }

  releaseAll() {
    this.keys.clear();
    this.jumpHeld = false;
  }

  requestLock() {
    if (this.isTouch) return;
    try {
      const p = this.canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) {
      /* pointer lock unsupported: main.js falls back to free-look */
    }
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  _setLock(locked, error) {
    this.locked = locked;
    if (!locked) this.keys.clear();
    this.onLockChange?.(locked, error);
  }

  /** -1..1 horizontal input (keys + joystick) */
  get moveX() {
    let x = this.stick.x;
    for (const code of this.keys) {
      const m = MOVE[code];
      if (m === 'x') x += 1;
      else if (m === '-x') x -= 1;
    }
    return x;
  }

  /** -1..1 "forward relative to the camera" input (keys + joystick) */
  get moveY() {
    let y = this.stick.y;
    for (const code of this.keys) {
      const m = MOVE[code];
      if (m === 'y') y += 1;
      else if (m === '-y') y -= 1;
    }
    return y;
  }

  get running() {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  consumeLook() {
    const l = { x: this.look.x, y: this.look.y };
    this.look.x = 0;
    this.look.y = 0;
    return l;
  }

  consumeJump() {
    const j = this._jumpQueued;
    this._jumpQueued = false;
    return j;
  }

  /* ---------- touch: floating joystick on the left, look-drag anywhere else ---------- */
  _setupTouch({ joyBase, joyKnob, jumpBtn }) {
    const joy = { id: null, ox: 0, oy: 0 };
    const lookT = { id: null, x: 0, y: 0 };
    const R = 48; // joystick radius in px for full deflection
    const LOOK_GAIN = 2.2;
    const isUI = (t) => !!(t.target && t.target.closest && t.target.closest('button, #startOverlay, #skinScreen'));

    if (jumpBtn) {
      const down = (e) => {
        e.preventDefault();
        this.jumpHeld = true;
        this._jumpQueued = true;
        jumpBtn.classList.add('on');
      };
      const up = (e) => {
        e.preventDefault();
        this.jumpHeld = false;
        jumpBtn.classList.remove('on');
      };
      jumpBtn.addEventListener('touchstart', down, { passive: false });
      jumpBtn.addEventListener('touchend', up, { passive: false });
      jumpBtn.addEventListener('touchcancel', up, { passive: false });
    }

    window.addEventListener('touchstart', (e) => {
      if (!this.touchEnabled) return;
      for (const t of e.changedTouches) {
        if (isUI(t)) continue;
        e.preventDefault();
        if (t.clientX < window.innerWidth * 0.45 && joy.id === null) {
          joy.id = t.identifier;
          joy.ox = t.clientX;
          joy.oy = t.clientY;
          if (joyBase) {
            joyBase.classList.add('on');
            joyBase.style.left = joy.ox + 'px';
            joyBase.style.top = joy.oy + 'px';
            if (joyKnob) joyKnob.style.transform = 'translate(0px, 0px)';
          }
        } else if (lookT.id === null) {
          lookT.id = t.identifier;
          lookT.x = t.clientX;
          lookT.y = t.clientY;
        }
      }
    }, { passive: false });

    window.addEventListener('touchmove', (e) => {
      if (!this.touchEnabled) return;
      for (const t of e.changedTouches) {
        if (t.identifier === joy.id) {
          e.preventDefault();
          let dx = t.clientX - joy.ox;
          let dy = t.clientY - joy.oy;
          const d = Math.hypot(dx, dy);
          if (d > R) {
            dx *= R / d;
            dy *= R / d;
          }
          this.stick.x = dx / R;
          this.stick.y = -dy / R;
          if (joyKnob) joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
        } else if (t.identifier === lookT.id) {
          e.preventDefault();
          this.look.x += (t.clientX - lookT.x) * LOOK_GAIN;
          this.look.y += (t.clientY - lookT.y) * LOOK_GAIN;
          lookT.x = t.clientX;
          lookT.y = t.clientY;
        }
      }
    }, { passive: false });

    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === joy.id) {
          joy.id = null;
          this.stick.x = 0;
          this.stick.y = 0;
          if (joyBase) joyBase.classList.remove('on');
        } else if (t.identifier === lookT.id) {
          lookT.id = null;
        }
      }
    };
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
  }
}
