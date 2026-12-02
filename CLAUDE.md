# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

MakerLens Events (formerly LoreInsight) is a **100% static, client-side**, **read-only** web tool that parses RPG Maker MV/MZ game data files and renders event command flow as an interactive node graph. No build step, no package manager, no server. Open `index.html` in a browser and it runs.

## Running locally

```bash
# Any static file server works. Python is usually available:
python -m http.server 8080

# Then open: http://localhost:8080/
```

For testing, drag the game's `data/` folder onto the page or use the Open Folder button. The `references/` directory contains a sample game for manual verification.

## Checks and CI

Node (22+) runs the checks; still no dependencies:

```bash
node scripts/check-site.mjs        # JS syntax, self-only CSP, no inline scripts/handlers, local files
node --test "tests/*.test.mjs"     # parser, loader, analytics and feedback on synthetic data
```

Run both before pushing. Tests load `js/*.js` into a `node:vm` context (`tests/helpers.mjs`: one shared global scope, like the page's `<script>` tags) and stub the DOM pieces they touch; fixtures are built in the test, never real game data. `.github/workflows/ci.yml` runs both through `kokoroou/agent-toolkit/.github/workflows/quality.yml@v0` (plus Gitleaks + Semgrep) on PRs and pushes to `main`. Graph rendering (`graph.js`, Cytoscape) is still verified by hand in the browser.

## Publishing

Public URL: `https://makerlens.kokoroou.com/events/` — one Cloudflare Worker serves the whole MakerLens family; the `Kokoroou/makerlens` repo builds it and runs `scripts/assemble-site.sh` from this repo into `/events/`. A new top-level file the site serves must be added to that script. `.github/workflows/notify-makerlens.yml` asks `Kokoroou/makerlens` to redeploy after each push to `main` (secret `MAKERLENS_DISPATCH_TOKEN`). The repo was renamed from `lore-insight` to `rpgmaker-events-viewer`. All paths in the page must stay relative so the tool works under a subpath. `faq.html` is a static FAQ page (own `css/faq.css`, no app scripts): keep long explanations there, and keep its `FAQPage` JSON-LD identical to the visible questions and answers (`scripts/check-site.mjs` compares them).

## Architecture

### Start-up order

`js/preboot.js` is the first script after the page (tiny, no dependencies): the Select Game Folder button, the folder input, folder drops and the whole View another way dialog work as soon as the page shows, before the other scripts have run; what is picked waits in `Preboot` until `init()` calls `Preboot.attach()`. The Cytoscape/dagre libraries are not in `index.html`: `loadGraphLibs()` (graph.js) injects them after `init()`, and `renderGraph()` / `renderEmptyPageNotice()` go through `graphReady()`, which shows "Loading the graph…" and re-runs the render once they are in. Keep new heavy scripts off the blocking path the same way.

### Data flow

```
Folder picker / drop
  → findDataFiles() [loader.js] — breadth-first to the first folder with Map###.json
      (or .rvdata2/.rvdata/.rxdata, or a Game.rgss3a/.rgss2a/.rgssad archive at that level)
      (data/ first, www/data/ for MV), skipping img/ audio/ movies/…; returns lazy
      file-likes for data/*.json only (FS_HANDLE / FS_ENTRY adapters; FS_ENTRY loops
      readEntries(), which returns at most ~100 entries per call)
      A pick with no game data fails with notGameMessage() [loader.js]: it names the picked folder
      and, for one inside the game (img/, Graphics/, img/pictures…), says to pick the folder above it
  → runLoad() [loader.js] drives the Loader overlay [loadui.js, css/loader.css]: steps
      detect → read → map, progress bar, Cancel. The new game is built on the side and
      only replaces the open one at commit (after the 4 small files are read), so Cancel
      or an error before that keeps the game on screen; after commit the button says
      Hide and the maps keep loading in the background. Errors show in the overlay.
  → loadFolder() [loader.js] (<input webkitdirectory> calls it with its File list)
      → parse MapInfos.json  → S.mapInfos  (tree metadata)
      → parse Actors.json    → S.actors[]  (\N[n] resolution)
      → parse System.json    → S.variables[], S.switches[]
      → parse CommonEvents.json → S.commonEvents[]
      → Map###.json NOT read yet → S.mapFiles (Map id → file)
      → renderSidebar() at once (unread maps show a "…" count)
      → readMapsInBackground() → S.bgDone: reads maps in sidebar order into S.maps
        (only maps with events; the rest leave the tree), pausing while Fg.active;
        opens the first map with events unless the user already picked one
  → selectMap() → openMap() (foreground read, ahead of the background) → showEventPicker()
  → selectEvent() → selectPage()
      → parseEventPage(page.list, prefix) [parser.js]
      → renderGraph(nodes, edges) [app.js]
  → Preview / a sidebar scene → openScene() [player.js]
      → sceneTimeline(list) [scene-script.js] → steps
      → Media.image()/audio() [media.js]: img/ and audio/ read one file at a time
```

### RPG Maker 2000 / 2003 (`js/lcf.js`, no DOM, tested in node)

LCF data (EasyRPG liblcf's chunk ids): BER integers, files start with their name (`LcfMapTree`, `LcfDataBase`, `LcfMapUnit`), structs are chunk lists ended by 0, arrays are count + (id, chunks). `findDataFiles()` stops at a folder holding `Map####.lmu` (the game root, so `files.gameRoot` is that folder) and skips RM2k's asset folders. `loadFiles()` reads `RPG_RT.lmt` (`lcfMapTree`: maps only, order from the tree order) and `RPG_RT.ldb` (`lcfDatabase`: actors with initial equipment, switches, variables, party, common events) instead of the four JSON files; `lcfEncoding(lcfSamples(…))` picks the code page once (UTF-8, Shift-JIS when the text has kana, else Windows-1252), kept in `S.lcfEncoding` for `lcfMap()`. `lcfList()` turns RM2k commands into MV codes (messages 10110/20110 → 101+401 with the face set by 10130, choices 10140/20140/20141 → 102/402/403/404, branches 12010/22010/22011 → 111/411/412 via `lcfCondition` (kinds MV lacks → 99 "Other", true in the player), labels, loops, Control Switches/Variables, Show/Move/Erase Picture, Wait (1/10 s → frames), BGM/SE, party, hero name, call common event); other codes stay as they are and are skipped. The player's stage is the 320×240 screen doubled (`LCF_SCALE`: picture positions and zoom ×2) so MV's message window fits; `lcfMediaRoot` maps `img/pictures` → `Picture/`, `img/faces` → `FaceSet/` (4×4 faces, `Media.rm2k` sets the background size), `audio/bgm|me|bgs` → `Music/`, `audio/se` → `Sound/`; `.xyz` goes through `js/xyz.js` (same file as MakerLens Assets) and pictures/faces get palette entry 0 transparent (`pngTransparent0`). Fixtures: `tests/lcf-writer.mjs`.

### Save files (`js/save.js`, no DOM, tested in node)

The toolbar's **Load save** (`#save-btn`, hidden `#save-input`; `syncSave()` in app.js) reads a save of the open game into `S.save = { name, switches, variables, self, actors, party, mapId }` (memory only, dropped at the next game's commit or a second click). `readSave(name, bytes)`: MV `.rpgsave` = LZ-String base64 (`lzDecompressFromBase64`, decoder only) of JsonEx; MZ `.rmmzsave` = zlib (NW.js writes it as a UTF-8 "binary string", so that is tried first, then raw zlib) of JsonEx; VX Ace `.rvdata2` / VX `.rvdata` / XP `.rxdata` = consecutive Marshal streams (`marshalLoadAll`, rgss.js), searched for `Game_Switches` / `Game_Variables` / `Game_SelfSwitches` / `Game_Actors` / `Game_Party` / `Game_Map`. `jsonExDecode()` unwraps `@a`, drops `@` / `@c`, turns `@r` into null. With a save, `sceneState(list, ctx)` (scene-script.js) knows every switch and variable from the start (unset = OFF / 0) and the self switches of `ctx = { mapId, evId }` (map event pages only); `sceneActor()` / `sceneParty()` prefer the save over Actors.json / System.json. The player's subtitle says `· from <save>`. Read-only: nothing is written back.

### RPG Maker VX Ace / VX / XP (`js/rgss.js`, no DOM, tested in node)

Their data is Ruby Marshal (`.rvdata2` / `.rvdata` / `.rxdata`). `marshalLoad()` reads it (Hash → `Map`, objects → `{ __class, …ivars }`, Color/Tone → 4 numbers); `rgssData(kind, value, engine)` turns MapInfos / Map### / CommonEvents / Actors / System into MV's JSON shapes, so the parser, scenes and search run unchanged. `rgssList()` converts what differs: XP's 101 holds the first line (→ 101 + 401), XP/VX Control Variables operands 3–7 and actor conditions (no class), equipment slot → type (+1); AudioFile → `{name, volume, pitch, pan}`, MoveRoute → MV's object. `readGameData(file, name)` picks JSON or Marshal by extension; the engine is the map files' extension (`S.dataExt`). Released games pack `Data/` in an archive: `expandArchive()` (loader.js) lists it with `js/decrypt-rgssad.js` (same file as MakerLens Assets; the archive is read once, each file sliced and decrypted when read), and the scene player gets the archive's files plus the folder's (`unionRoot`), with `img/` mapped to `Graphics/` (`rgssMediaRoot`) and the engine's screen size (XP 640×480, VX/VX Ace 544×416). Fixtures are written with `tests/marshal-writer.mjs` (a small Marshal writer), never real game data.

### Game link ("View another way")

One ghost button on the start screen opens `#alt-dialog` (Archive, Game link, Data files). **Archive** (`#archive-input`, way `archive_pick`; dropped: `archive_drop`) takes a `Game.rgss3a`/`.rgss2a`/`.rgssad` picked alone, like Assets. A **game link** is what the game's ⚙ → Share → MakerLens link (Kokoroou/rpgmaker-web-toolkit) makes: `…/events/#game=<https://site.workers.dev>&t=<token>`, also pasted in the dialog. The token is in the `#` part, so no server (MakerLens included) receives it; `openFromAddress()` (loader.js, called from `init()`) removes it from the address bar at once and keeps it in memory only. `openRemote(link)` → `runLoad(host, getFiles, 'remote')`: `js/remote.js` (`Remote`, no DOM, same file as MakerLens Assets) pings `<site>/_lens/ping`, reads `/_lens/manifest` (names and sizes), returns lazy file-likes for `data/*.json` (so `loadFiles()` runs unchanged) and `files.mediaRoot`, a `filesRoot()` over the manifest whose files fetch on demand, for `Media`. Requests carry `Authorization: Bearer` and no cookies; only `https://*.workers.dev` is accepted, which is also the host added to `connect-src` (`scripts/check-site.mjs` allows it in `index.html` only). "Data files" is the existing multi-file path (`loadFolder(files)`), picked one by one.

### Switch to MakerLens Assets (`#switch-tool`)

A segmented control in the header (`css/switch.css`, same file as Assets; lit segment = this tool, the other is the button; phones show only the way out as one icon). Shown by `syncSwitch()` (loader.js) for a game link (`S.remoteLink`: the same link, `Remote.switchURL`) or a folder behind a directory handle (`S.folderHandle`, set from `files.folderHandle` in `openFolder()` when `fs === FS_HANDLE`: picker, and drops through `getAsFileSystemHandle()` in `openDropped()`/preboot). The handle goes through IndexedDB with `js/handoff.js` (`Handoff`, no DOM, tested in node, same file as MakerLens Assets): `send()` stores it and flags the tab in `sessionStorage['ml-handoff']`, the other page's `receive()` (called at the end of `init()` → `openHandoff()`) takes it out and DELETES it (stale after 2 min); normal visits never open IndexedDB. If `queryPermission` is not `granted` the start screen shows `#handoff` (one button, because `requestPermission` needs a click). Only offered when `Handoff.ready()`: IndexedDB works and the pair is served side by side (`…/assets/` + `…/events/`, so not on a local copy of one tool). Not available without a handle (`<input webkitdirectory>`, Firefox/Safari). The click itself is not counted: Assets counts the game it opens as `handoff_auto` (a game link sets `sessionStorage['ml-switch']`, `SWITCH_FLAG` in constants.js, removed by the receiving `openFromAddress()`).

### The parser (`js/parser.js`)

`parseEventPage(list, prefix)` is the core function. It walks the flat RPG Maker command array recursively using the `indent` field to determine nesting depth. Returns `{ nodes, edges }`.

- **Dialogue** (code 101 + trailing 401s): collects lines into one node, stores `listStart`/`listEnd` indices into the command list
- **Choices** (102 → 402 branches → 404 end): one choice node, branches recurse one indent deeper
- **Conditions** (111 → 411 else → 412 end): condition node, true/else branches recurse
- **After a branch** the flow goes on: every branch end (or the choice/condition itself, labelled, for an empty branch or a missing Else) gets an edge to the next node after End, so the graph stays one flow
- **Labels** (118) / **Jumps** (119): collected into `labelMap` / `jumpQueue`, resolved as dashed back-edges after the main parse

`describeCondition(params)` reads `S.switches` / `S.variables` / `S.actors` (global `S`) to show human-readable names in condition nodes.

`resolveTextCodes(str)` expands `\N[n]` → actor name and `\V[n]` → variable name (with ID suffix).

### Scenes and the scene player

- `scenes.js`: a **scene** is found by content, never by name: a command list with at least 2 Show Picture (231) and 3 messages (101/105). `findScenes()` feeds the sidebar's "Scenes" section (common events, then map event pages as maps are read); scene events come first in the event picker.
- **Play button** (app.js): the toolbar's `#scene-play` ("Play", next to Load save) shows while there is something to play (`syncPlay()`, also called by `renderSidebar()` as scenes are found): the page on screen (`S.sceneEntry`), or with none (the event list) the game's first scene, so the run goes through all of them (`playTarget()`). It opens the player in auto play, which runs on into the next scenes.
- `scene-script.js` (no DOM, tested in node): `sceneTimeline(list, getCommon)` runs the commands like `Game_Interpreter` and stops at each message. A step = `{ msg, choices, pics, bgm, bgs, fade, sounds, anim, state }`; `anim` holds picture frames split by waits (flipbook animations, Move Picture), sounds carry the frame they start on. Rules: calls (117) inline; loops once; backward jumps once; choices are preselected on the branch that shows the most (lookahead, so "Skip scene?" does not skip) and `sceneChoose()` re-runs from a choice the viewer picks; conditions take the true branch, except a first check of an unknown switch/variable, which tries both answers ahead and then REMEMBERS the value so later checks agree. Control Variables with a script that is a string literal (`'Fire Sword'`) make a text variable, copied between variables and shown by `\V[n]` (translated skill names in choices). The base layer (`sceneBaseLayer()`) is a common event with no choices and at most 2 messages, drawing the body within `SCENE_BASE_GAP` picture numbers below the scene's own. Control Switches/Variables inside the scene are followed (random = minimum). Actor conditions (equipment, name, class, party, state) use the STARTING state (`S.actorStart` / `S.party` from Actors.json / System.json, set in loader.js) plus the scene's own Change Equipment/Name/Party/State, so outfit layers show the default outfit, not all of them; unknown skills are tried both ways like switches. Simple scripts are followed (`sceneScript` / `sceneScriptCondition`): `$gameVariables`/`$gameSwitches` reads and assignments, `$gameScreen.picture(n)`, `showPicture` / `erasePicture` (also the `for` erase loop); a script we cannot read makes the values it assigns unknown, an unreadable condition is true. MZ plugin commands that show a picture by file name (`DisplayPic` with `picname`, erased by `EracePic`: `pluginPicture()` in scenes.js) count as pictures and carry `fit: true`: the player draws them over the whole stage, centred and fitted (`object-fit: contain`), since the plugin's own place is not known. PictureVariableSetting's `P_VARIABLE_VALID`, `P_TARGET_*`, `P_D_FILENAME` are followed; other plugin commands are skipped. Lookahead is capped per timeline (`SCENE_LOOKAHEAD_BUDGET`), then unknown checks take true. A picture shown at x >= `SCENE_POPUP_X` and moved in by >= `SCENE_POPUP_SLIDE` is a popup (a notification badge): the game hides it on its own and the data never says when, so it lasts one message. Choice text with MPP_ChoiceEX rules (`if(cond)` / `en(cond)`) goes through `choiceParts()` (parser.js): the text without the rule, plus a plain-words hint (graph, inspector, player button).
- `skit.js` (no DOM, tested in node): stand-up portraits of the TRP_Skit plugin (+ TRP_SkitExCostume). `skitConfig()` reads the plugin parameters from `js/plugins.js` (nested JSON strings) into `S.skit` at commit (null without both plugins enabled). The scene state keeps a `skit` copy: Plugin Commands (356) `スキット …` / `skit …` show / hide actors (表示, スライドイン, フェードイン, ムーブイン, their out forms, 終了), change expression (表情), pose (ポーズ) and costumes (衣装 オン/オフ, one per type, TRP_SkitExCostume's rules). `scenePicsOf()` adds the layers as pictures numbered from 20000: `busts/<file>/<pose>`, `<pose>_<exp>`, `costume_<name>_<pose>` (costumes by type priority), `origin: 2` (bottom centre) and `skit: true` (x = tenths of the screen width, y = offset below its bottom edge, drawn by `renderPictures()`). Equipment notes `<costume:name>` (Weapons.json slot 0, Armors.json the rest, read async at commit by `skitEquipLoad()`) dress an actor from `S.actorStart` / the scene's Change Equipment, before the commands' costumes. Movements, shakes and fades are skipped; a skit show also counts as a picture in `findScenes()`.
- **LL_StandingPictureMV** (also in `skit.js`): `llConfig()` reads `sPictures` from `js/plugins.js` into `S.ll` at commit; messages' `\F[id]` … `\FFFF[id]` (places 1-4) show those pictures (numbered from 21000, per-place x/y, reverse flips places 2 and 4), `\FH[ON]/[OFF]` hold / drop them, a message with no code shows none; each code counts as a picture in `findScenes()`. **Setting variables** (`sceneVarDefault()` in scene-script.js): a variable the game sets in one place only, to one constant, and tests in 20+ branches (a language choice) takes that value in an unknown check, instead of being tried both ways.
- `loc.js` (no DOM, tested in node): games whose messages hold plugin text keys (`\REM_MAP[key]`, `\REM_DESC[…]`, `\REM_EFF[…]`) keep the text in `loc/Rem<Kind>[_<LANG>].json` (`{ key: { text: [lines] } }`) at the game root. At commit `locLoad(root)` reads one file per kind (English, else no language, else the first) into `S.loc` and `redrawPage()` (app.js) redraws the graph; `locText()` swaps known keys for their text in `resolveTextCodes()` (graph, inspector) and `sceneText()` / `sceneMessage()` (player). Unknown keys stay as they are.
- `media.js`: `Media.reset(root, system)` at commit (loader.js) with the game root (parent of `data/`: `treeRoot()` over FS_HANDLE/FS_ENTRY, or `filesRoot()` over the `<input webkitdirectory>` list). Only the folders on the way to a file are listed; each file is read when first shown, decrypted in memory with System.json's `encryptionKey` (`decryptMVMZ`, same as MakerLens Assets), typed by its bytes (`sniffMime`: some games ship WebP as `.png_`) and served as a blob URL (CSP `media-src blob:`). Screen size: MZ System.json, else an MV resolution plugin in `js/plugins.js` (the last enabled one that sets a size, as in the game), else 816×624 as a guess (`guess: true`; VX / VX Ace's 544×416 too, `screenGuess` from rgss.js, since scripts may resize it): only then may a landscape, screen-shaped picture at 0,0 clearly bigger than it set the size, once per game (`stageFromPicture`, `Media.grown`). A known screen never changes; bigger pictures are clipped.
- `player.js` + `css/player.css`: the dark lightbox (always dark, like a Google Drive video preview). Stage in game pixels scaled to fit; pictures by number order (a sprite sheet named `Name[CxR]`, Olivia_AnimatedPictures, shows its first frame: `pictureFrames()` in media.js, `frame()` crops with `object-fit: none`), message window with face / name box, choices as buttons. Messages type out at 300 WPM (`PLAYER_WPM`, CJK: 2 chars = 1 word); a click while typing shows the whole message; auto play waits `PLAYER_HOLD` (2 s) after typing. Sound: BGM/BGS loop one each; SE/ME run on into the next message like the game, seeking/going back stops them (`stopOneShots`, `soundGen` drops late loads), one ME at a time pauses the BGM until it ends, Stop SE (251) is followed. Keys follow YouTube: k/Space play-pause (auto play), →/l/a click next (A and Enter are not keys of the player: YouTube has neither), ←/j back, Shift+N / Shift+P next / previous scene (Shift+→/← too), f full screen, m mute, ↑/↓ volume, c hide the dialogue (H still works; a stage click shows it again), Esc close. Full screen (`#pl-full`, `toggleFull()`: the Fullscreen API on `#player` plus `screen.orientation.lock('landscape')` where allowed; iPhone, without the API, gets `pseudoFull`) and a phone held sideways (`PLAYER_SIDEWAYS`) set `.pl-ov`: the stage fills the screen, the top bar and controls lie over it and fade out after `PLAYER_IDLE` (3 s) without input (`.pl-idle`, `wake()`). Phones in portrait have no volume slider (mute only). Scenes run on into each other in `findScenes()` order: next on the last message opens the next scene, back on the first opens the previous one at its end, Shift+N/P jump a scene (`toScene()` → `playScene(sc, { cont: true })`, which keeps the music, pictures and auto play); volume and mute in `localStorage['mle-player']`. Opening a scene never changes or exports anything: the tool stays read-only.

### State (`js/app.js` — global `S`)

Key fields:
- `S.maps` — `Map<mapId, {mapId, mapName, events[]}>` (parsed)
- `S.mapInfos` — `{[id]: {name, parentId, order, expanded}}` — drives sidebar tree
- `S.currentPage` — the currently rendered `{list}` page object (never mutated)
- `S.actors / .variables / .switches` — loaded from game data for name resolution

### Read-only by design

The tool never edits or exports game files. In-place dialogue editing and the map download were removed when the project joined the MakerLens brand, whose rules forbid editing or repackaging games (see MakerLens `docs/ROADMAP.md`, "Do not do"). Nodes cannot be dragged either (`autoungrabify`), so there is no undo/redo.

### Sidebar search

`#sb-search-input` at the top of the sidebar (`/` focuses it, Esc clears, Enter opens the first result). `searchAll(query)` in `search.js` (no DOM, tested in node) matches scenes (`findScenes()`) and events (common events, then map events of the maps read so far) by name or map name: every word must appear, case and accents ignored. While `S.search` has words, `renderSearchResults()` (sidebar.js) replaces the scenes, tree and common events; results grow as the background reading goes on.

### Sidebar tree

`renderMapTree()` builds a recursive DOM tree from `S.mapInfos`, using the `parentId` hierarchy from MapInfos.json. Folders use `.sb-folder` + `.sb-children`; the collapsed state is toggled via `.collapsed` class (CSS adjacent sibling selector hides children). Default expanded state mirrors the `expanded` flag from MapInfos.json.

### Cytoscape integration

- `fitGraph()` fits the page but caps the zoom at `FIT_MAX_ZOOM` (1.2) so a small page stays life size; the Fit button uses it. `#cy` has `min-width: 0` so it shrinks when the inspector opens, and `watchGraphSize()` (a `ResizeObserver`) calls `cy.resize()` and re-centres a tapped node that ends up near an edge.
- Phones (≤ 600px): the sidebar is a drawer (`setSidebar()` / `isPhone()` in loader.js, backdrop `#sb-scrim`) closed after a game opens and after a pick; the inspector is a bottom sheet shown only while a node is selected.

- Big pages (`layoutPlan()` in constants.js: 120+ nodes) show a "Laying out N nodes…" notice (`#layout-notice`) and wait one frame before the synchronous dagre layout so the notice can paint; 400+ nodes also use dagre's `longest-path` ranker. `renderSeq`/`cancelRender()` drop a pending render when the user moves on.
- `initCy()` creates the instance once; subsequent renders call `cy.elements().remove()` then `cy.add(elements)` and re-run the dagre layout
- `cyStyle()` is called on every render and theme change; it returns the full style array including per-node-type `:selected` rules that produce a colored neon underlay glow
- Node `glowColor` is stored as element data so the underlay color matches each node type
- `VISIBLE_CODES` (constants.js) is a Set of the five parseable command codes; used to quickly detect empty events without full parsing

## MakerLens look (redesign layer)

`js/lens-gate.js` (sync in `<head>` of `index.html` and `faq.html`, before the CSS) sets `data-lens` on `<html>` everywhere except `kokoroou.github.io`; every rule of the new look sits under `:root[data-lens]` (`scripts/check-site.mjs` checks the gate, one `<h1>` per page, and that the file loads first). `js/lens-gate.js` and `css/lens.css` are **verbatim copies** from `rpgmaker-assets-viewer` (like `tokens.css`: edit them there, copy here; compare with `cmp`). `css/lens-events.css` is Events' own part: node colours (`--c-*`, read by `graph.js` when the gate is set), sidebar/search, toolbar, page tabs, picker, inspector, player, phone sizes, and `body.static` (faq.html header, boxed questions, how-to, footer; `js/faq.js` is its theme button). Rules: text >= 12px, touch targets 44px on phones with 8px between, extra markup uses `lens-only` / `lens-sr`. On phones `fitGraph()` never zooms below `READ_MIN_ZOOM` (`graphZoom()` in constants.js, tested): the page pans instead of shrinking.

## FAQ header and footer

`faq.html` uses the family's header and footer (the same as the MakerLens home, Privacy and Legal pages): `.top` / `.foot`, styled by `css/family-chrome.css`, a verbatim copy of Assets' file (edit it there; it mirrors `Kokoroou/makerlens` `site/css/landing.css`). No Assets | Events switch there; the theme button is `#theme-toggle` (`js/faq.js`).

## Conventions

- **Brand: MakerLens Events.** Same family as MakerLens Assets (https://makerlens.kokoroou.com/assets/): the magnifier mark, the green `--a` action colour and the "Maker**Lens** + suffix" wordmark. Do not reintroduce the LoreInsight name in the UI.
- **No third-party hosts.** Libraries live in `vendor/` (see `vendor/README.md`); the CSP in `index.html` allows `'self'` only (plus the GoatCounter pixel in `img-src`, and in `connect-src` the feedback inbox and `https://*.workers.dev` for game links), so no inline scripts or `onclick=` attributes (put code in `js/`).
- **No game names anywhere in the project.** Not in code, tests, docs, comments, fixtures, commit messages, PR titles or bodies, issues or release notes: no game title, product code (RJ…), character, map or event name, and no path to a game on the developer's disk. When a bug was found in a real game, describe it by engine, plugin and behaviour ("two enabled plugins set the screen size; the last one wins") and build the test from synthetic data. The same goes for text copied from a game or from a screenshot. Check commit messages and the PR body before pushing, since they stay in the history.
- **Analytics never include game data.** `js/analytics.js` sends one GoatCounter page view (path, referrer, the traffic-source params in `SOURCE_PARAMS`) only on `makerlens.kokoroou.com`, and nothing with Do Not Track / GPC. Besides it, `countEvent()` sends the fixed names in `EVENTS`, **all built from one code table** in `analytics.js` (`CODES`/`USES`, `eventName()`: a verbatim copy of MakerLens Assets' block, compared by `tests/analytics.test.mjs`; this tool's features in `FEATURES` above it), sent only through `trackOpen(loadWay, loadEngine, status, kind)` or `trackUse(use, status, error)` in constants.js, never with a name written by hand: `<use>[-<step>][-<status>[-<error>]]`, one name per action at its end, every time it happens (up to 30 per name and page load). Use: an open way (the `way` argument of `runLoad()` / `loadFolder()` / `openFolder()` / `openRemote()`: `dir_pick` (Select Game Folder: picker or `<input webkitdirectory>`), `dir_drop`, `archive_pick`, `archive_drop`, `files_pick` (data files), `files_drop` (files dropped without a folder), `link_enter`, `handoff_auto` (from MakerLens Assets, folder or link)); a feature (`graph_view` in `selectPage()`, `scene_play` in `openScene()`, `save_load`, `search_run`: typing stopped 1.5 s on a new query, compared locally only); `feedback_show` / `feedback_skip` / `feedback_send` (`fbEvent()` in feedback.js; no engine, never the rating or text); `page` (`fail-script`, a script error of this page, never its message). Step: for an open, `open` before the engine is known, else `loadEngine` through `engineCode()` (same function as MakerLens Assets: `mv`, `mz`, `mvmz`, `xp`, `vx`, `vxace`, `rgss`, `2000`, `2003`, `2k`, `other`; `rgss` = XP, VX or VX Ace not told apart, used by Assets' `layoutEngine()` for a `Graphics/` folder alone, never by this tool's loader, which always knows the engine of the data it reads; 2000 vs 2003 from `rm2kEdition()` in `js/xyz.js`, which reads only RPG_RT.ldb's top-level chunk ids); for a feature or `page` the engine of the game on screen (`gameEngine`, `open` = none yet); the feedback card has no step. A feature has no status (`graph_view-mv`: its verb says it). Status of an open: `ok` at commit, `cancel` (also the folder dialog closed), `fail` with the kind from `failLoad(message, kind, err)`: `nomedia` for `notGameMessage()`, else `Report.kind(err)` of `js/report.js` — `permission`, `read`, `memory`, `network`, `format`, `unknown` (`''` = already counted, nothing sent). Codes use only `a-z0-9_`, none contains `ok`/`fail`/`cancel`, none is used at two positions (tested). Never send a name whose count adds up from others (no separate way, engine, outcome or switch name). Each name goes out with the page code first (`ev-dir_pick-mz-ok`; MakerLens Assets sends `as-…`), set once as `PAGE` in `analytics.js`: never pass the prefix to `track()`. A new name must be a fixed string about a way, an outcome or a feature, never built from game data or what was typed; `tests/analytics.test.mjs` fails if the app sends a name by hand or a code is not in the table. Never send file, map or event names, dialogue, search words or other game data. `privacy.html` (in Assets) states principles only; update it only if a new kind of data is sent.
- **Error box, on the device only.** When an open fails, `failLoad()` hands `Loader.fail(message, details)` (loadui.js) the text of `Report.text()` (`js/report.js`, a verbatim copy of MakerLens Assets' file, no DOM, `tests/report.test.mjs`): tool, browser, way, engine, step, error kind and message (the picked name replaced by `[folder]`: the box points to public issues), under "Details for a bug report" (`#loader-report`, lens-only) with Copy details and links to Issues and Discussions. It may name the user's folder, so it is never sent: not to the counter (only the kind), not in a prefilled issue URL. `.github/ISSUE_TEMPLATE/feedback.yml` has a field to paste it.
- **Feedback never includes game data.** `js/feedback.js` is the same card as MakerLens Assets' (asked once from the 2nd loaded game and only after two uses of a main feature on it, `noteUse()`: a page's graph shown in `selectPage()`, the scene player closed in `Player.close()`; step 1 a one-tap Yes/No kept in the tab and never sent, step 2 the stars plus an optional comment whose question follows that answer (`FB_ASKS`), the comment folded into the star's entry by the signed `ref`; Bug/Idea form in About), posting to `https://feedback.kokoroou.workers.dev/api/submit` as project `makerlens-events` only when the user taps a star or presses Send. It may send only `project`, `kind`, `rating`, `comment`, `lang`, `ref` and `meta.opens` (bucket) / `meta.browser` (bug reports, removable); `fbBody()` builds exactly that and `tests/feedback.test.mjs` checks it. Off with Do Not Track / GPC and off the public host (`?feedback` forces it for testing). State lives in `localStorage['mle-feedback']` (own key; Assets uses `feedback`), never sent. The project (origins, `meta` fields) lives in the inbox's D1, managed with `PUT /api/projects/makerlens-events` (see the feedbacks README); a new field must be added there too. `privacy.html#feedback` (in Assets) states principles only; update it only if the kind of data changes. `css/feedback.css` mirrors Assets' `css/feedback.css`.
- **No framework, no build.** All JS is plain ES5-compatible (no `import`/`export`). Scripts are loaded in order: `theme-init.js` (head) → vendor libs → `constants.js` → `parser.js` → … → `app.js`. `parser.js` accesses the global `S` object from `app.js` directly.
- **`S`** is the single global state object. EL is the DOM ref cache populated at `DOMContentLoaded`.
- **One look with MakerLens Assets.** `css/tokens.css` is a verbatim copy of Assets' `css/tokens.css` (the family's shared design system: slate palette, `--a` green, `--r*`, `--font`, `--hh` 56px header, `--sw` sidebar). Never edit it here: change it in `rpgmaker-assets-viewer` and copy it over; the makerlens build (`scripts/check-site.mjs`) fails if the two differ. Events-only tokens (`--dw`, node colours `--c-*`) live in `css/events-tokens.css`. Components reuse Assets' class names and sizes (`.btn-primary/.btn-ghost/.btn-icon` 36px, 44px under 600px, `.logo-mark`, `#setup`/`#drop-zone`, toolbar 52px, `.about-*`, `.note-row`) and the same Lucide-style SVG sprite (`<symbol id="i-…">` in `index.html`, `icon()` in `detail.js`); no emoji icons.
- **Theme** follows the OS (`prefers-color-scheme`) unless the toggle stored `'light'`/`'dark'` in `localStorage['theme']` (the same rule and key as Assets and the landing page, so the choice is shared across the family; the older `mle-theme` is still read, then dropped on the next toggle). `graph.js` reads the Cytoscape colours and font from the tokens (`token('--bd2')`) and restyles on toggle and on OS theme change.
- RPG Maker MV and MZ differ in where the speaker name lives: MZ puts it in `cmd.parameters[4]`; MV doesn't have it inline. The parser handles this with `|| ''`.

- **Page titles** follow the family format `{Topic} — {Qualifier} | MakerLens` (about 60 chars, `og:title`/`twitter:title` identical): see the Page titles section of `Kokoroou/makerlens` CLAUDE.md.

## Releases

`.github/workflows/release.yml` (release-please, via agent-toolkit's shared `release.yml@v0`, same as rpgmaker-web-toolkit) keeps a `chore(main): release X.Y.Z` PR up to date from the Conventional Commits on `main` (`feat:` → minor, `fix:` → patch, `feat!:` → major; `docs:` `ci:` `chore:` `refactor:` `test:` alone make no release). Merging it tags `vX.Y.Z` and creates the GitHub Release; nothing is attached (the site is deployed by makerlens' `deploy.yml`). The first release is `v1.0.0` (`initial-version`). So squash-merge PRs with a Conventional Commit title, and never edit `CHANGELOG.md` or `version.txt` by hand.
