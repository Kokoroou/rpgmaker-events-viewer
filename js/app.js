/* ── DOM refs ────────────────────────────────────────── */
const EL = {};
document.addEventListener('DOMContentLoaded', () => {
  [
    'setup','sidebar','sb-list','search-box','search-close','mobile-search-btn',
    'scan-status','switch-tool','switch-go','setup-status','handoff','handoff-name','handoff-note','handoff-go','event-breadcrumb','page-tabs',
    'event-picker','event-list-grid','detail-panel','detail-body',
    'open-btn','about-btn','about-modal','about-close','theme-toggle',
    'detail-toggle','sidebar-toggle','cy-fit','cy-zoom-in','cy-zoom-out','scene-play','save-btn','save-label','save-input',
  ].forEach(id => { EL[id.replace(/-([a-z])/g, (_,c)=>c.toUpperCase())] = document.getElementById(id); });
  EL.graphView = document.getElementById('graph-view');
  EL.sbResizer = document.getElementById('sb-resizer');
  EL.sbScrim = document.getElementById('sb-scrim');

  init();
});

/* ── View switching ──────────────────────────────────── */
function showSetup() {
  EL.setup.style.display = 'flex';
  EL.graphView.classList.remove('visible');
  EL.detailPanel.hidden = true;
}

function showGraphView() {
  EL.setup.style.display = 'none';
  EL.graphView.classList.add('visible');
  EL.detailPanel.hidden = false;
  if (!cy) initCy();
}

/* ── Map / event selection ───────────────────────────── */
async function selectMap(mapId) {
  S.selectedMapId = mapId;
  S.selectedEvId  = null;
  S.selectedPage  = 0;
  S.selectedAdv   = null;
  S.currentPage   = null;
  setSceneEntry(null);
  renderSidebar();
  showGraphView();
  if (!S.maps.has(mapId) && S.mapFiles.has(mapId)) {
    // Not read yet: read it now, ahead of the background (loader.js).
    showPickerMessage(mapId, 'Reading map…');
    await openMap(mapId);
    if (S.selectedMapId !== mapId || S.selectedEvId !== null) return;   // the user moved on
  }
  showEventPicker(mapId);
}

function showPickerMessage(mapId, text) {
  buildBreadcrumb(mapId);
  EL.pageTabs.innerHTML = '';
  EL.eventPicker.classList.remove('hidden');
  syncPlay();
  EL.eventListGrid.innerHTML = '';
  EL.eventListGrid.appendChild(el('div', 'detail-empty', text));
}

function selectCommonEvent(evId) {
  S.selectedMapId = 'common';
  S.selectedEvId  = evId;
  S.selectedPage  = 0;
  S.selectedAdv   = null;
  renderSidebar();
  showGraphView();

  const cev = S.commonEvents.find(e => e.id === evId);
  if (!cev) return;

  EL.eventBreadcrumb.textContent = 'Common Events › ';
  EL.eventBreadcrumb.appendChild(el('span', '', cev.name));
  EL.pageTabs.innerHTML = '';
  EL.eventPicker.classList.add('hidden');
  S.currentPage = cev;
  setSceneEntry({ title: cev.name, sub: `Common event ${cev.id}`, list: cev.list });

  const { nodes, edges } = parseEventPage(cev.list, `cev_${evId}`);
  if (nodes.length === 0) { renderEmptyPageNotice(); } else { renderGraph(nodes, edges); }
  clearDetail();
}

function showEventPicker(mapId) {
  const mapData = S.maps.get(mapId);
  if (!mapData) { showPickerMessage(mapId, 'This map has no events.'); return; }

  buildBreadcrumb(mapId);
  EL.pageTabs.innerHTML = '';
  EL.eventPicker.classList.remove('hidden');
  syncPlay();

  const grid = EL.eventListGrid;
  grid.innerHTML = '';
  syncPlay();

  // Events with a scene (pictures + dialogue, scenes.js) first; the rest keeps map order.
  const events = mapData.events.map(ev => ({ ev, scene: ev.pages.findIndex(page => isSceneList(page.list)) }))
    .sort((a, b) => (b.scene >= 0) - (a.scene >= 0));
  for (const { ev, scene } of events) {
    const empty = !ev.pages.some(page => page.list.some(cmd => VISIBLE_CODES.has(cmd.code)));
    const card = el('button', 'ev-card' + (empty ? ' ev-empty' : '') + (scene >= 0 ? ' ev-scene' : ''));
    card.type = 'button';
    card.appendChild(el('div', 'ev-card-name', ev.name));
    card.appendChild(el('div', 'ev-card-meta', `ID: ${ev.id} · (${ev.x},${ev.y}) · ${ev.pages.length} page${ev.pages.length !== 1 ? 's' : ''}`));
    if (scene >= 0) {
      const badge = el('div', 'ev-card-scene');
      badge.appendChild(icon('play', 11));
      const stats = sceneStats(ev.pages[scene].list);
      badge.appendChild(document.createTextNode(`Scene · ${stats.pictures ? stats.pictures + ' pictures' : stats.messages + ' messages'}`));
      card.appendChild(badge);
    }
    card.addEventListener('click', () => selectEvent(mapId, ev.id, Math.max(0, scene)));
    grid.appendChild(card);
  }
}

function selectEvent(mapId, evId, page = 0) {
  S.selectedMapId = mapId;
  S.selectedEvId  = evId;
  S.selectedPage  = page;
  S.selectedAdv   = null;

  const mapData = S.maps.get(mapId);
  const ev = mapData?.events.find(e => e.id === evId);
  if (!ev) return;

  buildBreadcrumb(mapId, ev.name);
  EL.eventPicker.classList.add('hidden');
  renderSidebar();

  EL.pageTabs.innerHTML = '';
  ev.pages.forEach((_, pi) => {
    const tab = el('button', 'page-tab' + (pi === page ? ' active' : ''), `Page ${pi + 1}`);
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', pi === page ? 'true' : 'false');
    tab.addEventListener('click', () => selectPage(pi));
    EL.pageTabs.appendChild(tab);
  });

  selectPage(ev.pages[page] ? page : 0);
}

function selectPage(pi) {
  S.selectedPage = pi;
  S.selectedAdv = null;
  trackUse('graph_view');   // each time a page's flow is shown
  if (typeof Feedback !== 'undefined') Feedback.noteUse();   // a main feature used (js/feedback.js)
  const tabs = EL.pageTabs.querySelectorAll('.page-tab');
  tabs.forEach((t, i) => {
    t.classList.toggle('active', i === pi);
    t.setAttribute('aria-selected', i === pi ? 'true' : 'false');
  });

  const mapData = S.maps.get(S.selectedMapId);
  const ev = mapData?.events.find(e => e.id === S.selectedEvId);
  if (!ev || !ev.pages[pi]) return;

  S.currentPage = ev.pages[pi];
  setSceneEntry({ title: ev.name, sub: `${mapData.mapName} · event ${ev.id}, page ${pi + 1}`, list: ev.pages[pi].list,
    mapId: S.selectedMapId, evId: ev.id });
  const prefix = `map${S.selectedMapId}_ev${S.selectedEvId}_p${pi}`;
  const { nodes, edges } = parseEventPage(ev.pages[pi].list, prefix);

  if (nodes.length === 0) { renderEmptyPageNotice(); } else { renderGraph(nodes, edges); }
  clearDetail();
}

// The graph on screen, drawn again (the game's text keys were read: loader.js → loc.js).
function redrawPage() {
  if (!S.currentPage || !EL.eventPicker.classList.contains('hidden')) return;
  if (S.selectedMapId === 'common') selectCommonEvent(S.selectedEvId);
  else selectPage(S.selectedPage);
}

/* ── Scene preview (player.js) ───────────────────────── */
// S.sceneEntry: the page / common event on screen, when it shows at least a picture or a
// message.
function setSceneEntry(entry) {
  const s = entry && sceneStats(entry.list);
  S.sceneEntry = s && (s.pictures || s.messages) ? entry : null;
  syncPlay();
}

// The toolbar's Play button, next to Load save: shown while there is something to play.
// It plays the page on screen; with none (the event list), the game's first scene (the
// sidebar's first, so the run goes through all of them: starting at a map's scene would
// leave the common events, which come first, behind). Auto play, and the player runs on
// into the next scenes (findScenes order).
function playTarget() {
  if (S.sceneEntry) return { entry: S.sceneEntry };
  const all = findScenes();
  return all[0] ? { scene: all[0], n: all.length } : null;
}
function syncPlay() {
  if (!EL.scenePlay) return;
  const t = playTarget();
  EL.scenePlay.hidden = !t;
  if (!t) return;
  EL.scenePlay.title = t.entry
    ? 'Play this page with its pictures, dialogue and sound, then the next scenes'
    : `Play the scenes (${t.n}) from ${t.scene.name}`;
}
function playNow() {
  const t = playTarget();
  if (!t) return;
  if (t.entry) openScene(t.entry, { auto: true });
  else playScene(t.scene, { auto: true });
}

// The toolbar's save button: its file name while a save is in use (error: shown for a moment).
let saveErrTimer = 0;
function syncSave(error) {
  if (!EL.saveBtn) return;
  clearTimeout(saveErrTimer);
  const on = !!S.save;
  EL.saveBtn.classList.toggle('on', on);
  EL.saveBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  EL.saveLabel.textContent = error ? 'Save not read' : on ? `Save: ${S.save.name}` : 'Load save';
  EL.saveBtn.title = error || (on
    ? `Scenes start from the switches and variables of ${S.save.name}. Click to stop using it.`
    : 'Play scenes with the switches and variables of a save file (it stays on your device)');
  if (error) saveErrTimer = setTimeout(() => syncSave(), 5000);
}

// A scene from the sidebar (or the player's next / previous scene): show it in the
// graph, then play it. A TS_ADVsystem scenario (adv.js) has no event page in the graph:
// it plays straight from its scenario command list.
function playScene(sc, opts) {
  if (sc.kind === 'adv') {
    S.selectedMapId = null;
    S.selectedEvId  = null;
    S.selectedPage  = 0;
    S.selectedAdv   = sc.advId;
    S.currentPage   = null;
    setSceneEntry(null);
    renderSidebar();
    openScene(sc, opts);
    return;
  }
  S.selectedAdv = null;
  if (sc.kind === 'common') selectCommonEvent(sc.evId);
  else selectEvent(sc.mapId, sc.evId, sc.page);
  if (S.sceneEntry) openScene(S.sceneEntry, opts);
}

function renderEmptyPageNotice() {
  if (!graphReady(renderEmptyPageNotice)) return;
  if (!cy) initCy();
  cancelRender();
  cy.elements().remove();
  document.getElementById('empty-page-notice').hidden = false;
}

/* ── UI init ─────────────────────────────────────────── */
function init() {
  // Theme: same behaviour as MakerLens Assets. The default follows the OS
  // (prefers-color-scheme); the toggle flips to the other theme, and picking the
  // one the OS already uses clears the override again. Stored under this tool's
  // own key (the family shares one origin, so keys stay distinct per tool).
  const syncThemeLabel = () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    EL.themeToggle.title = `Switch to ${next} theme`;
    EL.themeToggle.setAttribute('aria-label', `Switch to ${next} theme`);
  };
  EL.themeToggle.addEventListener('click', () => {
    const html = document.documentElement;
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    try {
      if (next === systemTheme()) { delete html.dataset.theme; localStorage.removeItem('theme'); localStorage.removeItem('mle-theme'); }
      else                        { html.dataset.theme = next; localStorage.setItem('theme', next); localStorage.removeItem('mle-theme'); }
    } catch (e) { html.dataset.theme = next; }
    syncThemeLabel();
    if (cy) cy.style(cyStyle());
  });
  DARK_MQ.addEventListener?.('change', () => {
    syncThemeLabel();
    if (cy) cy.style(cyStyle());
  });
  syncThemeLabel();

  EL.openBtn.addEventListener('click', () => {
    if (window.showDirectoryPicker) openWithFSAPI();
    else document.getElementById('folder-input').click();   // its browser shows in the Browsers of dir_pick-*
  });

  document.getElementById('drop-zone').addEventListener('click', () => EL.openBtn.click());

  document.getElementById('folder-input').addEventListener('cancel', () => trackOpen('dir_pick', null, 'cancel'));
  document.getElementById('folder-input').addEventListener('change', e => {
    if (e.target.files.length) loadFolder([...e.target.files]);
  });

  document.getElementById('archive-input').addEventListener('change', e => {
    const picked = [...e.target.files];
    e.target.value = '';
    if (picked.length) loadFolder(picked, 'archive_pick');
  });

  document.getElementById('files-input').addEventListener('change', e => {
    const picked = [...e.target.files];
    e.target.value = '';
    if (picked.length) loadFolder(picked, 'files_pick');
  });

  document.addEventListener('dragover', e => {
    e.preventDefault();
    document.getElementById('drag-overlay').classList.add('active');
  });
  document.addEventListener('dragleave', e => {
    if (!e.relatedTarget) document.getElementById('drag-overlay').classList.remove('active');
  });
  document.addEventListener('drop', e => {
    e.preventDefault();
    document.getElementById('drag-overlay').classList.remove('active');
    const items = [...e.dataTransfer.items];
    const entry = items.find(i => i.webkitGetAsEntry?.()?.isDirectory);
    if (entry) {
      // Ask for the handle now: the DataTransfer is only valid during the drop event.
      openDropped(entry.webkitGetAsEntry(), entry.getAsFileSystemHandle?.().catch(() => null));
    } else if (e.dataTransfer.files.length) {
      const dropped = [...e.dataTransfer.files];
      loadFolder(dropped, dropped.some(f => RGSS_ARCHIVE.test(f.name)) ? 'archive_drop' : 'files_drop');
    }
  });

  EL.sidebarToggle.addEventListener('click', () => setSidebar(EL.sidebar.classList.contains('hidden')));
  // Phones: the sidebar is a drawer over the page; picking an item or tapping outside closes it.
  EL.sbScrim.addEventListener('click', () => setSidebar(false));
  if (PHONE && PHONE.addEventListener) PHONE.addEventListener('change', () => { EL.sbScrim.hidden = true; });
  EL.sidebar.addEventListener('click', e => {
    if (isPhone() && e.target.closest('.sb-item')) setSidebar(false);
  });

  EL.detailToggle.addEventListener('click', () => {
    S.detailOpen = !S.detailOpen;
    EL.detailPanel.classList.toggle('hidden', !S.detailOpen);
    EL.detailToggle.classList.toggle('active', S.detailOpen);
    EL.detailToggle.setAttribute('aria-expanded', String(S.detailOpen));
  });

  EL.scenePlay.addEventListener('click', playNow);

  // A save file (save.js): scenes then start from its switches and variables. Click again to drop it.
  EL.saveBtn.addEventListener('click', () => {
    if (S.save) { S.save = null; syncSave(); }
    else EL.saveInput.click();
  });
  EL.saveInput.addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      S.save = await readSave(f.name, await f.arrayBuffer());
      trackUse('save_load');
      syncSave();
    } catch (err) {
      S.save = null;
      syncSave('Save not read: ' + ((err && err.message) || err));
    }
  });

  initSearch();
  openFromAddress();

  EL.cyFit.addEventListener('click', fitGraph);
  EL.cyZoomIn.addEventListener('click',  () => cy?.zoom({ level: cy.zoom() * 1.3, renderedPosition: { x: cy.width()/2, y: cy.height()/2 } }));
  EL.cyZoomOut.addEventListener('click', () => cy?.zoom({ level: cy.zoom() / 1.3, renderedPosition: { x: cy.width()/2, y: cy.height()/2 } }));

  // The same game opens in MakerLens Assets: a game link as the same link (kept in memory), a
  // folder as its directory handle through IndexedDB (js/handoff.js), so it is not picked again.
  // Not counted here: MakerLens Assets counts the game it opens as handoff_auto (a link carries
  // SWITCH_FLAG through sessionStorage for that, see openFromAddress() in loader.js).
  // A link: with nothing that can move, or a click for a new tab, the browser just follows it.
  EL.switchGo.addEventListener('click', async e => {
    if (!switchCarries() || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (S.remoteLink) {
      const to = Remote.switchURL(S.remoteLink, 'assets');
      EL.switchGo.setAttribute('aria-busy', 'true');
      try { sessionStorage.setItem(SWITCH_FLAG, '1'); } catch (_) {}
      location.href = to;
      return;
    }
    const to = EL.switchGo.href;
    EL.switchGo.setAttribute('aria-busy', 'true');
    try {
      await Handoff.send(S.folderHandle);
      location.href = to;
    } catch (e) {
      S.folderHandle = null;     // this browser cannot hand the folder over: stop offering it
      syncSwitch();
      alert('Could not hand this folder to MakerLens Assets. Open it there with Select Game Folder.');
    }
  });
  syncSwitch();
  EL.aboutBtn.addEventListener('click', () => EL.aboutModal.classList.add('open'));
  EL.aboutClose.addEventListener('click', () => EL.aboutModal.classList.remove('open'));
  EL.aboutModal.addEventListener('click', e => { if (e.target === EL.aboutModal) EL.aboutModal.classList.remove('open'); });

  let sbDrag = false, sbStart = 0, swStart = 0;
  EL.sbResizer.addEventListener('mousedown', e => {
    sbDrag = true; sbStart = e.clientX; swStart = EL.sidebar.offsetWidth;
    EL.sbResizer.classList.add('dragging');
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!sbDrag) return;
    document.documentElement.style.setProperty('--sw', Math.max(140, Math.min(400, swStart + e.clientX - sbStart)) + 'px');
  });
  window.addEventListener('mouseup', () => {
    if (sbDrag) EL.sbResizer.classList.remove('dragging');
    sbDrag = false;
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') EL.aboutModal.classList.remove('open');
    // "/" jumps to the search box, unless typing somewhere, no game is open or the player or
    // a dialog is up.
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target)
        && document.body.classList.contains('has-files') && !EL.aboutModal.classList.contains('open')
        && !(Player.el && !Player.el.root.hidden) && !Loader.active && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      openSearch();
    }
  });

  EL.detailPanel.classList.add('hidden');
  EL.detailToggle.classList.remove('active');
  EL.detailToggle.setAttribute('aria-expanded', 'false');
  clearDetail();

  // Take over what the user picked while this was loading (js/preboot.js), then fetch
  // the graph libraries: they are only needed once a map is drawn.
  Preboot.attach({
    dir: dir => openFolder(dir, FS_HANDLE),
    entry: ({ entry, handle }) => openDropped(entry, handle),
    files: files => loadFolder(files),
    error: e => setStatus('err', 'Could not open folder: ' + e.message),
    loose: files => loadFolder(files, 'files_pick'),
    archive: files => loadFolder(files, 'archive_pick'),
    busy: () => Loader.active,
    // The View another way dialog (js/preboot.js) hands over the pasted link: an error message or null.
    link: text => {
      let link;
      try { link = Remote.parseLink(text); } catch (e) { return e.message; }
      openRemote(link);
      return null;
    },
  });
  initFind();
  loadGraphLibs();
  openHandoff();
}

// A dropped folder: its directory handle when the browser gives one (so the switch to Assets
// works), else the drag & drop entry.
async function openDropped(entry, handlePromise) {
  const h = await handlePromise;
  return h && h.kind === 'directory' ? openFolder(h, FS_HANDLE, 'dir_drop') : openFolder(entry, FS_ENTRY, 'dir_drop');
}

// Arriving from MakerLens Assets: its folder is waiting in the handover. If the browser still
// grants read access, open it; if it wants a click first, offer one on the start screen.
async function openHandoff() {
  const handle = await Handoff.receive();
  if (!handle || Loader.active || S.mapFiles.size) return;
  const open = () => openFolder(handle, FS_HANDLE, 'handoff_auto');
  if (await Handoff.permission(handle, false) === 'granted') { open(); return; }
  EL.handoffName.textContent = handle.name;
  EL.handoff.hidden = false;
  EL.handoffGo.onclick = async () => {
    EL.handoffGo.disabled = true;
    const state = await Handoff.permission(handle, true);
    EL.handoffGo.disabled = false;
    if (state === 'granted') { EL.handoff.hidden = true; open(); return; }
    EL.handoffNote.textContent = 'Access was not allowed. Choose the folder with Select Game Folder instead.';
    EL.handoffNote.className = 'handoff-note err';
  };
  EL.handoffGo.focus();
}
