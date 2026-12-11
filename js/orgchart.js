/* Mt Zion org chart drawing, shared by the admin app (agenda/#org) and the public Leadership page.
 * Laid out like the church's own "Leadership Flow Chart": a gray band for each level, with each
 * office sitting in its level's band, under the office it falls under, and lines drawn between them.
 *
 *   MZOrg.draw(box, { levels:[{id,name}], offices:[{id,title,level,parent,color,seats,people,duties,order}] },
 *              { onClick(id), onLevelClick(id), openText, openIds:Set })  -> the chart element
 *   MZOrg.zoomer(scroller, chart, label, state)       -> { in(), out(), fit() } with pinch zoom
 */
(function () {
  const css = `
.mzo{position:relative;display:grid;column-gap:26px;row-gap:0;width:max-content;font-family:inherit;color:#262626}
.mzo-band{z-index:0}
.mzo-band.b0{background:#f6f6f4}.mzo-band.b1{background:#eeeeeb}.mzo-band.b2{background:#e6e6e2}.mzo-band.b3{background:#dedcd7}.mzo-band.b4{background:#d6d4cf}
.mzo-band+.mzo-band,.mzo-band{border-top:1px solid rgb(0 0 0 / .06)}
.mzo-lbl{z-index:5;position:sticky;left:10px;align-self:start;justify-self:start;width:max-content;max-width:170px;margin:12px 0 12px 10px;padding:6px 11px;border-radius:7px;background:rgb(255 255 255 / .88);box-shadow:0 1px 3px rgb(0 0 0 / .08);border:0;font-weight:600;font-size:12.5px;letter-spacing:.1em;text-transform:uppercase;line-height:1.4;color:#5d6470;text-align:left;font-family:inherit;min-height:0}
button.mzo-lbl{cursor:pointer}button.mzo-lbl:hover{color:#9c3f2b}
.mzo-lbl .n{font-weight:500;color:rgb(0 0 0 / .35);margin-left:8px;letter-spacing:.04em}
.mzo svg{position:absolute;left:0;top:0;z-index:1;pointer-events:none;overflow:visible}
.mzo-card{z-index:3;align-self:start;justify-self:center;width:196px;box-sizing:border-box;margin:44px 0 14px;background:#fff;border:1px solid rgb(0 0 0 / .12);border-top:4px solid var(--mzo-c);border-radius:10px;
  box-shadow:0 1px 2px rgb(0 0 0 / .05),0 4px 14px rgb(0 0 0 / .05);text-align:left;color:#262626;line-height:1.3;overflow:hidden;transition:box-shadow .15s}
.mzo-card:hover{box-shadow:0 2px 4px rgb(0 0 0 / .08),0 8px 22px rgb(0 0 0 / .09)}
.mzo-head{display:flex;gap:11px;align-items:flex-start;padding:12px 15px;width:100%;box-sizing:border-box;background:none;border:0;font:inherit;color:inherit;text-align:left;text-transform:none;letter-spacing:0;min-height:0;box-shadow:none;border-radius:0}
button.mzo-head{cursor:pointer}
.mzo-txt{min-width:0}
.mzo-card .t{display:block;font-weight:700;font-size:15px;line-height:1.25;color:#1f1f1f}
.mzo-card .p{display:block;font-size:14px;color:#5f5f5f;margin-top:2px}
.mzo-card .p.open{font-style:italic;color:rgb(0 0 0 / .38)}
.mzo-card .p .l{display:block;font-style:normal;font-size:11.5px;color:rgb(0 0 0 / .42);margin-top:4px}
.mzo-card .p .tm{display:block;font-style:normal;font-size:12px;color:rgb(0 0 0 / .45);margin-top:1px}
.mzo-foot{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:8px 13px;border:0;border-top:1px solid rgb(0 0 0 / .07);background:#fafaf8;font:inherit;font-size:13px;color:#6b6b6b;cursor:pointer;text-transform:none;letter-spacing:0;min-height:0;box-shadow:none;border-radius:0;text-align:left}
.mzo-foot:hover{color:#9c3f2b}
.mzo-foot .chev{margin-left:auto;transition:transform .15s}
.mzo-card.open .mzo-foot .chev{transform:rotate(180deg)}
.mzo-duties{display:none;margin:0;padding:4px 14px 12px 34px;font-size:13.5px;line-height:1.4;color:#333;background:#fafaf8}
.mzo-duties li{margin:5px 0}.mzo-duties li::marker{color:rgb(0 0 0 / .35);font-size:12px}
.mzo-card.open .mzo-duties{display:block}
.mzo-duties:empty{display:none!important}
.mzo-duties li{position:relative;padding-right:18px}
.mzo-x{position:absolute;right:-6px;top:-1px;border:0;background:none;box-shadow:none;min-height:0;padding:0 4px;font-size:16px;line-height:1;color:rgb(0 0 0 / .3);cursor:pointer}
.mzo-x:hover{color:#9c3f2b}
.mzo-add{display:none;gap:6px;padding:4px 12px 12px;background:#fafaf8;margin:0}
.mzo-card.open .mzo-add{display:flex}
.mzo-add input{flex:1;min-width:0;font:inherit;font-size:13px;padding:6px 8px;border:1px solid rgb(0 0 0 / .18);border-radius:6px;background:#fff;min-height:0}
.mzo-add button{font:inherit;font-size:12px;font-weight:600;padding:6px 10px;border:1px solid rgb(0 0 0 / .18);border-radius:6px;background:#fff;cursor:pointer;min-height:0;box-shadow:none;text-transform:none;letter-spacing:0;color:#262626}
a.mzo-sheet{font-size:12.5px;color:#9c3f2b;text-decoration:underline}
.mzo-card.c-cream{--mzo-c:#d8c48c;--mzo-t:#f5eedb}.mzo-card.c-green{--mzo-c:#8db487;--mzo-t:#e4efe1}.mzo-card.c-pink{--mzo-c:#d99b9b;--mzo-t:#f7e4e4}
.mzo-card.c-tan{--mzo-c:#b5a374;--mzo-t:#e9e1cb}.mzo-card.c-blue{--mzo-c:#8eabd4;--mzo-t:#e1e9f4}.mzo-card.c-gray{--mzo-c:#aeaba4;--mzo-t:#ecebe8}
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
    grid.style.gridTemplateColumns = `190px repeat(${ncols}, 196px) 18px`; grid.style.paddingBottom = "8px";
    bands.forEach((name, i) => {
      const r = `${rowStart[i]} / span ${rowsIn[i]}`;
      const b = mk("div", "mzo-band b" + Math.min(i, 4)); b.style.gridRow = r; b.style.gridColumn = "1 / -1"; grid.append(b);
      const lv = levels[i], count = all.filter(o => lvOf(o) === i).length;
      const l = mk(opts.onLevelClick && lv ? "button" : "div", "mzo-lbl", name);
      if (opts.onLevelClick && lv) { l.type = "button"; l.title = "Change this level"; l.addEventListener("click", () => opts.onLevelClick(lv.id)); }
      l.append(mk("span", "n", String(count)));
      l.style.gridRow = `${rowStart[i]} / span ${rowsIn[i]}`; l.style.gridColumn = "1"; grid.append(l);
    });
    const cards = {};
    for (const o of all) {
      if (col[o.id] == null) continue;
      const c = mk("div", "mzo-card c-" + (/^[a-z]+$/.test(o.color || "") ? o.color : "cream"));
      const seats = Math.max(1, +o.seats || 1), ppl = o.people || [], duties = (o.duties || []).filter(Boolean);
      const head = mk(opts.onClick || duties.length ? "button" : "div", "mzo-head");
      const txt = mk("span", "mzo-txt"); txt.append(mk("span", "t", o.title));
      const lab = o.labels || [];
      for (let i = 0; i < seats; i++) {
        const line = ppl[i] ? mk("span", "p", ppl[i]) : mk("span", "p open", opts.openText || "Open seat");
        if (lab[i]) line.prepend(mk("span", "l", lab[i]));
        if (o.terms && o.terms[i]) line.append(mk("span", "tm", o.terms[i]));
        txt.append(line);
      }
      head.append(txt); c.append(head);
      const toggle = () => { c.classList.toggle("open"); lines(); };
      const canAdd = !!opts.onAddDuty, fromSheet = !!o.dutiesFrom;
      if (duties.length) {
        const foot = mk("button", "mzo-foot"); foot.type = "button";
        foot.setAttribute("aria-expanded", "false");
        foot.append(mk("span", null, "≡"), mk("span", null, duties.length + (duties.length === 1 ? " duty" : " duties")), mk("span", "chev", "▾"));
        foot.addEventListener("click", () => {
          toggle(); const open = c.classList.contains("open");
          foot.setAttribute("aria-expanded", String(open));
          if (opts.openIds) open ? opts.openIds.add(o.id) : opts.openIds.delete(o.id);
          if (open) c.querySelector(".mzo-add input")?.focus();
        });
        const ol = mk("ol", "mzo-duties");
        duties.forEach((d, i) => {
          const li = mk("li", null, d);
          if (canAdd && !fromSheet) {
            const x = mk("button", "mzo-x", "×"); x.type = "button"; x.title = "Remove this duty"; x.setAttribute("aria-label", "Remove " + d);
            x.addEventListener("click", () => opts.onRemoveDuty(o.id, i));
            li.append(x);
          }
          ol.append(li);
        });
        c.append(foot, ol);
        if (canAdd && fromSheet) {
          const a = mk("a", "mzo-add mzo-sheet", "Add or change these in the spreadsheet ↗");
          a.href = opts.sheetUrl || "#"; a.target = "_blank"; a.rel = "noopener";
          c.append(a);
        } else if (canAdd) {
          const f = mk("form", "mzo-add"), inp = mk("input"), go = mk("button", null, "Add");
          inp.placeholder = "Type a duty, then Enter"; inp.maxLength = 300; inp.setAttribute("aria-label", "New duty for " + o.title);
          go.type = "submit";
          f.append(inp, go);
          f.addEventListener("submit", (e) => { e.preventDefault(); const t = inp.value.trim(); if (t) opts.onAddDuty(o.id, t); });
          c.append(f);
        }
        if (opts.openIds && opts.openIds.has(o.id)) { c.classList.add("open"); foot.setAttribute("aria-expanded", "true"); }
      }
      if (opts.onClick) { head.type = "button"; head.title = "Change this office"; head.addEventListener("click", () => opts.onClick(o.id)); }
      else if (duties.length) { head.type = "button"; head.addEventListener("click", () => c.querySelector(".mzo-foot").click()); }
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
        const ym = Math.abs(x1 - x2) < 2 ? y1 : Math.min(y1 + 16, y2 - 8);
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", `M${x1} ${y1} V${ym} H${x2} V${y2 - 1}`);
        path.setAttribute("fill", "none"); path.setAttribute("stroke", "#6f6f6f"); path.setAttribute("stroke-width", "1.3");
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

  // Names and duties of linked offices from the church spreadsheet. Same rules as applyOrgSheet in netlify/lib/agenda.mjs.
  const normOffice = (t) => String(t || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
  const vacant = (n) => !String(n || "").trim() || /\b(emp?ty|emtpy|vacant)\b|till needed/i.test(n);
  const termOf = (r) => { const e = String(r.expires || "").trim(); return e && !/^[-–—]+$/.test(e) ? "Term ends " + e : ""; };
  function applySheet(offices, sheet) {
    if (!sheet || !sheet.offices) return offices;
    return offices.map((o) => {
      const out = { ...o };
      const links = Array.isArray(o.links) ? o.links.filter((l) => l && l.office) : [];
      if (links.length) {
        const people = [], labels = [], terms = [];
        for (const l of links) {
          let rows = sheet.offices.filter((r) => normOffice(r.office) === normOffice(l.office));
          if (+l.seat > 0) rows = rows.slice(+l.seat - 1, +l.seat);
          for (const r of rows) { const open = vacant(r.occupant); people.push(open ? "" : r.occupant); labels.push(links.length > 1 ? r.office : ""); terms.push(open ? "" : termOf(r)); }
        }
        out.people = people; out.seats = Math.max(1, people.length); out.labels = labels.some(Boolean) ? labels : undefined; out.terms = terms.some(Boolean) ? terms : undefined; out.fromSheet = true;
      }
      if (o.dutiesFrom) {
        out.duties = (sheet.jobs || []).filter((j) => normOffice(j.office) === normOffice(o.dutiesFrom)).flatMap((j) => j.duties);
        out.dutiesFromSheet = true;
      }
      return out;
    });
  }

  window.MZOrg = { draw, zoomer, applySheet, normOffice, vacant };
})();
