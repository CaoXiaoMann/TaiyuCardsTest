/* 泰语拼读规则引擎（JS 移植）
   忠实移植自本地 Python 引擎：
     ~/workspace/thailand/studythai-clone/engine/tone_engine.py（切音节 + 声调规则）
     ~/workspace/thailand/studythai-clone/engine/build_v2.py（音节成分分析 analyze_slice / vowel_form / split_roman_parts）
   逻辑、常量表、候选生成顺序与打分口径与 Python 版一致，不新发明算法。
   对外入口：
     THAI_ENGINE.computeBreakdown(thai, roman) -> 与库内 w.b 同构的音节数组，或 null（算不出/不合理时）
       roman 可省略（中→泰查询没有泰文罗马音时走无罗马音结构推算）。
     THAI_ENGINE.syllabifyThai(thai, roman) -> 内部结构（调试/校验用）
   浏览器里挂 window.THAI_ENGINE；Node 里挂 module.exports（校验脚本用）。 */
(function (global) {
  "use strict";

  /* ---------------- 常量（与 tone_engine.py 逐一对应） ---------------- */
  function charSet(str) { var s = new Set(); for (var i = 0; i < str.length; i++) s.add(str[i]); return s; }
  var CONSONANTS = charSet("กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ");
  var PRE_VOWELS = charSet("เแโใไ");
  var TONE_MARKS = charSet("่้๊๋");
  var VOWEL_ZONE = charSet("ะัิีึืุู็าํำๅ");
  var KARAN = "์";
  var MAI_YAMOK = "ๆ";
  var HIGH_CLASS = charSet("ขฃฉฐถผฝศษสห");
  var MID_CLASS = charSet("กจฎฏดตบปอ");
  var SONORANT_FINALS = charSet("งนณมยรลญวฬ");
  var STOP_FINAL_CLASS = {};
  "กขคฆ".split("").forEach(function (c) { STOP_FINAL_CLASS[c] = "k"; });
  "จชซฎฏดตถทธฑฒศษสฐ".split("").forEach(function (c) { STOP_FINAL_CLASS[c] = "t"; });
  "บปพฟภ".split("").forEach(function (c) { STOP_FINAL_CLASS[c] = "p"; });
  var FINAL_SOUND = {
    "ก": "k", "ข": "k", "ค": "k", "ฆ": "k",
    "จ": "t", "ช": "t", "ซ": "t", "ฎ": "t", "ฏ": "t", "ด": "t",
    "ต": "t", "ถ": "t", "ท": "t", "ธ": "t", "ฑ": "t", "ฒ": "t",
    "ฐ": "t", "ศ": "t", "ษ": "t", "ส": "t",
    "บ": "p", "ป": "p", "พ": "p", "ฟ": "p", "ภ": "p",
    "ง": "ng", "น": "n", "ณ": "n", "ญ": "n", "ร": "n", "ล": "n", "ฬ": "n",
    "ม": "m", "ย": "y", "ว": "w"
  };
  var TRUE_CLUSTERS = charSet(""); /* 占位，下面按词组填 */
  TRUE_CLUSTERS = new Set([
    "กร", "กล", "กว", "ขร", "ขล", "ขว", "คร", "คล", "คว", "ตร", "ปร",
    "ปล", "ผล", "พร", "พล", "ทร", "ศร", "สร",
    "จร", "ซร", "บร", "บล", "ดร",
    "ฟร", "ฟล", "สป", "สต", "สก"
  ]);
  var H_NAM_SECOND = charSet("งญณนมยรลวฬ");
  /* ทร 读 /s/（ซ）的封闭词表（《基础泰语》第十三课 / 泰方歌诀，无字形规则）：
     命中（整词或首音节复合，D6）时 ทร 音节按单声母 /s/ 读；表外 ทร 走真丛 /tr/ 或拆音节（ทรมาน 型）。 */
  var TR_S_WORDS = new Set([
    "ทรวด", "ทรง", "ทราบ", "ทราม", "ทราย", "ทรุด", "โทรม", "ทรวง",
    "ไทร", "ทรัพย์", "แทรก", "เทริด", "เทรา", "นนทรี", "พุทรา", "มัทรี",
    "อินทรี", "อินทรีย์", "ฉะเชิงเทรา", "โทมนัสย์"
  ]);
  /* D6（2026-12-09）：ทร→ซ 命中从「整词相等」放宽为「首音节命中」——表内词的复合词
     （ทรงจำ / ทรงผม / ทรัพย์สิน / ทรายขาว 等）首音节同形即按 /s/ 处理，不再要求整词相等。
     前缀集 = 表内词中 ทร 音节居词首者（含前置元音形 แทรก / ไทร / โทรม / เทรา） */
  var TR_S_PREFIXES = [];
  TR_S_WORDS.forEach(function (w) { if (/^[เแโใไ]?ทร/.test(w)) TR_S_PREFIXES.push(w); });
  function trSRead(word, info) {
    if (!word) return false;
    if (TR_S_WORDS.has(word)) return true;
    if (info && info.start != null && info.end != null && TR_S_WORDS.has(word.slice(info.start, info.end))) return true;
    /* โทรมา 型是 โทร+มา（thoo-maa），不是 โทรม（soom）的复合词，
       前缀命中须排除（2026-12-10 罗马音轮实证） */
    if (word.indexOf("โทรมา") === 0) return false;
    if (info && info.start != null) {
      if (info.start >= 2 && word.slice(info.start - 2, info.start + 3) === "อินทร") return true;
      if (info.start >= 3 && word.slice(info.start - 3, info.start + 3) === "นินทรี") return true;
      if (word.indexOf("จุลินทรี") >= 0 && word.slice(info.start).indexOf("ทรี") === 0) return true;
      if (word.slice(info.start).indexOf("ทรัพย") === 0) return true;
    }
    if (info && info.start === 0) {
      for (var i = 0; i < TR_S_PREFIXES.length; i++) if (word.indexOf(TR_S_PREFIXES[i]) === 0) return true;
    }
    return false;
  }
  /* ฤ 位置读法的词级例外：前接 ค น พ ม ห 本读 รึ（ʉ），此三词读 ริ（i） */
  var RUE_RI_EXCEPT = new Set(["มฤจฉา", "หฤษฎ์", "หฤษฎี"]);
  /* ฤ 的元音读法（S6 位置规则；2026-12-09 裁定修订，覆盖 2026-12-08 文字版）：
     prev = ฤ 前一字母（词首为 ""）。ค น ม พ 后读 รึ（短 ʉ）——教材、DLTV 官方讲义、
     泰文维基与词库数据（พฤ 读 phrú）四方一致，文字版的 รี（长）就此废止；
     ก ด ท บ ศ ส 后读 i（ริ，定稿 §七集合）；词首默认 ʉ（รึ）；
     ฤกษ์ 读 เริก（əə 长 + ก 尾，全泰仅此一词）；ฤทธิ์ 读 i。
     长度与音质一致：rueVowel 给 ʉʉ 仅剩 ฤๅ（带 ๅ 写出长），rueIsLong 同口径。 */
  function rueVowel(prev, word) {
    if (word === "ฤกษ์") return "əə";
    if (prev) {
      if (RUE_RI_EXCEPT.has(word)) return "i";
      if ("คนมพ".indexOf(prev) >= 0) return "ʉ";
      if ("กดทบศส".indexOf(prev) >= 0) return "i";
      return "ʉ";
    }
    if (word === "ฤทธิ์") return "i";
    return "ʉ";
  }
  /* ฤ 是否按长音处理：带 ๅ（ฤๅ）恒长；余者皆短（2026-12-09 裁定：ค น ม พ 后改短） */
  function rueIsLong(prev, word, hasAa) {
    if (hasAa) return true;
    return false;
  }
  var ONSETS = {
    "ก": ["g", "k"], "ข": ["k"], "ค": ["k"], "ฃ": ["k"], "ฅ": ["k"],
    "ฆ": ["k"], "ง": ["ng"], "จ": ["j"], "ฉ": ["ch"], "ช": ["ch"],
    "ฌ": ["ch"], "ซ": ["s"], "ศ": ["s"], "ษ": ["s"], "ส": ["s"],
    "ญ": ["y"], "ย": ["y"], "ฎ": ["d"], "ด": ["d"], "ฏ": ["dt", "t"],
    "ต": ["dt", "t"], "ฐ": ["t"], "ถ": ["t"], "ท": ["t"], "ธ": ["t"],
    "ฑ": ["t"], "ฒ": ["t"], "ณ": ["n"], "น": ["n"], "บ": ["b"],
    "ป": ["bp", "p"], "ผ": ["p"], "พ": ["p"], "ภ": ["p"], "ฝ": ["f"],
    "ฟ": ["f"], "ม": ["m"], "ร": ["r"], "ล": ["l"], "ฬ": ["l"],
    "ว": ["w"], "ห": ["h"], "ฮ": ["h"], "อ": [], "ฤ": ["r", "ri"]
  };
  var TONE_ZH = { mid: "平调", low: "低调", falling: "降调", high: "高调", rising: "升调" };
  var TONE_NO = { mid: 1, low: 2, falling: 3, high: 4, rising: 5 };
  var CLASS_CN = { A: "高辅音", B: "中辅音", C: "低辅音" };
  /* build_v2.FINAL_GROUP：尾音分组（แม่มาตรา）与尾音音值 */
  var FINAL_GROUP = {};
  "กขคฆ".split("").forEach(function (c) { FINAL_GROUP[c] = ["แม่กก", "-k"]; });
  "ดตทธถฐฎฏจชซศษสฑฒ".split("").forEach(function (c) { FINAL_GROUP[c] = ["แม่กด", "-t"]; });
  "บปพฟภ".split("").forEach(function (c) { FINAL_GROUP[c] = ["แม่กบ", "-p"]; });
  FINAL_GROUP["ง"] = ["แม่กง", "-ng"];
  "นณรลญฬ".split("").forEach(function (c) { FINAL_GROUP[c] = ["แม่กน", "-n"]; });
  FINAL_GROUP["ม"] = ["แม่กม", "-m"];
  FINAL_GROUP["ย"] = ["แม่เกย", "-y"];
  FINAL_GROUP["ว"] = ["แม่เกอว", "-w"];
  var STOP_GROUPS = { "แม่กก": 1, "แม่กด": 1, "แม่กบ": 1 };
  var VOWEL_LETTERS = charSet("aeiouɛɔəʉ");

  function finalSoundLetter(fin) {
    if (fin in FINAL_GROUP) return FINAL_GROUP[fin][1].replace(/^-/, "");
    return FINAL_SOUND[fin] || null;
  }

  /* ---------------- 罗马音 helpers ---------------- */
  var COMBINING_TONE = { "̀": "low", "́": "high", "̂": "falling", "̌": "rising" };
  /* 连字符全量归一（2026-12-15 Gemini diff 交叉验证合入）：U+2010–U+2015 /
     U+2212 / U+FE63 / U+FF0D 与半角 - 等价。泰文词面、罗马音、切分入口统一，
     免 ไป‑กลับ 型词面含 Unicode 连字符被判非泰文、罗马音切段失败 */
  var HYPHEN_RE = /[\u2010-\u2015\u2212\uFE63\uFF0D]/g;
  function normalizeHyphens(str) {
    return String(str || "").replace(HYPHEN_RE, "-");
  }
  function splitRoman(roman) {
    /* 省略号是词条占位符（ยัง...ไม่.../ทีละ... 型），与空格/连字符同为分隔符，
       不进音节罗马音段（2026-12-11 复核表 #285/#568） */
    return normalizeHyphens(roman).trim().split(/(?:\.\.\.|…|[\s\-])+/).filter(function (p) { return !!p; });
  }
  function romanTone(syll) {
    var nfd = String(syll).normalize("NFD");
    for (var i = 0; i < nfd.length; i++) {
      if (COMBINING_TONE[nfd[i]]) return COMBINING_TONE[nfd[i]];
    }
    return "mid";
  }
  function plainRoman(r) {
    return String(r).normalize("NFD").replace(/\p{Mn}/gu, "");
  }
  function romanOnset(syll) {
    var plain = plainRoman(syll);
    var m = /^[bcdfghjklmnpqrstvwyz]+/.exec(plain);
    return m ? m[0] : "";
  }

  /* ---------------- 声调规则 ---------------- */
  function consonantClass(ch) {
    if (HIGH_CLASS.has(ch)) return "A";
    if (MID_CLASS.has(ch)) return "B";
    return "C";
  }
  function computeTone(cls, live, vowelLong, toneMark) {
    if (toneMark === "่") return { A: "low", B: "low", C: "falling" }[cls];
    if (toneMark === "้") return { A: "falling", B: "falling", C: "high" }[cls];
    if (toneMark === "๊") return cls === "C" && live ? "rising" : "high"; /* D11（2026-12-09 用户裁定）：低辅音带 ๊ 按顺切一位——开音节（ค๊า 型）发第 5 声；闭音节（ม๊อบ 型外来词）存量罗马音与通行读音均为第 4 声，保持 4 */
    if (toneMark === "๋") return "rising";
    if (live) return { A: "rising", B: "mid", C: "mid" }[cls];
    if (cls === "A" || cls === "B") return "low";
    return vowelLong ? "falling" : "high";
  }
  function toneOf(info) {
    if (info.force_tone) return info.force_tone; /* 词级不规则声调（ก็，见 syllableCandidates 末尾标注） */
    if (info.force_mid) return "mid";
    return computeTone(info.cls, info.live, info.vowel_long, info.tone_mark);
  }

  /* ---------------- 元音长短（tone_engine._vowel_length） ---------------- */
  function vowelLength(pre, signs, hasFinal) {
    var s = signs;
    /* -ำ 长短逐词裁定（定稿）：规则路径默认短（คำ/ทำ/นำ/จำ 等绝大多数词为短），
       น้ำ/อ้ำ 等长音词在 analyzeSlice 按切片回拨为长。音节恒为活音节（隐含 ม 尾），
       长短不影响声调与罗马音，只决定 s[4] 的长/短标注 */
    if (s.indexOf("ำ") >= 0) return [false, true];
    if (pre === "เ") {
      if (s.indexOf("ะ") >= 0 && ((s.indexOf("ี") >= 0 && s.indexOf("ย") >= 0) || s.indexOf("ื") >= 0)) return [false, false]; /* เ-ียะ/เ-ือะ 短双元音（เปี๊ยะ 型） */
      if (s.indexOf("ี") >= 0 && s.indexOf("ย") >= 0) return [true, true];
      if (s.indexOf("ื") >= 0) return [true, true];
      if (s === "าะ") return [false, false];
      if (s.indexOf("อ") >= 0 && s.indexOf("ะ") >= 0) return [false, false];
      if (s.indexOf("อ") >= 0 || s.indexOf("ิ") >= 0) return [true, true];
      if (s === "า") return [true, true];
      if (s.indexOf("ะ") >= 0 || s.indexOf("็") >= 0) return [false, false];
      if (s.indexOf("ี") >= 0) return [true, true];
      return [true, false];
    }
    if (pre === "แ") return [s.indexOf("ะ") < 0 && s.indexOf("็") < 0, false];
    if (pre === "โ") return [s.indexOf("ะ") < 0 && s.indexOf("็") < 0, false];
    if (pre === "ใ" || pre === "ไ") return [s.indexOf("็") < 0, true];
    if (s === "") return [false, false];
    if (s === "ว") return [true, true];
    if (s.indexOf("ัว") >= 0) return [s.indexOf("ะ") < 0, true];
    if (s.indexOf("ือ") >= 0) return [true, true];
    if (s.indexOf("ื") >= 0) return [true, false];
    if (s.indexOf("ี") >= 0) return [true, false];
    if (s.indexOf("ิ") >= 0) return [false, false];
    if (s.indexOf("า") >= 0 && s.indexOf("ะ") < 0) return [true, false];
    if (s.indexOf("ู") >= 0) return [true, false];
    if (s.indexOf("ุ") >= 0) return [false, false];
    if (s.indexOf("ึ") >= 0) return [false, false];
    if (s.indexOf("็") >= 0) return [false, false];
    if (s.indexOf("อ") >= 0) return [true, false];
    return [false, false];
  }

  /* ---------------- 元音区扫描（tone_engine._zone_variants，栈序照搬） ---------------- */
  function zoneVariants(word, k, pre) {
    var n = word.length, out = [], seen = new Set();
    var stack = [[k, [], null, false]];
    while (stack.length) {
      var item = stack.pop();
      var p = item[0], signs = item[1], tone = item[2], wUsed = item[3];
      var key = p + "|" + signs.join("") + "|" + (tone || "") + "|" + (wUsed ? 1 : 0);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([signs.join(""), tone, p]);
      if (p >= n) continue;
      var ch = word[p];
      if (TONE_MARKS.has(ch) && tone === null) {
        stack.push([p + 1, signs, ch, wUsed]);
      } else if (VOWEL_ZONE.has(ch)) {
        stack.push([p + 1, signs.concat([ch]), tone, wUsed]);
      } else if (ch === "อ" && (signs.length === 0 || pre === "เ" || signs.indexOf("ื") >= 0 ||
                 (signs.length === 1 && signs[0] === "็"))) {
        out.push([signs.concat([ch]).join(""), tone, p + 1]);
        stack.push([p + 1, signs.concat([ch]), tone, wUsed]);
      } else if (ch === "ว" && pre === null && signs.length === 0 && !wUsed && !(p + 1 < n && ("ะัาิีึืุู็ำ".indexOf(word[p + 1]) >= 0 || (TONE_MARKS.has(word[p + 1]) && p + 2 < n && "ะัาิีึืุู็ำ".indexOf(word[p + 2]) >= 0)))) /* ทวี/ฉวี 的 ว 后接 ี 等元音时不作核音 */ {
        stack.push([p + 1, signs.concat(["ว"]), tone, true]);
      }
    }
    return out;
  }

  /* ---------------- 静音尾（tone_engine._silent_tail_ends） ---------------- */
  function silentTailEnds(word, end, finalChar) {
    var n = word.length, out = [];
    if (end < n && word[end] === "ร" && finalChar && (finalChar in STOP_FINAL_CLASS)) out.push(end + 1);
    var p = end;
    if (p < n && CONSONANTS.has(word[p])) {
      p += 1;
      while (p < n && (VOWEL_ZONE.has(word[p]) || TONE_MARKS.has(word[p]))) p += 1;
      if (p < n && word[p] === KARAN) out.push(p + 1);
      else if (p < n && CONSONANTS.has(word[p])) {
        p += 1;
        while (p < n && (VOWEL_ZONE.has(word[p]) || TONE_MARKS.has(word[p]))) p += 1;
        if (p < n && word[p] === KARAN) out.push(p + 1);
      }
    }
    return out;
  }

  /* ---------------- 音节候选（tone_engine._syllable_candidates，生成顺序照搬） ---------------- */
  function syllableCandidates(word, i, index) {
    var n = word.length, out = [];
    var j = i, pre = null;
    if (j < n && PRE_VOWELS.has(word[j])) { pre = word[j]; j += 1; }
    if (j >= n) return out;

    /* ฤ / ฦ 自成音节核 */
    if (word[j] === "ฤ" || word[j] === "ฦ") {
      var k = j + 1, tone = null, vlong = false;
      while (k < n && (TONE_MARKS.has(word[k]) || word[k] === "ๅ" || word[k] === "า")) {
        if (TONE_MARKS.has(word[k])) {
          if (tone !== null) break;
          tone = word[k];
        } else vlong = true;
        k += 1;
      }
      /* ฤ 自成音节的长短：2026-12-09 裁定后 ค น ม พ 组亦按短（รึ），
         rueIsLong 仅认 ๅ/า 写出长。下文 rueRuleLong 恒假、保留结构以便对账
         （vlong 只记写出长，带尾候选的 rueFinalLong 不吃规则长） */
      var rueRuleLong = !vlong && rueIsLong(j > 0 ? word[j - 1] : "", word, false);
      var vlongOpen = vlong || (rueRuleLong && k >= n);
      out.push({ end: k, initial: word[j], cls: "C", tone_mark: tone, vowel_long: vlongOpen,
                 live: vlongOpen, final: null, implicit_final: null, silent_tail: false, onset_key: word[j] });
      silentTailEnds(word, k, null).forEach(function (te) {
        out.push({ end: te, initial: word[j], cls: "C", tone_mark: tone, vowel_long: vlongOpen,
                   live: vlongOpen, final: null, implicit_final: null, silent_tail: true, onset_key: word[j] });
      });
      if (k < n && CONSONANTS.has(word[k]) && "ฃฅฉผฝหฮ".indexOf(word[k]) < 0) {
        /* ฤกษ์ 的 เรอ 是长元音：带清尾 ก（塞音尾）时按长元音死音节推声调（S6，全泰仅此一词）；
           尾音资格与 finals 同守卫（ห 等 7 字不作尾） */
        var isRueStopLong = word[j] === "ฤ" && !!STOP_FINAL_CLASS[word[k]] &&
        word.slice(j).indexOf("ฤกษ์") === 0 && word.slice(j).indexOf("ฤทธิ์") !== 0;
        var rueFinalLong = vlong || isRueStopLong;
        out.push({ end: k + 1, initial: word[j], cls: "C", tone_mark: tone, vowel_long: rueFinalLong,
                   live: SONORANT_FINALS.has(word[k]), final: word[k], implicit_final: null,
                   silent_tail: false, onset_key: word[j] });
        silentTailEnds(word, k + 1, word[k]).forEach(function (te) {
          out.push({ end: te, initial: word[j], cls: "C", tone_mark: tone, vowel_long: rueFinalLong,
                     live: SONORANT_FINALS.has(word[k]), final: word[k], implicit_final: null,
                     silent_tail: true, onset_key: word[j] });
        });
      }
      return out;
    }

    if (!CONSONANTS.has(word[j])) return out;

    var initials = [];
    var c1 = word[j];
    initials.push([c1, j + 1, consonantClass(c1), c1]);
    if (j + 1 < n && CONSONANTS.has(word[j + 1])) {
      var pair = word.substr(j, 2);
      if (TRUE_CLUSTERS.has(pair)) initials.push([pair, j + 2, consonantClass(c1), c1]);
      else if (c1 === "ห" && H_NAM_SECOND.has(word[j + 1])) initials.push([pair, j + 2, "A", word[j + 1]]);
      /* อ นำ（อย）候选：อ 紧跟 ื 时，这个 อ 是上一音节 อือ 的载体字（如 หรือ
         的 อ），不得偷作 อย 声母跨界拼 ยัง（前引块档1-④：หรือยัง 家族 3 条）。
         只认 ื：า/ู 等元音符号属于已收尾的前一音节（เข้าอยู่ 的 า），不拦 */
      else if (c1 === "อ" && word[j + 1] === "ย" && !(j > 0 && word[j - 1] === "ื")) initials.push([pair, j + 2, "B", "ย"]);
      /* 2026-12-16 审查修正：ร 不作 ห นำ 式静音前缀，避免 โรงพยาบาล 等词被误切出 รง→ง 声母 */
    }

    initials.forEach(function (ini) {
      var initStr = ini[0], k = ini[1], cls = ini[2], onsetKey = ini[3];
      /* C + ร 特殊（梵语/借词正字法）：本音节 = C + ออ，ร 起下一音节；或 ร 完全静音。
         后随 ร 时是 รร（ร หัน），不走本分支，归 รร 位置规则（S3）处理；
         จร/สร/ศร/ซร 是假复合（S2，封闭四丛），ร 永不发音、更不起下一音节，也排除 */
      if (pre === null && initStr === c1 && k < n && word[k] === "ร" && k + 1 < n && word[k + 1] !== "ร" &&
          ["จร", "สร", "ศร", "ซร"].indexOf(c1 + "ร") < 0) {
        out.push({ end: k, initial: initStr, cls: cls, tone_mark: null, vowel_long: true,
                   live: true, final: null, implicit_final: null, silent_tail: false, onset_key: onsetKey,
                   or_split: true });
        if (CONSONANTS.has(word[k + 1])) {
          out.push({ end: k + 1, initial: initStr, cls: cls, tone_mark: null, vowel_long: true,
                     live: true, final: null, implicit_final: null, silent_tail: false, onset_key: onsetKey });
        }
      }
      /* ร 尾 ออน 型（S4b）：单 ร 紧贴声母作词尾、本音节无写出元音 → 读 ออ + /n/ 尾
         （ละคร=ละ-คอน、นคร=นะ-คอน 型，梵语词词尾 ร）。只认词尾位置：
         词中 ร 后还有可读内容时归 S4a（ร 起下一音节）或丛读，不在此抢 */
      var isNakonCompound = word.slice(i, k + 1) === "คร" && i > 0 && word[i - 1] === "น" && k + 1 < n && word[k + 1] !== "ร" && !VOWEL_ZONE.has(word[k + 1]) && !TONE_MARKS.has(word[k + 1]);
      var isRonKaran = word[k] === "ร" && word[k + 1] === "ณ" && word[k + 2] === KARAN && k + 3 >= n;
      if (pre === null && initStr === c1 && (k + 1 >= n || isNakonCompound || isRonKaran) && word[k] === "ร") {
        /* -รณ์ 词末（พยากรณ์ กรณ์=gɔɔn 型）：ร 作 ออ+/n/ 尾、ณ์ 静音，
           与词末 -ร ออน 型同构，2026-12-15 新闻10错 */
        out.push({ end: isRonKaran ? k + 3 : k + 1, initial: initStr, cls: cls, tone_mark: null, vowel_long: true,
                   live: true, final: "ร", implicit_final: null, silent_tail: isRonKaran,
                   onset_key: onsetKey, implicit_or: true, bare: false });
      }
      /* รร 特殊（S3b）：声母 + รร + 同音节尾辅音 = 短 a + 该尾音（กรรม=กัม、พรรค=พัก）。
         尾辅音须「像尾音」：其后是词尾、辅音、前元音或การันต์；
         其后带元音符号时它其实是下一音节声母（บรรทัด 的 ท），走 รร=อัน */
      if (initStr === c1 && k + 2 < n && word[k] === "ร" && word[k + 1] === "ร" && CONSONANTS.has(word[k + 2]) &&
          (k + 3 >= n || CONSONANTS.has(word[k + 3]) || PRE_VOWELS.has(word[k + 3]) || word[k + 3] === KARAN || (word[k + 2] === "ม" && word[k + 3] === "ะ"))) {
        var finR = word[k + 2];
        out.push({ end: k + 3, initial: initStr, cls: cls, tone_mark: null, vowel_long: false,
                   live: SONORANT_FINALS.has(finR), final: finR, implicit_final: null,
                   silent_tail: false, onset_key: onsetKey, rr_final: true });
      }
      /* รร=อัน（S3a）：รร 居音节末（词尾、带การันต์、或后接下一音节声母）→ 读 -ัน，
         尾音 น 为隐含尾（จรรยา=จัน-ยา、บรรทัด=บัน-ทัด、อัศจรรย์=จัน+ย์默）。
         领读后音节的响音声母可按高辅音类变调（สวรรค์ 的 วรรค์ 读 หวัน），与 classOptions 同口径多给一候选 */
      if (initStr === c1 && word[k] === "ร" && word[k + 1] === "ร") {
        var rrClsOpts = [cls];
        if (index > 0 && initStr.length === 1 && cls === "C" && "งญณนมยรลวฬ".indexOf(initStr) >= 0) rrClsOpts.push("A");
        rrClsOpts.forEach(function (rc) {
          var rb = { end: k + 2, initial: initStr, cls: rc, tone_mark: null, vowel_long: false,
                     live: true, final: null, implicit_final: "น", silent_tail: false,
                     onset_key: onsetKey, rr_an: true, bare: false };
          out.push(rb);
          silentTailEnds(word, k + 2, "น").forEach(function (te) {
            var rc2 = {}; for (var rk in rb) rc2[rk] = rb[rk];
            rc2.end = te; rc2.silent_tail = true; out.push(rc2);
          });
        });
      }
      /* 辅音（单/丛）+ ฤ 作音节核（S6）：พฤ/ทฤษ/กฤษ 型，ฤ 紧贴声母后作元音，
         读音按声母首字母走 rueVowel（พฤ→รึ、ทฤษ/กฤษ→ริ）。RUE_RI_EXCEPT 三词
         （มฤจฉา 型，ฤ 自成音节）不走本分支，留给 ฤ 自成音节分支 */
      if ((word[k] === "ฤ" || word[k] === "ฦ") && !RUE_RI_EXCEPT.has(word)) {
        var nk2 = k + 1, ntone = null, nvlong = false;
        while (nk2 < n && (TONE_MARKS.has(word[nk2]) || word[nk2] === "ๅ" || word[nk2] === "า")) {
          if (TONE_MARKS.has(word[nk2])) { if (ntone !== null) break; ntone = word[nk2]; }
          else nvlong = true;
          nk2 += 1;
        }
        /* 声母首字母属 ค น ม พ 组 → 2026-12-09 裁定改短 รึ（旧文字版 รี 废止；
           วันพฤหัส 的 พฤ = phrú 第 4 声与数据一致）。nvlong 只记 ๅ/า 写出长，
           nRueLong（rueIsLong）现恒假、保留结构以便对账；带尾候选回拨为 nvlong */
        var nRueLong = !nvlong && rueIsLong(initStr.charAt(0), word, false);
        var nOpenLong = nvlong || (nRueLong && nk2 >= n);
        var nbase = { initial: initStr, cls: cls, tone_mark: ntone, vowel_long: nOpenLong,
                      live: nOpenLong, final: null, implicit_final: null, silent_tail: false,
                      onset_key: onsetKey, nucleus_rue: true, bare: false };
        var nc0 = {}; for (var nk0 in nbase) nc0[nk0] = nbase[nk0];
        nc0.end = nk2; out.push(nc0);
        silentTailEnds(word, nk2, null).forEach(function (te) {
          var ncS = {}; for (var nk1 in nbase) ncS[nk1] = nbase[nk1];
          ncS.end = te; ncS.silent_tail = true; out.push(ncS);
        });
        if (nk2 < n && CONSONANTS.has(word[nk2]) && "ฃฅฉผฝหฮ".indexOf(word[nk2]) < 0) {
          /* 尾音资格与 finals 同守卫：ห 等 7 字不得作 ฤ 核音节的尾
             （วันพฤหัสบดี 的 พฤห 伪尾，尾音块档1-② 同族） */
          var nc1 = {}; for (var nk3 in nbase) nc1[nk3] = nbase[nk3];
          nc1.end = nk2 + 1; nc1.final = word[nk2]; nc1.live = SONORANT_FINALS.has(word[nk2]);
          nc1.vowel_long = nvlong; /* 带尾不吃规则长（D3）；写出长（ๅ/า）仍保留 */
          out.push(nc1);
          silentTailEnds(word, nk2 + 1, word[nk2]).forEach(function (te) {
            var nc2 = {}; for (var nk4 in nbase) nc2[nk4] = nbase[nk4];
            nc2.end = te; nc2.final = word[nk2]; nc2.live = SONORANT_FINALS.has(word[nk2]);
            nc2.vowel_long = nvlong;
            nc2.silent_tail = true; out.push(nc2);
          });
        }
      }

      var zoneVars = zoneVariants(word, k, pre);
      zoneVars.forEach(function (zv) {
        var signsJoined = zv[0], tone = zv[1], p = zv[2];
        var signs = signsJoined.split("");
        var extVariants = [[signsJoined, p]];
        if (pre === "เ" && signs.indexOf("ี") >= 0 && p < n && word[p] === "ย") {
          extVariants.push([signsJoined + "ย", p + 1]);
          if (p + 1 < n && word[p + 1] === "ะ") extVariants.push([signsJoined + "ยะ", p + 2]); /* เ-ียะ（เปี๊ยะ）ยะ 属元音、不得留作残片 */
        }
        if (pre === "เ" && signs.indexOf("ื") >= 0 && p < n && word[p] === "อ" && p + 1 < n && word[p + 1] === "ะ") extVariants.push([signsJoined + "อะ", p + 2]); /* เ-ือะ */
        if (signs.indexOf("ั") >= 0 && p < n && word[p] === "ว") {
          extVariants.push([signsJoined + "ว", p + 1]);
          if (p + 1 < n && word[p + 1] === "ะ") extVariants.push([signsJoined + "วะ", p + 2]); /* อัวะ */
        }

        extVariants.forEach(function (ev) {
          var signsStr = ev[0], q = ev[1];
          if (pre === "ใ" && signsStr !== "") return;
          if (pre === "ไ" && signsStr !== "" && signsStr !== "็") return;
          if (pre === "แ" && /[อิีึืุู]/.test(signsStr)) return; /* แ 不与 อ/ิ/ี/ึ/ื/ุ/ู 共存（แครอท/แคลิฟอร์เนีย） */
          if (pre === "เ" && signsStr.indexOf("ี") >= 0 && signsStr.indexOf("ย") < 0) return;
          var mustCloseEI = (pre === "เ" && signsStr === "ิ");
          if (pre === "โ" && /[าิีึืุูัำ]/.test(signsStr)) return;
          /* 「อ+ั」只能是 อ 自作声母的音节（อัน 型）：声母非 อ 时 signs 以 อั 开头的是把
             下一音节的 อัน 误吞进本音节的伪候选（ติดอันดับ 的 ดอัน），不生成 */
          if (initStr !== "อ" && signsStr.charAt(0) === "อ" && signsStr.charAt(1) === "ั") return;
          var vl0 = vowelLength(pre, signsStr, false);
          var hasAm = signsStr.indexOf("ำ") >= 0;
          /* finals 第三元 = 是否经「静音中辅音」路径拿到尾音（仅供无罗马音时的解析打分用，不影响带罗马音的口径） */
          var finals = [[null, q, false]];
          if (!hasAm && signsStr.indexOf("ะ") < 0 && q < n && CONSONANTS.has(word[q])) {
            /* 永不作尾音的 7 字（ฃ ฅ ฉ ผ ฝ ห ฮ，44 字母底表）：不得进尾音候选——
               否则下一音节声母被吸作「尾音 ห / 尾音 ผ」式伪行（尾音块档1-②：
               สัญญาณหลุด、เข้าใจผิด 等）。อ 不在此列：final=อ 是既有桥接候选，
               analyzeSlice 入口即归零，另行处理 */
            var noFin = "ฃฅฉผฝหฮ".indexOf(word[q]) >= 0;
            /* อ 声母 + 无写出元音时，后随 ว 是 อัว 核音（อวด/อวย 型），不是 อะ+ว 尾
               ——不作裸尾候选（อวกาศ 的 อว 伪尾行）。只限 อ 声母：ตว（สัตวแพทย์，
               数据认 ตว=อัว+ว 尾）等他声母的同形候选是数据口径，保留 */
            if (word[q] === "ว" && signsStr === "" && pre === null && initStr === "อ") noFin = true;
            var nxt = q + 1 < n ? word[q + 1] : null;
            if (!noFin && (nxt === null || (!VOWEL_ZONE.has(nxt) && !TONE_MARKS.has(nxt)))) finals.push([word[q], q + 1, false]);
            else if (!noFin && nxt === KARAN) finals.push([word[q], q + 1, false]);
            /* 巴利/梵语尾音静音 ิ/ุ（ชาติ/เหตุ/ภูมิ/ประวัติ/อนุมัติ）仅限非裸音节、不含 ะ、且尾音为 ต/ท/ม/ธ（防止 มติ/สติ/อนุ/พระวิ/เมลิ/เมรุ 误吞 ิ/ุ） */
            var canSilentIU = (pre !== null || signsStr !== "") && signsStr.indexOf("ะ") < 0 && signsStr !== "ิ" && signsStr !== "ุ" && signsStr !== "ึ"; /* 核音本身是短 ิ/ุ/ึ 时，后随 ตุ/ติ 是下一音节写出元音（อุ-ตุ/อุ-ทก 型），不是静音 ิ/ุ；静音型核音为长元音/ั（ชาติ/เหตุ/ภูมิ/ประวัติ）2026-12-15 新闻10错 */ /* 排除 ถิ+ติ(สถิติ) / นิ+ติ(นิติ) 误吞 ิ。注：长元音词中静音 ิ 是真规则（เหตุการณ์/ภูมิใจ/เกียรติ/ธรรมชาติ），不得限制；แพลทิ/ลูมิ 型合并靠无罗马音两核音罚区分（2026-12-15 专业词审查实测） */
            if (!noFin && canSilentIU && q + 1 < n && ("ตทม".indexOf(word[q]) >= 0 || (word[q] === "ธ" && q + 2 >= n)) && "ิุ".indexOf(word[q + 1]) >= 0) finals.push([word[q], q + 2, false]);
            if (q + 1 < n && CONSONANTS.has(word[q]) && CONSONANTS.has(word[q + 1]) && "ฃฅฉผฝหฮ".indexOf(word[q + 1]) < 0) finals.push([word[q + 1], q + 2, true]);
            if (q + 2 < n && CONSONANTS.has(word[q]) && word[q + 1] === KARAN && CONSONANTS.has(word[q + 2]) && "ฃฅฉผฝหฮ".indexOf(word[q + 2]) < 0) finals.push([word[q + 2], q + 3, true]);
            var snapshot = finals.slice();
            snapshot.forEach(function (f2) {
              if (f2[0] !== null && canSilentIU && "ตทมธ".indexOf(f2[0]) >= 0 && f2[1] < n && "ิุ".indexOf(word[f2[1]]) >= 0) finals.push([f2[0], f2[1] + 1, f2[2]]);
            });
          }
          finals.forEach(function (fe) {
            var final = fe[0], end = fe[1];
            if (mustCloseEI && final === null) return;
            /* 裸 ว 核音（无 ั 写出）+ 无尾 + 后接辅音起头音节：不生成——ั 只在
               带尾时脱落，无尾的 อว 序列实为 อะ+ว◌ 拆读（อวกาศ / อวสาน，复合块
               探针）。后接前元音时 ว 无处可去、只能是本音节核音（ชวเลข 的 ชว
               后接 เลข 的 เ），保留；词尾开音节（end === n）保留 */
            if (initStr.length === 2 && initStr[0] === "ห" && H_NAM_SECOND.has(initStr[1]) && (pre === "เ" || pre === "โ") && signsStr === "" && tone === null && final === null) return; /* เหว/โหน/โหม/โหย 无调属 ห 声母+响音尾，非 ห นำ 开音节；带声调符（เหล่/โหล่）声调符落在响音上，只能是 ห นำ 开音节，不得误杀（2026-12-15 外部词自查） */
            if (pre === null && signsStr === "ั" && final === null) return; /* 裸 -ั 无尾音不合法（防 บัตร 拆成 บั+ตร） */
            if (signsStr === "ว" && final === null && end < n && CONSONANTS.has(word[end])) return;
            /* signs=วา + 无尾：不生成——วา 核音无尾时实为 C+อะ / ว+า 拆读
               （ผวา = ผะ-วา）；带尾的 วา 是 สว่าง 型（สว 准丛 + า + 尾），保留 */
            if (signsStr === "วา" && final === null) return;
            /* อ 声母 + signs 以 อ 起头且长于 1：อ 被重复计入（ออีก / ออา 型伪
               合并）——อ 本身就是载体，signs 再叠 อ 只在 signs="อ"（ออ 型，
               ออก）时成立，长于 1 的 （อี/อา）是把下一音节的 อ 吞进来，不生成 */
            if (initStr === "อ" && signsStr.length > 1 && signsStr.charAt(0) === "อ") return;
            var live, implicit;
            if (hasAm) { live = true; implicit = final ? null : "ม"; }
            else if (final === null) { live = vl0[0] || vl0[1]; implicit = null; }
            else { live = SONORANT_FINALS.has(final); implicit = null; }
            /* D9 特例（2026-12-09 用户裁定立特例）：อ 声母 + -ั 短元音 + 浊尾（响音尾）
               按闭音节推第 2 声——อังกฤษ 型通行读音如此，定稿表列第 1 声
               与词条自家罗马音（àng）打架，此型以罗马音为准。
               2026-12-09 收官轮收窄（特殊块档1-②：全库此型 8 音节仅 อังกฤษ 本体读
               第 2 声，อัน / อัง（วันอังคาร）/ อัล 等 7 个实读第 1 声）：不再硬改 live——
               死、活两变体并存（死变体在前，无罗马音路径维持 D9 口径取第 2 声；
               带罗马音时由打分裁决）：อังกฤษ（àng）选死变体、อัน（an）选活变体 */
            var d9Shape = initStr === "อ" && pre === null && signsStr === "ั" && final !== null && SONORANT_FINALS.has(final);
            var classOptions = [cls];
            if (index > 0 && initStr.length === 1 && cls === "C" && "งญณนมยรลวฬ".indexOf(initStr) >= 0) classOptions.push("A");
            var lvVariants = [[live, vl0[0]]];
            /* 前置元音 เ/แ/โ 开音节长活/短死两读并存（เก/เกะ 型，ะ 在复合词中
               常不写出）：不限首音节——โดยเฉพาะ 的 เฉ（chà 第 2 声）在词中，
               旧口径只给首音节短死变体，词中 เฉ 只能按长活推第 5 声、与罗马音
               chà 自相矛盾（2026-12-11 StudyThai 对账后用户裁定修逻辑）。
               带罗马音时由声调打分裁决；无罗马音时结构打分（活+长加分）维持长读优先 */
            if (final === null && tone === null &&
                (pre === "เ" || pre === "แ" || pre === "โ") && live) lvVariants.push([false, false]);
            if (d9Shape) lvVariants = [[live, vl0[0]], [false, vl0[0]]];
            /* แ-ะ 借词隐藏短元音（แฮป=hɛ́p 型）：แ+塞音尾补短死变体，
               带罗马音由声调裁决，无罗马音只对 ฮ 声母借词形优先短读（见打分） */
            if (pre === "แ" && final !== null && STOP_FINAL_CLASS[final] && tone === null && signsStr === "") lvVariants.push([false, false]);
            /* 词中裸音节（无写出元音、无尾、无声调符）补隐含 ออ 变体（บดี 型：
               วันพฤหัสบดี 的 บ = บอ 长音第 1 声）：与隐含 อะ 变体并存，带罗马音时
               由打分裁决（boo 选 ออ、กะ 型选 อะ），无罗马音时结构打分定。
               生成面收窄：仅当下一音节以辅音起头、且该辅音不与本声母成真丛、
               也不是 ร（ร 起头有 or_split/S4 专用路径）时才生成 */
            if (pre === null && signsStr === "" && final === null && tone === null &&
                end < n && CONSONANTS.has(word[end]) && word[end] !== "ร" &&
                !TRUE_CLUSTERS.has(initStr + word[end])) lvVariants.push([true, true]);
            /* อัว 闭音节长短（2026-12-10 用户纠错改裁，覆盖 2026-12-09
               「尾音 ย → 短、其他尾 → 长」旧裁）：-ัว 一律按长元音——
               用户指 สวย/กลัว 两度纠正均按长改。只改候选 vowel_long 分量；
               此型尾音恒为响音（活音节），声调推导不读此分量、数字不变；
               开音节仍按 vl0（ัวะ 短 / อัว 长） */
            if (pre === null && (signsStr === "ัว" || signsStr === "ว") && final !== null) {
              var uaLong = true;
              lvVariants = lvVariants.map(function (p) { return [p[0], uaLong]; });
            }
            /* ็+อ+ย（บ่อย / ค่อย 型）：็ 使 ออ 收短、ย 只作滑音——泰语此型按
               死音节推调（บ่อย = bɔ̂i 降调、ค่อย = khôi 降调），ย 不作活尾。
               声调侧按长推（ออย 双元音声调口径恒长），标注侧长短在 analyzeSlice
               仍按 ็ 形作短（vowelLength 的 ็ 分支），两面不冲突 */
            if (signsStr === "็อ" && final === "ย") {
              lvVariants = lvVariants.map(function (p) { return [false, true]; });
            }
            /* 首轻音节不再补 force_mid 平调变体（2026-12-15 3000表审查）：พนักงาน/กระจก/ละคร
               首音节实读 phá/krà/lá，旧变体靠罗马音漏调号（pha/kra/la 被读成平调）胜出、
               推导写第1声与规则矛盾。轻音节声调一律按辅音类×短死音节推导 */
            var fmVariants = [false];
            lvVariants.forEach(function (lvPair) {
              classOptions.forEach(function (clsOpt) {
                fmVariants.forEach(function (fm) {
                  var base = { initial: initStr, cls: clsOpt, tone_mark: tone,
                               vowel_long: lvPair[1], live: lvPair[0], final: final,
                               implicit_final: implicit, onset_key: onsetKey,
                               bare: pre === null && signsStr === "" && tone === null,
                               light_a: pre === null && (signsStr === "" || signsStr === "ะ") && tone === null && final === null,
                               pre_light: (pre === "เ" || pre === "แ" || pre === "โ") && signsStr === "" && tone === null && final === null,
                               wa_merge: signsStr === "วา",
                               force_mid: fm, via_silent_mid: !!fe[2] };
                  var c0 = {}; for (var kk in base) c0[kk] = base[kk];
                  c0.end = end; c0.silent_tail = false;
                  out.push(c0);
                  /* 静音 ร 变体（2026-12-11 #731 ศีรษะ）：ร 居音节末、字面在切片内
                     却不发音（ศีร=sǐi，ร 静音，ษะ=sà）——与「ร 作 /n/ 尾」
                     （การ=gaan）同形异读，两变体并存，带罗马音时由 coda
                     计分裁决（罗马音无 n 尾取静音变体、有 n 尾取尾音变体）。
                     同型含丛读词面（โทร/โปร/ใคร 型 ร 是丛的第二字母、
                     被单声母候选误吞作尾音）：静音变体无尾，呈现层按
                     书面丛补全声母行，不再标「浊尾 ร /n/」。无罗马音时
                     结构打分仍偏好尾音变体（การงาน 型常态），ศีรษะ
                     一类无字形判据者由下方词级写死 + SPECIAL_READINGS 兜底 */
                  var clusterR = initStr.length === 1 && word[k] === "ร" && TRUE_CLUSTERS.has(initStr + "ร");
                  if (final === "ร" && !fe[2] && (word[end - 1] === "ร" || clusterR)) {
                    var cSil = {}; for (var ks in base) cSil[ks] = base[ks];
                    cSil.end = end; cSil.silent_tail = false; cSil.silent_r = true;
                    cSil.final = null; cSil.implicit_final = null;
                    /* 丛第二字母 ร（ทริ 型 ร 在元音符前）：音节按活音节计，
                       与尾音变体的 live 同值，只摘掉「尾音 ร」身份 */
                    cSil.live = clusterR ? true : (vl0[0] || vl0[1]);
                    out.push(cSil);
                  }
                  silentTailEnds(word, end, final).forEach(function (tailEnd) {
                    var c1x = {}; for (var k2 in base) c1x[k2] = base[k2];
                    c1x.end = tailEnd; c1x.silent_tail = true;
                    out.push(c1x);
                  });
                });
              });
            });
          });
        });
      });
    });
    /* 词末 -ตร 的通用正字法变体：ตร 中 ร 不发音，前面的 ต 是实际塞音尾。
       例如 เมตร / บัตร / บุตร / มิตร 一类。普通候选会把 ร 当作 /n/ 尾，
       因而产生 เมน；这里把已有的「以 ต 收尾」候选延伸覆盖词末 ร，保留 ต=/t/。
       只作用于词末连续 ตร，且必须先存在合法的 ต 尾候选，不逐词写死。 */
    var terminalTrBase = out.slice();
    terminalTrBase.forEach(function (cand) {
      if (cand.final !== "ต" || cand.end + 1 !== n || word[cand.end] !== "ร") return;
      var trSilent = {}; for (var trk in cand) trSilent[trk] = cand[trk];
      trSilent.end = n;
      trSilent.silent_tail = true;
      trSilent.terminal_tr_silent = true;
      out.push(trSilent);
    });

    /* ก็ 词级不规则（封闭例外，与 SPECIAL_READINGS 的 ก็ 条同口径）：
       ก็ 实读降调第 3 声（kɔ̂ɔ），规则推导（中辅音 + 死音节短元音）只得第 2 声。
       切片文本恰为 ก็ 的候选一律强制降调——短语条目（ก็ดีนะ 等）与在线词同路受益。
       ดี 不在此列：Wiktionary IPA /diː˧/ 为平调、与规则一致，旧审计「dìi 第 2 声」
       系数据侧误记，修在数据（2026-12-09 收官轮核实） */
    for (var gi = 0; gi < out.length; gi++) {
      if (word.slice(i, out[gi].end) === "ก็") out[gi].force_tone = "falling";
      /* 固定读法（2026-12-11 复核表裁定）：ตำรวจ 的 รวจ 读第 2 声（rùat），
         不是 ห นำ、ตำ 也不是领字（-ำ 完整活音节，见 attributeLedClasses）；
         ร 本类低辅音长元音清尾规则只推第 3 声，故按词素写死声调、类别保持
         本类低辅音，面板推导行据此注「属特殊读法」，不冒充领读推导。
         同型 กำเนิด 的 เนิด 读第 2 声（nə̀ət），กำ 同样不是领字，一并写死；
         两词素在复合词中（สถานีตำรวจ / คุมกำเนิด）同路生效 */
      var sliceGi = word.slice(i, out[gi].end), prevGi = word.slice(0, i);
      if ((sliceGi === "รวจ" && prevGi.endsWith("ตำ")) ||
          (sliceGi === "เนิด" && prevGi.endsWith("กำ"))) {
        out[gi].cls = "C";
        out[gi].force_tone = "low";
      }
      /* ศีรษะ 的 ร 静音（梵语词，ศี=sǐi + ษะ=sà）：与 การศึกษา 的
         การ（gaan，ร 作 /n/ 尾）字形无判据可分，属词级固定读法——
         切片 ศีร 的尾音候选一律改静音变体，无罗马音路径同路生效 */
      if (sliceGi === "ศีร" && word.slice(i).indexOf("ศีรษะ") === 0 && out[gi].final === "ร") {
        out[gi].final = null;
        out[gi].silent_r = true;
        out[gi].live = true;
      }
    }
    return out;
  }

  function expectedOnsets(info, word) {
    var init = info.initial;
    if (init.length === 2 && init[0] === "ห" && H_NAM_SECOND.has(init[1])) return ONSETS[init[1]] || [];
    /* 真复辅音必须按完整声母比对：พล 的声母是 phl，不是 ph。
       旧逻辑只取首辅音，导致 พลาส-ติก 被拆成 พ-ลาส-ติก，丛声母候选
       因声调分数相同而输给单辅音候选。只覆盖词典中列出的真丛 ร/ล/ว。 */
    if (init === "อย") return ["y"];
    if (init === "ทร") return trSRead(word, info) ? ["s"] : ["tr", "t"];
    if (init === "ศร" || init === "สร") return ["s"]; /* 合入修正：假丛特例须在真丛前，เศรษฐกิจ ศร 不得标 /sr/ */
    if (init === "จร") return ["j"];
    if (init === "ซร") return ["s"];
    if (init.length === 2 && TRUE_CLUSTERS.has(init) && "รลว".indexOf(init[1]) >= 0) {
      var baseOnsets = ONSETS[init[0]] || [];
      var tail = ({"ร": "r", "ล": "l", "ว": "w"})[init[1]];
      var out = baseOnsets.slice();
      baseOnsets.forEach(function (o) {
        out.push(o + tail);
        var asp = o.replace(/^p/, "ph").replace(/^t/, "th").replace(/^k/, "kh");
        if (asp !== o) out.push(asp + tail); /* แผล phl / พลาสติก phl：ONSETS 无送气，须认送气丛 */
      });
      return out;
    }
    return ONSETS[info.onset_key || init[0]] || [];
  }

  /* ---------------- 切分（tone_engine.syllabify） ----------------
     带罗马音：与 Python 版完全同口径——音节数由罗马音决定，全部解析按
     （声调命中数、声母命中数）打分取最优、同分取先到。
     无罗马音（中→泰查询）：逐个音节数枚举解析，用结构启发式打分选最优
     （重罚开音节裸轻音节与「静音中辅音」式吞字解析），只是在线词的兜底路径。 */
  var PARSE_CAP = 100000;
  /* Z105：无罗马音/长词 dfs 解析时间预算（4000ms）。旧实现只限候选数不限时间，
     无罗马音长词（如 พระบรมมหาราชวัง）组合爆炸 >60s 不返回，浏览器主线程卡死；
     超预算中止并让 syllabify 返回 null（computeBreakdown 返回 null，UI 走无成分兜底）。 */
  var DFS_BUDGET = null; /* 2026-12-09 收官轮：6000 时长句（น้ำมาปลากินมดฯ 10 音节）
    的正确切分被枚举顺序剪掉、[กิ/นมด] 伪切分胜出；提到 100000 后正确切分入围。
    全库回归耗时约 2.5 倍（~60s/5382 词双路），单卡打开是单词调用、无感知 */
  function dfsParses(word, target) {
    var n = word.length, memo = {};
    function dfs(pos, count) {
      if (DFS_BUDGET) {
        if (DFS_BUDGET.aborted) return [];
        DFS_BUDGET.steps++;
        if ((Date.now() - DFS_BUDGET.t0) > 4000) { DFS_BUDGET.aborted = true; return []; }
      }
      if (count === target) return pos === n ? [[]] : [];
      if (pos >= n) return [];
      var key = pos + "," + count;
      if (memo[key]) return memo[key];
      var out = [];
      var cands = syllableCandidates(word, pos, count);
      for (var ci = 0; ci < cands.length; ci++) {
        var cand = cands[ci];
        if (cand.end <= pos) continue;
        var c2 = {}; for (var kk in cand) c2[kk] = cand[kk];
        c2.start = pos;
        var rests = dfs(cand.end, count + 1), ri, rest;
        for (ri = 0; ri < rests.length; ri++) {
          out.push([c2].concat(rests[ri]));
          if (out.length >= PARSE_CAP) { memo[key] = out; return out; }
        }
        var fin = cand.final || (cand.silent_r ? "ร" : null); /* 静音 ร 亦可一字两用：อารมณ์ 的 ร 本音节静音、下一音节作声母（รมณ์） */
        if (fin && cand.end - 1 > pos) {
          var sharedPos = cand.end - 1;
          if ((word[sharedPos] === "ิ" || word[sharedPos] === "ุ") && word[sharedPos - 1] === fin) sharedPos -= 1; /* -บัติ- 型尾音 ต 后跟静音 ิ，共享声母在 ต 处不在 ิ 处 */
          var rests2 = dfs(sharedPos, count + 1);
          for (ri = 0; ri < rests2.length; ri++) {
            rest = rests2[ri];
            /* 共享辅音（一字两读）重切：尾音字母同时作下一音节声母（下一音节须同字起头、无尾）。
               浊尾：下一音节须是裸轻音节（ผลไม้ 的 ล、ทฤษฎี 的 ษ→สะ，本就如此）。
               清尾（D4，2026-12-09）：只认 ฤ 核音节的共享（ทฤษ 的 ษ、พฤติ 的 ต——报告口径
               「ฤ 核型优先」），下一音节可带写出元音（ติ）；普通音节不开放，避免 มติ/บาลี
               型（轻音节 + 同字声母）被误吸成共享结构 */
            /* 共享尾音接真丛（มาตรการ มาต-ตระ、ศัตรู ศัต-ตรู 型）：尾音字母
               同时作真丛声母首字母，下一音节可带写出元音，不限裸轻音节 */
            var clusterRecut = rest.length && rest[0].initial && rest[0].initial.length === 2 &&
              rest[0].initial[0] === fin && TRUE_CLUSTERS.has(rest[0].initial) && !rest[0].tone_mark &&
              (!rest[0].final || (rest[0].initial[1] === "ร" && STOP_FINAL_CLASS[rest[0].final] && /[ิุ]/.test(word.slice(rest[0].start, rest[0].end)))) && /* 共享丛带尾只认 ร 丛+短元音+塞音尾（กรดซิตริก 的 ซิต-ตริก）；กิโลกรัม/พลาสติก 型不共享。带声调符的丛（โลกร้อน 误切 โลก-กร้-อน）不是共享丛，2026-12-15 专业词审查 */
              !(rest[0].bare && rest.length === 1) &&
              !cand.bare && !cand.via_silent_mid && !cand.tone_mark &&
              word[pos] !== "ไ" && word[pos] !== "ใ" && word[pos] !== "แ" &&
              !/[ีึืำ]/.test(word.slice(pos, cand.end)) &&
              !(word.slice(pos, cand.end).indexOf("อ") >= 0 && word.slice(rest[0].start, rest[0].end).indexOf("ะ") >= 0) &&
              rest[0].initial[1] !== "ว" &&
              !(rest[0].initial === "ทร" && trSRead(word, rest[0]));
            if (!rest.length || (rest[0].initial !== fin && !clusterRecut) || (rest[0].final !== null && !clusterRecut)) continue;
            if (cand.silent_r && word[cand.end] === "ร") continue; /* รร 型（ธรรมดา）静音重切会把 รร 拆成伪音节，不开放 */
            if (SONORANT_FINALS.has(fin)) { if (!rest[0].bare && !cand.rr_final && !clusterRecut) continue; }
            /* 清尾共享（2026-12-09 收官轮放宽）：D4 原只认 ฤ 核音节（带写出元音的
               下一音节）；泰语本族词（ศาสนา / เทศกาล / เอกสาร 型）的下一音节是
               裸轻音节（สà / ศà / กà），与浊尾同条件放行——尾音块档1-④、
               特殊块档1-① 的折叠行声调与「无尾」呈现同源于此 */
            else if (!cand.nucleus_rue && !rest[0].bare && !clusterRecut &&
                !(fin === "ต" && rest.length > 1 && word.slice(rest[0].start, rest[0].end) === "ติ" &&
                  word.slice(pos, cand.end).indexOf("ั") >= 0)) continue; /* -บัติ- 型共享 ต+ิ（อุบัติเหตุ ù-bàt-tì-hèet，GPT750审计）：ต 既作 bàt 尾又作 tì 声母；须前音节带写出 ั 且后面还有音节，มติ/สมบัติ 词末不触发 */
            out.push([c2].concat(rest));
            if (out.length >= PARSE_CAP) { memo[key] = out; return out; }
          }
        }
      }
      memo[key] = out;
      return out;
    }
    return dfs(0, 0);
  }

  /* 被领音节类别归属（2026-12-09 晚 StudyThai 对账后用户裁定：类别随领读者）：
     classOptions / rrClsOpts 给非首位单响音声母多给一个「借高类 A」候选（ห นำ 模板），
     但领读者并非总是高类：领字是中类轻音节（ตลาด 的 ต、องุ่น/อร่อย 的 อ）时，被领
     音节的声调（带 ่、或长元音闭音节）在中/高两类下同值，A 候选遂靠「唯一能命中」
     胜出，标注被写成高辅音（องุ่น งุ่น、ตลาด ลาด 均误标高）。引擎没有「领读者
     本人类别」这一候选——这是根因。本 pass 在解析选定后统一归属：凡单响音声母
     音节实际取了借类（cls ≠ 本类 C）、且前一音节合领字签名（与带罗马音打分的
     变调计分门 ledOk 同口径）时，类别改记领读者的有效类别；声调会因此改变的
     一律不改（读音证据优先，留待逐词裁）。另及本类胜出但与领读者同调的暧昧格
     （中类领字 + 活音节无符，B/C 同为第 1 声）：仅在 D1 强签名（领字为裸轻
     音节、被领音节带尾或同为裸轻音节）下同样归属，保证标注口径一致。
     A/B 两类仅在「活音节无声调符」一格分歧（A=5、B=1），其余全同，故归属
     绝大多数情形不改变声调；改变的即是上文不改、留裁的情形。 */
  function attributeLedClasses(parse) {
    var SON = "งญณนมยรลวฬ";
    for (var i = 1; i < parse.length; i++) {
      var info = parse[i], pv = parse[i - 1];
      if (!info || !pv) continue;
      if (!info.initial || info.initial.length !== 1) continue;
      if (SON.indexOf(info.initial) < 0) continue;
      if (consonantClass(info.initial) !== "C") continue;
      var recut = !!(pv.final && pv.final === info.initial && info.start < pv.end);
      if (i >= 2 && pv.bare && !pv.final && pv.start < parse[i - 2].end) continue;
      var bridge = pv.final === "อ";
      /* -ำ 音节带隐含尾 ม（implicit_final），是完整活音节、不是轻音节领字：
         ตำรวจ 的 ตำ 不领 รวจ（รวจ 第 2 声属固定读法，见 SPECIAL_READINGS），
         旧判定只看 !final + 短元音，把 ตำ 误认领字、รวจ 类别误记中辅音 */
      var light = !pv.final && !pv.implicit_final && (pv.light_a || pv.pre_light || pv.or_split); /* 带写出元音（ิ/ุ 等）音节不作领字（คลินิก 型）；裸/ะ 轻音节（ประ-วัติ 型）可领，与 ledOk 同口径 */
      if (!(recut || bridge || light)) continue;
      var leaderCls = (bridge && !recut) ? "B" : pv.cls;
      if (!leaderCls || leaderCls === "C") continue;
      if (info.cls !== "C") {
        if (info.cls === leaderCls) continue;
      } else {
        /* 本类胜出的暧昧格：只认 D1 强签名 */
        var pvRecutA2 = pv.cls === "A" && i >= 2 && pv.start < parse[i - 2].end;
        if (!(pv.bare && !pv.final && pv.initial && pv.initial.length === 1 &&
              info.start === pv.end && (info.final || info.bare || (pvRecutA2 && info.initial === "น")))) continue;
      }
      var before = toneOf(info), old = info.cls;
      info.cls = leaderCls;
      if (toneOf(info) !== before) info.cls = old;
    }
  }

  function syllabify(word, romanSyllables, useLexicalToneHints) {
    DFS_BUDGET = { t0: Date.now(), steps: 0, aborted: false };
    if (romanSyllables) {
      var romanTones = romanSyllables.map(romanTone);
      var romanOnsets = romanSyllables.map(romanOnset);
      var parses = dfsParses(word, romanSyllables.length);
      if (DFS_BUDGET.aborted) { DFS_BUDGET = null; return null; }
      if (!parses.length) { DFS_BUDGET = null; return null; }
      var best = null;
      for (var pi = 0; pi < parses.length; pi++) {
        if ((pi & 31) === 0 && (Date.now() - DFS_BUDGET.t0) > 4000) { DFS_BUDGET.aborted = true; break; }
        var parse = parses[pi], tm = 0, om = 0, rf = 0, ff = 0, cf = 0, ff2 = 0;
        for (var si = 0; si < parse.length; si++) {
          var info = parse[si];
          /* 词典/固定借词声调要参与切分候选排序，而不只是切分完成后改显示。
             否则พลาสเตอร์/พลาสติก这类首音节真实丛声母会因普通拼读声调不匹配落败。 */
          var lexicalEntry = (typeof EXCEPTION_DICT !== "undefined" && EXCEPTION_DICT) ? EXCEPTION_DICT[word] : null;
          if (lexicalEntry && useLexicalToneHints && lexicalEntry.tones && lexicalEntry.tones[si]) { /* 合入修正：用户给罗马音时不让词典声调改排序，避免อริ型回退 */
            if (info.lexical_rule_tone === undefined) info.lexical_rule_tone = toneOf(info);
            info.force_tone = lexicalEntry.tones[si];
          }
          if (toneOf(info) === romanTones[si]) {
            /* 变调类计分门（2026-12-09）：单响音声母取 A 类（变调）的声调命中，
               只有当前一音节是裸轻音节领字（อักษรนำ 签名，与无罗马音路径 D1
               打分同口径）时才计——无领字语境下靠变调类凑出的命中不算数
               （เวิ่นเว้อ 的 เว้อ：ว 前是完整音节 เวิ่น、无领字，不得按高辅音计；
               定稿 §五判定总则：领读以词为准、读音证据优先于结构推断） */
            var ledOk = true;
            if (info.initial && info.initial.length === 1 && info.cls === "A" && consonantClass(info.initial) === "C") {
              var pvL = si > 0 ? parse[si - 1] : null;
              /* 领字构形（任一成立即认领读）：
                 ① 重切共享：本音节声母就是前音节的尾音字母（ศาสนา 的 สà、
                    ค่าโดยสาร 的 ยà——声母本从前字借来，类别随前字是这类读法的
                    本质）；② 前音节尾音是桥接 อ（น่าอร่อย 的 อ，即下一音节的
                    อ นำ 载体）；③ 无尾的前置轻音节：裸轻音节（D1 签名）、
                    or_split 的 ออ 音节（อร่อย 的 อ，S4a 构形），或短元音无声调符
                    的 เ- 型轻音节（เสนอ 的 เส——定稿 §五补收 เส- 型领读）。
                 带尾或长元音的完整音节（เวิ่นเว้อ 的 เวิ่น）不是领字，不认 */
              var recutCodaOk = pvL && pvL.final && pvL.final === info.initial && info.start < pvL.end &&
                plainRoman(romanSyllables[si - 1]).endsWith(finalSoundLetter(pvL.final) || "\0");
              ledOk = !!(pvL && (
                recutCodaOk ||
                pvL.final === "อ" ||
                (!pvL.final && !pvL.implicit_final && (pvL.light_a || pvL.pre_light || pvL.or_split)))); /* เส/แส/โห 型前置元音轻音节可领（แสยะ/เฉลิม），带写出元音 คลิ 型不可 */ /* 领字只认裸轻音节/or_split/เส-型；带写出元音的完整音节（คลิ-นิก 的 คลิ）不是领字，旧口径「短元音无符」过宽误触发（2026-12-15 3000表审查）；implicit_final（-ำ）完整音节不算领字 */
            }
            if (ledOk) tm += 1;
          }
          var exp = expectedOnsets(info, word), ro = romanOnsets[si];
          if (!exp.length) { if (ro === "") om += 1; }
          else if (exp.indexOf(ro) >= 0) om += 2; /* 合入修正：精确声母2分、前缀1分，保留ขอ/ต่อ型 */
          else if (exp.some(function (e) { return e && ro.indexOf(e) === 0; })) om += 1;
          /* D4 平局裁决：声调/声母同分时，优先 ฤ 核音节带尾的共享切分
             （ทฤษฎี 取 [ทฤษ+ษ+ฎี] 而非 [ทฤ+ษ+ฎี] 绕行、พฤติกรรม 取 [พฤต+ติ+กรรม]） */
          if (info.nucleus_rue && info.final) rf += 1;
          /* 共享尾音平局裁决（2026-12-09）：声调/声母同分时，优先尾音（含隐含尾）
             落位更多的切分——[เอก+ก+สาร] 胜 [เอ+ก+สาร]、[โทร+มา] 胜 [โท+รมา]，
             与 D4 的 rf 同哲学、先于 rf 比较。例外：重切型尾音（下一音节以同一
             字母起头、字母被两音节共用）只有罗马音段真带该 coda 时才计——
             否则 [ส+บ/บ/ดี] 型伪共享会靠 ff 压过 [ส/บอ/ดี]（วันพฤหัสบดี 的 สบ 行） */
          /* 丛/静音 ร 平局裁决（2026-12-11 #731 同型）：声调/声母/尾音
             同分时，优先真丛声母或静音 ร 变体——โปร/ใคร/ทริ 型 ร 是
             丛的第二字母，单声母+「浊尾 ร」伪解析不得靠先到胜出；
             ศีร 型静音变体同理压过尾音变体（罗马音真带 n 尾时
             尾音变体 ff 更高、先行裁决，不受此列影响） */
          var cfOk = false;
          if (info.initial && info.initial.length === 2 && TRUE_CLUSTERS.has(info.initial)) {
            /* ว 作第二字母多是 อัว 载体（ควร/ขวด/กวน）不是丛声母，不计；
               รร 型（กรรม/บรรลุ）丛候选是把 รร 拆开的伪解析，不计；
               下一音节罗马音以 r 起头时 ร 多为其声母（แครอท），不计 */
            var iIdx = info.start + (PRE_VOWELS.has(word[info.start]) ? 1 : 0);
            /* 共享丛（มาตรการ/ศัตรู 型）只有前音节罗马音真带该 coda 才计 cf，
               否则 ตะกร้า/ไหว้พระ 型伪共享会把丛首字母吞进前音节切片 */
            var sharedCluster = si > 0 && info.start < parse[si - 1].end;
            var sharedCodaOk = !sharedCluster || plainRoman(romanSyllables[si - 1]).endsWith(finalSoundLetter(info.initial[0]) || "\0");
            cfOk = sharedCodaOk && info.initial[1] !== "ว" &&
                   word.slice(info.start, info.end).indexOf(KARAN) < 0 &&
                   !(info.initial[1] === "ร" && word[iIdx + 2] === "ร") &&
                   !(info.initial[1] === "ร" && romanOnsets[si + 1] === "r");
          } else if (info.silent_r) {
            /* 裸音节静音 ร（ทรหด 型）是 S4a ร 起下一音节，不计；
               一字两用共享（โทรศัพท์/พิจารณา）ร 实为下一音节声母，不计；
               下一音节罗马音 r 起头同理 */
            var nxCf = parse[si + 1];
            cfOk = (!info.bare || /[ะัาิีึืุูเแโใไำฤ]/.test(word.slice(info.start, info.end))) &&
                   !(nxCf && nxCf.start < info.end) && romanOnsets[si + 1] !== "r";
          }
          if (cfOk) cf += 1;
          var nxFf2 = parse[si + 1];
          var fakeSharedFinal = info.final && nxFf2 && nxFf2.start < info.end && nxFf2.initial &&
            nxFf2.initial.length === 2 && nxFf2.initial[0] === info.final &&
            !plainRoman(romanSyllables[si]).endsWith(finalSoundLetter(info.final) || "\0");
          /* ff2 尾音落位只认罗马音段真带 coda（2026-12-15 3000表审查）：旧口径无条件计尾音，
             โทรศัพท์/ผู้สมัคร/ค่าโดยสาร/หน้าจอ 型把下一音节声母吸作本音节尾音靠 ff2 胜出
             （โทร-ร-ศัพท์、ผู้ส-ส-มัคร、หน้าจ-อ），罗马音段根本无该 coda。真 coda 由 ff 计，
             ff2 只作 implicit_final（-ำ/รร 隐含尾）的平局计数 */
          if (info.implicit_final && !fakeSharedFinal) ff2 += 1;
          if ((info.final && info.final !== "อ") || info.implicit_final) {
            /* final=อ 是桥接候选（analyzeSlice 入口归零），不计 ff——否则
               [ทำอ/ยู่] 型伪尾会靠 ff 压过 [ทำ/อยู่]（กำลังทำอยู่）。
               尾音计分一律以罗马音段真带 coda 为据（2026-12-11 #731
               同型排查：旧口径非重切尾音无条件计 ff，ศีร/โทร/โปร 型
               罗马音无 n 尾、ร 却被标「浊尾 ร /n/」全靠 ff 压过
               静音/丛解析；重切型原已如此，现推广到全部尾音。
               coda 备选与 splitRomanParts 同口径：ง→ŋ、ย→i、ว→o/u、
               ม→n、ฟ→f、ล→l/w、ส→s、จ→d、ด→k） */
            var finEff = info.final || info.implicit_final;
            var fsnd = finalSoundLetter(finEff), plainSi = plainRoman(romanSyllables[si]);
            var codaAlts = fsnd ? [fsnd] : [];
            if (finEff === "ง") codaAlts.push("ŋ");
            if (finEff === "ย") codaAlts.push("i");
            if (finEff === "ว") codaAlts.push("o", "u");
            if (finEff === "ม") codaAlts.push("n");
            if (finEff === "ฟ") codaAlts.push("f");
            if (finEff === "ล") codaAlts.push("l", "w");
            if (finEff === "ส") codaAlts.push("s");
            if (finEff === "จ") codaAlts.push("d");
            if (finEff === "ด") codaAlts.push("k");
            if (finEff === "ย") codaAlts.push("y");
            if (finEff === "ว") codaAlts.push("w");
            for (var cai = 0; cai < codaAlts.length; cai++) if (plainSi.endsWith(codaAlts[cai])) { ff += 1; break; }
          }
        }
        if (!best || tm > best.tm || (tm === best.tm && om > best.om) ||
            (tm === best.tm && om === best.om && ff > best.ff) ||
            (tm === best.tm && om === best.om && ff === best.ff && cf > best.cf) ||
            (tm === best.tm && om === best.om && ff === best.ff && cf === best.cf && ff2 > best.ff2) ||
            (tm === best.tm && om === best.om && ff === best.ff && cf === best.cf && ff2 === best.ff2 && rf > best.rf)) best = { parse: parse, tm: tm, om: om, rf: rf, ff: ff, cf: cf, ff2: ff2 };
      }
      if (DFS_BUDGET.aborted || !best) { DFS_BUDGET = null; return null; }
      attributeLedClasses(best.parse);
      DFS_BUDGET = null;
      return { parse: best.parse, toneMatches: best.tm, onsetMatches: best.om, noRoman: false };
    }
    /* 无罗马音：结构启发式打分（越高越像真实读法） */
    var bestParse = null, bestScore = -Infinity;
    for (var k = 1; k <= word.length; k++) {
      if (DFS_BUDGET.aborted || (Date.now() - DFS_BUDGET.t0) > 4000) { DFS_BUDGET = null; return null; }
      var ps = dfsParses(word, k);
      if (DFS_BUDGET.aborted) { DFS_BUDGET = null; return null; }
      for (var qi = 0; qi < ps.length; qi++) {
        if ((qi & 31) === 0 && (Date.now() - DFS_BUDGET.t0) > 4000) { DFS_BUDGET.aborted = true; break; }
        var p0 = ps[qi], sc = -0.5 * p0.length;
        for (var sj = 0; sj < p0.length; sj++) {
          var inf = p0[sj];
          if (inf.final && inf.final !== "อ") sc += 3; /* final=อ 是桥接候选（analyzeSlice 入口归零），不给尾音加分——否则 เหลือ/หรือ 型元音成分 อ 被抢作喉塞尾（前引块档1-⑥） */
          if (inf.terminal_tr_silent) sc += 8; /* 词末 -ตร：优先实际 ต=/t/ 尾、 ร 静音，避免误读成 ร=/n/ */
          if (inf.final === "อ") sc -= 8;
          if (inf.bare && inf.final === "ว") sc -= 12; /* 桥接 อ 作真尾音的合并（ออะ 型）无罗马音时重罚：它不是真音节尾 */
          if (inf.bare && !inf.final) sc -= 5;
          else if (inf.bare) sc -= (inf.final && "สศษ".indexOf(inf.final) >= 0 && sj > 0 && word.slice(p0[sj - 1].start, p0[sj - 1].end).indexOf("อ") >= 0) ? 3 : 1;
          else sc += 2;
          if (inf.via_silent_mid) sc -= (!inf.bare && (function(){var sl=word.slice(inf.start,inf.end),ki=sl.indexOf(KARAN);return (ki>=0&&sl[ki+1]===inf.final&&ki+2===sl.length)||sl.endsWith('มารถ')||sl.indexOf('อ'+inf.final)>=0||sl.indexOf('ทธ')>=0 /* พุทธ 型 ท 静音+ธ 尾巴利正形 */ /* ็อย 型 อ 是元音载体非静音辅音（ผ็อย/ผล็อย） */ /* นิยม 型 ย 声母+ม 尾合并候选免罚，ทศนิยม */;})() /* 静音 ร+ต/ถ 尾是巴利正形（สามารถ มารถ）免罚 */) ? 0 : 14; /* 静音中辅音只认การันต์标记者（ฟิล์ม/การ์ด型）免罚；无 ์ 的中辅音是下一音节声母，吞作静音合并两音节（ชา-ชน/วา-คม/เท-พม 型）重罚，2026-12-15 新闻10错。旧口径词末一律免罚是 ชาชน/วาคม/ยากรณ์ 合并根因 */
          if (inf.force_mid) sc -= 2;
          /* 隐含 ออ 变体（裸音节长变体，บดี 型）无罗马音时降权：它是带罗马音
             拟合用的候选，无罗马音场合不得靠它把丛/尾拆成独立音节凑分 */
          if (inf.bare && inf.vowel_long && !inf.final) sc -= 4;
          /* วา 合并候选（ว 作核音 + า）无罗马音时降权：ตวาด / ถวาย 实为
             ตะ-วาด / ถะ-วาย 拆读；ส นำ 的 สว 是巴利借词准丛（สว่าง / สวรรค์），
             数据与读法都认合并，豁免 */
          if (inf.wa_merge && inf.initial !== "ส") sc -= 8;
          /* รร 位置规则命中的音节强奖励：不用它，รร 常被拆成「กะ+รม」式错切（กรรม→gam 须胜过 ka-rom） */
          if (inf.rr_an || inf.rr_final) sc += 10;
          /* ร 尾 ออน 型（S4b）奖励：ละคร/นคร 的 คอน/มอน 须胜过「ลัค+ร默」式单音节错切 */
          if (inf.implicit_or) {
            var prevOr = sj > 0 ? p0[sj - 1] : null;
            if (inf.initial === "ว" && prevOr && prevOr.bare && !prevOr.final) sc -= 4;
            else if (inf.end === word.length && sj > 0 && "ตชท".indexOf(inf.initial) >= 0) sc -= 14; /* 词末 ตร/ชร/ทร（บัตร/บุตร/มิตร/เพชร/เมตร/สมุทร 的 มุ-ทร）多为静音 ร 或尾音，不是 ออน 音节 */
            else sc += (word.slice(inf.start, inf.end) === "คร" && sj > 0 && word[p0[sj - 1].start] === "น") ? 16 : 6;
          }
          if (!inf.implicit_or && inf.bare && inf.final === "ร" && inf.end === word.length && "ตช".indexOf(inf.initial) >= 0) sc -= 6; /* 词末裸 ตร/ชร（เมตร）同降权 */
          /* 假复合（S2）成丛奖励：จร/สร/ศร/ซร 成单音节须胜过拆成两个轻音节 */
          if (["จร", "สร", "ศร", "ซร"].indexOf(inf.initial) >= 0) sc += 6;
          /* 真丛成丛奖励（2026-12-11 #731 同型）：โปร/โทร/ใคร 型无罗马音时
             丛解析须胜过单声母+「ร 作 /n/ 尾」伪解析（尾音 +3 的便宜）；
             สก/สต/สป 已有 D5 降权、不在此列 */
          if (inf.initial && inf.initial.length === 2 && TRUE_CLUSTERS.has(inf.initial) &&
              ["สก", "สต", "สป"].indexOf(inf.initial) < 0 &&
              (inf.initial[1] !== "ว" || /[ะาเแโใไ]/.test(word.slice(inf.start, inf.end))) &&
              !(inf.initial[1] === "ร" && word[inf.start + (PRE_VOWELS.has(word[inf.start]) ? 1 : 0) + 2] === "ร")) sc += 4;
          /* 辅音+ร→ออ 拆分（S4a）奖励：มรดก=มอ-ระ-ดก 须胜过「มร」合并成一音节 */
          if (inf.or_split) {
            var nxOr = word[inf.end + 1] || "";
            var nxSegOr = sj + 1 < p0.length ? p0[sj + 1] : null;
            var orBad = (nxSegOr && nxSegOr.bare && nxSegOr.final) || (nxSegOr && nxSegOr.final && nxSegOr.tone_mark && 'อมบ'.indexOf(inf.initial) < 0) || (nxSegOr && nxSegOr.final && TRUE_CLUSTERS.has(inf.initial+'ร') && /[ิึุ]/.test(word.slice(nxSegOr.start,nxSegOr.end)) && p0.length<=2) /* ขริบ/ขรึม 丛读正形，or_split 误拆 */ || /* ฝรั่ง ฝอ-รั่ง 型：下一音节带调+尾且非 อ/ม/บ 起头，or_split 多为误拆 */ /* 下一音节带写出元音+尾（มรสุม สุม/อร่อย ร่อย）是 or_split 正形，不算坏；裸+尾（ทรง รง）才坏，2026-12-15 新闻10错 */
              (inf.initial === "อ" && sj > 0 && word[p0[sj - 1].start] === "เ") ||
              word[inf.end + 1] === KARAN || word[inf.end + 2] === KARAN ||
              "่้๊๋าูุำเแโใไ".indexOf(nxOr) >= 0 ||
              (nxOr === "อ" && CONSONANTS.has(word[inf.end + 2] || "")) ||
              (TRUE_CLUSTERS.has(inf.initial + "ร") &&
               (PRE_VOWELS.has(word[inf.start]) || "ะาั".indexOf(nxOr) >= 0 ||
                ("กคปพตทศสดฟ".indexOf(inf.initial) >= 0 && "ิีึืุู".indexOf(nxOr) >= 0) ||
                ("กคปพต".indexOf(inf.initial) >= 0 && CONSONANTS.has(nxOr))));
            sc += orBad ? -12 : 8;
          }
          /* D5（2026-12-09）：ส+塞音表外丛（สก/สต/สป）无罗马音路径降权——库内此类
             起头词全是拆读、无一真丛，丛候选把 สกี/สตางค์/สปา 胡读成单个 5 声丛音节 */
          if (inf.initial === "สก" || inf.initial === "สต" || inf.initial === "สป") sc -= 18;
          if (inf.initial === "ผล" && word.slice(inf.start).indexOf("ผลิต") === 0) sc -= 14;
          if (inf.initial === "พล" && (word.slice(inf.start).indexOf("พลัง") === 0 || word.slice(inf.start).indexOf("พละ") === 0)) sc -= 14;
          if (inf.initial === "สร" && word.slice(inf.start).indexOf("สรุป") === 0) sc -= 14;
          if (inf.initial === "จร" && word.slice(inf.start).indexOf("จริย") === 0) sc -= 14;
          if (inf.final === "ร" && word.slice(inf.start, inf.end) === "จาร" && word.slice(inf.end).indexOf("ณา") === 0) sc -= 12;
          if (inf.final === "ค" && inf.bare && !inf.tone_mark && sj + 1 < p0.length && "ณต".indexOf((p0[sj + 1].initial || "").charAt(0)) >= 0) sc -= 12; /* 只罚裸音节 ค 尾（ลัค-ณ 型伪尾）；带写出元音的 ภาค-ใต้/ภาค-ตะวันออก ค 是真尾音，旧口径误罚致 ภา-คะ-ใต้，2026-12-15 新闻10错 */
          if (inf.final === "ก" && inf.bare && word.slice(inf.end).indexOf("ฎา") === 0) sc -= 12;
          if (inf.start === 0 && !inf.or_split && (inf.end === 2 || inf.end === 3) && word.slice(0, 3) === "กรก") sc -= 16;
          /* 真丛+写出元音（ประตู/กระดอง/พลาซ่า 型）强奖励；丛+ิ 型
             （บริโภค/ปริญญา 拆读）不给，靠 or_split 口径区分 */
          if (inf.initial && inf.initial.length === 2 && TRUE_CLUSTERS.has(inf.initial) &&
              /[ะาเแโใไ]/.test(word.slice(inf.start, inf.end))) {
            var prevCOr = sj > 0 ? p0[sj - 1] : null;
            if (prevCOr && !prevCOr.final && prevCOr.initial !== "อ" && word.slice(prevCOr.start, prevCOr.end).slice(-1) === "อ" && inf.initial[1] === "ร" && word.slice(inf.start, inf.end).indexOf("ะ") >= 0) sc -= 10;
            else sc += 6;
          }
          /* 词中裸音节插入读（อารบิก ระ/ไสยศาสตร์ ยะ/กัลปพฤกษ์ ปะ 型）：梵巴借词
             辅音集、非首非末、下一声母不同、全词无声调符时按隐含 อะ 插入读 */
          if (sj > 0 && sj < p0.length - 1 && inf.bare && !inf.final &&
              inf.start === p0[sj - 1].end && !/[่้๊๋]/.test(word) &&
              p0[sj + 1].initial &&
              ((p0[sj - 1].bare && "ปรคต".indexOf(inf.initial) >= 0) ||
               (inf.initial === "ย" && /[ใไ]/.test(word.slice(p0[sj - 1].start, p0[sj - 1].end)) && p0[sj + 1].initial[0] === "ศ") ||
               (inf.initial === "ร" && p0[sj - 1].initial === "อ" && p0[sj + 1].initial[0] === "บ"))) sc += 9;
          /* 静音尾吞字轻罚（อารมณ์ 误作 aan 型）；การันต์ 本身是正字法常态 */
          if (inf.silent_tail) sc -= 2;
          /* 专业词切分（2026-12-15）：词中裸单声母+尾音（คา-บส-มุ、หิ-นช-นวน 型跨音节贪婪吞并）重罚——
             真闭音节词中多带写出元音（คาบ/หิน），裸 C+尾只在词尾（ดก 型）或丛声母（กรด）成立 */
          if (inf.bare && inf.final && "สชซศษ".indexOf(inf.final) >= 0 && inf.initial && inf.initial.length === 1 && inf.initial !== "อ" && !TRUE_CLUSTERS.has(inf.initial + inf.final) /* อ 声母裸闭音节合法（อบรม/อดทน） */ && sj < p0.length - 1 && !inf.rr_final && !inf.implicit_or) sc -= 10; /* 只罚擦音尾裸闭音节（บส/นช 型吞并）；裸+塞音/浊尾是隐含 โอะ 闭音节常态（กก/ตก/รถ/คน/ดง），不罚（全库抽样实测） */
          /* 词中裸丛无尾（กร-ดอ、โลก-กร้-อน 型）重罚：真丛音节带写出元音（กระ/ตระ/ร้อน 的 รอ） */
          if (inf.bare && !inf.final && inf.initial && inf.initial.length === 2 && TRUE_CLUSTERS.has(inf.initial) && sj > 0 && (sj === p0.length - 1 || inf.tone_mark)) sc -= 8; /* 词末裸丛（มุ-ทร 型）或带调裸丛（กร้ 型）；词中 ตระ/กระ 型裸丛是隐含 อะ 合法音节，不罚 */
          if (inf.bare && inf.final && inf.initial && inf.initial.length === 1 && TRUE_CLUSTERS.has(inf.initial + inf.final) && sj > 0) sc -= 8;
          if (sj > 0 && inf.initial && inf.initial.length === 2 && TRUE_CLUSTERS.has(inf.initial) && "บคด".indexOf(inf.initial[0]) >= 0 && "รล".indexOf(inf.initial[1]) >= 0 && (inf.final || (p0[sj + 1] && p0[sj + 1].bare && !p0[sj + 1].final)) && !p0[sj - 1].final && (p0[sj - 1].vowel_long || p0[sj - 1].pre_light) && !p0[sj - 1].tone_mark && inf.start === p0[sj - 1].end) sc -= 24; /* 丛声母吞前音节尾音（กรอ-บรูป/โช-คลาภ型） */
          if (inf.final === "ส" && sj < p0.length - 1 && p0[sj + 1].initial && p0[sj + 1].initial.length === 1 && "บกตป".indexOf(p0[sj + 1].initial) >= 0 && (inf.vowel_long || inf.bare)) sc -= 12; /* ส 轻音节被前音节吸作尾音（ไม่ส-บาย/เป๋าส-ตางค์型） */
          if (inf.bare && inf.final === "ส" && inf.initial && "มนรล".indexOf(inf.initial) >= 0 && sj > 0 && sj < p0.length - 1) sc -= 10; /* 裸响音+ส 伪闭音节（นา-มส-ส-กุล型） */ /* 裸丛字面拆成声母+尾音的伪音节（มุ-ทร 的 ท+ร、บั-ตร 型） */
          /* 一音节两核音重罚（โบรอน โ+อ、แพลทิ แ+ิ、ลูมิ ู+ิ、ลิฟอร์ ิ+อ 型合并吞并）：
             เ-ีย/เ-ือ/เ-ิ/เ-า 是单核双元音，不计第二核 */
          var slNuc = word.slice(inf.start, inf.end).replace(/[ตทมธ][ิุ]$/, ""); /* 静音 ิ/ุ（ชาติ/เหตุ/ธาตุ 型）不算第二核；แพลทิ/ลูมิ 型靠覆写表 */
          var nuc = (PRE_VOWELS.has(slNuc[0]) ? 1 : 0) + (slNuc.match(/[ิีึืุูา]/g) || []).length;
          if (slNuc[0] === "เ" && /[ีืิาอ]/.test(slNuc)) nuc -= 1; /* เ-ีย/เ-ือ/เ-ิ/เ-า/เ-อ(เออ เจอร์/เทอร์ 型) 均单核 */
          if (slNuc.indexOf("อ") > 0 && !(inf.final === "อ" && slNuc.endsWith("อ")) && slNuc.indexOf("ื") < 0 && !(slNuc[0] === "เ" && /[ืี]/.test(slNuc))) nuc += 1; /* -ือ/เ-ือ/เ-ีย 的 อ 是双元音尾段（มือ/เกลือ/เนื้อ），不算第二核 */
          if (nuc >= 2) sc -= 10;
          if (sj > 0 && !p0[sj - 1].final && word.slice(inf.start, inf.end) === "อะ" && (word[p0[sj - 1].start] === "เ" || /[ีืั]$/.test(word.slice(p0[sj - 1].start, p0[sj - 1].end)))) sc -= 12;
          /* 词中丛+ออ+声调符+浊尾（โล-กร้อน 型把前音节尾音 ก 吞作丛首）降权：
             真丛此型多居词首（กล้อง），词中多为复合词边界（โลก-ร้อน） */
          if (sj > 0 && inf.initial && inf.initial.length === 2 && TRUE_CLUSTERS.has(inf.initial) && inf.tone_mark && inf.final && SONORANT_FINALS.has(inf.final) && slNuc.indexOf("อ") > 0 && word[p0[sj - 1].start] === "โ" && !p0[sj - 1].final) sc -= 6; /* 只罚 โล-กร้อน 型，前音节 โ 开音节；พร้อม/กล้อง 型真丛不罚 */
          /* 辅音+ฤ 核音节（วิกฤตการณ์ กฤต、กัลปพฤกษ์ พฤกษ์ 型）优先于 ฤ 自成节 */
          if (inf.nucleus_rue && inf.initial && inf.initial.length === 1) sc += 10;
          /* แฮป 型借词短读：ฮ+แ+塞音尾短死变体优先 */
          if (inf.initial === "ฮ" && !inf.vowel_long && inf.final && STOP_FINAL_CLASS[inf.final] &&
              word[inf.start] === "แ") sc += 4;
          if (inf.live && inf.vowel_long) sc += 1;
          var ok = inf.onset_key || inf.initial[0];
          if (consonantClass(ok) !== inf.cls && inf.initial !== "อย" &&
              !(inf.initial.length === 2 && inf.initial[0] === "ห")) sc -= 1;
        }
        /* 共享尾音插入音节（ศาสนา/ผลไม้/รสนิยม/อุตรดิตถ์ 型）：尾音字母同时作
           下一裸音节声母、且后面还有音节时强奖励；词末共享不给（尾音就是尾音） */
        for (var rj = 1; rj < p0.length; rj++) {
          var rp = p0[rj - 1], rc = p0[rj];
          if (rp.bare && rp.final && SONORANT_FINALS.has(rp.final) && !rp.rr_an && !rp.rr_final && rc.initial === "อ" && rc.start === rp.end) sc -= 6;
          if (rp.rr_final && rc.start < rp.end && rc.initial === rp.final && !rc.final && (word.slice(rc.start, rc.end) === rc.initial + "ะ" || (rj < p0.length - 1 && rc.bare && "มถ".indexOf(rc.initial) >= 0))) sc += 12;
          else if (rj < p0.length - 1 && rc.start < rp.end && !rp.via_silent_mid && rp.final && rp.initial && rp.initial.length === 1 && !(rj > 1 && rp.bare && SONORANT_FINALS.has(rp.initial)) && rc.initial === rp.final && rc.bare && !rc.final &&
              word[rp.start] !== "ไ" && word[rp.start] !== "ใ" &&
              !(rp.bare && rc.initial === "ข") &&
              !(rp.bare && "งนบ".indexOf(rp.initial) >= 0 && rc.initial === "ส") &&
              !(rp.bare && rc.initial === "ต" && p0[rj + 1].initial[0] === "ร") && /* โดยตรง 不得把 ยต 拆成共享 ต+ร */
              !(rc.initial === "ต" && p0[rj + 1].initial === "ร" && p0[rj + 1].bare && !p0[rj + 1].final && rj + 1 === p0.length - 1) && /* บัตร/บุตร/มิตร 词末 ต+ร 不走共享插音 */
              ["สน","สก","ศก","ศจ","ศว","ตภ","ษฎ","พย","ลป","ลม","ตร","ตก","ตน","กส","รค","ฐน","ฐบ","มด","มช","สจ","สด","กต","ตว","ทย","ธย","ฒน","กช","ณภ","ชว","ชบ","ลธ","ลจ","มก","มศ","ตศ","ทศ","ขค","ปก"].indexOf(rc.initial + (p0[rj + 1].initial ? p0[rj + 1].initial[0] : "")) >= 0 &&
              !(rc.initial === "ร" && word.slice(rp.start, rp.end).indexOf("า") >= 0) &&
              word.slice(rc.start, rc.end).indexOf(KARAN) < 0 &&
              p0[rj + 1].initial && p0[rj + 1].initial[0] !== rc.initial &&
              "อฤหฟล".indexOf(p0[rj + 1].initial[0]) < 0 &&
              !(p0[rj + 1].bare && word.slice(p0[rj + 1].start, p0[rj + 1].end).indexOf(KARAN) >= 0) &&
              !(rc.initial === "ก" && /[ั็]/.test(word)) &&
              !(rc.initial === "ก" && p0[rj + 1].initial[0] === "ร" && PRE_VOWELS.has(word[p0[rj + 1].start])) &&
              !(rc.initial === "ม" && word.slice(rp.start, rp.end).indexOf("รร") < 0) &&
              (!/[่้๊๋]/.test(word) || rc.initial === "ล")) sc += 12;
          else if (rc.start < rp.end && !(rc.initial && rc.initial.length === 2 &&
              rc.initial[0] === rp.final && TRUE_CLUSTERS.has(rc.initial))) sc -= 6;
          if (rc.start < rp.end && rp.final === "ต" && word.slice(rc.start, rc.end) === "ติ" &&
              word.slice(rp.start, rp.end).indexOf("ั") >= 0 && rj < p0.length - 1) sc += 18; /* -บัติ- 共享 ต+ิ 无罗马音奖励（อุบัติเหตุ型），抵通用共享罚 */
          if (rc.start < rp.end && rp.final && rc.initial && rc.initial.length === 2 &&
              rc.initial[0] === rp.final && TRUE_CLUSTERS.has(rc.initial) && !rc.tone_mark &&
              !rp.bare && !rp.via_silent_mid && !rp.tone_mark &&
              word[rp.start] !== "ไ" && word[rp.start] !== "ใ" && word[rp.start] !== "แ" &&
              !/[ีึืุูำ]/.test(word.slice(rp.start, rp.end)) &&
              rc.initial[1] !== "ว" && !(rc.initial === "บร" && rc.bare) && !(rc.initial === "ทร" && trSRead(word, rc)) &&
              (rj === p0.length - 1 || rp.vowel_long || (rp.final === "ต" && rc.initial === "ตร" && word.slice(rp.start, rp.end).indexOf("ิ") >= 0))) sc += (rc.initial === "ตร" || rc.initial === "ศร" || !rp.vowel_long) ? (rc.bare ? ((p0[rj + 1] && p0[rj + 1].vowel_long) ? 12 : 6) : 14) : -12;
          if (rc.start < rp.end && rc.initial && rc.initial.length === 2 && !rc.final && p0[rj + 1] && p0[rj + 1].bare && !p0[rj + 1].final && p0[rj + 1].initial && p0[rj + 1].initial.length === 1) sc -= 18; /* 共享丛撕掉下一词尾音（โชค-คลา-ภ/กรอบ-บรู-ป型） */
        }
        /* D1（2026-12-09）：独立领读（อักษรนำ 双写型）无罗马音打分——领读的书面签名：
           领字是单辅音裸轻音节（隐含 อะ、无尾）、被领声母字母紧贴领字（cu.start 恰为
           pv.end）、被领为单音低声母且带尾或同为裸轻音节（写全的开音节长元音如
           สมาชิก 的 มา 不算被领）、解析取了变调类（A）。领字高类给分；领字中类仅
           被领为闭音节时给（中类领读的开音节声调与本类同为平调，不必变调）。
           สมุด/ตลาด/ขนม/ฉลาด/ขนาด/ถนน/สนุก/สลาย/สนาม 靠它归正 */
        for (var lj = 1; lj < p0.length; lj++) {
          var pv = p0[lj - 1], cu = p0[lj];
          if (!pv.light_a || pv.final || !pv.initial || pv.initial.length !== 1) continue;
          if (lj >= 2 && pv.start < p0[lj - 2].end) continue;
          if (cu.start !== pv.end) continue;
          if (word.charAt(cu.start) !== (cu.initial || "").charAt(0)) continue; /* 被领音节不得带前置元音（ขโมย 的 โมย 是写全的独立音节） */
          var pvCls = consonantClass(pv.initial);
          if (pvCls !== "A" && pvCls !== "B") continue;
          if (!cu.initial || cu.initial.length !== 1) continue;
          if ("งญณนมยรลวฬ".indexOf(cu.initial) < 0) continue;
          if (cu.cls !== "A") continue;
          var pvRecutA = pvCls === "A" && lj >= 2 && pv.start < p0[lj - 2].end;
          if (!cu.final && !cu.bare && !(pvCls === "A" && word.charAt(cu.end - 1) === "ะ") && !(pvRecutA && cu.initial === "น")) continue;
          if (cu.bare && pv.bare) continue; /* 插入音节序列（อุตรดิตถ์ ตะ-ระ）按本类读，不借领读类 */
          /* 领读分分档（2026-12-15 专业词）：高类领字 9（สมุทร 的 ส 领 มุด）；อ 领字且前音节带尾 9（กรด-อะ-นิน）；
             中类领字按原口径 6（ตลาด 型）；中类+被领活音节无符不给（มากมาย 的 ก 伪领 มาย 型） */
          var ledBonus = 0;
          if (pvCls === "A") ledBonus = cu.final ? 9 : 6; /* 被领开音节（ขอโท-ษ-นะ 型）不给 9 分 */
          else if (pv.initial === "อ" && lj >= 2 && p0[lj - 2].final) ledBonus = 9;
          else if (!cu.live || cu.tone_mark) ledBonus = 6;
          if (pvCls === "B" && cu.tone_mark === "้") ledBonus = 0; /* โล-ก-ร้อน 型伪领读 */
          if (cu.initial === "ร" && "ตดบปก".indexOf(pv.initial) >= 0) ledBonus = 0; /* ส-ต-รอนเชียม 型真丛拆分 */
          if (TRUE_CLUSTERS.has(pv.initial + cu.initial) || pv.initial + cu.initial === "อย") ledBonus = 0; /* กวี 型丛声母、อย่าง 的 อย 不是领读 */
          sc += ledBonus;
        }
        /* D1 附带（§60 标注的 หร- 4 错同源）：ห นำ 单音节候选加分；ห 的 or_split 候选
           在 หร- 结构下倒罚——หรา/หรู/หราด 无罗马音时「ห+ออ、ร 起下音节」原本压过 ห นำ */
        for (var hj = 0; hj < p0.length; hj++) {
          var hf = p0[hj];
          if (hf.initial && hf.initial.length === 2 && hf.initial.charAt(0) === "ห" && H_NAM_SECOND.has(hf.initial.charAt(1))) sc += 6;
          if (hf.or_split && hf.initial === "ห") sc -= 16;
        }
        /* 新闻10错通用规则（2026-12-15）：①前置元音开音节（เท）+ 裸闭音节（พม）：
           裸音节声母本可作前音节尾音（เทพ）、其尾音又是响音时，多为复合词边界误切
           （กรุงเทพ-มหา 的 เท-พม），重罚；带写出元音的下一音节（เสนอ นอ/เมษายน ษา）不罚。
           ②开长元音无调音节（ควา）后 or_split 响音（ม+ร）：该响音本可作前音节尾音
           （ความ-ระมัด），or_split 插入读重罚；词首 or_split（มรสุม/บริษัท）无前音节不罚。
           ③裸轻音节+ร 声母写出元音音节（ปะ-ริ/ตะ-ราย 型巴利复合签名）奖励，
           但前音节开长无调且裸声母可作其尾音时不给（ภา-คะ-ใต้ 型伪插入） */
        for (var pj = 0; pj < p0.length; pj++) {
          var pc = p0[pj], pn = p0[pj + 1], pp = p0[pj - 1];
          if (pn && pc.pre_light && !pc.tone_mark && pn.bare && pn.final && SONORANT_FINALS.has(pn.final) &&
              pn.initial && pn.initial.length === 1 && "กขคฆดจชซฎฏฐฑฒตถทธศษสบปพฟภ".indexOf(pn.initial) >= 0) sc -= 14;
          if (pc.or_split && pp && !pp.final && pp.vowel_long && pc.initial &&
              "งนมรลยว".indexOf(pc.initial) >= 0) sc -= 14; /* 带调开长音节后同理（อย่าง-รวดเร็ว อย่า-งอ/ต้อน-รับ ต้อ-นอ 型伪插入） */
          if (pc.or_split && pp && pp.light_a && !pp.final) sc -= 14; /* 裸轻音节后 or_split（คน-รวย คะ-นอ/รวบ-รวม รวะ-บอ 型）：该辅音多为前音节尾音 */
          if (pc.light_a && !pc.final && pc.initial && pc.initial.length === 1 &&
              "ตป".indexOf(pc.initial) >= 0 && pn && pn.initial === "ร" && !pn.bare &&
              (/ิ/.test(word.slice(pn.start, pn.end)) || (pn.final === "ย" && word.slice(pn.start, pn.end).indexOf('า') >= 0)) &&
              word.length >= 6 && !/[่้๊๋]/.test(word) &&
              !(pp && !pp.final && pp.vowel_long && !pp.tone_mark)) sc += 10;
          /* 长元音+塞音尾+多字静音尾（ยา-กรณ์ 合并成 ยากรณ์ 型）重罚：
             静音尾吞 รณ์ 两辅音不合正字法，กรณ์ 应自成音节；จันทร์ 核音短 ั 不罚 */
          if (pc.silent_tail && pc.vowel_long && pc.final && STOP_FINAL_CLASS[pc.final] &&
              pc.end - pc.start >= 5 && word.slice(pc.start, pc.end).indexOf(KARAN) >= 0 &&
              pc.end === word.length && pj > 0 && word.slice(pc.end-3,pc.end) === 'รณ์') sc -= 14;
          /* 词末裸轻音节+前音节滑音尾（นิย-มะ/หาน-นะ 型）：响音本为下一音节声母带尾
             （นิ-ยม/หา-นะ），裸读重罚；อิสระ ระ 前音节无尾不罚 */
          if (pc.light_a && !pc.final && pj === p0.length - 1 && pp && (pp.final === "ย" || pp.final === "ว") &&
              pc.initial === "ม") sc -= 12; /* นะ 词末裸读正形（บาย-นะ）不罚，只罚 มะ 型 */ /* ร้อย-ละ 型 ละ 裸读正形不罚 */
          /* 裸轻 มะ 前接长元音+塞音尾（ส-มาค-ม 型，2026-12-16 新闻检查）：
             该塞音本应起下一音节作声母、ม 作其尾音（สะ-มา-คม），
             把塞音收成前音节尾、ม 裸读 มะ 是伪切分，重罚；
             ธรรมะ/สัจธรรมะ 前音节响音尾 ม 不罚，อมตะ ตะ 非 ม 不罚 */
          if (pc.light_a && !pc.final && pc.initial === "ม" && pp && pp.vowel_long &&
              pp.final && STOP_FINAL_CLASS[pp.final] && !pp.tone_mark) sc -= 12;
          /* 共享裸丛 ดร（มัด-ดระ 型）：ดร 本族词几乎不作真丛（ดรุณ ดะ-รุน），
             共享 ด 多为前音节尾音+ระ 拆读（ระมัด-ระวัง）；มาตร-ตระ 型 ตร 不罚 */
          if (pc.initial === "ดร" && pc.light_a && pp && pc.start < pp.end) sc -= 16;
          /* 丛音节短 ิ + 下一裸闭音节（ปริ-มณ 型）：ปะ-ริ-มน 巴利前缀拆读优先于丛合并；
             คลินิก 下一音节带写出元音（นิก）不罚，พริก 词末带尾不罚 */
          if (pc.initial && pc.initial.length === 2 && TRUE_CLUSTERS.has(pc.initial) &&
              /ิ/.test(word.slice(pc.start, pc.end)) && !pc.final && pn && pn.bare && pn.final) sc -= 10;
          /* 前音节响音尾闭合 + 词末丛+长元音+ย/ว 滑音尾（อัน-ตราย 型）：
             ตะ-ราย 拆读优先；อินทรี/มนตรี 丛无滑音尾、สงกรานต์ 塞音尾，不罚 */
          if (pp && pp.final && SONORANT_FINALS.has(pp.final) && pc.initial && pc.initial.length === 2 &&
              pc.initial === "ตร" && pc.vowel_long && (pc.final === "ย" || pc.final === "ว") &&
              pj === p0.length - 1) sc -= 10;
        }
        /* ทร→ซ 命中（整词或首音节，D6）：强奖励「ทร 成单音节丛」的解析、强罚「ท+ร 拆开」的解析 */
        var trWhole = TR_S_WORDS.has(word);
        var trFirst = !trWhole && trSRead(word, { start: 0 });
        for (var tj = 0; tj < p0.length; tj++) {
          var trSliceHit = TR_S_WORDS.has(word.slice(p0[tj].start, p0[tj].end));
          if (p0[tj].initial === "ทร" && (trWhole || (trFirst && p0[tj].start === 0) || trSliceHit)) sc += 30;
          else if (p0[tj].initial === "ท" && tj + 1 < p0.length && (p0[tj + 1].initial || "").charAt(0) === "ร") {
            if (trWhole || (trFirst && p0[tj].start === 0) || TR_S_WORDS.has(word.slice(p0[tj].start, p0[tj + 1].end))) sc -= 30;
          }
        }
        if (sc > bestScore) { bestScore = sc; bestParse = p0; }
      }
    }
    if (!bestParse) return null;
    attributeLedClasses(bestParse);
    if (bestParse && bestParse.length > 1) {
      var SON_LED = "งญณนมยรลวฬ";
      for (var li = 1; li < bestParse.length; li++) {
        var lpv = bestParse[li - 1], lcu = bestParse[li];
        if (!lpv || !lcu) continue;
        if (!lpv.light_a || lpv.final || lpv.implicit_final || !lpv.initial || lpv.initial.length !== 1) continue;
        if (lcu.start !== lpv.end) continue;
        if (li >= 2 && lpv.start < bestParse[li - 2].end) continue;
        if (word.charAt(lcu.start) !== (lcu.initial || "").charAt(0)) continue;
        var lpvCls = consonantClass(lpv.initial);
        if (lpvCls !== "A" && lpvCls !== "B") continue;
        if (!lcu.initial || lcu.initial.length !== 1 || SON_LED.indexOf(lcu.initial) < 0) continue;
        if (consonantClass(lcu.initial) !== "C") continue;
        if (!lcu.final && lcu.bare && lpv.bare) continue;
        if (!lcu.final && lcu.live && !lcu.tone_mark) continue;
        if (!lcu.final && !lcu.bare && lpvCls === "B") continue; /* 中类领字+开音节写出元音（ปะ-ริ/อนุ 型）按本类定调；高类领字仍借类（ฉลุ ลù/สง่า ง่า），2026-12-15 新闻10错 */
        if ((lpvCls === "A" || !lcu.live || lcu.tone_mark || lcu.final) && !(lpvCls === "B" && lcu.tone_mark === "้")) lcu.cls = lpvCls;
      }
    }
    return { parse: bestParse, toneMatches: 0, onsetMatches: 0, noRoman: true };
  }

  /* ---------------- 元音形表（build_v2.vowel_form） ---------------- */
  var VOWEL_FORM_TABLE = {
    "|ะ": ["อะ", "อะ", false], "|ั": ["อะ", "อั", true], "|ิ": ["อิ", "อิ", false],
    "|ี": ["อี", "อี", false], "|ึ": ["อึ", "อึ", false], "|ุ": ["อุ", "อุ", false],
    "|ู": ["อู", "อู", false], "|า": ["อา", "อา", false], "|อา": ["อา", "อา", false], "|ำ": ["อำ", "อำ", false],
    "|ื": ["อื", "อื", false], "|ือ": ["อือ", "อือ", false], "|อ": ["ออ", "ออ", false],
    "|็อ": ["เอาะ", "เอาะ", false], "|ัวะ": ["อัวะ", "อัวะ", false],
    "เ|": ["เอ", "เอ", false], "เ|ะ": ["เอะ", "เอะ", false], "เ|็": ["เอะ", "เอ็", true],
    "เ|า": ["เอา", "เอา", false], "เ|ิ": ["เออะ", "เอิ", true], "เ|อ": ["เออ", "เออ", false],
    "เ|อะ": ["เออะ", "เออะ", false], "เ|ียะ": ["เอียะ", "เอียะ", false],
    "เ|ื": ["เอือ", "เอือ", false], "เ|ือ": ["เอือ", "เอือ", false],
    "แ|": ["แอ", "แอ", false], "แ|ะ": ["แอะ", "แอะ", false], "แ|็": ["แอะ", "แอ็", true],
    "โ|": ["โอ", "โอ", false], "โ|อ": ["โอ", "โอ", false], "โ|ะ": ["โอะ", "โอะ", false], "โ|็": ["โอะ", "โ็", true],
    "ใ|": ["ใอ", "ใอ", false], "ไ|": ["ไอ", "ไอ", false]
  };
  function vowelForm(pre, signs, hasFinal, finChar) {
    var key = (pre || "") + "|" + signs;
    /* เ + 尾音（无其他符号）：一般读 เอ（เมตร=เมด、เกม、เลน）；只有尾音 ร 时才是 เออ（เกอ 型）。
       原 build_v2 口径一律给 เออ，会让 เมตร 这类词的元音名实不符，故按尾音分开 */
    if (key === "เ|" && hasFinal) return finChar === "ย" ? ["เออ", "เออ", false] : ["เอ", "เอ", false]; /* เ+C+ร 如 เณร 读 เอ(neen)，仅 เ+C+ย(เลย/เคย) 读 เออ */ /* 尾 ย 时是 เ-ย 形，元音名 เออ（定稿 V8）——เลย/เคย/เฉย 型旧版一律名 เอ、面板符号连带错显 เ-（元音块档1-2） */
    if (key === "เ|าะ") return ["เอาะ", "เอาะ", false];
    if (key === "|าะ") return ["อาะ", "อาะ", false];
    if (key === "|็") return ["เอาะ", "็", true];
    if (key === "|ัิ") return ["อะ", "อั", true];
    if (VOWEL_FORM_TABLE[key]) return VOWEL_FORM_TABLE[key];
    if (key === "|ว") return ["อัว", "อัว", false];
    if (key === "|ัว") return hasFinal ? ["อัวะ", "อัว", true] : ["อัว", "อัว", false];
    if (key === "เ|ีย") return hasFinal ? ["เอียะ", "เอีย", true] : ["เอีย", "เอีย", false];
    return null;
  }

  /* ---------------- 切片成分分析（build_v2.analyze_slice） ---------------- */
  function splitTail(S, info) {
    var m = /(?:[ก-ฮ][ะัิีึืุู็าํ]*์)+$/.exec(S);
    if (m && m.index > 0) return [m.index, S.slice(m.index)];
    if (S.charAt(S.length - 1) === "ร" && info.final && (info.final in STOP_FINAL_CLASS)) return [S.length - 1, "ร"];
    return [S.length, ""];
  }
  function nextNonmarkIsVowel(body, i) {
    var j = i + 1;
    while (j < body.length && TONE_MARKS.has(body[j])) j += 1;
    return j < body.length && VOWEL_ZONE.has(body[j]);
  }
  function mergeRanges(ranges) {
    if (!ranges.length) return null;
    var rs = ranges.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    var merged = [[rs[0][0], rs[0][1]]];
    for (var i = 1; i < rs.length; i++) {
      if (rs[i][0] <= merged[merged.length - 1][1]) merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], rs[i][1]);
      else merged.push([rs[i][0], rs[i][1]]);
    }
    return merged.length === 1 ? merged[0] : merged;
  }
  function newSlice() {
    return { initial_text: null, initial_span: null, vowel_text: null, vowel_base: null,
             vowel_written: null, vowel_changed: false, vowel_long: null, vowel_span: null,
             final_text: null, final_span: null, final_implicit: false, tone_span: null,
             silent_span: null, silent_karan_text: "", specials: [], warnings: [] };
  }
  function analyzeSlice(S, infoIn, plain, nextInitialSound, rrFollows) {
    var r = newSlice();
    var n = S.length;
    var info = infoIn;
    var init = info.initial, live = info.live, mark = info.tone_mark;
    if (info.final === "อ") { info = {}; for (var k0 in infoIn) info[k0] = infoIn[k0]; info.final = null; }

    if (init === "ฤ" || init === "ฦ") {
      r.initial_text = init; r.initial_span = [0, 1]; r.specials.push("ฤ");
      var extra = 0;
      while (1 + extra < n && "ๅา".indexOf(S[1 + extra]) >= 0) extra += 1;
      r.vowel_text = init + S.slice(1, 1 + extra);
      r.vowel_base = init; r.vowel_written = r.vowel_text; r.vowel_changed = false;
      if (S === "ฤกษ์" || (init === "ฤ" && info.final && STOP_FINAL_CLASS[info.final] && S.indexOf("ฤทธิ์") !== 0)) {
        /* ฤ + 塞音尾（含 ฤกษ์ 及复合词 วันหยุดนักขัตฤกษ์）：冻结口径为长元音 เออ，低×长×清尾→3声 */
        r.vowel_text = "เออ"; r.vowel_base = "เออ"; r.vowel_written = "เออ";
        info.vowel_long = true;
        if (r.specials.indexOf("ฤกษ์=เริก") < 0) r.specials.push("ฤกษ์=เริก");
      }
      r.vowel_long = !!info.vowel_long; r.vowel_span = [0, 1 + extra];
      var pos0 = 1 + extra;
      if (mark && pos0 < n && S[pos0] === mark) { r.tone_span = [pos0, pos0 + 1]; pos0 += 1; }
      if (info.final && pos0 < n && S[pos0] === info.final) { r.final_text = info.final; r.final_span = [pos0, pos0 + 1]; pos0 += 1; }
      if (pos0 < n) {
        r.silent_span = [pos0, n];
        for (var li0 = pos0; li0 < n; li0++) if (CONSONANTS.has(S[li0])) r.silent_karan_text += S[li0];
        if (S.indexOf(KARAN, pos0) >= 0 && r.specials.indexOf("การันต์") < 0) r.specials.push("การันต์");
      }
      return r;
    }

    /* 辅音（单/丛）+ ฤ 作音节核（พฤ/ทฤษ/กฤษ 型）：声母在前、ฤ 作元音 */
    if (info.nucleus_rue) {
      var ip = (S[0] && PRE_VOWELS.has(S[0])) ? 1 : 0;
      r.initial_text = init; r.initial_span = [ip, ip + init.length];
      r.specials.push("ฤ");
      var rp = ip + init.length;
      var rex = 0;
      while (rp + 1 + rex < n && "ๅา".indexOf(S[rp + 1 + rex]) >= 0) rex += 1;
      r.vowel_text = S[rp] + S.slice(rp + 1, rp + 1 + rex);
      r.vowel_base = S[rp]; r.vowel_written = r.vowel_text; r.vowel_changed = false;
      r.vowel_long = !!info.vowel_long; r.vowel_span = [rp, rp + 1 + rex];
      var qp = rp + 1 + rex;
      if (mark && qp < n && S[qp] === mark) { r.tone_span = [qp, qp + 1]; qp += 1; }
      if (info.final && qp < n && S[qp] === info.final) { r.final_text = info.final; r.final_span = [qp, qp + 1]; qp += 1; }
      if (qp < n) {
        r.silent_span = [qp, n];
        for (var li1 = qp; li1 < n; li1++) if (CONSONANTS.has(S[li1])) r.silent_karan_text += S[li1];
        if (S.indexOf(KARAN, qp) >= 0 && r.specials.indexOf("การันต์") < 0) r.specials.push("การันต์");
      }
      return r;
    }

    var st = info.silent_tail ? splitTail(S, info) : [n, ""];
    var bodyEnd = st[0], tail = st[1];
    var body = S.slice(0, bodyEnd), m = body.length;
    var pos = 0, pre = null, vowelRanges = [];
    if (body && PRE_VOWELS.has(body[0])) { pre = body[0]; vowelRanges.push([0, 1]); pos = 1; }
    if (body.slice(pos, pos + init.length) !== init) r.warnings.push("initial mismatch");
    r.initial_text = init; r.initial_span = [pos, pos + init.length];
    pos += init.length;
    var finChar = info.final || null;

    /* shape A：声母后无内容 */
    if (pos >= m && !tail && pre === null) {
      if (plain.endsWith("n") && rrFollows) {
        r.vowel_text = "อั"; r.vowel_base = "อะ"; r.vowel_written = "รร"; r.vowel_changed = true;
        r.vowel_long = false; r.vowel_span = null;
        r.final_text = "น"; r.final_implicit = true; r.specials.push("รร=อัน");
        return r;
      }
      if (info.vowel_long) {
        r.vowel_text = "ออ"; r.vowel_base = "ออ"; r.vowel_written = ""; r.vowel_changed = false;
        r.vowel_long = true; r.vowel_span = null; r.specials.push("隐含元音 ออ");
        return r;
      }
      r.vowel_text = "อะ"; r.vowel_base = "อะ"; r.vowel_written = ""; r.vowel_changed = false;
      r.vowel_long = false; r.vowel_span = null; r.specials.push("轻音节");
      return r;
    }
    /* shape B：body = 声母 + ร 且 รร 在后面 */
    if (finChar === null && !tail && rrFollows && body.slice(pos) === "ร") {
      r.vowel_text = "อั"; r.vowel_base = "อะ"; r.vowel_written = "รร"; r.vowel_changed = true;
      r.vowel_long = false; r.vowel_span = [m - 1, m];
      if (plain.endsWith("n")) { r.final_text = "น"; r.final_implicit = true; r.specials.push("รร=อัน"); }
      else if (nextInitialSound && plain.endsWith(nextInitialSound[1])) {
        r.final_text = nextInitialSound[0]; r.final_implicit = true; r.specials.push("รร");
      } else r.specials.push("รร");
      return r;
    }

    /* 尾音位置（pass 1） */
    var finalJ = null, j;
    if (finChar) {
      for (j = m - 1; j >= pos; j--) {
        if (body[j] === finChar) {
          var okTail = true;
          for (var t = j + 1; t < m; t++) {
            if (!("ิุ".indexOf(body[t]) >= 0 || TONE_MARKS.has(body[t]))) { okTail = false; break; }
          }
          if (okTail) { finalJ = j; break; }
        }
      }
    } else if (tail && tail.indexOf(KARAN) >= 0 && m - 1 >= pos && CONSONANTS.has(body[m - 1])) {
      var c1 = body[m - 1], snd = finalSoundLetter(c1);
      if (snd && plain.endsWith(snd)) { finChar = c1; finalJ = m - 1; }
    }

    /* body 扫描（pass 2） */
    var signs = [], silentRanges = [], rrVowel = false, finExt = false;
    var i = pos;
    while (i < m) {
      var ch = body[i];
      if (finalJ !== null && i > finalJ) {
        if ("ิุ".indexOf(ch) >= 0) { silentRanges.push([i, i + 1]); if (r.specials.indexOf("尾元音静音") < 0) r.specials.push("尾元音静音"); }
        else if (TONE_MARKS.has(ch)) r.tone_span = [i, i + 1];
        else r.warnings.push("unclassified post-final char");
        i += 1; continue;
      }
      if (TONE_MARKS.has(ch)) { r.tone_span = [i, i + 1]; i += 1; continue; }
      if (VOWEL_ZONE.has(ch)) { signs.push(ch); vowelRanges.push([i, i + 1]); i += 1; continue; }
      if (ch === "อ" && (signs.length === 0 || pre === "เ" || signs.indexOf("ื") >= 0 ||
          (signs.length === 1 && signs[0] === "็"))) { signs.push(ch); vowelRanges.push([i, i + 1]); i += 1; continue; }
      if (ch === "ย" && pre === "เ" && signs.indexOf("ี") >= 0) {
        signs.push(ch); vowelRanges.push([i, i + 1]);
        if (finalJ !== null && i === finalJ) finExt = true;
        i += 1; continue;
      }
      if (ch === "ว" && signs.indexOf("ั") >= 0 && signs.indexOf("ว") < 0 && !(finalJ !== null && i === finalJ)) {
        signs.push(ch); vowelRanges.push([i, i + 1]); i += 1; continue;
      }
      if (ch === "ว" && signs.length === 0 && pre === null && nextNonmarkIsVowel(body, i)) {
        if (r.initial_span) r.initial_span = [r.initial_span[0], i + 1];
        i += 1; continue;
      }
      if (ch === "ว" && signs.length === 0 && pre === null) { signs.push(ch); vowelRanges.push([i, i + 1]); i += 1; continue; }
      if (ch === "ร" && i + 1 < m && body[i + 1] === "ร" && (finalJ === null || i + 1 < finalJ)) {
        signs.push("รร"); vowelRanges.push([i, i + 2]); rrVowel = true; i += 2; continue;
      }
      if (ch === "ร" && finalJ !== null && i + 1 === finalJ && body[finalJ] === "ร") {
        signs.push("รร"); vowelRanges.push([i, i + 1]); rrVowel = true; i += 1; continue;
      }
      if (CONSONANTS.has(ch) && i + 1 < m && body[i + 1] === KARAN) {
        silentRanges.push([i, i + 2]); r.silent_karan_text += ch; i += 2; continue;
      }
      if (CONSONANTS.has(ch) && i + 2 < m && VOWEL_ZONE.has(body[i + 1]) && body[i + 2] === KARAN) {
        silentRanges.push([i, i + 3]); r.silent_karan_text += ch; i += 3; continue;
      }
      if (finalJ !== null && i === finalJ) { r.final_text = finChar; r.final_span = [i, i + 1]; i += 1; continue; }
      if (CONSONANTS.has(ch)) {
        silentRanges.push([i, i + 1]);
        if (ch === "ร" && r.specials.indexOf("静音 ร") < 0) r.specials.push("静音 ร");
        i += 1; continue;
      }
      r.warnings.push("unclassified char");
      i += 1;
    }

    if (tail) {
      silentRanges.push([bodyEnd, n]);
      if (tail.indexOf(KARAN) >= 0) {
        for (var ti = 0; ti < tail.length; ti++) if (CONSONANTS.has(tail[ti])) r.silent_karan_text += tail[ti];
      } else if (tail === "ร" && r.specials.indexOf("静音 ร") < 0) r.specials.push("静音 ร");
    }
    if (r.silent_karan_text && r.specials.indexOf("การันต์") < 0) r.specials.push("การันต์");
    r.silent_span = mergeRanges(silentRanges);

    var signsStr = signs.join("");
    if (finExt) finChar = null;
    if (finChar === "ว" && signsStr === "ั" && pre === null && r.final_span) {
      vowelRanges.push(r.final_span.slice()); r.final_text = null; r.final_span = null; finChar = null; signsStr = "ัว";
    }
    if (finChar === "ย" && signsStr === "ี" && pre === "เ" && r.final_span) {
      vowelRanges.push(r.final_span.slice()); r.final_text = null; r.final_span = null; finChar = null; signsStr = "ีย";
    }
    var hasFinal = finChar !== null || !!info.implicit_final;

    if (rrVowel) {
      r.vowel_text = "อั"; r.vowel_base = "อะ"; r.vowel_written = "รร"; r.vowel_changed = true; r.vowel_long = false;
      if (r.specials.indexOf("รร") < 0) r.specials.push("รร");
    } else if ((info.implicit_or || info.or_split) && signsStr === "" && pre === null) {
      /* ร 尾 ออน 型（S4b）：无写出元音、ร 作尾 → 隐含元音 ออ（长），ร 读 /n/ 尾。
         or_split 候选的 ร 被切片回收作本音节尾时同型（กรณ์ / ทธรณ์：ร+การันต์ 型，
         旧版落 โอะ 短标——元音块档1-4） */
      r.vowel_text = "ออ"; r.vowel_base = "ออ"; r.vowel_written = ""; r.vowel_changed = false; r.vowel_long = true;
      if (r.specials.indexOf("隐含元音 ออ") < 0) r.specials.push("隐含元音 ออ");
    } else if (signsStr === "" && finChar !== null && pre === null) {
      r.vowel_text = "โอะ"; r.vowel_base = "โอะ"; r.vowel_written = ""; r.vowel_changed = true; r.vowel_long = false;
    } else if ((pre === "เ" || pre === "แ" || pre === "โ") && signsStr === "" && !live && !info.vowel_long && finChar === null) {
      r.vowel_text = "อะ"; r.vowel_base = "อะ"; r.vowel_written = pre; r.vowel_changed = true; r.vowel_long = false;
      if (r.specials.indexOf("轻音节") < 0) r.specials.push("轻音节");
    } else if (pre === null && signsStr === "" && finChar === null) {
      r.vowel_text = "อะ"; r.vowel_base = "อะ"; r.vowel_written = ""; r.vowel_changed = false; r.vowel_long = false;
    } else {
      var form = vowelForm(pre, signsStr, hasFinal, finChar);
      if (!form) { r.warnings.push("unmapped vowel pattern pre=" + pre + " signs=" + signsStr); form = [(pre || "") + signsStr, (pre || "") + signsStr, false]; }
      r.vowel_base = form[0]; r.vowel_written = form[1]; r.vowel_changed = form[2];
      r.vowel_text = r.vowel_written ? r.vowel_written : r.vowel_base;
      r.vowel_long = vowelLength(pre, signsStr, hasFinal)[0];
      /* -ำ 长音例外（逐词裁定）：น้ำ（及以 น้ำ 为首音节的复合词，切片即 น้ำ 本身）、อ้ำ 回拨长；
         ซ้ำ 补入（2026-12-09 特殊块档1-⑥：数据 sáam、全库 -ำ 长音候选扫净仅此一词漏收） */
      if (signsStr.indexOf("ำ") >= 0 && (S === "น้ำ" || S === "อ้ำ" || S === "ซ้ำ")) r.vowel_long = true;
      /* เงิน 短音例外（2026-12-09 元音块档1-3）：เ-ิ 形绝大多数长（เดิน/เกิด 型），
         唯 เงิน 一族实读短 /ŋən/（SEAlang/Haas 转写 ŋən），31 音节全是 เงิน 切片本身 */
      if (S === "เงิน") r.vowel_long = false;
    }
    if (pre === null && (signsStr === "ัว" || signsStr === "ว")) {
      /* อัว 标注口径（2026-12-10 改裁后）：-ัว 一律长，标注不听候选字段
         （候选可能是 via_silent_mid 型、vowel_long=false，跟它走会误标短）；
         signs="ว" 是 ั 脱落后的闭音节拼写（ตรวจ/ด้วย 型），同口径收口；
         声调仍按候选推导，不动 */
      /* 补正（2026-12-10 上线前修复单 item 3）：开音节 -ัว 一律标长——ตัว 的胜出候选
         常是「อะ+ว 尾」型（vowel_long=false），旧口径跟候选走会把 ตัว/ครัว 误标短；
         标注不听候选字段。当日续裁（用户纠错 สวย/กลัว）：-ัว 一律长，
         闭音节 ย 尾不再标短 อัวะ——uaLongLbl 恒 true（覆盖 12-09 旧裁） */
      var uaLongLbl = true;
      r.vowel_long = uaLongLbl;
      r.vowel_base = uaLongLbl ? "อัว" : "อัวะ";
      r.vowel_written = "อัว"; r.vowel_changed = !info.vowel_long; r.vowel_text = "อัว";
    }
    r.vowel_span = mergeRanges(vowelRanges);

    if (info.implicit_final) { r.final_text = info.implicit_final; r.final_implicit = true; }
    else if (finChar !== null && r.final_text === null) r.final_text = finChar;
    return r;
  }

  /* ---------------- 罗马音分拆（build_v2.split_roman_parts） ---------------- */
  function splitRomanParts(plain, finChar) {
    var finalRoman = "", rest = plain;
    if (finChar && finalSoundLetter(finChar) === null) finChar = null;
    if (finChar) {
      var exp = finalSoundLetter(finChar);
      var alts = [exp];
      if (finChar === "ย") alts.push("i");
      if (finChar === "ว") alts.push("o");
      if (finChar === "ง") alts.push("ŋ"); /* 2026-12-09 尾音块档1-①：数据罗马音 ง 尾多用 Paiboon 式 ŋ（如 ห้อง = hôŋ），须认作 ng 的备选 coda，否则落 silentFin 兜底行 */
      /* 2026-12-09 收官轮（尾音块档3-②，同 ŋ 先例修在引擎侧）：数据按实音/英语式
         拼 coda 的备选——ม→n（เกม keen）、ฟ→f（เซฟ séef）、ล→l/w（เซล seel、
         อีเมล mew）、ส→s（โบนัส nás）、จ→d（เสร็จ sèd）、ด→k（แบตอึด ùk）。
         alts 只在本音节泰文尾已定时试配，不会串到别的尾音 */
      if (finChar === "ม") alts.push("n");
      if (finChar === "ฟ") alts.push("f");
      if (finChar === "ล") alts.push("l", "w");
      if (finChar === "ส") alts.push("s");
      if (finChar === "จ") alts.push("d");
      if (finChar === "ด") alts.push("k");
      var chosen = null;
      for (var ai = 0; ai < alts.length; ai++) {
        var cand = alts[ai];
        if (plain.endsWith(cand) && plain.length > cand.length) {
          var r0 = plain.slice(0, plain.length - cand.length);
          var onset0 = (/^[bcdfghjklmnpqrstvwyz]*/.exec(r0))[0];
          if (r0.length > onset0.length && VOWEL_LETTERS.has(r0[onset0.length])) { chosen = cand; break; }
        }
      }
      if (chosen !== null) { finalRoman = chosen; rest = plain.slice(0, plain.length - chosen.length); }
      else if (finChar === "ว" && plain.endsWith("u")) {
        var onsetU = (/^[bcdfghjklmnpqrstvwyz]*/.exec(plain))[0];
        return [onsetU, plain.slice(onsetU.length), "", false];
      } else {
        var onsetS = (/^[bcdfghjklmnpqrstvwyz]*/.exec(plain))[0];
        return [onsetS, plain.slice(onsetS.length), "", true];
      }
    }
    var onset = (/^[bcdfghjklmnpqrstvwyz]*/.exec(rest))[0];
    return [onset, rest.slice(onset.length), finalRoman, false];
  }

  /* ---------------- 无罗马音时合成罗马音音节（仅兜底路径用，整词带「规则推算」标） ----------------
     元音罗马音表由 breakdowns_v2.json 的 (vowel_base -> vowel.roman) 众数离线统计得出，
     与本站词库拼写口径一致（g/dt/bp、ɛ/ɔ/ʉ 等）。 */
  var VOWEL_ROMAN = {
    "อะ": "a", "อา": "aa", "อิ": "i", "อี": "ii", "อึ": "ʉ", "อุ": "u", "อู": "uu",
    "เอะ": "e", "เอ": "ee", "แอะ": "ɛ", "แอ": "ɛɛ", "โอะ": "o", "โอ": "oo",
    "ออ": "ɔɔ", "เอาะ": "ɔ", "อาะ": "ɔ", "เออะ": "ə", "เออ": "əə", "เอิ": "ə",
    "อำ": "am", "ไอ": "ai", "ใอ": "ai", "เอา": "ao",
    "เอียะ": "ia", "เอีย": "iia", "เอือะ": "ʉa", "เอือ": "ʉa",
    "อัวะ": "ua", "อัว": "ua", "อื": "ʉʉ", "อือ": "ʉʉ", "ฤ": "ri"
  };
  var TONE_COMBINING = { low: "̀", high: "́", falling: "̂", rising: "̌" };
  function synthRomanSyllable(info, res, word) {
    var onset = "", vow;
    if (info.initial === "ฤ" || info.initial === "ฦ") {
      /* ฤ/ฦ 自成音节核：声母 r/l 固定，元音按 S6 位置规则（ฤๅ/ฦๅ 长音 ʉʉ；ฤกษ์ 的 əə 优先于长音标记） */
      onset = info.initial === "ฦ" ? "l" : "r";
      var prevCh = word && info.start > 0 ? word.charAt(info.start - 1) : "";
      var rv0 = res.vowel_base === "เออ" ? "əə" : rueVowel(prevCh, word || "");
      vow = rv0;
      if (res.vowel_long && rv0 !== "əə") vow = "ʉʉ";
      else if (!res.vowel_long && rv0 === "ʉʉ") vow = "ʉ"; /* D3 收窄：规则长不成立时合成短 ʉ */
    } else if (info.nucleus_rue) {
      /* 辅音+ฤ 音节核：声母读「辅音音值 + r」（พฤ=pr、ทฤษ=tr、กฤษ=gr），
         元音按声母首字母走 rueVowel 位置规则 */
      var baseOn = (ONSETS[info.onset_key || info.initial[0]] || [""])[0] || "";
      onset = baseOn + "r";
      var rv1 = rueVowel(info.initial[0], word || "");
      vow = res.vowel_long ? "ʉʉ" : (rv1 === "ʉʉ" ? "ʉ" : rv1); /* D3 收窄：短读时 ʉʉ 降为 ʉ */
    } else {
      var exp = expectedOnsets(info, word);
      if (exp.length) {
        onset = exp[0];
        /* 真丛声母罗马音补第二字母（พลา=plaa、โตร=dtroo、ประตู=bprà 型）；
           假丛（สร/ศร/จร/ซร/ทร→s/j/tr）与 ว 载体（อัว）不补 */
        if (info.initial && info.initial.length === 2 && TRUE_CLUSTERS.has(info.initial) &&
            ["สร", "ศร", "จร", "ซร", "ทร"].indexOf(info.initial) < 0) {
          if (info.initial[1] === "ร" && !onset.endsWith("r")) onset += "r";
          else if (info.initial[1] === "ล" && !onset.endsWith("l")) onset += "l";
          else if (info.initial[1] === "ว" && !onset.endsWith("w") && res.vowel_base !== "อัว" && res.vowel_base !== "อัวะ") onset += "w";
        }
      }
      else if (info.initial === "อ") onset = "";
      else onset = (ONSETS[info.onset_key || info.initial[0]] || [""])[0] || "";
      /* 合成罗马音送气声母按站内体例写 kh/th/ph（ONSETS 是无送气匹配表，
         直接拼会把 ทัศน์ 写 tát、ครั้ง 写 kráng；空间验证 2026-12-15） */
      if (info.initial && "ขคฃฅฆ".indexOf(info.initial[0]) >= 0 && onset[0] === "k" && onset[1] !== "h") onset = "kh" + onset.slice(1);
      else if (info.initial && "ฐถทธฑฒ".indexOf(info.initial[0]) >= 0 && onset[0] === "t" && onset[1] !== "r" && onset[1] !== "h") onset = "th" + onset.slice(1);
      else if (info.initial && "ผพภ".indexOf(info.initial[0]) >= 0 && onset[0] === "p" && onset[1] !== "h") onset = "ph" + onset.slice(1);
      vow = res.vowel_written === "เอิ" ? (res.vowel_long ? "əə" : "ə") : VOWEL_ROMAN[res.vowel_base]; /* เ-ิ 恒为长元音 เอิ（เดิม/เพิ่ม/เชิญ -> dəəm/pə̂əm/chəən）；เงิน 短音例外 vowel_long=false 取 ə（11维审计） */
      if (vow === undefined) return null;
    }
    var fin = "";
    if (res.vowel_base === "อำ") vow = res.vowel_long ? "aam" : "am"; /* -ำ 自带 /m/，不再叠尾音 m（น้ำ=náam、กำ=gam） */
    if (res.final_text && res.vowel_base !== "อำ") {
      if (res.final_text === "ย") fin = vow.slice(-1) === "i" ? "" : "i"; /* ไอ/ใอ+ย（ไทย/ไสย）不叠写 ii */
      else if (res.final_text === "ว") fin = (vow === "i" || vow === "ii") ? "u" : "o";
      else fin = FINAL_SOUND[res.final_text] || "";
    }
    var tone = toneOf(info);
    var out = onset + vow + fin;
    if (tone !== "mid") {
      for (var i = 0; i < out.length; i++) {
        if (VOWEL_LETTERS.has(out[i])) {
          out = out.slice(0, i + 1) + TONE_COMBINING[tone] + out.slice(i + 1);
          break;
        }
      }
    }
    return out.normalize("NFC");
  }

  /* ---------------- 组装（build_v2.build_syllable 中页面 b 格式所需部分） ---------------- */
  /* ๆ 重复单位（2026-12-15 交叉验证定版）：ๆ 重复的是它前面的「词」，
     不是无条件只重复末音节——สบายๆ 读 sà-baai sà-baai、อร่อยๆ 读
     à-rɔ̀ɔi à-rɔ̀ɔi（整词重复，皇家学会词典 ยมก 条「อ่านซ้ำคำข้างหน้า」；
     Gemini 本轮称只重复末音节 บาย，与其上一轮审计及权威口径均冲突，不收）。
     短语里重复末词（ขอบคุณมากๆ 只重复 มาก、ใจเย็นๆ 只重复 เย็น），词界
     无分词时靠罗马音判定：罗马音里找重复块（块长 3→1 试，plainRoman 相等），
     以块前+块内罗马音引导切分已展开部分、段数对齐且末段抵尾者，块对应
     文本即重复单位。无罗马音时：已展开部分恰 2 音节且首音节是轻读 อะ
     （light_a，สบาย/อร่อย/สนุก/อะไร 型双音节词）按整词重复，其余取末音节
     （ใจเย็น/เด็กเล็ก/มาเร็ว 型末词重复）。都切不出返回 null，不硬撑 */
  function repeatUnitText(str, romanSylls) {
    if (!str) return null;
    var m, s, j, res, last, blockOk;
    if (romanSylls && romanSylls.length > 1) {
      for (m = 3; m >= 1; m--) {
        for (s = 0; s + 2 * m <= romanSylls.length; s++) {
          blockOk = true;
          for (j = 0; j < m; j++) {
            if (plainRoman(romanSylls[s + j]) !== plainRoman(romanSylls[s + m + j])) { blockOk = false; break; }
          }
          if (!blockOk) continue;
          res = null;
          try { res = syllabify(str, romanSylls.slice(0, s + m)); } catch (e) { res = null; }
          if (res && res.parse && res.parse.length === s + m) {
            last = res.parse[res.parse.length - 1];
            if (last.end === str.length) return str.slice(res.parse[s].start, last.end);
          }
        }
      }
    }
    res = null;
    try { res = syllabify(str, null); } catch (e) { res = null; }
    if (!res || !res.parse || !res.parse.length) return null;
    if (res.parse.length === 2 && res.parse[0].light_a) return str;
    last = res.parse[res.parse.length - 1];
    return str.slice(last.start, last.end);
  }
  function normalizeWorking(thai, romanSylls) {
    /* 省略号/数字词条口径（2026-12-11 复核表 #285/#382/#568）：省略号是占位符，
       剥离后按实词部分切分（ยัง...ไม่...→ยังไม่、ทีละ...→ทีละ、กี่...→กี่）；
       独立一位数字按泰语数词读法展开（วันละ 3 ครั้ง→วันละสามครั้ง、ข้อ 1→ข้อหนึ่ง），
       多位数字读法不是逐字展开（191 型），不硬算、仍判失败 */
    var DIGIT_WORD = { "0": "ศูนย์", "1": "หนึ่ง", "2": "สอง", "3": "สาม", "4": "สี่",
      "5": "ห้า", "6": "หก", "7": "เจ็ด", "8": "แปด", "9": "เก้า",
      "๐": "ศูนย์", "๑": "หนึ่ง", "๒": "สอง", "๓": "สาม", "๔": "สี่",
      "๕": "ห้า", "๖": "หก", "๗": "เจ็ด", "๘": "แปด", "๙": "เก้า" };
    var working = normalizeHyphens(thai)
      .replace(/(^|\s)([0-9\u0E50-\u0E59])(?=\s|$)/g, function (m, pre, d) { return pre + DIGIT_WORD[d]; })
      .replace(/\.\.\.|…/g, "");
    /* 空格与连字符同为复合词分隔符，一律剥离（ไป-กลับ / ไป‑กลับ 型，
       不剥则整词无切分；剥后按普通复合词切分，音节文本不含分隔符） */
    working = working.replace(/ /g, "").replace(/-/g, "");
    if (working.indexOf(MAI_YAMOK) >= 0) {
      /* ๆ 重复前面的词（repeatUnitText 定单位：สบายๆ 整词、ขอบคุณมากๆ
         只重复 มาก；旧版两头都错过——整段重复把 ขอบคุณมากๆ 展成 6 音节，
         只取末音节又把 สบายๆ/อร่อยๆ 展错）。逐个 ๆ 展开，多 ๆ 逐个接续 */
      var segs = working.split(MAI_YAMOK);
      var expanded = segs[0];
      for (var i = 1; i < segs.length; i++) {
        var last = repeatUnitText(expanded, romanSylls);
        if (last === null) return null;
        expanded += last + segs[i];
      }
      working = expanded;
    }
    if (working.endsWith("ฯ") && working.length > 2) working = working.slice(0, -1);
    return working;
  }

  /* 面板辅音音标（2026-12-10 用户裁定：成分驱动、与罗马音拼写解耦）：
     s[3] 由音节实际辅音成分决定——送气字母恒标 kh/th/ph/ch，ต/ป/ก 标
     t/p/k，จ/จร 标 tɕ（罗马音 j/c 不拖偏），假复合 สร/ศร/ซร 标 s，
     ทร 按 trSRead 读 s、โทร 型 ร 静音标 th、真丛标 thr；ห นำ 按被领字，
     อย 标 y，อ 标 //（空），ฤ 音节核标「声母 + r」。罗马音的 dt/bp/g 体例
     与旧书不标 h 的拼写一律不进音标。丛读结构（ไกล kl 型）由书面起首
     前置元音 + 真复合对判定；กว/ขว/คว 在 อัว 元音下 ว 是元音载体、
     只标单声母（ขวด kh），อา/อั 下才是真丛（กวาง kw、ขวัญ khw）。 */
  var IPA_ONSET = {
    "ก": "k", "ข": "kh", "ฃ": "kh", "ค": "kh", "ฅ": "kh", "ฆ": "kh", "ง": "ng",
    "จ": "tɕ", "ฉ": "ch", "ช": "ch", "ฌ": "ch", "ซ": "s", "ศ": "s", "ษ": "s", "ส": "s",
    "ญ": "y", "ฎ": "d", "ฏ": "t", "ฐ": "th", "ฑ": "th", "ฒ": "th", "ณ": "n",
    "ด": "d", "ต": "t", "ถ": "th", "ท": "th", "ธ": "th", "น": "n", "บ": "b",
    "ป": "p", "ผ": "ph", "ฝ": "f", "พ": "ph", "ฟ": "f", "ภ": "ph", "ม": "m",
    "ย": "y", "ร": "r", "ล": "l", "ว": "w", "ห": "h", "ฬ": "l", "อ": "", "ฮ": "h",
    "ฤ": "r", "ฦ": "l"
  };
  function ipaOnsetOf(info, rs, S, word, romanOnset, prevFin) {
    var init = rs.initial_text || "";
    if (init === "อย") return "y";
    if (init.length === 2 && init.charAt(0) === "ห" && H_NAM_SECOND.has(init.charAt(1)))
      return IPA_ONSET[init.charAt(1)] || "";
    /* ร + 响音起首（สมัครงาน รงาน ngaan、จักรยาน รยาน yaan 型）：
       ร 不发音、实际声母是第二字母；รร 起首只读 r */
    if (init === "รร") return "r";
    if (init.length === 2 && init.charAt(0) === "ร" && "มณนงยรลวญ".indexOf(init.charAt(1)) >= 0)
      return IPA_ONSET[init.charAt(1)] || "";
    if (init === "สร" || init === "ศร" || init === "ซร") return "s";
    if (init === "จร") return "tɕ";
    /* ทร 三读：封闭词表读 s；ร 在切片尾静音（โทร 型）读 th；其余真丛 thr */
    var writtenPair = "";
    var body = (S && PRE_VOWELS.has(S.charAt(0))) ? S.slice(1) : (S || "");
    if (body.length >= 2 && CONSONANTS.has(body.charAt(0)) && CONSONANTS.has(body.charAt(1)))
      writtenPair = body.slice(0, 2);
    if (init === "ทร" || writtenPair === "ทร") {
      if (trSRead(word, info)) return "s";
      if (/ร[่้๊๋]?$/.test(S || "")) return "th";
      return "thr";
    }
    if (info.nucleus_rue) return (IPA_ONSET[init.charAt(0)] || "") + "r";
    var SECOND_IPA = { "ร": "r", "ล": "l", "ว": "w" };
    if (init.length === 2) {
      var a = IPA_ONSET[init.charAt(0)], b2 = init.charAt(1);
      if (a === undefined) return romanOnset;
      if (b2 === "ว" && (rs.vowel_base === "อัว" || rs.vowel_base === "อัวะ")) return a;
      return a + (SECOND_IPA[b2] || b2);
    }
    if (init.length === 1) {
      /* 真复合书面起首（ไกล/แผล/ใคร/โปร/เคร/กวาง/ขวัญ 型）：解析声母只记
         首字母、第二字母被标成尾音，丛读身份由书面形判定；รร 结构
         （ธรรม/กรรม 型）与 อัว 载体 ว（กวน 型）不作丛读 */
      if (writtenPair && TRUE_CLUSTERS.has(writtenPair) &&
          writtenPair.charAt(0) === init && SECOND_IPA[writtenPair.charAt(1)] &&
          body.charAt(2) !== "ร" && body.charAt(2) !== "์" &&
          /* ไฟล์/ไฟลต์ 型：ล 后紧跟辅音/์（作尾/静音）不丛读；
             บลูส์ 型 ล 后是元音、丛读照常 */
          !(writtenPair.charAt(1) === "ล" && (S || "").indexOf("์") >= 0 &&
            !/[ะัาิีึืุู็]/.test((S || "").charAt((S || "").indexOf(writtenPair) + 2))) &&
          /* กรณ์ 型：无前置元音、ร 本身作尾音（กรณ์ 读 koon）不作丛读；
             ใคร/โปร 型有前置元音才是真丛 */
          !(writtenPair.charAt(1) === "ร" && rs.final_text === "ร" &&
            !PRE_VOWELS.has((S || "").charAt(0))) &&
          !(writtenPair.charAt(1) === "ว" && (rs.vowel_base === "อัว" || rs.vowel_base === "อัวะ")) &&
          (PRE_VOWELS.has((S || "").charAt(0)) || body.length > 2))
        return (IPA_ONSET[init] || "") + SECOND_IPA[writtenPair.charAt(1)];
      /* 一字两用丛读（มาตรา รา 型）：上一音节尾字母与本声母成丛、罗马音
         证实丛读时保留丛音标，不被单字母成分压回单音 */
      if ("รลว".indexOf(init) >= 0 && prevFin && romanOnset &&
          romanOnset.length >= 2 && romanOnset.slice(-1) === IPA_ONSET[init] &&
          IPA_ONSET[prevFin] === romanOnset.slice(0, -1))
        return romanOnset;
      var one = IPA_ONSET[init];
      return one === undefined ? romanOnset : one;
    }
    return romanOnset;
  }

  /* 内部全量分析：返回 { b, warnings, toneMismatches } 或 null */
  function normalizeLongVowelIpa(v, rs) {
    if (!v || !rs || !rs.vowel_long) return v;
    if (rs.vowel_base === "อำ" || rs.vowel_base === "ไอ" || rs.vowel_base === "ใอ" || rs.vowel_base === "เอา") return v;
    var map = { a: "aa", i: "ii", u: "uu", e: "ee", "ɛ": "ɛɛ", o: "oo", "ɔ": "ɔɔ", "ə": "əə", "ʉ": "ʉʉ" };
    return map[v] || v;
  }
  /* 方案5：规则 + 例外词典（2026-12-15 用户定，交叉验证后集成、勿整单照收）。
     规则引擎管能推的；声调/切分不服拼读矩阵的封闭清单进例外词典，
     每条带核实过的罗马音与逐音节实际声调，面板注「特殊读法」，不冒充规则推导。
     入典标准：外来音译惯读（แอปเปิล/คอมเมนต์ 型）、固定变读（อนุญาต/อริ 型）；
     能由规则推出的不入典（โพสต์ 规则即降调、แบบฟอร์ม ฟอร์ม 规则即平调，已核实剔除；
     Gemini 表中 คลินิก khli- 平调、นำเสนอ/เกษตรกร 切分拼不回原词等误改不收）。ก็ 候选层已有 force_tone */
  var EXCEPTION_DICT = {
    /* 2026-12-15：经皇家学术院读音资料/词典条目交叉核对的词素读音提示。
       这是词汇读音层，不把这些例外伪装成通用拼读规则；tones 同时参与候选排序。
       未列入者仍走规则推导。外来词/复合词按语料约定的学习型罗马音输出。 */
    /* 2026-12-15 GPT剩余包合入（交叉验证）：สำเร็จ 官方括注 สำ-เหฺร็ด 第2声；
       แต่ง/เส้น 拼写长形实读短（Wiktionary phonemic short + thai-language 注9/10），
       词汇性长短只入例外表不无条件缩短（เก้ง/แป้ง 仍长）；面板元音一并标短，
       不学包内「罗马音短、面板仍标长」的两层分离。noRomanOnly 不覆盖给定罗马音。 */
    'สำเร็จ': { r: 'sǎm-rèt', tones: ['rising', 'low'], noRomanOnly: true, source_status: 'official-cross-check',
      b: [["สำ", "sǎm", "高辅音 ส", "/s/", "特殊元音 -ำ（短）", "/a/", "浊尾 ม（ม 类，-ำ 含）", "/m/", "发第 5 声 · 升调"],
          ["เร็จ", "rèt", "奇低 ร（ห นำ式定调，สำ-เหฺร็ด）", "/r/", "短元音 เอ็", "/e/", "清尾 จ", "/t/", "发第 2 声 · 低调（特殊读法）"]] },
    'แต่ง': { r: 'dtɛ̀ng', tones: ['low'], noRomanOnly: true, source_status: 'lexical-short-cross-check',
      b: [["แต่ง", "dtɛ̀ng", "中辅音 ต", "/t/", "短元音 แอ็（拼写 แ- 长形，实读短）", "/ɛ/", "浊尾 ง", "/ng/", "发第 2 声 · 低调（标 ่，特殊读法）"]] },
    'เส้น': { r: 'sên', tones: ['falling'], noRomanOnly: true, source_status: 'lexical-short-cross-check',
      b: [["เส้น", "sên", "高辅音 ส", "/s/", "短元音 เอ็（拼写 เ- 长形，实读短）", "/e/", "浊尾 น", "/n/", "发第 3 声 · 降调（标 ้，特殊读法）"]] },
    'ทรมาน': { r: 'thoo-rá-maan', tones: ['mid', 'high', 'mid'], noRomanOnly: true, source_status: 'official-cross-check' },
    'พฤหัสบดี': { r: 'phrʉ́-hàt-sà-bɔɔ-dii', tones: ['high', 'low', 'low', 'mid', 'mid'], noRomanOnly: true, source_status: 'official-cross-check' },
    'สิทธิ์': { r: 'sìt', tones: ['low'], noRomanOnly: true, source_status: 'official-cross-check' },
    'วันพฤหัสบดี': { r: 'wan-phrʉ́-hàt-sà-bɔɔ-dii', tones: ['mid', 'high', 'low', 'low', 'mid', 'mid'], noRomanOnly: true, source_status: 'official-cross-check' },
    'เมนต์': { r: 'mén', tones: ['high'], noRomanOnly: true, source_status: 'provisional-loanword' },
    'ขรุขระ': { r: 'khrù-khrà', tones: ['low', 'low'], noRomanOnly: true, source_status: 'provisional-lexical' },
    'สรุป': { r: 'sà-rùp', tones: ['low', 'low'], noRomanOnly: true, source_status: 'official-cross-check' },
    'สกรู': { r: 'sà-gruu', tones: ['low', 'mid'], noRomanOnly: true, source_status: 'provisional-loanword' },
    'เยอะ': { r: 'yə́', tones: ['high'], noRomanOnly: true, source_status: 'official-cross-check' },
    'ปรากฏ': { r: 'bpraa-gòt', tones: ['mid', 'low'], noRomanOnly: true, source_status: 'official-cross-check' },
    'บดี': { r: 'bɔɔ-dii', tones: ['mid', 'mid'], noRomanOnly: true, source_status: 'provisional-lexical' },
    'แฮป': { r: 'hɛ́p', tones: ['high'], noRomanOnly: true, source_status: 'provisional-loanword' },
    'ประวัติ': { r: 'bprà-wàt', tones: ['low', 'low'], noRomanOnly: true, source_status: 'official-cross-check' },
    'อารมณ์': { r: 'aa-rom', tones: ['mid', 'mid'], noRomanOnly: true, source_status: 'official-cross-check' },
    'สวรรค์': { r: 'sà-wǎn', tones: ['low', 'rising'], noRomanOnly: true, source_status: 'official-cross-check' },
    'ทรอมโบน': { r: 'throm-boon', tones: ['mid', 'mid'], noRomanOnly: true, source_status: 'provisional-loanword' },
    'พฤหัส': { r: 'phrʉ́-hàt', tones: ['high', 'low'], noRomanOnly: true, source_status: 'official-cross-check' },
    'ทฤษฎี': { r: 'thrít-sà-dii', tones: ['high', 'low', 'mid'], noRomanOnly: true, source_status: 'official-cross-check' },
    'มฤจฉา': { r: 'mà-rít-chǎa', tones: ['low', 'high', 'rising'], noRomanOnly: true, source_status: 'official-cross-check' },
    'ศาสนา': { r: 'sàat-sà-nǎa', tones: ['low', 'low', 'rising'], noRomanOnly: true, source_status: 'official-cross-check' },
    'เช็คเอาท์': { r: 'chék-áo', tones: ['high', 'high'], noRomanOnly: true, source_status: 'provisional-loanword' },
    'วิทยาศาสตร์': { r: 'wít-thá-yaa-sàat', tones: ['high', 'high', 'mid', 'low'], noRomanOnly: true, source_status: 'provisional-orthographic' },
    'ดิจิทัล': { r: 'dì-jì-than', tones: ['low', 'low', 'mid'], noRomanOnly: true, source_status: 'provisional-loanword' },
    'กวี': { r: 'gà-wii', tones: ['low', 'mid'], noRomanOnly: true, source_status: 'official-cross-check' },
    'ทศนิยม': { r: 'thót-sà-ní-yom', tones: ['high', 'low', 'high', 'mid'], noRomanOnly: true, source_status: 'official-cross-check' },
    'เมตร': { r: 'méet', tones: ['high'], noRomanOnly: true, source_status: 'official-cross-check' },
    'พลาสเตอร์': { r: 'phláat-dtə̂ə', tones: ['high', 'falling'], noRomanOnly: true, source_status: 'provisional-loanword' },
    'พลาสติก': { r: 'phláat-sà-dtìk', tones: ['high', 'low', 'low'], noRomanOnly: true, source_status: 'provisional-loanword' },
    'ตัวะ': { r: 'dtùa', tones: ['low'], noRomanOnly: true, source_status: 'user-provisional' },
    "แอปเปิล": { r: "ɛ́p-bpə̂n", tones: ["high", "falling"] },
    "บล็อก": { r: "blɔ́k", tones: ["high"] },
    "รีวิว": { r: "rii-wíw", tones: ["mid", "high"] },
    "ลิงก์": { r: "líng", tones: ["high"] },
    "คอมเมนต์": { r: "khom-mén", tones: ["mid", "high"] },
    "คอมพิวเตอร์": { r: "khom-phíw-tə̂ə", tones: ["mid", "high", "falling"] },
    "อินเทอร์เน็ต": { r: "in-thəə-nét", tones: ["mid", "mid", "high"] },
    "อนุญาต": { r: "à-nú-yâat", tones: ["low", "high", "falling"] },
    "อริ": { r: "à-rí", tones: ["low", "high"] },
    "คลินิก": { r: "khlí-ník", tones: ["high", "high"] }, /* คลิ-นิก 两音节均低类短死→第4声 khlí-ník；750表标第2声/高类领读不成立（คลิ 带写出元音不作领字），GPT审计此项误报 */
    "บัตร": { r: "bàt", tones: ["low"],
      b: [["บัตร", "bàt", "中辅音 บ", "/b/", "短元音 อั", "/a/", "清尾 ต", "/t/", "发第 2 声 · 低调（ร 不发音）"]] },
    "พาสปอร์ต": { r: "pháat-sà-bpɔ̀ɔt", tones: ["high", "low", "low"] },
    "อพาร์ตเมนต์": { r: "à-pháat-mén", tones: ["low", "high", "high"] },
    "กีตาร์": { r: "kii-tâa", tones: ["mid", "falling"] },
    "โหล": { r: "lǒo", tones: ["rising"],
      b: [["โหล", "lǒo", "高辅音 หล", "/l/", "长元音 โอ", "/oo/", "无尾", "", "发第 5 声 · 升调（ห นำ ล）"]] },
    "ปริญญา": { r: "bprìn-yaa", tones: ["low", "mid"] },
    "คลาวด์": { r: "khlaao", tones: ["mid"] },
    "แชร์": { r: "chɛɛ", tones: ["mid"] },
    /* ก็ 不入例外词典（2026-12-15 diff 合入）：候选层 force_tone=falling +
       fixDeadLabel 变读注已内生覆盖单字/复合/无罗马音三路，实测与例外版逐字一致 */
    /* 二轮审计合入（2026-12-15，交叉验证后）：拼读不服矩阵的封闭清单带完整拆分。
       โทร ร 不发音；สมัครงาน ร 静音不入下一音节；เกษตรกร/ประกาศนียบัตร 历史拼写倒装/联诵，
       原 NO_ROMAN_IRREG 只在无罗马音时生效、带罗马音时被规则切错，故升入例外词典；
       นักแสดง/แสดง แส 读 sà、ดง 读 dɛɛng；เซรามิก 按音节边界切；โจร ร 作尾 /n/ */
    "โทร": { r: "thoo", tones: ["mid"],
      b: [["โทร", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾（ร 不发音）", "", "发第 1 声 · 平调（特殊读法）"]] },
    "โทรมา": { r: "thoo-maa", tones: ["mid", "mid"],
      b: [["โทร", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾（ร 不发音）", "", "发第 1 声 · 平调（特殊读法）"],
          ["มา", "maa", "奇低 ม", "/m/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"]] },
    "โทรหา": { r: "thoo-hǎa", tones: ["mid", "rising"],
      b: [["โทร", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾（ร 不发音）", "", "发第 1 声 · 平调（特殊读法）"],
          ["หา", "hǎa", "高辅音 ห", "/h/", "长元音 อา", "/aa/", "无尾", "", "发第 5 声 · 升调"]] },
    "โทรวิดีโอ": { r: "thoo-wí-dii-oo", tones: ["mid", "high", "mid", "mid"],
      b: [["โทร", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾（ร 不发音）", "", "发第 1 声 · 平调（特殊读法）"],
          ["วิ", "wí", "奇低 ว", "/w/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["ดี", "dii", "中辅音 ด", "/d/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"],
          ["โอ", "oo", "中辅音 อ", "//", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"]] },
    "โทรหาฉันด้วย": { r: "thoo-hǎa-chǎn-dûai", tones: ["mid", "rising", "rising", "falling"],
      b: [["โทร", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾（ร 不发音）", "", "发第 1 声 · 平调（特殊读法）"],
          ["หา", "hǎa", "高辅音 ห", "/h/", "长元音 อา", "/aa/", "无尾", "", "发第 5 声 · 升调"],
          ["ฉัน", "chǎn", "高辅音 ฉ", "/ch/", "短元音 อั", "/a/", "浊尾 น", "/n/", "发第 5 声 · 升调"],
          ["ด้วย", "dûai", "中辅音 ด", "/d/", "长元音 อัว", "/ua/", "浊尾 ย", "/i/", "发第 3 声 · 降调（标 ้）"]] },
    "โทรหากันบ่อยๆ": { r: "thoo-hǎa-gan-bɔ̀ɔi-bɔ̀ɔi", tones: ["mid", "rising", "mid", "low", "low"],
      b: [["โทร", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾（ร 不发音）", "", "发第 1 声 · 平调（特殊读法）"],
          ["หา", "hǎa", "高辅音 ห", "/h/", "长元音 อา", "/aa/", "无尾", "", "发第 5 声 · 升调"],
          ["กัน", "gan", "中辅音 ก", "/k/", "短元音 อั", "/a/", "浊尾 น", "/n/", "发第 1 声 · 平调"],
          ["บ่อย", "bɔ̀ɔi", "中辅音 บ", "/b/", "长元音 ออ", "/ɔɔ/", "浊尾 ย", "/i/", "发第 2 声 · 低调（标 ่）"],
          ["บ่อย", "bɔ̀ɔi", "中辅音 บ", "/b/", "长元音 ออ", "/ɔɔ/", "浊尾 ย", "/i/", "发第 2 声 · 低调（标 ่）"]] },
    "โทรศัพท์": { r: "thoo-rá-sàp", tones: ["mid", "high", "low"],
      b: [["โท", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"],
          ["ร", "rá", "奇低 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ศัพท์", "sàp", "高辅音 ศ", "/s/", "短元音 อั", "/a/", "清尾 พ", "/p/", "发第 2 声 · 低调"]] },
    "สมัครงาน": { r: "sà-màk-ngaan", tones: ["low", "low", "mid"],
      b: [["ส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["มัคร", "màk", "奇低 ม（ส 领读按高类定调）", "/m/", "短元音 อั", "/a/", "清尾 ค", "/k/（ร 不发音）", "发第 2 声 · 低调"],
          ["งาน", "ngaan", "奇低 ง", "/ng/", "长元音 อา", "/aa/", "浊尾 น", "/n/", "发第 1 声 · 平调"]] },
    "เกษตรกร": { r: "gà-sèet-dtrà-gɔɔn", tones: ["low", "low", "low", "mid"],
      b: [["ก", "gà", "中辅音 ก", "/k/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["เษต", "sèet", "高辅音 ษ", "/s/", "长元音 เอ", "/ee/", "清尾 ต", "/t/", "发第 2 声 · 低调（特殊读法：เกษตร 历史拼写倒装）"],
          ["ตร", "dtrà", "中辅音 ตร", "/tr/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["กร", "gɔɔn", "中辅音 ก", "/k/", "长元音 ออ", "/ɔɔ/", "浊尾 ร", "/n/", "发第 1 声 · 平调"]] },
    "ประกาศนียบัตร": { r: "bprà-gaa-sà-nii-yá-bàt", tones: ["low", "mid", "low", "mid", "high", "low"],
      b: [["ประ", "bprà", "中辅音 ปร", "/pr/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["กา", "gaa", "中辅音 ก", "/k/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["ศ", "sà", "高辅音 ศ", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["นี", "nii", "奇低 น", "/n/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"],
          ["ย", "yá", "奇低 ย", "/y/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["บัตร", "bàt", "中辅音 บ", "/b/", "短元音 อั", "/a/", "清尾 ต", "/t/", "发第 2 声 · 低调"]] },
    "แสดง": { r: "sà-dɛɛng", tones: ["low", "mid"],
      b: [["แส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调（特殊读法）"],
          ["ดง", "dɛɛng", "中辅音 ด", "/d/", "长元音 แอ（前置元音 แ 跨音节书写）", "/ɛɛ/", "浊尾 ง", "/ng/", "发第 1 声 · 平调"]] },
    "นักแสดง": { r: "nák-sà-dɛɛng", tones: ["high", "low", "mid"],
      b: [["นัก", "nák", "奇低 น", "/n/", "短元音 อั", "/a/", "清尾 ก", "/k/", "发第 4 声 · 高调"],
          ["แส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调（特殊读法）"],
          ["ดง", "dɛɛng", "中辅音 ด", "/d/", "长元音 แอ（前置元音 แ 跨音节书写）", "/ɛɛ/", "浊尾 ง", "/ng/", "发第 1 声 · 平调"]] },
    "เซรามิก": { r: "see-raa-mìk", tones: ["mid", "mid", "low"],
      b: [["เซ", "see", "偶低 ซ", "/s/", "长元音 เอ", "/ee/", "无尾", "", "发第 1 声 · 平调"],
          ["รา", "raa", "奇低 ร", "/r/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["มิก", "mìk", "奇低 ม", "/m/", "短元音 อิ", "/i/", "清尾 ก", "/k/", "发第 2 声 · 低调"]] },
    "แอปธนาคาร": { r: "ɛ́p-thá-naa-khaan", tones: ["high", "high", "mid", "mid"],
      b: [["แอป", "ɛ́p", "中辅音 อ", "//", "长元音 แอ", "/ɛɛ/", "清尾 ป", "/p/", "发第 4 声 · 高调（外来词惯读）"],
          ["ธ", "thá", "偶低 ธ", "/th/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["นา", "naa", "奇低 น", "/n/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["คาร", "khaan", "偶低 ค", "/kh/", "长元音 อา", "/aa/", "浊尾 ร", "/n/", "发第 1 声 · 平调"]] },
    /* สบายๆ 不入例外词典：ๆ 整词重复已由 repeatUnitText 通用逻辑覆盖
       （有罗马音按重复块、无罗马音按轻读首音节双音节词），不硬编码单例 */
    "โจร": { r: "joon", tones: ["mid"],
      b: [["โจร", "joon", "中辅音 จ", "/tɕ/", "长元音 โอ", "/oo/", "浊尾 ร", "/n/", "发第 1 声 · 平调"]] }
  };
  /* 短元音开音节尾音标注（2026-12-15 735词审计合入）：短元音+无写出尾音实为
     隐含喉塞音 /ʔ/ 促声（引擎声调本就按清尾定调，中/高→2、低→4），旧标注只写
     「无尾」与声调对不上、易误读成舒声。ไ-/ใ-/เ-า/ฤ 特殊元音是活音节不在此列；
     ก็ 规则第2声、口语惯读第3声，单独注变读。 */
  function fixDeadLabel(b) {
    return b.map(function (x) {
      var y = x.slice();
      if (y[4] && y[4].indexOf("短元音") === 0 && y[6] === "无尾") {
        if (y[0] === "ก็") {
          y[6] = "无尾（短元音隐含喉塞音 /ʔ/ 本应发第 2 声，口语惯读变第 3 声）"; y[7] = "/ʔ/";
          if (y[8].indexOf("变读") < 0) y[8] += "（口语变读）";
        } else {
          y[6] = "无尾（短元音开音节隐含喉塞音 /ʔ/，按清尾定调）"; y[7] = "/ʔ/";
        }
      }
      return y;
    });
  }
  function analyzeWord(thai, roman) {
    /* 词条注释剥离：คน（量词）型括号注释不是泰文词面，按实词分析 */
    if (thai && /[（(]/.test(String(thai))) thai = String(thai).replace(/[（(][^）)]*[）)]/g, "");
    /* 连字符全量归一（normalizeHyphens）：泰文词面与罗马音双侧入口统一，
       免 ไป‑กลับ 型词面判非泰文、罗马音按 - 拆段失败 */
    if (thai) thai = normalizeHyphens(thai);
    if (roman) roman = normalizeHyphens(roman);
    /* 缩写逐字母读（อบต./รปภ. 型）：每字母读「辅音+ออ」平调，属固定读法 */
    var userSuppliedRoman = !!roman;
    var exc = EXCEPTION_DICT[String(thai || "").trim()];
    if (exc && exc.b && (!exc.noRomanOnly || !userSuppliedRoman)) return { b: fixDeadLabel(exc.b.map(function (row) { return row.slice(); })), warnings: [], toneMismatches: 0, noRoman: false };
    if (!roman && exc) roman = exc.r;
    /* 复合词稳定变读词素（第二批发音推导审计，交叉验证后）：
       โทร- 作 tele- 前缀读 thoo-rá-（โทรทัศน์/โทรเลข/โทรสาร 型，ร 是 rá 音节
       不是静音、更不是ทร丛 troo；Gemini 建议拼 โทร+ทัศน์ 会漏 rá，不收）；
       โทรหา/โทรมา/โทรวิดีโอ 口语 thoo- 例外整词/既有路径，โทรศัพท์ 走既有子词。
       词尾 -โทร 读 thoo（เบอร์โทร 型，ร 不发音）。โหล 复合词读 lǒo（ห นำ ล，
       โหลแก้ว/ขวดโหล 型），โหลด（lòot）不触发。แสดง/แชร์/ลิงก์ 复合词
       现路径已正确（子词/静音符），不另加拼接免误伤 */
    if (!roman && thai) {
      var cleanM = String(thai).trim().replace(/[\s-]/g, "");
      /* สาธารณ- 巴利词素（2026-12-16 新闻检查，双源：皇家学会转引
         สาธารณะ /สา-ทา-ระ-นะ/、Volubilis/ThaiFlip 一致）：ร 是 ระ 的声母、
         ณ 是 นะ 的声母，不是 ธาร 尾音 /n/，更不是 รณ 闭音节 ron；
         สาธารณะ/สาธารณชน/สาธารณสุข 同型。ณ 后接元音符时 ณ 归下一音节
         （สาธารณูปโภค สา-ทา-ระ-ณูป-โภค），只拼 สา-ทา-ระ + 尾段现算 */
      if (cleanM.indexOf("สาธารณ") === 0 && cleanM.length > 6) {
        var satHead = [
          ["สา", "sǎa", "高辅音 ส", "/s/", "长元音 อา", "/aa/", "无尾", "", "发第 5 声 · 升调"],
          ["ธา", "thaa", "低辅音 ธ", "/th/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["ร", "rá", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"]
        ];
        var satRest = cleanM.slice(6);
        var satTailTxt = null;
        if (satRest.charAt(0) === "ะ") {
          satHead.push(["ณะ", "ná", "低辅音 ณ", "/n/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"]);
          satTailTxt = satRest.slice(1);
        } else if ("ัิีึืุู็่้๊๋ำ".indexOf(satRest.charAt(0)) >= 0) {
          satTailTxt = "ณ" + satRest;
        } else {
          satHead.push(["ณ", "ná", "低辅音 ณ", "/n/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"]);
          satTailTxt = satRest;
        }
        var satTail = satTailTxt ? analyzeWord(satTailTxt, null) : { b: [], warnings: [], toneMismatches: 0 };
        if (satTail && satTail.b) return { b: fixDeadLabel(satHead.concat(satTail.b)),
          warnings: satTail.warnings, toneMismatches: satTail.toneMismatches, noRoman: true };
      }
      /* 例外词典稳定词素进复合词（2026-12-16 新闻检查）：特殊读法只认整词时，
         คอมพิวเตอร์ 拼进 ซูเปอร์คอมพิวเตอร์/ร้านคอมพิวเตอร์ 后 khom-phíw-tə̂ə
         丢失变 khɔɔm-phiu-dtəə。机制：清单内词素在复合词中按例外罗马音分析，
         前后段现算拼接；只收读音稳定的外来词素，เมตร 只认词尾（กิโลเมตร 型，
         เมตรา 不触发）。边界后接元音符/声调符说明不是词素边界，不触发 */
      var COMPOUND_EXC = ["คอมพิวเตอร์", "อินเทอร์เน็ต", "แอปเปิล", "คลินิก"];
      for (var cei = 0; cei < COMPOUND_EXC.length; cei++) {
        var cem = COMPOUND_EXC[cei], cePos = cleanM.indexOf(cem);
        if (cePos < 0 || cleanM === cem) continue;
        var ceTailTxt = cleanM.slice(cePos + cem.length);
        if (ceTailTxt && "ะัิีึืุู็่้๊๋ำ".indexOf(ceTailTxt.charAt(0)) >= 0) continue;
        var ceHeadTxt = cleanM.slice(0, cePos);
        var ceHead = ceHeadTxt ? analyzeWord(ceHeadTxt, null) : { b: [], warnings: [], toneMismatches: 0 };
        var ceMid = analyzeWord(cem, EXCEPTION_DICT[cem].r);
        var ceTail = ceTailTxt ? analyzeWord(ceTailTxt, null) : { b: [], warnings: [], toneMismatches: 0 };
        if (ceHead && ceMid && ceTail && ceMid.b.length) return { b: fixDeadLabel(ceHead.b.concat(ceMid.b).concat(ceTail.b)),
          warnings: ceHead.warnings.concat(ceTail.warnings),
          toneMismatches: ceHead.toneMismatches + ceTail.toneMismatches, noRoman: true };
      }
      if (cleanM.length > 4 && cleanM.slice(-4) === "เมตร") {
        var metHead = analyzeWord(cleanM.slice(0, -4), null);
        var metMid = analyzeWord("เมตร", EXCEPTION_DICT["เมตร"].r);
        if (metHead && metMid && metHead.b.length && metMid.b.length) return { b: fixDeadLabel(metHead.b.concat(metMid.b)),
          warnings: metHead.warnings, toneMismatches: metHead.toneMismatches, noRoman: true };
      }
      /* โทร 作动词+动词（โทรกลับ/โทรบอก/โทรแจ้ง 型）读 thoo-，ร 不发音，
         不是 tele- 前缀 thoo-rá-（GPT750审计）；บัตร- 复合词读 bàt-（ร 不发音） */
      var telVerb = cleanM.match(/^โทร(กลับ|บอก|แจ้ง|ถาม|สั่ง|นัด|ให้|ไป|ติดต่อ|ยืนยัน)/);
      if (telVerb) {
        var tvTail = analyzeWord(cleanM.slice(3), null);
        if (tvTail && tvTail.b.length) return { b: fixDeadLabel(EXCEPTION_DICT["โทร"].b.map(function (row) { return row.slice(); }).concat(tvTail.b)),
          warnings: tvTail.warnings, toneMismatches: tvTail.toneMismatches, noRoman: true };
      }
      if (cleanM.length > 4 && cleanM.indexOf("บัตร") === 0) {
        var batTail = analyzeWord(cleanM.slice(4), null);
        if (batTail && batTail.b.length) return { b: fixDeadLabel(EXCEPTION_DICT["บัตร"].b.map(function (row) { return row.slice(); }).concat(batTail.b)),
          warnings: batTail.warnings, toneMismatches: batTail.toneMismatches, noRoman: true };
      }
      if (cleanM.length > 4 && cleanM.indexOf("โทร") === 0 &&
          cleanM.indexOf("โทรหา") !== 0 && cleanM.indexOf("โทรมา") !== 0 &&
          cleanM.indexOf("โทรวิดีโอ") !== 0 && cleanM.indexOf("โทรศัพท์") !== 0 &&
          cleanM.indexOf("โทรคมนาคม") !== 0 &&
          (CONSONANTS.has(cleanM[3]) || "เแโใไ".indexOf(cleanM[3]) >= 0)) {
        var telTail = analyzeWord(cleanM.slice(3), null);
        if (telTail && telTail.b.length) {
          return { b: fixDeadLabel([
            ["โท", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"],
            ["ร", "rá", "奇低 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"]
          ].concat(telTail.b)), warnings: telTail.warnings, toneMismatches: telTail.toneMismatches, noRoman: true };
        }
      }
      if (cleanM.length > 3 && cleanM.slice(-3) === "โทร") {
        var telHead = analyzeWord(cleanM.slice(0, -3), null);
        if (telHead && telHead.b.length) {
          return { b: fixDeadLabel(telHead.b.concat(EXCEPTION_DICT["โทร"].b.map(function (row) { return row.slice(); }))),
            warnings: telHead.warnings, toneMismatches: telHead.toneMismatches, noRoman: true };
        }
      }
      var loPos = cleanM.indexOf("โหล");
      if (cleanM.length > 3 && loPos >= 0 && cleanM[loPos + 3] !== "ด") {
        var loHead = loPos ? analyzeWord(cleanM.slice(0, loPos), null) : { b: [], warnings: [], toneMismatches: 0 };
        var loTailTxt = cleanM.slice(loPos + 3);
        var loTail = loTailTxt ? analyzeWord(loTailTxt, null) : { b: [], warnings: [], toneMismatches: 0 };
        if (loHead && loTail) {
          return { b: fixDeadLabel(loHead.b.concat(EXCEPTION_DICT["โหล"].b.map(function (row) { return row.slice(); })).concat(loTail.b)),
            warnings: loHead.warnings.concat(loTail.warnings),
            toneMismatches: loHead.toneMismatches + loTail.toneMismatches, noRoman: true };
        }
      }
    }
    var abbr = String(thai || "").trim();
    /* 月份缩写带元音（มี.ค./มิ.ย. 型，11维审计）：读全称，按全称分析并注明；
       กม./ชม. 等多义缩写不猜，不在此表 */
    var MONTH_ABBR = { "ม.ค.": ["มกราคม", "mòk-gà-raa-khom"], "ก.พ.": ["กุมภาพันธ์", "gum-phaa-phan"],
      "มี.ค.": ["มีนาคม", "mii-naa-khom"], "เม.ย.": ["เมษายน", "mee-sǎa-yon"],
      "พ.ค.": ["พฤษภาคม", "phrʉ́t-sà-phaa-khom"], "มิ.ย.": ["มิถุนายน", "mí-thù-naa-yon"],
      "ก.ค.": ["กรกฎาคม", "gà-rá-gà-daa-khom"], "ส.ค.": ["สิงหาคม", "sǐng-hǎa-khom"],
      "ก.ย.": ["กันยายน", "gan-yaa-yon"], "ต.ค.": ["ตุลาคม", "dtù-laa-khom"],
      "พ.ย.": ["พฤศจิกายน", "phrʉ́t-sà-jì-gaa-yon"], "ธ.ค.": ["ธันวาคม", "tan-waa-khom"] };
    if (MONTH_ABBR[abbr]) {
      var mRes = analyzeWord(MONTH_ABBR[abbr][0], MONTH_ABBR[abbr][1]);
      if (mRes && mRes.b.length) {
        var mB = mRes.b.map(function (row) { return row.slice(); });
        mB[mB.length - 1][8] += "（月份缩写 " + abbr + " 读全称 " + MONTH_ABBR[abbr][0] + "）";
        return { b: mB, warnings: mRes.warnings, toneMismatches: 0, noRoman: true };
      }
    }
    if (abbr === "ฯลฯ") {
      return { b: [["ฯลฯ", "lá", "奇低 ล", "/l/", "短元音 อะ", "/a/",
        "无尾（短元音开音节隐含喉塞音 /ʔ/，按清尾定调）", "/ʔ/", "发第 4 声 · 高调（ไปยาลใหญ่，读 ละ）"]],
        warnings: [], toneMismatches: 0, noRoman: true };
    }
    if (/^[ก-ฮ]+\.$/.test(abbr) || /^[ก-ฮ](?:\.[ก-ฮ])+\.?$/.test(abbr)) {
      var letters = abbr.replace(/\./g, "").split("");
      var ABBR_ONSET = { "ก": "g", "ข": "kh", "ค": "kh", "ฆ": "kh", "จ": "j", "ฉ": "ch", "ช": "ch", "ซ": "s", "ศ": "s", "ษ": "s", "ส": "s", "ฎ": "d", "ด": "d", "ฏ": "dt", "ต": "dt", "ฐ": "th", "ถ": "th", "ท": "th", "ธ": "th", "ฑ": "th", "ฒ": "th", "บ": "b", "ป": "bp", "ผ": "ph", "พ": "ph", "ภ": "ph", "ฝ": "f", "ฟ": "f", "อ": "" };
      var ab = letters.map(function (ch) {
        /* 缩写罗马音声母按站内体例写送气（ภ=phɔɔ 非 pɔɔ，735词审计 รปภ.）；
           ONSETS 是无送气匹配表，不能直接拿来拼罗马音 */
        var on = (ch in ABBR_ONSET) ? ABBR_ONSET[ch] : ((ONSETS[ch] || [""])[0] || "");
        return [ch, on + "ɔɔ", CLASS_CN[consonantClass(ch)] + " " + ch, "/" + (IPA_ONSET[ch] || on) + "/",
                "长元音 ออ", "/ɔɔ/", "无尾", "", "发第 1 声 · 平调（缩写逐字母读）"];
      });
      return { b: ab, warnings: [], toneMismatches: 0, noRoman: false };
    }
    /* ๆ 无罗马音分块分析：展开文本整串切分会跨重复边界误切
       （สนุกสนุก 切出 ก 孤立音节型），按「前段 / 重复单位 / 后段」分块
       各自分析再拼接，边界即词界。有罗马音时走下方罗马音引导整串切分 */
    if (!roman && thai && String(thai).indexOf(MAI_YAMOK) >= 0) {
      var yamokSegs = String(thai).replace(/ /g, "").replace(/-/g, "").split(MAI_YAMOK);
      var yamokChunks = [yamokSegs[0]], yamokExpanded = yamokSegs[0], yamokOk = !!yamokSegs[0];
      for (var yi = 1; yamokOk && yi < yamokSegs.length; yi++) {
        var yamokUnit = repeatUnitText(yamokExpanded, []);
        if (!yamokUnit) { yamokOk = false; break; }
        yamokChunks.push(yamokUnit);
        yamokExpanded += yamokUnit + yamokSegs[yi];
        if (yamokSegs[yi]) yamokChunks.push(yamokSegs[yi]);
      }
      if (yamokOk) {
        var yamokB = [], yamokWarn = [];
        for (var yj = 0; yj < yamokChunks.length; yj++) {
          var yamokRes = analyzeWord(yamokChunks[yj], null);
          if (!yamokRes || !yamokRes.b.length) { yamokOk = false; break; }
          yamokB = yamokB.concat(yamokRes.b);
          yamokWarn = yamokWarn.concat(yamokRes.warnings);
        }
        if (yamokOk) return { b: fixDeadLabel(yamokB), warnings: yamokWarn, toneMismatches: 0, noRoman: true };
      }
    }
    var preRoman = roman ? splitRoman(roman) : [];
    var working = normalizeWorking(thai, preRoman);
    if (!working) return null;
    if (/[0-9\u0E50-\u0E59]/.test(working)) return null;
    var hasThai = false, hasCons = false, i, ch;
    for (i = 0; i < working.length; i++) {
      ch = working[i];
      if (ch >= "\u0E00" && ch <= "\u0E7F") hasThai = true;
      if (CONSONANTS.has(ch) || ch === "ฤ" || ch === "ฦ") hasCons = true;
    }
    if (!hasThai || !hasCons) return null;
    /* 只允许泰文字母/符号（含 ๆ ฯ 已处理）；混入拉丁字母等直接判失败，不硬算 */
    for (i = 0; i < working.length; i++) {
      ch = working[i];
      if (!(ch >= "\u0E00" && ch <= "\u0E7F")) return null;
    }
    if (working.length > 30) return null;

    if (!preRoman.length) {
      var NO_ROMAN_IRREG = {
        "เศรษฐกิจ": [
          ["เศรษ", "sèet", "高辅音 ศร", "/s/", "长元音 เอ", "/ee/", "清尾 ษ", "/t/", "发第 2 声 · 低调"],
          ["ฐ", "thà", "高辅音 ฐ", "/th/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["กิจ", "gìt", "中辅音 ก", "/k/", "短元音 อิ", "/i/", "清尾 จ", "/t/", "发第 2 声 · 低调"]
        ],
        "เกษตร": [
          ["ก", "gà", "中辅音 ก", "/k/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["เษตร", "sèet", "高辅音 ษ", "/s/", "长元音 เอ", "/ee/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "การเกษตร": [
          ["การ", "gaan", "中辅音 ก", "/k/", "长元音 อา", "/aa/", "浊尾 ร", "/n/", "发第 1 声 · 平调"],
          ["ก", "gà", "中辅音 ก", "/k/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["เษตร", "sèet", "高辅音 ษ", "/s/", "长元音 เอ", "/ee/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "เกษตรกร": [
          ["ก", "gà", "中辅音 ก", "/k/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["เษต", "sèet", "高辅音 ษ", "/s/", "长元音 เอ", "/ee/", "清尾 ต", "/t/", "发第 2 声 · 低调"],
          ["ตร", "dtrà", "中辅音 ตร", "/tr/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["กร", "gɔɔn", "中辅音 ก", "/k/", "长元音 ออ", "/ɔɔ/", "浊尾 ร", "/n/", "发第 1 声 · 平调"]
        ],
        "ศตวรรษ": [
          ["ศ", "sà", "高辅音 ศ", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ต", "dtà", "中辅音 ต", "/t/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["วรรษ", "wát", "低辅音 ว", "/w/", "短元音 อั", "/a/", "清尾 ษ", "/t/", "发第 4 声 · 高调"]
        ],
        "อิสระ": [
          ["อิส", "ìt", "中辅音 อ", "//", "短元音 อิ", "/i/", "清尾 ส", "/t/", "发第 2 声 · 低调"],
          ["ส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ระ", "rà", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"]
        ],
        "สารสนเทศ": [
          ["สา", "sǎa", "高辅音 ส", "/s/", "长元音 อา", "/aa/", "无尾", "", "发第 5 声 · 升调"],
          ["ร", "rá", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["สน", "sǒn", "高辅音 ส", "/s/", "短元音 โอะ", "/o/", "浊尾 น", "/n/", "发第 5 声 · 升调"],
          ["เทศ", "thêet", "低辅音 ท", "/th/", "长元音 เอ", "/ee/", "清尾 ศ", "/t/", "发第 3 声 · 降调"]
        ],
        "ธุรกรรม": [
          ["ธุ", "thú", "低辅音 ธ", "/th/", "短元音 อุ", "/u/", "无尾", "", "发第 4 声 · 高调"],
          ["ร", "rá", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["กรรม", "gam", "中辅音 ก", "/k/", "短元音 อั", "/a/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "สนทนา": [
          ["สน", "sǒn", "高辅音 ส", "/s/", "短元音 โอะ", "/o/", "浊尾 น", "/n/", "发第 5 声 · 升调"],
          ["ท", "thá", "低辅音 ท", "/th/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["นา", "naa", "低辅音 น", "/n/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "วัตถุประสงค์": [
          ["วัต", "wát", "低辅音 ว", "/w/", "短元音 อั", "/a/", "清尾 ต", "/t/", "发第 4 声 · 高调"],
          ["ถุ", "thù", "高辅音 ถ", "/th/", "短元音 อุ", "/u/", "无尾", "", "发第 2 声 · 低调"],
          ["ประ", "bprà", "中辅音 ปร", "/pr/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["สงค์", "sǒng", "高辅音 ส", "/s/", "短元音 โอะ", "/o/", "浊尾 ง", "/ng/", "发第 5 声 · 升调"]
        ],
        "จริยธรรม": [
          ["จ", "jà", "中辅音 จ", "/tɕ/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ริ", "rí", "低辅音 ร", "/r/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["ย", "yá", "奇低 ย", "/y/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ธรรม", "tham", "低辅音 ท", "/th/", "短元音 อั", "/a/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "พิจารณา": [
          ["พิ", "phí", "低辅音 พ", "/ph/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["จา", "jaa", "中辅音 จ", "/tɕ/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["ร", "rá", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ณา", "naa", "低辅音 ณ", "/n/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "พรหม": [
          ["พรหม", "phrom", "低辅音 พ", "/ph/", "短元音 โอะ", "/o/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "ประกาศนียบัตร": [
          ["ประ", "bprà", "中辅音 ปร", "/pr/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["กา", "gaa", "中辅音 ก", "/k/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["ศ", "sà", "高辅音 ศ", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["นี", "nii", "奇低 น", "/n/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"],
          ["ย", "yá", "奇低 ย", "/y/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["บัตร", "bàt", "中辅音 บ", "/b/", "短元音 อั", "/a/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "เทคโนโลยี": [
          ["เทค", "thék", "低辅音 ท", "/th/", "短元音 เอะ", "/e/", "清尾 ค", "/k/", "发第 4 声 · 高调"],
          ["โน", "noo", "低辅音 น", "/n/", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"],
          ["โล", "loo", "低辅音 ล", "/l/", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"],
          ["ยี", "yii", "低辅音 ย", "/y/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "พุทธ": [
          ["พุทธ", "phút", "低辅音 พ", "/ph/", "短元音 อุ", "/u/", "清尾 ท", "/t/", "发第 4 声 · 高调"]
        ],
        "พัฒนา": [
          ["พั", "phát", "低辅音 พ", "/ph/", "短元音 อั", "/a/", "清尾 ฒ", "/t/", "发第 4 声 · 高调"],
          ["ฒ", "thá", "低辅音 ฒ", "/th/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["นา", "naa", "低辅音 น", "/n/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "วิทยาศาสตร์": [
          ["วิ", "wít", "低辅音 ว", "/w/", "短元音 อิ", "/i/", "清尾 ท", "/t/", "发第 4 声 · 高调"],
          ["ท", "thá", "低辅音 ท", "/th/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ยา", "yaa", "低辅音 ย", "/y/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["ศาสตร์", "sàat", "高辅音 ศ", "/s/", "长元音 อา", "/aa/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "ดัชนี": [
          ["ดั", "dàt", "中辅音 ด", "/d/", "短元音 อั", "/a/", "清尾 ช", "/t/", "发第 2 声 · 低调"],
          ["ช", "chá", "低辅音 ช", "/ch/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["นี", "nii", "奇低 น", "/n/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "กรณี": [
          ["ก", "gà", "中辅音 ก", "/k/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ร", "rá", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ณี", "nii", "低辅音 ณ", "/n/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "ยุติธรรม": [
          ["ยุ", "yút", "低辅音 ย", "/y/", "短元音 อุ", "/u/", "清尾 ต", "/t/", "发第 4 声 · 高调"],
          ["ติ", "dtì", "中辅音 ต", "/t/", "短元音 อิ", "/i/", "无尾", "", "发第 2 声 · 低调"],
          ["ธรรม", "tham", "低辅音 ท", "/th/", "短元音 อั", "/a/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "ปรนัย": [
          ["ป", "bpà", "中辅音 ป", "/p/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ร", "rà", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["นัย", "nai", "低辅音 น", "/n/", "短元音 อั", "/a/", "浊尾 ย", "/j/", "发第 1 声 · 平调"]
        ],
        "สัญลักษณ์": [
          ["สัญ", "sǎn", "高辅音 ส", "/s/", "短元音 อั", "/a/", "浊尾 ญ", "/n/", "发第 5 声 · 升调"],
          ["ญ", "yá", "低辅音 ญ", "/y/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ลักษณ์", "lák", "低辅音 ล", "/l/", "短元音 อั", "/a/", "清尾 ก", "/k/", "发第 4 声 · 高调"]
        ],
        "ภูมิภาค": [
          ["ภู", "phuu", "低辅音 พ", "/ph/", "长元音 อู", "/uu/", "无尾", "", "发第 1 声 · 平调"],
          ["มิ", "mí", "低辅音 ม", "/m/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["ภาค", "phâak", "低辅音 พ", "/ph/", "长元音 อา", "/aa/", "清尾 ค", "/k/", "发第 3 声 · 降调"]
        ],
        "เสนอ": [
          ["เส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["นอ", "nə̌ə", "低辅音 น", "/n/", "长元音 เออ", "/əə/", "无尾", "", "发第 5 声 · 升调"]
        ],
        "แสดง": [
          ["แส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ดง", "dɛɛng", "中辅音 ด", "/d/", "长元音 แอ（前置元音 แ 跨音节书写）", "/ɛɛ/", "浊尾 ง", "/ng/", "发第 1 声 · 平调"]
        ],
        "เสมอ": [
          ["เส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["มอ", "mə̌ə", "低辅音 ม", "/m/", "长元音 เออ", "/əə/", "无尾", "", "发第 5 声 · 升调"]
        ],
        "เฉลี่ย": [
          ["เฉ", "chà", "高辅音 ฉ", "/ch/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ลี่ย", "lìa", "低辅音 ล", "/l/", "长元音 เอีย", "/ia/", "无尾", "", "发第 2 声 · 低调（标 ่）"]
        ],
        "เฉลิม": [
          ["เฉ", "chà", "高辅音 ฉ", "/ch/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ลิม", "lə̌əm", "低辅音 ล", "/l/", "长元音 เออ", "/əə/", "浊尾 ม", "/m/", "发第 5 声 · 升调"]
        ],
        "เฉพาะ": [
          ["เฉ", "chà", "高辅音 ฉ", "/ch/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["พาะ", "phɔ́", "低辅音 พ", "/ph/", "短元音 เอาะ", "/ɔ/", "无尾", "", "发第 4 声 · 高调"]
        ],
        "เกียรติ": [
          ["เกียรติ", "gìat", "中辅音 ก", "/k/", "长元音 เอีย", "/ia/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "เฉลิมพระเกียรติ": [
          ["เฉ", "chà", "高辅音 ฉ", "/ch/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ลิม", "lə̌əm", "低辅音 ล", "/l/", "长元音 เออ", "/əə/", "浊尾 ม", "/m/", "发第 5 声 · 升调"],
          ["พระ", "phrá", "低辅音 พร", "/phr/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["เกียรติ", "gìat", "中辅音 ก", "/k/", "长元音 เอีย", "/ia/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "เสลภูมิ": [
          ["เส", "sěe", "高辅音 ส", "/s/", "长元音 เอ", "/ee/", "无尾", "", "发第 5 声 · 升调"],
          ["ล", "lá", "低辅音 ล", "/l/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ภูมิ", "phuum", "低辅音 พ", "/ph/", "长元音 อู", "/uu/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "นิพนธ์": [
          ["นิ", "ní", "低辅音 น", "/n/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["พนธ์", "phon", "低辅音 พ", "/ph/", "短元音 โอะ", "/o/", "浊尾 น", "/n/", "发第 1 声 · 平调"]
        ],
        "วิทยานิพนธ์": [
          ["วิท", "wít", "低辅音 ว", "/w/", "短元音 อิ", "/i/", "清尾 ท", "/t/", "发第 4 声 · 高调"],
          ["ยา", "yaa", "低辅音 ย", "/y/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["นิ", "ní", "低辅音 น", "/n/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["พนธ์", "phon", "低辅音 พ", "/ph/", "短元音 โอะ", "/o/", "浊尾 น", "/n/", "发第 1 声 · 平调"]
        ],
        "ภริยา": [
          ["ภ", "phá", "低辅音 พ", "/ph/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ริ", "rí", "低辅音 ร", "/r/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["ยา", "yaa", "低辅音 ย", "/y/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "ดิจิทัล": [
          ["ดิ", "dì", "中辅音 ด", "/d/", "短元音 อิ", "/i/", "无尾", "", "发第 2 声 · 低调"],
          ["จิ", "jì", "中辅音 จ", "/tɕ/", "短元音 อิ", "/i/", "无尾", "", "发第 2 声 · 低调"],
          ["ทัล", "thân", "低辅音 ท", "/th/", "短元音 อั", "/a/", "浊尾 ล", "/n/", "发第 3 声 · 降调"]
        ],
        "ยุโรป": [
          ["ยุ", "yú", "低辅音 ย", "/y/", "短元音 อุ", "/u/", "无尾", "", "发第 4 声 · 高调"],
          ["โรป", "ròop", "低辅音 ร", "/r/", "长元音 โอ", "/oo/", "清尾 ป", "/p/", "发第 2 声 · 低调"]
        ],
        "แวดล้อม": [
          ["แวด", "wɛ̂ɛt", "低辅音 ว", "/w/", "长元音 แอ", "/ɛɛ/", "清尾 ด", "/t/", "发第 3 声 · 降调"],
          ["ล้อม", "lɔ̂ɔm", "奇低 ล", "/l/", "长元音 ออ", "/ɔɔ/", "浊尾 ม", "/m/", "发第 3 声 · 降调（标 ้）"]
        ],
        "เทคนิค": [
          ["เทค", "thék", "低辅音 ท", "/th/", "短元音 เอะ", "/e/", "清尾 ค", "/k/", "发第 4 声 · 高调"],
          ["นิค", "nìk", "奇低 น（外来词定调）", "/n/", "短元音 อิ", "/i/", "清尾 ค", "/k/", "发第 2 声 · 低调"]
        ],
        "เผชิญ": [
          ["เผ", "phà", "高辅音 ผ", "/ph/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ชิญ", "chəən", "低辅音 ช", "/ch/", "长元音 เออ", "/əə/", "浊尾 ญ", "/n/", "发第 1 声 · 平调"]
        ],
        "เกษตรศาสตร์": [
          ["ก", "gà", "中辅音 ก", "/k/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["เษต", "sèet", "高辅音 ษ", "/s/", "长元音 เอ", "/ee/", "清尾 ต", "/t/", "发第 2 声 · 低调"],
          ["ร", "dtà", "中辅音 ต", "/t/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ศาสตร์", "sàat", "高辅音 ศ", "/s/", "长元音 อา", "/aa/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "ประวัติศาสตร์": [
          ["ประ", "bprà", "中辅音 ปร", "/pr/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["วัติ", "wàt", "低辅音 ว", "/w/", "短元音 อั", "/a/", "清尾 ต", "/t/", "发第 2 声 · 低调"],
          ["ติ", "dtì", "中辅音 ต", "/t/", "短元音 อิ", "/i/", "无尾", "", "发第 2 声 · 低调"],
          ["ศาสตร์", "sàat", "高辅音 ศ", "/s/", "长元音 อา", "/aa/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "อาชีวศึกษา": [
          ["อา", "aa", "中辅音 อ", "//", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["ชี", "chii", "低辅音 ช", "/ch/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"],
          ["ว", "wá", "低辅音 ว", "/w/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ศึก", "sʉ̀k", "高辅音 ศ", "/s/", "短元音 อึ", "/ʉ/", "清尾 ก", "/k/", "发第 2 声 · 低调"],
          ["ษา", "sǎa", "高辅音 ษ", "/s/", "长元音 อา", "/aa/", "无尾", "", "发第 5 声 · 升调"]
        ],
        "สถาปนา": [
          ["ส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ถา", "thǎa", "高辅音 ถ", "/th/", "长元音 อา", "/aa/", "无尾", "", "发第 5 声 · 升调"],
          ["ป", "bpà", "中辅音 ป", "/p/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["นา", "naa", "低辅音 น", "/n/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "ศรีอยุธยา": [
          ["ศรี", "sǐi", "高辅音 ศร", "/s/", "长元音 อี", "/ii/", "无尾", "", "发第 5 声 · 升调"],
          ["อ", "à", "中辅音 อ", "//", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ยุท", "yút", "低辅音 ย", "/y/", "短元音 อุ", "/u/", "清尾 ท", "/t/", "发第 4 声 · 高调"],
          ["ธ", "thá", "低辅音 ธ", "/th/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ยา", "yaa", "低辅音 ย", "/y/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"]
        ],
        "จุฬาลงกรณ์": [
          ["จุ", "jù", "中辅音 จ", "/tɕ/", "短元音 อุ", "/u/", "无尾", "", "发第 2 声 · 低调"],
          ["ฬา", "laa", "低辅音 ฬ", "/l/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["ลง", "long", "低辅音 ล", "/l/", "短元音 โอะ", "/o/", "浊尾 ง", "/ng/", "发第 1 声 · 平调"],
          ["กรณ์", "gɔɔn", "中辅音 ก", "/k/", "长元音 ออ", "/ɔɔ/", "浊尾 ร", "/n/", "发第 1 声 · 平调"]
        ],
        "ศาสนสถาน": [
          ["ศาส", "sàat", "高辅音 ศ", "/s/", "长元音 อา", "/aa/", "清尾 ส", "/t/", "发第 2 声 · 低调"],
          ["ส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["น", "ná", "低辅音 น", "/n/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ถาน", "thǎan", "高辅音 ถ", "/th/", "长元音 อา", "/aa/", "浊尾 น", "/n/", "发第 5 声 · 升调"]
        ],
        "ประชาธิปไตย": [
          ["ประ", "bprà", "中辅音 ปร", "/pr/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ชา", "chaa", "低辅音 ช", "/ch/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["ธิป", "thí", "低辅音 ธ", "/th/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["ป", "bpà", "中辅音 ป", "/p/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ไตย", "dtai", "中辅音 ต", "/t/", "短元音 อั", "/a/", "浊尾 ย", "/j/", "发第 1 声 · 平调"]
        ],
        "บูรณาการ": [
          ["บู", "buu", "中辅音 บ", "/b/", "长元音 อู", "/uu/", "无尾", "", "发第 1 声 · 平调"],
          ["ร", "rá", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ณา", "naa", "低辅音 ณ", "/n/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["การ", "gaan", "中辅音 ก", "/k/", "长元音 อา", "/aa/", "浊尾 ร", "/n/", "发第 1 声 · 平调"]
        ],
        "อุปกรณ์": [
          ["อุป", "ùp", "中辅音 อ", "//", "短元音 อุ", "/u/", "清尾 ป", "/p/", "发第 2 声 · 低调"],
          ["ป", "bpà", "中辅音 ป", "/p/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["กรณ์", "gɔɔn", "中辅音 ก", "/k/", "长元音 ออ", "/ɔɔ/", "浊尾 ร", "/n/", "发第 1 声 · 平调"]
        ],
        "มนุษยศาสตร์": [
          ["มะ", "má", "低辅音 ม", "/m/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["นุษ", "nút", "低辅音 น", "/n/", "短元音 อุ", "/u/", "清尾 ษ", "/t/", "发第 4 声 · 高调"],
          ["ส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ย", "yá", "低辅音 ย", "/y/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ศาสตร์", "sàat", "高辅音 ศ", "/s/", "长元音 อา", "/aa/", "清尾 ต", "/t/", "发第 2 声 · 低调"]
        ],
        "ธุรกิจ": [
          ["ธุ", "thú", "低辅音 ธ", "/th/", "短元音 อุ", "/u/", "无尾", "", "发第 4 声 · 高调"],
          ["ร", "rá", "低辅音 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["กิจ", "gìt", "中辅音 ก", "/k/", "短元音 อิ", "/i/", "清尾 จ", "/t/", "发第 2 声 · 低调"]
        ],
        "ชนบท": [
          ["ชน", "chon", "低辅音 ช", "/ch/", "短元音 โอะ", "/o/", "浊尾 น", "/n/", "发第 1 声 · 平调"],
          ["น", "ná", "低辅音 น", "/n/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["บท", "bòt", "中辅音 บ", "/b/", "短元音 โอะ", "/o/", "清尾 ท", "/t/", "发第 2 声 · 低调"]
        ],
        "พุทธศาสนา": [
          ["พุท", "phút", "低辅音 พ", "/ph/", "短元音 อุ", "/u/", "清尾 ท", "/t/", "发第 4 声 · 高调"],
          ["ธ", "thá", "低辅音 ธ", "/th/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ศาส", "sàat", "高辅音 ศ", "/s/", "长元音 อา", "/aa/", "清尾 ส", "/t/", "发第 2 声 · 低调"],
          ["ส", "sà", "高辅音 ส", "/s/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["นา", "nǎa", "低辅音 น（ส 领读按高类定调）", "/n/", "长元音 อา", "/aa/", "无尾", "", "发第 5 声 · 升调"]
        ],
        "สมควร": [
          ["สม", "sǒm", "高辅音 ส", "/s/", "隐含 อะ/โอะ", "/o/", "浊尾 ม", "/m/", "发第 5 声 · 升调"],
          ["ควร", "khuan", "低辅音 ค", "/kh/", "长元音 อัว", "/ua/", "浊尾 ร", "/n/", "发第 1 声 · 平调"]
        ],
        "อักขรวิธี": [
          ["อัก", "àk", "中辅音 อ", "", "短元音 อั", "/a/", "清尾 ก", "/k/", "发第 2 声 · 低调"],
          ["ข", "khà", "高辅音 ข", "/kh/", "隐含 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ร", "rà", "低辅音 ร", "/r/", "隐含 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["วิ", "wí", "低辅音 ว", "/w/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["ธี", "thii", "低辅音 ท", "/th/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"]
        ],
        /* ปริญญา 以实际发音为主（2026-12-13 用户定）：拼写带 ปริ 字面构成，
           实际连读 bprìn-yaa，不拆 bpà-rin 多余短音节；ปริญญาตรี/โท/เอก
           经子词命中同口径。 */
        "ปริญญา": [
          ["ปริญ", "bprìn", "中辅音 ปร（拼写 ปริ，实际连读）", "/pr/", "短元音 อิ", "/i/", "浊尾 ญ", "/n/", "发第 2 声 · 低调"],
          ["ญา", "yaa", "低辅音 ญ", "/y/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"]
        ],
        /* 外来科技术语覆写（2026-12-15 专业词审查方案第 4 项）：ล/ส 作外来词尾音、
           เ-ิล 特殊定调、短 ออ+ส 等无字形判据者走覆写表，不硬改通用规则 */
        "โฮลเมียม": [
          ["โฮล", "hool", "低辅音 ฮ", "/h/", "长元音 โอ", "/oo/", "浊尾 ล", "/n/", "发第 1 声 · 平调"],
          ["เมียม", "miam", "低辅音 ม", "/m/", "长元音 เอีย", "/ia/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "มอสโกเวียม": [
          ["มอส", "mɔ́ɔt", "低辅音 ม", "/m/", "短元音 เอาะ", "/ɔ/", "清尾 ส", "/t/", "发第 4 声 · 高调"],
          ["โก", "koo", "中辅音 ก", "/k/", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"],
          ["เวียม", "wiam", "低辅音 ว", "/w/", "长元音 เอีย", "/ia/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "การรีไซเคิล": [
          ["การ", "kaan", "中辅音 ก", "/k/", "长元音 อา", "/aa/", "浊尾 ร", "/n/", "发第 1 声 · 平调"],
          ["รี", "rii", "低辅音 ร", "/r/", "长元音 อี", "/ii/", "无尾", "", "发第 1 声 · 平调"],
          ["ไซ", "say", "低辅音 ซ", "/s/", "短元音 ไอ", "/ai/", "无尾", "", "发第 1 声 · 平调"],
          ["เคิล", "khə̂ən", "低辅音 ค", "/kh/", "长元音 เออ", "/əə/", "浊尾 ล", "/n/", "发第 3 声 · 降调"]
        ],
        "แพลทินัม": [
          ["แพล", "phlɛɛ", "低辅音 พล", "/phl/", "长元音 แอ", "/ɛɛ/", "无尾", "", "发第 1 声 · 平调"],
          ["ทิ", "thí", "低辅音 ท", "/th/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["นัม", "nam", "低辅音 น", "/n/", "短元音 อั", "/a/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "อะลูมิเนียม": [
          ["อะ", "à", "中辅音 อ", "", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ลู", "luu", "低辅音 ล", "/l/", "长元音 อู", "/uu/", "无尾", "", "发第 1 声 · 平调"],
          ["มิ", "mí", "低辅音 ม", "/m/", "短元音 อิ", "/i/", "无尾", "", "发第 4 声 · 高调"],
          ["เนียม", "niam", "低辅音 น", "/n/", "长元音 เอีย", "/ia/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "หินชนวน": [
          ["หิน", "hǐn", "高辅音 ห", "/h/", "短元音 อิ", "/i/", "浊尾 น", "/n/", "发第 5 声 · 升调"],
          ["ช", "chá", "低辅音 ช", "/ch/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["นวน", "nuan", "低辅音 น", "/n/", "长元音 อัว", "/ua/", "浊尾 น", "/n/", "发第 1 声 · 平调"]
        ],
        "โบรอน": [
          ["โบ", "boo", "中辅音 บ", "/b/", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"],
          ["รอน", "rɔɔn", "低辅音 ร", "/r/", "长元音 ออ", "/ɔɔ/", "浊尾 น", "/n/", "发第 1 声 · 平调"]
        ],
        "ปรอท": [
          ["ป", "bpà", "中辅音 ป", "/p/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["รอท", "rɔ̀ɔt", "奇低 ร（ป 领读按中类定调）", "/r/", "长元音 ออ", "/ɔɔ/", "清尾 ท", "/t/", "发第 2 声 · 低调"]
        ],
        "โทรศัพท์": [
          ["โท", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"],
          ["ร", "rá", "奇低 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ศัพท์", "sàp", "高辅音 ศ", "/s/", "短元音 อั", "/a/", "清尾 พ", "/p/", "发第 2 声 · 低调"]
        ],
        "โทรคมนาคม": [
          ["โท", "thoo", "偶低 ท", "/th/", "长元音 โอ", "/oo/", "无尾", "", "发第 1 声 · 平调"],
          ["ร", "rá", "奇低 ร", "/r/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ค", "khá", "偶低 ค", "/kh/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["มะ", "má", "奇低 ม", "/m/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["นา", "naa", "奇低 น", "/n/", "长元音 อา", "/aa/", "无尾", "", "发第 1 声 · 平调"],
          ["คม", "khom", "偶低 ค", "/kh/", "短元音 โอะ", "/o/", "浊尾 ม", "/m/", "发第 1 声 · 平调"]
        ],
        "เจตคติ": [
          ["เจ", "jèet", "中辅音 จ", "/tɕ/", "长元音 เอ", "/ee/", "清尾 ต", "/t/", "发第 2 声 · 低调"],
          ["ต", "dtà", "中辅音 ต", "/t/", "短元音 อะ", "/a/", "无尾", "", "发第 2 声 · 低调"],
          ["ค", "khá", "低辅音 ค", "/kh/", "短元音 อะ", "/a/", "无尾", "", "发第 4 声 · 高调"],
          ["ติ", "dtì", "中辅音 ต", "/t/", "短元音 อิ", "/i/", "无尾", "", "发第 2 声 · 低调"]
        ]
      };
      if (NO_ROMAN_IRREG[working]) {
        return { b: fixDeadLabel(NO_ROMAN_IRREG[working].map(function (row) { return row.slice(); })), warnings: [], toneMismatches: 0, noRoman: true };
      }
      var subKeys = Object.keys(NO_ROMAN_IRREG).filter(function (k) { return (k.length >= 5 || k === "เสนอ" || k === "แสดง" || k === "เสมอ") && k !== "พุทธ" && k !== "พรหม"; }).sort(function (a, b) { return b.length - a.length; });
      for (var ski = 0; ski < subKeys.length; ski++) {
        var sk = subKeys[ski], skPos = working.indexOf(sk);
        if (skPos >= 0) {
          var leftPart = working.slice(0, skPos), rightPart = working.slice(skPos + sk.length);
          var leftRes = leftPart ? analyzeWord(leftPart, null) : { b: [], warnings: [], toneMismatches: 0, noRoman: true };
          var rightRes = rightPart ? analyzeWord(rightPart, null) : { b: [], warnings: [], toneMismatches: 0, noRoman: true };
          if (leftRes && rightRes) {
            return {
              b: fixDeadLabel(leftRes.b.concat(NO_ROMAN_IRREG[sk].map(function (row) { return row.slice(); })).concat(rightRes.b)),
              warnings: leftRes.warnings.concat(rightRes.warnings),
              toneMismatches: leftRes.toneMismatches + rightRes.toneMismatches,
              noRoman: true
            };
          }
        }
      }
    }
    var romanSylls = preRoman;
    var res = null;
    if (romanSylls.length) res = syllabify(working, romanSylls, !userSuppliedRoman);
    if (!res) { res = syllabify(working, null, !userSuppliedRoman); if (res) romanSylls = []; }
    if (!res) return null;
    var infos = res.parse;
    if (!infos.length || infos.length > 14) return null;

    var b = [], warnings = [], toneMismatches = 0, prevFinText = null;
    for (i = 0; i < infos.length; i++) {
      var info = infos[i];
      if (EXCEPTION_DICT[working] && (!EXCEPTION_DICT[working].noRomanOnly || !userSuppliedRoman) && EXCEPTION_DICT[working].tones[i]) info.force_tone = EXCEPTION_DICT[working].tones[i];
      var S = working.slice(info.start, info.end);
      var rrFollows = info.end < working.length && working[info.end] === "ร";
      var nextSound = null;
      if (i + 1 < infos.length) {
        var nk = infos[i + 1].onset_key || infos[i + 1].initial[0];
        if (nk in FINAL_SOUND) nextSound = [nk, FINAL_SOUND[nk]];
      }
      var romanSyll = romanSylls.length ? romanSylls[i] : null;
      var plain = romanSyll !== null ? plainRoman(romanSyll) : "";
      var rs = analyzeSlice(S, info, plain, nextSound, rrFollows);
      warnings = warnings.concat(rs.warnings.map(function (w) { return S + ": " + w; }));

      var onsetR, vowelR, finalR, silentFin;
      if (romanSyll !== null) {
        var parts = splitRomanParts(plain, rs.final_text);
        onsetR = parts[0]; vowelR = parts[1]; finalR = parts[2]; silentFin = parts[3];
      } else {
        var syn = synthRomanSyllable(info, rs, working);
        if (syn === null) return null;
        romanSyll = syn;
        var pp = plainRoman(syn);
        var p2 = splitRomanParts(pp, rs.final_text);
        onsetR = p2[0]; vowelR = p2[1]; finalR = p2[2]; silentFin = p2[3];
      }
      var tone = toneOf(info); /* 合入修正：不收静音符回退规则声调，เมนต์/ลิงก์ toneMismatches 回退 */
      /* 带静音符 ์ 的借词/固定读法（2026-12-11 复核表 #375/#406）：เตอร์/เอาท์ 型
         声调不服拼读矩阵（中辅音长元音活音节规则推第 1 声，实读 tôe 第 3 声 /
         áo 第 4 声），罗马音段带明确调号时以罗马音（已核实读音）为准，
         面板推导行据此注「带静音符、属特殊读法」，不冒充规则推导。
         罗马音无调号（无调体例词库）不触发，避免把无调误读成第 1 声覆盖规则 */
      if (S.indexOf(KARAN) >= 0 && romanSylls.length && romanSylls[i] &&
          /[̀́̂̌]/.test(String(romanSylls[i]).normalize("NFD"))) {
        /* 11维审计：覆盖前先记规则与罗马音不一致，免审计被掩盖（借词定调与罗马音标错
           在此层不可分，面板仍以已核实罗马音为准，mismatch 计数供数据审计逐条裁） */
        if (tone !== romanTone(romanSylls[i])) toneMismatches += 1;
        tone = romanTone(romanSylls[i]);
      }
      if (romanSylls.length && tone !== romanTone(romanSylls[i])) toneMismatches += 1;

      var finText = rs.final_text;
      var f6, f7;
      if (rs.final_implicit && S.indexOf("ำ") >= 0) { f6 = "浊尾 ม（ม 类，-ำ 含）"; f7 = "/m/"; } /* -ำ 尾音按定版标浊尾 ม 类，不写无尾 */
      else if (!finText) { f6 = "无尾"; f7 = ""; }
      else if (silentFin) {
        /* 罗马音段没写出 coda（อุโบสถ = bòo、โฮส = hoo 型，尾音块档3-②）：
           泰文侧尾音已知，按类属照常标清/浊尾 + 类属音，不再落「尾音 X」兜底行 */
        var grpS = FINAL_GROUP[finText];
        /* 尾音口径（2026-12-10 14:29 用户定版，DEV.md §106）：清尾（死音节）
           仅限塞音尾 3 组（-ก/-ด/-บ 类），浊尾（活音节）仅限响音尾 5 组
           （-ง/-น/-ม/-ย/-ว 类）；ร 作尾读 /n/ 归 -น 组，随组标浊尾——
           FINAL_GROUP[ร] 本就在 แม่กน、不属 STOP_GROUPS，下式天然落浊尾，
           无需特判。此处只产标注文字：声调由 info 独立推导、不读此标签 */
        var kindS = grpS && STOP_GROUPS[grpS[0]] ? "清尾" : "浊尾";
        f6 = kindS + " " + finText;
        var sndS = finalSoundLetter(finText);
        f7 = sndS ? "/" + sndS + "/" : "";
      }
      else {
        var grp = FINAL_GROUP[finText];
        var kind = grp && STOP_GROUPS[grp[0]] ? "清尾" : "浊尾";
        f6 = kind + " " + finText;
        /* 尾音音标与尾音分组严格对应（第二批审计）：ล/ร 作尾归 -น 类标 /n/，
           英语音译罗马音写 l/w（อีเมล mew/เซล seel 型）不进音标栏，备注说明 */
        var eff = (finText === "ล" || finText === "ร") ? finalSoundLetter(finText) : finalR;
        if ((finText === "ล" || finText === "ร") && finalR && finalR !== eff) f6 += "（罗马音作 " + finalR + "）";
        if (!eff) eff = finText === "ว" ? "o" : (finText === "ย" ? "i" : (finalSoundLetter(finText) || ""));
        f7 = eff ? "/" + eff + "/" : "";
      }
      var mark = info.tone_mark;
      /* 音标行口径（2026-12-10 用户裁定）：s[3] 成分驱动、与罗马音拼写
         解耦（ipaOnsetOf），罗马音声母只作一字两用丛读的证实信号 */
      var ipaOnset = ipaOnsetOf(info, rs, S, working, onsetR, prevFinText);
      prevFinText = rs.final_text;
      /* 辅音行类别写字母本类（2026-12-15 3000表审查）：单响音被领读时 info.cls 是借类，
         旧标注把 ม/น/ล 写成「高辅音/中辅音」误导（สมุด/ตลาด/คลินิก 型混杂）；
         现写本类 + 领读注明，声调仍按借类推导 */
      var consLabel = (rs.initial_text === "ฤ" || rs.initial_text === "ฦ") ? "奇低 " + rs.initial_text :
        CLASS_CN[info.cls] + " " + rs.initial_text;
      var overrideDiff = info.force_tone && info.force_tone !== computeTone(info.cls, info.live, info.vowel_long, info.tone_mark);
      if (!overrideDiff && info.initial && info.initial.length === 1 && "งญณนมยรลวฬ".indexOf(info.initial) >= 0 &&
          consonantClass(info.initial) === "C" && info.cls !== "C" &&
          computeTone("C", info.live, info.vowel_long, info.tone_mark) !== tone) { /* 借类与本类同调（อันตราย ราย 型）不注领读，免误导 */
        var leaderTxt = i > 0 ? (infos[i - 1].initial || "") : "";
        consLabel = "低辅音 " + rs.initial_text + "（" + (leaderTxt ? leaderTxt + " " : "") + "领读按" + CLASS_CN[info.cls].replace("辅音", "") + "类定调）";
      } else if (info.initial && info.initial.length === 1 && "งญณนมยรลวฬ".indexOf(info.initial) >= 0 &&
          consonantClass(info.initial) === "C" && info.cls !== "C") {
        consLabel = "低辅音 " + rs.initial_text; /* 借类与本类同调：只写本类，不注领读 */
      }
      /* 特殊元音全局统一（用户定版）：直接写「特殊元音 X（短/长）」，括号按实际发音长短——
         -ำ 逐词定（คำ 短/น้ำ 长），ไ-/ใ-/เ-า 发音短，ฤ/ฦ 短、ฤๅ/ฦๅ 长。
         不再写「短/长元音 อำ/ไอ/เอา/ฤ」 */
      /* น้ำ 复合词短读封闭集（第二批审计）：น้ำหนัก/น้ำมัน/น้ำใจ/น้ำตา 的 น้ำ
         实读 nám 短，无罗马音合成不能按 น้ำ 单字长读 náam；带罗马音时以罗马音为准。
         น้ำปลา/น้ำตาล/น้ำแข็ง 等长读不在此集，不泛化 */
      if (!romanSylls.length && S === "น้ำ" && i === 0 &&
          /^(น้ำหนัก|น้ำมัน|น้ำใจ|น้ำตา)/.test(working)) { romanSyll = "nám"; vowelR = "a"; }
      var SPECIAL_VOWEL = { "อำ": "-ำ", "ไอ": "ไ-", "ใอ": "ใ-", "เอา": "เ-า", "ฤ": "ฤ", "ฤๅ": "ฤๅ", "ฦ": "ฦ", "ฦๅ": "ฦๅ" };
      var specialKey = SPECIAL_VOWEL[rs.vowel_text] ? rs.vowel_text : rs.vowel_base;
      var vowelLabel;
      if (SPECIAL_VOWEL[specialKey]) {
        var specialLong = specialKey === "อำ" ? /aa/.test(romanSyll.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) : /* -ำ 长短按实际发音：nám 短（น้ำหนัก 型复合词首音节）/náam 长，括号与罗马音、音标一致 */
          (specialKey === "ฤๅ" || specialKey === "ฦๅ" || (!!rs.vowel_long && (specialKey === "ฤ" || specialKey === "ฦ") && /ๅ/.test(rs.vowel_text || "")));
        vowelLabel = "特殊元音 " + SPECIAL_VOWEL[specialKey] + "（" + (specialLong ? "长" : "短") + "）";
      } else {
        vowelLabel = (rs.vowel_long ? "长元音 " : "短元音 ") + rs.vowel_text;
      }
      /* 带罗马音复合词词素标注对齐（第二批审计）：โทร 词尾 thoo 的 ร 不发音、
         โหล lǒo 是 ห นำ ล 不是 ห+ล尾、แสดง 的 ดง 元音是跨音节 แอ 不是隐含โอะ */
      if (S === "โทร" && plain === "thoo") { consLabel = "偶低 ท"; f6 = "无尾（ร 不发音）"; f7 = ""; }
      if (S === "โหล" && plain === "loo") { consLabel = "高辅音 หล"; ipaOnset = "l"; f6 = "无尾"; f7 = ""; }
      if (S === "ดง" && i > 0 && working.slice(infos[i - 1].start, infos[i - 1].end) === "แส")
        vowelLabel = "长元音 แอ（前置元音 แ 跨音节书写）";
      b.push([
        S,
        romanSyll,
        consLabel,
        "/" + ipaOnset + "/",
        vowelLabel,
        "/" + normalizeLongVowelIpa(vowelR, rs) + "/",
        f6, f7,
        "发第 " + TONE_NO[tone] + " 声 · " + TONE_ZH[tone] + (mark ? "（标 " + mark + "）" : "") +
        ((overrideDiff && S !== "ก็") ? "（特殊读法）" : "")
      ]);
    }
    /* 切片拼回必须与工作串逐字一致（共享尾音的重叠切片除外，引擎口径允许 1 字重叠） */
    var joined = b.map(function (s) { return s[0]; }).join("");
    if (joined !== working) {
      var overlapOk = true, acc = "";
      for (i = 0; i < infos.length; i++) {
        var seg = working.slice(infos[i].start, infos[i].end);
        if (i > 0 && infos[i].start < infos[i - 1].end) acc += seg.slice(infos[i - 1].end - infos[i].start);
        else acc += seg;
      }
      if (acc !== working) overlapOk = false;
      if (!overlapOk) return null;
    }
    extendClusterInitials(b);
    /* ๆ 词罗马音自洽校验：整词重复是 ๆ 的正解（สบายๆ = sà-baai sà-baai，
       repeatUnitText 已按重复块展开）；仍出现声母错套说明罗马音与展开文本
       段数/读音对不齐（旧数据错写型），引导切分会把罗马音按位置硬套。
       逐音节验「罗马音声母
       与声母字母相容」，有一处不相容就整词改走无罗马音重算（罗马音
       改由结构合成），不让错套结果进面板。仅 ๆ 词启用、只验声母相容、
       声调与切分细节仍走原路 */
    if (roman && String(thai).indexOf(MAI_YAMOK) >= 0 && onsetMismatch(b)) {
      var repaired = repairYamokRoman(romanSylls, working);
      var retry = repaired ? analyzeWord(thai, repaired) : null;
      if (!retry) retry = analyzeWord(thai, null);
      if (retry) return retry;
    }
    return { b: fixDeadLabel(b), warnings: warnings, toneMismatches: toneMismatches, noRoman: !!res.noRoman };
  }

  /* 声母相容性：onset（罗马音声母）须是声母字母（组）的可能读音之一。
     前引（ห/อ 领读）按被领字母验；真/假复合按首字母 + 第二字母音验；
     ทร/ศร/สร/ซร 假复合另许 /s/；จ 的 /tɕ/ 单独放行 */
  function onsetCompatible(init, onset) {
    if (onset === "tɕ") return init.charAt(0) === "จ";
    /* จ 的罗马音声母另有 Paiboon 式 c 写法（情景书 cing/càk 型），同为 /tɕ/，
       与 j 并列相容——不认会把 c 式罗马音的正解误判成错套 */
    if (onset === "c") return init.charAt(0) === "จ";
    var eff = init;
    if (init.length === 2 && init.charAt(0) === "ห" && "งญณนมยรลว".indexOf(init.charAt(1)) >= 0) eff = init.charAt(1);
    else if (init === "อย") eff = "ย";
    var cands = {};
    function addBase(letter) {
      (ONSETS[letter] || []).forEach(function (a) {
        cands[a] = 1;
        if (a === "k" || a === "g") { cands["k"] = 1; cands["kh"] = 1; }
        if (a === "p" || a === "bp") { cands["p"] = 1; cands["ph"] = 1; }
        if (a === "t" || a === "dt") { cands["t"] = 1; cands["th"] = 1; }
      });
    }
    if (eff.length === 2) {
      addBase(eff.charAt(0));
      var snd = { "ร": "r", "ล": "l", "ว": "w" }[eff.charAt(1)];
      if (snd) Object.keys(cands).forEach(function (b0) { cands[b0 + snd] = 1; });
      if (CLUSTER_FALSE[eff]) cands["s"] = 1;
    } else {
      addBase(eff);
      /* 成分丛音标（ไกล kl 型：声母行只记首字母、音标丛读）与一字两用
         丛读（มาตรา tr 型）同为正解，不判错套 */
      Object.keys(cands).forEach(function (b0) {
        cands[b0 + "r"] = 1; cands[b0 + "l"] = 1; cands[b0 + "w"] = 1;
      });
      if ("รลว".indexOf(eff) >= 0) { cands["tr"] = 1; cands["thr"] = 1; cands["kr"] = 1; cands["khr"] = 1; cands["pr"] = 1; cands["phr"] = 1; }
    }
    return !!cands[onset];
  }
  /* ๆ 旧式罗马音修复：罗马音段数 R 比展开文本的无引导切分段数 N 多
     surplus=R-N 段时，视为罗马音把 ๆ 写成了整段重复——末份重复块长
     surplus+1 段，删去其前 surplus 段、只留末段（真重复音节），
     罗马音即与展开文本对齐。不满足此形返回 null */
  function repairYamokRoman(romanSylls, expandedWorking) {
    var res = null;
    try { res = syllabify(expandedWorking, null); } catch (e) { res = null; }
    if (!res || !res.parse || !res.parse.length) return null;
    var n = res.parse.length, r = romanSylls.length;
    if (r <= n) return null;
    var surplus = r - n;
    var cutStart = r - (surplus + 1);
    if (cutStart < 0) return null;
    return romanSylls.slice(0, cutStart).concat(romanSylls.slice(r - 1)).join("-");
  }
  function onsetMismatch(b) {
    for (var i = 0; i < b.length; i++) {
      var s = b[i];
      var m = /^(?:高|中|低)辅音\s+(.+)$/.exec(s[2] || "");
      if (!m) continue;
      /* 查罗马音声母（s[1]）与声母字母相容；s[3] 已成分驱动解耦，
         不再等于罗马音声母，不能拿它判错套（สบายๆ 型会被掩盖） */
      var onset = romanOnset(s[1] || "");
      if (!onset) continue;
      /* 领读标注「低辅音 น（ส 领读按高类定调）」括号部分不是声母字母，
         不剥会把 สนุกๆ 型正解误判错套、整词退回无罗马音重算 */
      if (!onsetCompatible(m[1].replace(/（.*$/, "").replace(/\s+/g, ""), onset)) return true;
    }
    return false;
  }

  /* 丛读后处理（与库内存储同一口径，2026-12-08 用户纠错）：解析选中的声母只记单字母、
     但书面起首是真复合（TRUE_CLUSTERS）且 IPA 丛读（或 อัว 形制下的 กว/ขว/คว、
     或 ทร/จร/สร/ศร/ซร 假复合）证实时，把成分行 s[2] 补全为完整辅音组合
     （โกรธ→กร、กว้าง→กว、ขวด→ขว、ควร→คว）；分类仍按首字母，声调推导不变。
     รร 结构（บรรลุ 的 บร、กรรมการ 的 กร，ร 不发音）、สวน 型 ว 作元音、
     พวก 型 ว 在อัว 中一律不补——书面起首按音节结构（剥尾音后、元音之前）现算。 */
  var CLUSTER_W_HARD = { "กว": 1, "ขว": 1, "คว": 1 };
  var CLUSTER_W_SOFT = {}; /* 2026-12-09 裁定收紧：ปว/ผว/พว 退出软丛（+ว 真丛只留 กว/ขว/คว），本表清空、分支自然失效 */
  var CLUSTER_FALSE = { "ทร": 1, "จร": 1, "สร": 1, "ศร": 1, "ซร": 1 };
  var CLUSTER_VSIGNS = "ะัาิีึืุู็ำฤฦ";
  function writtenClusterOnset(T, finLetter) {
    var ch = String(T || "").split(""), i = PRE_VOWELS.has(ch[0]) ? 1 : 0, finPos = -1, k, q;
    if (finLetter && !(finLetter === "ม" && T.indexOf("ำ") >= 0)) {
      for (k = ch.length - 1; k >= i; k--) {
        if (TONE_MARKS.has(ch[k])) continue;
        if (CONSONANTS.has(ch[k])) { if (ch[k] === finLetter) finPos = k; break; }
      }
    }
    var end = finPos >= 0 ? finPos : ch.length, onset = "";
    for (k = i; k < end; k++) {
      var c = ch[k];
      if (TONE_MARKS.has(c)) continue;
      if (CLUSTER_VSIGNS.indexOf(c) >= 0) break;
      if (!CONSONANTS.has(c)) break;
      if (onset === "") { onset = c; continue; }
      if (onset.length === 1) {
        var pair = onset + c;
        if (c === "ร" && ch[k + 1] === "ร") break;
        if (c === "ว") {
          if (CLUSTER_W_HARD[pair]) { onset += c; continue; }
          if (CLUSTER_W_SOFT[pair]) {
            var nxt = null;
            for (q = k + 1; q < end; q++) { if (!TONE_MARKS.has(ch[q])) { nxt = ch[q]; break; } }
            if (nxt !== null && (CLUSTER_VSIGNS.indexOf(nxt) >= 0 || nxt === "อ")) { onset += c; continue; }
          }
          break;
        }
        if (c === "ร" || c === "ล") { if (TRUE_CLUSTERS.has(pair)) { onset += c; continue; } break; }
        break;
      }
      break;
    }
    return onset;
  }
  function extendClusterInitials(b) {
    for (var i = 0; i < b.length; i++) {
      var s = b[i];
      var m = /^(高|中|低)辅音\s+(.+)$/.exec(s[2] || "");
      if (!m) continue;
      var init = m[2].replace(/\s+/g, "");
      if (init.length !== 1) continue;
      var fm = /^(?:清尾|浊尾|尾音)\s+(.)$/.exec(s[6] || "");
      var on = writtenClusterOnset(s[0] || "", fm ? fm[1] : null);
      if (on.length !== 2 || on.charAt(0) !== init || !TRUE_CLUSTERS.has(on)) continue;
      var ipa = (s[3] || "").replace(/\//g, "");
      var ipaCluster = /^(dtr|bpr|bpl|tr|pr|pl|br|bl|dr|gr|gl|gw|kr|kl|kw|fr|fl)/.test(ipa) ||
        /^[gkdtbp](r|l|w)/.test(ipa) ||
        /^(kh|ph|th)(r|l|w)/.test(ipa); /* 2026-12-09 复合块档1-3：送气丛 IPA
          （khr/phl/thr…）旧正则只认不送气形，10 条存量 b 的丛读声母补全不触发 */
      if (ipaCluster || CLUSTER_FALSE[on] || (CLUSTER_W_HARD[on] && (s[4] || "").indexOf("อัว") >= 0)) {
        s[2] = m[1] + "辅音 " + on;
      }
    }
  }

  /* 对外统一入口（页面只调这一个）：
     computeBreakdown(thai, roman) -> 与库内 w.b 同构的数组；算不出/不合理返回 null。
     硬失败口径：切分失败、切片拼不回原词、成分分析出现 warning（未分类字符/元音形未映射/声母对不上）、
     任一音节罗马音为空——一律 null，页面回退「暂无音节成分」，不硬撑。 */
  function computeBreakdown(thai, roman) {
    var out = null;
    try { out = analyzeWord(thai, roman); } catch (e) { return null; }
    if (!out) return null;
    if (out.warnings.length) return null;
    for (var i = 0; i < out.b.length; i++) {
      if (!out.b[i][0] || !out.b[i][1]) return null;
    }
    return out.b;
  }

  global.THAI_ENGINE = {
    computeBreakdown: computeBreakdown,
    analyzeWord: analyzeWord,
    syllabify: syllabify,
    normalizeHyphens: normalizeHyphens,
    splitRoman: splitRoman,
    romanTone: romanTone,
    computeTone: computeTone,
    consonantClass: consonantClass
  };
})(typeof window !== "undefined" ? window : globalThis);
if (typeof module !== "undefined" && module.exports) module.exports = globalThis.THAI_ENGINE;
