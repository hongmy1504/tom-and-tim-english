(function () {
  "use strict";

  const UNITS = Array.isArray(window.WORKBOOK_UNITS) ? window.WORKBOOK_UNITS : [];
  const STORAGE_KEY = "tom_tim_wb_v1";

  const STAGES = [
    { id: 1, label: "Stage 1", sub: "Units 1–25 · Pre-A1", from: 1, to: 25, cls: "s1" },
    { id: 2, label: "Stage 2", sub: "Units 26–50 · A1", from: 26, to: 50, cls: "s2" },
    { id: 3, label: "Stage 3", sub: "Units 51–75 · A2 Flyers", from: 51, to: 75, cls: "s3" },
    { id: 4, label: "Stage 4", sub: "Units 76–100 · Early B1", from: 76, to: 100, cls: "s4" }
  ];

  // ---------- Utility ----------
  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function boldWord(sentence, target) {
    const safeSent = esc(sentence);
    const safeT = String(target || "").trim();
    if (!safeT) return safeSent;
    const escaped = safeT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    try {
      const re = new RegExp(`(?<![A-Za-z])(${escaped})(?![A-Za-z])`, "i");
      return safeSent.replace(re, "<strong>$1</strong>");
    } catch (_) {
      return safeSent;
    }
  }

  function getUnitById(num) {
    return UNITS.find(u => u.unit === num) || null;
  }

  function getUnitVocab(u, tier) {
    const out = [];
    const add = (list, tName, startNum) => {
      (list || []).forEach((w, idx) => {
        out.push({
          ...w,
          tier: tName,
          num: startNum + idx,
          key: `${tName}:${idx}`,
          idx
        });
      });
    };
    if (!tier || tier === "all" || tier === "core") add(u.vocab_core, "core", 1);
    if (!tier || tier === "all" || tier === "levelup") add(u.vocab_levelup, "levelup", 21);
    if (!tier || tier === "all" || tier === "bonus") add(u.vocab_bonus, "bonus", 31);
    return out;
  }

  // ---------- Storage ----------
  function defaultState() {
    return {
      settings: { speed: 1.0, showVi: true, sfx: true },
      units: {},
      missed: [] // array of { unit, key }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        settings: Object.assign(defaultState().settings, parsed.settings || {}),
        units: parsed.units || {},
        missed: Array.isArray(parsed.missed) ? parsed.missed : []
      };
    } catch (_) {
      return defaultState();
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function getUnitProgress(unitNum) {
    if (!state.units[unitNum]) {
      state.units[unitNum] = {
        known: [],
        games: { listen: false, match: false, spell: false, builder: false },
        spellDone: [],
        dialogueRead: [false, false, false],
        storyRead: [false, false, false],
        ican: [false, false, false]
      };
    }
    return state.units[unitNum];
  }

  function getUnitStars(unitNum) {
    const p = state.units[unitNum];
    if (!p) return 0;
    let s = 0;
    if ((p.known || []).length >= 10) s++;
    if (p.games && (p.games.listen || p.games.match)) s++;
    if (p.games && p.games.spell) s++;
    if (p.games && p.games.builder) s++;
    const dDone = (p.dialogueRead || []).some(Boolean);
    const sDone = (p.storyRead || []).some(Boolean);
    if (dDone && sDone) s++;
    return s;
  }

  function getTotalStats() {
    let stars = 0, learned = 0, started = 0;
    UNITS.forEach(u => {
      const p = state.units[u.unit];
      if (!p) return;
      const k = (p.known || []).length;
      learned += k;
      stars += getUnitStars(u.unit);
      if (k > 0 || (p.spellDone || []).length > 0 || Object.values(p.games || {}).some(Boolean)) started++;
    });
    return { stars, learned, started };
  }

  function addMissed(unitNum, key) {
    if (!state.missed.some(m => m.unit === unitNum && m.key === key)) {
      state.missed.push({ unit: unitNum, key });
      saveState();
    }
  }

  function removeMissed(unitNum, key) {
    const before = state.missed.length;
    state.missed = state.missed.filter(m => !(m.unit === unitNum && m.key === key));
    if (state.missed.length !== before) saveState();
  }

  function toggleKnown(unitNum, key, forceState) {
    const p = getUnitProgress(unitNum);
    const idx = p.known.indexOf(key);
    const want = forceState === undefined ? idx === -1 : forceState;
    if (want && idx === -1) p.known.push(key);
    if (!want && idx !== -1) p.known.splice(idx, 1);
    if (want) removeMissed(unitNum, key);
    saveState();
    updateTopbar();
  }

  // ---------- Audio (Web Speech API + Tiny Web Audio SFX) ----------
  const Speech = {
    voice: null,
    queueTimer: null,
    playingQueue: false,
    init() {
      if (!("speechSynthesis" in window)) return;
      const pick = () => {
        const vs = window.speechSynthesis.getVoices() || [];
        if (!vs.length) return;
        this.voice =
          vs.find(v => v.lang === "en-US" && /natural|aria|jenny|guy|google us/i.test(v.name)) ||
          vs.find(v => v.lang === "en-US") ||
          vs.find(v => /^en[-_]/i.test(v.lang)) ||
          vs[0];
      };
      pick();
      window.speechSynthesis.onvoiceschanged = pick;
    },
    stop() {
      this.playingQueue = false;
      clearTimeout(this.queueTimer);
      if ("speechSynthesis" in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
      document.querySelectorAll(".speaking").forEach(el => el.classList.remove("speaking"));
    },
    speak(text, overrideRate, onEnd) {
      if (!text || !("speechSynthesis" in window)) {
        if (onEnd) onEnd();
        return;
      }
      this.stop();
      const utt = new SpeechSynthesisUtterance(String(text));
      utt.lang = "en-US";
      if (this.voice) utt.voice = this.voice;
      utt.rate = overrideRate || state.settings.speed || 1.0;
      utt.pitch = 1.0;
      if (onEnd) {
        utt.onend = () => onEnd();
        utt.onerror = () => onEnd();
      }
      try { window.speechSynthesis.speak(utt); } catch (_) { if (onEnd) onEnd(); }
    },
    playQueue(items, onStep, onDone) {
      this.stop();
      if (!items.length || !("speechSynthesis" in window)) {
        if (onDone) onDone();
        return;
      }
      this.playingQueue = true;
      let i = 0;
      const next = () => {
        if (!this.playingQueue || i >= items.length) {
          this.playingQueue = false;
          document.querySelectorAll(".speaking").forEach(el => el.classList.remove("speaking"));
          if (onDone) onDone();
          return;
        }
        const curIdx = i++;
        if (onStep) onStep(curIdx);
        const utt = new SpeechSynthesisUtterance(String(items[curIdx]));
        utt.lang = "en-US";
        if (this.voice) utt.voice = this.voice;
        utt.rate = state.settings.speed || 1.0;
        utt.onend = () => {
          if (!this.playingQueue) return;
          this.queueTimer = setTimeout(next, 260);
        };
        utt.onerror = () => {
          if (!this.playingQueue) return;
          this.queueTimer = setTimeout(next, 200);
        };
        try { window.speechSynthesis.speak(utt); } catch (_) { next(); }
      };
      next();
    }
  };
  Speech.init();

  let audioCtx = null;
  function beep(freqs, dur) {
    if (!state.settings.sfx) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      let t = audioCtx.currentTime;
      freqs.forEach(f => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.08, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t);
        osc.stop(t + dur);
        t += dur * 0.65;
      });
    } catch (_) {}
  }
  const SFX = {
    correct: () => beep([523, 659], 0.16),
    wrong: () => beep([220, 185], 0.14),
    win: () => beep([523, 659, 784, 1047], 0.22),
    flip: () => beep([420], 0.06)
  };

  // ---------- Confetti ----------
  function fireConfetti() {
    const canvas = document.getElementById("confetti-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = (canvas.width = window.innerWidth);
    const H = (canvas.height = window.innerHeight);
    const colors = ["#2563eb", "#16a34a", "#ea580c", "#eab308", "#ec4899"];
    const pieces = Array.from({ length: 55 }, () => ({
      x: Math.random() * W,
      y: -15 - Math.random() * 60,
      w: 7 + Math.random() * 6,
      h: 5 + Math.random() * 5,
      vx: (Math.random() - 0.5) * 4,
      vy: 3 + Math.random() * 4,
      rot: Math.random() * 360,
      vr: (Math.random() - 0.5) * 10,
      c: colors[Math.floor(Math.random() * colors.length)]
    }));
    let frame = 0;
    const tick = () => {
      ctx.clearRect(0, 0, W, H);
      pieces.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      if (++frame < 95) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, W, H);
    };
    requestAnimationFrame(tick);
  }

  // ---------- Crisp Offline Visual Renderer ----------
  function hexTint(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) return "#eff6ff";
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  function renderVisual(icon, color, word, size) {
    const sz = size || "md";
    const c = color || "#2563eb";
    const ic = String(icon || "📘").trim();
    const px = sz === "lg" ? 68 : sz === "sm" ? 28 : 42;
    const stroke = c.toLowerCase() === "#ffffff" ? "#475569" : "#1e293b";
    let svg = "";

    if (ic === "●") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="${esc(c)}" stroke="${stroke}" stroke-width="2.5"/></svg>`;
    } else if (ic === "○") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#ffffff" stroke="#64748b" stroke-width="3"/></svg>`;
    } else if (ic === "◯") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><circle cx="32" cy="32" r="22" fill="none" stroke="${esc(c)}" stroke-width="7"/></svg>`;
    } else if (ic === "■") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><rect x="10" y="10" width="44" height="44" rx="5" fill="${esc(c)}" stroke="${stroke}" stroke-width="2.5"/></svg>`;
    } else if (ic === "▲") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><polygon points="32,8 56,52 8,52" fill="${esc(c)}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
    } else if (ic === "★") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><polygon points="32,6 39.5,22.5 57.5,24.5 44,36.5 47.8,54 32,45 16.2,54 20,36.5 6.5,24.5 24.5,22.5" fill="${esc(c)}" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
    } else if (ic === "♥") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><path d="M32 54 C10 39 8 20 20 14 C27 11 32 18 32 18 C32 18 37 11 44 14 C56 20 54 39 32 54 Z" fill="${esc(c)}" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
    } else if (ic === "▬") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><rect x="6" y="18" width="52" height="28" rx="4" fill="${esc(c)}" stroke="${stroke}" stroke-width="2.5"/></svg>`;
    } else if (ic === "⬯") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><ellipse cx="32" cy="32" rx="18" ry="25" fill="${esc(c)}" stroke="${stroke}" stroke-width="2.5"/></svg>`;
    } else if (ic === "◆" || ic === "◇") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><polygon points="32,6 56,32 32,58 8,32" fill="${esc(c)}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
    } else if (ic === "—") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><line x1="8" y1="32" x2="56" y2="32" stroke="${esc(c)}" stroke-width="8" stroke-linecap="round"/></svg>`;
    } else if (ic === "•") {
      svg = `<svg width="${px}" height="${px}" viewBox="0 0 64 64"><circle cx="32" cy="32" r="9" fill="${esc(c)}"/></svg>`;
    }

    const bg = hexTint(c, 0.12);
    const border = hexTint(c, 0.35);
    const inner = svg ? svg : `<span style="color:${esc(c)}; line-height:1;">${esc(ic)}</span>`;
    return `<div class="visual-art ${sz}" style="background:${bg}; border-color:${border};" aria-label="${esc(word || "")}">${inner}</div>`;
  }

  // ---------- App Navigation State ----------
  const view = {
    mode: "home", // home | unit | review
    stage: 1,
    search: "",
    unitNum: 1,
    tab: "words", // words | games | spell | grammar | story
    tier: "all",
    wordLayout: "cards", // cards | grid
    fcIndex: 0,
    fcFlipped: false,
    fcOrder: null,
    gameType: "listen", // listen | match
    gameScope: "all", // core | all
    listenState: null,
    matchState: null,
    spellIdx: 0,
    spellInputs: [],
    spellStatus: null,
    spellTiles: [],
    builderIdx: 0,
    builderPlaced: [],
    builderStatus: null,
    builderItems: [],
    reviewItems: [],
    reviewIdx: 0,
    reviewFlipped: false
  };

  // ---------- Topbar ----------
  const appEl = document.getElementById("app");
  const jumpEl = document.getElementById("unit-jump");

  function populateJump() {
    jumpEl.innerHTML = `<option value="">Jump to Unit...</option>` +
      UNITS.map(u => `<option value="${u.unit}">Unit ${u.unit}: ${esc(u.title)}</option>`).join("");
  }

  function updateTopbar() {
    const { stars } = getTotalStats();
    document.getElementById("global-star-count").textContent = stars;

    const btnSpeed = document.getElementById("btn-speed");
    const slow = state.settings.speed < 0.9;
    document.getElementById("speed-icon").textContent = slow ? "🐢" : "🐇";
    document.getElementById("speed-label").textContent = slow ? "0.75x" : "1.0x";
    btnSpeed.classList.toggle("active-orange", slow);

    const btnVi = document.getElementById("btn-vi");
    document.getElementById("vi-label").textContent = state.settings.showVi ? "VI: ON" : "VI: OFF";
    btnVi.classList.toggle("active-blue", state.settings.showVi);

    const btnSfx = document.getElementById("btn-sfx");
    document.getElementById("sfx-icon").textContent = state.settings.sfx ? "🔔" : "🔕";
    btnSfx.classList.toggle("active-green", state.settings.sfx);

    jumpEl.value = view.mode === "unit" ? String(view.unitNum) : "";
  }

  function parseUnitFromUrl() {
    try {
      const h = String(window.location.hash || "");
      const hm = h.match(/unit=(\d+)/i);
      if (hm) {
        const n = parseInt(hm[1], 10);
        if (n >= 1 && n <= 100) return n;
      }
      const q = String(window.location.search || "");
      const qm = q.match(/[?&]unit=(\d+)/i);
      if (qm) {
        const n = parseInt(qm[1], 10);
        if (n >= 1 && n <= 100) return n;
      }
    } catch (_) {}
    return null;
  }

  function syncUrlHash(unitNum) {
    try {
      const next = unitNum ? `#unit=${unitNum}` : window.location.pathname + window.location.search;
      if (window.location.hash !== (unitNum ? `#unit=${unitNum}` : "")) {
        window.history.replaceState(null, "", next);
      }
    } catch (_) {}
  }

  document.getElementById("btn-home").addEventListener("click", () => {
    Speech.stop();
    view.mode = "home";
    syncUrlHash(null);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  jumpEl.addEventListener("change", () => {
    const n = parseInt(jumpEl.value, 10);
    if (n) openUnit(n);
  });
  document.getElementById("btn-speed").addEventListener("click", () => {
    state.settings.speed = state.settings.speed < 0.9 ? 1.0 : 0.75;
    saveState();
    updateTopbar();
  });
  document.getElementById("btn-vi").addEventListener("click", () => {
    state.settings.showVi = !state.settings.showVi;
    saveState();
    updateTopbar();
    render();
  });
  document.getElementById("btn-sfx").addEventListener("click", () => {
    state.settings.sfx = !state.settings.sfx;
    saveState();
    updateTopbar();
  });

  function openUnit(num, tab) {
    Speech.stop();
    const u = getUnitById(num);
    if (!u) return;
    view.mode = "unit";
    view.unitNum = num;
    view.stage = u.stage;
    view.tab = tab || "words";
    view.fcIndex = 0;
    view.fcFlipped = false;
    view.fcOrder = null;
    view.listenState = null;
    view.matchState = null;
    view.spellIdx = 0;
    view.builderIdx = 0;
    view.builderItems = buildUnitSentences(u);
    initSpellItem(u, 0);
    initBuilderItem(0);
    syncUrlHash(num);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------- HOME VIEW ----------
  function renderHome() {
    const { stars, learned, started } = getTotalStats();
    const missedCount = state.missed.length;
    const q = view.search.trim().toLowerCase();

    const filteredUnits = q
      ? UNITS.filter(u => String(u.unit) === q || `unit ${u.unit}`.includes(q) || u.title.toLowerCase().includes(q))
      : UNITS.filter(u => u.stage === view.stage);

    const stageTabsHtml = STAGES.map(st => {
      const stageUnits = UNITS.filter(u => u.stage === st.id);
      const earned = stageUnits.reduce((sum, u) => sum + getUnitStars(u.unit), 0);
      const pct = Math.round((earned / (stageUnits.length * 5)) * 100);
      return `
        <button class="stage-tab ${st.cls} ${!q && view.stage === st.id ? "active" : ""}" data-stage="${st.id}">
          <div class="stage-tab-title">${st.label}</div>
          <div class="stage-tab-sub">${st.sub} · ⭐ ${earned}/125</div>
          <div class="mini-bar"><div class="mini-bar-fill" style="width:${pct}%"></div></div>
        </button>`;
    }).join("");

    const cardsHtml = filteredUnits.length
      ? filteredUnits.map(u => {
          const stNum = u.stage;
          const numCls = stNum === 2 ? "s2" : stNum === 4 ? "s4" : "";
          const starsN = getUnitStars(u.unit);
          const knownN = (state.units[u.unit]?.known || []).length;
          const starStr = "★".repeat(starsN) + "☆".repeat(5 - starsN);
          return `
            <button class="unit-card" data-open-unit="${u.unit}">
              <div class="unit-card-top">
                <span class="unit-num ${numCls}">Unit ${u.unit}</span>
                <span class="unit-icon">${esc(u.title_icon || "📘")}</span>
              </div>
              <div class="unit-title">${esc(u.title)}</div>
              <div class="unit-meta">
                <span>${knownN}/35 words</span>
                <span class="unit-stars" aria-label="${starsN} stars">${starStr}</span>
              </div>
            </button>`;
        }).join("")
      : `<div class="panel" style="grid-column:1/-1; text-align:center;">No units match "<strong>${esc(view.search)}</strong>".</div>`;

    appEl.innerHTML = `
      <section class="hero">
        <div class="hero-text">
          <h1>Tom &amp; Tim English Workbook</h1>
          <p>Interactive 100-Unit Practice · Listen, Flashcards, Games, Look &amp; Spell, Patterns &amp; Stories (100% Offline)</p>
        </div>
        <img src="./assets/mascot_tom_tim.jpg" alt="Tom and Tim" class="hero-mascot" onerror="this.style.display='none'" />
      </section>

      <section class="stats-grid">
        <div class="stat-card blue">
          <span class="stat-val">${started} / 100</span>
          <span class="stat-lbl">Units Started</span>
        </div>
        <div class="stat-card green">
          <span class="stat-val">${learned} / 3,500</span>
          <span class="stat-lbl">Words Learned</span>
        </div>
        <div class="stat-card orange">
          <span class="stat-val">⭐ ${stars} / 500</span>
          <span class="stat-lbl">Total Stars Earned</span>
        </div>
      </section>

      ${missedCount > 0 ? `
        <button class="review-cta" id="btn-start-review">
          <span>🔁 Review Missed Words — <strong>${missedCount} word${missedCount > 1 ? "s" : ""}</strong> waiting!</span>
          <span class="btn btn-orange btn-sm">Practice Now →</span>
        </button>` : ""}

      <div class="toolbar-row">
        <input id="search-input" class="search-input" type="search" placeholder="🔍 Search unit number or topic (e.g. animals, 25, travel)..." value="${esc(view.search)}" />
      </div>

      <div class="stage-tabs">${stageTabsHtml}</div>
      <div class="unit-grid">${cardsHtml}</div>

      <footer class="home-footer">
        <span>Saved automatically on this device · Best voice in Microsoft Edge or Chrome</span>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-ghost btn-sm" id="btn-export">💾 Backup Progress</button>
          <button class="btn btn-ghost btn-sm" id="btn-import">📂 Restore</button>
          <button class="btn btn-ghost btn-sm" id="btn-reset" style="color:#b91c1c;">Reset</button>
          <input type="file" id="import-file" accept=".json" class="hidden" />
        </div>
      </footer>
    `;

    appEl.querySelectorAll("[data-stage]").forEach(btn => {
      btn.addEventListener("click", () => {
        view.stage = parseInt(btn.dataset.stage, 10);
        view.search = "";
        renderHome();
      });
    });
    appEl.querySelectorAll("[data-open-unit]").forEach(btn => {
      btn.addEventListener("click", () => openUnit(parseInt(btn.dataset.openUnit, 10)));
    });
    const srch = document.getElementById("search-input");
    srch.addEventListener("input", e => {
      view.search = e.target.value;
      const pos = srch.selectionStart;
      renderHome();
      const s2 = document.getElementById("search-input");
      if (s2) { s2.focus(); try { s2.setSelectionRange(pos, pos); } catch (_) {} }
    });
    const revBtn = document.getElementById("btn-start-review");
    if (revBtn) revBtn.addEventListener("click", startReviewSession);

    document.getElementById("btn-export").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "tom_tim_progress.json";
      a.click();
      URL.revokeObjectURL(url);
    });
    document.getElementById("btn-import").addEventListener("click", () => document.getElementById("import-file").click());
    document.getElementById("import-file").addEventListener("change", e => {
      const f = e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const obj = JSON.parse(String(reader.result));
          if (obj && obj.units) {
            state = Object.assign(defaultState(), obj);
            saveState();
            updateTopbar();
            renderHome();
          }
        } catch (_) { alert("Invalid backup file."); }
      };
      reader.readAsText(f);
    });
    document.getElementById("btn-reset").addEventListener("click", () => {
      if (confirm("Reset all learned words, stars, and progress?")) {
        state = defaultState();
        saveState();
        updateTopbar();
        renderHome();
      }
    });
  }

  // ---------- REVIEW MISSED WORDS VIEW ----------
  function startReviewSession() {
    Speech.stop();
    view.reviewItems = state.missed.map(m => {
      const u = getUnitById(m.unit);
      if (!u) return null;
      const w = getUnitVocab(u, "all").find(x => x.key === m.key);
      return w ? { unit: u, word: w } : null;
    }).filter(Boolean);
    view.reviewIdx = 0;
    view.reviewFlipped = false;
    view.mode = "review";
    render();
  }

  function renderReview() {
    if (!view.reviewItems.length) {
      view.mode = "home";
      render();
      return;
    }
    const item = view.reviewItems[view.reviewIdx];
    const w = item.word;
    const tCls = w.tier === "levelup" ? "tier-levelup" : w.tier === "bonus" ? "tier-bonus" : "";
    appEl.innerHTML = `
      <div class="unit-banner" style="background:var(--orange);">
        <div class="unit-banner-left">
          <div class="unit-banner-icon">🔁</div>
          <div>
            <h1>Review Missed Words</h1>
            <div class="unit-banner-sub">${view.reviewIdx + 1} / ${view.reviewItems.length} · From Unit ${item.unit.unit}: ${esc(item.unit.title)}</div>
          </div>
        </div>
        <button class="btn btn-white-alpha" id="rev-back">← Back Home</button>
      </div>

      <div class="fc-stage">
        <div class="fc-card ${view.reviewFlipped ? "flipped" : ""}" id="rev-card">
          <div class="fc-face ${tCls}">
            <span class="fc-tier-badge ${w.tier}">Unit ${item.unit.unit}</span>
            ${renderVisual(w.icon, w.icon_color, w.word, "lg")}
            <div class="fc-word">${esc(w.word)}</div>
            <div class="fc-pos">(${esc(w.pos)}) <span class="fc-ipa">${esc(w.ipa)}</span></div>
            <button class="btn btn-soft-blue btn-sm" id="rev-speak">🔊 Listen</button>
            <div class="fc-hint">Tap card to flip &amp; see meaning</div>
          </div>
          <div class="fc-face fc-back ${tCls}">
            <span class="fc-tier-badge ${w.tier}">Back</span>
            <div class="fc-vi">${esc(w.vi)}</div>
            <div class="fc-example">${boldWord(w.example, w.word)}</div>
            <button class="btn btn-soft-green btn-sm" id="rev-speak-ex">🔊 Hear Example</button>
          </div>
        </div>
      </div>

      <div class="fc-controls">
        <button class="btn btn-green" id="rev-gotit">✅ Got it! Remove from Review</button>
        <button class="btn btn-soft-orange" id="rev-next">Next Word →</button>
      </div>
    `;
    document.getElementById("rev-back").addEventListener("click", () => { Speech.stop(); view.mode = "home"; render(); });
    document.getElementById("rev-card").addEventListener("click", e => {
      if (e.target.closest("button")) return;
      view.reviewFlipped = !view.reviewFlipped;
      SFX.flip();
      e.currentTarget.classList.toggle("flipped", view.reviewFlipped);
    });
    document.getElementById("rev-speak").addEventListener("click", () => Speech.speak(w.word));
    document.getElementById("rev-speak-ex").addEventListener("click", () => Speech.speak(w.example));
    document.getElementById("rev-gotit").addEventListener("click", () => {
      toggleKnown(item.unit.unit, w.key, true);
      SFX.correct();
      view.reviewItems.splice(view.reviewIdx, 1);
      if (view.reviewIdx >= view.reviewItems.length) view.reviewIdx = 0;
      view.reviewFlipped = false;
      if (!view.reviewItems.length) { SFX.win(); fireConfetti(); }
      renderReview();
    });
    document.getElementById("rev-next").addEventListener("click", () => {
      view.reviewIdx = (view.reviewIdx + 1) % view.reviewItems.length;
      view.reviewFlipped = false;
      renderReview();
    });
  }

  // ---------- UNIT SHELL ----------
  function renderUnit() {
    const u = getUnitById(view.unitNum);
    if (!u) return renderHome();
    const starsN = getUnitStars(u.unit);
    const starStr = "★".repeat(starsN) + "☆".repeat(5 - starsN);

    const tabs = [
      { id: "words", label: "🃏 Words (35)", cls: "" },
      { id: "games", label: "🎯 Play Games", cls: "orange" },
      { id: "spell", label: "✏️ Look & Spell (20)", cls: "" },
      { id: "grammar", label: "💬 Patterns & Grammar", cls: "green" },
      { id: "story", label: "📖 Dialogue & Story", cls: "green" }
    ];

    appEl.innerHTML = `
      <div class="unit-banner">
        <div class="unit-banner-left">
          <div class="unit-banner-icon">${esc(u.title_icon || "📘")}</div>
          <div>
            <h1>Unit ${u.unit}: ${esc(u.title)}</h1>
            <div class="unit-banner-sub">Stage ${u.stage} · ${starStr} (${starsN}/5) · ${(getUnitProgress(u.unit).known || []).length}/35 words learned</div>
          </div>
        </div>
        <div class="unit-nav-row">
          <button class="btn btn-white-alpha" id="u-prev" ${u.unit <= 1 ? "disabled" : ""}>← Prev</button>
          <button class="btn btn-white-alpha" id="u-next" ${u.unit >= 100 ? "disabled" : ""}>Next →</button>
        </div>
      </div>

      <nav class="unit-tabs">
        ${tabs.map(t => `<button class="tab-btn ${view.tab === t.id ? "active " + t.cls : ""}" data-tab="${t.id}">${t.label}</button>`).join("")}
      </nav>

      <div id="tab-content"></div>
    `;

    document.getElementById("u-prev").addEventListener("click", () => { if (u.unit > 1) openUnit(u.unit - 1, view.tab); });
    document.getElementById("u-next").addEventListener("click", () => { if (u.unit < 100) openUnit(u.unit + 1, view.tab); });
    appEl.querySelectorAll("[data-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        Speech.stop();
        view.tab = btn.dataset.tab;
        if (view.tab === "spell") initSpellItem(u, view.spellIdx);
        if (view.tab === "grammar" && !view.builderItems.length) {
          view.builderItems = buildUnitSentences(u);
          initBuilderItem(0);
        }
        renderUnit();
      });
    });

    const content = document.getElementById("tab-content");
    if (view.tab === "words") renderWordsTab(u, content);
    else if (view.tab === "games") renderGamesTab(u, content);
    else if (view.tab === "spell") renderSpellTab(u, content);
    else if (view.tab === "grammar") renderGrammarTab(u, content);
    else if (view.tab === "story") renderStoryTab(u, content);
  }

  // ---------- TAB 1: WORDS & FLASHCARDS ----------
  function getActiveCardList(u) {
    const raw = getUnitVocab(u, view.tier);
    if (view.fcOrder && view.fcOrder.length === raw.length) {
      return view.fcOrder.map(i => raw[i]).filter(Boolean);
    }
    return raw;
  }

  function renderWordsTab(u, container) {
    const p = getUnitProgress(u.unit);
    const list = getActiveCardList(u);
    if (view.fcIndex >= list.length) view.fcIndex = 0;

    const filterHtml = `
      <div class="fc-toolbar">
        <div class="filter-chips">
          <button class="chip ${view.tier === "all" ? "active-all" : ""}" data-tier="all">All (35)</button>
          <button class="chip ${view.tier === "core" ? "active-core" : ""}" data-tier="core">Core (20)</button>
          <button class="chip ${view.tier === "levelup" ? "active-levelup" : ""}" data-tier="levelup">Level-Up (10)</button>
          <button class="chip ${view.tier === "bonus" ? "active-bonus" : ""}" data-tier="bonus">⭐ Bonus (5)</button>
        </div>
        <div class="filter-chips">
          <button class="btn btn-sm ${view.wordLayout === "cards" ? "btn-primary" : "btn-ghost"}" data-layout="cards">🃏 Flashcards</button>
          <button class="btn btn-sm ${view.wordLayout === "grid" ? "btn-primary" : "btn-ghost"}" data-layout="grid">📋 Word List</button>
        </div>
      </div>`;

    if (view.wordLayout === "cards") {
      const w = list[view.fcIndex];
      const known = p.known.includes(w.key);
      const tCls = w.tier === "levelup" ? "tier-levelup" : w.tier === "bonus" ? "tier-bonus" : "";
      const tierLabel = w.tier === "levelup" ? "Level-Up" : w.tier === "bonus" ? "⭐ Bonus" : "Core";
      container.innerHTML = filterHtml + `
        <div style="text-align:center; font-weight:700; color:var(--muted); margin-bottom:8px; font-size:0.9rem;">
          Card ${view.fcIndex + 1} of ${list.length} · Click card to flip
        </div>
        <div class="fc-stage">
          <div class="fc-card ${view.fcFlipped ? "flipped" : ""}" id="fc-card">
            <div class="fc-face ${tCls}">
              <span class="fc-tier-badge ${w.tier}">${tierLabel} #${w.num}</span>
              ${known ? `<span class="fc-known-flag">✅ Learned</span>` : ""}
              ${renderVisual(w.icon, w.icon_color, w.word, "lg")}
              <div class="fc-word">${esc(w.word)}</div>
              <div class="fc-pos">(${esc(w.pos)}) &nbsp;<span class="fc-ipa">${esc(w.ipa)}</span></div>
              <button class="btn btn-soft-blue btn-sm" id="fc-listen">🔊 Listen</button>
              <div class="fc-hint">Tap card to see meaning &amp; example</div>
            </div>
            <div class="fc-face fc-back ${tCls}">
              <span class="fc-tier-badge ${w.tier}">${tierLabel} #${w.num}</span>
              ${known ? `<span class="fc-known-flag">✅ Learned</span>` : ""}
              <div class="fc-vi">${esc(w.vi)}</div>
              <div class="fc-example">${boldWord(w.example, w.word)}</div>
              <button class="btn btn-soft-green btn-sm" id="fc-listen-ex">🔊 Hear Example</button>
              <div class="fc-hint">Tap card to flip back</div>
            </div>
          </div>
        </div>
        <div class="fc-controls">
          <button class="btn btn-ghost" id="fc-prev">← Prev</button>
          <button class="btn ${known ? "btn-soft-green" : "btn-green"}" id="fc-know">${known ? "✅ Learned!" : "✅ I know this!"}</button>
          <button class="btn btn-soft-orange" id="fc-again">🔁 Practice again</button>
          <button class="btn btn-ghost" id="fc-next">Next →</button>
          <button class="btn btn-soft-blue" id="fc-shuffle">🔀 Shuffle</button>
        </div>`;

      document.getElementById("fc-card").addEventListener("click", e => {
        if (e.target.closest("button")) return;
        view.fcFlipped = !view.fcFlipped;
        SFX.flip();
        e.currentTarget.classList.toggle("flipped", view.fcFlipped);
      });
      document.getElementById("fc-listen").addEventListener("click", () => Speech.speak(w.word));
      document.getElementById("fc-listen-ex").addEventListener("click", () => Speech.speak(w.example));
      document.getElementById("fc-prev").addEventListener("click", () => {
        view.fcIndex = (view.fcIndex - 1 + list.length) % list.length;
        view.fcFlipped = false;
        renderWordsTab(u, container);
      });
      document.getElementById("fc-next").addEventListener("click", () => {
        view.fcIndex = (view.fcIndex + 1) % list.length;
        view.fcFlipped = false;
        renderWordsTab(u, container);
      });
      document.getElementById("fc-know").addEventListener("click", () => {
        toggleKnown(u.unit, w.key, true);
        SFX.correct();
        if (view.fcIndex < list.length - 1) view.fcIndex++;
        view.fcFlipped = false;
        renderUnit();
      });
      document.getElementById("fc-again").addEventListener("click", () => {
        toggleKnown(u.unit, w.key, false);
        addMissed(u.unit, w.key);
        SFX.wrong();
        if (view.fcIndex < list.length - 1) view.fcIndex++;
        view.fcFlipped = false;
        renderUnit();
      });
      document.getElementById("fc-shuffle").addEventListener("click", () => {
        view.fcOrder = shuffle(list.map((_, i) => i));
        view.fcIndex = 0;
        view.fcFlipped = false;
        renderWordsTab(u, container);
      });
    } else {
      const cards = list.map(w => {
        const known = p.known.includes(w.key);
        return `
          <div class="word-item ${w.tier} ${known ? "known" : ""}">
            ${renderVisual(w.icon, w.icon_color, w.word, "md")}
            <div class="word-body">
              <div class="word-head">
                <div><span class="word-main">${esc(w.word)}</span> <span class="word-pos">(${esc(w.pos)})</span></div>
                <span style="font-size:0.78rem; color:var(--muted); font-weight:700;">#${w.num}</span>
              </div>
              <div class="word-ipa">${esc(w.ipa)}</div>
              ${state.settings.showVi ? `<div class="word-vi">${esc(w.vi)}</div>` : ""}
              <div class="word-ex">${boldWord(w.example, w.word)}</div>
              <div class="word-actions">
                <button class="btn btn-soft-blue btn-sm" data-say="${esc(w.word)}">🔊 Word</button>
                <button class="btn btn-soft-green btn-sm" data-say="${esc(w.example)}">🔊 Example</button>
                <button class="btn btn-sm ${known ? "btn-green" : "btn-ghost"}" data-toggle="${esc(w.key)}">${known ? "✓ Learned" : "☐ Mark"}</button>
              </div>
            </div>
          </div>`;
      }).join("");
      container.innerHTML = filterHtml + `<div class="word-grid">${cards}</div>`;

      container.querySelectorAll("[data-say]").forEach(b => b.addEventListener("click", () => Speech.speak(b.dataset.say)));
      container.querySelectorAll("[data-toggle]").forEach(b => {
        b.addEventListener("click", () => {
          toggleKnown(u.unit, b.dataset.toggle);
          SFX.flip();
          renderUnit();
        });
      });
    }

    container.querySelectorAll("[data-tier]").forEach(b => b.addEventListener("click", () => {
      view.tier = b.dataset.tier;
      view.fcIndex = 0;
      view.fcFlipped = false;
      view.fcOrder = null;
      renderWordsTab(u, container);
    }));
    container.querySelectorAll("[data-layout]").forEach(b => b.addEventListener("click", () => {
      view.wordLayout = b.dataset.layout;
      renderWordsTab(u, container);
    }));
  }

  // ---------- TAB 2: PLAY GAMES (LISTEN & PICK + MATCH PAIRS) ----------
  function startListenGame(u) {
    const pool = getUnitVocab(u, view.gameScope === "core" ? "core" : "all");
    const qs = shuffle(pool).slice(0, Math.min(10, pool.length));
    view.listenState = {
      questions: qs,
      idx: 0,
      score: 0,
      answered: false,
      chosenKey: null,
      options: [],
      done: false
    };
    buildListenOptions(u);
  }

  function buildListenOptions(u) {
    const ls = view.listenState;
    if (!ls || ls.idx >= ls.questions.length) return;
    const target = ls.questions[ls.idx];
    const pool = getUnitVocab(u, "all").filter(x => x.key !== target.key);
    ls.options = shuffle([target, ...shuffle(pool).slice(0, 3)]);
    ls.answered = false;
    ls.chosenKey = null;
  }

  function startMatchGame(u) {
    const pool = getUnitVocab(u, view.gameScope === "core" ? "core" : "all");
    const chosen = shuffle(pool).slice(0, 6);
    const cards = [];
    chosen.forEach(w => {
      cards.push({ id: `w-${w.key}`, pair: w.key, kind: "word", word: w.word, icon: w.icon, color: w.icon_color, vi: w.vi });
      cards.push({ id: `p-${w.key}`, pair: w.key, kind: "pic", word: w.word, icon: w.icon, color: w.icon_color, vi: w.vi });
    });
    view.matchState = {
      cards: shuffle(cards),
      selected: null,
      matched: [],
      moves: 0,
      wrongIds: [],
      done: false
    };
  }

  function renderGamesTab(u, container) {
    const head = `
      <div class="fc-toolbar">
        <div class="filter-chips">
          <button class="btn btn-sm ${view.gameType === "listen" ? "btn-orange" : "btn-ghost"}" data-gtype="listen">🔊 Listen &amp; Pick</button>
          <button class="btn btn-sm ${view.gameType === "match" ? "btn-orange" : "btn-ghost"}" data-gtype="match">🧩 Match Pairs</button>
        </div>
        <div class="filter-chips">
          <button class="chip ${view.gameScope === "core" ? "active-core" : ""}" data-gscope="core">Core 20</button>
          <button class="chip ${view.gameScope === "all" ? "active-all" : ""}" data-gscope="all">All 35</button>
        </div>
      </div>`;

    if (view.gameType === "listen") {
      if (!view.listenState) {
        startListenGame(u);
        setTimeout(() => Speech.speak(view.listenState.questions[0].word), 150);
      }
      const ls = view.listenState;
      if (ls.done) {
        const won = ls.score >= 7;
        container.innerHTML = head + `
          <div class="panel orange" style="text-align:center; padding:28px;">
            <div style="font-size:3rem;">${won ? "🏆" : "💪"}</div>
            <h2>You scored ${ls.score} / ${ls.questions.length}!</h2>
            <p>${won ? "Awesome ears! You earned the Game Star for this unit!" : "Great try! Listen again and aim for 7/10 to earn the star."}</p>
            <button class="btn btn-orange" id="ls-restart">🔄 Play Again</button>
          </div>`;
        document.getElementById("ls-restart").addEventListener("click", () => {
          startListenGame(u);
          renderGamesTab(u, container);
          Speech.speak(view.listenState.questions[0].word);
        });
      } else {
        const target = ls.questions[ls.idx];
        const optsHtml = ls.options.map(o => {
          let cls = "";
          if (ls.answered) {
            if (o.key === target.key) cls = "correct";
            else if (o.key === ls.chosenKey) cls = "wrong";
          }
          return `
            <button class="quiz-opt ${cls}" data-opt="${esc(o.key)}" ${ls.answered ? "disabled" : ""}>
              ${renderVisual(o.icon, o.icon_color, o.word, "md")}
              <span style="font-size:1.05rem;">${esc(o.word)}</span>
              ${state.settings.showVi ? `<span style="font-size:0.82rem; color:var(--muted);">${esc(o.vi)}</span>` : ""}
            </button>`;
        }).join("");

        container.innerHTML = head + `
          <div class="panel orange">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
              <strong>Round ${ls.idx + 1} / ${ls.questions.length}</strong>
              <strong>Score: ${ls.score}</strong>
            </div>
            <div style="text-align:center; margin:14px 0;">
              <button class="btn btn-orange" id="ls-play" style="font-size:1.1rem; padding:12px 24px;">🔊 Hear Word</button>
              <button class="btn btn-soft-orange" id="ls-slow">🐢 Slow (0.75x)</button>
            </div>
            <div class="quiz-options">${optsHtml}</div>
            ${ls.answered ? `
              <div class="feedback ${ls.chosenKey === target.key ? "ok" : "err"}">
                ${ls.chosenKey === target.key ? "🎉 Correct!" : `Oops! It was "${esc(target.word)}". Added to Review Missed Words.`}
              </div>
              <div style="text-align:right; margin-top:10px;">
                <button class="btn btn-primary" id="ls-next">${ls.idx + 1 >= ls.questions.length ? "See Results →" : "Next Word →"}</button>
              </div>` : ""}
          </div>`;

        document.getElementById("ls-play").addEventListener("click", () => Speech.speak(target.word));
        document.getElementById("ls-slow").addEventListener("click", () => Speech.speak(target.word, 0.72));
        container.querySelectorAll("[data-opt]").forEach(btn => {
          btn.addEventListener("click", () => {
            ls.answered = true;
            ls.chosenKey = btn.dataset.opt;
            if (ls.chosenKey === target.key) { ls.score++; SFX.correct(); }
            else { addMissed(u.unit, target.key); SFX.wrong(); }
            renderGamesTab(u, container);
          });
        });
        const nx = document.getElementById("ls-next");
        if (nx) nx.addEventListener("click", () => {
          if (ls.idx + 1 >= ls.questions.length) {
            ls.done = true;
            if (ls.score >= 7) {
              getUnitProgress(u.unit).games.listen = true;
              saveState(); updateTopbar(); SFX.win(); fireConfetti();
            }
            renderUnit();
          } else {
            ls.idx++;
            buildListenOptions(u);
            renderGamesTab(u, container);
            Speech.speak(ls.questions[ls.idx].word);
          }
        });
      }
    } else {
      if (!view.matchState) startMatchGame(u);
      const ms = view.matchState;
      const cardsHtml = ms.cards.map(c => {
        const isMatched = ms.matched.includes(c.pair);
        const isSel = ms.selected && ms.selected.id === c.id;
        const isWrong = ms.wrongIds.includes(c.id);
        return `
          <button class="match-card ${isMatched ? "matched" : ""} ${isSel ? "selected" : ""} ${isWrong ? "wrong" : ""}" data-cid="${esc(c.id)}" ${isMatched ? "disabled" : ""}>
            ${c.kind === "word"
              ? `<span style="font-size:1.05rem; color:var(--blue-dark);">${esc(c.word)}</span><span style="font-size:0.75rem; color:var(--muted);">🔊 tap</span>`
              : `${renderVisual(c.icon, c.color, c.word, "sm")}${state.settings.showVi ? `<span style="font-size:0.8rem; color:var(--green-dark);">${esc(c.vi)}</span>` : ""}`}
          </button>`;
      }).join("");

      container.innerHTML = head + `
        <div class="panel orange">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <span><strong>Match all 6 pairs!</strong> Tap a word &amp; its matching picture.</span>
            <span>Moves: <strong>${ms.moves}</strong> · Matched: <strong>${ms.matched.length}/6</strong></span>
          </div>
          <div class="match-grid">${cardsHtml}</div>
          ${ms.done ? `
            <div class="feedback ok" style="margin-top:12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
              <span>🎉 All matched in ${ms.moves} moves! Star earned!</span>
              <button class="btn btn-green btn-sm" id="mt-again">🔄 New Pairs</button>
            </div>` : `
            <div style="text-align:right; margin-top:10px;">
              <button class="btn btn-ghost btn-sm" id="mt-again">🔀 New Pairs</button>
            </div>`}
        </div>`;

      container.querySelectorAll("[data-cid]").forEach(btn => {
        btn.addEventListener("click", () => {
          const card = ms.cards.find(x => x.id === btn.dataset.cid);
          if (!card || ms.matched.includes(card.pair)) return;
          if (card.kind === "word") Speech.speak(card.word);
          if (!ms.selected) {
            ms.selected = card;
            ms.wrongIds = [];
            renderGamesTab(u, container);
            return;
          }
          if (ms.selected.id === card.id) {
            ms.selected = null;
            renderGamesTab(u, container);
            return;
          }
          ms.moves++;
          if (ms.selected.pair === card.pair && ms.selected.kind !== card.kind) {
            ms.matched.push(card.pair);
            ms.selected = null;
            ms.wrongIds = [];
            SFX.correct();
            if (ms.matched.length === 6) {
              ms.done = true;
              getUnitProgress(u.unit).games.match = true;
              saveState(); updateTopbar(); SFX.win(); fireConfetti();
              renderUnit();
              return;
            }
            renderGamesTab(u, container);
          } else {
            const first = ms.selected;
            ms.selected = null;
            ms.wrongIds = [first.id, card.id];
            SFX.wrong();
            renderGamesTab(u, container);
            setTimeout(() => {
              if (view.matchState === ms) { ms.wrongIds = []; renderGamesTab(u, container); }
            }, 450);
          }
        });
      });
      document.getElementById("mt-again").addEventListener("click", () => {
        startMatchGame(u);
        renderGamesTab(u, container);
      });
    }

    container.querySelectorAll("[data-gtype]").forEach(b => b.addEventListener("click", () => {
      Speech.stop();
      view.gameType = b.dataset.gtype;
      renderGamesTab(u, container);
    }));
    container.querySelectorAll("[data-gscope]").forEach(b => b.addEventListener("click", () => {
      Speech.stop();
      view.gameScope = b.dataset.gscope;
      view.listenState = null;
      view.matchState = null;
      renderGamesTab(u, container);
    }));
  }

  // ---------- TAB 3: LOOK & SPELL (20) ----------
  function getSpellMissing(word, pattern) {
    const wLetters = String(word || "").toLowerCase().replace(/[^a-z]/g, "");
    const pTokens = String(pattern || "").toLowerCase().replace(/[^a-z_]/g, "");
    const missing = [];
    for (let i = 0; i < Math.min(wLetters.length, pTokens.length); i++) {
      if (pTokens[i] === "_") missing.push(wLetters[i]);
    }
    return missing;
  }

  function buildSpellTiles(missing) {
    const alpha = "aeioulrstnmpbcdghfwyk";
    const pool = missing.slice();
    let guard = 0;
    while (pool.length < 8 && guard < 100) {
      guard++;
      const ch = alpha[Math.floor(Math.random() * alpha.length)];
      if (pool.filter(x => x === ch).length < 2) pool.push(ch);
    }
    return shuffle(pool);
  }

  function initSpellItem(u, idx) {
    view.spellIdx = Math.max(0, Math.min(19, idx));
    const core = u.vocab_core[view.spellIdx];
    const ls = u.look_and_spell[view.spellIdx];
    const missing = getSpellMissing(core.word, ls.pattern);
    view.spellInputs = missing.map(() => "");
    view.spellStatus = null;
    view.spellTiles = buildSpellTiles(missing);
  }

  function renderSpellTab(u, container) {
    const p = getUnitProgress(u.unit);
    const i = view.spellIdx;
    const core = u.vocab_core[i];
    const ls = u.look_and_spell[i];
    const missing = getSpellMissing(core.word, ls.pattern);

    // Build visual slots respecting spaces
    const rawChars = core.word.split("");
    const patClean = ls.pattern.toLowerCase().replace(/[^a-z_]/g, "");
    let letterCursor = 0;
    let blankCursor = 0;
    const firstEmpty = view.spellInputs.findIndex(x => !x);

    const slotsHtml = rawChars.map(ch => {
      if (!/[a-zA-Z]/.test(ch)) {
        if (ch === " ") return `<span class="spell-slot space"></span>`;
        return `<span class="spell-slot">${esc(ch)}</span>`;
      }
      const isBlank = patClean[letterCursor] === "_";
      letterCursor++;
      if (!isBlank) return `<span class="spell-slot">${esc(ch.toLowerCase())}</span>`;
      const bi = blankCursor++;
      const val = view.spellInputs[bi] || "";
      const active = !val && bi === firstEmpty ? "active-slot" : "";
      const stCls = view.spellStatus === "ok" ? "ok" : view.spellStatus === "err" ? "err" : "";
      return `<span class="spell-slot blank ${active} ${stCls}">${esc(val)}</span>`;
    }).join("");

    const dotsHtml = Array.from({ length: 20 }, (_, d) => {
      const done = (p.spellDone || []).includes(d);
      return `<button class="spell-dot ${d === i ? "current" : done ? "done" : ""}" data-sdot="${d}">${d + 1}</button>`;
    }).join("");

    const tilesHtml = view.spellTiles.map((ch, ti) =>
      `<button class="letter-tile" data-tile="${esc(ch)}" data-ti="${ti}">${esc(ch)}</button>`
    ).join("");

    container.innerHTML = `
      <div class="spell-dots">${dotsHtml}</div>
      <div class="spell-card">
        <div style="font-weight:800; color:var(--blue-dark); margin-bottom:10px;">
          Word ${i + 1} / 20 · Done: ${(p.spellDone || []).length}/20
        </div>
        <div style="display:flex; flex-direction:column; align-items:center; gap:8px;">
          ${renderVisual(core.icon, core.icon_color, core.word, "lg")}
          ${state.settings.showVi ? `<div style="font-weight:700; color:var(--green-dark); font-size:1.05rem;">${esc(core.vi)}</div>` : ""}
          <div style="display:flex; gap:8px;">
            <button class="btn btn-primary btn-sm" id="sp-hear">🔊 Hear Word</button>
            <button class="btn btn-soft-orange btn-sm" id="sp-slow">🐢 Slow</button>
          </div>
        </div>

        <div class="spell-slots">${slotsHtml}</div>
        <div class="letter-tiles">${tilesHtml}</div>

        <div style="display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
          <button class="btn btn-ghost btn-sm" id="sp-back">⌫ Clear</button>
          <button class="btn btn-green btn-sm" id="sp-check">✓ Check</button>
          <button class="btn btn-soft-blue btn-sm" id="sp-next">Next Word →</button>
        </div>

        ${view.spellStatus === "ok" ? `<div class="feedback ok">🎉 Great spelling! <strong>${esc(core.word)}</strong></div>` : ""}
        ${view.spellStatus === "err" ? `<div class="feedback err">Not quite — try again! Tap "Clear" or click a new letter.</div>` : ""}
        <div style="font-size:0.8rem; color:var(--muted); margin-top:8px;">Tip: You can also type letters directly on your keyboard!</div>
      </div>`;

    const checkSpell = () => {
      if (view.spellInputs.some(x => !x)) return;
      const ok = view.spellInputs.every((ch, idx) => ch === missing[idx]);
      if (ok) {
        view.spellStatus = "ok";
        SFX.correct();
        Speech.speak(core.word);
        if (!p.spellDone.includes(i)) p.spellDone.push(i);
        if (p.spellDone.length >= 20 && !p.games.spell) {
          p.games.spell = true;
          SFX.win();
          fireConfetti();
        }
        saveState();
        updateTopbar();
        renderSpellTab(u, container);
        // Update unit banner star text silently on next render if needed
      } else {
        view.spellStatus = "err";
        addMissed(u.unit, `core:${i}`);
        SFX.wrong();
        renderSpellTab(u, container);
      }
    };

    document.getElementById("sp-hear").addEventListener("click", () => Speech.speak(core.word));
    document.getElementById("sp-slow").addEventListener("click", () => Speech.speak(core.word, 0.72));
    document.getElementById("sp-back").addEventListener("click", () => {
      view.spellInputs = missing.map(() => "");
      view.spellStatus = null;
      renderSpellTab(u, container);
    });
    document.getElementById("sp-check").addEventListener("click", checkSpell);
    document.getElementById("sp-next").addEventListener("click", () => {
      initSpellItem(u, (i + 1) % 20);
      renderSpellTab(u, container);
    });
    container.querySelectorAll("[data-sdot]").forEach(b => b.addEventListener("click", () => {
      initSpellItem(u, parseInt(b.dataset.sdot, 10));
      renderSpellTab(u, container);
    }));
    container.querySelectorAll("[data-tile]").forEach(b => b.addEventListener("click", () => {
      if (view.spellStatus === "ok") return;
      const ch = b.dataset.tile;
      const empty = view.spellInputs.findIndex(x => !x);
      if (empty !== -1) {
        view.spellInputs[empty] = ch;
        view.spellStatus = null;
        if (view.spellInputs.every(Boolean)) checkSpell();
        else renderSpellTab(u, container);
      }
    }));
  }

  // Global keyboard handler for Look & Spell
  document.addEventListener("keydown", e => {
    if (view.mode !== "unit" || view.tab !== "spell") return;
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    const u = getUnitById(view.unitNum);
    if (!u) return;
    const container = document.getElementById("tab-content");
    if (!container) return;

    if (e.key === "Backspace") {
      e.preventDefault();
      for (let k = view.spellInputs.length - 1; k >= 0; k--) {
        if (view.spellInputs[k]) { view.spellInputs[k] = ""; view.spellStatus = null; break; }
      }
      renderSpellTab(u, container);
    } else if (/^[a-zA-Z]$/.test(e.key) && view.spellStatus !== "ok") {
      const empty = view.spellInputs.findIndex(x => !x);
      if (empty !== -1) {
        view.spellInputs[empty] = e.key.toLowerCase();
        view.spellStatus = null;
        renderSpellTab(u, container);
        if (view.spellInputs.every(Boolean)) {
          const chk = document.getElementById("sp-check");
          if (chk) chk.click();
        }
      }
    } else if (e.key === "Enter" && view.spellStatus === "ok") {
      initSpellItem(u, (view.spellIdx + 1) % 20);
      renderSpellTab(u, container);
    }
  });

  // ---------- TAB 4: PATTERNS, GRAMMAR & SENTENCE BUILDER ----------
  function cleanSentenceForBuilder(raw) {
    let s = String(raw || "").trim();
    // Keep only first standalone sentence if it contains "/" or "(...)"
    s = s.replace(/\s*\([^)]*\)\s*/g, " ").trim();
    if (s.includes(" / ")) s = s.split(" / ")[0].trim();
    return s.replace(/\s+/g, " ");
  }

  function tokenizeSentence(s) {
    // Keep words cleanly; split trailing punctuation (.!?) into final token or attach naturally
    const m = s.match(/([A-Za-z0-9'’-]+|[.,!?])/g);
    return m || [];
  }

  function buildUnitSentences(u) {
    const candidates = [];
    (u.reading?.sentences || []).forEach(s => {
      const clean = cleanSentenceForBuilder(s);
      const toks = tokenizeSentence(clean);
      if (toks.length >= 4 && toks.length <= 10) candidates.push({ text: clean, tokens: toks });
    });
    (u.vocab_core || []).forEach(v => {
      const clean = cleanSentenceForBuilder(v.example);
      const toks = tokenizeSentence(clean);
      if (toks.length >= 4 && toks.length <= 9) candidates.push({ text: clean, tokens: toks });
    });
    const seen = new Set();
    const out = [];
    for (const c of shuffle(candidates)) {
      if (!seen.has(c.text.toLowerCase())) {
        seen.add(c.text.toLowerCase());
        out.push(c);
      }
      if (out.length === 5) break;
    }
    return out;
  }

  function initBuilderItem(idx) {
    view.builderIdx = idx;
    const item = view.builderItems[idx];
    view.builderPlaced = [];
    view.builderStatus = null;
    if (item) {
      view.builderBank = shuffle(item.tokens.map((t, i) => ({ id: i, text: t })));
    } else {
      view.builderBank = [];
    }
  }

  function renderGrammarTab(u, container) {
    const warmupHtml = `
      <div class="panel orange">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <h2 style="color:var(--orange-dark); margin:0;">⚡ 30-Second Warm-Up</h2>
          <button class="btn btn-soft-orange btn-sm" data-say="${esc(u.warmup.drill_text)}">🔊 Hear Phonics</button>
        </div>
        <p style="margin:6px 0 4px;"><strong>${esc(u.warmup.drill_label)}</strong> ${esc(u.warmup.drill_text)}</p>
        <p style="margin:6px 0 2px;"><strong>${esc(u.warmup.review_label)}</strong></p>
        <ol style="margin:2px 0 0 18px; padding:0;">
          ${(u.warmup.items || []).map(x => `<li style="margin:2px 0;">${esc(x)}</li>`).join("")}
        </ol>
      </div>`;

    const kpHtml = (u.key_patterns || []).map((kp, i) => `
      <div class="pattern-row">
        <div class="pattern-line">
          <span><strong>${i + 1}. Q:</strong> ${esc(kp.q)}</span>
          <button class="btn btn-soft-blue btn-sm" data-say="${esc(kp.q)}">🔊</button>
        </div>
        <div class="pattern-line">
          <span>&nbsp;&nbsp;&nbsp;<strong>A:</strong> ${esc(kp.a)}</span>
          <button class="btn btn-soft-green btn-sm" data-say="${esc(kp.a)}">🔊</button>
        </div>
      </div>`).join("");

    const lrHtml = (u.look_and_remember || []).map(lr => `
      <p style="margin:6px 0; display:flex; align-items:flex-start; gap:8px;">
        <span style="color:${esc(lr.icon_color || "#16a34a")}; font-size:1.1rem;">${esc(lr.icon)}</span>
        <span><strong>${esc(lr.label)}</strong> ${esc(lr.text)}</span>
      </p>`).join("");

    let builderHtml = "";
    if (view.builderItems.length) {
      const cur = view.builderItems[view.builderIdx];
      const placedIds = new Set(view.builderPlaced.map(x => x.id));
      const zoneCls = view.builderStatus === "ok" ? "ok" : view.builderStatus === "err" ? "err" : "";

      builderHtml = `
        <div class="panel blue" style="margin-top:14px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <h2 style="color:var(--blue-dark); margin:0;">🧱 Sentence Builder (${view.builderIdx + 1} / ${view.builderItems.length})</h2>
            <button class="btn btn-soft-orange btn-sm" id="sb-hint">🔊 Hear Sentence Hint</button>
          </div>
          <p style="margin:4px 0 8px; color:var(--muted); font-size:0.9rem;">Tap the words in the right order to build the sentence!</p>

          <div class="builder-zone ${zoneCls}" id="sb-zone">
            ${view.builderPlaced.length
              ? view.builderPlaced.map((tok, pi) => `<button class="word-chip placed" data-remove="${pi}">${esc(tok.text)}</button>`).join("")
              : `<span style="color:#94a3b8; font-size:0.9rem;">Tap words below to place them here...</span>`}
          </div>

          <div class="word-bank">
            ${(view.builderBank || []).map(tok => `<button class="word-chip ${placedIds.has(tok.id) ? "used" : ""}" data-place="${tok.id}">${esc(tok.text)}</button>`).join("")}
          </div>

          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn btn-green btn-sm" id="sb-check">✓ Check Sentence</button>
            <button class="btn btn-ghost btn-sm" id="sb-clear">↺ Clear</button>
            <button class="btn btn-soft-blue btn-sm" id="sb-next">${view.builderIdx + 1 >= view.builderItems.length ? "🔀 New Set" : "Next Sentence →"}</button>
          </div>
          ${view.builderStatus === "ok" ? `<div class="feedback ok">🎉 Perfect! <strong>${esc(cur.text)}</strong></div>` : ""}
          ${view.builderStatus === "err" ? `<div class="feedback err">Almost! Try listening to the hint and check the word order.</div>` : ""}
        </div>`;
    }

    container.innerHTML = warmupHtml + `
      <div class="two-col">
        <div class="panel blue" style="margin-bottom:0;">
          <h2 style="color:var(--blue-dark);">💬 Key Patterns</h2>
          ${kpHtml}
        </div>
        <div class="panel green" style="margin-bottom:0;">
          <h2 style="color:var(--green-dark);">💡 Look &amp; Remember!</h2>
          ${lrHtml}
          ${u.tims_tip ? `<p style="margin:8px 0 0; padding-top:8px; border-top:1px solid var(--green-border);"><span>🐒</span> <strong>Tim's Tip:</strong> ${esc(u.tims_tip)}</p>` : ""}
        </div>
      </div>` + builderHtml;

    container.querySelectorAll("[data-say]").forEach(b => b.addEventListener("click", () => Speech.speak(b.dataset.say)));

    const sbHint = document.getElementById("sb-hint");
    if (sbHint) {
      const cur = view.builderItems[view.builderIdx];
      sbHint.addEventListener("click", () => Speech.speak(cur.text));
      container.querySelectorAll("[data-place]").forEach(b => b.addEventListener("click", () => {
        const id = parseInt(b.dataset.place, 10);
        const tok = view.builderBank.find(t => t.id === id);
        if (tok) { view.builderPlaced.push(tok); view.builderStatus = null; renderGrammarTab(u, container); }
      }));
      container.querySelectorAll("[data-remove]").forEach(b => b.addEventListener("click", () => {
        view.builderPlaced.splice(parseInt(b.dataset.remove, 10), 1);
        view.builderStatus = null;
        renderGrammarTab(u, container);
      }));
      document.getElementById("sb-clear").addEventListener("click", () => {
        view.builderPlaced = [];
        view.builderStatus = null;
        renderGrammarTab(u, container);
      });
      document.getElementById("sb-check").addEventListener("click", () => {
        const built = view.builderPlaced.map(x => x.text).join(" ");
        const target = cur.tokens.join(" ");
        if (built === target) {
          view.builderStatus = "ok";
          SFX.correct();
          Speech.speak(cur.text);
          if (view.builderIdx === view.builderItems.length - 1) {
            getUnitProgress(u.unit).games.builder = true;
            saveState(); updateTopbar(); SFX.win(); fireConfetti();
          }
          renderGrammarTab(u, container);
        } else {
          view.builderStatus = "err";
          SFX.wrong();
          renderGrammarTab(u, container);
        }
      });
      document.getElementById("sb-next").addEventListener("click", () => {
        if (view.builderIdx + 1 >= view.builderItems.length) {
          view.builderItems = buildUnitSentences(u);
          initBuilderItem(0);
        } else {
          initBuilderItem(view.builderIdx + 1);
        }
        renderGrammarTab(u, container);
      });
    }
  }

  // ---------- TAB 5: DIALOGUE & STORY ----------
  function renderStoryTab(u, container) {
    const p = getUnitProgress(u.unit);

    const dialogueHtml = (u.dialogue || []).map((dl, idx) => {
      const isTim = dl.speaker === "Tim";
      return `
        <div class="chat-line ${isTim ? "tim" : "tom"}" data-dlg-idx="${idx}">
          <span class="speaker-badge">${isTim ? "🐒 Tim" : "👦 " + esc(dl.speaker)}</span>
          <div class="chat-bubble">${esc(dl.line)}</div>
        </div>`;
    }).join("");

    const stripHtml = (u.reading?.icon_strip || []).map(si =>
      `<span style="color:${esc(si.color || "#16a34a")};">${esc(si.icon)}</span>`
    ).join(" ");

    const sentsHtml = (u.reading?.sentences || []).map((s, idx) =>
      `<span class="story-sent" data-st-idx="${idx}">${esc(s)}</span>`
    ).join(" ");

    const icanHtml = (u.ican || []).map((text, idx) => {
      const chk = (p.ican || [])[idx];
      return `<div class="ican-item ${chk ? "checked" : ""}" data-ican="${idx}"><span>${chk ? "☑" : "☐"}</span><span>${esc(text)}</span></div>`;
    }).join("");

    container.innerHTML = `
      <div class="panel green">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <h2 style="color:var(--green-dark); margin:0;">🎭 Speaking Dialogue</h2>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-green btn-sm" id="dlg-play">▶ Play Dialogue</button>
            <button class="btn btn-ghost btn-sm" id="dlg-stop">⏹ Stop</button>
          </div>
        </div>
        ${dialogueHtml}
        <div class="read-aloud-bar">
          <span><strong>🗣️ Read aloud 3 times:</strong></span>
          ${[0, 1, 2].map(k => `<button class="check-pill ${p.dialogueRead[k] ? "checked" : ""}" data-dread="${k}">${p.dialogueRead[k] ? "☑" : "☐"} ${k + 1}</button>`).join("")}
        </div>
        ${u.quick_game ? `<p style="margin:10px 0 0; font-size:0.92rem; color:var(--orange-dark); background:var(--orange-soft); border:1.5px solid var(--orange-border); border-radius:10px; padding:8px 10px;"><strong>🎮 Quick Game (2 min):</strong> ${esc(u.quick_game)}</p>` : ""}
      </div>

      <div class="panel green">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <h2 style="color:var(--green-dark); margin:0;">📖 Short Reading — ${esc(u.reading?.title || "")}</h2>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-green btn-sm" id="st-play">▶ Read Story</button>
            <button class="btn btn-ghost btn-sm" id="st-stop">⏹ Stop</button>
          </div>
        </div>
        ${stripHtml ? `<div class="story-strip">${stripHtml}</div>` : ""}
        <p style="font-size:1.05rem; margin:0; line-height:1.7;">${sentsHtml}</p>
        <div style="font-size:0.8rem; color:var(--muted); margin-top:6px;">Tap any sentence to hear it read aloud!</div>
        <div class="read-aloud-bar">
          <span><strong>🗣️ Read aloud 3 times:</strong></span>
          ${[0, 1, 2].map(k => `<button class="check-pill ${p.storyRead[k] ? "checked" : ""}" data-sread="${k}">${p.storyRead[k] ? "☑" : "☐"} ${k + 1}</button>`).join("")}
        </div>
      </div>

      <div class="panel green">
        <h2 style="color:var(--green-dark);">✅ I Can...!</h2>
        ${icanHtml}
      </div>`;

    container.querySelectorAll("[data-dlg-idx]").forEach(el => {
      el.addEventListener("click", () => {
        const idx = parseInt(el.dataset.dlgIdx, 10);
        document.querySelectorAll(".speaking").forEach(x => x.classList.remove("speaking"));
        el.classList.add("speaking");
        Speech.speak(u.dialogue[idx].line, null, () => el.classList.remove("speaking"));
      });
    });
    document.getElementById("dlg-play").addEventListener("click", () => {
      const lines = u.dialogue.map(d => d.line);
      Speech.playQueue(lines, idx => {
        document.querySelectorAll(".speaking").forEach(x => x.classList.remove("speaking"));
        const node = container.querySelector(`[data-dlg-idx="${idx}"]`);
        if (node) node.classList.add("speaking");
      });
    });
    document.getElementById("dlg-stop").addEventListener("click", () => Speech.stop());

    container.querySelectorAll("[data-st-idx]").forEach(el => {
      el.addEventListener("click", () => {
        const idx = parseInt(el.dataset.stIdx, 10);
        document.querySelectorAll(".speaking").forEach(x => x.classList.remove("speaking"));
        el.classList.add("speaking");
        Speech.speak(u.reading.sentences[idx], null, () => el.classList.remove("speaking"));
      });
    });
    document.getElementById("st-play").addEventListener("click", () => {
      Speech.playQueue(u.reading.sentences, idx => {
        document.querySelectorAll(".speaking").forEach(x => x.classList.remove("speaking"));
        const node = container.querySelector(`[data-st-idx="${idx}"]`);
        if (node) node.classList.add("speaking");
      });
    });
    document.getElementById("st-stop").addEventListener("click", () => Speech.stop());

    container.querySelectorAll("[data-dread]").forEach(b => b.addEventListener("click", () => {
      const k = parseInt(b.dataset.dread, 10);
      p.dialogueRead[k] = !p.dialogueRead[k];
      saveState(); updateTopbar(); SFX.flip();
      renderUnit();
    }));
    container.querySelectorAll("[data-sread]").forEach(b => b.addEventListener("click", () => {
      const k = parseInt(b.dataset.sread, 10);
      p.storyRead[k] = !p.storyRead[k];
      saveState(); updateTopbar(); SFX.flip();
      renderUnit();
    }));
    container.querySelectorAll("[data-ican]").forEach(b => b.addEventListener("click", () => {
      const k = parseInt(b.dataset.ican, 10);
      p.ican[k] = !p.ican[k];
      saveState(); SFX.flip();
      renderStoryTab(u, container);
    }));
  }

  // ---------- Main Render ----------
  function render() {
    updateTopbar();
    if (view.mode === "home") renderHome();
    else if (view.mode === "review") renderReview();
    else renderUnit();
  }

  window.addEventListener("hashchange", () => {
    const n = parseUnitFromUrl();
    if (n && (view.mode !== "unit" || view.unitNum !== n)) {
      openUnit(n);
    } else if (!n && view.mode === "unit") {
      Speech.stop();
      view.mode = "home";
      render();
    }
  });

  populateJump();
  const initialUnit = parseUnitFromUrl();
  if (initialUnit) {
    openUnit(initialUnit);
  } else {
    render();
  }
})();
