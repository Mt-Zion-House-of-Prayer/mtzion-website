/* Mt Zion org chart drawing, shared by the admin app (agenda/#org) and the public Leadership page.
 * Laid out like the church's own "Leadership Flow Chart": a gray band for each level, with each
 * office sitting in its level's band, under the office it falls under, and lines drawn between them.
 *
 *   MZOrg.draw(box, { levels:[{id,name}], offices:[{id,title,level,parent,line,color,seats,people,order}] },
 *              { onClick(id), openText:"Open seat" })  -> the chart element
 *   MZOrg.zoomer(scroller, chart, label, state)       -> { in(), out(), fit() } with pinch zoom
 */
(function () {
  const css = `
.mzo{position:relative;display:grid;column-gap:12px;row-gap:0;width:max-content;font-family:inherit;color:#262626}
.mzo-band{z-index:0;border-radius:0}
.mzo-band.b0{background:#f1f2f4}.mzo-band.b1{background:#e2e5e9}.mzo-band.b2{background:#d3d8de}.mzo-band.b3{background:linear-gradient(#c5cbd3,#9aa1ab)}.mzo-band.b4{background:#b9c0c9}
.mzo-lbl{z-index:2;align-self:start;padding:18px 10px 16px 16px;font-weight:700;font-size:19px;line-height:1.2;color:#1f1f1f;text-align:left;background:none;border:0;box-shadow:none;text-transform:none;letter-spacing:0;font-family:inherit}
button.mzo-lbl{cursor:pointer}button.mzo-lbl:hover{color:#9c3f2b;text-decoration:underline}
.mzo-lbl .n{display:block;font-weight:500;font-size:12px;color:rgb(0 0 0 / .45);margin-top:4px}
.mzo svg{position:absolute;left:0;top:0;z-index:1;pointer-events:none;overflow:visible}
.mzo-card{z-index:3;align-self:start;justify-self:center;width:136px;box-sizing:border-box;margin:16px 0;border:1px solid rgb(0 0 0 / .35);border-radius:4px;padding:9px 8px;text-align:center;
  box-shadow:0 1px 2px rgb(0 0 0 / .08);font:inherit;color:#262626;line-height:1.25;text-transform:none;letter-spacing:0;min-height:0;display:block}
button.mzo-card{cursor:pointer}
button.mzo-card:hover{box-shadow:0 0 0 2px #9c3f2b;color:#262626}
.mzo-card .t{display:block;font-weight:700;font-size:14px}
.mzo-card .p{display:block;font-weight:500;font-size:13.5px;margin-top:3px}
.mzo-card .p.open{font-style:italic;color:rgb(0 0 0 / .45)}
.mzo-card.c-cream{background:#f7f2e2}.mzo-card.c-green{background:#e8f1e6}.mzo-card.c-pink{background:#f9e9e9}.mzo-card.c-tan{background:#e6dfc8}.mzo-card.c-blue{background:#e3ebf5}.mzo-card.c-gray{background:#ecebe8}
`;
  function addCss() {
    if (document.getElementById("mzo-css")) return;
    const s = document.createElement("style"); s.id = "mzo-css"; s.textContent = css; document.head.append(s);
  }
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  function draw(box, data, opts = {}) {
    addCss();
    const levels = data.levels || [], all = data.offices || [];
    const ids = new Set(all.map(o => o.id)), byId = Object.fromEntries(all.map(o => [o.id, o]));
    const sort = a => a.sort((x, y) => (x.order || 0) - (y.order || 0) || String(x.title).localeCompare(String(y.title)));
    const kids = id => sort(all.filter(o => (ids.has(o.parent) ? o.parent : "") === id && o.id !== id));
    const roots = sort(all.filter(o => !o.parent || !ids.has(o.parent)));

    // columns: each office spans its offices-under; leaves take one column (a tidy tree)
    const col = {}, span = {}, seen = new Set();
    let next = 0;
    const place = (o) => {
      if (seen.has(o.id)) return; seen.add(o.id);
      const ks = kids(o.id).filter(k => !seen.has(k.id));
      if (!ks.length) { col[o.id] = next; span[o.id] = 1; next++; return; }
      const start = next; ks.forEach(place); col[o.id] = start; span[o.id] = Math.max(1, next - start);
    };
    roots.forEach(place);
    const ncols = Math.max(1, next);

    // rows: each level is a band; offices under an office of the same level stack below it in the band
    const lvIndex = Object.fromEntries(levels.map((l, i) => [l.id, i]));
    const lvOf = o => lvIndex[o.level] ?? levels.length;   // unknown level goes in a last band
    const sub = {};
    const subOf = (o, guard = 0) => {
      if (sub[o.id] != null) return sub[o.id];
      const p = byId[o.parent];
      return sub[o.id] = p && guard < 50 && lvOf(p) === lvOf(o) ? subOf(p, guard + 1) + 1 : 0;
    };
    all.forEach(o => subOf(o));
    const bands = [...levels.map(l => l.name)]; if (all.some(o => lvIndex[o.level] == null)) bands.push("Other");
    const rowsIn = bands.map((_, i) => Math.max(1, ...all.filter(o => lvOf(o) === i).map(o => sub[o.id] + 1)));
    const rowStart = []; rowsIn.reduce((acc, n, i) => (rowStart[i] = acc, acc + n), 1);

    const grid = mk("div", "mzo");
    grid.style.gridTemplateColumns = `150px repeat(${ncols}, 136px) 12px`; grid.style.paddingBottom = "8px";
    bands.forEach((name, i) => {
      const r = `${rowStart[i]} / span ${rowsIn[i]}`;
      const b = mk("div", "mzo-band b" + Math.min(i, 4)); b.style.gridRow = r; b.style.gridColumn = "1 / -1"; grid.append(b);
      const lv = levels[i], count = all.filter(o => lvOf(o) === i).length;
      const l = mk(opts.onLevelClick && lv ? "button" : "div", "mzo-lbl", name);
      if (opts.onLevelClick && lv) { l.type = "button"; l.title = "Change this level"; l.addEventListener("click", () => opts.onLevelClick(lv.id)); }
      if (opts.onLevelClick) l.append(mk("span", "n", count ? count + (count === 1 ? " role" : " roles") : "No roles yet"));
      l.style.gridRow = `${rowStart[i]} / span ${rowsIn[i]}`; l.style.gridColumn = "1"; grid.append(l);
    });
    const cards = {};
    for (const o of all) {
      if (col[o.id] == null) continue;
      const c = mk(opts.onClick ? "button" : "div", "mzo-card c-" + (/^[a-z]+$/.test(o.color || "") ? o.color : "cream"));
      if (opts.onClick) { c.type = "button"; c.title = "Change this office"; c.addEventListener("click", () => opts.onClick(o.id)); }
      c.append(mk("span", "t", o.title));
      const seats = Math.max(1, +o.seats || 1), ppl = o.people || [];
      for (let i = 0; i < seats; i++) c.append(ppl[i] ? mk("span", "p", ppl[i]) : mk("span", "p open", opts.openText || "Open seat"));
      c.style.gridRow = String(rowStart[lvOf(o)] + sub[o.id]);
      c.style.gridColumn = `${col[o.id] + 2} / span ${span[o.id]}`;
      cards[o.id] = c; grid.append(c);
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    grid.append(svg);
    box.replaceChildren(grid);

    // lines, once the cards have a place on the page (and redrawn if the box was hidden at first)
    const lines = () => {
      if (!grid.isConnected || !grid.offsetWidth) return false;
      const z = grid.style.zoom; grid.style.zoom = 1;
      svg.setAttribute("width", grid.scrollWidth); svg.setAttribute("height", grid.scrollHeight);
      svg.replaceChildren();
      for (const o of all) {
        const c = cards[o.id], p = cards[o.parent];
        if (!c || !p || o.parent === o.id) continue;
        const x1 = p.offsetLeft + p.offsetWidth / 2, y1 = p.offsetTop + p.offsetHeight;
        const x2 = c.offsetLeft + c.offsetWidth / 2, y2 = c.offsetTop;
        const ym = Math.abs(x1 - x2) < 2 ? y1 : Math.max(y1 + 8, y2 - 12);
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", `M${x1} ${y1} V${ym} H${x2} V${y2 - 1}`);
        path.setAttribute("fill", "none"); path.setAttribute("stroke", "#6f6f6f"); path.setAttribute("stroke-width", "1.3");
        if (o.line === "dashed") path.setAttribute("stroke-dasharray", "5 4");
        svg.append(path);
        const a = document.createElementNS("http://www.w3.org/2000/svg", "path");   // small arrowhead
        a.setAttribute("d", `M${x2 - 3.5} ${y2 - 6} L${x2} ${y2 - 1} L${x2 + 3.5} ${y2 - 6}`);
        a.setAttribute("fill", "none"); a.setAttribute("stroke", "#6f6f6f"); a.setAttribute("stroke-width", "1.3");
        svg.append(a);
      }
      grid.style.zoom = z;
      return true;
    };
    grid.mzoLines = lines;
    if (!lines()) requestAnimationFrame(lines);
    return grid;
  }

  // Zoom with − / + / Fit and two-finger pinch; drag (scroll) to move. `state` keeps zoom and place across redraws.
  function zoomer(scroller, chart, label, state = {}) {
    const natural = () => { const p = chart.style.zoom; chart.style.zoom = 1; const w = chart.scrollWidth; chart.style.zoom = p; return w; };
    const fit = () => Math.max(0.15, Math.min(1, (scroller.clientWidth - 20) / natural()));
    const show = z => { chart.style.zoom = z; if (label) label.textContent = Math.round(z * 100) + "%"; };
    const apply = (z, cx, cy) => {
      const old = state.zoom || 1; z = Math.max(0.15, Math.min(2, z)); state.zoom = z;
      cx = cx ?? scroller.clientWidth / 2; cy = cy ?? scroller.clientHeight / 2;
      const ax = (scroller.scrollLeft + cx) / old, ay = (scroller.scrollTop + cy) / old;
      show(z); scroller.scrollLeft = ax * z - cx; scroller.scrollTop = ay * z - cy;
    };
    const start = () => {
      if (!scroller.clientWidth) return;   // hidden: drawn again when the page is shown
      chart.mzoLines && chart.mzoLines();
      // computers start readable (scroll sideways for the rest); phones start with the whole chart
      const z = state.zoom ?? (matchMedia("(min-width: 900px)").matches ? Math.max(fit(), 0.8) : fit()); state.zoom = z; show(z);
      scroller.scrollLeft = state.sl ?? Math.max(0, (scroller.scrollWidth - scroller.clientWidth) / 2); scroller.scrollTop = state.st || 0;
    };
    requestAnimationFrame(start);
    scroller.addEventListener("scroll", () => { state.sl = scroller.scrollLeft; state.st = scroller.scrollTop; }, { passive: true });
    let pinch = null;
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    scroller.addEventListener("touchstart", e => {
      if (e.touches.length !== 2) return;
      const r = scroller.getBoundingClientRect();
      pinch = { d: dist(e.touches), z: state.zoom || 1, cx: (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, cy: (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top };
    }, { passive: true });
    scroller.addEventListener("touchmove", e => { if (pinch && e.touches.length === 2) { e.preventDefault(); apply(pinch.z * dist(e.touches) / pinch.d, pinch.cx, pinch.cy); } }, { passive: false });
    scroller.addEventListener("touchend", () => { pinch = null; });
    return {
      in: () => apply((state.zoom || 1) * 1.25), out: () => apply((state.zoom || 1) / 1.25),
      fit: () => { apply(fit()); scroller.scrollLeft = 0; scroller.scrollTop = 0; },
    };
  }

  window.MZOrg = { draw, zoomer };
})();
