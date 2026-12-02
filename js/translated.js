/* ── Machine-translated games ─────────────────────────────
   What a translation tool leaves behind, worked out from all the common events (no DOM,
   tested in node):
   - speaker names still in kana (the MZ name field, an actor's name) while the messages
     are in English: shown in romaji, but only when the translated text itself uses that
     very word, so nothing is guessed;
   - lines cut at a fixed column by the tool, mid-sentence: joined again, so the
     player's window wraps the text. */
const TR_JAPANESE = /[ぁ-ゖァ-ヺ一-鿿々]/;
const TR_NAME_MIN_USES = 3;     // the romaji word in the translated messages
const TR_WRAP_MIN_LONE = 20;    // lines that are only punctuation, cut off by the tool
const TR_WRAP_MIN_MID = 0.15;   // share of line breaks inside a sentence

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

// Per game (S.commonEvents): the capitalised words of the translated messages, and
// whether a tool cut its lines.
const TR_CACHE = new WeakMap();
function translatedInfo() {
  const commons = typeof S !== 'undefined' && S.commonEvents;
  if (!commons) return null;
  let info = TR_CACHE.get(commons);
  if (info) return info;
  const words = new Map();
  let pairs = 0, mid = 0, lone = 0;
  for (const ev of commons) {
    const list = (ev && ev.list) || [];
    let prev = null;
    for (const cmd of list) {
      if (cmd.code !== 401) { prev = null; continue; }
      const line = String(cmd.parameters[0] ?? '');
      if (TR_JAPANESE.test(line)) { prev = null; continue; }
      for (const w of line.match(/\b[A-Z][a-z]+/g) || []) words.set(w, (words.get(w) || 0) + 1);
      if (prev !== null && line.trim()) {
        pairs++;
        if (trLonePunct(line)) lone++;
        else if (/^\s*[a-z]/.test(line) && !trEndsSentence(prev)) mid++;
      }
      prev = line;
    }
  }
  info = { words, wraps: lone >= TR_WRAP_MIN_LONE && mid >= pairs * TR_WRAP_MIN_MID };
  TR_CACHE.set(commons, info);
  return info;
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
// speaker header (keepFirst), and where the next line starts the way the tool leaves the
// author's own break: with a space or after a sentence end, and not in lower case.
function translatedJoin(lines, keepFirst) {
  let out = '', last = '', joined = false;
  lines.forEach((line, i) => {
    const t = String(line).replace(/^[ \t]+/, '');
    if (!t) return;
    if (!out) { out = String(line); last = out; return; }
    const bare = t.replace(/^(?:\\[Cc]\[\d+\])+/, '');
    let sep;
    if (i === 1 && keepFirst) sep = '\n';
    else if (/\\[A-Za-z]+\[\d*$/.test(out) || trLonePunct(t) || /^-[a-z]/.test(bare)) sep = '';
    else if (/^[a-z]/.test(bare)) sep = ' ';
    else sep = /^[ \t]/.test(line) || trEndsSentence(last) ? '\n' : ' ';
    if (sep !== '\n') { joined = true; out = out.replace(/[ \t]+$/, ''); }
    out += sep + t;
    last = t;
  });
  return { text: out, joined };
}
