/* ── Machine-translated games ─────────────────────────────
   What a translation tool leaves behind, worked out from all the common events (no DOM,
   tested in node):
   - speaker names still in kana (the MZ name field, an actor's name) while the messages
     are in English: shown in romaji, but only when the translated text itself uses that
     very word, so nothing is guessed;
   - lines cut at a fixed column by the tool, mid-sentence: joined again, so the
     player's window wraps the text. Two kinds of tool: one cuts anywhere and leaves
     lines that are only punctuation (TR_WRAP_*), one wraps whole words at its column
     (TR_COL_*): almost no line is longer, and at most breaks the next word would not
     have fitted. */
const TR_JAPANESE = /[ぁ-ゖァ-ヺ一-鿿々]/;
const TR_NAME_MIN_USES = 3;     // the romaji word in the translated messages
const TR_WRAP_MIN_LONE = 20;    // lines that are only punctuation, cut off by the tool
const TR_WRAP_MIN_MID = 0.15;   // share of line breaks inside a sentence
const TR_COL_MIN_BREAKS = 40;   // line breaks needed to see a word wrap column
const TR_COL_OVER = 0.01;       // share of lines allowed beyond the column
const TR_COL_MIN = 30;          // a narrower "column" is a list or a verse, not a window
const TR_COL_MIN_MID = 0.4;     // share of line breaks inside a sentence
const TR_COL_MIN_FORCED = 0.6;  // share of breaks where the next word did not fit
const TR_COL_MAX_LONE = 0.02;   // more punctuation cut off: that is the other kind of tool

const TR_KANA = (() => {
  const rows = 'あa いi うu えe おo かka きki くku けke こko がga ぎgi ぐgu げge ごgo さsa しshi すsu せse そso ざza じji ずzu ぜze ぞzo たta ちchi つtsu てte とto だda ぢji づzu でde どdo なna にni ぬnu ねne のno はha ひhi ふfu へhe ほho ばba びbi ぶbu べbe ぼbo ぱpa ぴpi ぷpu ぺpe ぽpo まma みmi むmu めme もmo やya ゆyu よyo らra りri るru れre ろro わwa をo んn ゔvu ぁa ぃi ぅu ぇe ぉo ゃya ゅyu ょyo';
  const out = {};
  for (const p of rows.split(' ')) out[p[0]] = p.slice(1);
  return out;
})();

// Hepburn romaji of a kana word (katakana or hiragana), '' when it holds anything else.
function kanaRomaji(word) {
  const h = String(word).replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  let out = '', double = false;
  for (let i = 0; i < h.length; i++) {
    const ch = h[i], next = h[i + 1] || '';
    if (ch === 'ー') continue;
    if (ch === 'っ') { double = true; continue; }
    let r = TR_KANA[ch];
    if (!r) return '';
    if (/[ゃゅょ]/.test(next) && /i$/.test(r) && r.length > 1) {          // きゃ kya, しゃ sha
      r = r.slice(0, -1) + (/^(sh|ch|j)/.test(r) ? TR_KANA[next].slice(1) : TR_KANA[next]);
      i++;
    } else if (/[ぁぃぅぇぉ]/.test(next) && r.length > 1) {                 // ふぁ fa, てぃ ti
      r = r.slice(0, -1) + TR_KANA[next];
      i++;
    } else if (ch === 'う' && /[ぁぃぇぉ]/.test(next)) {                    // うぃ wi
      r = 'w' + TR_KANA[next];
      i++;
    }
    if (double) { out += r[0]; double = false; }
    out += r;
  }
  return out;
}

// A line as wide as it reads: control codes dropped, \N[n] as the actor's name.
function trVisible(line) {
  return String(line)
    .replace(/\\[Nn]\[(\d+)\]/g, (_, n) => (typeof S !== 'undefined' && S.actors && S.actors[+n]) || 'Name')
    .replace(/\\[A-Za-z]+(?:\[[^\]]*\]|<[^>]*>)?/g, '')
    .replace(/\\[.|!<>^{}$#]/g, '')
    .trim();
}

// Did the first word of `next` not fit on `line` within the column?
function trForced(line, next, column) {
  return trVisible(line).length + 1 + trVisible(next).split(/\s+/)[0].length > column;
}

// The column a tool wrapped whole words at, or 0. lengths: of all lines; breaks:
// [line, next line] of every break inside a message.
function trColumn(lengths, breaks) {
  if (breaks.length < TR_COL_MIN_BREAKS) return 0;
  const sorted = lengths.slice().sort((a, b) => a - b);
  const column = sorted[Math.ceil(sorted.length * (1 - TR_COL_OVER)) - 1];
  if (column < TR_COL_MIN) return 0;
  let mid = 0, forced = 0;
  for (const [line, next] of breaks) {
    if (/^[a-z]/.test(trVisible(next)) && !trEndsSentence(line)) mid++;
    if (trForced(line, next, column)) forced++;
  }
  return mid >= breaks.length * TR_COL_MIN_MID && forced >= breaks.length * TR_COL_MIN_FORCED ? column : 0;
}

// Per game (S.commonEvents): the capitalised words of the translated messages, whether
// a tool cut its lines, and the column of a word-wrapping one.
const TR_CACHE = new WeakMap();
function translatedInfo() {
  const commons = typeof S !== 'undefined' && S.commonEvents;
  if (!commons) return null;
  const codes = !!S.newlineCode;   // known a little after the game opens (loader.js)
  let info = TR_CACHE.get(commons);
  if (info && info.codes === codes) return info;
  const words = new Map(), column = trLines();
  let pairs = 0, mid = 0, lone = 0;
  for (const ev of commons) {
    const list = (ev && ev.list) || [];
    let prev = null;
    for (const cmd of list) {
      if (cmd.code !== 401) { prev = null; column.end(); continue; }
      const line = String(cmd.parameters[0] ?? '');
      // One command may hold several lines (line breaks inside its text): the column is
      // read from each of them.
      for (const l of (typeof newlineCodes === 'function' ? newlineCodes(line) : line).split('\n')) column.add(l);
      if (TR_JAPANESE.test(line)) { prev = null; continue; }
      for (const w of line.match(/\b[A-Z][a-z]+/g) || []) words.set(w, (words.get(w) || 0) + 1);
      if (prev !== null && line.trim()) {
        pairs++;
        if (trLonePunct(line)) lone++;
        else if (/^\s*[a-z]/.test(line) && !trEndsSentence(prev)) mid++;
      }
      prev = line;
    }
    column.end();
  }
  const cuts = lone >= TR_WRAP_MIN_LONE && mid >= pairs * TR_WRAP_MIN_MID;
  const wrapped = column.column();
  info = { codes, words, column: wrapped, wraps: cuts || wrapped > 0 };
  TR_CACHE.set(commons, info);
  return info;
}

// Collects the translated lines for the word wrap column: add() each line of a message,
// end() after its last.
function trLines() {
  const lengths = [], breaks = [];
  let prev = '', lone = 0;
  return {
    end() { prev = ''; },
    add(line) {
      const width = TR_JAPANESE.test(line) ? 0 : trVisible(line).length;
      if (width) lengths.push(width);
      if (width && prev) {
        breaks.push([prev, line]);
        if (trLonePunct(line)) lone++;
      }
      prev = width ? line : '';
    },
    // A word wrapper's lines may open with an ellipsis, which looks like a cut now and
    // then; many such lines are the other kind of tool.
    column() { return lone < breaks.length * TR_COL_MAX_LONE ? trColumn(lengths, breaks) : 0; },
  };
}

// A kana name in a translated game → its romaji, when the messages use that word.
// Only runs standing on their own (not next to other Japanese text) are replaced, so
// text codes around them stay and a Japanese phrase is left as it is.
function translatedName(str) {
  const s = String(str == null ? '' : str);
  if (!/[ぁ-ゖァ-ヺ]/.test(s)) return s;
  const info = translatedInfo();
  if (!info) return s;
  return s.replace(/[ぁ-ゖァ-ヺー一-鿿々]+/g, run => {
    const r = kanaRomaji(run);
    if (r.length < 3) return run;
    const forms = [r, r.replace(/ou/g, 'o').replace(/uu/g, 'u')];
    for (const f of forms) {
      const word = f[0].toUpperCase() + f.slice(1);
      if ((info.words.get(word) || 0) >= TR_NAME_MIN_USES) return word;
    }
    return run;
  });
}

function trEndsSentence(line) { return /[.!?…。！？」』】)）~～♥♡★☆"”'’:：][ \t]*$/.test(line); }
// A whole line, or its start, that is punctuation: the end of the line above.
function trLonePunct(line) { return /^\s*(?:[.…!?,♡♥'"”’)\]]+\s*$|[,.!?\]](?=\s|[.…!?,]|$))/.test(line); }

// Does a tool cut this game's lines at a fixed column?
function translatedWraps() { const i = translatedInfo(); return !!i && i.wraps; }

// The lines of a message of such a game → { text, joined }. A break is kept after a
// speaker header (keepFirst), and where it is the author's own: with a word wrap column,
// where a sentence ended before a capital, or where the next word would have fitted
// (unless it goes on mid-sentence in lower case); else where the next line starts the
// way the tool leaves it, with a space or after a sentence end, and not in lower case.
function translatedJoin(lines, keepFirst) {
  const info = translatedInfo(), column = info ? info.column : 0;
  let out = '', last = '', joined = false;
  lines.forEach((line, i) => {
    const t = String(line).replace(/^[ \t]+/, '');
    if (!t) return;
    if (!out) { out = String(line); last = out; return; }
    const bare = t.replace(/^(?:\\[Cc]\[\d+\])+/, '');
    const lower = /^[a-z]/.test(bare), ends = trEndsSentence(last);
    let sep;
    if (i === 1 && keepFirst) sep = '\n';
    else if (/\\[A-Za-z]+\[\d*$/.test(out) || (!column && trLonePunct(t)) || /^-[a-z]/.test(bare)) sep = '';
    else if (column) sep = (lower && !ends) || (trForced(last, t, column) && (lower || !ends)) ? ' ' : '\n';
    else if (lower) sep = ' ';
    else sep = /^[ \t]/.test(line) || ends ? '\n' : ' ';
    if (sep !== '\n') { joined = true; out = out.replace(/[ \t]+$/, ''); }
    out += sep + t;
    last = t;
  });
  return { text: out, joined };
}
