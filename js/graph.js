/* ── Theme ───────────────────────────────────────────── */
// Same rule as MakerLens Assets: html[data-theme] is an explicit choice,
// otherwise the OS preference (prefers-color-scheme) decides.
const DARK_MQ = window.matchMedia('(prefers-color-scheme: dark)');
const systemTheme  = () => DARK_MQ.matches ? 'dark' : 'light';
const currentTheme = () => document.documentElement.dataset.theme || systemTheme();

// Design tokens from css/tokens.css (the shared MakerLens palette), so the
// canvas uses the same colours and font as the rest of the page.
function token(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/* ── Graph libraries (loaded after the app, so the folder picker is not kept waiting) ── */
const GRAPH_LIBS = ['vendor/cytoscape/cytoscape.min.js', 'vendor/dagre/dagre.min.js', 'vendor/cytoscape-dagre/cytoscape-dagre.js'];
let graphLibs = 0;          // 0 not started, 1 loading, 2 ready
let afterGraphLibs = null;  // the render asked for while they were loading

function loadGraphLibs() {
  if (graphLibs) return;
  graphLibs = 1;
  const next = i => {
    if (i === GRAPH_LIBS.length) {
      graphLibs = 2;
      hideLayoutNotice();
      if (!cy && EL.graphView.classList.contains('visible')) initCy();
      const run = afterGraphLibs; afterGraphLibs = null;
      if (run) run();
      return;
    }
    const s = document.createElement('script');
    s.src = GRAPH_LIBS[i];
    s.onload = () => next(i + 1);
    s.onerror = () => { graphLibs = 0; hideLayoutNotice(); setStatus('err', 'Could not load the graph library (' + GRAPH_LIBS[i] + ').'); if (typeof Preboot !== 'undefined') Preboot.scriptFailed(); };
    document.head.appendChild(s);
  };
  next(0);
}

// True when the graph can be drawn; otherwise runs `again` as soon as the libraries are in.
function graphReady(again) {
  if (graphLibs === 2) return true;
  afterGraphLibs = again;
  showLayoutNotice('Loading the graph…');
  loadGraphLibs();
  return false;
}

/* ── Cytoscape instance ──────────────────────────────── */
let cy = null;

// The MakerLens look (html[data-lens], js/lens-gate.js): node colours come from the --c-* tokens
// that css/lens-events.css sets for both themes, on the card surface of the page.
const isLens = () => document.documentElement.hasAttribute('data-lens');

function activeNodeColors() {
  if (isLens()) {
    const bg = token('--s1'), text = token('--t');
    const one = name => ({ bg, border: token(name), text });
    return { dialogue: one('--c-dlg'), choice: one('--c-choice'), condition: one('--c-cond'), label: one('--c-label'), jump: one('--c-jump') };
  }
  return currentTheme() === 'light' ? NODE_COLORS_LIGHT : NODE_COLORS;
}

function initCy() {
  if (graphLibs !== 2) return;   // graphReady() draws once the libraries are in
  if (cy) { cy.destroy(); cy = null; }
  cy = cytoscape({
    container: document.getElementById('cy'),
    elements: [],
    style: cyStyle(),
    layout: { name: 'preset' },
    minZoom: 0.1,
    maxZoom: 3,
    wheelSensitivity: 0.3,
    autoungrabify: true,   // read-only: nodes cannot be dragged
  });
  watchGraphSize(document.getElementById('cy'));
  cy.on('tap', 'node', e => showDetail(e.target.data('nodeData')));
  cy.on('tap', e => { if (e.target === cy) clearDetail(); });
}

function cyStyle() {
  const bgBase = token('--bg');
  const line   = token('--bd2');
  const muted  = token('--t2');
  const font   = token('--font');
  const jump   = token('--c-jump');
  const accent = token('--a');
  const lens   = isLens();
  const mono   = token('--mono');
  const box    = lens ? 'round-rectangle' : null;   // the lens look draws every node as a card; its border style tells the types apart
  return [
    {
      selector: 'node',
      style: {
        'shape': 'round-rectangle',
        'background-color': NODE_COLORS.dialogue.bg,
        'border-color':     NODE_COLORS.dialogue.border,
        'border-width': 1.5,
        'color': NODE_COLORS.dialogue.text,
        'label': 'data(label)',
        'text-wrap': 'wrap',
        'text-max-width': 240,   // labels come pre-wrapped (nodeLabel → clampLines): this only catches wide glyphs
        'font-size': 13,   // never under 12px on screen: see fitGraph() for the zoom floor on phones
        'font-family': font,
        'padding': lens ? 14 : 12,
        'line-height': lens ? 1.4 : 1,
        'width': 'label',
        'height': 'label',
        'text-valign': 'center',
        'text-halign': 'center',
        'min-width': 120,
        'min-height': 36,
      }
    },
    nodeTypeStyle('dialogue',  activeNodeColors().dialogue,  'round-rectangle'),
    nodeTypeStyle('choice',    activeNodeColors().choice,    box || 'diamond'),
    nodeTypeStyle('condition', activeNodeColors().condition, box || 'diamond'),
    nodeTypeStyle('label',     activeNodeColors().label,     box || 'ellipse'),
    nodeTypeStyle('jump',      activeNodeColors().jump,      box || 'ellipse'),
    ...(lens ? [
      { selector: 'node[nodeType="dialogue"]',  style: { 'border-width': 1.5 } },
      { selector: 'node[nodeType="choice"]',    style: { 'border-width': 2 } },
      { selector: 'node[nodeType="condition"]', style: { 'border-style': 'dashed' } },
      { selector: 'node[nodeType="jump"]',      style: { 'border-style': 'dotted', 'border-width': 2 } },
    ] : []),
    ...Object.entries(activeNodeColors()).map(([type, colors]) => ({
      selector: `node[nodeType="${type}"]:selected`,
      style: {
        'border-width': 3,
        'border-color': lens ? accent : colors.border,
        'underlay-color': lens ? accent : colors.border,
        'underlay-opacity': lens ? 0.16 : 0.4,
        'underlay-padding': lens ? 6 : 9,
      },
    })),
    {
      selector: 'edge',
      style: {
        'width': 1.5,
        'line-color': lens ? muted : line,
        'target-arrow-color': lens ? muted : line,
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
        'label': 'data(label)',
        'font-size': 12,
        'font-family': lens ? mono : font,
        'color': lens ? accent : muted,
        'text-background-color': bgBase,
        'text-background-opacity': 0.85,
        'text-background-padding': '3px',
        'text-background-shape': 'round-rectangle',
        'text-rotation': 'autorotate',
        'text-wrap': 'wrap',
        'text-max-width': 200,
        'line-height': 1.25,
      }
    },
    {
      selector: 'edge[?isJump]',
      style: {
        'line-style': 'dashed',
        'line-color': jump,
        'target-arrow-color': jump,
        'line-dash-pattern': [6, 3],
      }
    },
    {
      selector: 'edge:selected',
      style: { 'line-color': accent, 'target-arrow-color': accent, 'width': 2 }
    },
    // Find in this page: every match glows, the current one is outlined too
    { selector: 'node.found', style: { 'underlay-color': accent, 'underlay-opacity': 0.25, 'underlay-padding': 8 } },
    { selector: 'node.found-current', style: { 'border-color': accent, 'border-width': 3, 'underlay-opacity': 0.45 } },
  ];
}

function nodeTypeStyle(type, colors, shape) {
  return {
    selector: `node[nodeType="${type}"]`,
    style: {
      'background-color': colors.bg,
      'border-color':     colors.border,
      'color':            colors.text,
      'shape':            shape,
    }
  };
}

/* ── Render graph ────────────────────────────────────── */
let renderSeq = 0;   // a newer render (or cancelRender) makes a pending one stop
// While the scene player covers the page (holdGraph), nothing is laid out: dagre runs
// synchronously for seconds on a big page and would freeze the player's first lines (and
// those of every next scene). The latest render waits in heldRender until the player closes.
let graphHeld = false, heldRender = null;

function holdGraph(on) {
  graphHeld = on;
  const run = !on && heldRender;
  if (run) { heldRender = null; run(); }
}

function showLayoutNotice(text) {
  const el = document.getElementById('layout-notice');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
}
function hideLayoutNotice() {
  const el = document.getElementById('layout-notice');
  if (el) el.hidden = true;
}

// Drops a render that is still waiting for its layout (the page went empty or changed).
function cancelRender() {
  renderSeq++;
  heldRender = null;
  hideLayoutNotice();
}

function renderGraph(nodes, edges) {
  if (!graphReady(() => renderGraph(nodes, edges))) return;
  if (!cy) initCy();
  const seq = ++renderSeq;
  hideLayoutNotice();   // a notice left by an older, superseded render
  S.currentNodes = nodes;

  const emptyNotice = document.getElementById('empty-page-notice');
  if (emptyNotice) emptyNotice.hidden = true;

  const plan = layoutPlan(nodes.length);
  cy.elements().remove();
  heldRender = null;
  const hold = () => { heldRender = () => renderGraph(nodes, edges); };
  if (graphHeld) { hold(); return; }
  if (!plan.defer) { drawGraph(nodes, edges, plan); return; }

  // Big page: show the notice, let the browser paint it, then lay out.
  showLayoutNotice(`Laying out ${nodes.length} nodes…`);
  requestAnimationFrame(() => setTimeout(() => {
    if (seq !== renderSeq) return;   // the user already moved on
    if (graphHeld) { hold(); hideLayoutNotice(); return; }   // the player opened meanwhile
    drawGraph(nodes, edges, plan);
    hideLayoutNotice();
  }, 0));
}

function drawGraph(nodes, edges, plan) {
  const elements = [];
  for (const n of nodes) {
    elements.push({ data: {
      id: n.id,
      label: nodeLabel(n),
      nodeType: n.type,
      nodeData: n,
      glowColor: activeNodeColors()[n.type]?.border || '#f59e0b',
    }});
  }
  // Branch labels sit at the middle of their edge, written along it (autorotate), at most 2
  // short lines (clampLines): the whole choice text is in the choice node and the inspector.
  for (const e of edges) {
    const eid = `e_${e.source}_${e.target}_${Math.random().toString(36).slice(2,6)}`;
    const label = e.label ? clampLines(e.isJump ? e.label : formatText(e.label), EDGE_TEXT_UNITS, EDGE_TEXT_LINES).join('\n') : '';
    // longest line of a branch label (a jump's dashed back-edge needs no room)
    const units = label && !e.isJump ? Math.max(...label.split('\n').map(labelUnits)) : 0;
    elements.push({ data: { id: eid, source: e.source, target: e.target, label, units, isJump: e.isJump || false } });
  }

  cy.batch(() => { cy.add(elements); });
  cy.style(cyStyle());
  S.layoutPlan = plan;
  layoutGraph(plan);

  const seq = renderSeq;
  setTimeout(() => { if (seq === renderSeq) { fitGraph(); findRun(false); } }, 50);
}

/* ── Branch length (Auto / Short / Medium / Long) ────── */
// edgeLayout() in constants.js; the choice is kept in localStorage[EDGE_LENGTH_KEY].
let edgeModeMem = null;   // the choice when localStorage cannot keep it (private mode)
function edgeLengthMode() {
  if (edgeModeMem) return edgeModeMem;
  try {
    const m = JSON.parse(localStorage.getItem(EDGE_LENGTH_KEY) || '{}').edge;
    return m in EDGE_LENGTHS ? m : 'auto';
  } catch (e) { return 'auto'; }
}

function layoutGraph(plan) {
  const len = edgeLayout(edgeLengthMode());
  cy.layout({
    name: 'dagre',
    rankDir: 'TB',
    nodeSep: 40,
    rankSep: len.rankSep,
    minLen: edge => len.minLen(edge.data('units') || 0),
    edgeSep: 10,
    padding: 32,
    ranker: plan.ranker,
    animate: false,
  }).run();
}

// The menu beside the zoom buttons: a new choice lays the page on screen out again at once.
function initEdgeLength() {
  const btn = document.getElementById('cy-length'), menu = document.getElementById('edge-length');
  if (!btn || !menu) return;
  const radios = [...menu.querySelectorAll('input[name="edge-length"]')];
  const sync = () => {
    const m = edgeLengthMode();
    radios.forEach(r => { r.checked = r.value === m; });
    const name = `Branch length: ${m[0].toUpperCase()}${m.slice(1)}`;   // the button says the current choice
    btn.title = name; btn.setAttribute('aria-label', name);
  };
  const open = on => {
    menu.hidden = !on;
    btn.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on) { sync(); (radios.find(r => r.checked) || radios[0]).focus(); }
  };
  btn.addEventListener('click', () => open(menu.hidden));
  menu.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); open(false); btn.focus(); } });
  document.addEventListener('pointerdown', e => {
    if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) open(false);
  });
  radios.forEach(r => r.addEventListener('change', () => {
    try { localStorage.setItem(EDGE_LENGTH_KEY, JSON.stringify({ edge: r.value })); edgeModeMem = null; }
    catch (e) { edgeModeMem = r.value; }   // private mode: this page only
    sync();
    if (cy && cy.nodes().length && !graphHeld) { layoutGraph(S.layoutPlan || layoutPlan(cy.nodes().length)); fitGraph(); }
  }));
  sync();
}

/* ── Find in this page (Ctrl/Cmd+F) ──────────────────── */
// Node text is drawn on the canvas, so the browser's find cannot see it. Ctrl/Cmd+F over a
// drawn page opens this bar instead; pressed again inside the bar, the browser's own find
// opens (for the rest of the page). Matching is graphFind() in search.js: whole node text,
// every word, case and accents ignored.
const Find = { ids: [], at: -1 };
const FIND_MIN_ZOOM = 0.8;
const findEl = id => document.getElementById(id);

function findOpen() {
  const bar = findEl('graph-find'), input = findEl('graph-find-input');
  bar.hidden = false;
  input.focus();
  input.select();
  if (input.value) findRun(false);
}

function findClose() {
  findEl('graph-find').hidden = true;
  Find.ids = []; Find.at = -1;
  if (cy) cy.nodes().removeClass('found found-current');
  const c = findEl('cy');
  if (c) c.focus && c.focus();
}

// Matches the query against the page on screen; `go` moves to the first match.
function findRun(go) {
  const bar = findEl('graph-find');
  if (!bar || bar.hidden || !cy) return;
  const q = findEl('graph-find-input').value;
  Find.ids = graphFind(S.currentNodes, q);
  Find.at = -1;
  cy.batch(() => {
    cy.nodes().removeClass('found found-current');
    for (const id of Find.ids) cy.getElementById(id).addClass('found');
  });
  if (go && Find.ids.length) findStep(1);
  else findCount();
}

function findStep(dir) {
  if (!cy || !Find.ids.length) { findCount(); return; }
  const n = Find.ids.length;
  Find.at = Find.at < 0 ? (dir > 0 ? 0 : n - 1) : (Find.at + dir + n) % n;
  cy.nodes('.found-current').removeClass('found-current');
  const node = cy.getElementById(Find.ids[Find.at]).addClass('found-current');
  const z = Math.max(cy.zoom(), FIND_MIN_ZOOM);   // zoomed out on a big page: come close enough to read it
  cy.stop();
  cy.animate({ zoom: z, center: { eles: node } }, { duration: 200 });
  findCount();
}

function findCount() {
  const el = findEl('graph-find-count');
  const q = findEl('graph-find-input').value.trim();
  const n = Find.ids.length;
  el.textContent = !q ? '' : !n ? 'No match' : (Find.at < 0 ? n + (n === 1 ? ' match' : ' matches') : `${Find.at + 1} / ${n}`);
  el.classList.toggle('none', !!q && !n);
}

// Wires the bar and the shortcut (called once by init()).
function initFind() {
  const input = findEl('graph-find-input');
  if (!input) return;
  input.addEventListener('input', () => findRun(true));
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); findClose(); }
  });
  findEl('graph-find-next').addEventListener('click', () => findStep(1));
  findEl('graph-find-prev').addEventListener('click', () => findStep(-1));
  findEl('graph-find-close').addEventListener('click', findClose);
  document.addEventListener('keydown', e => {
    const k = (e.key || '').toLowerCase();
    if (k === 'f3' && !findEl('graph-find').hidden) { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); return; }
    if (k !== 'f' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    if (e.target === input) return;                             // second press: the browser's own find
    if (!cy || !cy.nodes().length) return;                      // nothing drawn: nothing on canvas to find
    if (!EL.graphView.classList.contains('visible') || !EL.eventPicker.classList.contains('hidden')) return;
    if (typeof Player !== 'undefined' && Player.el && !Player.el.root.hidden) return;
    e.preventDefault();
    findOpen();
  });
}

// Fit the page on screen, but never blow a small page up past life size (one node filling the view).
// On a phone it also never shrinks it below graphZoom()'s floor: a whole page squeezed into 390px
// has node text of about 8px, so the page is shown at a readable size from its first node and the
// viewer pans (touch drag) or pinches; the Fit button does the same.
function fitGraph() {
  if (!cy) return;
  cy.fit(undefined, 32);
  const phone = typeof isPhone === 'function' && isPhone();
  const z = graphZoom(cy.zoom(), phone);
  if (z === cy.zoom()) return;
  cy.zoom(z);
  const w = cy.width(), bb = cy.elements().boundingBox();
  if ((bb.x2 - bb.x1) * z <= w - 32) { cy.center(); return; }   // still fits across: centred
  const first = cy.nodes()[0];
  if (!first) { cy.center(); return; }
  cy.pan({ x: w / 2 - first.position('x') * z, y: 24 - (first.position('y') - first.height() / 2) * z });
}

// The canvas changes size when the inspector opens or closes, or the window does: keep the
// drawing in place and the tapped node on screen.
function watchGraphSize(container) {
  if (watchGraphSize.on || typeof ResizeObserver !== 'function') return;
  watchGraphSize.on = true;
  new ResizeObserver(() => {
    if (!cy) return;
    cy.resize();
    const sel = cy.$('node:selected');
    if (!sel.length) return;
    const bb = sel.renderedBoundingBox(), w = cy.width(), h = cy.height();
    const m = 64;   // clear of the zoom buttons at the edge
    if (bb.x1 < m || bb.y1 < m || bb.x2 > w - m || bb.y2 > h - m) cy.center(sel);
  }).observe(container);
}

// "  (shown if …)" after a choice that carries a rule
function hintText(h) { return h && h.length ? `  (${h.join('; ')})` : ''; }

// Node and edge text limits (units of clampLines(): a CJK character counts 2)
const NODE_TEXT_UNITS = 30, NODE_TEXT_LINES = 6;
const CHOICE_TEXT_LINES = 2, CHOICE_MAX_SHOWN = 6;
const EDGE_TEXT_UNITS = 20, EDGE_TEXT_LINES = 2;

function nodeLabel(n) {
  switch (n.type) {
    case 'dialogue': {
      const spk = n.speaker ? clampLines(formatText(n.speaker), NODE_TEXT_UNITS, 1) : [];
      const txt = clampLines(n.lines.map(l => formatText(l)).join('\n'), NODE_TEXT_UNITS, NODE_TEXT_LINES);
      return spk.concat(txt).join('\n').trim() || '(empty text)';
    }
    case 'choice': {
      // every choice gets its own lines, so a long first one never hides the others
      const shown = n.choices.slice(0, CHOICE_MAX_SHOWN);
      const lines = [];
      shown.forEach((c, i) => {
        lines.push(...clampLines(`${i+1}. ${formatText(c)}${hintText(n.hints && n.hints[i])}`, NODE_TEXT_UNITS, CHOICE_TEXT_LINES));
      });
      if (n.choices.length > shown.length) lines.push(`… +${n.choices.length - shown.length} more`);
      return lines.join('\n');
    }
    case 'condition': return clampLines(n.label, NODE_TEXT_UNITS, 3).join('\n');
    // lens look: plain words, since the arrow glyphs come from a fallback font whose width the canvas mis-measures (the text got clipped)
    case 'label':     return isLens() ? `label ${n.name}` : `▸ ${n.name}`;
    case 'jump':      return isLens() ? `jump to ${n.target}` : `↩ ${n.target}`;
    default:          return n.type;
  }
}

function formatText(str) {
  const resolved = resolveTextCodes(str || '');
  return resolved.replace(/\\[A-Za-z]+\[[^\]]*\]/g, '').replace(/\\\./g, '').replace(/\\!/g, '').trim();
}

function stripCodes(str) { return formatText(str); }
