/**
 * TEAR-OFF CALENDAR — calendário de folhas destacáveis (bloco de parede com post-its).
 *
 * Port, para JS puro (ES module, sem React/Tailwind), do componente "tear-off-calendar.tsx". A lógica é a do
 * original linha a linha: o motor de rasgo (`SheetLayer`: arrastar, perfurado, migalhas, queda com física),
 * a face da folha (`SheetFace`: zoom no dia, vidro fosco, post-it, barra de ferramentas), o post-it com alfinete
 * (`Sticky` / `Pin`) e o componente principal (`TearOffCalendar`). Os nomes de tipos, constantes e funções foram
 * mantidos. O CSS original está em static/css/tear-off-calendar.css.
 *
 * Como o React deixa de existir, cada "componente" virou uma função que cria o DOM UMA vez e expõe `update(props)`,
 * que só mexe no que mudou (é assim que as transições de CSS do zoom continuam animando, como no original).
 *
 * Diferenças de propósito em relação ao original:
 *  - textos da interface em português (o app é todo em pt-BR) e `locale` "pt-BR" por padrão no app;
 *  - ícones: fonte Phosphor (web) no lugar de @phosphor-icons/react;
 *  - extras do app, opcionais: `markers(key)` (bolinhas de demandas por dia), `onOpenDay(key)` (detalhe do dia),
 *    `dueCount`/`dueLabel` e `api.update({ notes, markers })` para atualizar de fora.
 *
 * Uso:
 *   const calendario = createTearOffCalendar(elementoHospedeiro, { accent: '#2563eb', locale: 'pt-BR', ... });
 *   calendario.update({ notes, markers });   // props que mudam depois
 *   calendario.destroy();                    // remove ouvintes, timers e o DOM
 */

/* ------------------------------------------ helpers ---------------------------------------- */

function cn(...classes) {
  return classes.filter(Boolean).join(' ');
}

/** Cria um elemento: mk('div', { class, style, onclick, 'aria-label': ... }, ...filhos) */
function mk(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'style') node.style.cssText = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  kids.flat().forEach((child) => {
    if (child == null || child === false) return;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  });
  return node;
}

/** Ícone Phosphor (fonte web): icon('caret-left', 'bold') → <i class="ph-bold ph-caret-left"> */
function icon(name, weight = 'regular', style) {
  const base = weight === 'regular' ? 'ph' : `ph-${weight}`;
  return mk('i', { class: `${base} ph-${name}`, 'aria-hidden': 'true', style });
}

/* ------------------------------------------ types ------------------------------------------ */

/**
 * @typedef {"yellow"|"pink"|"mint"|"sky"} NoteColor
 * @typedef {{ text: string, color?: NoteColor }} CalendarNote
 * @typedef {Record<string, CalendarNote>} CalendarNotes   Notas por dia, chaveadas "AAAA-MM-DD"
 *
 * @typedef {object} TearOffCalendarProps
 * @property {Date}   [defaultMonth]   Mês da primeira folha do bloco; padrão: o mês atual
 * @property {Date}   [today]          Sobrescreve "hoje" (útil em demos e testes)
 * @property {CalendarNotes} [notes]   Notas controladas
 * @property {CalendarNotes} [defaultNotes]
 * @property {(notes: CalendarNotes) => void} [onNotesChange]
 * @property {(month: Date) => void} [onMonthChange]   Primeiro dia do mês que ficou por cima
 * @property {(month: Date) => void} [onTear]          Mês que acabou de ser destacado
 * @property {string} [accent]         Painel lateral, tira de encadernação, marcador de hoje e alfinete
 * @property {string} [locale]         Qualquer BCP 47; nomes de mês e dia vêm do Intl
 * @property {0|1}    [weekStartsOn]   0 = domingo, 1 = segunda
 * @property {string} [fontFamily]
 * @property {string} [noteFontFamily] Fonte das notas escritas à mão
 * @property {boolean} [loadNoteFont]  Carrega "Caveat" do Google Fonts para as notas
 * @property {string} [className]
 * @property {string} [style]          CSS inline extra para a raiz
 * -- extras do app --
 * @property {(key: string) => string[]} [markers]   Cores das demandas que vencem no dia (uma bolinha cada)
 * @property {(key: string) => void} [onOpenDay]     Abre o detalhe das demandas do dia
 * @property {(key: string) => Array<{id: string, text: string, color?: NoteColor}>} [stickers]
 *           MODO ADESIVOS: no lugar de notas escritas à mão, cada dia mostra adesivos de itens reais (as demandas que
 *           vencem nele), em ordem de importância. Até 3 ficam empilhados na célula, com "+N" para o resto.
 * @property {(id: string) => void} [onOpenSticker]  Clique num adesivo
 * @property {(key: string) => void} [onNewItem]  "Nova demanda" (botão do dia, convite do dia vazio, painel lateral):
 *           o app abre o painel de criação; quando a demanda é salva ele chama `showCreated(key, titulo)` na instância.
 * @property {boolean} [fit]           Amplia o bloco para preencher a área do hospedeiro (nunca abaixo do tamanho original)
 * @property {number}  [maxScale]      Ampliação máxima do `fit` (padrão 1.8)
 */

/* ----------------------------------------- constants --------------------------------------- */

export const NOTE_COLORS = {
  yellow: ['#fff48f', '#ffd83d'],
  pink: ['#ffd3e4', '#ff9dc3'],
  mint: ['#cff8dc', '#8ee5b0'],
  sky: ['#d3eaff', '#9bcdff'],
};
const COLOR_NAMES = Object.keys(NOTE_COLORS);
/** Nome da cor lido por leitores de tela */
const COLOR_LABELS = { yellow: 'amarela', pink: 'rosa', mint: 'menta', sky: 'azul' };

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Helvetica Neue", "Inter", system-ui, sans-serif';
const NOTE_FONT = '"Caveat", "Bradley Hand", "Segoe Print", "Marker Felt", "Comic Sans MS", cursive';
const NOTE_FONT_URL = 'https://fonts.googleapis.com/css2?family=Caveat:wght@500;600;700&display=swap';

const STRIP = 30; // height of the binding strip
const TEAR_Y = STRIP + 6; // the perforation: the paper rips along this line
const STUB_H = TEAR_Y - STRIP + 8;
const NOTE_MAX = 84;

const pad2 = (n) => String(n).padStart(2, '0');
const keyOf = (y, m, d) => `${y}-${pad2(m + 1)}-${pad2(d)}`;
const keyOfDate = (d) => keyOf(d.getFullYear(), d.getMonth(), d.getDate());
const dayOfKey = (key) => Number(key.slice(8, 10));

/** @returns {Array<{key: string, day: number, weekday: number, inMonth: boolean}>} */
function buildMonth(year, month, weekStartsOn) {
  const lead = (new Date(year, month, 1).getDay() - weekStartsOn + 7) % 7;
  return Array.from({ length: 42 }, (_, i) => {
    const date = new Date(year, month, 1 - lead + i);
    return { key: keyOfDate(date), day: date.getDate(), weekday: date.getDay(), inMonth: date.getMonth() === month };
  });
}

function makeNames(locale) {
  const safe = (style) => {
    try {
      return new Intl.DateTimeFormat(locale, style);
    } catch {
      return new Intl.DateTimeFormat('en-US', style);
    }
  };
  const months = (style) => {
    const f = safe({ month: style });
    return Array.from({ length: 12 }, (_, i) => f.format(new Date(2024, i, 1)));
  };
  const weekdays = (style) => {
    const f = safe({ weekday: style });
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, 7 + i))); // Jan 7 2024 is a Sunday
  };
  return { monthsLong: months('long'), monthsShort: months('short'), monthsNarrow: months('narrow'), weekdaysLong: weekdays('long'), weekdaysShort: weekdays('short') };
}

/** o Intl do pt-BR devolve "dez." (minúscula e ponto): tiro o ponto das abreviações */
const limpar = (texto) => texto.replace(/\.$/, '');
/** "dezembro" → "Dezembro" (títulos; no meio da frase o mês continua minúsculo, como o app já escreve) */
const cap = (texto) => texto.charAt(0).toUpperCase() + texto.slice(1);

/* ------------------------------------------ tearing ---------------------------------------- */

/** Outline of one sheet: a ragged top edge (where it was ripped off) and straight sides */
function sheetOutline(w, h, seed) {
  let r = Math.abs(seed * 9301 + 49297) % 233280;
  const rand = () => {
    r = (r * 9301 + 49297) % 233280;
    return r / 233280;
  };
  const pts = [];
  for (let x = 0; x < w; x += 3 + rand() * 5) pts.push([x, TEAR_Y + rand() * 4.6]);
  pts.push([w, TEAR_Y + rand() * 4], [w, h], [0, h]);
  return pts;
}

/** The part of an outline to the right (or left) of a vertical line, as a clip-path */
function slab(outline, x, right) {
  const out = [];
  const inside = (p) => (right ? p[0] >= x : p[0] <= x);
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) out.push([x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])]);
  }
  return out.length > 2 ? `polygon(${out.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(',')})` : 'polygon(0 0,0 0,0 0)';
}

/**
 * SheetLayer — o motor de rasgo de UMA folha.
 *
 * @param {object} init
 * @param {number} init.idx
 * @param {"top"|"under"|"falling"} init.role
 * @param {boolean} init.enter      Cai de volta no bloco (a folha foi devolvida)
 * @param {boolean} init.hint       Dá um puxãozinho para mostrar que dá para destacar
 * @param {boolean} init.locked     Sem rasgar enquanto um dia está aberto
 * @param {Node} init.main          A folha
 * @param {Node} init.loose         Cópia parada da folha: vira a parte que fica solta e cai
 * @param {string} init.stubShape   Forma do papel que fica sob a tira quando esta folha sai
 * @param {(idx: number) => void} init.onTorn
 * @param {(idx: number) => void} init.onFallen
 */
function createSheetLayer(init) {
  const { idx, hint } = init;
  const live = { role: init.role, locked: init.locked, stubShape: init.stubShape, onTorn: init.onTorn, onFallen: init.onFallen };

  const wrap = mk('div', { class: 'toc-fill' });
  const sheet = mk('div', { class: cn('toc-paper', init.enter && 'toc-enter') });
  const flapWrap = mk('div', { class: 'toc-fill toc-nopt', 'aria-hidden': 'true', style: 'visibility:hidden' });
  const flap = mk('div', { class: 'toc-paper' });
  const tint = mk('span', { class: 'toc-tint', style: 'background:currentColor;opacity:0;z-index:9' });
  const crease = mk('span', { class: 'toc-crease', style: 'width:54px;z-index:9' });
  const stub = mk('div', { class: 'toc-stub', 'aria-hidden': 'true', style: `top:${STRIP - 2}px;height:${STUB_H}px;display:none;filter:drop-shadow(0 1px 1px rgba(0,0,0,.3))` });
  const stubPaper = mk('span', { class: 'toc-stub-paper' });
  const bits = mk('div', { class: 'toc-fill toc-nopt', 'aria-hidden': 'true' });

  sheet.append(init.main, mk('span', { 'aria-hidden': 'true', class: 'toc-perf', style: `top:${TEAR_Y - 1}px` }));
  flap.append(init.loose, mk('span', { class: 'toc-perf', style: `top:${TEAR_Y - 1}px` }), tint, crease);
  flapWrap.append(flap);
  stub.append(stubPaper);
  wrap.append(sheet, flapWrap, stub, bits);

  /* ---- the engine ---- */
  const s = {
    w: 0,
    h: 0,
    mode: 'idle', // "idle" | "drag" | "back" | "finish" | "script" | "nudge" | "fall"
    side: 'r', // "r" | "l"
    t: 0, // how much of the top edge is ripped, 0..1
    th: 0, // swing of the sheet in degrees
    tt: 0,
    hover: 0, // -1 left, 1 right
    hv: 0,
    gx: 0,
    gy: 0,
    px: 0,
    py: 0,
    decided: false,
    crumbAt: 0,
    raf: 0,
    last: 0,
    t0: 0,
    dur: 0,
    calm: false,
    outline: [],
    t0g: 0,
    d1: 30,
    track: [],
    downX: 0,
    downY: 0,
    fx: 0,
    fy: 0,
    fvx: 0,
    fvy: 0,
    fth: 0,
    fom: 0,
    ft: 0,
  };
  const sign = () => (s.side === 'r' ? 1 : -1);
  const pivotX = (t) => (s.side === 'r' ? s.w * (1 - t) : s.w * t);
  const reach = () => Math.max(150, Math.min(260, Math.hypot(s.w, s.h) * 0.36));

  const begin = (side) => {
    s.side = side;
    s.crumbAt = pivotX(0);
    stubPaper.style.clipPath = live.stubShape;
  };
  const crumbs = () => {
    const x = pivotX(s.t);
    if (Math.abs(x - s.crumbAt) < 24 || s.calm) return;
    s.crumbAt = x;
    for (let i = 0; i < 2; i++) {
      const bit = document.createElement('span');
      bit.className = 'toc-crumb';
      bit.style.cssText = `--s:${(1.6 + Math.random() * 2.8).toFixed(1)}px;--x0:${x.toFixed(1)}px;--y0:${TEAR_Y + 1}px;--x1:${(x + (Math.random() - 0.5) * 54).toFixed(1)}px;--y1:${(TEAR_Y + 34 + Math.random() * 70).toFixed(1)}px;--r:${((Math.random() - 0.5) * 620).toFixed(0)}deg;--d:${(0.5 + Math.random() * 0.5).toFixed(2)}s`;
      bit.addEventListener('animationend', () => bit.remove());
      bits.appendChild(bit);
    }
  };
  const apply = () => {
    const fixed = sheet;
    const fw = flapWrap;
    const fl = flap;
    const cr = crease;
    const st = stub;
    if (!s.w || s.mode === 'fall') return;
    const ripped = s.t > 0.0005;
    const side = ripped ? s.side : s.hv >= 0 ? 'r' : 'l';
    const t = Math.max(s.t, Math.abs(s.hv) * 0.05);
    if (t < 0.0005) {
      fixed.style.clipPath = '';
      fw.style.visibility = 'hidden';
      st.style.display = 'none';
      return;
    }
    const right = side === 'r';
    const x = right ? s.w * (1 - t) : s.w * t;
    const angle = ripped ? s.th : s.hv * 3.2;
    const lift = Math.min(1, 0.25 + t * 1.2);
    // the part that is still attached stays where it is
    fixed.style.clipPath = right ? `inset(0 ${(s.w - x).toFixed(1)}px 0 0)` : `inset(0 0 0 ${x.toFixed(1)}px)`;
    // the loose part hangs from the point where the tear has got to
    fw.style.visibility = 'visible';
    fw.style.filter = `drop-shadow(${(right ? -5 : 5) * lift}px ${(4 + 9 * lift).toFixed(1)}px ${(5 + 15 * lift).toFixed(1)}px rgba(0,0,0,${(0.14 + 0.2 * lift).toFixed(2)}))`;
    fl.style.clipPath = slab(s.outline, x, right);
    fl.style.transformOrigin = `${x.toFixed(1)}px ${TEAR_Y}px`;
    fl.style.transform = `perspective(1500px) rotate(${angle.toFixed(3)}deg) rotateY(${((right ? -1 : 1) * 9 * lift).toFixed(2)}deg)`;
    tint.style.opacity = (0.05 * lift).toFixed(3);
    cr.style.left = `${(right ? x : x - 54).toFixed(1)}px`;
    cr.style.background = `linear-gradient(to ${right ? 'right' : 'left'}, rgba(0,0,0,${(0.2 * lift).toFixed(2)}), rgba(0,0,0,0))`;
    if (ripped) {
      st.style.display = 'block';
      st.style.clipPath = right ? `inset(-2px 0 -8px ${x.toFixed(1)}px)` : `inset(-2px ${(s.w - x).toFixed(1)}px -8px 0)`;
    } else {
      st.style.display = 'none';
    }
  };
  const detach = () => {
    s.t = 1;
    apply();
    // same pose, now turning around the middle of the sheet
    const a = (s.th * Math.PI) / 180;
    const dx = pivotX(1) - s.w / 2;
    const dy = TEAR_Y - s.h / 2;
    s.fx = dx - (dx * Math.cos(a) - dy * Math.sin(a));
    s.fy = dy - (dx * Math.sin(a) + dy * Math.cos(a));
    s.fth = s.th;
    const first = s.track[0];
    const lastSample = s.track[s.track.length - 1];
    const span = first && lastSample ? Math.max(16, lastSample[0] - first[0]) : 0;
    const vx = span ? ((lastSample[1] - first[1]) / span) * 1000 : 0;
    const vy = span ? ((lastSample[2] - first[2]) / span) * 1000 : 0;
    s.fvx = -sign() * 80 + Math.max(-280, Math.min(280, vx * 0.3));
    s.fvy = 30 + Math.max(-120, Math.min(320, vy * 0.3));
    s.fom = sign() * 55;
    s.ft = 0;
    s.mode = 'fall';
    sheet.style.visibility = 'hidden';
    flap.style.transformOrigin = '50% 50%';
    crease.style.background = 'none';
    live.onTorn(idx);
  };
  const frame = (now) => {
    const dt = Math.min(0.034, Math.max(0.001, (now - s.last) / 1000));
    s.last = now;
    let again = true;
    if (s.mode === 'drag') {
      const d = Math.hypot(s.px - s.gx, s.py - s.gy);
      if (!s.decided && d > 8) {
        s.decided = true;
        begin(s.gx > s.w / 2 ? 'r' : 'l');
        // the tear first runs up to the hand, then follows it
        const share = Math.min(0.62, (s.side === 'r' ? s.w - s.gx : s.gx) / s.w);
        s.t0g = share + 0.06;
        s.d1 = 26 + 70 * share;
      }
      const pull = Math.max(0, d - 8);
      s.tt = s.decided ? Math.min(1, s.t0g * Math.min(1, pull / s.d1) + Math.max(0, pull - s.d1) / reach()) : 0;
      const ox = pivotX(s.tt);
      let dir = ((Math.atan2(s.py - TEAR_Y, s.px - ox) - Math.atan2(s.gy - TEAR_Y, s.gx - ox)) * 180) / Math.PI;
      if (dir > 180) dir -= 360;
      if (dir < -180) dir += 360;
      const want = sign() * Math.min(38, Math.max(4 + 10 * s.tt, sign() * dir * 0.9 + 9 * s.tt));
      const k = Math.min(1, dt * 24);
      s.t += (s.tt - s.t) * k;
      s.th += (want - s.th) * k;
      s.hv += (0 - s.hv) * k;
      crumbs();
      if (s.t > 0.985) detach();
    } else if (s.mode === 'back') {
      const k = Math.min(1, dt * 13);
      s.t += (0 - s.t) * k;
      s.th += (0 - s.th) * k;
      s.hv += (s.hover - s.hv) * Math.min(1, dt * 10);
      if (s.t < 0.002 && Math.abs(s.th) < 0.05) {
        s.t = 0;
        s.th = 0;
        s.mode = 'idle';
      }
    } else if (s.mode === 'finish') {
      s.t = Math.min(1, s.t + dt * (2 + 5.5 * s.t));
      s.th += (sign() * (14 + 12 * s.t) - s.th) * Math.min(1, dt * 12);
      s.hv += (0 - s.hv) * Math.min(1, dt * 20);
      crumbs();
      if (s.t >= 1) detach();
    } else if (s.mode === 'script') {
      const p = Math.min(1, (now - s.t0) / s.dur);
      const e = p * p * (3 - 2 * p);
      s.t = e;
      s.th = sign() * (6 + 18 * e) * Math.min(1, p * 4);
      s.hv = 0;
      crumbs();
      if (p >= 1) detach();
    } else if (s.mode === 'nudge') {
      const p = Math.min(1, (now - s.t0) / s.dur);
      const e = Math.pow(Math.sin(p * Math.PI), 2);
      s.t = 0.2 * e;
      s.th = sign() * 9 * e;
      if (p >= 1) {
        s.t = 0;
        s.th = 0;
        s.mode = 'idle';
      }
    } else if (s.mode === 'idle') {
      s.hv += (s.hover - s.hv) * Math.min(1, dt * 10);
      if (Math.abs(s.hover - s.hv) < 0.004) {
        s.hv = s.hover;
        again = false;
      }
    }
    if (s.mode === 'fall') {
      s.ft += dt;
      s.fvy += 2500 * dt;
      s.fx += s.fvx * dt;
      s.fy += s.fvy * dt;
      s.fth += s.fom * dt;
      const flutter = Math.sin(s.ft * 11) * 14 * Math.min(1, s.ft * 2.4);
      flap.style.transform = `perspective(1100px) translate(${s.fx.toFixed(1)}px,${s.fy.toFixed(1)}px) rotate(${s.fth.toFixed(2)}deg) rotateX(${flutter.toFixed(2)}deg)`;
      flap.style.opacity = s.ft < 0.44 ? '1' : String(Math.max(0, 1 - (s.ft - 0.44) / 0.4));
      if (s.ft > 0.86) {
        s.raf = 0;
        live.onFallen(idx);
        return;
      }
    } else {
      apply();
    }
    s.raf = again ? requestAnimationFrame(frame) : 0;
  };
  const run = () => {
    if (s.raf) return;
    s.last = performance.now();
    s.raf = requestAnimationFrame(frame);
  };
  const reset = () => {
    s.mode = 'idle';
    s.t = 0;
    s.th = 0;
    s.hv = 0;
    s.hover = 0;
    sheet.style.visibility = '';
    sheet.style.clipPath = '';
    flap.style.opacity = '';
    flap.style.transform = '';
    flapWrap.style.visibility = 'hidden';
    stub.style.display = 'none';
  };

  /* ---- size, hint, role (os "efeitos" do original) ---- */
  let ro = null;
  let hintTimer = 0;

  const roleEffect = () => {
    if (live.role === 'falling') {
      // the engine starts the fall itself; this only covers a tear without animation
      if (s.mode !== 'fall') live.onFallen(idx);
      return;
    }
    if (s.mode === 'fall') reset();
    if (live.role === 'under' || live.locked) {
      s.hover = 0;
      if (s.mode === 'drag' || s.mode === 'nudge') s.mode = 'back';
      run();
    }
  };

  const mount = () => {
    s.calm = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const measure = () => {
      s.w = wrap.clientWidth;
      s.h = wrap.clientHeight;
      s.outline = sheetOutline(s.w, s.h, idx);
      apply();
    };
    measure();
    ro = new ResizeObserver(measure);
    ro.observe(wrap);
    roleEffect();
    if (hint) {
      hintTimer = window.setTimeout(() => {
        if (live.role !== 'top' || live.locked || s.mode !== 'idle' || s.calm || !s.w) return;
        begin('r');
        s.t0 = performance.now();
        s.dur = 1150;
        s.mode = 'nudge';
        run();
      }, 1100);
    }
  };

  const handle = {
    /** Rips the sheet off by itself */
    tear(fast) {
      if (live.role !== 'top' || s.mode === 'finish' || s.mode === 'script' || s.mode === 'fall') return;
      if (s.calm || !s.w) {
        live.onTorn(idx);
        return;
      }
      if (s.t < 0.01) begin('r');
      s.track = [];
      s.t0 = performance.now() - (fast ? 0 : s.t * 560);
      s.dur = fast ? 170 : 560;
      s.mode = 'script';
      run();
    },
  };

  /* ---- pointer ---- */
  const local = (e) => {
    const r = wrap.getBoundingClientRect();
    // com o bloco ampliado (fit) o retângulo na tela é maior que o layout: volto para as medidas do layout
    const k = wrap.clientWidth ? r.width / wrap.clientWidth : 1;
    return [(e.clientX - r.left) / k, (e.clientY - r.top) / k];
  };
  const press = { id: -1, x: 0, y: 0, lx: 0, ly: 0, dragged: false };
  const onHover = (e) => {
    if (s.mode !== 'idle' || press.id !== -1 || e.pointerType === 'touch') return;
    s.hover = local(e)[0] > s.w / 2 ? 1 : -1;
    run();
  };
  const onLeave = () => {
    s.hover = 0;
    run();
  };
  // the sheet can be grabbed anywhere; a plain click still reaches the day under it
  const onDown = (e) => {
    const mode = s.mode;
    press.dragged = false;
    if (live.role !== 'top' || live.locked || mode === 'finish' || mode === 'script' || mode === 'fall' || e.button > 0) return;
    const [lx, ly] = local(e);
    press.id = e.pointerId;
    press.x = e.clientX;
    press.y = e.clientY;
    press.lx = lx;
    press.ly = ly;
    press.dragged = false;
  };
  const onMove = (e) => {
    const p = press;
    if (p.id !== e.pointerId) return;
    if (s.mode !== 'drag') {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6 || s.mode === 'finish' || s.mode === 'script' || s.mode === 'fall') return;
      try {
        wrap.setPointerCapture(e.pointerId);
      } catch {
        // scripted pointers cannot be captured; the drag still works
      }
      wrap.style.cursor = 'grabbing';
      p.dragged = true;
      s.gx = p.lx;
      s.gy = p.ly;
      s.track = [[performance.now(), p.lx, p.ly]];
      s.decided = false;
      s.hover = 0;
      s.tt = 0;
      s.mode = 'drag';
    }
    [s.px, s.py] = local(e);
    s.track.push([performance.now(), s.px, s.py]);
    if (s.track.length > 6) s.track.shift();
    run();
  };
  const onUp = (e) => {
    const p = press;
    if (p.id !== e.pointerId) return;
    p.id = -1;
    wrap.style.cursor = '';
    if (wrap.hasPointerCapture(e.pointerId)) wrap.releasePointerCapture(e.pointerId);
    if (s.mode !== 'drag') {
      // a plain click on a grab zone: hand it to the day underneath
      const target = e.target;
      if (e.type === 'pointerup' && target.classList.contains('toc-zone')) {
        const below = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n instanceof HTMLElement && n.dataset.tocDay && wrap.contains(n));
        if (below instanceof HTMLElement) below.click();
      }
      return;
    }
    const first = s.track[0];
    const lastSample = s.track[s.track.length - 1];
    const speed = first && lastSample && lastSample[0] > first[0] ? Math.hypot(lastSample[1] - first[1], lastSample[2] - first[2]) / (lastSample[0] - first[0]) : 0;
    const pulled = Math.hypot(s.px - s.gx, s.py - s.gy);
    const enough = s.decided && e.type === 'pointerup' && (pulled > Math.min(74, s.d1 + 34) || (speed > 0.7 && pulled > 34));
    s.mode = enough ? 'finish' : 'back';
    run();
  };
  const onClickCapture = (e) => {
    if (!press.dragged) return;
    press.dragged = false;
    e.preventDefault();
    e.stopPropagation();
  };
  wrap.addEventListener('pointerdown', onDown);
  wrap.addEventListener('pointermove', onMove);
  wrap.addEventListener('pointerup', onUp);
  wrap.addEventListener('pointercancel', onUp);
  wrap.addEventListener('click', onClickCapture, true);

  /* ---- as zonas de agarre (só existem na folha de cima, destravada) ---- */
  let zones = [];
  const zone = (css) => {
    const z = mk('div', { class: 'toc-zone', style: css });
    z.addEventListener('pointerenter', onHover);
    z.addEventListener('pointermove', onHover);
    z.addEventListener('pointerleave', onLeave);
    return z;
  };
  const syncZones = () => {
    const want = live.role === 'top' && !live.locked;
    if (want && !zones.length) {
      zones = [
        zone('left:0;right:0;bottom:0;height:62px'),
        zone(`left:0;width:30px;top:${TEAR_Y + 44}px;bottom:62px`),
        zone(`right:0;width:30px;top:${TEAR_Y + 44}px;bottom:62px`),
      ];
      wrap.append(...zones);
    } else if (!want && zones.length) {
      zones.forEach((z) => z.remove());
      zones = [];
    }
  };

  const paint = () => {
    wrap.style.zIndex = live.role === 'falling' ? 40 : live.role === 'top' ? 20 : 10;
    wrap.style.pointerEvents = live.role === 'top' ? '' : 'none';
    wrap.style.touchAction = 'pan-y';
    wrap.setAttribute('aria-hidden', String(live.role !== 'top'));
    syncZones();
  };
  paint();

  return {
    el: wrap,
    handle,
    mount,
    /** Chamado a cada renderização com o que pode mudar: role, locked, stubShape */
    update(next) {
      const changed = next.role !== live.role || next.locked !== live.locked;
      live.role = next.role;
      live.locked = next.locked;
      live.stubShape = next.stubShape;
      paint();
      if (changed) roleEffect();
    },
    destroy() {
      ro?.disconnect();
      window.clearTimeout(hintTimer);
      cancelAnimationFrame(s.raf);
      s.raf = 0;
      wrap.remove();
    },
  };
}

/* -------------------------------------------- note ----------------------------------------- */

let pinCounter = 0;

/** O alfinete (SVG), com ids de gradiente únicos para não colidir entre post-its */
function Pin() {
  const id = `tocpin${++pinCounter}`;
  const holder = mk('div');
  holder.innerHTML = `<svg class="toc-pin" viewBox="0 0 44 44" aria-hidden="true">
      <defs>
        <radialGradient id="${id}g" cx="36%" cy="30%" r="78%">
          <stop offset="0" stop-color="#fff" stop-opacity=".9" />
          <stop offset=".3" stop-color="#fff" stop-opacity="0" />
          <stop offset="1" stop-color="#000" stop-opacity=".4" />
        </radialGradient>
      </defs>
      <ellipse cx="26" cy="31.5" rx="10" ry="4.4" fill="#000" opacity=".22" />
      <path d="M21 23l5.4 8.2" stroke="#8d929b" stroke-width="2.2" stroke-linecap="round" />
      <circle cx="20" cy="17" r="10.6" fill="var(--toc-accent)" />
      <circle cx="20" cy="17" r="10.6" fill="url(#${id}g)" />
      <circle cx="20.6" cy="17.8" r="4.9" fill="#000" opacity=".16" />
      <circle cx="19.2" cy="16.2" r="4.5" fill="var(--toc-accent)" />
      <circle cx="19.2" cy="16.2" r="4.5" fill="url(#${id}g)" opacity=".85" />
    </svg>`;
  return holder.firstElementChild;
}

/**
 * Sticky — o post-it. Criado uma vez por dia com nota; `update` ajusta cor, texto, tamanho da letra e estados.
 * @param {{ onChange?: (text: string) => void, onSave?: () => void }} handlers  (só o dia aberto edita)
 */
function createSticky(tilt, handlers) {
  const textarea = mk('textarea', { 'aria-label': 'Nota', maxlength: NOTE_MAX, spellcheck: 'false' });
  const sticky = mk('div', { class: 'toc-sticky' }, mk('span', { class: 'toc-sticky-curl', 'aria-hidden': 'true' }), textarea, Pin());
  const slot = mk('div', { class: 'toc-slot', style: `--r:${tilt}deg` }, sticky);

  textarea.addEventListener('input', () => handlers.current.onChange?.(textarea.value));
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handlers.current.onSave?.();
    }
  });

  return {
    el: slot,
    textarea,
    update(note, { editable, fresh, leaving, placeholder }) {
      const [from, to] = NOTE_COLORS[note.color ?? 'yellow'] ?? NOTE_COLORS.yellow;
      const length = note.text.length;
      const size = length <= 16 ? 33 : length <= 38 ? 28 : length <= 62 ? 24 : 21;
      sticky.className = cn('toc-sticky', fresh && 'toc-fresh', leaving && 'toc-leaving');
      sticky.style.background = `linear-gradient(165deg, ${from}, ${to})`;
      if (textarea.value !== note.text) textarea.value = note.text;
      textarea.readOnly = !editable;
      textarea.tabIndex = editable ? 0 : -1;
      textarea.setAttribute('aria-hidden', String(!editable));
      textarea.placeholder = editable ? placeholder : '';
      textarea.style.fontSize = `${size}px`;
    },
  };
}

/**
 * Pilha de adesivos de um dia (modo `stickers`): até 3 post-its sobrepostos, o mais importante na frente com o
 * alfinete, mais "+N" quando há mais. Cada adesivo tem o mesmo visual do post-it original, só que somente leitura.
 */
const STACK_MAX = 3;
const STACK_POSE = [
  { x: 0, y: 0, r: 0 }, // frente
  { x: -15, y: -9, r: -6 },
  { x: 14, y: -13, r: 7 },
];

function createStickerStack(tilt, onOpen, onMore) {
  const slot = mk('div', { class: 'toc-slot toc-stack', style: `--r:${tilt}deg` });
  const count = mk('button', { type: 'button', class: 'toc-stack-count', title: 'Ver todas as demandas do dia' });
  count.addEventListener('click', (e) => {
    e.stopPropagation();
    onMore?.();
  });
  let sig = '';

  return {
    el: slot,
    update(items) {
      const shown = items.slice(0, STACK_MAX);
      const next = shown.map((it) => `${it.id}|${it.text}|${it.color}`).join('¦') + `#${items.length}`;
      if (next === sig) return;
      sig = next;
      slot.replaceChildren();
      // de trás para a frente
      for (let i = shown.length - 1; i >= 0; i--) {
        const it = shown[i];
        const pose = STACK_POSE[i];
        const [from, to] = NOTE_COLORS[it.color ?? 'yellow'] ?? NOTE_COLORS.yellow;
        const length = it.text.length;
        const size = length <= 16 ? 33 : length <= 38 ? 28 : length <= 62 ? 24 : 21;
        const sticky = mk(
          'div',
          { class: 'toc-sticky toc-sticky--item', style: `background:linear-gradient(165deg, ${from}, ${to});transform:translate(${pose.x}px,${pose.y}px) rotate(${pose.r}deg)` },
          mk('span', { class: 'toc-sticky-curl', 'aria-hidden': 'true' }),
          mk('div', { class: 'toc-stext', style: `font-size:${size}px` }, it.text),
          i === 0 ? Pin() : null,
        );
        sticky.addEventListener('click', () => onOpen?.(it.id));
        slot.append(sticky);
      }
      if (items.length > STACK_MAX) {
        count.textContent = `+${items.length - STACK_MAX}`;
        slot.append(count);
      }
    },
  };
}

/* ----------------------------------------- sheet face -------------------------------------- */

/**
 * SheetFace — o rosto de uma folha (mês): cabeçalho, marcadores de mês, grade de dias, zoom no dia e barra de notas.
 * `update(props)` recebe: year, month, weekStartsOn, names, todayKey, selectedKey, notes, interactive, zoomKey,
 * zoomOpen, draft, fresh, leaving, markers, dueCount e os callbacks (onDay, onJump, onDraft, onPin, onSave,
 * onCancel, onRemove, onDue).
 */
function createSheetFace(first) {
  const { year, month, weekStartsOn, names } = first;
  const cells = buildMonth(year, month, weekStartsOn);
  let P = first; // últimas props
  const handlers = { current: {} }; // callbacks do post-it aberto (mudam a cada update)

  const view = mk('div', { class: 'toc-view' });
  const layer = mk('div', { class: 'toc-layer', 'data-zoom': 'false', style: `padding-top:${TEAR_Y + 14}px` });
  const grid = mk('div', { class: 'toc-grid', role: 'grid', 'aria-label': `${cap(names.monthsLong[month])} ${year}` });

  /* cabeçalho */
  const head = mk(
    'div',
    { class: 'toc-soft toc-head' },
    mk('h3', { class: 'toc-title' }, `${cap(names.monthsLong[month])} `, mk('span', { class: 'toc-title-year' }, year)),
    mk('span', { class: 'toc-sheetno' }, `Folha ${pad2(month + 1)}/12`),
  );

  /* marcadores de mês */
  const ticks = mk('div', { class: 'toc-soft toc-ticks' });
  const tickButtons = names.monthsShort.map((label, i) => {
    const b = mk(
      'button',
      { type: 'button', class: 'toc-tick', 'aria-current': String(i === month), 'aria-label': `Ir para ${names.monthsLong[i]}` },
      mk('span', { class: 'toc-tick-long' }, limpar(label)),
      mk('span', { class: 'toc-tick-short' }, names.monthsNarrow[i]),
    );
    b.addEventListener('click', () => P.onJump(i));
    ticks.append(b);
    return b;
  });

  /* dias da semana */
  const weekdays = mk('div', { class: 'toc-soft toc-weekdays' });
  for (let i = 0; i < 7; i++) weekdays.append(mk('span', null, limpar(names.weekdaysShort[(i + weekStartsOn) % 7])));

  /* grade */
  const cellRefs = cells.map((cell) => {
    const node = mk('div', { class: 'toc-cell', role: 'gridcell' });
    const ref = { cell, node, hit: null, num: mk('span', { class: 'toc-num', 'aria-hidden': 'true' }, pad2(cell.day)), sticky: null, ghost: null, dots: null, dotsSig: '' };
    if (cell.inMonth) {
      ref.hit = mk('button', { type: 'button', class: 'toc-hit', 'data-toc-day': cell.key });
      ref.hit.addEventListener('click', () => P.onDay(cell.key));
      node.setAttribute('data-cell', cell.key);
      node.append(ref.hit);
    }
    node.append(ref.num);
    grid.append(node);
    return ref;
  });

  // keyboard: arrows move across days
  grid.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? 7 : e.key === 'ArrowUp' ? -7 : 0;
    const target = e.target;
    if (!step || !target.dataset?.tocDay) return;
    const days = Array.from(grid.querySelectorAll('[data-toc-day]'));
    const next = days[days.indexOf(target) + step];
    if (!next) return;
    e.preventDefault();
    next.focus();
  });

  const pull = mk('p', { class: 'toc-soft toc-pull' }, icon('caret-double-down', 'bold'), ' Puxe para destacar');
  const glass = mk('div', { class: 'toc-glass', 'aria-hidden': 'true' });
  glass.addEventListener('click', () => P.onSave());

  layer.append(head, ticks, weekdays, grid, pull, glass);

  /* camada de ferramentas (aparece com o zoom) */
  const dayLabel = mk('p', { class: 'toc-daylabel' });
  const bar = mk('div', { class: 'toc-bar' });
  const ui = mk(
    'div',
    { class: 'toc-ui', 'data-on': 'false' },
    mk('div', { class: 'toc-ui-row', style: `top:${TEAR_Y + 9}px` }, dayLabel),
    mk('div', { class: 'toc-ui-row toc-ui-row--bottom' }, bar),
  );
  view.append(layer, ui);

  /* a barra: dois conjuntos de botões (com nota em edição / sem nota) */
  let barMode = null; // "draft" | "empty"
  let swatches = [];
  let barButtons = [];
  let pinButton = null;
  let dueButton = null;
  const tool = (cls, label, content, onclick) => {
    const b = mk('button', { type: 'button', class: cls, 'aria-label': label, title: label }, content);
    b.addEventListener('click', onclick);
    barButtons.push(b);
    return b;
  };
  const buildBar = (mode) => {
    barMode = mode;
    swatches = [];
    barButtons = [];
    pinButton = null;
    dueButton = null;
    bar.replaceChildren();
    if (mode === 'draft') {
      const colors = mk('div', { class: 'toc-colors', role: 'group', 'aria-label': 'Cor da nota' });
      COLOR_NAMES.forEach((name) => {
        const sw = mk('button', { type: 'button', class: 'toc-swatch', 'aria-label': COLOR_LABELS[name], style: `background:linear-gradient(165deg, ${NOTE_COLORS[name][0]}, ${NOTE_COLORS[name][1]})` });
        sw.addEventListener('click', () => P.onDraft({ ...P.draft, color: name }));
        sw.dataset.color = name;
        swatches.push(sw);
        barButtons.push(sw);
        colors.append(sw);
      });
      bar.append(
        colors,
        mk('span', { class: 'toc-sep', 'aria-hidden': 'true' }),
        tool('toc-tool', 'Remover nota', icon('trash'), () => P.onRemove()),
        tool('toc-tool', 'Cancelar (Esc)', icon('x'), () => P.onCancel()),
        tool('toc-tool toc-primary', null, [icon('check', 'bold'), ' Salvar'], () => P.onSave()),
      );
    } else if (mode === 'stickers') {
      dueButton = tool('toc-tool toc-tool--due', null, [icon('list-checks'), mk('span')], () => P.onOpenDay?.(P.zoomKey));
      pinButton = tool('toc-tool toc-primary', null, [icon('plus', 'bold'), ' Nova demanda'], () => P.onNewItem?.(P.zoomKey));
      bar.append(tool('toc-tool toc-tool--text', null, 'Fechar', () => P.onCancel()), dueButton, pinButton);
    } else {
      pinButton = tool('toc-tool toc-primary', null, [icon('push-pin', 'fill'), ' Fixar nota'], () => P.onPin());
      dueButton = tool('toc-tool toc-tool--due', null, [icon('list-checks'), mk('span')], () => P.onOpenDay?.(P.zoomKey));
      // "Fechar" sem nota em edição só acontece sem nota nenhuma ou depois de "Remover nota": fechar confirma a remoção
      // (no original isto chamava onCancel, que devolvia a nota apagada; como aqui as notas são gravadas de verdade,
      // quem apaga e fecha espera que a nota tenha ido embora). Esc continua cancelando.
      bar.append(tool('toc-tool toc-tool--text', null, 'Fechar', () => P.onSave()), dueButton, pinButton);
    }
  };

  /* ---- o que depende do tamanho da grade: post-its proporcionais à célula ---- */
  const measureNotes = () => {
    const cw = grid.clientWidth / 7;
    const ch = grid.clientHeight / 6;
    layer.style.setProperty('--toc-ns', String((Math.min(cw, ch) * 0.66) / 160));
    // while a day is open its note sits in the lower right of the enlarged cell
    const open = Math.min(ch * 0.8, cw * 0.62);
    layer.style.setProperty('--toc-nsa', String(open / 160));
    layer.style.setProperty('--toc-ax', `${((cw - open) / 2 - cw * 0.05).toFixed(1)}px`);
    layer.style.setProperty('--toc-ay', `${((ch - open) / 2 - ch * 0.07).toFixed(1)}px`);
    layer.style.setProperty('--toc-nx', `${(cw * 0.29).toFixed(1)}px`);
    layer.style.setProperty('--toc-ny', `${(ch * 0.27).toFixed(1)}px`);
    layer.style.setProperty('--toc-ox', `${(cw * 0.08).toFixed(1)}px`);
    layer.style.setProperty('--toc-oy', `${(ch * 0.09).toFixed(1)}px`);
  };
  let roGrid = null;
  let roView = null;

  /* ---- zoom: bring the chosen day to the middle of the sheet ---- */
  let zt = null; // { x, y, l, k }
  const applyZoomTransform = () => {
    layer.style.transform = zt ? `translate(${zt.x.toFixed(2)}px,${zt.y.toFixed(2)}px) scale(${zt.l.toFixed(4)})` : 'none';
    layer.style.setProperty('--toc-k', zt ? zt.k.toFixed(4) : '1');
    layer.style.setProperty('--toc-gb', `${zt ? (7 / zt.l).toFixed(2) : 3}px`);
  };
  const measureZoom = () => {
    const cell = layer.querySelector(`[data-cell="${P.zoomKey}"]`);
    if (!cell) return;
    let x = 0;
    let y = 0;
    let el = cell;
    while (el && el !== layer) {
      x += el.offsetLeft;
      y += el.offsetTop;
      el = el.offsetParent;
    }
    const top = TEAR_Y + 46;
    const room = view.clientHeight - top - 76;
    const s = Math.min((view.clientWidth * 0.82) / cell.offsetWidth, room / cell.offsetHeight);
    // the sheet moves in a little, the day itself grows the rest of the way on top of the frosted sheet
    const near = Math.min(1.8, s);
    zt = { l: near, k: s / near, x: view.clientWidth / 2 - near * (x + cell.offsetWidth / 2), y: top + room / 2 - near * (y + cell.offsetHeight / 2) };
    applyZoomTransform();
  };

  /* ---- foco: segue o fluxo (botão de fixar primeiro, depois a nota) ---- */
  let focusTimer = 0;
  let focusSig = '';

  let zoomSig = '';

  const update = (next) => {
    P = next;
    const { todayKey, selectedKey, notes, interactive, zoomKey, zoomOpen, draft, fresh, leaving, markers, dueCount } = P;
    const stickerMode = !!P.stickers;
    const editing = !!zoomKey && zoomOpen;

    layer.setAttribute('data-zoom', String(editing));

    ticks.querySelectorAll('button').forEach((b) => {
      b.disabled = !interactive;
      b.tabIndex = interactive ? 0 : -1;
    });

    cellRefs.forEach((ref) => {
      const { cell, node, hit } = ref;
      const active = cell.inMonth && cell.key === zoomKey;
      const items = stickerMode && cell.inMonth ? P.stickers(cell.key) : null;
      const drafting = stickerMode && active && !!draft; // post-it novo aberto neste dia
      const note = stickerMode ? (drafting ? draft : items?.length ? { text: items.map((i) => i.text).join(', ') } : undefined) : cell.inMonth ? (active ? draft : notes[cell.key]) : undefined;
      const tilt = ((cell.day * 37) % 9) - 4;
      const due = !stickerMode && cell.inMonth && markers ? markers(cell.key) : [];

      node.setAttribute('data-out', String(!cell.inMonth));
      node.setAttribute('data-weekend', String(cell.weekday === 0 || cell.weekday === 6));
      node.setAttribute('data-today', String(cell.inMonth && cell.key === todayKey));
      node.setAttribute('data-selected', String(cell.inMonth && cell.key === selectedKey));
      node.setAttribute('data-note', String(!!note));
      node.setAttribute('data-active', String(active));

      if (hit) {
        hit.disabled = !interactive;
        hit.tabIndex = interactive ? (cell.key === selectedKey ? 0 : -1) : -1;
        const total = stickerMode ? items?.length || 0 : due.length;
        const demandas = total ? `. ${total} ${total === 1 ? 'demanda vence' : 'demandas vencem'}` : '';
        const nota = !stickerMode && note ? `. Nota: ${note.text || 'vazia'}` : '';
        hit.setAttribute('aria-label', `${names.weekdaysLong[cell.weekday]}, ${cell.day} de ${names.monthsLong[month]}${nota}${demandas}`);
      }

      /* extra do app: bolinhas das demandas que vencem no dia */
      // são muitas demandas por dia: um número (quantas) e uma barrinha com a proporção de cada status
      // (cresce com qualquer quantidade, ao contrário de uma bolinha por demanda)
      const mix = new Map();
      due.forEach((c) => mix.set(c, (mix.get(c) || 0) + 1));
      const sig = [...mix].join('|');
      if (sig !== ref.dotsSig) {
        ref.dotsSig = sig;
        ref.dots?.remove();
        ref.dots = null;
        if (due.length) {
          ref.dots = mk(
            'span',
            { class: 'toc-dots', 'aria-hidden': 'true' },
            mk('b', null, due.length),
            mk('span', { class: 'toc-mix' }, [...mix].map(([c, n]) => mk('i', { style: `--c:${c};flex:${n} 1 0` }))),
          );
          node.append(ref.dots);
        }
      }

      /* modo adesivos: pilha de demandas do dia (somente leitura) */
      if (stickerMode && !drafting) {
        const list = items || []; // dias de fora do mês não têm adesivos
        if (ref.sticky) { // sobrou um rascunho de antes
          ref.sticky.el.remove();
          ref.sticky = null;
        }
        if (list.length) {
          if (!ref.stack) {
            ref.stack = createStickerStack(tilt, (id) => P.onOpenSticker?.(id), () => P.onOpenDay?.(cell.key));
            node.append(ref.stack.el);
          }
          ref.stack.update(list);
        } else if (ref.stack) {
          ref.stack.el.remove();
          ref.stack = null;
        }
        // dia aberto sem nada vencendo: o convite do original ("Fixar nota") vira "Nova demanda"
        if (active && !list.length) {
          if (!ref.ghost) {
            const ghost = mk('button', { type: 'button', class: 'toc-ghost' }, icon('push-pin', 'fill', 'font-size:34px;color:var(--toc-accent)'), 'Nova demanda');
            ghost.addEventListener('click', () => P.onNewItem?.(cell.key));
            ref.ghost = mk('div', { class: 'toc-slot' }, ghost);
            ref.ghostButton = ghost;
            node.append(ref.ghost);
          }
          ref.ghostButton.tabIndex = editing ? 0 : -1;
        } else if (ref.ghost) {
          ref.ghost.remove();
          ref.ghost = null;
        }
        return;
      }
      if (drafting) {
        // o rascunho cobre o monte de adesivos e o convite
        if (ref.stack) { ref.stack.el.remove(); ref.stack = null; }
        if (ref.ghost) { ref.ghost.remove(); ref.ghost = null; }
      }

      /* post-it */
      if (note) {
        if (!ref.sticky) {
          ref.sticky = createSticky(tilt, handlers);
          node.append(ref.sticky.el);
        }
        ref.sticky.update(note, { editable: active && editing && !(stickerMode), fresh: active && fresh, leaving: active && leaving, placeholder: stickerMode ? 'Descreva a demanda…' : 'Escreva uma nota…' });
        if (active) ref.sticky.textarea.dataset.active = '1';
        else delete ref.sticky.textarea.dataset.active;
      } else if (ref.sticky) {
        ref.sticky.el.remove();
        ref.sticky = null;
      }

      /* "Fixar uma nota" (o dia aberto ainda sem nota) */
      if (active && !note) {
        if (!ref.ghost) {
          const ghost = mk('button', { type: 'button', class: 'toc-ghost' }, icon('push-pin', 'fill', 'font-size:34px;color:var(--toc-accent)'), 'Fixar nota');
          ghost.addEventListener('click', () => P.onPin());
          ref.ghost = mk('div', { class: 'toc-slot' }, ghost);
          ref.ghostButton = ghost;
          node.append(ref.ghost);
        }
        ref.ghostButton.tabIndex = editing ? 0 : -1;
      } else if (ref.ghost) {
        ref.ghost.remove();
        ref.ghost = null;
      }
    });

    /* quem recebe os eventos do post-it aberto */
    handlers.current = {
      onChange: (text) => P.draft && P.onDraft({ ...P.draft, text }),
      onSave: () => P.onSave(),
    };
    // o post-it de um dia que não é o aberto não edita (o textarea fica readOnly, então nada dispara)

    /* zoom (useLayoutEffect do original: refaz quando muda o dia aberto ou o estado) */
    const nextZoomSig = `${zoomKey}|${zoomOpen}`;
    if (nextZoomSig !== zoomSig) {
      zoomSig = nextZoomSig;
      if (!zoomKey || !zoomOpen) {
        zt = null;
        applyZoomTransform();
        roView?.disconnect();
        roView = null;
      } else {
        measureZoom();
        roView?.disconnect();
        roView = new ResizeObserver(measureZoom);
        roView.observe(view);
      }
    }

    /* camada de ferramentas */
    const zoomDay = zoomKey ? dayOfKey(zoomKey) : 0;
    const zoomWeekday = zoomKey ? new Date(year, month, zoomDay).getDay() : 0;
    ui.setAttribute('data-on', String(editing));
    if (zoomKey) {
      ui.setAttribute('role', 'dialog');
      ui.setAttribute('aria-label', 'Nota deste dia');
    } else {
      ui.removeAttribute('role');
      ui.removeAttribute('aria-label');
    }
    dayLabel.textContent = zoomKey ? `${cap(names.weekdaysLong[zoomWeekday])}, ${zoomDay} de ${names.monthsLong[month]}` : '';

    const mode = stickerMode ? 'stickers' : draft ? 'draft' : 'empty';
    if (mode !== barMode) buildBar(mode);
    swatches.forEach((sw) => sw.setAttribute('aria-pressed', String((draft?.color ?? 'yellow') === sw.dataset.color)));
    barButtons.forEach((b) => {
      b.tabIndex = editing ? 0 : -1;
    });
    if (dueButton) {
      const total = zoomKey ? (stickerMode ? P.stickers(zoomKey).length : dueCount ? dueCount(zoomKey) : 0) : 0;
      dueButton.style.display = total ? '' : 'none';
      dueButton.lastChild.textContent = stickerMode ? ` Ver ${total} ${total === 1 ? 'demanda' : 'demandas'}` : `${total} ${total === 1 ? 'demanda' : 'demandas'}`;
    }

    /* foco */
    const hasDraft = !!draft;
    const nextFocusSig = `${zoomKey}|${zoomOpen}|${hasDraft}|${fresh}`;
    if (nextFocusSig !== focusSig) {
      focusSig = nextFocusSig;
      window.clearTimeout(focusTimer);
      if (zoomKey && zoomOpen) {
        focusTimer = window.setTimeout(
          () => {
            if (hasDraft) layer.querySelector('textarea[data-active="1"]')?.focus({ preventScroll: true });
            else pinButton?.focus({ preventScroll: true });
          },
          hasDraft && fresh ? 560 : 640,
        );
      }
    }
  };

  const mount = () => {
    measureNotes();
    roGrid = new ResizeObserver(measureNotes);
    roGrid.observe(grid);
  };

  update(first);
  applyZoomTransform();

  return {
    el: view,
    update,
    mount,
    destroy() {
      roGrid?.disconnect();
      roView?.disconnect();
      window.clearTimeout(focusTimer);
    },
  };
}

/* ------------------------------------------ component -------------------------------------- */

const STUB_SHAPES = [
  'polygon(0 0,100% 0,100% 62%,96% 38%,91% 78%,86% 44%,80% 92%,74% 50%,69% 70%,63% 36%,57% 88%,50% 46%,44% 76%,38% 40%,31% 96%,25% 52%,19% 72%,12% 38%,6% 84%,0 48%)',
  'polygon(4% 0,100% 0,100% 44%,93% 86%,88% 40%,81% 66%,75% 34%,68% 94%,61% 48%,55% 72%,47% 38%,40% 90%,33% 46%,27% 70%,20% 36%,13% 82%,8% 44%,4% 66%)',
  'polygon(0 0,93% 0,93% 58%,87% 36%,82% 82%,76% 46%,70% 68%,64% 34%,58% 92%,52% 44%,45% 74%,39% 38%,32% 86%,26% 48%,20% 70%,14% 36%,7% 88%,0 52%)',
];

/**
 * TearOffCalendar — monta o calendário dentro de `host`.
 * @param {HTMLElement} host
 * @param {TearOffCalendarProps} initialProps
 * @returns {{ update: (patch: Partial<TearOffCalendarProps>) => void, destroy: () => void, root: HTMLElement }}
 */
export function createTearOffCalendar(host, initialProps = {}) {
  let props = { accent: '#ff3d4a', locale: 'en-US', weekStartsOn: 0, fontFamily: FONT, noteFontFamily: NOTE_FONT, loadNoteFont: true, ...initialProps };
  const now = props.today ?? new Date();
  const base = (() => {
    const d = props.defaultMonth ?? now;
    return new Date(d.getFullYear(), d.getMonth(), 1);
  })();
  const todayKey = keyOfDate(now);
  let names = makeNames(props.locale);
  let namesLocale = props.locale;

  /* ----- state (o que eram os useState) ----- */
  const S = {
    index: 0,
    fallers: [],
    torn: 0,
    entering: null,
    picked: todayKey,
    innerNotes: props.defaultNotes ?? {},
    zoomKey: null,
    zoomOpen: false,
    draft: null,
    fresh: false,
    leaving: false,
  };
  const queue = { n: 0 };
  const timers = [];
  const later = (fn, ms) => {
    const id = window.setTimeout(fn, ms);
    timers.push(id);
    return id;
  };
  const getNotes = () => props.notes ?? S.innerNotes;

  /* ----- DOM ----- */
  const scaler = mk('div', { class: 'toc-scaler' });
  const root = mk('div', { class: cn('toc-root', props.className) });
  const aside = mk('aside', { class: 'toc-aside' });
  const padWrap = mk('div', { class: 'toc-padwrap' });
  const pad = mk('div', { class: 'toc-pad' });
  root.append(mk('div', { class: 'toc-body' }, aside, padWrap));
  padWrap.append(pad);
  scaler.append(root);
  host.append(scaler);

  const paintRoot = () => {
    root.style.cssText = `font-family:${props.fontFamily};--toc-accent:${props.accent};--toc-note-font:${props.noteFontFamily};${props.style || ''}`;
    applyFit();
    aside.style.background = `linear-gradient(162deg, color-mix(in srgb, ${props.accent} 86%, #fff) 0%, ${props.accent} 44%, color-mix(in srgb, ${props.accent} 76%, #000) 100%)`;
    aside.style.boxShadow = 'inset 0 1px 0 rgba(255,255,255,.28), inset 0 0 0 1px rgba(255,255,255,.08)';
    binding.style.background = `linear-gradient(180deg, color-mix(in srgb, ${props.accent} 84%, #fff), ${props.accent} 55%, color-mix(in srgb, ${props.accent} 80%, #000))`;
  };

  /* handwriting font */
  if (props.loadNoteFont && !document.getElementById('toc-note-font')) {
    const link = document.createElement('link');
    link.id = 'toc-note-font';
    link.rel = 'stylesheet';
    link.href = NOTE_FONT_URL;
    document.head.appendChild(link);
  }

  /* ----- painel lateral ----- */
  const sideMonth = mk('span');
  const todayBtn = mk('button', { type: 'button', class: 'toc-side-btn toc-today-btn' }, 'Hoje');
  const sideTop = mk('div', { class: 'toc-aside-top' }, sideMonth);
  const bigHost = mk('div');
  const weekdayEl = mk('p', { class: 'toc-weekday' });
  const subEl = mk('p', { class: 'toc-aside-sub' });
  const dueEl = mk('button', { type: 'button', class: 'toc-side-btn toc-due', 'data-on': 'false' });
  const dayInfo = mk('div', { class: 'toc-aside-info' }, weekdayEl, subEl);
  const pinnedList = mk('div');
  const pinnedTitle = mk('p', { class: 'toc-pinned-title' }, 'Notas fixadas');
  const pinnedBlock = mk('div', { class: 'toc-pinned' }, pinnedTitle, pinnedList);
  const pinCta = mk('button', { type: 'button', class: 'toc-side-btn toc-pin-cta' });
  aside.append(
    mk('span', { class: 'toc-aside-glow', 'aria-hidden': 'true', style: 'background:radial-gradient(closest-side, rgba(255,255,255,.3), rgba(255,255,255,0))' }),
    sideTop,
    mk('div', { class: 'toc-aside-day' }, bigHost, dayInfo),
    mk('div', { style: 'position:relative;display:flex;flex-direction:column;align-items:center' }, dueEl),
    pinnedBlock,
    pinCta,
  );
  /* a bolinha de demandas fica logo abaixo do dia (no desktop) */
  dueEl.addEventListener('click', () => props.onOpenDay?.(selectedKey()));
  todayBtn.addEventListener('click', () => goToday());
  pinCta.addEventListener('click', () => (props.onNewItem?.(selectedKey())));

  /* ----- pad (o bloco) ----- */
  for (const i of [4, 3, 2, 1]) {
    pad.append(mk('span', { class: 'toc-under', 'aria-hidden': 'true', style: `transform:translate(${i * 1.9}px, ${i * 3}px) rotate(${i % 2 ? 0.22 : -0.16}deg);${i === 4 ? 'box-shadow:0 14px 22px -12px rgba(0,0,0,.4)' : ''}` }));
  }
  const stubsHost = mk('div', { class: 'toc-stubs', 'aria-hidden': 'true', style: `top:${STRIP - 2}px;height:${STUB_H}px` });
  const prevBtn = mk('button', { type: 'button', class: 'toc-strip-btn', 'aria-label': 'Devolver a última folha', title: 'Devolver a última folha' }, icon('caret-left', 'bold'));
  const nextBtn = mk('button', { type: 'button', class: 'toc-strip-btn', 'aria-label': 'Destacar este mês', title: 'Destacar este mês' }, icon('caret-right', 'bold'));
  const binding = mk(
    'div',
    { class: 'toc-binding', style: `height:${STRIP}px;box-shadow:inset 0 1px 0 rgba(255,255,255,.4), 0 2px 4px rgba(0,0,0,.22)` },
    prevBtn,
    mk('span', { class: 'toc-holes', 'aria-hidden': 'true' }, mk('span', { class: 'toc-hole' }), mk('span', { class: 'toc-hole' })),
    nextBtn,
  );
  pad.append(stubsHost, binding);
  prevBtn.addEventListener('click', () => putBack());
  nextBtn.addEventListener('click', () => tearOff());
  paintRoot();

  /* ----- extra do app: ampliar o bloco até preencher a área disponível (props.fit) -----
     Largura natural do original: 880px. Se sobra espaço na tela, o bloco inteiro é ESCALADO (transform), como uma
     foto maior do mesmo calendário: letras, espaçamentos e animações crescem juntos. Nunca diminui (abaixo disso
     o layout responsivo do original assume) e respeita props.maxScale. */
  let fitObserver = null;
  function applyFit() {
    if (!props.fit) {
      scaler.style.cssText = '';
      root.style.transform = '';
      root.style.width = '';
      return;
    }
    const cs = getComputedStyle(host);
    const availW = host.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const availH = host.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (availW <= 0 || availH <= 0) return;
    // volta ao tamanho natural para medir
    root.style.transform = '';
    root.style.removeProperty('--toc-pad-h');
    root.removeAttribute('data-fill');
    root.style.width = `${Math.min(880, availW)}px`;
    if (availW < 760) {
      // celular: layout empilhado do original, sem ampliar
      scaler.style.cssText = `position:relative;width:${root.offsetWidth}px;height:${root.offsetHeight}px;flex:none`;
      return;
    }
    // telas largas: PREENCHE a área (largura e altura). O bloco é ampliado pela largura (letras e animações
    // crescem juntas) e a altura da folha estica para ocupar o que sobra, como a grade do calendário antigo.
    const minPad = pad.offsetHeight;
    const chrome = root.offsetHeight - minPad;
    const maxK = props.maxScale ?? 2;
    let k = Math.max(1, Math.min(maxK, availW / 880));
    k = Math.min(k, Math.max(1, availH / (chrome + minPad))); // sem altura para a folha mínima: amplia menos
    const padH = Math.max(minPad, availH / k - chrome);
    root.setAttribute('data-fill', '');
    root.style.setProperty('--toc-pad-h', `${padH.toFixed(1)}px`);
    root.style.width = `${(availW / k).toFixed(1)}px`;
    root.style.transformOrigin = '0 0';
    root.style.transform = k === 1 ? '' : `scale(${k.toFixed(4)})`;
    scaler.style.cssText = `position:relative;width:${availW}px;height:${((chrome + padH) * k).toFixed(1)}px;flex:none`;
  }
  if (props.fit) {
    fitObserver = new ResizeObserver(() => applyFit());
    fitObserver.observe(host);
  }

  /* ----- derived ----- */
  const viewDate = () => new Date(base.getFullYear(), base.getMonth() + S.index, 1);
  const monthPrefixOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-`;
  function selectedKey() {
    const v = viewDate();
    const prefix = monthPrefixOf(v);
    return S.picked.startsWith(prefix) ? S.picked : todayKey.startsWith(prefix) ? todayKey : keyOf(v.getFullYear(), v.getMonth(), 1);
  }

  /* ----- tearing and putting back ----- */
  const layers = new Map(); // idx → { layer, main, loose }
  const handleTorn = (idx) => {
    if (S.index !== idx) return;
    S.index = idx + 1;
    if (!S.fallers.includes(idx)) S.fallers = [...S.fallers, idx];
    S.torn += 1;
    S.entering = null;
    props.onTear?.(new Date(base.getFullYear(), base.getMonth() + idx, 1));
    render();
  };
  const handleFallen = (idx) => {
    S.fallers = S.fallers.filter((i) => i !== idx);
    render();
  };

  function tearOff(fast) {
    if (S.zoomKey) return;
    layers.get(S.index)?.layer.handle.tear(fast);
  }
  function putBack() {
    if (S.zoomKey) return;
    const target = S.index - 1;
    S.index = target;
    S.entering = target;
    S.fallers = S.fallers.filter((i) => i !== target);
    S.torn = Math.max(0, S.torn - 1);
    render();
  }

  // several months in a row (month ticks, "Today")
  let queueTimer = 0;
  let lastQueueIndex = null;
  const queueEffect = () => {
    if (lastQueueIndex === S.index) return;
    lastQueueIndex = S.index;
    window.clearTimeout(queueTimer);
    if (!queue.n) return;
    queueTimer = window.setTimeout(() => {
      if (queue.n > 0) {
        queue.n -= 1;
        tearOff(true);
      } else if (queue.n < 0) {
        queue.n += 1;
        putBack();
      }
    }, 95);
  };

  const travel = (delta) => {
    if (!delta || S.zoomKey || queue.n) return;
    if (Math.abs(delta) > 14) {
      S.index += delta;
      S.torn = Math.max(0, S.torn + delta);
      render();
      return;
    }
    if (delta > 0) {
      queue.n = delta - 1;
      tearOff(delta > 1);
    } else {
      queue.n = delta + 1;
      putBack();
    }
  };
  const jumpToMonth = (month) => {
    const current = viewDate();
    travel(month - current.getMonth());
  };
  function goToday() {
    S.picked = todayKey;
    const v = viewDate();
    // (o React fazia setPicked + travel no mesmo ciclo; aqui o render vem junto)
    travel((now.getFullYear() - v.getFullYear()) * 12 + (now.getMonth() - v.getMonth()));
    render();
  }

  /* ----- notes ----- */
  function openDay(key, pin) {
    if (S.zoomKey || queue.n) return;
    const existing = getNotes()[key];
    S.picked = key;
    S.zoomKey = key;
    S.zoomOpen = true;
    S.leaving = false;
    // modo adesivos: não há nota escrita à mão (os adesivos são as demandas do dia), então nunca há rascunho
    // modo adesivos: os post-its são as demandas (nada para editar); o rascunho só existe em `showCreated`
    S.draft = props.stickers ? null : existing ? { ...existing } : pin ? { text: '', color: 'yellow' } : null;
    S.fresh = props.stickers ? false : !existing && !!pin;
    render();
  }
  const onDay = (key) => openDay(key);

  const closeZoom = (save) => {
    const { zoomKey: key, zoomOpen: open, draft: current } = S;
    const all = getNotes();
    if (!key || !open) return;
    if (props.stickers) {
      // modo adesivos: nada a salvar; fecha o zoom (o post-it "escrito sozinho", se houver, assenta na célula)
      S.zoomOpen = false;
      S.fresh = false;
      S.leaving = false;
      render();
      later(() => {
        S.zoomKey = null;
        S.draft = null;
        render();
        root.querySelector(`[data-toc-day="${key}"]`)?.focus({ preventScroll: true });
      }, 740);
      return;
    }
    if (save) {
      const next = { ...all };
      if (current) next[key] = { text: current.text.trim(), color: current.color ?? 'yellow' };
      else delete next[key];
      const changed = JSON.stringify(next[key] ?? null) !== JSON.stringify(all[key] ?? null);
      if (changed) {
        if (props.notes === undefined) S.innerNotes = next;
        props.onNotesChange?.(next);
      }
      if (current) S.draft = next[key];
    } else {
      S.draft = all[key] ? { ...all[key] } : null;
    }
    S.zoomOpen = false;
    S.fresh = false;
    S.leaving = false;
    render();
    later(() => {
      S.zoomKey = null;
      S.draft = null;
      render();
      root.querySelector(`[data-toc-day="${key}"]`)?.focus({ preventScroll: true });
    }, 740);
  };
  /* modo adesivos: a demanda acabou de ser criada pelo painel do app. O dia abre (se ainda não estava), o post-it
     cai com o alfinete e o título é ESCRITO SOZINHO nele; depois o dia fecha e o adesivo assenta na célula. */
  let typingToken = 0;
  function showCreated(key, text) {
    if (!props.stickers || !text || queue.n) return;
    if (!key.startsWith(monthPrefixOf(viewDate()))) return; // outro mês: o adesivo aparece quando a pessoa chegar lá
    if (S.zoomKey && S.zoomKey !== key) return;
    const token = ++typingToken;
    const wasOpen = S.zoomKey === key && S.zoomOpen;
    S.picked = key;
    S.zoomKey = key;
    S.zoomOpen = true;
    S.leaving = false;
    S.draft = { text: '', color: 'yellow' };
    S.fresh = true;
    render();
    const chars = [...text];
    let i = 0;
    const alive = () => token === typingToken && S.zoomOpen && S.zoomKey === key;
    const step = () => {
      if (!alive()) return;
      i += 1;
      S.draft = { ...S.draft, text: chars.slice(0, i).join('') };
      render();
      if (i < chars.length) later(step, 34 + Math.random() * 34);
      else later(() => alive() && closeZoom(false), 1400);
    };
    later(step, wasOpen ? 650 : 950);
  }

  const onSave = () => closeZoom(true);
  const onCancel = () => closeZoom(false);
  const onPin = () => {
    if (!S.zoomOpen || S.draft || props.stickers) return;
    S.draft = { text: '', color: 'yellow' };
    S.fresh = true;
    render();
  };
  const onRemove = () => {
    if (!S.draft) return;
    S.leaving = true;
    S.fresh = false;
    render();
    later(() => {
      S.draft = null;
      S.leaving = false;
      render();
    }, 300);
  };
  const onDraft = (note) => {
    S.draft = note;
    render();
  };

  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.zoomKey && S.zoomOpen) {
      e.preventDefault();
      closeZoom(false);
    }
  });

  /* ----- render (o "re-render" do React: atualiza no lugar o que mudou) ----- */
  let rendering = false;
  let dirty = false;
  let lastMonthIndex = 0; // para o onMonthChange (não dispara na primeira vez)
  let sideDayKey = null;
  let pinnedSig = null;

  const faceProps = (m, role, isTop, loose) => ({
    year: m.getFullYear(),
    month: m.getMonth(),
    weekStartsOn: props.weekStartsOn,
    names,
    todayKey,
    selectedKey: isTop ? selectedKey() : '',
    notes: getNotes(),
    interactive: loose ? false : isTop && !S.zoomKey,
    zoomKey: !loose && isTop ? S.zoomKey : null,
    zoomOpen: !loose && isTop && S.zoomOpen,
    draft: !loose && isTop ? S.draft : null,
    fresh: !loose && isTop && S.fresh,
    leaving: !loose && isTop && S.leaving,
    markers: props.markers,
    stickers: props.stickers,
    onOpenSticker: props.onOpenSticker,
    onNewItem: props.onNewItem,
    dueCount: props.markers ? (key) => props.markers(key).length : null,
    onDay,
    onJump: jumpToMonth,
    onDraft,
    onPin,
    onSave,
    onCancel,
    onRemove,
    onOpenDay: props.onOpenDay,
  });

  const paintSide = () => {
    const v = viewDate();
    const vy = v.getFullYear();
    const vm = v.getMonth();
    const sel = selectedKey();
    const selDay = dayOfKey(sel);
    const selWeekday = new Date(vy, vm, selDay).getDay();
    const notes = getNotes();
    const prefix = monthPrefixOf(v);
    const onTodayView = todayKey.startsWith(prefix);

    sideMonth.textContent = `${limpar(names.monthsShort[vm])} ${vy}`;
    if (!onTodayView && !todayBtn.isConnected) sideTop.append(todayBtn);
    if (onTodayView && todayBtn.isConnected) todayBtn.remove();

    // key={selectedKey}: o número grande é recriado quando o dia muda, para rolar de novo
    if (sideDayKey !== sel) {
      sideDayKey = sel;
      bigHost.replaceChildren(mk('div', { class: 'toc-big' }, selDay));
    }
    weekdayEl.textContent = names.weekdaysLong[selWeekday];
    const monthNotes = Object.keys(notes)
      .filter((key) => key.startsWith(prefix))
      .sort()
      .map((key) => ({ key, day: dayOfKey(key), note: notes[key] }));
    const stickerMode = !!props.stickers;
    const dayItems = stickerMode ? props.stickers(sel) : [];
    const demandas = (n) => `${n} ${n === 1 ? 'demanda' : 'demandas'}`;
    subEl.textContent = stickerMode
      ? `${onTodayView && sel === todayKey ? 'Hoje' : names.monthsLong[vm]} · ${demandas(dayItems.length)}`
      : `${onTodayView && sel === todayKey ? 'Hoje' : names.monthsLong[vm]} · ${monthNotes.length} ${monthNotes.length === 1 ? 'fixada' : 'fixadas'}`;

    // extra do app (sem adesivos): demandas que vencem no dia escolhido
    const total = !stickerMode && props.markers ? props.markers(sel).length : 0;
    dueEl.setAttribute('data-on', String(total > 0));
    dueEl.replaceChildren(icon('list-checks'), `${total} ${total === 1 ? 'demanda vence' : 'demandas vencem'} neste dia`);

    // painel "Demandas" (modo adesivos): as demandas do dia escolhido, logo abaixo do dia
    const sig = stickerMode ? `S|${sel}|${JSON.stringify(dayItems)}` : `${vm}|${vy}|${JSON.stringify(monthNotes)}`;
    if (sig !== pinnedSig) {
      pinnedSig = sig;
      pinnedTitle.textContent = stickerMode ? `Demandas · ${dayItems.length}` : 'Notas fixadas';
      if (stickerMode) {
        if (dayItems.length) {
          const ul = mk('ul', { class: 'toc-pinned-list toc-pinned-scroll' });
          dayItems.forEach((it) => {
            const b = mk(
              'button',
              { type: 'button', class: 'toc-side-btn toc-pinned-item', title: it.text },
              mk('span', { class: 'toc-pinned-dot', style: `background:${NOTE_COLORS[it.color ?? 'yellow'][1]};box-shadow:0 1px 2px rgba(0,0,0,.25)` }),
              mk('span', { class: 'toc-pinned-text toc-pinned-text--item' }, it.text),
            );
            b.addEventListener('click', () => props.onOpenSticker?.(it.id));
            ul.append(mk('li', null, b));
          });
          pinnedList.replaceChildren(ul);
        } else {
          pinnedList.replaceChildren(mk('p', { class: 'toc-pinned-none' }, 'Nenhuma demanda vence neste dia.'));
        }
      } else if (monthNotes.length) {
        const ul = mk('ul', { class: 'toc-pinned-list' });
        monthNotes.slice(0, 3).forEach(({ key, day, note }) => {
          const b = mk(
            'button',
            { type: 'button', class: 'toc-side-btn toc-pinned-item' },
            mk('span', { class: 'toc-pinned-dot', style: `background:${NOTE_COLORS[note.color ?? 'yellow'][1]};box-shadow:0 1px 2px rgba(0,0,0,.25)` }),
            mk('span', { class: 'toc-pinned-day' }, pad2(day)),
            mk('span', { class: 'toc-pinned-text' }, note.text || 'Nota vazia'),
          );
          b.addEventListener('click', () => openDay(key));
          ul.append(mk('li', null, b));
        });
        if (monthNotes.length > 3) ul.append(mk('li', { class: 'toc-pinned-more' }, `+${monthNotes.length - 3} mais`));
        pinnedList.replaceChildren(ul);
      } else {
        pinnedList.replaceChildren(mk('p', { class: 'toc-pinned-none' }, `Nada fixado em ${names.monthsLong[vm]} ainda.`));
      }
    }

    pinCta.replaceChildren(
      stickerMode ? `Nova demanda no dia ${selDay}` : `${notes[sel] ? 'Editar a nota' : 'Fixar uma nota'} do dia ${selDay}`,
      mk('span', { class: 'toc-pin-cta-plus' }, icon('plus', 'bold')),
    );
  };

  const paint = () => {
    if (props.locale !== namesLocale) {
      names = makeNames(props.locale);
      namesLocale = props.locale;
    }
    const v = viewDate();

    /* onMonthChange (efeito do original) */
    if (lastMonthIndex !== S.index) {
      lastMonthIndex = S.index;
      props.onMonthChange?.(new Date(base.getFullYear(), base.getMonth() + S.index, 1));
    }

    paintSide();

    /* as folhas: index (em cima), index+1 (embaixo) e as que ainda estão caindo */
    const wanted = Array.from(new Set([...S.fallers.filter((i) => i < S.index), S.index, S.index + 1]));
    for (const [idx, item] of layers) {
      if (!wanted.includes(idx)) {
        item.layer.destroy();
        item.main.destroy();
        item.loose.destroy();
        layers.delete(idx);
      }
    }
    const stubShape = STUB_SHAPES[S.torn % STUB_SHAPES.length];
    wanted.forEach((idx) => {
      const m = new Date(base.getFullYear(), base.getMonth() + idx, 1);
      const role = idx < S.index ? 'falling' : idx === S.index ? 'top' : 'under';
      const isTop = role === 'top';
      let item = layers.get(idx);
      if (!item) {
        const main = createSheetFace(faceProps(m, role, isTop, false));
        const loose = createSheetFace(faceProps(m, role, isTop, true));
        const layer = createSheetLayer({ idx, role, enter: S.entering === idx, hint: idx === 0, locked: !!S.zoomKey, main: main.el, loose: loose.el, stubShape, onTorn: handleTorn, onFallen: handleFallen });
        item = { layer, main, loose };
        layers.set(idx, item);
        pad.insertBefore(layer.el, stubsHost);
        layer.mount();
        main.mount();
        loose.mount();
      }
      item.main.update(faceProps(m, role, isTop, false));
      item.loose.update(faceProps(m, role, isTop, true));
      item.layer.update({ role, locked: !!S.zoomKey, stubShape });
    });

    /* what is left of the sheets that were torn off */
    const stubs = Math.min(S.torn, STUB_SHAPES.length);
    if (stubsHost.childElementCount !== stubs) {
      stubsHost.replaceChildren(...Array.from({ length: stubs }, (_, i) => mk('span', { style: `clip-path:${STUB_SHAPES[i]};opacity:${1 - i * 0.12}` })));
    }

    prevBtn.disabled = !!S.zoomKey;
    nextBtn.disabled = !!S.zoomKey;

    queueEffect();
    void v;
  };

  function render() {
    if (rendering) {
      dirty = true;
      return;
    }
    rendering = true;
    try {
      do {
        dirty = false;
        paint();
      } while (dirty);
    } finally {
      rendering = false;
    }
  }

  render();

  return {
    root,
    /** Atualiza props que mudam depois de criado (notas controladas, marcadores, cor...). */
    showCreated,
    update(patch) {
      props = { ...props, ...patch };
      if ('fit' in patch || 'maxScale' in patch) applyFit();
      if ('accent' in patch || 'fontFamily' in patch || 'noteFontFamily' in patch) paintRoot();
      render();
    },
    destroy() {
      timers.forEach((id) => window.clearTimeout(id));
      window.clearTimeout(queueTimer);
      fitObserver?.disconnect();
      for (const [, item] of layers) {
        item.layer.destroy();
        item.main.destroy();
        item.loose.destroy();
      }
      layers.clear();
      scaler.remove();
    },
  };
}

export { createTearOffCalendar as TearOffCalendar };
export default createTearOffCalendar;
