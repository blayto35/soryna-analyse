// Graphes SVG sans dépendance.
//  - drawTrend : une série par partie (de la plus ancienne à la plus récente), ligne de repère.
//  - drawGameChart : écart d'or minute par minute (bleu = devant, rouge = derrière),
//    avec les événements de la partie et les moments à revoir.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  };
  const txt = (parent, attrs, s) => {
    const t = el('text', attrs, parent);
    t.textContent = s;
    return t;
  };
  function niceTicks(min, max, count = 4) {
    const span = max - min || 1;
    const raw = span / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const out = [];
    for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1000) / 1000);
    return out;
  }
  function makeTip(container) {
    const tip = document.createElement('div');
    tip.className = 'tooltip hidden';
    container.appendChild(tip);
    return {
      show(x, y, W, lines) {
        tip.replaceChildren();
        lines.forEach((l, i) => {
          const d = document.createElement(i === 0 ? 'strong' : 'div');
          if (l.key) {
            const k = document.createElement('span');
            k.className = 'key';
            k.style.background = l.key;
            d.append(k);
          }
          d.append(l.text);
          tip.append(d);
        });
        tip.style.left = `${Math.min(92, Math.max(8, (x / W) * 100))}%`;
        tip.style.top = `${y}px`;
        tip.classList.remove('hidden');
      },
      hide: () => tip.classList.add('hidden'),
    };
  }

  /**
   * opts : { points: [{ value, label, sub, win }], fmt(v), ref: { v, label } | null, ariaLabel }
   */
  function drawTrend(container, opts) {
    container.innerHTML = '';
    const pts = opts.points;
    const W = container.clientWidth || 600;
    const H = container.clientHeight || 240;
    const m = { top: 14, right: 110, bottom: 26, left: 54 };
    const iw = Math.max(50, W - m.left - m.right);
    const ih = Math.max(50, H - m.top - m.bottom);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': opts.ariaLabel || 'Tendance' }, container);
    const tip = makeTip(container);

    const vals = pts.map((p) => p.value);
    if (opts.ref) vals.push(opts.ref.v);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (opts.zero) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
    }
    const ticks = niceTicks(lo, hi, 4);
    const yMin = ticks[0];
    const yMax = ticks[ticks.length - 1];
    const X = (i) => m.left + (pts.length === 1 ? iw / 2 : (i / (pts.length - 1)) * iw);
    const Y = (v) => m.top + ih - ((v - yMin) / (yMax - yMin || 1)) * ih;

    const g = el('g', {}, svg);
    for (const t of ticks) {
      el('line', { class: 'grid', x1: m.left, x2: m.left + iw, y1: Y(t), y2: Y(t) }, g);
      txt(g, { class: 'axis-label', x: m.left - 10, y: Y(t) + 4, 'text-anchor': 'end' }, opts.fmt(t));
    }
    if (pts.length > 1) {
      txt(g, { class: 'axis-label', x: X(0), y: H - 6, 'text-anchor': 'start' }, pts[0].label);
      txt(g, { class: 'axis-label', x: X(pts.length - 1), y: H - 6, 'text-anchor': 'end' }, pts[pts.length - 1].label);
    }
    if (opts.ref) {
      const y = Y(opts.ref.v);
      el('line', { class: 'ref', x1: m.left, x2: m.left + iw, y1: y, y2: y }, svg);
      txt(svg, { class: 'ref-label', x: m.left + iw + 8, y: y + 4 }, opts.ref.label);
    }
    const xy = pts.map((p, i) => [X(i), Y(p.value)]);
    const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    if (xy.length > 1) {
      el('path', { class: 'area', d: `${d} L${xy[xy.length - 1][0]},${m.top + ih} L${xy[0][0]},${m.top + ih} Z` }, svg);
      el('path', { class: 'line', d }, svg);
    }
    const cross = el('line', { class: 'cross hidden', y1: m.top, y2: m.top + ih, x1: 0, x2: 0 }, svg);
    const dots = xy.map(([x, y]) => el('circle', { class: 'pt', cx: x, cy: y, r: 4 }, svg));
    // Étiquette de fin : moyenne
    if (opts.endLabel && xy.length) {
      const [lx, ly] = xy[xy.length - 1];
      const refY = opts.ref ? Y(opts.ref.v) : -99;
      const dy = Math.abs(ly - refY) < 16 ? (ly > refY ? 14 : -10) : 4;
      txt(svg, { class: 'end-label', x: lx + 10, y: ly + dy }, opts.endLabel);
    }
    const hit = el('rect', { x: m.left - 12, y: 0, width: iw + 24, height: H, fill: 'transparent' }, svg);
    let hot = -1;
    const show = (i) => {
      if (i === hot) return;
      if (hot >= 0) dots[hot].setAttribute('r', 4);
      hot = i;
      if (i < 0) {
        tip.hide();
        cross.classList.add('hidden');
        return;
      }
      const [x, y] = xy[i];
      dots[i].setAttribute('r', 6);
      cross.setAttribute('x1', x);
      cross.setAttribute('x2', x);
      cross.classList.remove('hidden');
      const p = pts[i];
      tip.show(x, y, W, [{ text: opts.fmt(p.value, true) }, { text: p.label, key: 'var(--accent)' }, ...(p.sub ? [{ text: p.sub }] : [])]);
    };
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      let best = 0;
      xy.forEach(([x], i) => {
        if (Math.abs(x - px) < Math.abs(xy[best][0] - px)) best = i;
      });
      show(best);
    });
    hit.addEventListener('pointerleave', () => show(-1));
    if (opts.onClick) hit.addEventListener('click', () => hot >= 0 && opts.onClick(hot));
    hit.style.cursor = opts.onClick ? 'pointer' : 'default';
  }

  /**
   * opts : {
   *   diff: [écart minute par minute], durationMs, diffLabel,
   *   rows: [{ label, marks: [{ t, color, glyph, tip }] }],
   *   moments: [{ t, n, title }], onMoment(n), fmtTime(ms), fmtVal(v)
   * }
   */
  function drawGameChart(container, opts) {
    container.innerHTML = '';
    const W = container.clientWidth || 800;
    const H = container.clientHeight || 300;
    const rowH = 24;
    const rows = opts.rows || [];
    // Drapeaux des moments : étagés sur deux niveaux quand ils sont trop proches.
    const dur0 = Math.max(opts.durationMs, (opts.diff.length - 1) * 60000);
    const iw0 = Math.max(80, W - 86);
    const flagLv = [];
    const sortedMo = [...(opts.moments || [])].sort((a, b) => a.t - b.t);
    let lastX = [-99, -99];
    for (const mo of sortedMo) {
      const x = (mo.t / dur0) * iw0;
      const lv = x - lastX[0] >= 20 ? 0 : x - lastX[1] >= 20 ? 1 : 0;
      lastX[lv] = x;
      flagLv.push([mo, lv]);
    }
    const stacked = flagLv.some(([, lv]) => lv === 1);
    const m = { top: stacked ? 46 : 24, right: 16, bottom: 22 + rows.length * rowH + 6, left: 70 };
    const iw = Math.max(80, W - m.left - m.right);
    const ih = Math.max(60, H - m.top - m.bottom);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': opts.ariaLabel || 'Déroulé de la partie' }, container);
    const tip = makeTip(container);

    const dur = Math.max(opts.durationMs, (opts.diff.length - 1) * 60000);
    const X = (ms) => m.left + (ms / dur) * iw;
    const ext = Math.max(500, ...opts.diff.map((v) => Math.abs(v)));
    const ticks = niceTicks(-ext, ext, 4);
    const yMax = Math.max(Math.abs(ticks[0]), ticks[ticks.length - 1]);
    const Y = (v) => m.top + ih / 2 - (v / yMax) * (ih / 2);

    const g = el('g', {}, svg);
    for (const t of ticks) {
      if (Math.abs(t) > yMax) continue;
      el('line', { class: t === 0 ? 'zero' : 'grid', x1: m.left, x2: m.left + iw, y1: Y(t), y2: Y(t) }, g);
      txt(g, { class: 'axis-label', x: m.left - 10, y: Y(t) + 4, 'text-anchor': 'end' }, opts.fmtVal(t));
    }
    const stepMin = dur > 30 * 60000 ? 10 : 5;
    for (let mn = 0; mn * 60000 <= dur; mn += stepMin) txt(g, { class: 'axis-label', x: X(mn * 60000), y: m.top + ih + 16, 'text-anchor': mn === 0 ? 'start' : 'middle' }, `${mn} min`);

    // Aires bleue (devant) et rouge (derrière), découpées par la ligne zéro.
    const pts = opts.diff.map((v, i) => [X(Math.min(i * 60000, dur)), Y(v)]);
    if (pts.length > 1) {
      const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
      const y0 = Y(0);
      const area = `${line} L${pts[pts.length - 1][0]},${y0} L${pts[0][0]},${y0} Z`;
      const id = `c${Math.random().toString(36).slice(2, 8)}`;
      const defs = el('defs', {}, svg);
      const cpPos = el('clipPath', { id: `${id}p` }, defs);
      el('rect', { x: m.left, y: m.top, width: iw, height: y0 - m.top }, cpPos);
      const cpNeg = el('clipPath', { id: `${id}n` }, defs);
      el('rect', { x: m.left, y: y0, width: iw, height: m.top + ih - y0 }, cpNeg);
      el('path', { class: 'pos', d: area, 'clip-path': `url(#${id}p)` }, svg);
      el('path', { class: 'neg', d: area, 'clip-path': `url(#${id}n)` }, svg);
      el('path', { class: 'diff', d: line }, svg);
    }
    txt(svg, { class: 'axis-label', x: m.left + 6, y: m.top + 12 }, opts.aheadLabel || 'Devant');
    txt(svg, { class: 'axis-label', x: m.left + 6, y: m.top + ih - 6 }, opts.behindLabel || 'Derrière');

    // Lignes d'événements sous le graphe
    const markEls = [];
    rows.forEach((row, ri) => {
      const cy = m.top + ih + 28 + ri * rowH + rowH / 2 - 4;
      el('line', { class: 'row-line', x1: m.left, x2: m.left + iw, y1: cy, y2: cy }, svg);
      txt(svg, { class: 'row-label', x: m.left - 10, y: cy + 4, 'text-anchor': 'end' }, row.label);
      let prevX = -99;
      for (const mk of [...row.marks].sort((a, b) => a.t - b.t)) {
        // marqueurs qui se touchent : on décale le suivant de quelques pixels (l'heure exacte est dans l'infobulle)
        const mx = Math.max(X(mk.t), prevX + 15);
        prevX = mx;
        const gx = el('g', { class: 'mk', transform: `translate(${mx.toFixed(1)},${cy})` }, svg);
        if (mk.shape === 'x') {
          el('rect', { x: -6, y: -6, width: 12, height: 12, rx: 3, fill: mk.color, stroke: 'var(--card)', 'stroke-width': 1.5 }, gx);
          txt(gx, { x: 0, y: 3.2, 'text-anchor': 'middle' }, '✕');
        } else {
          el('circle', { r: mk.glyph ? 7 : 4.5, fill: mk.color, stroke: 'var(--card)', 'stroke-width': 1.5 }, gx);
          if (mk.glyph) txt(gx, { x: 0, y: 3.2, 'text-anchor': 'middle' }, mk.glyph);
        }
        markEls.push({ x: mx, y: cy, mk });
      }
    });

    // Moments à revoir : drapeaux numérotés
    const flags = [];
    for (const [mo, lv] of flagLv) {
      const x = X(mo.t);
      const fy = m.top - 12 - lv * 22;
      el('line', { class: 'flag', x1: x, x2: x, y1: fy + 6, y2: m.top + ih }, svg);
      el('circle', { class: 'flag-dot', cx: x, cy: fy, r: 9 }, svg);
      txt(svg, { class: 'flag-n', x, y: fy + 4, 'text-anchor': 'middle' }, String(mo.n));
      flags.push({ x, y: fy, mo });
    }

    // Survol : réticule à la minute + événements proches
    const cross = el('line', { class: 'cross hidden', y1: m.top, y2: m.top + ih, x1: 0, x2: 0 }, svg);
    const dot = el('circle', { class: 'pt hidden', r: 5, style: 'fill: var(--soft)' }, svg);
    const hit = el('rect', { x: m.left - 10, y: 0, width: iw + 20, height: H, fill: 'transparent' }, svg);
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      const py = ((e.clientY - r.top) / r.height) * H;
      // marqueur ou drapeau sous le pointeur ?
      const near = [...markEls, ...flags.map((f) => ({ ...f, flag: true }))].find((o) => Math.abs(o.x - px) < 9 && Math.abs(o.y - py) < 11);
      if (near) {
        cross.classList.add('hidden');
        dot.classList.add('hidden');
        const lines = near.flag ? [{ text: `Moment ${near.mo.n} · ${opts.fmtTime(near.mo.t)}` }, { text: near.mo.title }] : [{ text: near.mk.tip }, { text: opts.fmtTime(near.mk.t), key: near.mk.color }];
        tip.show(near.x, near.y - 8, W, lines);
        return;
      }
      if (py > m.top + ih + 4 || pts.length < 2) {
        tip.hide();
        cross.classList.add('hidden');
        dot.classList.add('hidden');
        return;
      }
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.left) / iw) * (dur / 60000))));
      const [x, y] = pts[i];
      cross.setAttribute('x1', x);
      cross.setAttribute('x2', x);
      cross.classList.remove('hidden');
      dot.setAttribute('cx', x);
      dot.setAttribute('cy', y);
      dot.classList.remove('hidden');
      const v = opts.diff[i];
      tip.show(x, y, W, [{ text: `${opts.fmtVal(v, true)} ${opts.diffLabel || ''}`.trim() }, { text: `${i} min`, key: v >= 0 ? 'var(--ally)' : 'var(--enemy)' }]);
    });
    hit.addEventListener('pointerleave', () => {
      tip.hide();
      cross.classList.add('hidden');
      dot.classList.add('hidden');
    });
    hit.addEventListener('click', (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      const py = ((e.clientY - r.top) / r.height) * H;
      const f = flags.find((o) => Math.abs(o.x - px) < 10 && Math.abs(o.y - py) < 12);
      if (f && opts.onMoment) opts.onMoment(f.mo.n);
    });
  }

  window.drawTrend = drawTrend;
  window.drawGameChart = drawGameChart;
})();
