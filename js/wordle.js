(() => {
  "use strict";

  const ROWS = 6, LEN = 5, PAGE_SIZE = 4;
  const $ = id => document.getElementById(id);
  const defaults = { darkMode:"system", useFirstGuess:true };

  function read(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value && typeof value === "object" ? value : fallback;
    } catch { return fallback; }
  }

  let settings = { ...defaults, ...read("wdl_settings", {}) };
  delete settings.colorBlind;
  if (!["system","light","dark"].includes(settings.darkMode)) settings.darkMode = "system";

  let stats = {
    played:0, won:0, streak:0, maxStreak:0, dist:[0,0,0,0,0,0],
    ...read("wdl_stats", {})
  };
  if (!Array.isArray(stats.dist) || stats.dist.length !== 6) stats.dist = [0,0,0,0,0,0];

  let firstGuess = (localStorage.getItem("wdl_first_guess") || "slate").toLowerCase();
  if (!/^[a-z]{5}$/.test(firstGuess)) firstGuess = "slate";

  let words = [], wordSet = new Set(), mode = "play", answer = "";
  let row = 0, guess = "", guesses = [], board = [];
  let gameOver = false, busy = false, session = 0, editing = false;
  let suggestions = [], suggestionPage = 0, resetOnClose = false;

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    renderIcons();
    applySettings();
    bindEvents();
    updateFirstGuess();
    setupFavicon();

    try {
      const response = await fetch("assets/wordle/5words.txt");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      words = [...new Set((await response.text())
        .split(/\r?\n/)
        .map(word => word.trim().toLowerCase())
        .filter(word => /^[a-z]{5}$/.test(word)))];

      if (!words.length) throw new Error("No valid words found");
      wordSet = new Set(words);
      console.log("[Wordle] Loaded words:", words.length);
      resetSession();
    } catch (error) {
      console.warn("[Wordle] Could not load word list:", error);
    }
  }

  function renderIcons() {
    if (window.lucide) {
      lucide.createIcons({ attrs:{ width:18, height:18, "stroke-width":2 } });
    } else {
      console.warn("[Wordle] Lucide icons could not be loaded.");
    }
  }

  function applySettings() {
    const systemDark = matchMedia("(prefers-color-scheme: dark)").matches;
    const dark = settings.darkMode === "dark" ||
      (settings.darkMode === "system" && systemDark);

    document.documentElement.dataset.theme = dark ? "dark" : "light";
    $("toggle-first-guess").checked = !!settings.useFirstGuess;

    for (const name of ["system","light","dark"]) {
      const button = $(`theme-${name}`);
      const active = settings.darkMode === name;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function saveSettings() {
    localStorage.setItem("wdl_settings", JSON.stringify(settings));
  }

  function updateFirstGuess() {
    $("first-guess-display").textContent = firstGuess.toUpperCase();
    $("fg-reset-btn").disabled = firstGuess === "slate";
  }

  function validateFirstGuess() {
    const input = $("first-guess-input");
    input.value = input.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, LEN);
    const value = input.value;
    const validLength = /^[A-Z]{5}$/.test(value);
    const validWord = validLength && wordSet.has(value.toLowerCase());

    $("fg-apply-btn").disabled = !validWord;

    if (value && !validLength) console.warn("[Wordle] Cannot apply:", value, "— must be 5 letters");
    else if (validLength && !validWord) console.warn("[Wordle] Cannot apply:", value, "— not in word list");

    return validWord;
  }

  function openEditor() {
    editing = true;
    $("fg-change-btn").disabled = true;
    $("first-guess-editor").hidden = false;
    $("first-guess-input").value = "";
    $("fg-apply-btn").disabled = true;
    $("first-guess-input").focus();
  }

  function closeEditor({ restoreFocus = true } = {}) {
    editing = false;
    $("first-guess-input").value = "";
    $("fg-apply-btn").disabled = true;
    $("first-guess-editor").hidden = true;
    $("fg-change-btn").disabled = false;
    if (restoreFocus) $("fg-change-btn").focus();
  }

  function saveFirstGuess(word) {
    if (!/^[a-z]{5}$/.test(word)) {
      console.warn("[Wordle] Cannot apply:", word, "— must be 5 letters");
      return;
    }
    if (!wordSet.has(word)) {
      console.warn("[Wordle] Cannot apply:", word, "— not in word list");
      return;
    }

    firstGuess = word;
    localStorage.setItem("wdl_first_guess", word);
    updateFirstGuess();
    if (editing) closeEditor({ restoreFocus:false });

    console.log("[Wordle] First word updated to:", word.toUpperCase());
    resetOnClose = false;
    resetSession();
  }

  function applyFirstGuess() {
    if (!editing || !validateFirstGuess()) return;
    saveFirstGuess($("first-guess-input").value.toLowerCase());
  }

  function buildBoard() {
    $("board").replaceChildren();
    board = [];

    for (let r = 0; r < ROWS; r++) {
      const rowEl = document.createElement("div");
      rowEl.className = "wordle-row";
      rowEl.id = `row-${r}`;
      const data = [];

      for (let c = 0; c < LEN; c++) {
        const el = document.createElement("div");
        el.className = "wordle-tile";
        el.id = `tile-${r}-${c}`;
        el.addEventListener("click", () => {
          if (mode === "solve" && r < row && !busy) cycleTile(r, c);
        });
        rowEl.appendChild(el);
        data.push({ letter:"", state:-1 });
      }

      $("board").appendChild(rowEl);
      board.push(data);
    }
  }

  function tile(r, c) { return $(`tile-${r}-${c}`); }

  function renderInput() {
    if (row >= ROWS) return;
    for (let c = 0; c < LEN; c++) {
      const letter = guess[c] || "", el = tile(row, c);
      el.textContent = letter;
      el.className = letter ? "wordle-tile has-letter" : "wordle-tile";
      board[row][c] = { letter, state:-1 };
    }
    $("mobile-guess-input").value = guess;
  }

  function clearResults() {
    $("possible-words-list").replaceChildren();
    $("best-guess-area").replaceChildren();
    $("possible-count").textContent = "";
    $("solver-panel").classList.remove("visible");
    suggestions = [];
    suggestionPage = 0;
    updatePagination();
  }

  function resetSession({ firstWord = null, submitFirst = false } = {}) {
    if (!words.length) {
      console.warn("[Wordle] Cannot reset: word list is not loaded");
      return;
    }

    session++;
    row = 0; guess = ""; guesses = []; gameOver = false; busy = false;
    answer = mode === "play" ? words[Math.floor(Math.random() * words.length)] : "";

    buildBoard();
    clearResults();

    const startingWord = firstWord ||
      (settings.useFirstGuess && wordSet.has(firstGuess) ? firstGuess : "");

    guess = startingWord.toUpperCase();
    renderInput();
    console.log("[Wordle] Session reset in", mode, "mode");

    if (submitFirst && startingWord) {
      console.log("[Wordle] Auto-applied first word:", startingWord.toUpperCase());
      submit();
    }
  }

  function setMode(next) {
    if (!words.length || next === mode) return;

    mode = next;
    $("mode-play-btn").classList.toggle("active", mode === "play");
    $("mode-solve-btn").classList.toggle("active", mode === "solve");
    $("mode-play-btn").setAttribute("aria-pressed", String(mode === "play"));
    $("mode-solve-btn").setAttribute("aria-pressed", String(mode === "solve"));
    console.log("[Wordle] Switched to", mode, "mode");

    if (settings.useFirstGuess && !wordSet.has(firstGuess)) {
      console.warn("[Wordle] Cannot apply first word:", firstGuess.toUpperCase(), "— not in word list");
    }

    resetSession();
  }

  function handleKey(key) {
    if (!words.length || busy || gameOver || row >= ROWS ||
        document.querySelector(".slide-panel.open")) return;

    const k = key.toUpperCase();
    if (k === "ENTER") return submit();
    if (k === "BACKSPACE") guess = guess.slice(0, -1);
    else if (/^[A-Z]$/.test(k) && guess.length < LEN) guess += k;
    else return;
    renderInput();
  }

  function submit() {
    if (!words.length || busy || gameOver || row >= ROWS) return;
    if (guess.length !== LEN) {
      shake();
      console.warn("[Wordle] Invalid word:", guess, "— reason: must be 5 letters");
      return;
    }
    const word = guess.toLowerCase();
    if (!wordSet.has(word)) {
      shake();
      console.warn("[Wordle] Invalid word:", word, "— reason: not in word list");
      return;
    }
    if (mode === "solve") return commitSolver(word);
    reveal(word);
  }

  function pattern(guessWord, target) {
    const result = Array(LEN).fill(""), counts = {};
    for (const letter of target) counts[letter] = (counts[letter] || 0) + 1;
    for (let i = 0; i < LEN; i++) {
      if (guessWord[i] === target[i]) {
        result[i] = "g";
        counts[guessWord[i]]--;
      }
    }
    for (let i = 0; i < LEN; i++) {
      if (result[i]) continue;
      if (counts[guessWord[i]] > 0) {
        result[i] = "y";
        counts[guessWord[i]]--;
      } else result[i] = "b";
    }
    return result.join("");
  }

  function reveal(word) {
    const r = row, p = pattern(word, answer);
    guesses[r] = { word, pattern:p };

    for (let c = 0; c < LEN; c++) {
      const state = p[c];
      board[r][c] = {
        letter:word[c].toUpperCase(),
        state:state === "g" ? 2 : state === "y" ? 1 : 0
      };
      tile(r, c).className = `wordle-tile ${state === "g" ? "is-green" : state === "y" ? "is-yellow" : "is-gray"}`;
    }

    if (word === answer) {
      gameOver = true;
      recordResult(r + 1);
      console.log("[Wordle] Won in", r + 1, "guesses. Target:", answer.toUpperCase());
      celebrateWin(r);
    } else if (r === ROWS - 1) {
      gameOver = true;
      recordResult(null);
      console.log("[Wordle] Game over. Target:", answer.toUpperCase());
    } else {
      row++;
      guess = "";
      renderInput();
    }

    solve();
  }

  function commitSolver(word) {
    for (let c = 0; c < LEN; c++) {
      board[row][c] = { letter:word[c].toUpperCase(), state:0 };
      tile(row, c).textContent = word[c].toUpperCase();
      tile(row, c).className = "wordle-tile is-gray";
    }

    guesses[row] = { word, pattern:"bbbbb" };
    row++;
    guess = "";
    if (row < ROWS) renderInput();
    else $("mobile-guess-input").value = "";
    console.log("[Wordle] Solver guess entered:", word.toUpperCase());
    solve();
  }

  function cycleTile(r, c) {
    const state = (board[r][c].state + 1) % 3;
    board[r][c].state = state;
    tile(r, c).className = `wordle-tile ${["is-gray","is-yellow","is-green"][state]}`;
    guesses[r].pattern = board[r].map(t => ["b","y","g"][t.state]).join("");
    solve();
  }

  function entropy(word, candidates) {
    const counts = {};
    for (const target of candidates) {
      const p = pattern(word, target);
      counts[p] = (counts[p] || 0) + 1;
    }
    return Object.values(counts).reduce((sum, count) => {
      const p = count / candidates.length;
      return sum - p * Math.log2(p);
    }, 0);
  }

  function topGuesses(candidates) {
    if (!candidates.length) return [];
    if (candidates.length === 1) return [{ word:candidates[0], score:0, candidate:true }];
    const set = new Set(candidates);
    return words
      .map(word => ({ word, score:entropy(word, candidates), candidate:set.has(word) }))
      .sort((a, b) => {
        const difference = b.score - a.score;
        if (Math.abs(difference) > 1e-9) return difference;
        if (a.candidate !== b.candidate) return a.candidate ? -1 : 1;
        return 0;
      })
      .slice(0, 8);
  }

  function solve() {
    let candidates = words;
    for (const g of guesses.filter(Boolean)) {
      candidates = candidates.filter(word => pattern(g.word, word) === g.pattern);
    }

    const list = $("possible-words-list");
    list.replaceChildren();
    const fragment = document.createDocumentFragment();

    for (const word of candidates) {
      const span = document.createElement("span");
      span.className = "possible-word";
      span.textContent = word.toUpperCase();
      fragment.appendChild(span);
    }

    list.appendChild(fragment);
    $("possible-count").textContent = `(${candidates.length})`;
    suggestions = topGuesses(candidates);
    suggestionPage = 0;
    renderSuggestions();
    $("solver-panel").classList.add("visible");
  }

  function updatePagination() {
    $("best-prev").disabled = suggestionPage === 0;
    $("best-next").disabled = (suggestionPage + 1) * PAGE_SIZE >= suggestions.length;
  }

  function renderSuggestions() {
    const best = $("best-guess-area");
    best.replaceChildren();
    const visible = suggestions.slice(suggestionPage * PAGE_SIZE, (suggestionPage + 1) * PAGE_SIZE);

    for (const result of visible) {
      const button = document.createElement("button");
      const word = document.createElement("span");
      const score = document.createElement("span");
      button.type = "button";
      button.className = "best-guess-item";
      word.className = "best-guess-word";
      word.textContent = result.word.toUpperCase();
      score.className = "best-guess-score";
      score.textContent = result.score.toFixed(2);
      button.append(word, score);

      button.addEventListener("click", event => {
        event.currentTarget.blur();
        if (busy || gameOver || row >= ROWS) return;
        guess = result.word.toUpperCase();
        renderInput();
        submit();
      });

      best.appendChild(button);
    }

    updatePagination();
  }

  function shake() {
    const el = $(`row-${row}`);
    if (!el) return;
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
    el.addEventListener("animationend", () => el.classList.remove("shake"), { once:true });
  }

  function celebrateWin(winningRow) {
    const winningSession = session;

    for (let c = 0; c < LEN; c++) {
      setTimeout(() => {
        if (session !== winningSession) return;

        const el = tile(winningRow, c);
        if (!el) return;

        el.classList.remove("bounce");
        void el.offsetWidth;
        el.classList.add("bounce");
        el.addEventListener("animationend", () => el.classList.remove("bounce"), { once:true });
      }, c * 80);
    }

    fireConfetti();
  }

  function fireConfetti() {
    const canvas = $("confetti-canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const colors = [
      styles.getPropertyValue("--primary").trim(),
      styles.getPropertyValue("--secondary").trim()
    ];

    const ratio = window.devicePixelRatio || 1;
    const width = window.innerWidth, height = window.innerHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    const pieces = Array.from({ length:100 }, () => ({
      x:Math.random() * width,
      y:-20 - Math.random() * height * .5,
      w:5 + Math.random() * 7,
      h:3 + Math.random() * 4,
      vx:(Math.random() - .5) * 4,
      vy:3 + Math.random() * 4,
      angle:Math.random() * Math.PI * 2,
      spin:(Math.random() - .5) * .22,
      color:colors[Math.floor(Math.random() * colors.length)]
    }));

    const currentSession = session;
    const duration = 2000, fadeDuration = 500;
    let startTime = null, previousTime = null;

    function draw(time) {
      ctx.clearRect(0, 0, width, height);
      if (session !== currentSession) return;

      if (startTime === null) startTime = previousTime = time;
      const elapsed = time - startTime;
      const step = Math.min((time - previousTime) / (1000 / 60), 3);
      previousTime = time;

      if (elapsed >= duration) return;
      const opacity = Math.min(1, (duration - elapsed) / fadeDuration);

      for (const p of pieces) {
        p.x += p.vx * step;
        p.y += p.vy * step;
        p.angle += p.spin * step;

        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }

      requestAnimationFrame(draw);
    }

    requestAnimationFrame(draw);
  }

  function recordResult(number) {
    stats.played++;
    if (number !== null) {
      stats.won++;
      stats.streak++;
      stats.maxStreak = Math.max(stats.maxStreak, stats.streak);
      stats.dist[number - 1]++;
    } else stats.streak = 0;
    localStorage.setItem("wdl_stats", JSON.stringify(stats));
  }

  function openSettings() {
    resetOnClose = false;
    $("settings-panel").classList.add("open");
    $("panel-backdrop").classList.add("visible");
  }

  function closeSettings() {
    if (editing) closeEditor({ restoreFocus:false });
    $("settings-panel").classList.remove("open");
    $("panel-backdrop").classList.remove("visible");
    if (resetOnClose) {
      resetOnClose = false;
      resetSession();
    }
  }

  function setupFavicon() {
    const icon = $("favicon"), canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    function updateFavicon(isDark) {
      ctx.clearRect(0, 0, 256, 256);

      ctx.fillStyle = isDark ? "#086" : "#fff";
      ctx.beginPath();
      ctx.arc(128, 128, 124, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isDark ? "#fff" : "#086";
      ctx.strokeStyle = ctx.fillStyle;
      ctx.font = "700 172px 'Outfit', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 6;
      ctx.lineJoin = "round";
      ctx.strokeText("W", 128, 148);
      ctx.fillText("W", 128, 148);

      icon.href = canvas.toDataURL("image/png");
    }

    function drawCurrentTheme() {
      updateFavicon(document.documentElement.dataset.theme === "dark");
    }

    new MutationObserver(drawCurrentTheme).observe(document.documentElement, {
      attributes:true, attributeFilter:["data-theme"]
    });

    drawCurrentTheme();

    if (document.fonts) {
      document.fonts.load("700 172px 'Outfit'")
        .then(() => document.fonts.ready)
        .then(drawCurrentTheme)
        .catch(error => {
          console.warn("[Wordle] Could not load favicon font:", error);
          drawCurrentTheme();
        });
    }
  }

  function bindEvents() {
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        if (editing) {
          event.preventDefault();
          closeEditor();
        } else closeSettings();
        return;
      }

      if (document.querySelector(".slide-panel.open")) return;
      const active = document.activeElement;
      if (active === $("first-guess-input") ||
          active === $("mobile-guess-input") ||
          active?.matches("button, input, textarea, select, [contenteditable]")) return;

      if (event.key === "Enter" || event.key === "Backspace" || /^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        handleKey(event.key);
      }
    });

    $("mode-play-btn").addEventListener("click", event => {
      setMode("play");
      if (event.detail > 0) event.currentTarget.blur();
    });

    $("mode-solve-btn").addEventListener("click", event => {
      setMode("solve");
      if (event.detail > 0) event.currentTarget.blur();
    });

    $("restart-btn").addEventListener("click", event => {
      event.stopPropagation();
      event.currentTarget.blur();
      const autoApply = settings.useFirstGuess && wordSet.has(firstGuess);
      if (settings.useFirstGuess && !autoApply) {
        console.warn("[Wordle] Cannot auto-apply first word:", firstGuess.toUpperCase(), "— not in word list");
      }
      resetSession({ submitFirst:autoApply });
    });

    $("best-prev").addEventListener("click", () => {
      if (suggestionPage > 0) {
        suggestionPage--;
        renderSuggestions();
      }
    });

    $("best-next").addEventListener("click", () => {
      if ((suggestionPage + 1) * PAGE_SIZE < suggestions.length) {
        suggestionPage++;
        renderSuggestions();
      }
    });

    $("btn-settings").addEventListener("click", openSettings);
    $("btn-close-settings").addEventListener("click", closeSettings);
    $("panel-backdrop").addEventListener("click", closeSettings);

    for (const name of ["system","light","dark"]) {
      $(`theme-${name}`).addEventListener("click", () => {
        settings.darkMode = name;
        saveSettings();
        applySettings();
      });
    }

    $("toggle-first-guess").addEventListener("change", event => {
      settings.useFirstGuess = event.target.checked;
      saveSettings();
      resetOnClose = true;
    });

    $("fg-change-btn").addEventListener("click", openEditor);
    $("fg-cancel-btn").addEventListener("click", () => closeEditor());

    $("fg-apply-btn").addEventListener("click", event => {
      event.preventDefault();
      applyFirstGuess();
    });

    $("fg-reset-btn").addEventListener("click", event => {
      event.preventDefault();
      saveFirstGuess("slate");
    });

    $("first-guess-input").addEventListener("input", validateFirstGuess);

    $("first-guess-input").addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        applyFirstGuess();
      }
    });

    const mobile = $("mobile-guess-input");

    mobile.addEventListener("input", () => {
      if (busy || gameOver || row >= ROWS) {
        mobile.value = guess;
        return;
      }
      guess = mobile.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, LEN);
      renderInput();
    });

    mobile.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        handleKey("ENTER");
      }
    });

    $("board").addEventListener("click", () => {
      if (!document.querySelector(".slide-panel.open")) mobile.focus();
    });

    const colorScheme = matchMedia("(prefers-color-scheme: dark)");

    colorScheme.addEventListener("change", () => {
      if (settings.darkMode === "system") applySettings();
    });
  }
})();