(() => {
  "use strict";

  const ROWS = 6, LEN = 5;
  const $ = id => document.getElementById(id);

  const defaults = {
    hardMode: false,
    darkMode: "system",
    colorBlind: false,
    useFirstGuess: true
  };

  function read(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value && typeof value === "object" ? value : fallback;
    } catch {
      return fallback;
    }
  }

  let settings = { ...defaults, ...read("wdl_settings", {}) };

  let stats = {
    played: 0,
    won: 0,
    streak: 0,
    maxStreak: 0,
    dist: [0, 0, 0, 0, 0, 0],
    ...read("wdl_stats", {})
  };

  if (!Array.isArray(stats.dist) || stats.dist.length !== 6) {
    stats.dist = [0, 0, 0, 0, 0, 0];
  }

  let firstGuess = (
    localStorage.getItem("wdl_first_guess") || "slate"
  ).toLowerCase();

  if (!/^[a-z]{5}$/.test(firstGuess)) firstGuess = "slate";

  let words = [], wordSet = new Set(), mode = "play", answer = "";
  let row = 0, guess = "", guesses = [], board = [];
  let gameOver = false, busy = false;

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    applySettings();
    bindEvents();
    updateFirstGuess();

    try {
      const response = await fetch("assets/wordle/5words.txt");

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      words = [...new Set(
        (await response.text())
          .split(/\r?\n/)
          .map(word => word.trim().toLowerCase())
          .filter(word => /^[a-z]{5}$/.test(word))
      )];

      if (!words.length) throw new Error("No valid words found");

      wordSet = new Set(words);
      startGame();
    } catch (error) {
      console.error("Word list error:", error);
      toast("Could not load assets/wordle/5words.txt", 5000);
    }
  }

  function applySettings() {
    const systemDark = matchMedia("(prefers-color-scheme: dark)").matches;
    const dark = settings.darkMode === "dark" ||
      (settings.darkMode === "system" && systemDark);

    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.body.classList.toggle("colorblind", !!settings.colorBlind);

    $("toggle-hard").checked = !!settings.hardMode;
    $("toggle-dark").checked = dark;
    $("toggle-colorblind").checked = !!settings.colorBlind;
    $("toggle-first-guess").checked = !!settings.useFirstGuess;
  }

  function saveSettings() {
    localStorage.setItem("wdl_settings", JSON.stringify(settings));
  }

  function updateFirstGuess() {
    if (settings.useFirstGuess) {
      document.documentElement.removeAttribute("data-first-guess-enabled");
    } else {
      document.documentElement.dataset.firstGuessEnabled = "false";
    }

    $("first-guess-display").textContent = firstGuess.toUpperCase();
  }

  function setFirstGuess(value) {
    const word = String(value || "").trim().toLowerCase();

    if (!/^[a-z]{5}$/.test(word)) return toast("Must be a 5-letter word");
    if (!wordSet.has(word)) return toast("Not in word list");

    firstGuess = word;
    localStorage.setItem("wdl_first_guess", word);
    $("first-guess-input").value = "";
    updateFirstGuess();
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
        data.push({ letter: "", state: -1 });
      }

      $("board").appendChild(rowEl);
      board.push(data);
    }
  }

  function tile(r, c) {
    return $(`tile-${r}-${c}`);
  }

  function renderInput() {
    if (row >= ROWS) return;

    for (let c = 0; c < LEN; c++) {
      const letter = guess[c] || "";
      const el = tile(row, c);

      el.textContent = letter;
      el.className = letter ? "wordle-tile has-letter" : "wordle-tile";
      board[row][c] = { letter, state: -1 };
    }

    $("mobile-guess-input").value = guess;
  }

  function prefill() {
    guess = settings.useFirstGuess && wordSet.has(firstGuess)
      ? firstGuess.toUpperCase()
      : "";

    renderInput();
  }

  function startGame() {
    if (!words.length) return;

    answer = words[Math.floor(Math.random() * words.length)];
    row = 0;
    guess = "";
    guesses = [];
    gameOver = false;
    busy = false;

    buildBoard();

    $("solver-panel").classList.remove("visible");
    $("solver-reset-btn")?.remove();
    $("word-reveal").style.display = "none";
    $("play-again-btn").classList.remove("visible");

    prefill();
  }

  function setMode(next) {
    if (!words.length || busy || next === mode) return;

    mode = next;

    $("mode-play-btn").classList.toggle("active", mode === "play");
    $("mode-solve-btn").classList.toggle("active", mode === "solve");
    $("mode-play-btn").setAttribute("aria-pressed", String(mode === "play"));
    $("mode-solve-btn").setAttribute("aria-pressed", String(mode === "solve"));

    if (mode === "play") return startGame();

    row = 0;
    guess = "";
    guesses = [];
    gameOver = false;

    $("word-reveal").style.display = "none";
    $("play-again-btn").classList.remove("visible");
    $("solver-panel").classList.remove("visible");

    buildBoard();
    ensureReset();
    prefill();
  }

  function resetSolver() {
    row = 0;
    guess = "";
    guesses = [];
    gameOver = false;
    busy = false;

    buildBoard();
    $("solver-panel").classList.remove("visible");
    prefill();
    toast("Solver reset");
  }

  function ensureReset() {
    if ($("solver-reset-btn")) return;

    const button = document.createElement("button");

    button.type = "button";
    button.id = "solver-reset-btn";
    button.className = "solver-reset-btn";
    button.textContent = "Reset";

    button.addEventListener("click", resetSolver);
    $("solver-panel").appendChild(button);
  }

  function handleKey(key) {
    if (
      !words.length ||
      busy ||
      gameOver ||
      row >= ROWS ||
      document.querySelector(".slide-panel.open")
    ) return;

    const k = key.toUpperCase();

    if (k === "ENTER") return submit();
    if (k === "BACKSPACE") guess = guess.slcyan(0, -1);
    else if (/^[A-Z]$/.test(k) && guess.length < LEN) guess += k;
    else return;

    renderInput();
  }

  function submit() {
    if (guess.length !== LEN) {
      shake();
      return toast("Not enough letters");
    }

    const word = guess.toLowerCase();

    if (!wordSet.has(word)) {
      shake();
      return toast("Not in word list");
    }

    if (mode === "solve") return commitSolver(word);

    if (settings.hardMode) {
      const error = hardModeError(guess);

      if (error) {
        shake();
        return toast(error);
      }
    }

    reveal(word);
  }

  function hardModeError(word) {
    for (let r = 0; r < row; r++) {
      for (let c = 0; c < LEN; c++) {
        const t = board[r][c];

        if (t.state === 2 && word[c] !== t.letter) {
          return `Position ${c + 1} must be ${t.letter}`;
        }

        if (t.state === 1 && !word.includes(t.letter)) {
          return `Guess must contain ${t.letter}`;
        }
      }
    }

    return null;
  }

  function pattern(guessWord, target) {
    const result = Array(LEN).fill("");
    const counts = {};

    for (const letter of target) {
      counts[letter] = (counts[letter] || 0) + 1;
    }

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
      } else {
        result[i] = "b";
      }
    }

    return result.join("");
  }

  function reveal(word) {
    const r = row;
    const p = pattern(word, answer);

    busy = true;

    for (let c = 0; c < LEN; c++) {
      setTimeout(() => {
        const state = p[c];
        const el = tile(r, c);

        board[r][c] = {
          letter: word[c].toUpperCase(),
          state: state === "g" ? 2 : state === "y" ? 1 : 0
        };

        const stateClass = state === "g"
          ? "is-green"
          : state === "y"
            ? "is-yellow"
            : "is-gray";

        el.className = `wordle-tile ${stateClass} flip`;
      }, c * 300);
    }

    setTimeout(() => {
      guesses[r] = { word, pattern: p };

      if (word === answer) {
        gameOver = true;
        recordResult(r + 1);
        bounce(r);
        confetti();
        $("play-again-btn").classList.add("visible");
      } else if (r === ROWS - 1) {
        gameOver = true;
        recordResult(null);
        $("word-reveal").textContent = answer.toUpperCase();
        $("word-reveal").style.display = "block";
        $("play-again-btn").classList.add("visible");
      } else {
        row++;
        guess = "";
        renderInput();
      }

      busy = false;
      solve();
    }, 1500);
  }

  function commitSolver(word) {
    for (let c = 0; c < LEN; c++) {
      board[row][c] = {
        letter: word[c].toUpperCase(),
        state: 0
      };

      tile(row, c).textContent = word[c].toUpperCase();
      tile(row, c).className = "wordle-tile is-gray";
    }

    guesses[row] = { word, pattern: "bbbbb" };
    row++;
    guess = "";

    if (row < ROWS) renderInput();
    else $("mobile-guess-input").value = "";

    solve();
  }

  function cycleTile(r, c) {
    const state = (board[r][c].state + 1) % 3;

    board[r][c].state = state;
    tile(r, c).className =
      `wordle-tile ${["is-gray", "is-yellow", "is-green"][state]}`;

    guesses[r].pattern = board[r]
      .map(t => ["b", "y", "g"][t.state])
      .join("");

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

    if (candidates.length === 1) {
      return [{
        word: candidates[0],
        score: 0,
        candidate: true
      }];
    }

    const set = new Set(candidates);

    return words
      .map(word => ({
        word,
        score: entropy(word, candidates),
        candidate: set.has(word)
      }))
      .sort((a, b) => {
        const difference = b.score - a.score;

        if (Math.abs(difference) > 1e-9) return difference;
        if (a.candidate !== b.candidate) return a.candidate ? -1 : 1;

        return 0;
      })
      .slcyan(0, 8);
  }

  function solve() {
    let candidates = words;

    for (const g of guesses.filter(Boolean)) {
      candidates = candidates.filter(
        word => pattern(g.word, word) === g.pattern
      );
    }

    const list = $("possible-words-list");
    const best = $("best-guess-area");

    list.replaceChildren();
    best.replaceChildren();

    const fragment = document.createDocumentFragment();

    for (const word of candidates) {
      const span = document.createElement("span");

      span.className = "possible-word";
      span.textContent = word.toUpperCase();

      fragment.appendChild(span);
    }

    list.appendChild(fragment);
    $("possible-count").textContent = `(${candidates.length})`;

    for (const result of topGuesses(candidates)) {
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

      button.addEventListener("click", () => {
        if (!busy && !gameOver && row < ROWS) {
          guess = result.word.toUpperCase();
          renderInput();
        }

        button.blur();
      });

      best.appendChild(button);
    }

    $("solver-panel").classList.add("visible");
  }

  function shake() {
    const el = $(`row-${row}`);
    if (!el) return;

    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");

    el.addEventListener(
      "animationend",
      () => el.classList.remove("shake"),
      { once: true }
    );
  }

  function bounce(r) {
    for (let c = 0; c < LEN; c++) {
      setTimeout(() => {
        const el = tile(r, c);
        if (!el) return;

        el.classList.add("bounce");
        el.addEventListener(
          "animationend",
          () => el.classList.remove("bounce"),
          { once: true }
        );
      }, c * 100);
    }
  }

  function toast(message, duration = 2000) {
    const el = document.createElement("div");

    el.className = "toast";
    el.textContent = message;

    $("toast-container").appendChild(el);
    setTimeout(() => el.remove(), duration);
  }

  function recordResult(number) {
    stats.played++;

    if (number !== null) {
      stats.won++;
      stats.streak++;
      stats.maxStreak = Math.max(stats.maxStreak, stats.streak);
      stats.dist[number - 1]++;
    } else {
      stats.streak = 0;
    }

    localStorage.setItem("wdl_stats", JSON.stringify(stats));
  }

  function confetti() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const canvas = $("confetti-canvas");
    const ctx = canvas.getContext("2d");

    if (!ctx) return;

    canvas.width = innerWidth;
    canvas.height = innerHeight;

    const style = getComputedStyle(document.body);
    const colors = [
      style.getPropertyValue("--primary").trim(),
      style.getPropertyValue("--secondary").trim()
    ];

    const pieces = Array.from({ length: 100 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.4,
      w: 7 + Math.random() * 9,
      h: 3 + Math.random() * 5,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.14,
      vx: (Math.random() - 0.5) * 3.5,
      vy: 1.8 + Math.random() * 3.5,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    let frame = 0;

    function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.angle += p.spin;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }

      if (++frame < 200) requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    draw();
  }

  function openSettings() {
    $("settings-panel").classList.add("open");
    $("panel-backdrop").classList.add("visible");
  }

  function closeSettings() {
    $("settings-panel").classList.remove("open");
    $("panel-backdrop").classList.remove("visible");
  }

  function bindEvents() {
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") return closeSettings();
      if (document.querySelector(".slide-panel.open")) return;

      const active = document.activeElement;

      if (
        active === $("first-guess-input") ||
        active === $("mobile-guess-input") ||
        active?.matches("button, input, textarea, select, [contenteditable]")
      ) return;

      if (
        event.key === "Enter" ||
        event.key === "Backspace" ||
        /^[a-zA-Z]$/.test(event.key)
      ) {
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

    $("btn-settings").addEventListener("click", openSettings);
    $("panel-backdrop").addEventListener("click", closeSettings);

    document.querySelectorAll(".panel-close").forEach(button => {
      button.addEventListener("click", closeSettings);
    });

    $("play-again-btn").addEventListener("click", () => {
      if (mode === "play") startGame();
      else resetSolver();
    });

    const firstInput = $("first-guess-input");

    firstInput.addEventListener("keydown", event => {
      event.stopPropagation();

      if (event.key === "Enter") {
        event.preventDefault();
        setFirstGuess(firstInput.value);
      }
    });

    $("fg-set-btn").addEventListener("click", () => {
      setFirstGuess(firstInput.value);
    });

    $("fg-slate-btn").addEventListener("click", () => {
      setFirstGuess("slate");
    });

    const mobile = $("mobile-guess-input");

    mobile.addEventListener("input", () => {
      if (busy || gameOver || row >= ROWS) {
        mobile.value = guess;
        return;
      }

      guess = mobile.value
        .toUpperCase()
        .replace(/[^A-Z]/g, "")
        .slcyan(0, LEN);

      renderInput();
    });

    mobile.addEventListener("keydown", event => {
      event.stopPropagation();

      if (event.key === "Enter") {
        event.preventDefault();
        handleKey("ENTER");
      }
    });

    $("board-container").addEventListener("click", () => {
      if (!document.querySelector(".slide-panel.open")) mobile.focus();
    });

    $("toggle-hard").addEventListener("change", event => {
      settings.hardMode = event.target.checked;
      saveSettings();
    });

    $("toggle-dark").addEventListener("change", event => {
      settings.darkMode = event.target.checked ? "dark" : "light";
      saveSettings();
      applySettings();
    });

    $("toggle-colorblind").addEventListener("change", event => {
      settings.colorBlind = event.target.checked;
      saveSettings();
      applySettings();
    });

    $("toggle-first-guess").addEventListener("change", event => {
      settings.useFirstGuess = event.target.checked;
      saveSettings();
      updateFirstGuess();
    });
  }
})();