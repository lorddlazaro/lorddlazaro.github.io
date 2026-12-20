// Browser-based GvG planner. Plain JS with no build step.
// Model (JubTse, 2026-11-21: "I just want the pieces to animate and move ... to jungle spots"):
// a plan is a list of steps. Each step is the whole board at that moment. Play animates the pieces from one step to
// the next. Adding a step copies the current one; a change carries into later steps until something else was changed
// there. A step can have a match time, but it doesn't need one.
'use strict';

(function () {
  const { W, H, MATCH, SIDES, TEMPLATE, TARGETS } = window.GVG;
  const STORE = 'wgm.gvg.v2';
  const MAP_URL = 'assets/map.webp?v=fbdd5b39cd04';
  const SPEEDS = { slow: [1.8, 0.8], normal: [1.1, 0.5], fast: [0.6, 0.3] }; // seconds per move, pause on each step
  const ARROW_COLORS = ['#facc15', '#ffffff', '#60a5fa', '#f87171'];
  const GOLD = 'rgb(201,162,39)';

  // ---------- helpers ----------
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lerp = (a, b, f) => a + (b - a) * f;
  const ease = (f) => (f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const uid = (p) => p + Math.random().toString(36).slice(2, 8);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const centroid = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  const copy = (o) => JSON.parse(JSON.stringify(o));
  const fmt = (t) => { t = Math.max(0, Math.round(t)); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
  const pct = (t) => ((MATCH - t) / MATCH) * 100;
  const isCJK = (ch) => /[⺀-鿿豈-﫿＀-￯]/.test(ch);
  // Two letters for Latin names, one character for Chinese names, the number for empty slots
  const initials = (name) => {
    const n = String(name).trim();
    const m = n.match(/^(?:Player|Slot|空位)\s*(\d+)$/i); if (m) return m[1];
    const chars = Array.from(n); if (!chars.length) return '?';
    return isCJK(chars[0]) ? chars[0] : chars.slice(0, 2).join('');
  };
  // Rough text width for SVG boxes: Chinese characters are about twice as wide as Latin ones
  const textW = (s, size) => Array.from(String(s)).reduce((w, ch) => w + (isCJK(ch) ? size * 1.02 : size * 0.56), 0);
  // Long names spill over their neighbours in tight groups (MaslowP, 2026-11-21): cut them to about 68 units on the
  // map. The full name is in the hover tooltip and the side panel.
  function shortName(name, size) {
    const s = String(name), max = 68;
    if (textW(s, size) <= max) return s;
    let out = '';
    for (const ch of Array.from(s)) { if (textW(out + ch + '…', size) > max) break; out += ch; }
    return out.trimEnd() + '…';
  }
  const R = (p) => [Math.round(p[0]), Math.round(p[1])];

  // ---- path/build icons (chosen by a member's first martial art) ----
  const pathIconData = {};
  (function preloadPathIcons() {
    const icons = window.GVG.BUILD_ICONS || {};
    Object.keys(icons).forEach((slug) => {
      try {
        fetch(icons[slug]).then((r) => (r.ok ? r.blob() : null)).then((b) => {
          if (!b) return;
          const fr = new FileReader();
          fr.onload = () => { pathIconData[slug] = fr.result; try { renderBoard(); } catch (e) { /* before init */ } };
          fr.readAsDataURL(b);
        }).catch(() => {});
      } catch (e) { /* ignore */ }
    });
  })();
  // ---- phase builds: Jungle, Boss, Bulwark, Goose, Tree ----
  const PHASES = ['jungle', 'boss', 'bulwark', 'goose', 'tree'];
  const ARTS_REF = window.GVG.ARTS;
  const phaseOfStep = (st) => (st && PHASES.includes(st.phase)) ? st.phase : '';
  const phaseLabel = (p) => ((p && PHASES.includes(p)) ? t('phase.' + p) : t('phase.none'));
  const artsOf = (w) => (Array.isArray(w) ? w.filter((x) => x && ARTS_REF[x]) : []);
  const hasArts = (w) => artsOf(w).length > 0;
  // Member loadout at a step: explicit loadout for that step's phase, else the most
  // recent assigned loadout from an earlier step on the active branch, else mm.w.
  const memberLoadoutAt = (mm, idx) => {
    if (!mm) return [];
    const list = steps();
    const slot = doc.buildMode === 'slot' ? doc.teams.flatMap(tm => tm.players).find(p => p.member === mm.id) : null;
    const resolve = source => {
      if (!source) return null;
      if (!list.length) return hasArts(source.w) ? source.w : null;
      const i = clamp(Math.round(idx === undefined ? here() : idx), 0, list.length - 1);
      for (let j = i; j >= 0; j--) {
        const phase = phaseOfStep(list[j]);
        if (phase && source.phaseW && hasArts(source.phaseW[phase])) return source.phaseW[phase];
      }
      return hasArts(source.w) ? source.w : null;
    };
    if (slot) { const loadout = resolve(slot); if (loadout) return loadout; }
    return resolve(mm) || [];
  };
  const slugForArts = (w) => {
    const first = Array.isArray(w) ? w[0] : '';
    return (first && window.GVG.ART_BUILD && window.GVG.ART_BUILD[first]) || '';
  };
  const memberBuild = (mm, idx) => slugForArts(memberLoadoutAt(mm, idx));
  const buildLabel = (slug) => (slug && window.GVG.BUILD_LABELS && window.GVG.BUILD_LABELS[slug]) || '';
  const buildIconUrl = (slug) => (slug && window.GVG.BUILD_ICONS && window.GVG.BUILD_ICONS[slug]) || '';
  const slugsForArts = (w) => [...new Set((Array.isArray(w) ? w : []).map(id => window.GVG.ART_BUILD[id]).filter(slug => slug && buildIconUrl(slug)))];
  const buildIconFromArts = (w, size) => {
    const s = size || 18;
    return slugsForArts(w).map(slug => '<img class="path-ic" src="' + buildIconUrl(slug) + '" width="' + s + '" height="' + s + '" alt="" title="' + esc(buildLabel(slug)) + '">').join('');
  };
  const buildIconHtml = (mm, size, idx) => buildIconFromArts(memberLoadoutAt(mm, idx), size);
  const memberForToken = (id) => {
    for (const tm of doc.teams) {
      const p = tm.players.find((x) => x.id === id);
      if (p) return memberOf(p);
    }
    return null;
  };
  // Whether a member shows their class icon in the role-icon spot
  const usesClassIcon = (mm, idx) => !!(mm && mm.classIcon && slugsForArts(memberLoadoutAt(mm, idx)).length);
  // SVG badge: the class icon inside a circle (for board tokens)
  const classBadgeSvg = (mm, x, y, r, idx) => {
    const slugs = slugsForArts(memberLoadoutAt(mm, idx));
    if (!slugs.length) return '';
    const h = r * 1.55, w = slugs.length === 1 ? h * 0.8 : r * 0.9;
    return '<g transform="translate(' + x + ' ' + y + ')"><circle r="' + r + '" fill="#0f1420" stroke="#fff" stroke-width="1.5"/>' +
      slugs.map((slug, i) => '<image href="' + (pathIconData[slug] || buildIconUrl(slug)) + '" x="' + ((i - (slugs.length - 1) / 2) * w - w / 2) + '" y="' + (-h / 2) + '" width="' + w + '" height="' + h + '" preserveAspectRatio="xMidYMid meet"/>').join('') + '</g>';
  };
  // HTML role/class button for the role pickers
  const classBtnHtml = (mm, size, arts) => {
    if (!mm) return '';
    const s = size || 15;
    const w = arts || memberLoadoutAt(mm);
    const glyph = slugsForArts(w).length
      ? buildIconFromArts(w, s)
      : '<svg class="role-ic" width="' + s + '" height="' + s + '" viewBox="-9 -9 18 18" aria-hidden="true"><circle r="8.2" fill="#7aa2f7"/><path d="M0 -4.5 L4.5 0 L0 4.5 L-4.5 0 Z" fill="#fff"/></svg>';
    return '<button class="role-btn class-btn' + (mm.classIcon ? ' on' : '') + '" data-act="mclass" data-id="' + mm.id + '" title="' + esc(t('title.classIcon')) + '" aria-label="' + esc(t('role.class')) + '">' + glyph + '</button>';
  };
  // Role icon in HTML lists: swaps to the class icon when the member enabled it
  const memberRoleIcon = (mm, role, size, idx) => {
    if (usesClassIcon(mm, idx)) {
      return buildIconHtml(mm, size || 15, idx);
    }
    return (role && ROLES[role]) ? roleIcon(role, size) : '';
  };

  const lineIcon = path => '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="' + path + '"/></svg>';
  const ICON = {
    select: lineIcon('M4 3l16 10-7 1 4 6-3 2-4-7-5 5z'),
    draw: lineIcon('M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4M4 20h16'),
    arrow: lineIcon('M4 20L20 4M7 4h13v13'),
    note: lineIcon('M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8M8 12h5'),
    download: lineIcon('M12 3v12M7 10l5 5 5-5M4 15v5h16v-5'),
    panels: lineIcon('M2 4h20v16H2zM7 4v16M17 4v16'),
    expand: lineIcon('M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6'),
    collapse: lineIcon('M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3'),
    play: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
    pause: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.5" height="15" rx="1"/><rect x="13.5" y="4.5" width="4.5" height="15" rx="1"/></svg>',
    prev: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M16 5v14L5 12z"/></svg>',
    next: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    first: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="5" width="3" height="14" rx="1"/><path d="M20 5v14L9 12z"/></svg>',
    link: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    send: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
    grip: '<svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3" cy="3" r="1.5"/><circle cx="9" cy="3" r="1.5"/><circle cx="3" cy="8" r="1.5"/><circle cx="9" cy="8" r="1.5"/><circle cx="3" cy="13" r="1.5"/><circle cx="9" cy="13" r="1.5"/></svg>',
    x: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    undo: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
    redo: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>',
    chev: '<svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
    caret: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    group: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><circle cx="8.6" cy="10" r="2.1" fill="currentColor" stroke="none"/><circle cx="15.4" cy="10" r="2.1" fill="currentColor" stroke="none"/><circle cx="12" cy="15.6" r="2.1" fill="currentColor" stroke="none"/></svg>',
    plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    fit: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  };

  // ---------- language and view preferences (per viewer) ----------
  const I18N = window.GVG_I18N;
  Object.assign(I18N.DICT.en, { 'phase.none': 'No phase', 'phase.jungle': 'Jungle', 'phase.boss': 'Boss', 'phase.bulwark': 'Bulwark', 'phase.goose': 'Goose', 'phase.tree': 'Tree' });
  // Extra strings for branching strategies (v2)
  if (I18N && I18N.DICT) {
    Object.assign(I18N.DICT.en, {
      'brand.title': 'GvG Planner v2',
      'btn.branch': 'Branch', 'title.branch': 'Start a new branch from this step',
      'toast.branch': 'Branch created. Edit this step for the alternative.',
      'step.branch': 'Branch', 'branch.at': 'Branches at',
      'role.class': 'Class icon', 'title.classIcon': 'Show the class icon instead of the role icon',
    });
    if (I18N.DICT.hans) Object.assign(I18N.DICT.hans, {
      'role.class': '\u804c\u4e1a\u56fe\u6807', 'title.classIcon': '\u663e\u793a\u804c\u4e1a\u56fe\u6807\u4ee3\u66ff\u804c\u8d23\u56fe\u6807',
    });
    if (I18N.DICT.hant) Object.assign(I18N.DICT.hant, {
      'role.class': '\u8077\u696d\u5716\u793a', 'title.classIcon': '\u986f\u793a\u8077\u696d\u5716\u793a\u4ee3\u66ff\u8077\u8cac\u5716\u793a',
    });
    if (I18N.DICT.hans) Object.assign(I18N.DICT.hans, {
      'btn.branch': '\u5206\u652f', 'title.branch': '\u4ece\u6b64\u6b65\u9aa4\u5f00\u59cb\u65b0\u5206\u652f',
      'toast.branch': '\u5df2\u521b\u5efa\u5206\u652f\u3002\u7f16\u8f91\u6b64\u6b65\u9aa4\u4f5c\u4e3a\u5907\u9009\u3002',
      'step.branch': '\u5206\u652f', 'branch.at': '\u5206\u652f\u70b9',
    });
    if (I18N.DICT.hant) Object.assign(I18N.DICT.hant, {
      'btn.branch': '\u5206\u652f', 'title.branch': '\u5f9e\u6b64\u6b65\u9a5f\u958b\u59cb\u65b0\u5206\u652f',
      'toast.branch': '\u5df2\u5efa\u7acb\u5206\u652f\u3002\u7de8\u8f2f\u6b64\u6b65\u9a5f\u4f5c\u70ba\u5099\u9078\u3002',
      'step.branch': '\u5206\u652f', 'branch.at': '\u5206\u652f\u9ede',
    });
  }
  let lang = I18N.detect();
  let tool = 'select', arrowColor = ARROW_COLORS[0], showNames = true, showMoves = true;
  let markerSize = 1;
  let drawWidth = 5;
  let shapeFill = false;
  let moveWidth = 1;
  let showTeams = window.matchMedia('(max-width: 680px), (max-width: 980px) and (max-height: 520px)').matches;
  // Tips (the grey help lines in the panels) show on the first 3 visits, then hide to keep the panels short
  // (JubTse, 2026-11-22: "the UI could simplify it"). The More menu turns them back on.
  let visits = 0, tipsPref = null, speed = 'normal', followRoads = true; // followRoads: moves follow the map's roads
  try {
    const v = JSON.parse(localStorage.getItem('wgm.gvg.view') || '{}');
    if (typeof v.teams === 'boolean') showTeams = v.teams;
    if (typeof v.names === 'boolean') showNames = v.names;
    if (typeof v.markerSize === 'number' && Number.isFinite(v.markerSize)) markerSize = Math.max(0.1, Math.min(1.5, v.markerSize));
    if ([1, 3, 5, 8, 12, 20].includes(v.drawWidth)) drawWidth = v.drawWidth;
    if (typeof v.shapeFill === 'boolean') shapeFill = v.shapeFill;
    if (typeof v.moveWidth === 'number' && Number.isFinite(v.moveWidth)) moveWidth = Math.max(0.1, Math.min(3, v.moveWidth));
    if (typeof v.moves === 'boolean') showMoves = v.moves;
    if (typeof v.tips === 'boolean') tipsPref = v.tips;
    if (typeof v.visits === 'number') visits = v.visits;
    if (SPEEDS[v.speed]) speed = v.speed;
    if (typeof v.roads === 'boolean') followRoads = v.roads;
    if (I18N.DICT[v.lang]) lang = v.lang;
  } catch (e) { /* ignore */ }
  const saveView = () => { try { localStorage.setItem('wgm.gvg.view', JSON.stringify({ teams: showTeams, names: showNames, markerSize, drawWidth, shapeFill, moveWidth, moves: showMoves, tips: tipsPref, visits, speed, roads: followRoads, lang })); } catch (e) { /* ignore */ } };
  visits++; saveView();
  const showTips = () => (tipsPref != null ? tipsPref : visits <= 3);
  const tip = (html, style) => (showTips() ? '<p class="hint"' + (style ? ' style="' + style + '"' : '') + '>' + html + '</p>' : '');
  let t = I18N.make(lang);
  // Default names ("Team 1", "Enemy 2") are stored in English and shown in the viewer's language; typed names stay as typed.
  const teamName = (tm) => { const m = /^Team (\d+)$/.exec(tm.name); return m ? t('team.n', { n: m[1] }) : tm.name; };
  const enemyName = (e) => { const m = /^Enemy (\d+)$/.exec(e.name); return m ? t('enemy.n', { n: m[1] }) : e.name; };
  const targetName = (tg) => t(tg.key, tg.vars);

  // ---------- state ----------
  let doc = loadDoc();
  const canExport = !!window.GVG_ACCESS?.canExport;
  let firstVisit = !doc, preview = null;
  let branchExpanded = false;
  const branchScrollPositions = new Map();
  if (!doc) doc = GVG.emptyDoc(t);
  let S = 0; // where we are: a step index, fractional while pieces are moving
  let anim = null, last = 0;
  let sendTeam = null; // team id while the "send team" tool is active
  let placing = null; // one pending map marker, tied to the step that armed it
  let sel = null; // { k, id }
  let focusId = '';
  let drag = null;
  let undoStack = [], redoStack = [];
  let idx = {};
  let saveTimer = 0, toastTimer = 0;

  const board = $('#board');
  const plan = () => doc.plans[doc.active];
  // --- strategy tree (branching) ---
  // A plan's steps form a tree. plan.steps holds every step; plan.path is the
  // active branch from the root step down to a leaf. steps() returns that path.
  function normalizePlan(pl) {
    if (!pl || !Array.isArray(pl.steps) || !pl.steps.length) return pl;
    const byId = new Map(pl.steps.map((s) => [s.id, s]));
    const incoming = new Map(pl.steps.map(s => [s.id, 0]));
    pl.steps.forEach(s => (s.children || []).forEach(id => { if (incoming.has(id)) incoming.set(id, incoming.get(id) + 1); }));
    if ([...incoming.values()].some(n => n > 1)) {
      const graph = window.GVG_STEP_GRAPH.inspect(pl.steps);
      pl.steps.forEach(st => { st.parent = graph.incoming.get(st.id)[0] || null; });
      const path = window.GVG_STEP_GRAPH.validPath(graph, pl.path) ? pl.path : [graph.root];
      pl.path = window.GVG_STEP_GRAPH.completePath(graph, path);
      return pl;
    }
    pl.steps.forEach((s) => {
      if (!Array.isArray(s.children)) s.children = [];
      s.children = s.children.filter((id) => byId.has(id) && id !== s.id);
      if (s.parent === undefined || (s.parent !== null && !byId.has(s.parent))) s.parent = null;
    });
    pl.steps.forEach((s) => (s.children || []).forEach((cid) => { const c = byId.get(cid); if (c && c.parent !== s.id) c.parent = s.id; }));
    let path = Array.isArray(pl.path) ? pl.path.filter((id) => byId.has(id)) : [];
    let valid = path.length > 0;
    if (valid) {
      const root = byId.get(path[0]);
      if (!root || root.parent) valid = false;
      for (let i = 1; i < path.length && valid; i++) {
        const prev = byId.get(path[i - 1]), cur = byId.get(path[i]);
        if (!cur || cur.parent !== prev.id || !prev.children.includes(cur.id)) valid = false;
      }
    }
    if (!valid) {
      let root = pl.steps.find((s) => !s.parent) || pl.steps[0];
      path = [root.id];
      const seen = new Set(path);
      for (;;) {
        const cur = byId.get(path[path.length - 1]);
        const nextId = (cur.children || []).find((id) => byId.has(id) && !seen.has(id));
        if (!nextId) break;
        path.push(nextId); seen.add(nextId);
      }
    }
    pl.path = path;
    return pl;
  }
  const stepFrom = (id) => plan().steps.find((s) => s.id === id);
  const steps = () => {
    const pl = plan();
    if (!Array.isArray(pl.path) || !pl.path.length) normalizePlan(pl);
    const byId = new Map(pl.steps.map((s) => [s.id, s]));
    return pl.path.map((id) => byId.get(id)).filter(Boolean);
  };
  const here = () => clamp(Math.round(S), 0, steps().length - 1);
  const step = () => steps()[here()];
  const pathPrefix = (id) => {
    const pl = plan(); const byId = new Map(pl.steps.map((s) => [s.id, s]));
    const onPath = pl.path.indexOf(id);
    if (onPath >= 0) return pl.path.slice(0, onPath + 1);
    const search = (node, path, seen) => {
      if (!node || seen.has(node.id)) return null;
      const next = path.concat(node.id); if (node.id === id) return next;
      const visited = new Set(seen); visited.add(node.id);
      for (const child of node.children || []) { const found = search(byId.get(child), next, visited); if (found) return found; }
      return null;
    };
    const found = search(byId.get(pl.path[0]), [], new Set());
    if (found) return found;
    const out = []; let cur = byId.get(id); const seen = new Set();
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); out.unshift(cur.id); cur = cur.parent ? byId.get(cur.parent) : null; }
    return out;
  };
  const defaultTail = (id) => {
    const pl = plan(); const byId = new Map(pl.steps.map((s) => [s.id, s]));
    const out = []; let cur = byId.get(id); const seen = new Set([id]);
    while (cur) {
      const nextId = (cur.children || []).find((cid) => byId.has(cid) && !seen.has(cid));
      if (!nextId) break;
      out.push(nextId); seen.add(nextId); cur = byId.get(nextId);
    }
    return out;
  };
  const setPathTo = (id) => { const pl = plan(); pl.path = pathPrefix(id).concat(defaultTail(id)); };
  const eachDescendant = (st, fn) => {
    for (const cid of (st.children || [])) {
      const c = stepFrom(cid);
      if (c && fn(c) !== false) eachDescendant(c, fn);
    }
  };
  const propagateDescendant = (st, fn) => {
    const incoming = new Map(plan().steps.map(s => [s.id, 0]));
    plan().steps.forEach(s => (s.children || []).forEach(id => { if (incoming.has(id)) incoming.set(id, incoming.get(id) + 1); }));
    const seen = new Set([st.id]);
    const visit = cur => (cur.children || []).forEach(id => {
      if (seen.has(id) || incoming.get(id) > 1) return;
      seen.add(id); const child = stepFrom(id);
      if (child && fn(child) !== false) visit(child);
    });
    visit(st);
  };
  const subtree = (st) => { const out = [st]; propagateDescendant(st, (c) => { out.push(c); }); return out; };
  const hasConvergence = () => {
    const counts = new Map(plan().steps.map(s => [s.id, 0]));
    plan().steps.forEach(s => (s.children || []).forEach(id => { if (counts.has(id)) counts.set(id, counts.get(id) + 1); }));
    return [...counts.values()].some(n => n > 1);
  };

  function loadDoc() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (d && d.v === 2 && Array.isArray(d.plans) && d.plans.length && Array.isArray(d.teams)) return upgrade(d);
    } catch (e) { /* storage blocked or bad data: start fresh */ }
    return null;
  }
  // Bring plans saved by older versions up to date.
  function upgrade(d) {
    ensureMembers(d);
    d.plans.forEach((pl) => {
      if (window.GVG && window.GVG.linearTree) window.GVG.linearTree(pl);
      normalizePlan(pl);
      pl.steps.forEach((st) => {
        if (!st.outposts) st.outposts = { top: '', bottom: '' };
        if (!st.drawings) st.drawings = [];
        if (!st.chickens) st.chickens = {};
      });
    });
    return d;
  }
  // Older files had names typed into the team slots: turn those into guild members.
  function ensureMembers(d) {
    if (Array.isArray(d.members)) return d;
    d.members = [];
    d.teams.forEach((tm) => tm.players.forEach((p) => {
      if (p.name && !/^Player\s+\d+$/i.test(p.name)) { const m = { id: 'm' + (d.members.length + 1), name: p.name }; d.members.push(m); p.member = m.id; }
      delete p.name;
    }));
    return d;
  }
  const memberOf = (p) => (p.member && doc.members.find((m) => m.id === p.member)) || null;
  // Roles (MaslowP / thhien, 2026-11-21): set once per member, shown as a small badge on the piece.
  // GvG loadouts mix weapons freely, so this is the commander's call, not taken from the bot's PvE profiles.
  const ROLES = {
    tank: { color: '#475569', glyph: '<path d="M0 -5.6 L4.6 -3.6 V0.4 C4.6 3.4 2.2 5 0 6 C-2.2 5 -4.6 3.4 -4.6 0.4 V-3.6 Z" fill="#fff"/>' },
    healer: { color: '#15803d', glyph: '<path d="M-1.7 -5.2 H1.7 V-1.7 H5.2 V1.7 H1.7 V5.2 H-1.7 V1.7 H-5.2 V-1.7 H-1.7 Z" fill="#fff"/>' },
    dps: { color: '#b91c1c', glyph: '<path d="M-4.2 4.2 L4 -4" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="M-4.3 0.6 L-0.6 4.3" stroke="#fff" stroke-width="2" stroke-linecap="round"/>' },
  };
  const ROLE_KEYS = ['tank', 'healer', 'dps'];
  const roleOf = (p) => { const m = memberOf(p); return (m && ROLES[m.role] && m.role) || ''; };
  const roleBadge = (role, x, y, r) => '<g transform="translate(' + x + ' ' + y + ')"><circle r="' + r + '" fill="' + ROLES[role].color + '" stroke="#fff" stroke-width="1.5"/><g transform="scale(' + (r / 8).toFixed(3) + ')">' + ROLES[role].glyph + '</g></g>';
  const roleIcon = (role, size) => '<svg class="role-ic" width="' + (size || 16) + '" height="' + (size || 16) + '" viewBox="-9 -9 18 18" aria-hidden="true"><circle r="8.2" fill="' + ROLES[role].color + '"/>' + ROLES[role].glyph + '</svg>';
  const slotName = (tm, p) => { const m = memberOf(p); return m ? m.name : t('slot.n', { n: tm.players.indexOf(p) + 1 }); };
  const teamOfMember = (mid) => doc.teams.find((tm) => tm.players.some((p) => p.member === mid)) || null;
  // Bulwark guards (owner, 2026-11-22): before the match the commander puts 3 players from any team on each of our 3
  // Bulwarks (9 in all). Guards stay at their tower when their team is sent or dragged. Kept per plan.
  const GUARD_BWS = ['bT', 'bM', 'bB'];
  function guards() {
    const pl = plan();
    if (!pl.guards) pl.guards = {};
    GUARD_BWS.forEach((b) => { if (!Array.isArray(pl.guards[b])) pl.guards[b] = ['', '', '']; });
    return pl.guards;
  }
  // the tower a player is assigned to guard (the pickers), whatever state the tower is in
  const assignedTower = (pid) => { const g = plan().guards; if (!pid || !g) return ''; return GUARD_BWS.find((b) => (g[b] || []).includes(pid)) || ''; };
  // a guard only while their tower stands: from the step it falls they are back in their team (owner, 2026-11-22)
  const guardOf = (pid, s) => { const b = assignedTower(pid); return b && bulwarkUp(b, s === undefined ? S : s) ? b : ''; };
  const movers = (tm) => tm.players.filter((p) => !guardOf(p.id)); // the players a team move takes along
  function setGuard(bw, i, pid) {
    const g = guards();
    snapshot();
    GUARD_BWS.forEach((b) => { g[b] = g[b].map((x) => (x === pid ? '' : x)); });
    g[bw][i] = pid || '';
    if (pid) {
      // stand the guard next to the tower in this step (and later steps that still had the old spot)
      const tg = TARGETS.find((x) => x.id === 'bw-' + bw);
      if (tg) setPos(pid, ringAround(tg, 3, [W / 2, H / 2])[i]);
    }
    commit();
  }
  // Once the round starts the guards of a tower move as their own squad, apart from the teams leaving base (owner,
  // 2026-11-22). A "unit" is whatever moves as one: a team (without its guards) or one tower's guard squad (id 'g-bT').
  const SQUAD_COLOR = '#1e40af';
  function unitById(id) {
    if (!id) return null;
    if (id.startsWith('g-')) {
      const bw = id.slice(2); if (!GUARD_BWS.includes(bw)) return null;
      const g = plan().guards || {}, ids = bulwarkUp(bw) ? (g[bw] || []).filter((pid) => pid && idx[pid]) : []; // no squad once the tower is down
      // guards often split up (some go top, some bottom), so a squad starts unlinked: dragging moves one guard, Send
      // or 7-9 still move the whole squad (owner, 2026-11-22: "Remove guards link by default")
      return { id, bw, squad: true, name: t('squad.' + bw), color: SQUAD_COLOR, ids, linked: !!(plan().guardLink && plan().guardLink[bw] === true) };
    }
    const tm = doc.teams.find((x) => x.id === id); if (!tm) return null;
    return { id, tm, name: teamName(tm), color: tm.color, ids: movers(tm).map((p) => p.id), linked: !!tm.linked };
  }
  const squads = () => GUARD_BWS.map((b) => unitById('g-' + b)).filter((u) => u.ids.length);
  const unitOf = (pid) => { const b = guardOf(pid); if (b) return unitById('g-' + b); const i = idx[pid]; return i && i.team ? unitById(i.team.id) : null; };
  // three pickers for one Bulwark, used on the Bulwark panel and the Team setup page
  function guardPickers(bw) {
    const g = guards();
    return '<div class="guard-picks">' + g[bw].map((cur, i) => '<select class="field" data-act="guard" data-id="' + bw + '" data-v="' + i + '" aria-label="' + esc(t('guard.pick')) + ' ' + (i + 1) + '">' +
      '<option value="">' + esc(t('guard.pick')) + '</option>' +
      doc.teams.map((tm) => '<optgroup label="' + esc(teamName(tm)) + '">' + tm.players.filter((p) => memberOf(p) || p.id === cur).map((p) => {
        const other = assignedTower(p.id);
        return '<option value="' + p.id + '"' + (p.id === cur ? ' selected' : '') + '>' + esc(slotName(tm, p)) + (other && other !== bw ? '  (' + esc(t('bw.' + other)) + ')' : '') + '</option>';
      }).join('') + '</optgroup>').join('') + '</select>').join('') + '</div>';
  }
  let pendingWorkspace=null;
  function flushWorkspace() {
    if(!pendingWorkspace) return;
    try { localStorage.setItem(STORE, JSON.stringify(pendingWorkspace)); pendingWorkspace=null; }
    catch (e) { toast(t('file.storage')); }
  }
  window.addEventListener('pagehide',flushWorkspace);
  function saveSoon() {
    if (preview || firstVisit) return;
    clearTimeout(saveTimer);
    pendingWorkspace=doc;
    saveTimer=setTimeout(flushWorkspace,300);
  }
  function startScreen() {
    const box = $('#start');
    const action = (id,key,hint,icon) => '<button id="start-'+id+'" data-act="start-'+id+'">'+icon+
      '<span><b>'+esc(t('start.'+key))+'</b><small>'+esc(t('start.'+hint))+'</small></span></button>';
    box.innerHTML = '<small>'+esc(t('start.caption'))+'</small><h2 id="start-title">'+esc(t('start.title'))+'</h2>'+
      action('plan','create','blank',lineIcon('M12 4v16M4 12h16'))+action('demo','demo','example',ICON.play)+
      '<button id="start-aethersea-demo" data-act="load-aethersea-demo">' + ICON.play + '<span><b>Load Aethersea Demo</b><small>Replace the workspace with the Aethersea plan.</small></span></button>' +
      action('open','open','file',lineIcon('M3 6h7l2 3h9v11H3zM3 11h18'))+
      '<p id="start-info" role="status">'+esc(t('start.local'))+'</p>';
    box.showModal();
  }
  function switchBoard() {
    S=0; sel=null; focusId=''; sendTeam=null; tool='select'; drag=null;
    openTeams.clear(); membersOpen=false;
    setSheet(narrow()?'':'roster');
    reindex(); zoomFit(); render();
  }
  // A demo or a named guild file has its own board and undo history.
  function openPreview(next, kind) {
    stop();
    next = upgrade(next);
    preview={kind,doc,S,undoStack,redoStack,focusId};
    doc=next; undoStack=[]; redoStack=[];
    switchBoard();
    if (kind==='guild' && narrow()) setSheet('roster');
  }
  function leavePreview() {
    stop();
    const old=preview;
    preview=null; doc=old.doc; undoStack=old.undoStack; redoStack=old.redoStack;
    switchBoard();
    S=old.S; focusId=old.focusId; render();
    if (firstVisit) startScreen();
  }
  function reindex() {
    idx = {};
    doc.teams.forEach((tm) => tm.players.forEach((p,j) => {
      const member=memberOf(p);
      idx[p.id] = {id:p.id,name:member?member.name:'T'+tm.id.slice(1)+'–'+(j+1),slot:j+1,empty:!member,role:roleOf(p),kind:'player',team:tm,color:tm.color};
    }));
    doc.enemies.forEach((e) => { idx[e.id] = { id: e.id, name: enemyName(e), kind: 'enemy', color: SIDES.red.color }; });
  }
  function toast(msg) {
    const el = $('#toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2000);
  }

  // ---------- reading the board at a (possibly fractional) step ----------
  function posAt(id, s) {
    if (s === undefined) s = S;
    const n = steps().length, a = clamp(Math.floor(s + 1e-9), 0, n - 1), f = s - a;
    const pa = steps()[a].pos[id];
    if (f < 1e-6 || a >= n - 1) return pa ? pa.slice() : null;
    const pb = steps()[a + 1].pos[id];
    if (pa && pb) return pointAlong(route(pa, pb), ease(f)); // pieces walk the roads between steps
    if (pa) return f < 0.5 ? pa.slice() : null;
    if (pb) return f >= 0.5 ? pb.slice() : null;
    return null;
  }
  // ---------- routes along the roads ----------
  // Moves follow the map's roads instead of a straight line through buildings (owner, 2026-11-22: "newer players may
  // assume they have to go across the map in a straight line"). roads.js is a walking grid built from the map art:
  // roads cost 1, open ground costs more, water is blocked. The cheapest path is found with A*, then smoothed.
  const ROADS = window.GVG_ROADS || null;
  let roadCost = null;
  if (ROADS) {
    roadCost = new Uint8Array(ROADS.cols * ROADS.rows);
    const codes = { r: 1, g: ROADS.ground, x: 0 };
    ROADS.rle.split('|').forEach((row, y) => {
      let x = 0; const re = /(\d*)([rgx])/g; let m;
      while ((m = re.exec(row))) { const k = m[1] ? +m[1] : 1; for (let i = 0; i < k; i++) roadCost[y * ROADS.cols + x++] = codes[m[2]]; }
    });
  }
  const routeCache = new Map();
  let aG = null, aStamp = null, aFrom = null, aGen = 0; // A* buffers, reused between searches
  function route(a, b) {
    if (!roadCost || !followRoads || dist(a, b) < 50) return [a, b];
    const key = Math.round(a[0]) + ',' + Math.round(a[1]) + '>' + Math.round(b[0]) + ',' + Math.round(b[1]);
    const hit = routeCache.get(key); if (hit) return hit;
    const { cols, rows, cell } = ROADS, N = cols * rows;
    const ci = (p) => clamp(Math.floor(p[1] / cell), 0, rows - 1) * cols + clamp(Math.floor(p[0] / cell), 0, cols - 1);
    const s = ci(a), goal = ci(b), gx = goal % cols, gy = (goal / cols) | 0;
    if (!aG) { aG = new Float64Array(N); aStamp = new Uint32Array(N); aFrom = new Int32Array(N); }
    aGen++;
    const heapF = [], heapI = [];
    const push = (f, i) => { let k = heapF.length; heapF.push(f); heapI.push(i); while (k > 0) { const p = (k - 1) >> 1; if (heapF[p] <= f) break; heapF[k] = heapF[p]; heapI[k] = heapI[p]; k = p; } heapF[k] = f; heapI[k] = i; };
    const pop = () => { const top = heapI[0], lf = heapF.pop(), li = heapI.pop(); const n = heapF.length; if (n) { let k = 0; for (;;) { let c = 2 * k + 1; if (c >= n) break; if (c + 1 < n && heapF[c + 1] < heapF[c]) c++; if (heapF[c] >= lf) break; heapF[k] = heapF[c]; heapI[k] = heapI[c]; k = c; } heapF[k] = lf; heapI[k] = li; } return top; };
    const h = (i) => { const dx = Math.abs(i % cols - gx), dy = Math.abs(((i / cols) | 0) - gy); return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy); };
    aStamp[s] = aGen; aG[s] = 0; aFrom[s] = -1; push(h(s), s);
    let found = false;
    while (heapF.length) {
      const i = pop();
      if (i === goal) { found = true; break; }
      const x = i % cols, y = (i / cols) | 0, gi = aG[i];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const j = ny * cols + nx, c = j === goal ? 1 : roadCost[j]; if (!c) continue;
        const ng = gi + c * (dx && dy ? 1.4142 : 1);
        if (aStamp[j] === aGen && ng >= aG[j]) continue;
        aStamp[j] = aGen; aG[j] = ng; aFrom[j] = i; push(ng + h(j), j);
      }
    }
    let pts;
    if (!found) pts = [a, b];
    else {
      const cells = []; for (let i = goal; i !== -1; i = aFrom[i]) cells.push([(i % cols + 0.5) * cell, (((i / cols) | 0) + 0.5) * cell]);
      cells.reverse(); cells[0] = a.slice(); cells[cells.length - 1] = b.slice();
      pts = smoothPath(simplifyPath(cells, cell * 1.2));
      // a short hop that would need a long way round (e.g. inside one block) stays straight
      let len = 0; for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
      const straight = dist(a, b);
      if (straight < 200 && len > straight * 2.5) pts = [a, b];
    }
    if (routeCache.size > 600) routeCache.clear();
    routeCache.set(key, pts);
    return pts;
  }
  // Ramer-Douglas-Peucker: drop the grid steps, keep the corners
  function simplifyPath(p, tol) {
    if (p.length < 3) return p;
    const [a, b] = [p[0], p[p.length - 1]], L = dist(a, b) || 1;
    let worst = 0, wi = 0;
    for (let i = 1; i < p.length - 1; i++) { const d = Math.abs((b[0] - a[0]) * (a[1] - p[i][1]) - (a[0] - p[i][0]) * (b[1] - a[1])) / L; if (d > worst) { worst = d; wi = i; } }
    if (worst <= tol) return [a, b];
    return simplifyPath(p.slice(0, wi + 1), tol).slice(0, -1).concat(simplifyPath(p.slice(wi), tol));
  }
  // Chaikin corner cutting (twice), keeping both ends, so turns read as curves on the road
  function smoothPath(p) {
    for (let it = 0; it < 2 && p.length > 2; it++) {
      const q = [p[0]];
      for (let i = 0; i < p.length - 1; i++) {
        const [x0, y0] = p[i], [x1, y1] = p[i + 1];
        if (i > 0) q.push([x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25]);
        if (i < p.length - 2) q.push([x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75]);
      }
      q.push(p[p.length - 1]); p = q;
    }
    return p;
  }
  // the point a fraction f (0-1) of the way along a path
  function pointAlong(p, f) {
    if (p.length === 2) return [lerp(p[0][0], p[1][0], f), lerp(p[0][1], p[1][1], f)];
    let total = 0; for (let i = 1; i < p.length; i++) total += dist(p[i - 1], p[i]);
    let want = total * f;
    for (let i = 1; i < p.length; i++) {
      const seg = dist(p[i - 1], p[i]);
      if (want <= seg || i === p.length - 1) { const g = seg ? clamp(want / seg, 0, 1) : 0; return [lerp(p[i - 1][0], p[i][0], g), lerp(p[i - 1][1], p[i][1], g)]; }
      want -= seg;
    }
    return p[p.length - 1].slice();
  }

  const atStep = (s) => steps()[clamp(Math.floor((s === undefined ? S : s) + 1e-9), 0, steps().length - 1)];
  const isDown = (id, s) => !!atStep(s).down[id];
  // Chickens (owner, 2026-11-22): a battlefield item the commander buys and players pick up and use, at any time in the
  // match. Kept per step like "down": set from a step on, cleared from the step it's used.
  const hasChicken = (id, s) => !!(atStep(s).chickens || {})[id];
  // our own little chicken drawing (body, head, red comb, beak, tail) in a -9..9 box
  const CHICKEN = '<path d="M-5 0.8 L-7 -1.6 L-5.6 2" fill="#fff" stroke="#111" stroke-width="0.9" stroke-linejoin="round"/>' +
    '<ellipse cx="-0.8" cy="1.8" rx="4.7" ry="3.7" fill="#fff" stroke="#111" stroke-width="0.9"/>' +
    '<circle cx="2.6" cy="-2.3" r="2.4" fill="#fff" stroke="#111" stroke-width="0.9"/>' +
    '<path d="M1.3 -4.4 q0.6 -1.9 1.5 -0.5 q0.9 -1.5 1.4 0.4 Z" fill="#dc2626"/>' +
    '<path d="M4.8 -2.6 L6.9 -1.8 L4.8 -1.1 Z" fill="#f59e0b" stroke="#111" stroke-width="0.5"/>' +
    '<circle cx="3.1" cy="-2.6" r="0.5" fill="#111"/>';
  const chickenBadge = (x, y, r) => '<g transform="translate(' + x + ' ' + y + ')"><circle r="' + r + '" fill="#fbbf24" stroke="#fff" stroke-width="1.5"/><g transform="scale(' + (r / 8.5).toFixed(3) + ')">' + CHICKEN + '</g></g>';
  const chickenIcon = (size) => '<svg class="role-ic" width="' + size + '" height="' + size + '" viewBox="-9 -9 18 18" aria-hidden="true"><circle r="8.6" fill="#fbbf24"/>' + CHICKEN + '</svg>';
  const gooseAlive = (side, s) => atStep(s).geese[side] !== false;
  const bulwarkUp = (id, s) => atStep(s).bulwarks[id] !== false;
  const bossAt = (gate, s) => atStep(s).bosses[gate] || '';
  const outpostAt = (id, s) => (atStep(s).outposts || {})[id] || '';

  function treeIn(i, side) {
    const st = steps()[i];
    if (st.geese[side] !== false) return null; // a tree only exists once its Goose is dead
    const r = st.trees[side], g = TEMPLATE.geese[side];
    if (!r) return { side, s: 'ground', x: g[0], y: g[1], slow: false };
    if (r.s === 'carried') {
      const p = st.pos[r.by];
      return p ? { side, s: 'carried', by: r.by, x: p[0], y: p[1], slow: !!r.slow } : { side, s: 'ground', x: g[0], y: g[1], slow: false };
    }
    return { side, s: 'ground', x: r.x, y: r.y, slow: !!r.slow };
  }
  function treeAt(side, s) {
    if (s === undefined) s = S;
    const n = steps().length, a = clamp(Math.floor(s + 1e-9), 0, n - 1), f = s - a;
    const A = treeIn(a, side);
    if (f < 1e-6 || a >= n - 1 || !A) return A;
    const B = treeIn(a + 1, side);
    if (!B) return A;
    let x, y;
    if (A.s === 'carried' && B.s === 'carried' && A.by === B.by) { const p = posAt(A.by, s) || [A.x, A.y]; x = p[0]; y = p[1]; }
    else { const e = ease(f); x = lerp(A.x, B.x, e); y = lerp(A.y, B.y, e); }
    const late = f >= 0.5 ? B : A;
    return { side, s: late.s, by: late.by, x, y, slow: late.slow };
  }
  function trailOf(side, s) {
    const pts = [];
    for (let i = 0; i <= Math.floor(s + 1e-9) && i < steps().length; i++) { const t = treeIn(i, side); if (t) pts.push([t.x, t.y]); }
    const c = treeAt(side, s); if (c) pts.push([c.x, c.y]);
    return pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]) > 0.5);
  }
  function carrying(id) { return ['blue', 'red'].map((sd) => treeIn(here(), sd)).find((t) => t && t.s === 'carried' && t.by === id) || null; }

  // How pieces got into step k. Each arrow has a `view`: 'team' arrows show in team view, 'player' arrows otherwise.
  // Player view: the players of a unit who moved the same way get ONE thick arrow; anyone who went elsewhere gets a
  // thin one; players who stayed get none. (Before 2026-11-22 the arrow ran between the middle of the WHOLE team, so
  // when only part of a team moved it was short and the movers also got their own lines: the "third leg" the owner
  // saw.)
  function movesInto(k) {
    if (k < 1 || k >= steps().length) return [];
    const A = steps()[k - 1], B = steps()[k], out = [];
    const SAME = 120; // two moves count as "the same way" when they end within this of each other (start-aligned)
    // every unit: the teams (without their guards) and each tower's guard squad
    doc.teams.map((tm) => unitById(tm.id)).concat(squads()).forEach((u) => {
      const pairs = u.ids.map((id) => ({ id, a: A.pos[id], b: B.pos[id] })).filter((x) => x.a && x.b);
      if (!pairs.length) return;
      // team view: the unit marker sits in the middle of all its players, so its arrow follows that middle
      const ca = centroid(pairs.map((x) => x.a)), cb = centroid(pairs.map((x) => x.b));
      if (dist(ca, cb) > 30) out.push({ a: ca, b: cb, color: u.color, w: 7, view: 'team' });
      // player view: split the players who moved into groups that went the same way (a team can split, e.g. two go
      // top and three go bottom); each group of 2+ gets one arrow, a player on their own gets a thin one
      const movers = pairs.filter((x) => dist(x.a, x.b) >= 24);
      const d = (x) => [x.b[0] - x.a[0], x.b[1] - x.a[1]];
      let left = movers.slice();
      const grouped = new Set();
      while (left.length > 1) {
        let group = [];
        left.forEach((x) => {
          const dx = d(x), g = left.filter((y) => { const dy = d(y); return Math.hypot(dy[0] - dx[0], dy[1] - dx[1]) < SAME; });
          if (g.length > group.length) group = g;
        });
        if (group.length < 2) break;
        out.push({ a: centroid(group.map((x) => x.a)), b: centroid(group.map((x) => x.b)), color: u.color, w: 7, view: 'player' });
        group.forEach((x) => grouped.add(x));
        left = left.filter((x) => !grouped.has(x));
      }
      movers.forEach((x) => {
        // "View as player" always shows that player's own line, even inside a group
        if (grouped.has(x) && focusId !== x.id) return;
        out.push({ a: x.a, b: x.b, color: u.color, w: 3.5, id: x.id, view: 'player' });
      });
    });
    doc.enemies.forEach((e) => { const a = A.pos[e.id], b = B.pos[e.id]; if (a && b && dist(a, b) > 24) out.push({ a, b, color: SIDES.red.color, w: 3.5, id: e.id, view: 'any' }); });
    return out;
  }
  function eventsAt(i) {
    const st = steps()[i], ev = [];
    for (const skill of st.skills || []) ev.push({text:skill,c:'#b4d4ff'});
    TEMPLATE.gates.forEach((g) => { if (st.bosses[g.id] === 'up') ev.push({ text: t('ev.bossUp.' + g.id), c: '#f59e0b' }); });
    if (st.at != null) {
      const at = st.at;
      TEMPLATE.bossWindows.forEach((b, bi) => { if (at <= b.from && at > b.to) ev.push({ text: t('ev.bossWindow', { name: t('bosswin.' + (bi + 1)), from: fmt(b.from), to: fmt(b.to) }), c: '#f59e0b' }); });
      if (at <= TEMPLATE.halfTime && at > TEMPLATE.halfTime - 60) ev.push({ text: t('ev.half'), c: '#8b5cf6' });
      if (at < MATCH && at % TEMPLATE.mobEvery === 0) ev.push({ text: t('ev.mobs'), c: '#9ca3af' });
    }
    return ev;
  }

  // ---------- changing the plan ----------
  function snapshot() { undoStack.push(JSON.stringify(doc)); if (undoStack.length > 150) undoStack.shift(); redoStack = []; }
  function commit() { saveSoon(); render(); }
  const samePos = (a, b) => (!a && !b) || (a && b && dist(a, b) < 0.5);
  // Set a position in the current step and carry it into descendant steps (along
  // every branch) that still had the old one.
  function setPos(id, p, k, old) {
    if (k === undefined) k = here();
    const list = steps();
    if (old === undefined) old = list[k].pos[id];
    const apply = (st) => { if (p) st.pos[id] = R(p); else delete st.pos[id]; };
    apply(list[k]);
    propagateDescendant(list[k], (c) => {
      if (!samePos(c.pos[id], old)) return false;
      apply(c);
    });
  }
  function setState(field, key, val) {
    const list = steps(), k = here();
    const norm = (v) => JSON.stringify(v === undefined ? null : v);
    const old = norm(list[k][field][key]);
    const apply = (st) => { st[field][key] = copy(val); };
    apply(list[k]);
    propagateDescendant(list[k], (c) => {
      if (norm(c[field][key]) !== old) return false;
      apply(c);
    });
  }
  function setBoss(gate,value) {
    const other = gate==='top'?'bottom':'top';
    const cur = step();
    const old=cur.bosses[gate], previousOther=cur.bosses[other];
    const apply = (gates) => {
      // A later explicit spawn at the other gate ends this run.
      if (value==='up' && gates[other]==='up') gates[other]='';
      gates[gate]=value;
    };
    apply(cur.bosses);
    propagateDescendant(cur, (c) => {
      const gates=c.bosses;
      if (gates[gate]!==old || (value==='up' && gates[other]!==previousOther)) return false;
      apply(gates);
    });
  }
  function fixConflicts(workspace) {
    let found=false;
    for (const pl of workspace.plans) for (const st of pl.steps) {
      if (st.bosses.top==='up' && st.bosses.bottom==='up') {
        st.bosses={top:'',bottom:''}; found=true;
      }
    }
    return found;
  }
  function nearestTarget(p, r, snapping) {
    let best = null, bd = r;
    TARGETS.forEach((t) => {
      if (snapping && t.kind === 'bulwark' && !bulwarkUp(t.id.slice(3), here())) return;
      const d = dist(p, t.at); if (d < bd) { bd = d; best = t; }
    });
    return best;
  }
  // Five spots around a target, the first one facing where the team comes from.
  function ringAround(t, count, from) {
    const r = t.kind === 'gate' || t.kind === 'goose' || t.kind === 'outpost' ? 54 : 46;
    const a0 = from ? Math.atan2(from[1] - t.at[1], from[0] - t.at[0]) : -Math.PI / 2;
    const out = [];
    for (let i = 0; i < count; i++) { const a = a0 + (i * 2 * Math.PI) / count; out.push([clamp(t.at[0] + Math.cos(a) * r, 20, W - 20), clamp(t.at[1] + Math.sin(a) * r, 20, H - 20)]); }
    return out;
  }
  function freeSlot(t, p, skip) {
    const slots = [];
    for (let i = 0; i < 6; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 3; slots.push([t.at[0] + Math.cos(a) * 40, t.at[1] + Math.sin(a) * 40]); }
    const taken = (q) => Object.keys(step().pos).some((id) => id !== skip && dist(step().pos[id], q) < 18);
    const free = slots.filter((q) => !taken(q));
    if (!free.length) return p;
    return free.sort((a, b) => dist(a, p) - dist(b, p))[0];
  }
  // Move a whole team: onto a target it forms a ring, anywhere else it keeps its shape.
  function sendTeamTo(u, p) {
    if (!u) return;
    const st = step(), ids = u.ids; // a team leaves its Bulwark guards behind; a guard squad moves on its own
    if (!ids.length) return;
    const have = ids.filter((id) => st.pos[id]);
    const from = have.length ? centroid(have.map((id) => st.pos[id])) : null;
    const tg = nearestTarget(p, 70, true);
    if (u.tm && tg) setObjective(u.tm.id, tg.id);
    let spots;
    if (tg) spots = ringAround(tg, ids.length, from);
    else {
      const c = from || p;
      spots = ids.map((id, i) => {
        const q = st.pos[id];
        const off = q ? [q[0] - c[0], q[1] - c[1]] : [(i - 2) * 40, 0];
        return [clamp(p[0] + off[0], 15, W - 15), clamp(p[1] + off[1], 15, H - 15)];
      });
    }
    ids.forEach((id, i) => setPos(id, spots[i]));
    toast(u.name + ' → ' + (tg ? targetName(tg) : t('toast.newSpot')));
  }
  function makeChildStep(cur) {
    const n = copy(cur);
    n.id = uid('s'); n.label = ''; n.at = null; n.arrows = []; n.notes = []; n.drawings = [];
    delete n.instruction;
    delete n.skills; delete n.props;
    n.parent = cur.id; n.children = [];
    return n;
  }
  function addStep() {
    const pl = plan();
    const k = here(), cur = steps()[k];
    const n = makeChildStep(cur);
    const nextOnPath = steps()[k + 1];
    // Plain continuation: if the current step only leads to the next step on the
    // active path, insert the new step between them (same as the original planner).
    if (nextOnPath && (cur.children || []).length === 1 && cur.children[0] === nextOnPath.id) {
      n.children = [nextOnPath.id];
      nextOnPath.parent = n.id;
      cur.children = [n.id];
      pl.steps.push(n);
      const idx = pl.path.indexOf(cur.id);
      if (idx >= 0) pl.path.splice(idx + 1, 0, n.id);
      S = k + 1;
    } else {
      cur.children = cur.children || [];
      cur.children.push(n.id);
      pl.steps.push(n);
      pl.path = pathPrefix(cur.id).concat([n.id]);
      S = k + 1;
    }
    toast(t('toast.newStep', { n: k + 2 }));
  }
  function branchStep() {
    const pl = plan();
    const k = here(), cur = steps()[k];
    const n = makeChildStep(cur);
    cur.children = cur.children || [];
    cur.children.push(n.id);
    n.label = t('step.branch') + ' ' + (cur.children.length);
    pl.steps.push(n);
    pl.path = pathPrefix(cur.id).concat([n.id]);
    S = k + 1;
    toast(t('toast.branch'));
  }
  function copyStep() {
    const pl = plan(), k = here(), cur = steps()[k], next = steps()[k + 1];
    const duplicate = copy(cur);
    duplicate.id = uid('s');
    duplicate.label = (cur.label || t('step.n', { n: k + 1 })) + ' (copy)';
    duplicate.parent = cur.id;
    duplicate.children = next ? [next.id] : [];
    if (next) {
      const i = cur.children.indexOf(next.id);
      if (i >= 0) cur.children[i] = duplicate.id;
      next.parent = duplicate.id;
    } else {
      cur.children.push(duplicate.id);
    }
    pl.steps.push(duplicate);
    pl.path.splice(k + 1, 0, duplicate.id);
    S = k + 1;
  }
  function swapPathSteps(k) {
    const pl = plan();
    const list = steps();
    if (k < 0 || k >= list.length - 1) return false;
    const X = list[k], Y = list[k + 1];
    const P = X.parent ? stepFrom(X.parent) : null;
    const Z = list[k + 2] || null;
    const oldXKids = (X.children || []).slice();
    const oldYKids = (Y.children || []).slice();
    if (P) { const i = P.children.indexOf(X.id); if (i >= 0) P.children[i] = Y.id; }
    Y.parent = P ? P.id : null;
    Y.children = [X.id].concat(oldYKids.filter((id) => !Z || id !== Z.id));
    X.parent = Y.id;
    X.children = (Z ? [Z.id] : []).concat(oldXKids.filter((id) => id !== Y.id));
    if (Z) Z.parent = X.id;
    const i = pl.path.indexOf(X.id), j = pl.path.indexOf(Y.id);
    if (i >= 0 && j >= 0) { pl.path[i] = Y.id; pl.path[j] = X.id; }
    return true;
  }
  function deleteStep() {
    const pl = plan();
    if (pl.steps.length < 2) return false;
    const k = here(), cur = steps()[k];
    const parent = cur.parent ? stepFrom(cur.parent) : null;
    const kids = (cur.children || []).slice();
    if (parent) {
      const pos = parent.children.indexOf(cur.id);
      if (pos >= 0) parent.children.splice(pos, 1);
    }
    // Promote children: first child takes the deleted step's place; other children
    // become branches of the promoted child so they stay reachable.
    if (kids.length) {
      const first = stepFrom(kids[0]);
      if (first) {
        first.parent = parent ? parent.id : null;
        if (parent) parent.children.push(first.id);
        if (kids.length > 1) {
          kids.slice(1).forEach((cid) => {
            const c = stepFrom(cid);
            if (c) { c.parent = first.id; first.children = first.children || []; if (!first.children.includes(cid)) first.children.push(cid); }
          });
        }
      }
    }
    pl.steps = pl.steps.filter((s) => s.id !== cur.id);
    if (!pl.steps.length) {
      const st = window.GVG.blankStep('');
      pl.steps = [st]; pl.path = [st.id]; S = 0; sel = null;
      return true;
    }
    const nextId = kids.length ? kids[0] : (parent ? parent.id : pl.steps[0].id);
    setPathTo(nextId);
    const path = pathPrefix(nextId);
    S = clamp(path.length - 1, 0, steps().length - 1);
    sel = null;
    return true;
  }
  function goBranch(id) {
    if (!stepFrom(id)) return;
    stop();
    setPathTo(id);
    S = clamp(pathPrefix(id).length - 1, 0, steps().length - 1);
    sel = null;
    commit();
  }
  function tokenUnder(p, skip) {
    let best = null, bd = 26;
    for (const id in step().pos) {
      if (id === skip || isDown(id) || !idx[id]) continue;
      const d = dist(p, step().pos[id]); if (d < bd) { bd = d; best = id; }
    }
    return best;
  }
  function validateSel() {
    if (!sel) return;
    const st = step();
    const ok = {
      token: () => !!idx[sel.id],
      team: () => !!unitById(sel.id),
      tree: () => !!treeIn(here(), sel.id),
      arrow: () => st.arrows.some((a) => a.id === sel.id),
      drawing: () => (st.drawings || []).some((d) => d.id === sel.id),
      note: () => st.notes.some((n) => n.id === sel.id),
      prop: () => (st.props || []).some(m=>m.id===sel.id),
    }[sel.k];
    if (ok && !ok()) sel = null;
  }

  // ---------- drawing the board ----------
  function pagoda(x, y, c, down) {
    const f = down ? '#7b808a' : c;
    return '<g transform="translate(' + x + ' ' + y + ')"' + (down ? ' opacity="0.6"' : '') + '>' +
      '<ellipse cx="0" cy="20" rx="17" ry="5" fill="rgba(0,0,0,0.25)"/>' +
      '<path d="M-16 -4 L0 -21 L16 -4 Z" fill="' + f + '" stroke="#111" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M-13 6 L0 -8 L13 6 Z" fill="' + f + '" stroke="#111" stroke-width="2" stroke-linejoin="round"/>' +
      '<rect x="-8" y="4" width="16" height="15" rx="2" fill="' + f + '" stroke="#111" stroke-width="2"/>' +
      (down ? '<path d="M-14 -12 L14 16 M14 -12 L-14 16" stroke="#111" stroke-width="4" stroke-linecap="round"/>' : '') + '</g>';
  }
  function gooseIcon(x, y, c, dead) {
    const f = dead ? '#7b808a' : c;
    return '<g transform="translate(' + x + ' ' + y + ')"' + (dead ? ' opacity="0.6"' : '') + '>' +
      '<ellipse cx="0" cy="18" rx="18" ry="5" fill="rgba(0,0,0,0.25)"/>' +
      '<path d="M7 4 C10 -4 6 -9 9 -15" stroke="#111" stroke-width="8.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M7 4 C10 -4 6 -9 9 -15" stroke="' + f + '" stroke-width="5" fill="none" stroke-linecap="round"/>' +
      '<ellipse cx="-2" cy="7" rx="15" ry="9.5" fill="' + f + '" stroke="#111" stroke-width="2"/>' +
      '<circle cx="10" cy="-16" r="5.5" fill="' + f + '" stroke="#111" stroke-width="2"/>' +
      '<path d="M15 -18 L22 -15.5 L15 -13 Z" fill="#f59e0b" stroke="#111" stroke-width="1.2"/>' +
      (dead ? '<path d="M-14 -10 L14 16 M14 -10 L-14 16" stroke="#111" stroke-width="4" stroke-linecap="round"/>' : '') + '</g>';
  }
  function treeIcon(x, y, side, scale) {
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + scale + ')">' +
      '<circle r="18" fill="' + SIDES[side].color + '" stroke="#111" stroke-width="2.5"/>' +
      '<rect x="-2.5" y="1" width="5" height="11" rx="1" fill="#7a4a21"/>' +
      '<circle cx="-6" cy="1" r="6" fill="#15803d" stroke="#0b3d1c" stroke-width="1.2"/>' +
      '<circle cx="6" cy="1" r="6" fill="#15803d" stroke="#0b3d1c" stroke-width="1.2"/>' +
      '<circle cx="0" cy="-5" r="8.5" fill="#22c55e" stroke="#0b3d1c" stroke-width="1.2"/></g>';
  }
  function star(x, y, r, fill) {
    let d = '';
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
      d += (i ? 'L' : 'M') + (x + Math.cos(a) * rr).toFixed(1) + ' ' + (y + Math.sin(a) * rr).toFixed(1);
    }
    return '<path d="' + d + 'Z" fill="' + fill + '" stroke="#111" stroke-width="2" stroke-linejoin="round"/>';
  }
  function label(x, y, text, size, fill) {
    return '<text x="' + x + '" y="' + y + '" text-anchor="middle" font-size="' + size + '" font-weight="700" fill="' + (fill || '#fff') +
      '" stroke="#111" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke">' + esc(text) + '</text>';
  }
  function arrowSvg(a, b, color, opts) {
    opts = opts || {};
    const w = opts.w || 5.5, L = dist(a, b) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, nx = -uy, ny = ux;
    const hl = 12 + w * 1.8, hw = 6 + w * 0.9;
    const base = [b[0] - ux * hl, b[1] - uy * hl];
    const head = b[0] + ',' + b[1] + ' ' + (base[0] + nx * hw) + ',' + (base[1] + ny * hw) + ' ' + (base[0] - nx * hw) + ',' + (base[1] - ny * hw);
    const end = [b[0] - ux * hl * 0.6, b[1] - uy * hl * 0.6];
    const line = (sw, col, extra) => '<line x1="' + a[0].toFixed(1) + '" y1="' + a[1].toFixed(1) + '" x2="' + end[0].toFixed(1) + '" y2="' + end[1].toFixed(1) + '" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round"' + (extra || '') + '/>';
    const dash = opts.dashed ? ' stroke-dasharray="' + (w * 2.4).toFixed(0) + ' ' + (w * 1.8).toFixed(0) + '"' : '';
    return '<g' + (opts.id ? ' data-k="arrow" data-id="' + opts.id + '"' : '') + (opts.opacity ? ' opacity="' + opts.opacity + '"' : '') + '>' +
      (opts.id ? line(22, 'transparent') : '') +
      (opts.selected ? line(w + 9, '#fde047', ' opacity="0.55"') : '') +
      line(w + 3.5, '#111', dash) + line(w, color, dash) +
      '<polygon points="' + head + '" fill="' + color + '" stroke="#111" stroke-width="2" stroke-linejoin="round"/></g>';
  }
  // A move arrow that follows a route (several points); a straight route falls back to arrowSvg.
  function pathArrowSvg(pts, color, opts) {
    if (pts.length < 3) return arrowSvg(pts[0], pts[pts.length - 1], color, opts);
    opts = opts || {};
    const w = opts.w || 5.5, b = pts[pts.length - 1];
    let k = pts.length - 2; while (k > 0 && dist(pts[k], b) < 14) k--; // a stable direction for the head
    const L = dist(pts[k], b) || 1, ux = (b[0] - pts[k][0]) / L, uy = (b[1] - pts[k][1]) / L, nx = -uy, ny = ux;
    const hl = 12 + w * 1.8, hw = 6 + w * 0.9, base = [b[0] - ux * hl, b[1] - uy * hl];
    const head = b[0] + ',' + b[1] + ' ' + (base[0] + nx * hw) + ',' + (base[1] + ny * hw) + ' ' + (base[0] - nx * hw) + ',' + (base[1] - ny * hw);
    const end = [b[0] - ux * hl * 0.6, b[1] - uy * hl * 0.6];
    const body = pts.slice(0, -1).filter((p) => dist(p, b) > hl * 0.6).concat([end]);
    const d = body.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    const dash = opts.dashed ? ' stroke-dasharray="' + (w * 2.4).toFixed(0) + ' ' + (w * 1.8).toFixed(0) + '"' : '';
    const line = (sw, col) => '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round"' + dash + '/>';
    return '<g' + (opts.opacity ? ' opacity="' + opts.opacity + '"' : '') + '>' + line(w + 3.5, '#111') + line(w, color) +
      '<polygon points="' + head + '" fill="' + color + '" stroke="#111" stroke-width="2" stroke-linejoin="round"/></g>';
  }
  // A freehand line, smoothed through the midpoints of its points, with a dark edge so it reads on the grey map.
  function drawingSvg(dw, selected, hit) {
    const p = dw.pts; if (!p || p.length < 2) return '';
    if (dw.shape === 'ellipse' || dw.shape === 'rect') {
      const x = Math.min(p[0][0], p[1][0]), y = Math.min(p[0][1], p[1][1]);
      const width = Math.abs(p[1][0] - p[0][0]), height = Math.abs(p[1][1] - p[0][1]), w = dw.w || 5;
      const attrs = dw.shape === 'rect' ? ' x="' + x + '" y="' + y + '" width="' + width + '" height="' + height + '"' :
        ' cx="' + (x + width / 2) + '" cy="' + (y + height / 2) + '" rx="' + width / 2 + '" ry="' + height / 2 + '"';
      const tag = dw.shape === 'rect' ? 'rect' : 'ellipse';
      const shape = (stroke, sw, fill, extra) => '<' + tag + attrs + ' stroke="' + stroke + '" stroke-width="' + sw + '" fill="' + fill + '"' + (extra || '') + '/>';
      return '<g' + (hit ? ' data-k="drawing" data-id="' + dw.id + '"' : '') + '>' +
        (hit ? shape('transparent', Math.max(20, w + 6), 'transparent', ' pointer-events="all"') : '') +
        (selected ? shape('#fde047', w + 9, 'none', ' opacity="0.55"') : '') +
        shape('#111', w + 3, 'none', ' opacity="0.55"') + shape(dw.color, w, dw.fill ? dw.color : 'none', dw.fill ? ' fill-opacity="0.25"' : '') + '</g>';
    }
    let d = 'M' + p[0][0] + ' ' + p[0][1];
    for (let i = 1; i < p.length - 1; i++) d += ' Q' + p[i][0] + ' ' + p[i][1] + ' ' + ((p[i][0] + p[i + 1][0]) / 2).toFixed(1) + ' ' + ((p[i][1] + p[i + 1][1]) / 2).toFixed(1);
    d += ' L' + p[p.length - 1][0] + ' ' + p[p.length - 1][1];
    const w = dw.w || 5, path = (sw, col, extra) => '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round"' + (extra || '') + '/>';
    return '<g' + (hit ? ' data-k="drawing" data-id="' + dw.id + '"' : '') + '>' +
      (hit ? path(Math.max(20, w + 6), 'transparent') : '') +
      (selected ? path(w + 9, '#fde047', ' opacity="0.55"') : '') +
      path(w + 3, '#111', ' opacity="0.55"') + path(w, dw.color) + '</g>';
  }
  const NEAR = 160; // board units: "beside you" in View as player
  const roleCounts = (tm) => ROLE_KEYS.map((r) => [r, tm.players.filter((p) => roleOf(p) === r).length]).filter((x) => x[1]);
  // small badges with counts under a team marker: [shield]1 [cross]1 [sword]3
  function teamRolesSvg(tm, y) {
    const c = roleCounts(tm); if (!c.length) return '';
    const step = 30, x0 = -((c.length - 1) * step) / 2 - 5;
    return c.map(([r, n], i) => { const x = x0 + i * step; return roleBadge(r, x, y, 7) + '<text x="' + (x + 10) + '" y="' + (y + 4.5) + '" font-size="12.5" font-weight="800" fill="#fff" stroke="#111" stroke-width="3" paint-order="stroke">' + n + '</text>'; }).join('');
  }
  const selRing = (x, y, r) => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="none" stroke="#fde047" stroke-width="3.5" stroke-dasharray="6 4"/>';
  // synthesis08's icons (icons.js). If that file is missing we fall back to the simple drawn shapes above.
  const ICONS = window.GVG_ICONS || null;
  function useIcon(name, x, y, h, opacity) {
    if (!ICONS || !ICONS.sizes[name]) return null;
    const [vw, vh] = ICONS.sizes[name], w = (h * vw) / vh;
    return '<use href="#ic-' + name + '" x="' + (x - w / 2).toFixed(1) + '" y="' + (y - h / 2).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h + '"' + (opacity ? ' opacity="' + opacity + '"' : '') + '/>';
  }
  const xMark = (x, y, r) => '<path d="M' + (x - r) + ' ' + (y - r) + ' l' + 2 * r + ' ' + 2 * r + ' m0 ' + -2 * r + ' l' + -2 * r + ' ' + 2 * r + '" stroke="#111" stroke-width="4" stroke-linecap="round"/>';

  const markerTextContext = document.createElement('canvas').getContext('2d');
  const laserTrail = [];
  let laserFrame = 0;
  function animateLaser() {
    if (laserFrame) return;
    const tick = () => {
      const now = performance.now();
      while (laserTrail.length && now - laserTrail[0].time >= 1000) laserTrail.shift();
      renderBoard();
      laserFrame = laserTrail.length ? requestAnimationFrame(tick) : 0;
    };
    laserFrame = requestAnimationFrame(tick);
  }
  function boardSvg(o) {
    o = o || {};
    const s = S, i0 = clamp(Math.floor(s + 1e-9), 0, steps().length - 1), f = s - i0, out = [];
    const isSel = (k, id) => !o.exporting && sel && sel.k === k && sel.id === id;
    const fid = o.exporting ? '' : focusId;
    const teamView = showTeams && !fid; // "View as player" always shows players
    const names = [];
    const markerLabel = (x, y, scale, text, size, maxWidth, opacity) => {
      if (markerTextContext) markerTextContext.font = '700 ' + size + 'px "Segoe UI", sans-serif';
      const width = markerTextContext ? markerTextContext.measureText(text).width : textW(text, size);
      const fitted = Math.min(size, size * maxWidth / Math.max(maxWidth, width));
      names.push('<g pointer-events="none" font-family="Segoe UI, sans-serif" transform="translate(' + x + ' ' + y + ') scale(' + scale + ')"' + (opacity ? ' opacity="' + opacity + '"' : '') + '>' + label(0, 28, text, fitted) + '</g>');
    };
    // Keep the same board coordinates and terrain for editing and image export.
    out.push('<defs><clipPath id="mapclip"><rect x="9" y="9" width="' + (W - 18) + '" height="' + (H - 18) + '" rx="16"/></clipPath>' + (ICONS ? ICONS.defs : '') + '</defs>' +
      '<rect width="' + W + '" height="' + H + '" rx="18" fill="' + '#19262e' + '"/>' +
      '<image href="' + (o.mapHref || MAP_URL) + '" x="0" y="0" width="' + W + '" height="' + H + '" preserveAspectRatio="none" clip-path="url(#mapclip)"/>');

    // jungle camps with their letters
    TEMPLATE.camps.forEach((c) => {
      const marker = o.exporting ?
        '<circle r="13" fill="#1f2229" stroke="#0b0b0f" stroke-width="2"/>' +
        '<path d="M-5.5 -5.5 L5.5 5.5 M5.5 -5.5 L-5.5 5.5" stroke="#e5e7eb" stroke-width="2.6" stroke-linecap="round"/>' +
        '<g transform="translate(15 -15)"><circle r="10" fill="#fde68a" stroke="#111" stroke-width="2"/><text y="4.5" text-anchor="middle" font-size="12.5" font-weight="800" fill="#111">' + c.id + '</text></g>' :
        '<circle r="18" fill="#181d1c" stroke="#bfc8d8" stroke-width="2.5"/>' +
        '<text y="7.5" text-anchor="middle" font-size="22" font-weight="700" fill="#fafbfc">' + c.id + '</text>';
      out.push('<g data-k="camp" data-id="' + c.id + '" transform="translate(' + c.at[0] + ' ' + c.at[1] + ')">' +
        '<circle r="26" fill="transparent"/>' + marker +
        (isSel('camp', c.id) ? selRing(0, 0, 30) : '') + '</g>');
    });

    // boss gates
    // A boss spot always shows the boss icon: faint when nothing is set, brighter with a "can spawn" label when this
    // step's match time is inside a boss window, full colour when the boss is up, faded with an X once killed.
    const stepAt = atStep(s).at;
    const inWindow = stepAt != null && TEMPLATE.bossWindows.some((b) => stepAt <= b.from && stepAt > b.to);
    TEMPLATE.gates.forEach((g) => {
      const st = bossAt(g.id, s), x = g.at[0], y = g.at[1];
      const maybe = !st && inWindow;
      const icon = st === 'up' ? (useIcon('boss', x, y, 46) || star(x, y, 22, '#f59e0b'))
        : st === 'dead' ? (useIcon('boss', x, y, 40, 0.4) || star(x, y, 18, 'rgba(120,120,120,0.7)')) + xMark(x, y, 12)
        : (useIcon('boss', x, y, 40, maybe ? 0.8 : 0.42) || star(x, y, 18, maybe ? 'rgba(245,158,11,0.8)' : 'rgba(245,158,11,0.4)'));
      const text = st === 'up' ? t('board.boss') : st === 'dead' ? t('board.bossDown') : maybe ? t('board.bossMaybe') : t('board.bossGate');
      out.push('<g data-k="gate" data-id="' + g.id + '">' +
        '<circle cx="' + x + '" cy="' + y + '" r="30" fill="rgba(245,158,11,' + (st === 'up' ? 0.28 : maybe ? 0.2 : 0.08) + ')" stroke="#f59e0b" stroke-width="' + (st === 'up' || maybe ? 3 : 2) + '" stroke-dasharray="7 6"/>' +
        icon + label(x, y + (g.id === 'top' ? 46 : -38), text, 13, '#fde68a') +
        (isSel('gate', g.id) ? selRing(x, y, 38) : '') + '</g>');
    });

    // outposts: grey when nobody holds them, blue or red when taken
    TEMPLATE.outposts.forEach((op) => {
      const own = outpostAt(op.id, s), fill = own ? SIDES[own].color : '#6b7280';
      const opIcon = useIcon('outpost-' + (own || 'neutral'), 0, 0, 44);
      out.push('<g data-k="outpost" data-id="' + op.id + '" transform="translate(' + op.at[0] + ' ' + op.at[1] + ')">' +
        '<circle r="28" fill="transparent"/>' +
        (opIcon || '<rect x="-17" y="-17" width="34" height="34" rx="9" fill="' + fill + '" stroke="#111" stroke-width="2.5"/>' +
          '<path d="M-10 1 L0 -9 L10 1" fill="none" stroke="#fff" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>' +
          '<path d="M-7 -1 V10 H7 V-1" fill="none" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/>' +
          '<rect x="-2.5" y="3" width="5" height="7" rx="1" fill="#fff"/>') +
        label(0, op.id === 'top' ? 36 : -26, t('outpost.label') + (own ? ' · ' + t('own.' + own) : ''), 12.5, own ? '#fff' : '#e5e7eb') +
        (isSel('outpost', op.id) ? selRing(0, 0, 27) : '') + '</g>');
    });

    // Bulwarks and Geese
    TEMPLATE.bulwarks.forEach((bw) => {
      const down = !bulwarkUp(bw.id, s), x = bw.at[0], y = bw.at[1];
      const ic = useIcon('bulwark-' + bw.side, x, y, 48, down ? 0.45 : 0);
      out.push('<g data-k="bulwark" data-id="' + bw.id + '"><circle cx="' + x + '" cy="' + y + '" r="24" fill="transparent"/>' +
        (ic ? ic + (down ? xMark(x, y, 13) : '') : pagoda(x, y, SIDES[bw.side].color, down)) +
        (isSel('bulwark', bw.id) ? selRing(x, y, 30) : '') + '</g>');
    });
    ['blue', 'red'].forEach((sd) => {
      const g = TEMPLATE.geese[sd], dead = !gooseAlive(sd, s);
      const ic = useIcon('goose-' + sd, g[0], g[1], 46, dead ? 0.45 : 0);
      out.push('<g data-k="goose" data-id="' + sd + '"><circle cx="' + g[0] + '" cy="' + g[1] + '" r="24" fill="transparent"/>' +
        (ic ? ic + (dead ? xMark(g[0], g[1], 13) : '') : gooseIcon(g[0], g[1], SIDES[sd].color, dead)) +
        (isSel('goose', sd) ? selRing(g[0], g[1], 28) : '') + '</g>');
    });

    // tree trails
    ['blue', 'red'].forEach((sd) => {
      const pts = trailOf(sd, s);
      if (pts.length < 2) return;
      const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
      out.push('<path d="' + d + '" fill="none" stroke="#111" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity="0.5"/>' +
        '<path d="' + d + '" fill="none" stroke="' + SIDES[sd].color + '" stroke-width="4.5" stroke-dasharray="2 9" stroke-linecap="round" stroke-linejoin="round"/>');
    });

    // movement into this step (or into the next one while pieces are moving)
    if (showMoves || fid) {
      const k = f > 1e-6 ? i0 + 1 : i0;
      movesInto(k).forEach((m) => {
        if (fid && m.id !== fid) return;
        if (m.view !== 'any' && m.view !== (teamView ? 'team' : 'player')) return;
        // along the roads; straight while a piece is being dragged, so dragging stays smooth
        const pts = drag && drag.moved ? [m.a, m.b] : route(m.a, m.b);
        out.push(pathArrowSvg(pts, m.color, { w: m.w * moveWidth, dashed: true, opacity: f > 1e-6 ? (0.35 + 0.5 * f).toFixed(2) : 0.85 }));
      });
    }

    // drawn arrows of this step
    const showOwn = f < 1e-6 || f > 0.999;
    if (showOwn) atStep(s).arrows.forEach((a) => out.push(arrowSvg(a.a, a.b, a.color, { id: o.exporting ? null : a.id, selected: isSel('arrow', a.id) })));
    if (drag && drag.kind === 'arrow-draft') out.push(arrowSvg(drag.a, drag.b, arrowColor));
    // freehand drawings of this step (and the line being drawn right now)
    if (showOwn) (atStep(s).drawings || []).forEach((dw) => out.push(drawingSvg(dw, isSel('drawing', dw.id), !o.exporting)));
    if (drag && drag.kind === 'draw') out.push(drawingSvg({ pts: drag.pts, color: arrowColor, w: drag.w }, false, false));
    if (drag && drag.kind === 'line-draft') out.push(drawingSvg({ pts: [drag.a, drag.b], color: drag.color, w: drag.w }, false, false));
    if (drag && drag.kind === 'shape-draft') out.push(drawingSvg({ pts: [drag.a, drag.b], color: drag.color, w: drag.w, shape: drag.shape, fill: drag.fill }, false, false));
    if (tool === 'send' && drag && drag.kind === 'send-hover') { /* reserved */ }

    // tokens: enemies under players
    const order = doc.enemies.map((e) => e.id).concat(doc.teams.flatMap((tm) => tm.players.map((p) => p.id)));
    // "View as player": the players close to you stay bright with full names, so you see who is beside you
    const fpos = fid ? posAt(fid, s) : null;
    const sendUnit = tool === 'send' && sendTeam && !o.exporting ? unitById(sendTeam) : null, sendIds = sendUnit ? sendUnit.ids : null;
    const stepIdx = clamp(Math.floor(s + 1e-9), 0, steps().length - 1);
    order.forEach((id) => {
      const info = idx[id]; const p = posAt(id, s); if (!p || !info) return;
      const guard = info.kind === 'player' ? guardOf(id) : '';
      if (teamView && info.kind === 'player') return; // team view: one marker per team and per guard squad
      const focus = fid && fid === id;
      const near = !!(fid && !focus && fpos && info.kind === 'player' && dist(p, fpos) < NEAR);
      const down = isDown(id, s), dim = (fid && !focus && !near) || (sendIds && info.kind === 'player' && !sendIds.includes(id));
      const ring = isSel('token', id) || focus;
      const tokMem = info.kind === 'player' ? memberForToken(id) : null;
      const classOn = usesClassIcon(tokMem, stepIdx);
      const roleMarker = !o.exporting && (info.role || classOn) && (showNames || focus || near);
      let g = '<g data-k="token" data-id="' + id + '" transform="translate(' + p[0].toFixed(1) + ' ' + p[1].toFixed(1) + ') scale(' + markerSize + ')"' + (dim ? ' opacity="0.28"' : down ? ' opacity="0.55"' : '') + '>' +
        (o.exporting ? '' : '<title>' + esc(info.name) + '</title>');
      if (focus) g += '<circle r="30" fill="rgba(253,224,71,0.25)" stroke="#fde047" stroke-width="3"/>';
      else if (ring) g += '<circle r="22" fill="none" stroke="#fde047" stroke-width="3.5"/>';
      if (info.kind === 'enemy') {
        g += '<rect x="-13" y="-13" width="26" height="26" rx="4" transform="rotate(45)" fill="' + info.color + '" stroke="#fff" stroke-width="2.5"/>';
        g += '<text y="4.5" text-anchor="middle" font-size="12" font-weight="800" fill="#fff">' + esc('E' + id.replace(/\D/g, '')) + '</text>';
      } else if (roleMarker) {
        // Put the role (or the member's class icon) inside the marker instead of initials.
        g += '<circle r="15.5" fill="' + info.color + '" stroke="#13171b" stroke-width="2"/>';
        g += classOn ? classBadgeSvg(tokMem, 0, 0, 12.5, stepIdx) : '<g transform="scale(1.65)">' + ROLES[info.role].glyph + '</g>';
      } else {
        g += '<circle r="15.5" fill="' + info.color + '" stroke="#fff" stroke-width="2.5"/>';
        g += '<text y="4.5" text-anchor="middle" font-size="12.5" font-weight="800" fill="#fff" stroke="rgba(0,0,0,0.45)" stroke-width="2" paint-order="stroke">' + esc(info.empty?info.slot:initials(info.name)) + '</text>';
      }
      if (down) g += '<path d="M-10 -10 L10 10 M10 -10 L-10 10" stroke="#111" stroke-width="4" stroke-linecap="round"/>';
      if ((info.role || classOn) && !roleMarker) g += classOn ? classBadgeSvg(tokMem, 12, 11, 7.5, stepIdx) : roleBadge(info.role, 12, 11, 7.5);
      if (hasChicken(id, s)) g += chickenBadge(12, -12, 7.5);
      // Bulwark guard: a small tower on the other side
      if (guard) g += '<g transform="translate(-12 11)"><circle r="7.5" fill="#1e3a8a" stroke="#fff" stroke-width="1.5"/>' + (useIcon('bulwark-blue', 0, 0, 11) || '<path d="M-3.5 4 V-1 L0 -4.5 L3.5 -1 V4 Z" fill="#fff"/>') + '</g>';
      // Path/build badge (from the player's first martial art, phase-resolved) — hidden when the role spot already shows it
      if (info.kind === 'player' && !classOn) {
        g += classBadgeSvg(tokMem, -12, -12, 8.5, stepIdx);
      }
      if (showNames || focus || near) markerLabel(p[0], p[1], markerSize, focus ? info.name + ' ' + t('board.you') : info.name, focus ? 15 : near ? 13.5 : 12.5, 62, dim ? '0.28' : down ? '0.55' : '');
      out.push(g + '</g>');
    });

    // Keep team markers legible on small boards. Never scale the map coordinates or exported positions.
    const baseTeamScale = o.view ? clamp(.68 / o.view.s, 1, 1.8) : 1;
    const teamScale = baseTeamScale * markerSize;
    const teamTransform = c => 'translate(' + c[0].toFixed(1) + ' ' + c[1].toFixed(1) + ') scale(' + teamScale + ')';
    // team view: one marker per team, in the middle of its players on the map
    if (teamView) doc.teams.forEach((tm, ti) => {
      const onMap = movers(tm).map((p) => [p, posAt(p.id, s)]).filter((x) => x[1]);
      if (!onMap.length) return;
      const c = centroid(onMap.map((x) => x[1]));
      const up = onMap.filter((x) => !isDown(x[0].id, s)).length;
      out.push('<g data-k="team" data-id="' + tm.id + '" transform="' + teamTransform(c) + '">' +
        (isSel('team', tm.id) ? '<circle r="31" fill="none" stroke="#fde047" stroke-width="3.5"/>' : '') +
        '<circle r="23" fill="' + tm.color + '" stroke="#fff" stroke-width="3"/>' +
        '<text y="6.5" text-anchor="middle" font-size="18" font-weight="800" fill="#fff" stroke="rgba(0,0,0,0.45)" stroke-width="2" paint-order="stroke">T' + (ti + 1) + '</text>' +
        '<g transform="translate(18 -18)"><circle r="10.5" fill="#111" stroke="#fff" stroke-width="1.5"/><text y="4" text-anchor="middle" font-size="11.5" font-weight="800" fill="' + (up < onMap.length ? '#fca5a5' : '#fff') + '">' + up + '</text></g>' +
        (baseTeamScale > 1.5 ? '<title>' + esc(teamName(tm)) + '</title>' : teamRolesSvg(tm, 55)) + '</g>');
      if (baseTeamScale <= 1.5) markerLabel(c[0], c[1], teamScale, teamName(tm), 14, 92);
    });
    // and one per Bulwark guard squad, with a tower in the middle
    if (teamView) squads().forEach((u) => {
      const onMap = u.ids.map((pid) => [pid, posAt(pid, s)]).filter((x) => x[1]);
      if (!onMap.length) return;
      const c = centroid(onMap.map((x) => x[1])), up = onMap.filter((x) => !isDown(x[0], s)).length;
      out.push('<g data-k="team" data-id="' + u.id + '" transform="' + teamTransform(c) + '">' +
        (isSel('team', u.id) ? '<circle r="29" fill="none" stroke="#fde047" stroke-width="3.5"/>' : '') +
        '<circle r="21" fill="#dbeafe" stroke="' + u.color + '" stroke-width="3.5"/>' + (useIcon('bulwark-blue', 0, 0, 28) || '<path d="M-7 8 V-2 L0 -9 L7 -2 V8 Z" fill="' + u.color + '"/>') +
        '<g transform="translate(16 -16)"><circle r="10" fill="#111" stroke="#fff" stroke-width="1.5"/><text y="4" text-anchor="middle" font-size="11" font-weight="800" fill="' + (up < onMap.length ? '#fca5a5' : '#fff') + '">' + up + '</text></g>' +
        '</g>');
      markerLabel(c[0], c[1], teamScale, u.name, 13, 84);
    });

    // trees on top of tokens
    ['blue', 'red'].forEach((sd) => {
      let tr = treeAt(sd, s);
      if (drag && drag.kind === 'tree' && drag.id === sd && drag.moved && drag.at) tr = { side: sd, s: 'ground', x: drag.at[0], y: drag.at[1], slow: tr && tr.slow };
      if (!tr) return;
      const carried = tr.s === 'carried';
      const x = carried ? tr.x + 17 : tr.x, y = carried ? tr.y - 19 : tr.y;
      out.push('<g data-k="tree" data-id="' + sd + '"><circle cx="' + x + '" cy="' + y + '" r="' + (carried ? 15 : 22) + '" fill="transparent"/>' +
        (useIcon('tree-' + sd, x, y, carried ? 32 : 44) || treeIcon(x, y, sd, carried ? 0.72 : 1)) +
        (tr.slow ? (() => { const sw = Math.max(38, textW(t('board.slow'), 11) + 16); return '<g transform="translate(' + x + ' ' + (y + (carried ? 18 : 24)) + ')"><rect x="' + (-sw / 2) + '" y="-8" width="' + sw + '" height="16" rx="8" fill="#111"/><text y="4.5" text-anchor="middle" font-size="11" font-weight="800" fill="#facc15">' + esc(t('board.slow')) + '</text></g>'; })() : '') +
        (isSel('tree', sd) ? selRing(x, y, carried ? 18 : 25) : '') + '</g>');
    });

    if (showOwn) for (const marker of atStep(s).props || []) out.push(propSvg(marker,isSel('prop',marker.id)));

    // notes of this step
    if (showOwn) atStep(s).notes.forEach((n) => {
      const lines = n.text.split(/\r\n|\r|\n/);
      if (markerTextContext) markerTextContext.font = '600 14.5px "Segoe UI", sans-serif';
      const w = Math.max(18, ...lines.map(line => {
        const visible = line.replace(/[\t ]+/g, ' ').trim(); // SVG collapses and trims whitespace.
        return (markerTextContext ? markerTextContext.measureText(visible).width : textW(visible, 14.5)) + 16;
      }));
      const height = 28 + (lines.length - 1) * 18;
      out.push('<g data-k="note" data-id="' + n.id + '" transform="translate(' + n.x + ' ' + n.y + ')">' +
        '<rect x="0" y="-15" width="' + w + '" height="' + height + '" rx="7" fill="rgba(17,19,24,0.86)" stroke="' + (isSel('note', n.id) ? '#fde047' : '#facc15') + '" stroke-width="' + (isSel('note', n.id) ? 3 : 1.5) + '"/>' +
        '<text font-family="Segoe UI, sans-serif" font-size="14.5" font-weight="600" fill="#fff">' + lines.map((line, i) => '<tspan x="8" y="' + (5 + i * 18) + '">' + esc(line) + '</tspan>').join('') + '</text></g>');
    });

    // Draw names after map objects so other markers cannot cover them.
    out.push(names.join(''));
    if (!o.exporting) {
      const now = performance.now();
      for (let i = 1; i < laserTrail.length; i++) {
        const a = laserTrail[i - 1], b = laserTrail[i];
        if (a.stroke !== b.stroke) continue;
        const opacity = Math.max(0, 1 - (now - b.time) / 1000);
        out.push('<path pointer-events="none" d="M' + a.x + ' ' + a.y + ' L' + b.x + ' ' + b.y + '" fill="none" stroke="#ff263d" stroke-width="7" stroke-linecap="round" opacity="' + opacity.toFixed(2) + '"/>');
      }
      if (drag && drag.kind === 'laser') out.push('<g pointer-events="none" transform="translate(' + drag.at[0] + ' ' + drag.at[1] + ')"><circle r="18" fill="#ff3b4f" opacity="0.25"/><circle r="8" fill="#ff263d" stroke="#fff" stroke-width="2"/><circle r="2.5" fill="#fff"/></g>');
    }

    // Everything below is the overlay (credit, role key, step box, events). When the map is zoomed it stays in the
    // visible part of the map at its normal screen size: FW x FH is that part in overlay units.
    let FW = W, FH = H, hud = false;
    const v = !o.exporting && o.view;
    if (v && view.z > 1.001) {
      const x0 = Math.max(0, v.x), y0 = Math.max(0, v.y), x1 = Math.min(W, v.x + v.w), y1 = Math.min(H, v.y + v.h);
      FW = (x1 - x0) * view.z; FH = (y1 - y0) * view.z; hud = true;
      out.push('<g transform="translate(' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ') scale(' + (1 / view.z).toFixed(5) + ')">');
    }

    // icon credit, small in the bottom-right corner (synthesis08 asked for "bottom left or bottom right, anywhere
    // unobtrusive"); it also lands on saved images, under the Where Gears Meet badge
    if (ICONS) out.push('<text x="' + (FW - 24) + '" y="' + (FH - 12) + '" text-anchor="end" font-size="12" font-weight="600" fill="rgba(255,255,255,0.85)" stroke="rgba(17,19,24,0.75)" stroke-width="3" paint-order="stroke">' + esc(t('credit.icons')) + '</text>');

    // role key, bottom left, once any member has a role
    const used = ROLE_KEYS.filter((r) => doc.members.some((m) => m.role === r));
    if (used.length) {
      let x = 12, items = '';
      used.forEach((r) => { items += roleBadge(r, x + 9, 18, 9) + '<text x="' + (x + 24) + '" y="23" font-size="14" font-weight="700" fill="#fff">' + esc(t('role.' + r)) + '</text>'; x += 24 + textW(t('role.' + r), 14) + 16; });
      out.push('<g transform="translate(18 ' + (FH - 56) + ')"><rect width="' + x + '" height="36" rx="10" fill="rgba(17,19,24,0.84)"/>' + items + '</g>');
    }

    // The timeline carries the current step in the editor. Keep the caption in exports and player view.
    const st = steps()[clamp(Math.round(s), 0, steps().length - 1)];
    const title = t('board.step', { k: clamp(Math.round(s), 0, steps().length - 1) + 1, n: steps().length }) + (st.at != null ? '  ·  ' + fmt(st.at) : '');
    const sub = fid && idx[fid] ? t('board.showing', { name: idx[fid].name }) : (st.label || '');
    const bw = Math.max(250, Math.min(560, Math.max(textW(title, 22) * 1.08, textW(sub, 15)) + 36));
    if (o.exporting || fid) out.push('<g transform="translate(18 18)"><rect width="' + bw + '" height="' + (sub ? 66 : 46) + '" rx="12" fill="rgba(17,19,24,0.84)"/>' +
      '<text x="16" y="32" font-size="22" font-weight="800" fill="#fff">' + esc(title) + '</text>' +
      (sub ? '<text x="16" y="55" font-size="15" font-weight="600" fill="#fde68a">' + esc(sub.slice(0, 54)) + '</text>' : '') + '</g>');
    if (f < 1e-6) eventsAt(i0).forEach((e, i) => {
      const w = textW(e.text, 15) * 1.06 + 32, y = 20 + i * 40;
      out.push('<g transform="translate(' + (FW - 20 - w) + ' ' + y + ')"><rect width="' + w + '" height="32" rx="16" fill="rgba(17,19,24,0.86)" stroke="' + e.c + '" stroke-width="2"/>' +
        '<text x="' + w / 2 + '" y="21.5" text-anchor="middle" font-size="15" font-weight="700" fill="#fff">' + esc(e.text) + '</text></g>');
    });
    if (tool === 'send' && sendTeam && !o.exporting) {
      const tm = unitById(sendTeam) || { name: '', color: SQUAD_COLOR };
      const msg = t('board.send', { team: tm.name });
      const w = textW(msg, 15.5) * 1.06 + 36;
      out.push('<g transform="translate(' + (FW / 2 - w / 2) + ' ' + (FH - 62) + ')"><rect width="' + w + '" height="36" rx="18" fill="' + tm.color + '" stroke="#111" stroke-width="2"/>' +
        '<text x="' + w / 2 + '" y="24" text-anchor="middle" font-size="15.5" font-weight="700" fill="#fff" stroke="rgba(0,0,0,0.35)" stroke-width="2" paint-order="stroke">' + esc(msg) + '</text></g>');
    }
    if (hud) out.push('</g>');
    return out.join('');
  }

  function renderBoard() {
    if (tool==='prop' && (placing?.step!==step() || anim)) tool='select';
    if (tool!=='prop') placing=null;
    $('#prop-prompt').hidden=!placing;
    board.innerHTML = boardSvg({ view: applyView() });
    board.classList.toggle('tool-arrow', tool === 'arrow' || tool === 'send' || tool === 'draw' || tool === 'line' || tool === 'ellipse' || tool === 'rect' || tool === 'laser');
    board.classList.toggle('tool-note', tool === 'note' || tool==='prop');
    board.classList.toggle('dragging', !!(drag && drag.moved));
    board.classList.toggle('zoomed', view.z > 1.001);
  }

  // ---------- panels ----------
  // On phones the team list and the step details are sheets that slide over the map, opened from the top bar.
  let sheet = '', pane = 'roster';
  function showPane(id) {
    pane = id;
    document.body.classList.toggle('editing', pane !== 'roster');
    document.body.classList.toggle('briefing', pane === 'brief');
    if (pane === 'brief') { renderBrief(); $('#brief').scrollTop=0; }
    else if ($('#opponent-editor')) $('#opponent-editor').open=false;
    if (pane === 'inspector') $('#inspector').scrollTop = 0;
  }
  // folded panels (per viewer, not saved in the plan): teams show one row each until opened
  const openTeams = new Set();
  let membersOpen = false;
  let openMenu = ''; // 'view' or 'more' while a top-bar menu is open
  const narrow = () => window.matchMedia('(max-width: 980px)').matches;
  function setSheet(v) {
    if (!narrow()) {
      document.body.classList.remove('map-focus');
      showPane(v || 'roster');
      renderMapCtl();
      renderTop();
      return;
    }
    sheet = sheet === v ? '' : v;
    document.body.classList.toggle('sheet-roster', sheet === 'roster');
    document.body.classList.toggle('sheet-inspector', sheet === 'inspector');
    document.body.classList.toggle('sheet-brief', sheet === 'brief');
    if (sheet === 'brief') { renderBrief(); $('#brief').scrollTop=0; }
    else if ($('#opponent-editor')) $('#opponent-editor').open=false;
    renderTop();
  }
  const sheetHead = (key) => '<div class="sheet-h"><b>' + esc(t(key)) + '</b><button class="icon-btn" data-act="sheet-close" aria-label="' + esc(t('btn.close')) + '" title="' + esc(t('btn.close')) + '">' + ICON.x + '</button></div>';
  function displayButton(action, label, icon, active) {
    return '<button class="btn display-mode" data-act="' + action + '" title="' + esc(t(label)) +
      '" aria-label="' + esc(t(label)) + '" aria-pressed="' + active + '">' + icon + '</button>';
  }
  function renderMapCtl() {
    const focus = document.body.classList.contains('map-focus');
    const full = !!document.fullscreenElement;
    // the grouped view (one marker per team / guard squad) sits on the map itself so it's one tap away
    // (owner, 2026-11-22: "add an option to view in a group, so they don't look cluttered up")
    $('#map-ctl').innerHTML =
      '<button class="btn' + (showTeams ? ' on' : '') + '" data-act="teams" title="' + esc(t('btn.teamView')) + ' (T)" aria-label="' + esc(t('btn.teamView')) + '" aria-pressed="' + showTeams + '">' + ICON.group + '</button>' +
      '<span class="map-ctl-gap"></span>' +
      '<button class="btn" data-act="zoom-in" title="' + esc(t('zoom.in')) + ' (+)" aria-label="' + esc(t('zoom.in')) + '">' + ICON.plus + '</button>' +
      '<button class="btn" data-act="zoom-out" title="' + esc(t('zoom.out')) + ' (-)" aria-label="' + esc(t('zoom.out')) + '">' + ICON.minus + '</button>' +
      '<button class="btn" data-act="zoom-fit" title="' + esc(t('zoom.fit')) + ' (0)" aria-label="' + esc(t('zoom.fit')) + '">' + ICON.fit + '</button>' +
      displayButton('panels', focus ? 'view.restore' : 'view.focus', ICON.panels, focus) +
      (document.fullscreenEnabled ? displayButton('fullscreen', full ? 'view.exit' : 'view.full', full ? ICON.collapse : ICON.expand, full) : '');
  }
  document.addEventListener('fullscreenchange', renderMapCtl);
  function renderTop() {
    const sending = tool === 'send' && sendTeam && unitById(sendTeam);
    $('#send-strip').innerHTML = '<div>' + esc(sending ? t('board.send', {team:sending.name}) : t('send.pick')) + '</div>' +
      doc.teams.map((tm, i) => '<button data-act="send" data-id="' + tm.id + '" style="--tc:' + tm.color +
        '" aria-pressed="' + (sending && sending.id === tm.id ? 'true' : 'false') + '" aria-label="' +
        esc(t('btn.sendTeam', {team:teamName(tm)})) + '">T' + (i + 1) + '</button>').join('');
    document.documentElement.lang = lang === 'hans' ? 'zh-Hans' : lang === 'hant' ? 'zh-Hant' : 'en';
    document.title = t('brand.title');
    $('#brand-title').textContent = t('brand.title');

    const visiblePane = narrow() ? sheet : (document.body.classList.contains('map-focus') ? '' : pane);
    const paneButton = (id, key) => '<button class="btn pane-tab' + (visiblePane === id ? ' on' : '') +
      (id === 'inspector' && sel ? ' has' : '') + '" data-act="sheet" data-v="' + id +
      '" aria-controls="' + id + '" aria-pressed="' + (visiblePane === id) + '">' + esc(t(key)) + '</button>';
    $('#dock').innerHTML = paneButton('roster', 'sheet.teams') + paneButton('inspector', 'sheet.details') + paneButton('brief','sheet.brief') +
      '<button class="btn help" data-act="help" title="' + esc(t('guide.title')) + '" aria-label="' + esc(t('guide.title')) + '">?</button>';
    $('#plans').innerHTML = (preview?'<button class="tab exit-preview" data-act="leave-preview">← '+esc(t(firstVisit?'preview.return':'preview.exit'))+'</button>' + (preview.link ? '<button class="tab" data-act="import-link">Import shared plan</button>' : ''):'') +
      doc.plans.map((p, i) => '<button class="tab' + (i === doc.active ? ' on' : '') + '" data-act="plan" data-i="' + i + '" title="' + esc(p.name) + '">' + esc(p.name) + '</button>').join('') +
      '<button class="tab" data-act="new-plan" title="' + esc(t('tab.newPlanTitle')) + '">' + esc(t('tab.newPlan')) + '</button>';
    // The top bar keeps only what is used all the time; view switches and file/language/speed/tips sit in two menus
    // (JubTse, 2026-11-22: "the UI could simplify it").
    const menuBtn = (v, label, title) => '<button class="btn' + (openMenu === v ? ' on' : '') + '" data-act="menu" data-v="' + v + '" aria-haspopup="true" aria-expanded="' + (openMenu === v) + '" title="' + esc(title) + '">' + label + '</button>';
    $('#tools').innerHTML =
      '<div class="seg" role="group" aria-label="' + esc(t('aria.tool')) + '">' +
      [['select', 'tool.select', 'V'], ['draw', 'tool.draw', 'D'], ['arrow', 'tool.arrow', 'A'], ['note', 'tool.note', 'N']].map(([k, n, key]) => '<button data-act="tool" data-v="' + k + '" class="' + (tool === k ? 'on' : '') + '" title="' + esc(t(n)) + ' (' + key + ')" aria-label="' + esc(t(n)) + '" aria-pressed="' + (tool === k) + '">' + ICON[k] + '<span>' + esc(t(n)) + '</span></button>').join('') +
      '<button data-act="tool" data-v="line" class="' + (tool === 'line' ? 'on' : '') + '" title="Straight line" aria-label="Straight line" aria-pressed="' + (tool === 'line') + '">' + lineIcon('M4 20L20 4') + '<span>Line</span></button>' +
      '<button data-act="tool" data-v="ellipse" class="' + (tool === 'ellipse' ? 'on' : '') + '" title="Circle or ellipse" aria-label="Circle or ellipse" aria-pressed="' + (tool === 'ellipse') + '">' + lineIcon('M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18') + '<span>Ellipse</span></button>' +
      '<button data-act="tool" data-v="rect" class="' + (tool === 'rect' ? 'on' : '') + '" title="Rectangle" aria-label="Rectangle" aria-pressed="' + (tool === 'rect') + '">' + lineIcon('M4 5h16v14H4z') + '<span>Rectangle</span></button>' +
      '<button data-act="tool" data-v="laser" class="' + (tool === 'laser' ? 'on' : '') + '" title="Laser pointer (press and hold on the map)" aria-label="Laser pointer" aria-pressed="' + (tool === 'laser') + '"><span aria-hidden="true">🔴</span><span>Laser</span></button></div>' +
      (['arrow', 'draw', 'line', 'ellipse', 'rect'].includes(tool) ? ARROW_COLORS.map((c) => '<button class="swatch' + (c === arrowColor ? ' on' : '') + '" style="background:' + c + '" data-act="color" data-v="' + c + '" aria-label="' + esc(t('aria.arrowColor')) + '"></button>').join('') : '') +
      (['draw', 'line', 'ellipse', 'rect'].includes(tool) ? '<label>Thickness <select class="field" data-act="draw-width" aria-label="Drawing thickness">' + [1, 3, 5, 8, 12, 20].map(w => '<option value="' + w + '"' + (drawWidth === w ? ' selected' : '') + '>' + w + '</option>').join('') + '</select></label>' + (tool === 'ellipse' || tool === 'rect' ? '<label><input type="checkbox" data-act="shape-fill"' + (shapeFill ? ' checked' : '') + '> Shaded</label>' : '') + '<button class="btn" data-act="draw-clear"' + ((step().drawings || []).length ? '' : ' disabled') + '>' + esc(t('btn.clearDraw')) + '</button>' : '') +
      '<button class="btn icon" data-act="undo" title="' + esc(t('btn.undo')) + ' (Ctrl+Z)" aria-label="' + esc(t('btn.undo')) + '"' + (undoStack.length ? '' : ' disabled') + '>' + ICON.undo + '</button>' +
      '<button class="btn icon" data-act="redo" title="' + esc(t('btn.redo')) + ' (Ctrl+Y)" aria-label="' + esc(t('btn.redo')) + '"' + (redoStack.length ? '' : ' disabled') + '>' + ICON.redo + '</button>' +
      menuBtn('view', esc(t('menu.view')) + ICON.caret, t('menu.viewTitle'));
    // on phones the top row scrolls sideways, so the More button sits beside ? where it is always visible
    const more = menuBtn('more', '<span aria-hidden="true">⋯</span>', t('menu.more'));
    $('#files').innerHTML = '<button class="btn" data-act="copy-plan-link" title="Link includes this plan, assigned player names and builds">Copy Plan Link</button>' + (canExport ? '<button class="btn primary" data-act="export" title="' + esc(t('btn.saveImage')) + '" aria-label="' + esc(t('btn.saveImage')) + '">' + ICON.download + '<span>' + esc(t('btn.saveImage')) + '</span></button>' : '') + (narrow() ? '' : more);
    if (narrow()) $('#dock').insertAdjacentHTML('beforeend', more);
    const tabs = $('#plans'), current = tabs.querySelector('.on');
    if (current && tabs.scrollWidth > tabs.clientWidth) {
      const offset = current.getBoundingClientRect().left - tabs.getBoundingClientRect().left;
      if (offset < 0) tabs.scrollLeft += offset;
      else if (offset + current.offsetWidth > tabs.clientWidth) tabs.scrollLeft += offset + current.offsetWidth - tabs.clientWidth;
    }
    renderMenuPop();
  }
  // The open menu is drawn in one fixed box under its button, so the scrolling top row on phones can't clip it.
  function renderMenuPop() {
    let pop = $('#menu-pop');
    if (!pop) { pop = document.createElement('div'); pop.id = 'menu-pop'; pop.className = 'menu-pop'; pop.setAttribute('role', 'menu'); document.body.appendChild(pop); }
    const btn = openMenu ? $('[data-act="menu"][data-v="' + openMenu + '"]') : null;
    if (!btn) { pop.hidden = true; pop.innerHTML = ''; return; }
    const check = (act, label, on, title) => '<button class="mi" role="menuitemcheckbox" aria-checked="' + on + '" data-act="' + act + '"' + (title ? ' title="' + esc(title) + '"' : '') + '><span class="ck">' + (on ? ICON.check : '') + '</span>' + esc(label) + '</button>';
    const seg = (label, items) => '<div class="mi-row"><span>' + esc(label) + '</span><div class="seg">' + items + '</div></div>';
    if (openMenu === 'view') {
      pop.innerHTML = check('teams', t('btn.teamView') + ' (T)', showTeams, t('btn.teamViewTitle')) + check('moves', t('btn.moves'), showMoves, t('btn.movesTitle')) + check('names', t('btn.names'), showNames) +
        '<label class="mi-row"><span>Marker size <output id="marker-size-value">' + Math.round(markerSize * 100) + '%</output></span><input type="range" data-act="marker-size" aria-label="Marker size" min="10" max="150" step="5" value="' + Math.round(markerSize * 100) + '"></label>' +
        '<label class="mi-row"><span>Movement thickness <output id="move-width-value">' + Math.round(moveWidth * 100) + '%</output></span><input type="range" data-act="move-width" aria-label="Movement line thickness" min="10" max="300" step="10" value="' + Math.round(moveWidth * 100) + '"></label>' +
        (ROADS ? check('roads', t('menu.roads'), followRoads, t('menu.roadsTitle')) : '');
    } else {
      pop.innerHTML =
        (canExport ? '<button class="mi" data-act="save-file"><span class="ck"></span>' + esc(t('file.public')) + '</button>' +
        '<p class="share-hint">' + esc(t('file.scope')) + '</p>' +
        '<button class="mi" data-act="guild-file"><span class="ck"></span>' + esc(t('file.guild')) + '</button>' : '') +
        (preview ? '<button class="mi" data-act="leave-preview">← '+esc(t(firstVisit?'preview.return':'preview.exit'))+'</button>' :
        '<button class="mi" data-act="open-file"><span class="ck"></span>' + esc(t('btn.open')) + '</button>' +
        (canExport ? '<button class="mi" data-act="backup-file"><span class="ck"></span>' + esc(t('file.backup')) + '</button>' : '') +
        '<button class="mi" data-act="demo"><span class="ck"></span>' + esc(t('start.demo')) + '</button>') +
        '<button class="mi" data-act="load-aethersea-demo"><span class="ck"></span>Load Aethersea Demo</button><hr>' +
        seg(t('lang.title'), I18N.LANGS.map(([code, short, full]) => '<button data-act="lang" data-v="' + code + '" class="' + (lang === code ? 'on' : '') + '" title="' + esc(full) + '">' + esc(short) + '</button>').join('')) +
        seg(t('aria.speed'), Object.keys(SPEEDS).map((s) => '<button data-act="speed-set" data-v="' + s + '" class="' + (s === speed ? 'on' : '') + '">' + esc(t('speed.' + s)) + '</button>').join('')) +
        check('tips', t('menu.tips'), showTips());
    }
    pop.hidden = false;
    const r = btn.getBoundingClientRect(), w = pop.offsetWidth;
    pop.style.top = Math.round(r.bottom + 6) + 'px';
    pop.style.maxHeight = Math.max(80, window.innerHeight - r.bottom - 14) + 'px';
    pop.style.left = Math.round(clamp(r.right - w, 8, window.innerWidth - w - 8)) + 'px';
  }
  function closeMenu() { if (!openMenu) return; openMenu = ''; renderTop(); }
  document.addEventListener('scroll', (e) => { if (openMenu && !(e.target.closest && e.target.closest('#menu-pop'))) closeMenu(); }, true);
  window.addEventListener('resize', () => closeMenu());
  window.matchMedia('(max-width: 980px)').addEventListener('change', () => { openMenu = ''; renderTop(); });

  function activeDuties(pid,st,i) {
    const facts=[], tower=guardOf(pid,i);
    if(tower) facts.push(t('route.guard',{name:t('bw.'+tower)}));
    for(const side of ['red','blue']) {
      const tree=st.trees[side];
      if(tree?.s==='carried' && tree.by===pid) facts.push(t('tree.'+side)+' · '+t('st.hasTree'));
    }
    if(st.chickens?.[pid]) facts.push(t('route.chicken'));
    return facts;
  }
  function assignments(pid) {
    const info=idx[pid];
    const member=memberOf(info.team.players.find(p=>p.id===pid));
    const identity=[teamName(info.team),info.role && t('role.'+info.role),classText(member)].filter(Boolean);
    identity.push(...dutyNames(pid));
    const rows=steps().map((st,i)=>{
      const p=st.pos[pid], near=p && nearestTarget(p,115);
      const facts=[!p?t('st.notPlaced'):near?t('route.near',{name:targetName(near)}):t('route.map')+' · '+R(p).join(', ')];
      facts.push(...activeDuties(pid,st,i));
      if(st.down[pid]) facts.push(t('st.down'));
      const objective=TARGETS.find(tg=>tg.id===st.objectives?.[info.team.id]);
      if(objective) facts.push(t('brief.order',{name:targetName(objective)}));
      if(st.skills?.length) facts.push(t('tactic.skills')+' · '+st.skills.join(', '));
      if(st.props?.length) facts.push(t('tactic.props')+' · '+st.props.map(propName).join(', '));
      return '<button class="route-step" data-act="route-go" title="'+esc(t('route.show'))+'" data-i="'+i+'" aria-current="'+(here()===i?'step':'false')+'">'+
        '<time>'+(st.at==null?'#'+(i+1):fmt(st.at))+'</time><span><b>'+esc(st.label||t('step.n',{n:i+1}))+
        '</b><small>'+esc(facts.join(' · '))+'</small>'+(st.instruction?'<small class="route-call">'+esc(st.instruction)+'</small>':'')+'</span></button>';
    });
    return '<section class="route-card"><small>'+buildIconHtml(member, 14)+esc(identity.join(' · '))+'</small>'+
      '<button class="btn primary" data-act="play-route"'+(rows.length<2?' disabled':'')+'>'+ICON.play+esc(t('route.play'))+'</button>'+
      '<div class="route-steps">'+rows.join('')+'</div></section>';
  }
  function renderRoster() {
    const st = step();
    if(focusId && idx[focusId]?.kind!=='player') focusId='';
    const opts = ['<option value="">' + esc(t('opt.everyone')) + '</option>'].concat(doc.teams.map((tm) => '<optgroup label="' + esc(teamName(tm)) + '">' +
      tm.players.map((p) => '<option value="' + p.id + '"' + (focusId === p.id ? ' selected' : '') + '>' + esc(memberOf(p)?slotName(tm,p):'T'+tm.id.slice(1)+' · '+slotName(tm,p)) + '</option>').join('') + '</optgroup>'));
    let h = '<div class="sec">'+(preview?'<small class="preview-note">'+esc(t('preview.'+preview.kind))+'</small>':'')+
      '<label class="perspective">'+esc(t('route.title'))+'<select class="field" data-act="focus">' + opts.join('') + '</select></label>';
    if(focusId) h+=assignments(focusId);
    else if(preview?.kind==='guild') h+='<p class="hint">'+esc(t('route.choose'))+'</p>';
    const fp = focusId && posAt(focusId, here());
    if (fp && idx[focusId]) {
      // who is beside this player in this step, closest first
      const near = doc.teams.flatMap((tm) => tm.players.map((p) => ({ p, tm, q: posAt(p.id, here()) })))
        .filter((x) => x.p.id !== focusId && x.q && dist(x.q, fp) < NEAR).sort((a, b) => dist(a.q, fp) - dist(b.q, fp));
      h += '<div class="near"><b>' + esc(t('near.title', { name: idx[focusId].name })) + '</b>' + (near.length
        ? '<ul>' + near.map(({ p, tm }) => { const nm = memberOf(p); return '<li>' + (roleOf(p) || (nm && nm.classIcon) ? memberRoleIcon(nm, roleOf(p), 15) : '<span class="role-gap"></span>') + '<span>' + esc(slotName(tm, p)) + '</span><small>' + esc(teamName(tm)) + '</small></li>'; }).join('') + '</ul>'
        : '<p class="hint">' + esc(t('near.none')) + '</p>') + '</div>';
    }
    if (!seenGuide && !focusId && preview?.kind!=='guild') h += '<div class="welcome guide-wrap"><span>' + esc(t('guide.start')) + '</span>' +
      '<button data-act="help">' + esc(t('guide.more')) + '</button>' +
      '<button data-act="dismiss-guide" data-m="ok" title="' + esc(t('guide.ok')) + '" aria-label="' + esc(t('guide.ok')) + '">' + ICON.x + '</button></div>';
    h += '</div><div class="sec squads"><div class="sec-h">' + esc(t('sec.teams')) +
      '<button class="btn primary" data-act="setup-open">' + esc(t('btn.setup')) + '</button></div>';
    doc.teams.forEach((tm) => {
      const unplaced = tm.players.filter((p) => !st.pos[p.id]).length;
      const sending = tool === 'send' && sendTeam === tm.id;
      const open = openTeams.has(tm.id), rc = roleCounts(tm);
      const roles = rc.length ? '<div class="team-roles">' + rc.map(([r, n]) => '<span title="' + esc(t('role.' + r)) + '">' + roleIcon(r, 14) + n + '</span>').join('') + '</div>' : '';
      h += '<div class="team' + (open ? ' open' : '') + '" style="--tc:' + tm.color + '"><div class="team-h">' +
        '<button class="icon-btn fold" data-act="team-open" data-id="' + tm.id + '" aria-expanded="' + open + '" title="' + esc(t(open ? 'title.fold' : 'title.unfold')) + '">' + ICON.chev + '</button><span class="dot"></span>' +
        '<input data-act="tname" data-id="' + tm.id + '" value="' + esc(teamName(tm)) + '" aria-label="' + esc(t('aria.teamName')) + '">' +
        (!open && !unplaced ? roles : '') +
        '<button class="icon-btn' + (sending ? ' on' : '') + '" data-act="send" data-id="' + tm.id + '" title="' + esc(t('title.send')) + '">' + ICON.send + '</button>' +
        '<button class="icon-btn' + (tm.linked ? ' on' : '') + '" data-act="team-link" data-id="' + tm.id + '" title="' + esc(t(tm.linked ? 'title.linkOn' : 'title.linkOff')) + '">' + ICON.link + '</button>' +
        (unplaced ? '<button class="mini" data-act="team-place" data-id="' + tm.id + '" title="' + esc(t('title.place')) + '">' + esc(t('btn.place', { n: unplaced })) + '</button>' : '') +
        '</div>';
      // folded: one row of the five players (tap to pick, drag onto the map) and the role counts
      if (!open) {
        h += '<div class="team-mini">' + tm.players.map((p) => {
          const nm = slotName(tm, p), on = !!st.pos[p.id];
          return '<span class="chip' + (on ? '' : ' off') + (sel && sel.k === 'token' && sel.id === p.id ? ' sel' : '') + '" data-drag="' + p.id + '" data-act="pick" data-id="' + p.id + '" title="' + esc(nm + (on ? '' : ' · ' + t('st.notPlaced'))) + '">' + esc(nm) + '</span>';
        }).join('') + '</div></div>';
        return;
      }
      h += '<ul>';
      tm.players.forEach((p) => {
        const on = !!st.pos[p.id], down = on && isDown(p.id, here()), m = memberOf(p);
        const choices = '<option value="">' + esc(t(m ? 'opt.emptySlot' : 'opt.pickMember')) + '</option>' + doc.members.map((mm) => {
          const in2 = teamOfMember(mm.id);
          return '<option value="' + mm.id + '"' + (m && m.id === mm.id ? ' selected' : '') + '>' + esc(mm.name) + (in2 && in2 !== tm ? '  (' + esc(teamName(in2)) + ')' : '') + '</option>';
        }).join('');
        h += '<li class="pl' + (on ? '' : ' bench') + (m ? '' : ' empty') + (sel && sel.k === 'token' && sel.id === p.id ? ' sel' : '') + '" data-act="pick" data-id="' + p.id + '">' +
          '<span class="grip" data-drag="' + p.id + '" title="' + esc(t('title.drag')) + '">' + ICON.grip + '</span>' +
          '<span class="chip">' + esc(initials(slotName(tm, p))) + '</span>' +
          (m ? buildIconHtml(m, 16) : '') +
          '<select data-act="slot" data-id="' + p.id + '" aria-label="' + esc(t('aria.slot')) + '">' + choices + '</select>' +
          (roleOf(p) || (m && m.classIcon) ? '<span title="' + esc(t('role.' + (roleOf(p) || 'class'))) + '">' + memberRoleIcon(m, roleOf(p), 15) + '</span>' : '') +
          '<span class="state">' + esc(!on ? t('st.notPlaced') : down ? t('st.down') : carrying(p.id) ? t('st.hasTree') : '') + '</span></li>';
      });
      h += '</ul>' + roles + '</div>';
    });
    h += tip(esc(t('hint.teams'))) + '</div>';
    // Bulwark guard squads: they move on their own once the round starts
    const sq = squads();
    h += '<div class="sec"><div class="sec-h">' + esc(t('squad.sec')) + ' <small>' + sq.reduce((n, u) => n + u.ids.length, 0) + '/9</small></div>';
    if (!sq.length) h += '<div class="row" style="margin:0;justify-content:flex-start"><button class="btn" data-act="setup-open">' + esc(t('squad.set')) + '</button></div>';
    sq.forEach((u) => {
      const sending = tool === 'send' && sendTeam === u.id;
      h += '<div class="team squad" style="--tc:' + u.color + '"><div class="team-h"><span class="dot"></span><b class="squad-name">' + esc(u.name) + '</b>' +
        '<button class="icon-btn' + (sending ? ' on' : '') + '" data-act="send" data-id="' + u.id + '" title="' + esc(t('title.sendSquad')) + '">' + ICON.send + '</button>' +
        '<button class="icon-btn' + (u.linked ? ' on' : '') + '" data-act="squad-link" data-id="' + u.bw + '" title="' + esc(t(u.linked ? 'title.linkOn' : 'title.linkOff')) + '">' + ICON.link + '</button></div>' +
        '<div class="team-mini">' + u.ids.map((pid) => '<span class="chip' + (st.pos[pid] ? '' : ' off') + (sel && sel.k === 'token' && sel.id === pid ? ' sel' : '') + '" style="--tc:' + idx[pid].color + '" data-drag="' + pid + '" data-act="pick" data-id="' + pid + '" title="' + esc(idx[pid].name + ' · ' + teamName(idx[pid].team)) + '">' + esc(initials(idx[pid].name)) + '</span>').join('') + '</div></div>';
    });
    h += '</div>';
    // guild members: registered once, reused in every plan; folded unless the list is still empty
    const free = doc.members.filter((mm) => !teamOfMember(mm.id)).length;
    const mOpen = membersOpen || !doc.members.length;
    h += '<div class="sec"><button class="sec-h fold-h' + (mOpen ? ' open' : '') + '" data-act="members-open" aria-expanded="' + mOpen + '"><span>' + ICON.chev + esc(t('sec.members')) + '</span> <small>' + esc(t('members.count', { n: doc.members.length, free })) + '</small></button>';
    if (!mOpen) {
      // JubTse, 2026-11-22: "where do I locate the player management" - the folded list needs a visible way in
      h += '<div class="row" style="margin:0;justify-content:flex-start"><button class="btn" data-act="setup-open">' + esc(t('btn.editPlayers')) + '</button>' +
        (free ? '<button class="btn" data-act="autofill" title="' + esc(t('title.fill')) + '">' + esc(t('btn.fill')) + '</button>' : '') + '</div>';
      h += '</div>';
    } else {
    h += '<ul class="members">';
    doc.members.forEach((mm) => {
      const tm = teamOfMember(mm.id);
      h += '<li class="pl" style="--tc:' + (tm ? tm.color : 'var(--muted)') + '"><span class="dot"></span>' + buildIconHtml(mm, 15) +
        '<input data-act="mname" data-id="' + mm.id + '" value="' + esc(mm.name) + '" aria-label="' + esc(t('aria.memberName')) + '">' +
        '<span class="roles">' + ROLE_KEYS.map((r) => '<button class="role-btn' + (mm.role === r ? ' on' : '') + '" data-act="mrole" data-id="' + mm.id + '" data-v="' + r + '" title="' + esc(t('role.' + r)) + '" aria-label="' + esc(t('role.' + r)) + '">' + roleIcon(r, 15) + '</button>').join('') + classBtnHtml(mm, 15) + '</span>' +
        '<span class="state">' + esc(tm ? teamName(tm) : t('st.free')) + '</span>' +
        '<button class="icon-btn" data-act="mdel" data-id="' + mm.id + '" title="' + esc(t('title.removeMember')) + '">' + ICON.x + '</button></li>';
    });
    h += '</ul><textarea class="field" id="madd-text" rows="2" placeholder="' + esc(t('ph.addMembers')) + '"></textarea>' +
      '<div class="row"><button class="btn" data-act="madd">' + esc(t('btn.addMembers')) + '</button>' + (free ? '<button class="btn" data-act="autofill" title="' + esc(t('title.fill')) + '">' + esc(t('btn.fill')) + '</button>' : '') + '</div>' +
      '<p class="hint">One player per line: Name, Bulwark weapon 1, Bulwark weapon 2, Goose 1, Goose 2, Tree 1, Tree 2, Jungle 1, Jungle 2, Boss 1, Boss 2. Empty pairs inherit the previous build.</p></div>';
    }
    h += '<div class="sec"><div class="sec-h">' + esc(t('sec.enemies')) + '</div><ul class="enemies">';
    doc.enemies.forEach((e) => {
      h += '<li class="pl' + (sel && sel.k === 'token' && sel.id === e.id ? ' sel' : '') + (st.pos[e.id] ? '' : ' bench') + '" data-act="pick" data-id="' + e.id + '" style="--tc:' + SIDES.red.color + '">' +
        '<span class="grip" data-drag="' + e.id + '" title="' + esc(t('title.drag')) + '">' + ICON.grip + '</span>' +
        '<span class="chip enemy"><span>E' + esc(e.id.replace(/\D/g, '')) + '</span></span>' +
        '<input data-act="ename" data-id="' + e.id + '" value="' + esc(enemyName(e)) + '" aria-label="' + esc(t('aria.enemyName')) + '">' +
        '<button class="icon-btn" data-act="enemy-del" data-id="' + e.id + '" title="' + esc(t('title.delMarker')) + '">' + ICON.x + '</button></li>';
    });
    h += '</ul><button class="btn" data-act="enemy-add" style="margin-top:6px">' + esc(t('btn.addEnemy')) + '</button></div>';
    if (ICONS) h += '<div class="sec"><p class="hint" style="margin:0">' + esc(t('credit.icons')) + '</p></div>';
    $('#roster').innerHTML = sheetHead('sheet.teams') + h;
    const active=$('.route-step[aria-current=step]');
    if(active) {
      const list=active.parentElement;
      list.scrollTop=active.offsetTop-(list.clientHeight-active.offsetHeight)/2;
    }
  }

  function teamButtons(targetId) {
    return '<div class="team-btns">' + doc.teams.map((tm) => unitById(tm.id)).concat(squads()).map((u) => '<button class="btn" style="--tc:' + u.color + '" data-act="send-to" data-id="' + u.id + '" data-v="' + targetId + '"><span class="dot"></span>' + esc(u.name) + '</button>').join('') + '</div>';
  }
  function selectedHtml() {
    const k = here();
    if (!sel) return tip(esc(t('hint.clickSomething')), 'margin:0');
    if (sel.k === 'token') {
      const info = idx[sel.id]; const p = step().pos[sel.id]; const down = isDown(sel.id, k); const tr = carrying(sel.id);
      let h = '<div class="insp-title"><span class="chip' + (info.kind === 'enemy' ? ' enemy' : '') + '" style="--tc:' + info.color + '"><span>' + esc(info.kind === 'enemy' ? 'E' + sel.id.replace(/\D/g, '') : initials(info.name)) + '</span></span>' + esc(info.name) +
        (info.kind === 'player' ? ' <small>' + esc(teamName(info.team)) + '</small>' : '') + '</div>';
      if (info.empty) h += '<p class="hint">' + esc(t('hint.emptySlot')) + '</p>';
      if (info.kind === 'player' && !info.empty) {
        const selMem = memberOf(info.team.players.find((x) => x.id === sel.id));
        h += '<div class="row"><span>' + esc(t('sec.role')) + '</span><div class="seg">' + [''].concat(ROLE_KEYS).map((r) =>
          '<button data-act="prole" data-id="' + sel.id + '" data-v="' + r + '" class="' + (info.role === r ? 'on' : '') + '" title="' + esc(t(r ? 'role.' + r : 'role.none')) + '">' + (r ? roleIcon(r, 15) : '–') + '</button>').join('') + classBtnHtml(selMem, 15) + '</div></div>';
        const gb = guardOf(sel.id);
        if (gb) h += '<p class="hint" style="color:var(--text)">' + esc(t('guard.at', { bw: t('bw.' + gb) })) + '</p>';
        else if (assignedTower(sel.id)) h += '<p class="hint">' + esc(t('guard.back', { bw: t('bw.' + assignedTower(sel.id)), team: teamName(info.team) })) + '</p>';
        const cls = classText(selMem);
        h += '<div class="row cls-row"><span>' + esc(t('setup.class')) + '</span><span class="cls">' + buildIconHtml(selMem, 16) + (cls ? esc(cls) : '<small>–</small>') + '</span><button class="mini" data-act="setup-open">' + esc(t('btn.edit')) + '</button></div>';
      }
      if (!p) return h + '<p class="hint">' + esc(t('hint.notOnMap')) + '</p>';
      if (tr) h += '<p class="hint">' + esc(t(tr.side === 'blue' ? 'hint.carryingOur' : 'hint.carryingEnemy')) + '</p>';
      h += '<div class="stack">';
      if (info.kind === 'player') { const u = unitOf(sel.id); if (u) h += '<button class="btn" data-act="send" data-id="' + u.id + '">' + ICON.send + esc(t('btn.sendTeam', { team: u.name })) + '</button>'; }
      h += '<button class="btn" data-act="down" data-id="' + sel.id + '">' + esc(t(down ? 'btn.downBack' : 'btn.downMark')) + '</button>';
      { const ck = hasChicken(sel.id, k); h += '<button class="btn' + (ck ? ' on' : '') + '" data-act="chicken" data-id="' + sel.id + '" title="' + esc(t('title.chicken')) + '">' + chickenIcon(16) + esc(t(ck ? 'btn.chickenUsed' : 'btn.chickenGive')) + '</button>'; }
      if (info.kind === 'player') h += '<button class="btn" data-act="focus-one" data-id="' + sel.id + '">' + esc(t(focusId === sel.id ? 'btn.showEveryone' : 'btn.viewAsThis')) + '</button>';
      h += '<button class="btn danger" data-act="take-off" data-id="' + sel.id + '">' + esc(t('btn.takeOff')) + '</button></div>';
      if (tr) h += '<p class="hint">' + esc(t('hint.carrierDown')) + '</p>';
      return h;
    }
    if (sel.k === 'team') {
      const u = unitById(sel.id), st = step();
      const onMap = u.ids.filter((pid) => st.pos[pid]), down = onMap.filter((pid) => isDown(pid, k)).length;
      return '<div class="insp-title"><span class="dot" style="--tc:' + u.color + ';width:14px;height:14px"></span>' + esc(u.name) + '</div>' +
        '<p class="hint">' + esc(t('hint.teamOnMap', { on: onMap.length, all: u.ids.length }) + (down ? t('hint.teamDown', { n: down }) : '')) + (showTips() ? ' ' + esc(t('hint.dragMarker')) : '') + '</p>' +
        '<p class="hint" style="color:var(--text)">' + u.ids.map((pid) => esc(idx[pid] ? idx[pid].name : '')).join(', ') + '</p>' +
        '<div class="stack"><button class="btn" data-act="send" data-id="' + u.id + '">' + ICON.send + esc(t('btn.sendTeam', { team: u.name })) + '</button>' +
        '<button class="btn" data-act="teams">' + esc(t('btn.showPlayers')) + '</button></div>';
    }
    if (sel.k === 'camp') {
      return '<div class="insp-title">' + esc(t('camp', { id: sel.id })) + ' <small>' + esc(t('small.jungle')) + '</small></div>' + tip(esc(t('hint.camp'))) + teamButtons('camp-' + sel.id);
    }
    if (sel.k === 'gate') {
      const st = bossAt(sel.id, k);
      return '<div class="insp-title">' + esc(t('gate.' + sel.id)) + '</div>' + tip(esc(t('hint.gate'))) +
        '<div class="seg" style="margin-top:6px">' + [['', 'boss.none'], ['up', 'boss.up'], ['dead', 'boss.dead']].map(([v, n]) => '<button data-act="boss" data-id="' + sel.id + '" data-v="' + v + '" class="' + (st === v ? 'on' : '') + '">' + esc(t(n)) + '</button>').join('') + '</div>' +
        tip(esc(t('hint.sendHere'))) + teamButtons('gate-' + sel.id);
    }
    if (sel.k === 'outpost') {
      const own = outpostAt(sel.id, k);
      return '<div class="insp-title">' + esc(t('outpost.' + sel.id)) + '</div>' + tip(esc(t('hint.outpost'))) +
        '<div class="seg" style="margin-top:6px">' + [['', 'own.none'], ['blue', 'own.blue'], ['red', 'own.red']].map(([v, n]) => '<button data-act="outpost" data-id="' + sel.id + '" data-v="' + v + '" class="' + (own === v ? 'on' : '') + '">' + esc(t(n)) + '</button>').join('') + '</div>' +
        tip(esc(t('hint.sendHere'))) + teamButtons('outpost-' + sel.id);
    }
    if (sel.k === 'tree') {
      const tr = treeIn(k, sel.id); if (!tr) return '';
      const who = tr.s === 'carried' && idx[tr.by] ? idx[tr.by].name : null;
      return '<div class="insp-title">' + esc(t('tree.' + sel.id)) + '</div>' +
        '<p class="hint">' + esc(who ? t('hint.carriedBy', { name: who }) : t('hint.onGround')) + (showTips() ? ' ' + esc(t('hint.treeDrag')) : '') + '</p>' +
        '<div class="stack">' + (who ? '<button class="btn" data-act="tree-drop" data-id="' + sel.id + '">' + esc(t('btn.dropHere')) + '</button>' : '') +
        '<button class="btn' + (tr.slow ? ' on' : '') + '" data-act="tree-slow" data-id="' + sel.id + '">' + esc(t(tr.slow ? 'btn.slowed' : 'btn.markSlow')) + '</button></div>';
    }
    if (sel.k === 'goose') {
      const alive = gooseAlive(sel.id, k);
      return '<div class="insp-title">' + esc(t('goose.' + sel.id)) + '</div>' +
        '<p class="hint">' + esc(t(alive ? 'hint.gooseAlive' : 'hint.gooseDead')) + '</p>' +
        '<div class="stack"><button class="btn" data-act="goose" data-id="' + sel.id + '">' + esc(t(alive ? 'btn.gooseDies' : 'btn.aliveAgain')) + '</button></div>' +
        tip(esc(t('hint.sendHere'))) + teamButtons('goose-' + sel.id);
    }
    if (sel.k === 'bulwark') {
      const up = bulwarkUp(sel.id, k);
      return '<div class="insp-title">' + esc(t('bw.' + sel.id)) + '</div><p class="hint">' + esc(t(up ? 'hint.standing' : 'hint.destroyed')) + '</p>' +
        '<div class="stack"><button class="btn" data-act="bulwark" data-id="' + sel.id + '">' + esc(t(up ? 'btn.destroyedHere' : 'btn.standingAgain')) + '</button></div>' +
        (GUARD_BWS.includes(sel.id) ? '<div class="sec-h" style="margin:12px 0 6px">' + esc(t('guard.title', { n: guards()[sel.id].filter(Boolean).length })) + '</div>' + guardPickers(sel.id) +
          (!guards()[sel.id].some(Boolean) ? '' : up ? '<div class="stack"><button class="btn" data-act="send" data-id="g-' + sel.id + '">' + ICON.send + esc(t('btn.sendTeam', { team: t('squad.' + sel.id) })) + '</button></div>'
            : '<p class="hint" style="color:var(--text)">' + esc(t('guard.down')) + '</p>') +
          tip(esc(t('guard.hint'))) : '') +
        tip(esc(t('hint.sendHere'))) + teamButtons('bw-' + sel.id);
    }
    if (sel.k === 'arrow') {
      const a = step().arrows.find((x) => x.id === sel.id);
      return '<div class="insp-title">' + esc(t('arrow')) + '</div><div class="row" style="justify-content:flex-start">' + ARROW_COLORS.map((c) => '<button class="swatch' + (c === a.color ? ' on' : '') + '" style="background:' + c + '" data-act="arrow-color" data-v="' + c + '" aria-label="' + esc(t('aria.colour')) + '"></button>').join('') + '</div>' +
        '<div class="stack"><button class="btn danger" data-act="arrow-del">' + esc(t('btn.delArrow')) + '</button></div>';
    }
    if (sel.k === 'drawing') {
      const dw = step().drawings.find((x) => x.id === sel.id);
      return '<div class="insp-title">' + esc(t('drawing')) + '</div><div class="row" style="justify-content:flex-start">' + ARROW_COLORS.map((c) => '<button class="swatch' + (c === dw.color ? ' on' : '') + '" style="background:' + c + '" data-act="draw-color" data-v="' + c + '" aria-label="' + esc(t('aria.colour')) + '"></button>').join('') + '</div>' +
        '<div class="stack"><button class="btn danger" data-act="draw-del">' + esc(t('btn.delDrawing')) + '</button></div>';
    }
    if (sel.k === 'prop') {
      const m=step().props.find(x=>x.id===sel.id);
      return '<div class="insp-title">'+propIcon(m.kind)+esc(t('prop.'+m.kind))+'</div>'+
        '<label>'+esc(t('prop.label'))+'<input class="field" data-act="prop-label" maxlength="24" value="'+esc(m.label)+'"></label>'+
        '<p class="hint">'+esc(t('prop.hint'))+'</p><div class="stack"><button class="btn danger" data-act="prop-del">'+esc(t('btn.delete'))+'</button></div>';
    }
    if (sel.k === 'note') {
      const n = step().notes.find((x) => x.id === sel.id);
      return '<div class="insp-title">' + esc(t('note')) + '</div><textarea class="field" data-act="note-text" id="note-text">' + esc(n.text) + '</textarea>' +
        '<div class="stack"><button class="btn danger" data-act="note-del">' + esc(t('btn.delNote')) + '</button></div>';
    }
    return '';
  }

  // Tactical duties belong to the numbered slot in this plan. They never edit
  // a member's combat role, move a token, or grant possession of an objective.
  let dutySlot='p1';
  const dutyNames = id => (plan().duties?.[id] || []).map(key=>t('duty.'+key));
  function setObjective(team, target) {
    if (target) (step().objectives ||= {})[team]=target;
    else if (step().objectives) delete step().objectives[team];
  }
  const teamDot = tm => '<i class="dot" style="--tc:'+tm.color+'"></i>';
  function teamOrders(st, opened) {
    const groups=TARGETS.map(tg=>{
      const teams=doc.teams.filter(tm=>st.objectives?.[tm.id]===tg.id);
      if (!teams.length) return '';
      return '<div class="objective-group"><b>'+esc(targetName(tg))+'</b><span>'+
        teams.map(tm=>'<span>'+teamDot(tm)+esc(teamName(tm))+'</span>').join('')+'</span></div>';
    }).join('');
    const fields=doc.teams.map(tm=>'<label class="team-order"><span>'+teamDot(tm)+esc(teamName(tm))+
      '</span><select class="field" data-act="objective" data-id="'+tm.id+'"><option value="">'+esc(t('brief.none'))+'</option>'+
      TARGETS.map(tg=>'<option value="'+tg.id+'"'+(st.objectives?.[tm.id]===tg.id?' selected':'')+'>'+esc(targetName(tg))+'</option>').join('')+
      '</select></label>').join('');
    return '<div class="sec"><div class="sec-h">'+esc(t('brief.orders'))+'</div>'+groups+
      '<details id="orders-editor"'+(opened?' open':'')+'><summary>'+esc(t('brief.assign'))+
      '</summary>'+fields+'<p class="hint">'+esc(t('brief.send'))+'</p></details></div>';
  }
  function dutyList(st, opened) {
    const players=doc.teams.flatMap(tm=>tm.players.map(p=>idx[p.id]));
    if(!idx[dutySlot]) dutySlot=players[0].id;
    const options=players.map(p=>'<option value="'+p.id+'"'+(p.id===dutySlot?' selected':'')+'>'+
      esc(teamName(p.team)+' · '+p.name)+'</option>').join('');
    const checks=GVG.DUTIES.map(key=>'<label><input type="checkbox" data-act="duty" value="'+key+'"'+
      (plan().duties?.[dutySlot]?.includes(key)?' checked':'')+'>'+esc(t('duty.'+key))+'</label>').join('');
    const row=(p,items)=>items.length?'<div class="duty-row"><b>'+teamDot(p.team)+esc(p.name)+'</b><span>'+esc(items.join(' · '))+'</span></div>':'';
    const planned=players.map(p=>row(p,dutyNames(p.id))).join('');
    const current=players.map(p=>row(p,activeDuties(p.id,st,here()))).join('');
    return '<div class="sec"><div class="sec-h">'+esc(t('brief.duties'))+'</div>'+planned+
      '<details id="duty-editor"'+(opened?' open':'')+'><summary>'+esc(t('brief.edit'))+'</summary>'+
      '<select class="field" data-act="duty-slot" aria-label="'+esc(t('brief.edit'))+'">'+options+'</select>'+
      '<div class="duty-checks">'+checks+'</div><p class="hint">'+esc(t('brief.slots'))+'</p></details></div>'+
      (current?'<div class="sec"><div class="sec-h">'+esc(t('brief.current'))+'</div>'+current+'</div>':'');
  }
  // Step annotations use the existing countdown. Nothing here simulates casts or cooldowns.
  const markerStyles={
    trap:{color:'#ffbf86',path:'M2 10Q3 3 12 3T22 10L17 7l-2 3-3-4-3 4-2-3zM2 14l5 3 2-3 3 4 3-4 2 3 5-3Q21 21 12 21T2 14Z'},
    decoy:{color:'#d4c3ff',path:'M6 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM1 20v-3q5-6 10 0v3M15 4a4 4 0 1 1 0 7M15 14q7 0 7 6'},
    custom:{color:'#a7d8ff',path:'M5 21V3l14 4-14 5M2 21h6'}
  };
  const propName=m=>t('prop.'+m.kind)+(m.label?' · '+m.label:'');
  const propIcon=kind=>'<span class="prop-icon" style="color:'+markerStyles[kind].color+'">'+lineIcon(markerStyles[kind].path)+'</span>';
  function propSvg(m,selected) {
    const {color,path}=markerStyles[m.kind];
    const label=m.label?'<text y="'+(m.y>H-50?-31:42)+'" text-anchor="middle" font-size="16" font-weight="650" fill="white" stroke="#141619" stroke-width="4" paint-order="stroke">'+esc(shortName(m.label,16))+'</text>':'';
    return '<g data-k="prop" data-id="'+m.id+'" transform="translate('+m.x+' '+m.y+')" aria-label="'+esc(propName(m))+'">'+
      '<title>'+esc(propName(m))+'</title>'+
      (selected?'<rect x="-27" y="-27" width="54" height="54" rx="13" fill="none" stroke="white" stroke-width="2"/>':'')+
      '<rect x="-22" y="-22" width="44" height="44" rx="10" fill="#181b21" stroke="'+color+'" stroke-width="3"/>'+
      '<path transform="translate(-16 -16) scale(1.333)" d="'+path+'" stroke="'+color+'" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'+label+'</g>';
  }
  function tacticsHtml(st) {
    const skills=st.skills||[], props=st.props||[];
    const previous=new Set(steps().flatMap(s=>s.skills||[]));
    const chips=skills.map((name,i)=>'<span class="skill-chip">'+esc(name)+
      '<button type="button" data-act="skill-del" data-i="'+i+'" aria-label="'+esc(t('btn.delete')+' '+name)+'">'+ICON.x+'</button></span>').join('');
    const suggestions=[...previous].filter(s=>!skills.includes(s)).map(s=>'<option value="'+esc(s)+'"></option>').join('');
    const buttons=GVG.PROPS.map(kind=>'<button class="btn" data-act="prop-arm" data-v="'+kind+'" aria-pressed="'+(placing?.kind===kind)+'">'+propIcon(kind)+esc(t('prop.'+kind))+'</button>').join('');
    const list=props.map(m=>{
      const nearest=nearestTarget([m.x,m.y],130);
      return '<button class="prop-row" data-act="prop-select" data-id="'+m.id+'">'+propIcon(m.kind)+
        '<span>'+esc(m.label||t('prop.'+m.kind))+'</span><small>'+esc(nearest?targetName(nearest):m.x+', '+m.y)+'</small></button>';
    }).join('');
    return '<section class="sec tactics"><div class="sec-h">'+esc(t('tactic.skills'))+
      '<button class="skill-time" data-act="skill-time"'+(st.at==null?'':' hidden')+'>'+esc(t('tactic.setTime'))+'</button></div>'+
      (chips?'<div class="skill-chips">'+chips+'</div>':'')+
      '<form id="skill-form"><input id="skill-name" class="field" maxlength="36" autocomplete="off" list="skill-list" placeholder="'+esc(t('tactic.name'))+'" aria-label="'+esc(t('tactic.name'))+'">'+
      '<datalist id="skill-list">'+suggestions+'</datalist><button class="btn" type="submit" aria-label="'+esc(t('tactic.add'))+'">'+ICON.plus+'</button></form>'+
      '<div class="sec-h">'+esc(t('tactic.props'))+'</div><div class="prop-buttons">'+buttons+'</div>'+list+'</section>';
  }
  document.addEventListener('submit',e=>{
    if (e.target.id!=='skill-form') return;
    e.preventDefault();
    const input=$('#skill-name'), name=input.value.trim();
    if(!name || anim) return;
    if((step().skills||[]).some(s=>s.toLowerCase()===name.toLowerCase())) {
      toast(t('tactic.duplicate')); input.select(); return;
    }
    snapshot(); (step().skills ||= []).push(name); commit();
    $('#skill-name').focus();
  });
  function armProp(kind) {
    stop(); sel=null; sendTeam=null;
    if (narrow() && sheet) setSheet('');
    tool='prop'; placing={kind,step:step()};
    $('#prop-prompt').innerHTML=propIcon(kind)+'<span>'+esc(t('prop.place',{name:t('prop.'+kind)}))+'</span>'+
      '<button class="btn" data-act="prop-cancel">'+esc(t('btn.cancel'))+'</button>';
    render();
  }
  function editProp(id) {
    sel={k:'prop',id}; tool='select';
    if (!narrow() || sheet!=='inspector') setSheet('inspector');
    render();
    $('#inspector').scrollTop=0;
  }
  function removeProp() {
    if(sel?.k!=='prop') return;
    snapshot(); step().props=step().props.filter(m=>m.id!==sel.id);
    sel=null; commit(); setSheet('brief');
  }
  function markerPoint(x,y) {
    return R([clamp(x,24,W-24),clamp(y,24,H-24)]);
  }

  function renderBrief() {
    const box=$('#brief');
    if (pane!=='brief' && sheet!=='brief') { box.replaceChildren(); return; }
    const pl=plan(), st=step();
    const same=box.dataset.plan===pl.id;
    const opened=id=>same && box.querySelector('#'+id)?.open;
    const ordersOpen=same && box.querySelector('#orders-editor')?opened('orders-editor'):!Object.keys(st.objectives||{}).length;
    box.setAttribute('aria-label',t('sheet.brief'));
    box.dataset.plan=pl.id;
    box.innerHTML=sheetHead('sheet.brief')+
      '<div class="sec"><div class="sec-h">'+esc(t('sec.step',{k:here()+1,n:steps().length}))+
      '<input id="brief-clock" class="field" aria-label="'+esc(t('matchTime'))+'" title="'+esc(t('tactic.clock'))+'" data-act="brief-clock" placeholder="--:--" value="'+(st.at==null?'':fmt(st.at))+'"></div>'+
      '<strong class="call-title">'+esc(st.label||t('step.n',{n:here()+1}))+'</strong>'+
      '<label class="call-label">'+esc(t('brief.call'))+'<textarea class="field" data-act="instruction" rows="2" maxlength="400" placeholder="'+
      esc(t('brief.prompt'))+'">'+esc(st.instruction||'')+'</textarea></label></div>'+
      tacticsHtml(st)+teamOrders(st,ordersOpen)+dutyList(st,opened('duty-editor'))+
      '<div class="sec"><details id="opponent-editor"'+(opened('opponent-editor')?' open':'')+'><summary>'+esc(t('brief.rivals'))+
      '<small>'+esc(t('brief.private'))+'</small></summary><p class="hint">'+esc(t('brief.privacy'))+
      (preview?'<br>'+esc(t('preview.'+preview.kind)):'')+'</p>'+
      '<input class="field" data-act="opponent" maxlength="80" autocomplete="off" aria-label="'+esc(t('brief.guild'))+'" placeholder="'+
      esc(t('brief.guild'))+'" value="'+esc(pl.opponent||'')+'">'+
      '<textarea class="field" data-act="intel" rows="3" maxlength="1200" aria-label="'+esc(t('brief.notes'))+'" placeholder="'+
      esc(t('brief.notes'))+'">'+esc(pl.intel||'')+'</textarea></details></div>'+
      '<div class="sec"><div class="sec-h">'+esc(t('sec.plan'))+'</div><input class="field" data-act="plan-name" value="'+
      esc(pl.name)+'" aria-label="'+esc(t('aria.planName'))+'"><button class="btn" data-act="plan-copy">'+esc(t('btn.copyPlan'))+'</button></div>';
    if (!same) box.scrollTop=0;
    if (anim) box.querySelectorAll('input,select,textarea,button:not([data-act=sheet-close])').forEach(el=>el.disabled=true);
  }

  function renderInspector() {
    const k = here(), st = step(), n = steps().length;
    const selHtml = sel ? selectedHtml() : '';
    let h = selHtml ? '<div class="sec"><div class="sec-h">' + esc(t('sec.selected')) + '</div>' + selHtml + '</div>' : '';
    h += '<div class="sec"><div class="sec-h">' + esc(t('sec.step', { k: k + 1, n })) + '</div>' +
      '<input class="field" data-act="step-label" aria-label="' + esc(t('ph.stepName')) + '" value="' + esc(st.label) + '" placeholder="' + esc(t('ph.stepName')) + '">' +
      '<label>Phase <select class="field" data-act="step-phase">' + [''].concat(PHASES).map(ph => '<option value="' + ph + '"' + (phaseOfStep(st) === ph ? ' selected' : '') + '>' + esc(phaseLabel(ph)) + '</option>').join('') + '</select></label>' +
      '<div class="row" style="margin-top:8px"><span>' + esc(t('matchTime')) + ' <small>' + esc(t('optional')) + '</small></span><input class="field time" data-act="step-at" value="' + (st.at != null ? fmt(st.at) : '') + '" placeholder="--:--" aria-label="' + esc(t('matchTime')) + '"></div>' +
      '<div class="seg small">' + [[1500, 'pick.boss1'], [1200, 'pick.half'], [900, 'pick.boss2'], ['', 'pick.none']].map(([v, nm]) => '<button data-act="step-at-pick" data-v="' + v + '" class="' + (String(st.at == null ? '' : st.at) === String(v) ? 'on' : '') + '">' + esc(t(nm)) + '</button>').join('') + '</div>' +
      '<div class="stack"><button class="btn primary" data-act="add-step">' + ICON.plus + esc(t('btn.addStepAfter')) + '</button></div>' +
      '<div class="stack"><button class="btn" data-act="copy-step">Copy step</button></div>' +
      '<div class="stack"><button class="btn" data-act="branch-step" title="' + esc(t('title.branch')) + '">' + esc(t('btn.branch')) + '</button></div>' +
      (!(st.children || []).length ? (() => {
        const graph = window.GVG_STEP_GRAPH.inspect(plan().steps);
        const targets = plan().steps.filter(s => window.GVG_STEP_GRAPH.canConnect(graph, st.id, s.id) && graph.incoming.get(s.id).length);
        return targets.length ? '<label>Continue into existing step <select class="field" data-act="converge"><option value="">Choose a step…</option>' + targets.map(s => '<option value="' + esc(s.id) + '">' + esc(s.label || s.id) + '</option>').join('') + '</select></label>' : '';
      })() : '') +
      (() => {
        const graph = window.GVG_STEP_GRAPH.inspect(plan().steps);
        const targets = (st.children || []).map(id => graph.byId.get(id)).filter(s => s && graph.incoming.get(s.id).length > 1);
        return targets.length ? '<label>Disconnect shared continuation <select class="field" data-act="disconnect-join"><option value="">Choose a step…</option>' + targets.map(s => '<option value="' + esc(s.id) + '">' + esc(s.label || s.id) + '</option>').join('') + '</select></label>' : '';
      })() +
      (() => {
        const graph = window.GVG_STEP_GRAPH.inspect(plan().steps);
        if (graph.incoming.get(st.id).length !== 1 || st.children.length > 1) return '';
        const targets = plan().steps.filter(s => !s.children.length && window.GVG_STEP_GRAPH.canConnect(graph, s.id, st.id));
        return targets.length ? '<label>Move step to branch end <select class="field" data-act="move-step-to"><option value="">Choose a branch end…</option>' + targets.map(s => '<option value="' + esc(s.id) + '">' + esc(s.label || s.id) + '</option>').join('') + '</select></label>' : '';
      })() +
      '<div class="row three"><button class="btn" data-act="step-left"' + (k ? '' : ' disabled') + '>' + esc(t('btn.earlier')) + '</button><button class="btn" data-act="step-right"' + (k < n - 1 ? '' : ' disabled') + '>' + esc(t('btn.later')) + '</button><button class="btn danger" data-act="step-del"' + (n > 1 ? '' : ' disabled') + '>' + esc(t('btn.delete')) + '</button></div>' +
      // who holds a chicken in this step
      (() => { const ids = Object.keys(st.chickens || {}).filter((id) => st.chickens[id] && idx[id]); return ids.length ? '<p class="hint" style="color:var(--text);display:flex;gap:6px;align-items:center">' + chickenIcon(16) + esc(t('step.chickens', { names: ids.map((id) => idx[id].name).join(', ') })) + '</p>' : ''; })() +
      // JubTse, 2026-11-22: "is there a way to clear the map of all the players"
      '<div class="stack"><button class="btn danger" data-act="clear-map"' + (Object.keys(st.pos).length ? '' : ' disabled') + ' title="' + esc(t('title.clearMap')) + '">' + esc(t('btn.clearMap')) + '</button></div>' +
      tip(esc(t('hint.step'))) + '</div>';
    h += '<div class="sec"><div class="sec-h">' + esc(t('sec.plan')) + '</div><input class="field" data-act="plan-name" value="' + esc(plan().name) + '" aria-label="' + esc(t('aria.planName')) + '">' +
      '<div class="stack"><button class="btn" data-act="plan-copy">' + esc(t('btn.copyPlan')) + '</button>' + (doc.plans.length > 1 ? '<button class="btn danger" data-act="plan-del">' + esc(t('btn.delPlan')) + '</button>' : '') + '</div>' +
      tip(esc(t('hint.plan'))) + '</div>';
    if (!sel && seenGuide && showTips()) h += '<div class="sec">' + tip(esc(t('hint.clickSomething'))) + '</div>';
    $('#inspector').innerHTML = sheetHead('sheet.details') + h;
  }

  function branchHtml() {
    const list = steps();
    const parts = [];
    list.forEach((st, i) => {
      const kids = (st.children || []).map((id) => stepFrom(id)).filter(Boolean);
      if (kids.length > 1) {
        const activeId = list[i + 1] ? list[i + 1].id : '';
        parts.push('<span class="branch-group"><span class="branch-from">' + esc(st.label || t('step.n', { n: i + 1 })) + ':</span>' +
          kids.map((k) => {
            const nm = k.label || t('step.n', { n: i + 2 });
            return '<button class="branch-chip' + (k.id === activeId ? ' on' : '') + '" data-act="branch-go" data-parent="' + esc(st.id) + '" data-id="' + k.id + '" title="' + esc(nm) + '">' + esc(nm) + '</button>';
          }).join('') +
          '</span>');
      }
    });
    parts.push('<button class="branch-chip add" data-act="branch-step" title="' + esc(t('title.branch')) + '">+ ' + esc(t('btn.branch')) + '</button>');
    return parts.join('');
  }

  // One node per step, with columns based on the longest path from the root.
  function branchOverviewHtml() {
    const pl = plan();
    if (!pl.steps.some(st => (st.children || []).length > 1)) { branchExpanded = false; return ''; }
    const graph = window.GVG_STEP_GRAPH.inspect(pl.steps);
    const { depth, rows, rowCount } = window.GVG_STEP_GRAPH.layout(graph);
    const columnWidths = Array(Math.max(...depth.values()) + 1).fill(120);
    if (markerTextContext) markerTextContext.font = '550 14px Manrope, system-ui, sans-serif';
    pl.steps.forEach(st => {
      const name = st.label || st.id, column = depth.get(st.id);
      const measured = markerTextContext ? markerTextContext.measureText(name).width : textW(name, 14);
      columnWidths[column] = Math.max(columnWidths[column], Math.ceil(measured) + 20);
    });
    const offsets = []; let width = 0;
    columnWidths.forEach(w => { offsets.push(width); width += w + 25; });
    const height = rowCount * 34;
    const x = id => offsets[depth.get(id)], y = id => rows.get(id) * 34;
    const active = new Set(pl.path), activeEdges = new Set(pl.path.slice(1).map((id, i) => pl.path[i] + '\0' + id));
    let edges = '';
    pl.steps.forEach(st => st.children.forEach(child => {
      const x1 = x(st.id) + columnWidths[depth.get(st.id)], y1 = y(st.id) + 15, x2 = x(child), y2 = y(child) + 15;
      edges += '<path class="branch-edge' + (activeEdges.has(st.id + '\0' + child) ? ' on' : '') + '" d="M' + x1 + ' ' + y1 + ' C' + (x1 + 12) + ' ' + y1 + ' ' + (x2 - 12) + ' ' + y2 + ' ' + x2 + ' ' + y2 + '"/>';
    }));
    return '<section class="branch-viewer' + (branchExpanded ? ' expanded' : '') + '" aria-label="Branch viewer"><div class="branch-viewer-head"><span>Branch viewer' + (branchExpanded ? ' · fitted to timeline' : '') + '</span><button class="btn" data-act="branch-expand" aria-expanded="' + branchExpanded + '">' + (branchExpanded ? 'Collapse' : 'Expand') + '</button></div><div class="branch-overview" aria-label="Branch graph"><div class="branch-graph" style="width:' + width + 'px;height:' + height + 'px"><svg aria-hidden="true" width="' + width + '" height="' + height + '">' + edges + '</svg>' +
      pl.steps.map(st => {
        const name = st.label || st.id;
        return '<button class="branch-route-step' + (active.has(st.id) ? ' on' : '') + '" style="left:' + x(st.id) + 'px;top:' + y(st.id) + 'px;width:' + columnWidths[depth.get(st.id)] + 'px" data-act="graph-node-go" data-id="' + esc(st.id) + '" data-step-insert="' + esc(st.id) + '" title="' + esc(name) + ' — drop a step to insert before this step">' + esc(name) + '</button>';
      }).join('') + '</div></div></section>';
  }

  function fitExpandedBranch() {
    if (!branchExpanded) return;
    const viewport = $('.branch-viewer.expanded .branch-overview'), graph = viewport?.querySelector('.branch-graph');
    if (!viewport || !graph) return;
    const width = parseFloat(graph.style.width), height = parseFloat(graph.style.height);
    if (!(width > 0 && height > 0 && viewport.clientWidth > 0)) return;
    // Keep the expanded viewer in the timeline and leave room for the map.
    const scale = Math.min(1, viewport.clientWidth / width, Math.max(80, window.innerHeight * 0.45) / height);
    viewport.style.height = Math.ceil(height * scale) + 'px';
    graph.style.transform = 'scale(' + scale + ')';
    graph.style.marginLeft = Math.max(0, (viewport.clientWidth - width * scale) / 2) + 'px';
  }
  window.addEventListener('resize', fitExpandedBranch);

  function renderTimeline() {
    const k = here(), n = steps().length;
    const timeline = $('#timeline'), planId = plan().id;
    const previousPlan = timeline.dataset.planId;
    const previousStepsScroll = previousPlan === planId ? ($('#steps')?.scrollLeft || 0) : 0;
    const oldViewer = timeline.querySelector('.branch-viewer');
    const oldBranch = oldViewer?.querySelector('.branch-overview');
    if (previousPlan && oldBranch && !oldViewer.classList.contains('expanded')) {
      branchScrollPositions.set(previousPlan, { left: oldBranch.scrollLeft, top: oldBranch.scrollTop });
    }
    const chips = steps().map((st, i) => {
      const title=[st.label || t('step.n',{n:i+1}),...(st.skills||[]),...(st.props||[]).map(propName)].join(' · ');
      const chip = '<button class="stp' + (i === k ? ' on' : '') + '" draggable="true" data-step-drag="' + esc(st.id) + '" data-act="go" data-i="' + i + '" title="' + esc(title) + '">' +
        (st.skills?.length?'<i class="skill-dot" aria-label="'+esc(st.skills.join(', '))+'"></i>':'') +
        '<b>' + (i + 1) + '</b><span>' + esc(st.label || t('step.n', { n: i + 1 })) + '</span>' + (st.at != null ? '<time>' + fmt(st.at) + '</time>' : '') + '</button>';
      // the current step gets ‹ › to move it earlier or later (JubTse, 2026-11-21: "I cant adjust the sequence")
      if (i !== k || n < 2) return chip;
      return '<span class="stp-wrap"><button class="stp-nudge" data-act="step-left" title="' + esc(t('title.stepEarlier')) + '" aria-label="' + esc(t('title.stepEarlier')) + '"' + (i ? '' : ' disabled') + '>‹</button>' + chip +
        '<button class="stp-nudge" data-act="step-right" title="' + esc(t('title.stepLater')) + '" aria-label="' + esc(t('title.stepLater')) + '"' + (i < n - 1 ? '' : ' disabled') + '>›</button></span>';
    }).join('');
    // One bar: the match clock (30:00 -> 0:00, boss windows, half time, mob respawns) with a draggable handle.
    timeline.innerHTML =
      '<div class="tl-left">' +
      '<button class="btn" data-act="first" title="' + esc(t('title.first')) + '">' + ICON.first + '</button>' +
      '<button class="btn" data-act="prev" title="' + esc(t('title.prev')) + '">' + ICON.prev + '</button>' +
      '<button class="play" data-act="play" title="' + esc(t('title.play')) + '">' + (anim && anim.all ? ICON.pause : ICON.play) + '</button>' +
      '<button class="btn" data-act="next" title="' + esc(t('title.next')) + '">' + ICON.next + '</button>' +
      '<button class="clock" data-act="sheet" data-v="inspector" title="' + esc(t('sheet.details')) + '"><b id="clock">' + esc(t('clock.step', { k: k + 1, n })) + '</b><span id="phase">' + esc(step().label) + '</span></button></div>' +
      '<div class="tl-right"><div class="branches" id="branches">' + branchHtml() + '</div>' + branchOverviewHtml() + '<div class="step-track"><div class="steps" id="steps">' + chips + '</div><button class="stp add" data-act="add-step" title="' + esc(t('title.addStep')) + '">' + esc(t('btn.addStep')) + '</button></div>' +
      scrubHtml() + '</div>';
    timeline.dataset.planId = planId;
    fitExpandedBranch();
    if (!branchExpanded) {
      const branch = timeline.querySelector('.branch-overview'), saved = branchScrollPositions.get(planId);
      if (branch && saved) { branch.scrollLeft = saved.left; branch.scrollTop = saved.top; }
    }
    const row = $('#steps'); if (row) row.scrollLeft = previousStepsScroll;
  }
  let draggedStep = '';
  document.addEventListener('dragstart', (e) => {
    const chip = e.target.closest('[data-step-drag]');
    if (!chip) return;
    draggedStep = chip.dataset.stepDrag;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', draggedStep);
  });
  document.addEventListener('dragover', (e) => {
    if (!draggedStep || !e.target.closest('[data-step-drag], [data-step-target], [data-step-insert]')) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  });
  document.addEventListener('drop', (e) => {
    const insert = e.target.closest('[data-step-insert]');
    if (draggedStep && insert) {
      e.preventDefault();
      const pl = plan(), sourceId = draggedStep, targetId = insert.dataset.stepInsert; draggedStep = '';
      try {
        const graph = window.GVG_STEP_GRAPH.inspect(pl.steps), source = graph.byId.get(sourceId);
        if (!source || sourceId === graph.root || !graph.byId.has(targetId)) throw new Error('Invalid step.');
        const parents = graph.incoming.get(targetId);
        if (!parents.length) throw new Error('Cannot insert before the starting step.');
        let parentId = parents.length === 1 ? parents[0] : null;
        if (!parentId) {
          const choices = parents.map((id, i) => (i + 1) + ': ' + (graph.byId.get(id).label || id)).join('\n');
          const answer = prompt('Choose the incoming connection for the drop:\n' + choices, '1');
          if (answer === null) return;
          if (!/^\d+$/.test(answer.trim()) || +answer.trim() < 1 || +answer.trim() > parents.length) throw new Error('Invalid connection choice.');
          parentId = parents[+answer.trim() - 1];
        }
        let continuations = source.children.slice();
        if (continuations.length > 1) {
          const choices = continuations.map((id, i) => (i + 1) + ': ' + (graph.byId.get(id).label || id)).join('\n');
          const answer = prompt('Which continuations should remain connected at the old position? Enter numbers separated by commas. Choices that leave steps unreachable are rejected.\n' + choices, continuations.map((_, i) => i + 1).join(','));
          if (answer === null) return;
          const parts = answer.split(',').map(s => s.trim());
          if (parts.some(s => !/^\d+$/.test(s) || +s < 1 || +s > continuations.length) || new Set(parts).size !== parts.length) throw new Error('Invalid continuation choice.');
          continuations = parts.map(s => continuations[+s - 1]);
        }
        const next = window.GVG_STEP_GRAPH.moveBefore(pl.steps, sourceId, parentId, targetId, continuations);
        const nextGraph = window.GVG_STEP_GRAPH.inspect(next);
        const path = window.GVG_STEP_GRAPH.completePath(nextGraph, window.GVG_STEP_GRAPH.pathTo(nextGraph, sourceId, pl.path));
        stop(); snapshot(); pl.steps = next; pl.path = path; normalizePlan(pl); S = path.indexOf(sourceId); sel = null; commit();
      } catch (err) { toast(err.message || 'Could not move that step.'); }
      return;
    }
    const target = e.target.closest('[data-step-target]');
    if (draggedStep && target) {
      e.preventDefault();
      if (hasConvergence()) {
        const pl = plan(), source = draggedStep; draggedStep = '';
        try {
          const next = window.GVG_STEP_GRAPH.moveToLeaf(pl.steps, source, target.dataset.stepTarget);
          const graph = window.GVG_STEP_GRAPH.inspect(next);
          const path = window.GVG_STEP_GRAPH.completePath(graph, window.GVG_STEP_GRAPH.pathTo(graph, source, pl.path));
          stop(); snapshot(); pl.steps = next; pl.path = path; normalizePlan(pl);
          S = path.indexOf(source); sel = null; commit();
        } catch (err) { toast('Choose an unshared step and a different branch end.'); }
        return;
      }
      const source = stepFrom(draggedStep), dest = stepFrom(target.dataset.stepTarget);
      draggedStep = '';
      if (!source || !dest || !source.parent || source.id === dest.id || (source.children || []).length > 1 || subtree(source).some(st => st.id === dest.id)) {
        toast('Choose a step with at most one continuation and a different branch end.'); return;
      }
      const parent = stepFrom(source.parent), child = source.children.length ? stepFrom(source.children[0]) : null;
      if (!parent || (dest.children || []).length) return;
      stop(); snapshot();
      const i = parent.children.indexOf(source.id);
      if (i < 0) { undoStack.pop(); return; }
      if (child) { parent.children[i] = child.id; child.parent = parent.id; }
      else parent.children.splice(i, 1);
      dest.children.push(source.id); source.parent = dest.id; source.children = [];
      setPathTo(source.id); S = steps().length - 1; sel = null; commit();
      return;
    }
    const chip = e.target.closest('[data-step-drag]');
    if (!draggedStep || !chip) return;
    e.preventDefault();
    const list = steps(), from = list.findIndex(st => st.id === draggedStep), to = list.findIndex(st => st.id === chip.dataset.stepDrag);
    draggedStep = '';
    if (from < 0 || to < 0 || from === to) return;
    const lo = Math.min(from, to), hi = Math.max(from, to);
    if (hasConvergence()) {
      const pl = plan(), ids = pl.path.slice(); let newSteps = pl.steps;
      try {
        if (from < to) for (let i = from; i < to; i++) {
          newSteps = window.GVG_STEP_GRAPH.swapAdjacent(newSteps, ids[i], ids[i + 1]);
          [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
        } else for (let i = from - 1; i >= to; i--) {
          newSteps = window.GVG_STEP_GRAPH.swapAdjacent(newSteps, ids[i], ids[i + 1]);
          [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
        }
        stop(); snapshot(); pl.steps = newSteps; pl.path = ids; normalizePlan(pl); S = to; commit();
      } catch (err) { toast('Cannot reorder across a branch or shared step.'); }
      return;
    }
    if (list.slice(Math.max(0, lo - 1), hi + 1).some(st => (st.children || []).length > 1)) {
      toast('Steps cannot be dragged across a branch point.'); return;
    }
    stop(); snapshot();
    if (from < to) for (let i = from; i < to; i++) swapPathSteps(i);
    else for (let i = from - 1; i >= to; i--) swapPathSteps(i);
    S = to; commit();
  });
  document.addEventListener('dragend', () => { draggedStep = ''; });
  // ---- the timeline bar: match clock + draggable handle (owner, 2026-11-21: "the bar on the first image but the
  // slider on the second") ----
  // Every step gets a place on the clock: its own match time, or one worked out from its neighbours.
  // An untimed first step is the start (30:00); untimed steps between two timed ones are spread evenly between them;
  // untimed steps after the last timed one follow 2 minutes apart.
  function stepTimes() {
    const list = steps(), n = list.length, T = list.map((s) => (s.at == null ? null : s.at));
    if (T[0] == null) T[0] = MATCH;
    let last = 0;
    for (let i = 1; i < n; i++) {
      if (T[i] == null) continue;
      for (let j = last + 1; j < i; j++) T[j] = T[last] + ((T[i] - T[last]) * (j - last)) / (i - last);
      last = i;
    }
    for (let j = last + 1; j < n; j++) T[j] = Math.max(0, T[last] - 120 * (j - last));
    return T;
  }
  const inOrder = (T) => T.every((x, i) => i === 0 || x <= T[i - 1]); // a countdown clock only goes down
  // where the handle sits (0-100 %) for a step position s
  function sToPct(s, T) {
    const n = steps().length; if (n < 2) return pct(T[0]);
    if (!inOrder(T)) return (s / (n - 1)) * 100; // times out of order: fall back to even spacing
    const a = clamp(Math.floor(s + 1e-9), 0, n - 1), b = Math.min(a + 1, n - 1), f = s - a;
    return pct(lerp(T[a], T[b], f));
  }
  // which step position a point on the bar (0-1 from the left) means
  function fracToS(frac, T) {
    const n = steps().length;
    if (!inOrder(T)) return frac * (n - 1);
    const time = MATCH - frac * MATCH;
    if (time >= T[0]) return 0;
    if (time <= T[n - 1]) return n - 1;
    for (let i = 0; i < n - 1; i++) {
      if (time <= T[i] && time >= T[i + 1]) return T[i] === T[i + 1] ? i : i + (T[i] - time) / (T[i] - T[i + 1]);
    }
    return n - 1;
  }
  function scrubHtml() {
    const n = steps().length, T = stepTimes(), ordered = inOrder(T), k = here(), hp = sToPct(S, T);
    let h = '<div class="scrub' + (n > 1 ? '' : ' off') + '" id="scrub" title="' + esc(t(n > 1 ? 'title.scrub' : 'hint.scrubOne')) + '"><div class="scrub-rail"></div>';
    if (ordered) {
      // the match clock behind the handle
      TEMPLATE.bossWindows.forEach((b, bi) => { h += '<div class="sb-band" style="left:' + pct(b.from) + '%;width:' + (pct(b.to) - pct(b.from)) + '%" title="' + esc(t('bosswin.' + (bi + 1))) + ' ' + fmt(b.from) + '-' + fmt(b.to) + '"></div>'; });
      h += '<div class="sb-half" style="left:' + pct(TEMPLATE.halfTime) + '%" title="' + esc(t('ruler.half')) + '"></div>';
      for (let m = MATCH - TEMPLATE.mobEvery; m > 0; m -= TEMPLATE.mobEvery) h += '<div class="sb-mob" style="left:' + pct(m) + '%" title="' + esc(t('ruler.mobs', { t: fmt(m) })) + '"></div>';
      [MATCH, 1500, 1200, 900, 600, 300, 0].forEach((m) => { h += '<div class="sb-min" style="left:' + pct(m) + '%' + (m === 0 ? ';transform:translateX(-100%)' : m === MATCH ? ';transform:none' : '') + '">' + fmt(m) + '</div>'; });
    }
    h += '<div class="scrub-fill" id="scrub-fill" style="width:' + hp + '%"></div>';
    // one mark per step, numbered; solid when the step has its own time, hollow when its place is worked out
    steps().forEach((st, i) => {
      const x = ordered ? pct(T[i]) : n > 1 ? (i / (n - 1)) * 100 : 0;
      h += '<div class="sb-step' + (st.at != null ? ' timed' : '') + (i === k ? ' here' : '') + '" style="left:' + x + '%" title="' + esc((st.label || t('step.n', { n: i + 1 })) + (st.at != null ? ' · ' + fmt(st.at) : '')) + '"><i></i><span>' + (i + 1) + '</span></div>';
    });
    h += '<div class="scrub-handle" id="scrub-handle" style="left:' + hp + '%"></div></div>';
    if (!ordered) h += '<div class="sb-warn">' + esc(t('hint.timesOrder')) + ' <button class="mini" data-act="sort-steps">' + esc(t('btn.sortSteps')) + '</button></div>';
    else if (n < 2) h += '<div class="sb-warn">' + esc(t('hint.scrubOne')) + '</div>';
    return h;
  }
  function updateHead() {
    const k = here(), n = steps().length;
    const sh = $('#scrub-handle'), sf = $('#scrub-fill'), hp = sToPct(S, stepTimes());
    if (sh) sh.style.left = hp + '%';
    if (sf) sf.style.width = hp + '%';
    const c = $('#clock'); if (c) c.textContent = t('clock.step', { k: k + 1, n });
    const p = $('#phase'); if (p) p.textContent = step().label;
    document.querySelectorAll('#steps .stp[data-i]').forEach((b) => b.classList.toggle('on', +b.dataset.i === k));
  }

  function render() {
    reindex(); validateSel();
    renderBoard(); renderTop(); renderRoster(); renderInspector(); renderTimeline(); renderMapCtl(); renderSetup();
    renderBrief();
  }

  // ---------- moving between steps ----------
  // requestAnimationFrame stops in hidden tabs, so fall back to a timer there
  const nextFrame = (fn) => (document.hidden ? setTimeout(() => fn(performance.now()), 50) : requestAnimationFrame(fn));
  function animateTo(to, all) {
    to = clamp(to, 0, steps().length - 1);
    if (Math.abs(to - S) < 1e-6) { render(); return; }
    anim = { to, all: !!all, hold: 0 }; last = performance.now(); sel = null;
    renderTimeline(); renderInspector(); renderBrief(); nextFrame(frame);
  }
  function frame(now) {
    if (!anim) return;
    const dt = Math.min(0.5, (now - last) / 1000); last = now;
    const [moveDur, holdDur] = SPEEDS[speed];
    if (anim.hold > 0) anim.hold -= dt;
    else {
      const dir = Math.sign(anim.to - S);
      const target = dir > 0 ? Math.floor(S + 1e-9) + 1 : Math.ceil(S - 1e-9) - 1;
      S += (dir * dt) / moveDur;
      if ((dir > 0 && S >= target) || (dir < 0 && S <= target)) {
        S = target;
        if (anim.all && S !== anim.to) {
          anim.hold = holdDur; updateHead();
          renderBrief();
          if(focusId) renderRoster();
        }
      }
      if (Math.abs(S - anim.to) < 1e-9) { S = anim.to; anim = null; render(); return; }
    }
    renderBoard(); updateHead(); nextFrame(frame);
  }
  function stop() { if (!anim) return; anim = null; S = here(); render(); }
  function play() {
    if (anim) { stop(); return; }
    if (here() >= steps().length - 1) { S = 0; render(); }
    animateTo(steps().length - 1, true);
  }
  function go(i) { stop(); if (Math.abs(i - S) === 1) animateTo(i); else { S = clamp(i, 0, steps().length - 1); render(); } }

  // ---------- zoom and pan ----------
  // On a phone the whole map is about 370 px wide, so a player piece is ~13 px: too small for a finger (JubTse,
  // 2026-11-21: "idk how to adjust the positioning"). Zoom with the wheel, two fingers or the + / - buttons; drag an
  // empty spot to pan. view.z is the zoom over "whole map fits", (cx, cy) the map point in the middle of the view.
  const ZMAX = 6;
  const view = { z: 1, cx: W / 2, cy: H / 2 };
  // the viewBox for the board's current size; it always has the board's own shape, so a zoomed map fills the stage
  function viewNow() {
    const r = board.getBoundingClientRect(), sw = r.width || W, sh = r.height || H;
    const s = Math.min(sw / W, sh / H) * view.z; // screen px per map unit
    const vw = sw / s, vh = sh / s;
    view.cx = vw >= W ? W / 2 : clamp(view.cx, vw / 2, W - vw / 2);
    view.cy = vh >= H ? H / 2 : clamp(view.cy, vh / 2, H - vh / 2);
    return { x: view.cx - vw / 2, y: view.cy - vh / 2, w: vw, h: vh, s, r };
  }
  function applyView() {
    const v = viewNow();
    board.setAttribute('viewBox', v.x.toFixed(1) + ' ' + v.y.toFixed(1) + ' ' + v.w.toFixed(1) + ' ' + v.h.toFixed(1));
    return v;
  }
  // the map point under a screen point
  function mapPointAt(scr) {
    const v = viewNow();
    return [v.x + ((scr[0] - v.r.left) / v.r.width) * v.w, v.y + ((scr[1] - v.r.top) / v.r.height) * v.h];
  }
  // zoom to z with the map point `anchor` under the screen point `scr`
  function zoomTo(z, anchor, scr) {
    view.z = clamp(z, 1, ZMAX);
    const r = board.getBoundingClientRect(), sw = r.width || W, sh = r.height || H;
    const s = Math.min(sw / W, sh / H) * view.z, vw = sw / s, vh = sh / s;
    view.cx = anchor[0] - ((scr[0] - r.left) / sw) * vw + vw / 2;
    view.cy = anchor[1] - ((scr[1] - r.top) / sh) * vh + vh / 2;
    renderBoard();
  }
  function zoomBy(f) {
    const r = board.getBoundingClientRect();
    let c = [r.left + r.width / 2, r.top + r.height / 2], a = mapPointAt(c);
    // zooming in with a piece selected keeps that piece in view
    if (f > 1 && sel && sel.k === 'token') { const p = posAt(sel.id); if (p) a = p; }
    zoomTo(view.z * f, a, c);
  }
  function zoomFit() { view.z = 1; view.cx = W / 2; view.cy = H / 2; renderBoard(); }
  board.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    const scr = [e.clientX, e.clientY];
    zoomTo(view.z * Math.exp(-dy * 0.0016), mapPointAt(scr), scr);
  }, { passive: false });
  if (window.ResizeObserver) new ResizeObserver(() => renderBoard()).observe(board);
  else window.addEventListener('resize', () => renderBoard());

  // two fingers on the map: zoom and pan
  const touches = new Map();
  let pinch = null;
  function startPinch() {
    const [a, b] = [...touches.values()], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    pinch = { d0: Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1])), z0: view.z, anchor: mapPointAt(mid) };
  }
  function movePinch() {
    const [a, b] = [...touches.values()];
    if (!b) return;
    zoomTo(pinch.z0 * (Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d0), pinch.anchor, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  // a second finger lands: undo whatever the first finger started
  function cancelDrag() {
    const d = drag; drag = null; if (!d) return;
    if (d.moved && (d.kind === 'token' || d.kind === 'note' || d.kind === 'tree' || d.kind==='prop')) {
      if (d.kind === 'token' && d.group) d.group.forEach((g) => { step().pos[g.id] = g.p0; });
      if (d.kind === 'note' && d.n0) { const n = step().notes.find((x) => x.id === d.id); if (n) { n.x = d.n0[0]; n.y = d.n0[1]; } }
      if (d.kind==='prop') [d.marker.x,d.marker.y]=d.n0;
      undoStack.pop();
    }
    renderBoard();
  }
  // Fingers are less exact than a mouse: a tap near a piece picks the closest one.
  function nearestPiece(p, tol) {
    let best = null, bd = tol;
    const teamView = showTeams && !focusId;
    const consider = (k, id, q) => { if (!q) return; const d = dist(p, q); if (d < bd) { bd = d; best = { k, id }; } };
    Object.keys(idx).forEach((id) => { if (!(teamView && idx[id].kind === 'player')) consider('token', id, posAt(id)); });
    if (teamView) doc.teams.map((tm) => unitById(tm.id)).concat(squads()).forEach((u) => { const pts = u.ids.map((pid) => posAt(pid)).filter(Boolean); if (pts.length) consider('team', u.id, centroid(pts)); });
    ['blue', 'red'].forEach((sd) => { const tr = treeAt(sd); if (tr) consider('tree', sd, tr.s === 'carried' ? [tr.x + 17, tr.y - 19] : [tr.x, tr.y]); });
    for (const m of step().props||[]) consider('prop',m.id,[m.x,m.y]);
    return best;
  }

  // ---------- board pointer handling ----------
  function toBoard(e) {
    const pt = board.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(board.getScreenCTM().inverse());
    return [clamp(p.x, 0, W), clamp(p.y, 0, H)];
  }
  board.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    try { board.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 2) { cancelDrag(); startPinch(); return; }
    if (touches.size > 2 || pinch) return;
    stop();
    const p = toBoard(e);
    if (tool === 'laser') { const stroke = {}; drag = { kind: 'laser', at: p, stroke }; laserTrail.push({ x: p[0], y: p[1], time: performance.now(), stroke }); animateLaser(); renderBoard(); return; }
    const hit = e.target.closest('[data-k]');
    let k = hit && hit.dataset.k, id = hit && hit.dataset.id;
    if (!k && tool === 'select' && e.pointerType !== 'mouse') {
      const near = nearestPiece(p, 24 / viewNow().s);
      if (near) { k = near.k; id = near.id; }
    }
    if (tool==='prop' && placing) { drag={kind:'place-prop',at:p}; return; }
    if (tool === 'send' && sendTeam) {
      snapshot();
      const tg = k === 'camp' || k === 'gate' || k === 'outpost' ? TARGETS.find((x) => x.id === k + '-' + id) : null;
      sendTeamTo(unitById(sendTeam), tg ? tg.at : p);
      tool = 'select'; sendTeam = null; commit(); return;
    }
    if (tool === 'draw') { sel = null; drag = { kind: 'draw', pts: [R(p)], w: drawWidth }; return; }
    if (tool === 'line') { sel = null; drag = { kind: 'line-draft', a: R(p), b: R(p), w: drawWidth, color: arrowColor }; return; }
    if (tool === 'ellipse' || tool === 'rect') { sel = null; drag = { kind: 'shape-draft', shape: tool, a: R(p), b: R(p), w: drawWidth, color: arrowColor, fill: shapeFill }; return; }
    if (tool === 'arrow' && k !== 'arrow') { drag = { kind: 'arrow-draft', a: p, b: p }; return; }
    if (tool === 'note' && k !== 'note') {
      snapshot();
      const n = { id: uid('n'), x: Math.round(p[0]), y: Math.round(p[1]), text: t('note.default') };
      step().notes.push(n); sel = { k: 'note', id: n.id }; tool = 'select'; commit();
      if (!narrow() || sheet !== 'inspector') setSheet('inspector');
      const ta = $('#note-text'); if (ta) { ta.focus(); ta.select(); }
      return;
    }
    // an empty spot: drag to pan the zoomed map, tap to clear the selection
    if (!k) { drag = { kind: 'pan', c0: [e.clientX, e.clientY], v0: [view.cx, view.cy], moved: false }; return; }
    sel = { k, id };
    if (k === 'token' || k === 'tree' || k === 'note' || k==='prop') drag = { kind: k, id, start: p, moved: false };
    if (k === 'team') {
      // a team (or guard squad) marker drags the whole unit, whatever the link setting
      const u = unitById(id), first = u && u.ids.find((pid) => step().pos[pid]);
      if (first) drag = { kind: 'token', id: first, whole: true, start: p, moved: false };
    }
    if (!drag && !narrow() && !document.body.classList.contains('map-focus')) showPane('inspector');
    render();
  });
  board.addEventListener('pointermove', (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch) { movePinch(); return; }
    if (!drag) return;
    if (drag.kind === 'pan') {
      const dx = e.clientX - drag.c0[0], dy = e.clientY - drag.c0[1];
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      const s = viewNow().s;
      view.cx = drag.v0[0] - dx / s; view.cy = drag.v0[1] - dy / s;
      renderBoard(); return;
    }
    const p = toBoard(e);
    if (drag.kind === 'laser') { drag.at = p; laserTrail.push({ x: p[0], y: p[1], time: performance.now(), stroke: drag.stroke }); animateLaser(); renderBoard(); return; }
    if (drag.kind === 'arrow-draft') { drag.b = p; renderBoard(); return; }
    if (drag.kind === 'line-draft') { drag.b = R(p); renderBoard(); return; }
    if (drag.kind === 'shape-draft') { drag.b = R(p); renderBoard(); return; }
    if (drag.kind==='place-prop') { drag.at=p; return; }
    if (drag.kind === 'draw') {
      if (dist(p, drag.pts[drag.pts.length - 1]) >= 4) { drag.pts.push(R(p)); renderBoard(); }
      return;
    }
    if (!drag.moved) {
      if (dist(p, drag.start) < 4) return;
      drag.moved = true; snapshot();
      if (drag.kind === 'token') {
        const info = idx[drag.id], st = step();
        // a linked unit drags together: a team without its Bulwark guards, or one tower's guard squad
        const u = info.kind === 'player' ? unitOf(drag.id) : null;
        const ids = u && (drag.whole || u.linked) ? u.ids : [drag.id];
        drag.group = ids.filter((id) => st.pos[id]).map((id) => ({ id, p0: st.pos[id].slice() }));
      } else if (drag.kind==='prop') {
        drag.marker=step().props.find(m=>m.id===drag.id);
        drag.n0=[drag.marker.x,drag.marker.y];
      } else if (drag.kind === 'note') {
        const n = step().notes.find((x) => x.id === drag.id); drag.n0 = [n.x, n.y];
      }
    }
    const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
    if (drag.kind === 'token') drag.group.forEach((g) => { step().pos[g.id] = R([clamp(g.p0[0] + dx, 0, W), clamp(g.p0[1] + dy, 0, H)]); });
    else if (drag.kind === 'note') { const n = step().notes.find((x) => x.id === drag.id); n.x = Math.round(drag.n0[0] + dx); n.y = Math.round(drag.n0[1] + dy); }
    else if (drag.kind==='prop') [drag.marker.x,drag.marker.y]=markerPoint(drag.n0[0]+dx,drag.n0[1]+dy);
    else if (drag.kind === 'tree') drag.at = p;
    drag.last = p;
    renderBoard();
  });
  function endDrag() {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.kind === 'laser') { renderBoard(); return; }
    if (d.kind==='place-prop') {
      if (placing?.step!==step()) return;
      const [x,y]=markerPoint(...d.at), id=uid('prop');
      snapshot(); (step().props ||= []).push({id,kind:placing.kind,x,y,label:''});
      saveSoon(); editProp(id);
      return;
    }
    if(d.kind==='prop' && !d.moved) { editProp(d.id); return; }
    if (d.kind === 'pan') { if (!d.moved) { sel = null; showPane('roster'); render(); } else renderBoard(); return; }
    if (d.kind === 'draw') {
      if (d.pts.length > 1) {
        snapshot();
        if (!step().drawings) step().drawings = [];
        step().drawings.push({ id: uid('d'), pts: d.pts, color: arrowColor, w: d.w });
      }
      commit(); return; // stay on the pen so the next line can follow
    }
    if (d.kind === 'line-draft') {
      if (dist(d.a, d.b) >= 4) { snapshot(); (step().drawings ||= []).push({ id: uid('d'), pts: [d.a, d.b], color: d.color, w: d.w }); commit(); }
      else renderBoard();
      return;
    }
    if (d.kind === 'shape-draft') {
      if (Math.abs(d.a[0] - d.b[0]) >= 4 && Math.abs(d.a[1] - d.b[1]) >= 4) {
        snapshot(); (step().drawings ||= []).push({ id: uid('d'), pts: [d.a, d.b], color: d.color, w: d.w, shape: d.shape, fill: d.fill }); commit();
      } else renderBoard();
      return;
    }
    if (d.kind === 'arrow-draft') {
      if (dist(d.a, d.b) > 24) {
        snapshot();
        const a = { id: uid('a'), a: R(d.a), b: R(d.b), color: arrowColor };
        step().arrows.push(a); sel = { k: 'arrow', id: a.id };
      }
      commit(); return;
    }
    if (!d.moved) {
      if (!narrow() && !document.body.classList.contains('map-focus')) setSheet('inspector');
      renderBoard();
      return;
    }
    if (d.kind === 'token') {
      const st = step(), grabbed = st.pos[d.id];
      const ref = d.whole ? centroid(d.group.map((g) => st.pos[g.id])) : grabbed; // a team marker sits in the team's middle
      const tg = ref && nearestTarget(ref, d.group.length > 1 ? 60 : 42, true);
      if (tg && d.group.length > 1) {
        // a team dropped on a camp, gate, Bulwark or Goose spreads around it
        const spots = ringAround(tg, d.group.length, centroid(d.group.map((g) => g.p0)));
        d.group.forEach((g, i) => { st.pos[g.id] = R(spots[i]); });
        toast((unitOf(d.id) || { name: '' }).name + ' → ' + targetName(tg));
      } else if (tg) {
        st.pos[d.id] = R(freeSlot(tg, grabbed, d.id));
      }
      // carry the new spots into later steps that still had the old ones
      d.group.forEach((g) => { const now = st.pos[g.id]; st.pos[g.id] = g.p0; setPos(g.id, now, here(), g.p0); });
    }
    if (d.kind === 'tree') {
      const cur = treeIn(here(), d.id);
      const who = tokenUnder(d.at);
      if (who) { setState('trees', d.id, { s: 'carried', by: who, slow: !!(cur && cur.slow) }); toast(t('toast.hasTree', { name: idx[who].name })); }
      else setState('trees', d.id, { s: 'ground', x: Math.round(d.at[0]), y: Math.round(d.at[1]), slow: !!(cur && cur.slow) });
    }
    commit();
  }
  function pointerUp(e) {
    touches.delete(e.pointerId);
    if (pinch) { if (touches.size < 2) pinch = null; return; } // the last finger of a pinch does nothing
    if (touches.size) return;
    endDrag();
  }
  board.addEventListener('pointerup', pointerUp);
  board.addEventListener('pointercancel', e=>{
    if (drag?.kind==='place-prop' || drag?.kind==='prop' || drag?.kind==='line-draft' || drag?.kind==='shape-draft') cancelDrag();
    pointerUp(e);
  });

  // dragging players from the list onto the map
  document.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-drag]'); if (!g) return;
    e.preventDefault();
    const id = g.dataset.drag, info = idx[id]; if (!info) return;
    const ghost = document.createElement('div');
    ghost.className = 'ghost'; ghost.style.background = info.color;
    ghost.textContent = info.kind === 'enemy' ? 'E' + id.replace(/\D/g, '') : initials(info.name);
    if (info.kind === 'enemy') ghost.style.borderRadius = '6px';
    document.body.appendChild(ghost);
    const moveTo = (ev) => { ghost.style.transform = 'translate(' + ev.clientX + 'px,' + ev.clientY + 'px)'; };
    moveTo(e);
    const up = (ev) => {
      window.removeEventListener('pointermove', moveTo); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      ghost.remove();
      const r = board.getBoundingClientRect();
      if (ev.type === 'pointerup' && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) {
        stop(); snapshot();
        let p = toBoard(ev);
        const tg = nearestTarget(p, 42, true); if (tg) p = freeSlot(tg, p, id);
        setPos(id, p);
        sel = { k: 'token', id }; commit();
      }
    };
    window.addEventListener('pointermove', moveTo); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });

  // dragging the step slider in the timeline bar
  document.addEventListener('pointerdown', (e) => {
    const bar = e.target.closest('#scrub'); if (!bar || steps().length < 2) return;
    e.preventDefault(); stop();
    const n = steps().length, T = stepTimes();
    const setFrom = (ev) => {
      const r = bar.getBoundingClientRect();
      S = clamp(fracToS(clamp((ev.clientX - r.left) / r.width, 0, 1), T), 0, n - 1);
      renderBoard(); updateHead();
    };
    setFrom(e);
    const move = (ev) => setFrom(ev);
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      S = clamp(Math.round(S), 0, n - 1); // settle on the nearest step
      render();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });

  // In-page confirmation dialog.
  function ask(message, okLabel) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'modal';
      wrap.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true"><p></p><div class="row"><button class="btn" data-m="no"></button><button class="btn primary" data-m="yes"></button></div></div>';
      wrap.querySelector('p').textContent = message;
      wrap.querySelector('[data-m="no"]').textContent = t('btn.cancel');
      wrap.querySelector('[data-m="yes"]').textContent = okLabel || t('btn.ok');
      const done = (v) => { document.removeEventListener('keydown', key, true); wrap.remove(); resolve(v); };
      const key = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); done(false); } else if (ev.key === 'Enter') { ev.stopPropagation(); done(true); } };
      wrap.addEventListener('click', (ev) => { const b = ev.target.closest('[data-m]'); if (b) done(b.dataset.m === 'yes'); else if (ev.target === wrap) done(false); });
      document.addEventListener('keydown', key, true);
      document.body.appendChild(wrap);
      wrap.querySelector('[data-m="yes"]').focus();
    });
  }

  // ---------- Team setup page ----------
  // One page for the whole roster: every team's five slots with name, role and class (JubTse, 2026-11-22: "a page you
  // can drop down to fill in member name, role and class"). Class = the two martial arts a player brings.
  const { PATHS, ARTS } = window.GVG;
  let setupOpen = false;
  const artName = (id) => { const a = ARTS[id]; return a ? (lang === 'en' ? a.en : a[lang]) : ''; };
  const classText = (mm) => artsOf(memberLoadoutAt(mm)).map(artName).join(' + ');
  function artSelect(mm, i, phase, slotId) {
    const cur = (phase ? (mm.phaseW || {})[phase] || [] : mm.w || [])[i] || '';
    return '<select class="field art" data-act="mart" data-slot="' + (slotId || '') + '" data-phase="' + (phase || '') + '" data-id="' + mm.id + '" data-v="' + i + '" aria-label="' + esc(t(i ? 'setup.art2' : 'setup.art1')) + '">' +
      '<option value="">' + esc(t(i ? 'setup.art2' : 'setup.art1')) + '</option>' +
      PATHS.map((p) => '<optgroup label="' + esc(lang === 'en' ? p.en : p[lang]) + '">' + p.arts.map(([id]) =>
        '<option value="' + id + '"' + (cur === id ? ' selected' : '') + '>' + esc(artName(id)) + '</option>').join('') + '</optgroup>').join('') + '</select>';
  }
  function renderSetup() {
    let wrap = $('#setup');
    if (!setupOpen) { if (wrap) wrap.remove(); return; }
    if (!wrap) {
      wrap = document.createElement('div'); wrap.id = 'setup'; wrap.className = 'setup';
      wrap.innerHTML = '<div class="setup-box" role="dialog" aria-modal="true" aria-labelledby="setup-h"><div class="setup-top"><h2 id="setup-h"></h2><button class="icon-btn" data-act="setup-close"></button></div><div class="setup-body"></div></div>';
      document.body.appendChild(wrap);
    }
    wrap.querySelector('#setup-h').textContent = t('setup.title');
    const close = wrap.querySelector('[data-act="setup-close"]'); close.innerHTML = ICON.x; close.title = t('btn.close'); close.setAttribute('aria-label', t('btn.close'));
    const body = wrap.querySelector('.setup-body'), keep = body.scrollTop;
    const bench = doc.members.filter(mm=>!teamOfMember(mm.id)), free=bench.length;
    const filled=doc.members.length-free;
    const draft=wrap.querySelector('#setup-madd')?.value||'';
    const guardOpen=wrap.querySelector('.guard-sec')?.open;
    const benchOpen=wrap.querySelector('.bench')?.open;
    const guardCount=GUARD_BWS.reduce((n,b)=>n+guards()[b].filter(Boolean).length,0);
    let h = '<datalist id="member-names">' + doc.members.map((mm) => '<option value="' + esc(mm.name) + '">').join('') + '</datalist>' +
      '<div class="roster-summary"><strong>'+esc(t('setup.status',{n:filled,left:30-filled,free}))+'</strong>'+
      '<button class="btn danger" data-act="clear-slots"'+(filled?'':' disabled')+'>'+esc(t('setup.all'))+'</button><button class="btn danger" data-act="clear-members"'+(doc.members.length?'':' disabled')+'>Clear Members</button></div>'+
      '<label>Builds tied to <select class="field" data-act="build-mode"><option value="member"'+(doc.buildMode !== 'slot'?' selected':'')+'>Member</option><option value="slot"'+(doc.buildMode === 'slot'?' selected':'')+'>Slot</option></select></label>'+
      (free?'<details class="bench"'+(benchOpen?' open':'')+'><summary>'+esc(t('setup.unassigned'))+' · '+free+'</summary><p>'+bench.map(m=>esc(m.name)).join(' · ')+'</p></details>':'')+
      '<div class="setup-tools"><textarea class="field" id="setup-madd" rows="2" placeholder="' + esc(t('ph.addMembers')) + '"></textarea>' +
      '<div class="row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn primary" data-act="paste-fill">'+esc(t('setup.paste'))+'</button><button class="btn" data-act="madd" data-src="#setup-madd">' + esc(t('btn.addMembers')) + '</button>' +
      '<button class="btn" data-act="autofill"' + (free ? '' : ' disabled') + ' title="' + esc(t('title.fill')) + '">' + esc(t('btn.fill')) + '</button>' +
      '</div><p class="hint">One player per line: Name, Bulwark weapon 1, Bulwark weapon 2, Goose 1, Goose 2, Tree 1, Tree 2, Jungle 1, Jungle 2, Boss 1, Boss 2. Empty pairs inherit the previous build; a single weapon is incomplete.</p></div>' +
      // Bulwark guards for this plan: 3 per tower, from any team
      '<details class="guard-sec"'+(guardOpen?' open':'')+'><summary>' + esc(t('guard.sec', { plan: plan().name })) + ' · '+guardCount+'/9</summary><p class="hint">' + esc(t('guard.setupHint')) + '</p><div class="guard-grid">' +
      GUARD_BWS.map((b) => '<div class="gcard"><b>' + esc(t('bw.' + b)) + ' <small>' + guards()[b].filter(Boolean).length + '/3' + (bulwarkUp(b) ? '' : ' · ' + esc(t('guard.downShort'))) + '</small></b>' + guardPickers(b) + '</div>').join('') + '</div></details>' +
      '<div class="setup-grid">';
    doc.teams.forEach((tm) => {
      h += '<section class="scard" style="--tc:' + tm.color + '"><div class="scard-h"><span class="dot"></span>' +
        '<input class="field" data-act="tname" data-id="' + tm.id + '" value="' + esc(teamName(tm)) + '" aria-label="' + esc(t('aria.teamName')) + '">' +
        '<button class="btn" data-act="team-clear" data-id="' + tm.id + '" title="' + esc(t('title.clearTeam')) + '"' + (tm.players.some((p) => p.member) ? '' : ' disabled') + '>' + esc(t('btn.clearTeam')) + '</button></div>';
      const assigned=tm.players.filter(memberOf).length;
      h+='<div class="composition"><b>'+assigned+'/5</b>'+
        ROLE_KEYS.map(r=>'<span>'+roleIcon(r,15)+tm.players.filter(p=>roleOf(p)===r).length+' '+esc(t('role.'+r))+'</span>').join('')+
        (assigned<5?'<small>'+esc(t('setup.missing',{n:5-assigned}))+'</small>':'')+'</div>';
      tm.players.forEach((p, i) => {
        const mm = memberOf(p);
        const buildOwner = doc.buildMode === 'slot' ? p : mm;
        h += '<div class="srow"><div class="srow-a"><b class="snum">' + (i + 1) + '</b>' +
          '<input class="field" list="member-names" data-act="setup-name" data-id="' + p.id + '" value="' + esc(mm ? mm.name : '') + '" placeholder="' + esc(t('setup.namePh')) + '" aria-label="' + esc(t('aria.slot')) + ' ' + (i + 1) + '" maxlength="32">' +
          '<span class="roles">' + ROLE_KEYS.map((r) => '<button class="role-btn' + (mm && mm.role === r ? ' on' : '') + '" data-act="mrole" data-id="' + (mm ? mm.id : '') + '" data-v="' + r + '"' + (mm ? '' : ' disabled') + ' title="' + esc(t('role.' + r)) + '" aria-label="' + esc(t('role.' + r)) + '">' + roleIcon(r, 18) + '</button>').join('') + (mm ? classBtnHtml(mm, 18) : '') + '</span></div>' +
          (buildOwner ? '<div class="srow-b"><strong>Default</strong>' + buildIconFromArts(buildOwner.w, 20) + artSelect(buildOwner, 0, '', doc.buildMode === 'slot' ? p.id : '') + artSelect(buildOwner, 1, '', doc.buildMode === 'slot' ? p.id : '') + '</div>' +
            PHASES.map(ph => '<div class="srow-b"><strong>' + esc(phaseLabel(ph)) + '</strong>' + buildIconFromArts((buildOwner.phaseW || {})[ph], 20) + artSelect(buildOwner, 0, ph, doc.buildMode === 'slot' ? p.id : '') + artSelect(buildOwner, 1, ph, doc.buildMode === 'slot' ? p.id : '') + '</div>').join('') : '') + '</div>';
      });
      h += '</section>';
    });
    body.innerHTML = h + '</div>';
    body.querySelector('#setup-madd').value=draft;
    body.scrollTop = keep;
  }
  function openSetup() { setupOpen = true; if (narrow() && sheet) setSheet(''); renderSetup(); }
  function closeSetup() { setupOpen = false; renderSetup(); }
  // a name typed into a slot: an existing member (any case) goes there, a new name joins the guild list first
  function setSlotName(pid, val) {
    const name = String(val).trim().slice(0, 32);
    let mm = name ? doc.members.find((x) => x.name.toLowerCase() === name.toLowerCase()) : null;
    snapshot();
    if (name && !mm) {
      const n = doc.members.reduce((mx, x) => Math.max(mx, +x.id.replace(/\D/g, '') || 0), 0) + 1;
      mm = { id: 'm' + n, name }; doc.members.push(mm);
    }
    doc.teams.forEach((tm) => tm.players.forEach((p) => { if (mm && p.member === mm.id) p.member = null; }));
    doc.teams.forEach((tm) => tm.players.forEach((p) => { if (p.id === pid) p.member = mm ? mm.id : null; }));
    commit();
  }

  // One CSV row per member. Empty phase pairs inherit the last complete pair
  // to their left; no prior pair means the phase remains unassigned.
  function parseMemberRows(text) {
    const phases = ['bulwark', 'goose', 'tree', 'jungle', 'boss'];
    const normalize = s => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    const lookup = new Map();
    Object.values(ARTS).forEach(art => [art.id, art.en, art.hans, art.hant].forEach(name => {
      if (name) lookup.set(normalize(name), art.id);
    }));
    const rows = [], errors = [], seen = new Set();
    text.split(/\r?\n/).forEach((line, index) => {
      if (!line.trim()) return;
      const cells = line.split(',').map(cell => cell.trim());
      const name = cells[0], key = normalize(name);
      if (!name || name.length > 32) { errors.push('Line ' + (index + 1) + ': name must be 1–32 characters.'); return; }
      if (seen.has(key)) { errors.push('Line ' + (index + 1) + ': duplicate member ' + name + '.'); return; }
      seen.add(key);
      if (cells.length > 11 && cells.slice(11).some(Boolean)) { errors.push('Line ' + (index + 1) + ': too many columns.'); return; }
      const phaseW = {}; let latest = null, invalid = false;
      phases.forEach((phase, i) => {
        const a = cells[1 + i * 2] || '', b = cells[2 + i * 2] || '';
        if (!!a !== !!b) { errors.push('Line ' + (index + 1) + ': ' + phase + ' needs both weapons.'); invalid = true; return; }
        if (a && b) {
          const first = lookup.get(normalize(a)), second = lookup.get(normalize(b));
          if (!first || !second) { errors.push('Line ' + (index + 1) + ': unknown weapon in ' + phase + ': ' + [!first ? a : '', !second ? b : ''].filter(Boolean).join(', ')); invalid = true; return; }
          latest = [first, second];
        }
        if (latest) phaseW[phase] = latest.slice();
      });
      if (!invalid) rows.push({name, key, phaseW, hasBuilds: Object.keys(phaseW).length > 0});
    });
    return {rows, errors};
  }

  function importMemberRows(box, assignSlots) {
    const result = parseMemberRows(box.value);
    if (result.errors.length) { alert('No changes made:\n' + result.errors.join('\n')); return; }
    if (!result.rows.length) { toast(t('toast.noNames')); return; }
    snapshot();
    const existing = new Map(doc.members.map(m => [m.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase(), m]));
    const slots = doc.teams.flatMap(tm => tm.players).filter(p => !memberOf(p));
    let n = doc.members.reduce((mx, m) => Math.max(mx, +m.id.replace(/\D/g, '') || 0), 0), added = 0, assigned = 0;
    result.rows.forEach(row => {
      let member = existing.get(row.key);
      if (!member) { member = {id: 'm' + (++n), name: row.name}; doc.members.push(member); existing.set(row.key, member); added++; }
      if (row.hasBuilds) member.phaseW = {...(member.phaseW || {}), ...row.phaseW};
      if (assignSlots && assigned < slots.length && !teamOfMember(member.id)) slots[assigned++].member = member.id;
    });
    box.value = '';
    commit();
    toast(assignSlots ? t('setup.assigned', {n: assigned, free: doc.members.filter(m => !teamOfMember(m.id)).length}) : t('toast.added', {n: added}));
  }

  // First-time guide: new players didn't know how to move pieces or change the step order (JubTse, 2026-11-21).
  // It shows once per viewer; the ? button in the top bar opens it again.
  const GUIDE_KEY = 'wgm.gvg.guide';
  let seenGuide = false;
  try { seenGuide = localStorage.getItem(GUIDE_KEY) === '1'; } catch (e) { /* ignore */ }
  function dismissGuide() {
    seenGuide = true;
    try { localStorage.setItem(GUIDE_KEY, '1'); } catch (e) { /* keep it closed for this visit */ }
    renderRoster();
  }
  function showGuide() {
    if ($('.modal.guide-wrap')) return;
    const tips = ['guide.1', 'guide.2', 'guide.3', 'guide.4', 'guide.5'].concat(narrow() ? ['guide.6'] : []);
    const wrap = document.createElement('div');
    wrap.className = 'modal guide-wrap';
    wrap.innerHTML = '<div class="modal-box guide" role="dialog" aria-modal="true" aria-labelledby="guide-h"><h2 id="guide-h">' + esc(t('guide.title')) + '</h2><ol>' +
      tips.map((k) => '<li>' + esc(t(k)) + '</li>').join('') + '</ol><div class="row"><button class="btn primary" data-m="ok">' + esc(t('guide.ok')) + '</button></div></div>';
    const done = () => {
      document.removeEventListener('keydown', key, true); wrap.remove();
      dismissGuide();
    };
    const key = (ev) => { if (ev.key === 'Escape' || ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); done(); } };
    wrap.addEventListener('click', (ev) => { if (ev.target.closest('[data-m]') || ev.target === wrap) done(); });
    document.addEventListener('keydown', key, true);
    document.body.appendChild(wrap);
    wrap.querySelector('[data-m]').focus();
  }

  // ---------- buttons and fields ----------
  function placeTeam(tm) {
    const st = step(), free = movers(tm).filter((p) => !st.pos[p.id]); if (!free.length) return;
    snapshot();
    const n = doc.teams.indexOf(tm), cx = 430, cy = 300 + n * 95;
    free.forEach((p, i) => setPos(p.id, [cx + (i - (free.length - 1) / 2) * 40, cy]));
    commit();
  }
  function toggleDown(id) {
    const down = isDown(id, here()), tr = carrying(id);
    snapshot();
    setState('down', id, !down);
    if (!down && tr) setState('trees', tr.side, { s: 'ground', x: Math.round(tr.x), y: Math.round(tr.y), slow: false });
    commit();
  }
  function newPlan(dup) {
    snapshot();
    const p = dup ? copy(plan()) : GVG.emptyPlan(t('plan.n', { n: doc.plans.length + 1 }), t('step.opening'));
    p.id = uid('plan'); if (dup) p.name = t('plan.copy', { name: plan().name });
    doc.plans.push(p); doc.active = doc.plans.length - 1; sel = null; S = 0; commit();
  }
  function parseTime(v) {
    v = String(v).trim(); if (!v) return null;
    const m = v.match(/^(\d{1,2})(?::(\d{1,2}))?$/); if (!m) return undefined;
    if (+m[2]>=60) return undefined;
    const secs = +m[1] * 60 + (m[2] ? +m[2] : 0);
    return secs >= 0 && secs <= MATCH ? secs : undefined;
  }
  function toggleTeams() {
    showTeams = !showTeams; saveView();
    if (sel && sel.k === 'team' && !showTeams) sel = null;
    if (showTeams && focusId) { focusId = ''; toast(t('toast.focusOff')); }
    render();
  }
  function setLang(code) {
    if (!I18N.DICT[code] || code === lang) return;
    lang = code; t = I18N.make(lang); saveView();
    retranslateBuiltIn(); render();
  }
  // Text the planner wrote itself (demo steps and notes, "Plan 2", "Opening") follows the language switch.
  // Anything a commander typed is left alone: only exact matches of our own strings change.
  function retranslateBuiltIn() {
    const keys = Object.keys(I18N.DICT.en).filter((k) => k.startsWith('demo.') || k === 'step.opening' || k === 'note.default');
    const lookup = Object.create(null);
    Object.values(I18N.DICT).forEach((d) => keys.forEach((k) => { if (d[k]) lookup[d[k]] = k; }));
    const swap = (s) => (s in lookup ? t(lookup[s]) : s);
    let changed = false;
    doc.plans.forEach((pl) => {
      const m = /^(?:Plan|方案)\s*(\d+)$/.exec(pl.name);
      const name = m ? t('plan.n', { n: m[1] }) : swap(pl.name);
      if (name !== pl.name) { pl.name = name; changed = true; }
      pl.steps.forEach((st) => {
        const l = swap(st.label); if (l !== st.label) { st.label = l; changed = true; }
        if (preview?.kind==='demo' && st.instruction) st.instruction=swap(st.instruction);
        if (preview?.kind==='demo' && st.skills) st.skills=st.skills.map(swap);
        st.notes.forEach((n) => { const x = swap(n.text); if (x !== n.text) { n.text = x; changed = true; } });
      });
    });
    if (changed) saveSoon();
  }
  function startSend(teamId) {
    stop();
    if (narrow() && sheet) setSheet(''); // the map has to be visible to pick where the team goes
    if (tool === 'send' && sendTeam === teamId) { tool = 'select'; sendTeam = null; }
    else { tool = 'send'; sendTeam = teamId; }
    render();
  }

  document.addEventListener('click', (e) => {
    // a click outside the open menu closes it (the click still does its own job)
    if (openMenu && !e.target.closest('#menu-pop, [data-act="menu"]')) closeMenu();
    const el = e.target.closest('[data-act]'); if (!el || el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return;
    const act = el.dataset.act, id = el.dataset.id, v = el.dataset.v;
    if (!canExport && ['export','save-file','guild-file','backup-file'].includes(act)) return;
    if (hasConvergence() && act === 'sort-steps') {
      toast('Step editing is temporarily unavailable in plans with converged branches.'); return;
    }
    // file actions in the More menu close it; switches keep it open so the change shows
    if (el.closest('#menu-pop') && ['save-file','guild-file','backup-file','open-file','demo','leave-preview','load-aethersea-demo'].includes(act)) closeMenu();
    switch (act) {
      case 'start-plan':
        $('#start').close(); firstVisit=false; commit(); openSetup(); break;
      case 'load-aethersea-demo': loadAetherseaDemo(); break;
      case 'start-demo':
        $('#start').close(); openPreview(GVG.demoDoc(t),'demo'); break;
      case 'start-open': $('#file-in').click(); break;
      case 'skill-time': $('#brief-clock').focus(); $('#brief-clock').select(); break;
      case 'skill-del': snapshot(); step().skills.splice(+el.dataset.i,1); commit(); break;
      case 'prop-arm': armProp(v); break;
      case 'prop-cancel': tool='select'; render(); setSheet('brief'); break;
      case 'prop-select': editProp(id); break;
      case 'prop-del': removeProp(); break;
      case 'leave-preview': leavePreview(); break;
      case 'route-go':
        stop(); S=+el.dataset.i; sel=null; render();
        if(narrow()) setSheet('');
        break;
      case 'play-route':
        stop(); S=0; sel=null; sendTeam=null; tool='select'; render();
        if(narrow()) setSheet('');
        play(); break;
      case 'clear-slots':
        ask(t('setup.clear'),t('setup.all')).then(yes=>{
          if(!yes)return;
          snapshot();
          for(const tm of doc.teams) for(const p of tm.players) p.member=null;
          focusId=''; commit();
        }); break;
      case 'clear-members':
        ask('Remove all members and clear their assignments? Plans, map placements, and slot builds will stay unchanged.', 'Clear Members').then(yes => {
          if (!yes) return;
          stop(); snapshot();
          doc.teams.forEach(tm => tm.players.forEach(p => { p.member = null; }));
          doc.members = []; focusId = ''; sel = null; commit();
        }); break;
      case 'menu': openMenu = openMenu === v ? '' : v; renderTop(); break;
      case 'speed-set': speed = v; saveView(); renderMenuPop(); break;
      case 'roads': followRoads = !followRoads; routeCache.clear(); saveView(); render(); break;
      case 'tips': tipsPref = !showTips(); saveView(); render(); break;
      case 'team-open': if (openTeams.has(id)) openTeams.delete(id); else openTeams.add(id); renderRoster(); break;
      case 'setup-open': openSetup(); break;
      case 'setup-close': closeSetup(); break;
      case 'team-clear': {
        const tm = doc.teams.find((x) => x.id === id); if (!tm) break;
        snapshot(); tm.players.forEach((p) => { p.member = null; }); toast(t('toast.teamCleared', { team: teamName(tm) })); commit(); break;
      }
      case 'members-open': membersOpen = !(membersOpen || !doc.members.length); renderRoster(); break;
      case 'plan': stop(); doc.active = +el.dataset.i; sel = null; S = 0; commit(); break;
      case 'new-plan': newPlan(false); break;
      case 'plan-copy': {
        const fromBrief=!!el.closest('#brief');
        stop(); newPlan(true);
        if (fromBrief) {
          const title=$('#brief [data-act=plan-name]');
          title.focus(); title.select();
        }
        break;
      }
      case 'plan-del':
        if (doc.plans.length > 1) ask(t('confirm.delPlan', { name: plan().name }), t('btn.delete')).then((yes) => { if (yes) { snapshot(); doc.plans.splice(doc.active, 1); doc.active = 0; sel = null; S = 0; commit(); } });
        break;
      case 'lang': setLang(v); break;
      case 'sheet': setSheet(v); break;
      case 'sheet-close': setSheet(''); break;
      case 'help': showGuide(); break;
      case 'dismiss-guide': dismissGuide(); break;
      case 'panels':
        document.body.classList.toggle('map-focus');
        renderMapCtl(); renderTop();
        break;
      case 'fullscreen':
        (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())
          .catch(() => toast(t('view.blocked')));
        break;
      case 'zoom-in': zoomBy(1.5); break;
      case 'zoom-out': zoomBy(1 / 1.5); break;
      case 'zoom-fit': zoomFit(); break;
      case 'tool': tool = v; sendTeam = null; renderTop(); renderBoard(); break;
      case 'color': arrowColor = v; renderTop(); break;
      case 'names': showNames = !showNames; saveView(); renderTop(); renderBoard(); break;
      case 'moves': showMoves = !showMoves; saveView(); renderTop(); renderBoard(); break;
      case 'teams': toggleTeams(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'export': exportImage(); break;
      case 'copy-plan-link': copyPlanLink(); break;
      case 'import-link': importLinkPreview(); break;
      case 'save-file': saveFile(); break;
      case 'guild-file':
        ask(t('file.guildWarning'),t('file.guild')).then(yes=>{if(yes) saveFile(false,true);});
        break;
      case 'backup-file':
        ask(t('file.backupWarning'),t('file.backup')).then(yes => { if (yes) saveFile(true); });
        break;
      case 'open-file': $('#file-in').click(); break;
      case 'demo': openPreview(GVG.demoDoc(t),'demo'); break;
      case 'play': play(); break;
      case 'first': go(0); break;
      case 'prev': stop(); animateTo(here() - 1); break;
      case 'next': stop(); animateTo(here() + 1); break;
      case 'go': go(+el.dataset.i); break;
      case 'add-step': stop(); snapshot(); addStep(); commit(); break;
      case 'copy-step': stop(); snapshot(); copyStep(); commit(); break;
      case 'branch-step': stop(); snapshot(); branchStep(); commit(); break;
      case 'branch-go': {
        const graph = window.GVG_STEP_GRAPH.inspect(plan().steps);
        if (el.dataset.parent && plan().path.includes(el.dataset.parent)) {
          stop(); plan().path = window.GVG_STEP_GRAPH.chooseEdge(graph, plan().path, el.dataset.parent, id);
          S = plan().path.indexOf(id); sel = null; commit();
        } else goBranch(id);
        break;
      }
      case 'branch-expand': branchExpanded = !branchExpanded; renderTimeline(); break;
      case 'overview-go': {
        try {
          const path = JSON.parse(decodeURIComponent(el.dataset.route));
          if (window.GVG_STEP_GRAPH.validPath(window.GVG_STEP_GRAPH.inspect(plan().steps), path)) {
            stop(); plan().path = path; S = clamp(+el.dataset.i, 0, path.length - 1); sel = null; commit();
          }
        } catch (err) { toast('Could not select route.'); }
        break;
      }
      case 'graph-node-go': {
        try {
          const pl = plan(), graph = window.GVG_STEP_GRAPH.inspect(pl.steps);
          const prefix = window.GVG_STEP_GRAPH.pathTo(graph, id, pl.path);
          const path = pl.path.includes(id) ? pl.path.slice() : window.GVG_STEP_GRAPH.completePath(graph, prefix);
          stop(); pl.path = path; S = path.indexOf(id); sel = null; commit();
        } catch (err) { toast('Could not select that step.'); }
        break;
      }
      case 'step-del': {
        if (hasConvergence()) {
          const pl = plan(), target = step().id;
          const graph = window.GVG_STEP_GRAPH.inspect(pl.steps);
          if (target === graph.root) { toast('The starting step cannot be deleted.'); break; }
          const remove = () => {
            if (plan() !== pl || step().id !== target) return;
            try {
              const k = here(), next = window.GVG_STEP_GRAPH.removeStep(pl.steps, target);
              const g = window.GVG_STEP_GRAPH.inspect(next);
              const prefix = pl.path.slice(0, k);
              const candidate = pl.path.filter(id => id !== target);
              const path = window.GVG_STEP_GRAPH.validPath(g, candidate) ? candidate : window.GVG_STEP_GRAPH.completePath(g, prefix);
              stop(); snapshot(); pl.steps = next; pl.path = path; normalizePlan(pl);
              S = Math.min(k, path.length - 1); sel = null; commit();
            } catch (err) { toast('Could not delete this step without disconnecting the plan.'); }
          };
          if (graph.incoming.get(target).length > 1) ask('Delete this shared step from every route? Its incoming routes will connect to its continuations.', 'Delete shared step').then(yes => { if (yes) remove(); });
          else remove();
          break;
        }
        snapshot();
        if (deleteStep()) commit();
        break;
      }
      case 'step-left': case 'step-right': {
        const k = here(), j = act === 'step-left' ? k - 1 : k + 1; if (j < 0 || j >= steps().length) break;
        if (hasConvergence()) {
          try {
            const pl = plan(), ids = pl.path.slice(), i = Math.min(k, j);
            const next = window.GVG_STEP_GRAPH.swapAdjacent(pl.steps, ids[i], ids[i + 1]);
            [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
            stop(); snapshot(); pl.steps = next; pl.path = ids; normalizePlan(pl); S = j; commit();
          } catch (err) { toast('Cannot reorder across a branch or shared step.'); }
          break;
        }
        snapshot(); if (swapPathSteps(Math.min(k, j))) { S = j; commit(); }
        break;
      }
      case 'clear-map': {
        // every player and enemy off the map from this step on (all branches below it)
        const targets = subtree(step()), later = targets.length;
        ask(t('confirm.clearMap', { n: later }), t('btn.clearMap')).then((yes) => {
          if (!yes) return;
          stop(); snapshot();
          targets.forEach((st) => {
            ['blue', 'red'].forEach((sd) => {
              const r = st.trees[sd];
              if (r && r.s === 'carried') { const p = st.pos[r.by]; st.trees[sd] = p ? { s: 'ground', x: Math.round(p[0]), y: Math.round(p[1]), slow: !!r.slow } : null; }
            });
            st.pos = {}; st.down = {};
          });
          sel = null; focusId = ''; toast(t('toast.cleared')); commit();
        });
        break;
      }
      case 'step-at-pick': snapshot(); step().at = v === '' ? null : +v; commit(); break;
      case 'sort-steps': {
        // countdown order: earlier in the match (more time left) first; an untimed step stays right after the step
        // before it. Only the active branch is re-sequenced; side branches stay attached to their step.
        snapshot();
        const list = steps().slice(), cur = step();
        const pathSet = new Set(list.map((st) => st.id));
        let prev = MATCH;
        const keyed = list.map((st, i) => { const key = st.at != null ? st.at : prev; prev = key; return { st, key, i }; });
        keyed.sort((a, b) => b.key - a.key || a.i - b.i);
        const sorted = keyed.map((x) => x.st);
        sorted.forEach((st, i) => {
          const prevSt = sorted[i - 1] || null, nextSt = sorted[i + 1] || null;
          st.parent = prevSt ? prevSt.id : null;
          const off = (st.children || []).filter((id) => !pathSet.has(id));
          st.children = (nextSt ? [nextSt.id] : []).concat(off);
        });
        plan().path = sorted.map((s) => s.id);
        S = Math.max(0, sorted.indexOf(cur));
        toast(t('toast.sorted')); commit(); break;
      }
      case 'pick':
        if (!e.target.closest('input,.grip,button')) {
          sel = { k: 'token', id };
          setSheet('inspector');
          render();
        }
        break;
      case 'team-link': { const tm = doc.teams.find((x) => x.id === id); tm.linked = !tm.linked; toast(t(tm.linked ? 'toast.together' : 'toast.oneByOne', { team: teamName(tm) })); commit(); break; }
      case 'team-place': placeTeam(doc.teams.find((x) => x.id === id)); break;
      case 'send': startSend(id); break;
      case 'send-to': { snapshot(); const tg = TARGETS.find((x) => x.id === v); sendTeamTo(unitById(id), tg.at); commit(); break; }
      case 'squad-link': {
        const pl = plan(); if (!pl.guardLink) pl.guardLink = {};
        const u = unitById('g-' + id); if (!u) break;
        snapshot(); pl.guardLink[id] = !u.linked;
        toast(t(pl.guardLink[id] ? 'toast.together' : 'toast.oneByOne', { team: u.name })); commit(); break;
      }
      case 'enemy-add': {
        snapshot();
        const num = doc.enemies.reduce((m, x) => Math.max(m, +x.id.replace(/\D/g, '') || 0), 0) + 1;
        const en = { id: 'e' + num, name: 'Enemy ' + num }; doc.enemies.push(en); reindex();
        setPos(en.id, [1180, 300 + ((num * 97) % 470)]);
        sel = { k: 'token', id: en.id }; commit(); break;
      }
      case 'enemy-del': { snapshot(); doc.plans.forEach((pl) => pl.steps.forEach((st) => { delete st.pos[id]; delete st.down[id]; })); doc.enemies = doc.enemies.filter((x) => x.id !== id); sel = null; commit(); break; }
      case 'mdel': {
        const mm = doc.members.find((x) => x.id === id);
        if (!mm) break;
        ask(t('confirm.delMember', { name: mm.name }), t('btn.delete')).then((yes) => {
          if (!yes) return;
          snapshot(); doc.teams.forEach((tm) => tm.players.forEach((p) => { if (p.member === id) p.member = null; }));
          doc.members = doc.members.filter((x) => x.id !== id); commit();
        });
        break;
      }
      case 'paste-fill': {
        importMemberRows($('#setup-madd'), true); break;
      }
      case 'madd': {
        importMemberRows($(el.dataset.src || '#madd-text'), false); break;
      }
      case 'autofill': {
        const free = doc.members.filter((mm) => !teamOfMember(mm.id)); if (!free.length) break;
        snapshot(); let filled = 0;
        doc.teams.forEach((tm) => tm.players.forEach((p) => { if (!memberOf(p) && free.length) { p.member = free.shift().id; filled++; } }));
        toast(filled ? t('toast.filled', { n: filled }) : t('toast.noEmpty')); commit(); break;
      }
      case 'down': toggleDown(id); break;
      case 'chicken': {
        const had = hasChicken(id, here());
        snapshot(); if (!step().chickens) step().chickens = {};
        setState('chickens', id, !had); // from this step on, until a later step already says otherwise
        toast(t(had ? 'toast.chickenUsed' : 'toast.chickenGiven', { name: idx[id] ? idx[id].name : '' })); commit(); break;
      }
      case 'focus-one': focusId = focusId === id ? '' : id; render(); break;
      case 'take-off': snapshot(); setPos(id, null); sel = null; commit(); break;
      case 'goose': snapshot(); setState('geese', id, !gooseAlive(id, here())); commit(); break;
      case 'bulwark': snapshot(); setState('bulwarks', id, !bulwarkUp(id, here())); commit(); break;
      case 'boss': snapshot(); setBoss(id,v); commit(); break;
      case 'outpost': snapshot(); if (!step().outposts) step().outposts = { top: '', bottom: '' }; setState('outposts', id, v); commit(); break;
      case 'tree-drop': { const tr = treeIn(here(), id); if (!tr) break; snapshot(); setState('trees', id, { s: 'ground', x: Math.round(tr.x), y: Math.round(tr.y), slow: tr.slow }); commit(); break; }
      case 'tree-slow': {
        const tr = treeIn(here(), id); if (!tr) break; snapshot();
        setState('trees', id, tr.s === 'carried' ? { s: 'carried', by: tr.by, slow: !tr.slow } : { s: 'ground', x: Math.round(tr.x), y: Math.round(tr.y), slow: !tr.slow });
        commit(); break;
      }
      case 'arrow-color': { snapshot(); step().arrows.find((x) => x.id === sel.id).color = v; arrowColor = v; commit(); break; }
      case 'arrow-del': snapshot(); step().arrows = step().arrows.filter((x) => x.id !== sel.id); sel = null; commit(); break;
      case 'mrole': { const mm = doc.members.find((x) => x.id === id); if (!mm) break; snapshot(); mm.role = mm.role === v ? '' : v; commit(); break; }
      case 'mclass': { const mm = doc.members.find((x) => x.id === id); if (!mm) break; snapshot(); mm.classIcon = !mm.classIcon; if (!mm.classIcon) delete mm.classIcon; commit(); break; }
      case 'prole': {
        let mm = null; doc.teams.forEach((tm) => tm.players.forEach((p) => { if (p.id === id) mm = memberOf(p); }));
        if (!mm) break; snapshot(); mm.role = v; commit(); break;
      }
      case 'draw-color': { snapshot(); step().drawings.find((x) => x.id === sel.id).color = v; arrowColor = v; commit(); break; }
      case 'draw-del': snapshot(); step().drawings = step().drawings.filter((x) => x.id !== sel.id); sel = null; commit(); break;
      case 'draw-clear': if ((step().drawings || []).length) { snapshot(); step().drawings = []; sel = null; commit(); } break;
      case 'note-del': snapshot(); step().notes = step().notes.filter((x) => x.id !== sel.id); sel = null; commit(); break;
    }
  });

  // text fields update the plan as you type; the board redraws, the panel keeps focus
  let typingSnap = null;
  document.addEventListener('focusin', (e) => { if (e.target.matches('input[data-act],textarea[data-act]')) typingSnap = JSON.stringify(doc); });
  document.addEventListener('input', (e) => {
    const el = e.target, act = el.dataset.act, id = el.dataset.id; if (!act) return;
    const val = el.value;
    if (act === 'move-width') {
      moveWidth = Math.max(0.1, Math.min(3, Number(val) / 100));
      const output = $('#move-width-value'); if (output) output.textContent = Math.round(moveWidth * 100) + '%';
      saveView(); renderBoard(); return;
    }
    if (act === 'marker-size') {
      markerSize = Math.max(0.1, Math.min(1.5, Number(val) / 100));
      const output = $('#marker-size-value'); if (output) output.textContent = Math.round(markerSize * 100) + '%';
      saveView(); renderBoard(); return;
    }
    if (act === 'mname') { const mm = doc.members.find((x) => x.id === id); if (mm) mm.name = val.slice(0, 32); }
    else if (act === 'tname') doc.teams.find((x) => x.id === id).name = val;
    else if (act === 'ename') doc.enemies.find((x) => x.id === id).name = val;
    else if (act === 'step-label') { step().label = val; updateHead(); }
    else if (act === 'instruction') { step().instruction = val; if(focusId) renderRoster(); }
    else if (act === 'prop-label') step().props.find(m=>m.id===sel.id).label=val;
    else if (act === 'opponent' || act === 'intel') plan()[act] = val;
    else if (act === 'plan-name') { plan().name = val; renderTop(); }
    else if (act === 'note-text') step().notes.find((x) => x.id === sel.id).text = val;
    else return;
    if (typingSnap) { undoStack.push(typingSnap); redoStack = []; typingSnap = null; }
    reindex(); renderBoard(); saveSoon();
  });
  document.addEventListener('change', (e) => {
    const el = e.target, act = el.dataset.act;
    if (act === 'shape-fill') { shapeFill = el.checked; saveView(); }
    else if (act === 'move-step-to') {
      if (!el.value) return;
      try {
        const pl = plan(), source = step().id;
        const next = window.GVG_STEP_GRAPH.moveToLeaf(pl.steps, source, el.value);
        const graph = window.GVG_STEP_GRAPH.inspect(next);
        const path = window.GVG_STEP_GRAPH.completePath(graph, window.GVG_STEP_GRAPH.pathTo(graph, source, pl.path));
        stop(); snapshot(); pl.steps = next; pl.path = path; normalizePlan(pl);
        S = path.indexOf(source); sel = null; commit();
      } catch (err) { toast('Could not move that step to the selected branch.'); }
    }
    else if (act === 'disconnect-join') {
      if (!el.value) return;
      try {
        const pl = plan(), k = here(), source = step().id;
        const newSteps = window.GVG_STEP_GRAPH.disconnect(pl.steps, source, el.value);
        const graph = window.GVG_STEP_GRAPH.inspect(newSteps);
        const path = window.GVG_STEP_GRAPH.completePath(graph, pl.path.slice(0, k + 1));
        stop(); snapshot(); pl.steps = newSteps; pl.path = path; normalizePlan(pl); commit();
      } catch (err) { toast('Could not disconnect those steps.'); }
    }
    else if (act === 'converge') {
      if (!el.value) return;
      try {
        const pl = plan(), source = step().id, target = el.value;
        const newSteps = window.GVG_STEP_GRAPH.connect(pl.steps, source, target);
        const graph = window.GVG_STEP_GRAPH.inspect(newSteps);
        const path = window.GVG_STEP_GRAPH.completePath(graph, pl.path.slice(0, here() + 1).concat(target));
        stop(); snapshot(); pl.steps = newSteps; pl.path = path;
        normalizePlan(pl); commit();
      } catch (err) { toast('Could not connect those steps.'); }
    }
    else if (act === 'draw-width') { const w = Number(el.value); if ([1, 3, 5, 8, 12, 20].includes(w)) { drawWidth = w; saveView(); } }
    else if (act === 'build-mode') { snapshot(); doc.buildMode = el.value === 'slot' ? 'slot' : 'member'; commit(); }
    else if (act === 'step-phase') { snapshot(); step().phase = PHASES.includes(el.value) ? el.value : ''; commit(); }
    else if (act === 'focus') { stop(); focusId = el.value; sel=null; sendTeam=null; tool='select'; render(); }
    else if (act === 'speed') speed = el.value;
    else if (act === 'setup-name') setSlotName(el.dataset.id, el.value);
    else if (act === 'objective') {
      snapshot(); setObjective(el.dataset.id,el.value); commit();
      $('#brief [data-act=objective][data-id="'+el.dataset.id+'"]').focus();
    }
    else if (act === 'duty-slot') {
      dutySlot=el.value; renderBrief(); $('#brief [data-act=duty-slot]').focus();
    }
    else if (act === 'duty') {
      snapshot();
      const duties=plan().duties ||= {};
      const picked=Array.from(document.querySelectorAll('#brief [data-act=duty]:checked'), input=>input.value);
      if(picked.length) duties[dutySlot]=picked;
      else delete duties[dutySlot];
      commit();
      $('#brief [data-act=duty][value="'+el.value+'"]').focus();
    }
    else if (act === 'guard') setGuard(el.dataset.id, +el.dataset.v, el.value);
    else if (act === 'mart') {
      const mm = el.dataset.slot ? doc.teams.flatMap(tm => tm.players).find(p => p.id === el.dataset.slot) : doc.members.find((x) => x.id === el.dataset.id); if (!mm) return;
      snapshot();
      const ph = el.dataset.phase;
      if (PHASES.includes(ph)) {
        mm.phaseW ||= {};
        const w = (mm.phaseW[ph] || ['', '']).slice(0, 2); while (w.length < 2) w.push('');
        w[+el.dataset.v] = el.value;
        if (hasArts(w)) mm.phaseW[ph] = w; else delete mm.phaseW[ph];
      } else {
        mm.w = (mm.w || ['', '']).slice(0, 2); while (mm.w.length < 2) mm.w.push('');
        mm.w[+el.dataset.v] = el.value;
      }
      commit();
    }
    else if (act === 'slot') {
      // put a member in this slot; if they were in another slot, that one becomes empty
      snapshot();
      const val = el.value || null;
      doc.teams.forEach((tm) => tm.players.forEach((p) => { if (val && p.member === val) p.member = null; }));
      doc.teams.forEach((tm) => tm.players.forEach((p) => { if (p.id === el.dataset.id) p.member = val; }));
      commit();
    }
    else if (act==='brief-clock') {
      const secs=parseTime(el.value);
      if (secs===undefined) toast(t('toast.timeFormat'));
      else if (secs!==step().at) {
        snapshot(); step().at=secs; saveSoon();
        renderTimeline(); renderBoard(); renderInspector(); renderRoster(); renderTop();
      }
      el.value=step().at==null?'':fmt(step().at);
      $('#brief .skill-time').hidden=step().at!=null;
    }
    else if (act === 'step-at') {
      const secs = parseTime(el.value);
      if (secs === undefined) { toast(t('toast.timeFormat')); renderInspector(); return; }
      snapshot(); step().at = secs; commit();
    } else if (act === 'step-label' || act === 'plan-name' || act === 'mname' || act === 'tname' || act === 'ename') {
      if (act==='plan-name') document.querySelectorAll('[data-act=plan-name]').forEach(input=>input.value=plan().name);
      renderTimeline(); renderRoster(); renderTop();
    }
  });

  // keyboard
  document.addEventListener('keydown', (e) => {
    if ($('#start').open || $('.modal')) return;
    if (branchExpanded && e.key === 'Escape') { branchExpanded = false; renderTimeline(); return; }
    if(e.key==='Enter' && e.target.id==='brief-clock') { e.preventDefault(); e.target.blur(); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); return; }
    if (typing || mod) return;
    if (e.key === ' ') { e.preventDefault(); play(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stop(); animateTo(here() - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stop(); animateTo(here() + 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'v' || e.key === 'V') { tool = 'select'; sendTeam = null; renderTop(); renderBoard(); }
    else if (e.key === 'a' || e.key === 'A') { tool = 'arrow'; sendTeam = null; renderTop(); renderBoard(); }
    else if (e.key === 'n' || e.key === 'N') { tool = 'note'; sendTeam = null; renderTop(); renderBoard(); }
    else if (e.key === 'd' || e.key === 'D') { tool = 'draw'; sendTeam = null; sel = null; render(); }
    else if (e.key === 't' || e.key === 'T') toggleTeams();
    else if (e.key >= '1' && e.key <= '6') startSend('t' + e.key);
    else if (e.key >= '7' && e.key <= '9') { const u = unitById('g-' + GUARD_BWS[+e.key - 7]); if (u && u.ids.length) startSend(u.id); }
    else if (e.key === '+' || e.key === '=') zoomBy(1.5);
    else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.5);
    else if (e.key === '0') zoomFit();
    else if (e.key === 'Escape') { if (setupOpen) { closeSetup(); return; } if (openMenu) { openMenu = ''; renderTop(); return; } sel = null; tool = 'select'; sendTeam = null; render(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      if (sel.k === 'arrow') { snapshot(); step().arrows = step().arrows.filter((x) => x.id !== sel.id); sel = null; commit(); }
      else if (sel.k === 'drawing') { snapshot(); step().drawings = step().drawings.filter((x) => x.id !== sel.id); sel = null; commit(); }
      else if (sel.k==='prop') removeProp();
      else if (sel.k === 'note') { snapshot(); step().notes = step().notes.filter((x) => x.id !== sel.id); sel = null; commit(); }
    }
  });

  function undo() { if (!undoStack.length) return; stop(); redoStack.push(JSON.stringify(doc)); doc = JSON.parse(undoStack.pop()); S = here(); commit(); }
  function redo() { if (!redoStack.length) return; stop(); undoStack.push(JSON.stringify(doc)); doc = JSON.parse(redoStack.pop()); S = here(); commit(); }

  // ---------- files ----------
  let demoLoading = false;
  async function loadAetherseaDemo() {
    if (demoLoading) return;
    demoLoading = true;
    try {
      const response = await fetch('aethersea-demo-plan.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('Could not fetch the demo.');
      const incoming = GVG_FILES.openGuild(await response.json());
      const graph = window.GVG_STEP_GRAPH.inspect(incoming.plans[0].steps);
      if (!window.GVG_STEP_GRAPH.validPath(graph, incoming.plans[0].path)) throw new Error('Invalid demo route.');
      const next = upgrade(GVG_FILES.restore({ ...incoming, kind: 'backup' }));
      const start = $('#start'), wasOpen = start.open;
      // The native start dialog is in the top layer, so close it while the confirmation is displayed.
      if (wasOpen) start.close();
      const yes = await ask('Replace your entire local workspace with the Aethersea demo? This replaces all current plans, members, team assignments and builds. The previous workspace will not persist after reloading.', 'Replace workspace');
      if (!yes) { if (wasOpen && firstVisit && !start.open) start.showModal(); return; }
      stop();
      if (preview) { doc = preview.doc; undoStack = preview.undoStack; redoStack = preview.redoStack; preview = null; }
      snapshot(); doc = next; firstVisit = false; branchExpanded = false;
      const conflict = fixConflicts(doc);
      switchBoard(); commit();
      toast(conflict ? t('file.fixBoss') : 'Aethersea demo loaded.');
    } catch (err) {
      const message = 'Could not load the Aethersea demo. Your workspace was not changed.';
      if ($('#start').open) $('#start-info').textContent = message; else toast(message);
    } finally { demoLoading = false; }
  }
  async function copyPlanLink() {
    try {
      const file = GVG_FILES.guild(doc);
      const url = await window.GVG_LINK.encode(file, location.origin + location.pathname);
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(url);
        toast('Plan link copied. It includes assigned player names and builds.');
      } catch (err) {
        window.prompt('Copy this link. It includes assigned player names and builds:', url);
      }
    } catch (err) { alert(err.message || 'Could not create the plan link.'); }
  }
  async function openPlanLink() {
    if (!location.hash.startsWith('#plan=')) return;
    const fragment = location.hash;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const file = await window.GVG_LINK.decode(fragment);
      if (!file || file.kind !== 'guild') throw new Error('Invalid plan link.');
      const incoming = GVG_FILES.openGuild(file);
      const graph = window.GVG_STEP_GRAPH.inspect(incoming.plans[0].steps);
      if (!window.GVG_STEP_GRAPH.validPath(graph, incoming.plans[0].path)) throw new Error('Invalid plan route.');
      if (preview) leavePreview();
      if ($('#start').open) $('#start').close();
      openPreview(incoming, 'guild'); preview.link = true; render();
      toast('Shared plan opened in preview.');
    } catch (err) { alert('Could not open this plan link. It may be invalid, incomplete, or too large.'); }
  }
  async function importLinkPreview() {
    if (!preview?.link) return;
    if (!firstVisit && !await ask('Import this plan into your workspace? It will use your existing teams, assignments, members and slot builds.', 'Import shared plan')) return;
    try {
      const incoming = doc, original = preview.doc, isFirst = firstVisit;
      const next = isFirst ? GVG_FILES.restore({ ...incoming, kind: 'backup' }) : GVG_FILES.append(original, GVG_FILES.share(incoming), uid('plan'));
      stop(); doc = original; undoStack = preview.undoStack; redoStack = preview.redoStack;
      preview = null; firstVisit = false; snapshot(); doc = upgrade(next);
      sel = null; focusId = ''; sendTeam = null; S = 0; reindex();
      const conflict = fixConflicts(doc); commit();
      toast(conflict ? t('file.fixBoss') : 'Shared plan imported.');
    } catch (err) { alert('Could not import this plan. Your existing workspace was not changed.'); }
  }
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const safeName = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plan';
  function saveFile(backup = false, guild = false) {
    const data = backup ? {...doc, kind:'backup'} : guild ? GVG_FILES.guild(doc) : GVG_FILES.share(doc);
    const name = backup ? 'gvg-full-backup' : (guild?'gvg-guild-':'gvg-') + safeName(plan().name);
    download(new Blob([JSON.stringify(data, null, 1)], { type:'application/json' }), name + '.json');
  }
  $('#file-in').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if(preview){toast(t('file.temporary')); return;}
    try {
      const d = JSON.parse(await f.text());
      if (!d || d.v !== 2 || !Array.isArray(d.plans) || !Array.isArray(d.teams)) throw new Error('bad');
      if (d.kind==='guild') {
        const next=GVG_FILES.openGuild(d);
        $('#start').close(); openPreview(next,'guild');
        if(fixConflicts(doc)){render(); toast(t('file.fixBoss'));}
        return;
      }
      const shared = d.kind === 'plan';
      const next = shared ? upgrade(GVG_FILES.append(doc, d, uid('plan'))) : GVG_FILES.restore(upgrade(d));
      if (shared && d.buildMode === 'slot') {
        const incoming = GVG_FILES.restore({...d, kind:'backup'});
        const replace = await ask('This plan includes slot builds. Replace your current slot builds and switch to slot mode?', 'Import slot builds');
        if (replace) {
          next.teams = next.teams.map((tm, i) => ({...tm, players: tm.players.map((p, j) => {
            const source = incoming.teams[i].players[j];
            const updated = {...p}; delete updated.w; delete updated.phaseW;
            if (source.w) updated.w = copy(source.w);
            if (source.phaseW) updated.phaseW = copy(source.phaseW);
            return updated;
          })}));
          next.buildMode = 'slot';
        }
      }
      if(firstVisit) {
        $('#start').close();
        if(shared) {next.plans.shift(); next.active=0;}
      }
      if (!shared && !await ask(t('file.restoreWarning'), t('file.restore'))) {
        if(firstVisit) startScreen();
        return;
      }
      firstVisit=false;
      stop(); snapshot(); doc = next; sel = null; focusId = ''; sendTeam = null; S = 0;
      const conflict=fixConflicts(doc);
      commit(); toast(t(conflict?'file.fixBoss':shared ? 'file.added' : 'file.restored'));
    } catch (err) {
      if ($('#start').open) $('#start-info').textContent=t('toast.badFile');
      else toast(t('toast.badFile'));
    }
  });

  let mapDataUrl = null;
  async function getMapDataUrl() {
    if (mapDataUrl) return mapDataUrl;
    const blob = await (await fetch(MAP_URL)).blob();
    mapDataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
    return mapDataUrl;
  }
  // Same badge as card.watermark in the bot, scaled for a 1620 px wide image.
  function watermark(ctx, right, top) {
    const s = 1.4, text = 'Where Gears Meet';
    ctx.font = '600 ' + 16 * s + 'px "Segoe UI Semibold", "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(text).width + 40 * s, h = 30 * s, x0 = right - w;
    ctx.beginPath(); ctx.roundRect(x0, top, w, h, h / 2); ctx.fillStyle = 'rgb(48,42,24)'; ctx.fill();
    ctx.lineWidth = 1.4; ctx.strokeStyle = GOLD; ctx.stroke();
    const cx = x0 + 16 * s, cy = top + h / 2;
    ctx.beginPath(); ctx.arc(cx, cy, 6 * s, 0, Math.PI * 2); ctx.lineWidth = 2 * s; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, 2 * s, 0, Math.PI * 2); ctx.fillStyle = GOLD; ctx.fill();
    ctx.textBaseline = 'middle'; ctx.fillText(text, x0 + 28 * s, cy + 1);
  }
  async function exportImage() {
    stop();
    try {
      const href = await getMapDataUrl();
      const fonts = lang === 'hant' ? 'Segoe UI, Microsoft JhengHei, PingFang TC, Noto Sans TC, sans-serif' : 'Segoe UI, Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif';
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" font-family="' + fonts + '">' + boardSvg({ exporting: true, mapHref: href }) + '</svg>';
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
      watermark(ctx, W - 22, H - 22 - 42);
      c.toBlob((b) => { download(b, 'gvg-' + safeName(plan().name) + '-step-' + (here() + 1) + '.png'); toast(t('toast.imageSaved')); }, 'image/png');
    } catch (err) { console.error(err); toast(t('toast.imageFail')); }
  }


  $('#start').addEventListener('cancel', e=>e.preventDefault());
  if(fixConflicts(doc)) toast(t('file.fixBoss'));
  render();
  if (document.fonts?.ready) document.fonts.ready.then(() => renderTimeline());
  if(firstVisit) startScreen();
  window.addEventListener('hashchange', openPlanLink);
  openPlanLink();
})();
