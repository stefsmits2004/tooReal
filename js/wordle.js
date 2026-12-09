(() => {
  "use strict";

  const ROWS = 6;
  const PAGE_SIZE = 4;
  const VALID_LENGTHS = [5, 6, 7, 8];

  const DEFAULT_GUESSES = {
    5: "tarse",
    6: "cartes",
    7: "curlies",
    8: "imposter"
  };

  const $ = id => document.getElementById(id);

  const defaults = {
    darkMode: "system",
    useFirstGuess: true,
    wordLength: 5
  };

  function readJSON(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));

      return value && typeof value === "object"
        ? value
        : fallback;
    } catch {
      return fallback;
    }
  }

  let settings = {
    ...defaults,
    ...readJSON("wdl_settings", {})
  };

  delete settings.colorBlind;

  if (!["system", "light", "dark"].includes(settings.darkMode)) {
    settings.darkMode = "system";
  }

  settings.wordLength = Number(settings.wordLength);

  if (!VALID_LENGTHS.includes(settings.wordLength)) {
    settings.wordLength = 5;
  }

  let stats = {
    played: 0,
    won: 0,
    streak: 0,
    maxStreak: 0,
    dist: [0, 0, 0, 0, 0, 0],
    ...readJSON("wdl_stats", {})
  };

  if (!Array.isArray(stats.dist) || stats.dist.length !== ROWS) {
    stats.dist = [0, 0, 0, 0, 0, 0];
  }

  let length = settings.wordLength;

  function getDefaultGuess(wordLength) {
    const value = DEFAULT_GUESSES[wordLength];

    if (typeof value !== "string") {
      return "";
    }

    const word = value.trim().toLowerCase();
    const valid = new RegExp(`^[a-z]{${wordLength}}$`);

    if (!word) {
      return "";
    }

    if (!valid.test(word)) {
      console.warn(
        `[Wordle] Default first guess "${word}" must have ` +
        `${wordLength} letters.`
      );

      return "";
    }

    return word;
  }

  function readFirstGuess(wordLength) {
    const fallback = getDefaultGuess(wordLength);

    const legacy = wordLength === 5
      ? localStorage.getItem("wdl_first_guess")
      : null;

    const stored =
      localStorage.getItem(`wdl_first_guess_${wordLength}`) ||
      legacy ||
      fallback;

    const word = stored.toLowerCase();
    const valid = new RegExp(`^[a-z]{${wordLength}}$`);

    return valid.test(word) ? word : fallback;
  }

  let defaultGuess = getDefaultGuess(length);
  let firstGuess = readFirstGuess(length);

  let words = [];
  let answers = [];
  let wordSet = new Set();

  let mode = "play";
  let answer = "";

  let row = 0;
  let guess = "";
  let guesses = [];
  let board = [];

  let gameOver = false;
  let session = 0;
  let editing = false;
  let resetOnClose = false;

  let suggestions = [];
  let suggestionPage = 0;
  let suggestionsLoading = false;

  let solverWorker = null;
  let solverWorkerURL = "";
  let solverRequest = 0;
  let loadingRequest = 0;

  const listCache = new Map();

  /*
    The worker is included in this file but runs in its
    own background thread.
  */
  function solverWorkerMain() {
    "use strict";

    let length = 5;
    let words = [];
    let answers = [];

    let encodedWords = [];
    let encodedAnswers = [];

    let powers = [];
    let patternCount = 0;
    let generation = 0;

    function encodeWord(word) {
      const result = new Uint8Array(length);

      for (let i = 0; i < length; i++) {
        result[i] = word.charCodeAt(i) - 97;
      }

      return result;
    }

    function initialize(data) {
      generation++;

      length = data.length;
      words = data.words;
      answers = data.answers;

      encodedWords = words.map(encodeWord);
      encodedAnswers = answers.map(encodeWord);

      powers = Array.from(
        { length },
        (_, index) => 3 ** index
      );

      patternCount = 3 ** length;
    }

    function patternCode(guess, target, counts) {
      counts.fill(0);

      let code = 0;
      let greenMask = 0;

      for (let i = 0; i < length; i++) {
        if (guess[i] === target[i]) {
          code += 2 * powers[i];
          greenMask |= 1 << i;
        } else {
          counts[target[i]]++;
        }
      }

      for (let i = 0; i < length; i++) {
        if (greenMask & (1 << i)) continue;

        const letter = guess[i];

        if (counts[letter] > 0) {
          counts[letter]--;
          code += powers[i];
        }
      }

      return code;
    }

    function feedbackCode(pattern) {
      let code = 0;

      for (let i = 0; i < length; i++) {
        const digit =
          pattern[i] === "g" ? 2 :
          pattern[i] === "y" ? 1 :
          0;

        code += digit * powers[i];
      }

      return code;
    }

    function compareResults(a, b) {
      const difference = b.score - a.score;

      if (Math.abs(difference) > 1e-9) {
        return difference;
      }

      if (a.candidate !== b.candidate) {
        return a.candidate ? -1 : 1;
      }

      return a.word < b.word
        ? -1
        : a.word > b.word
          ? 1
          : 0;
    }

    function startSolve(data) {
      const currentGeneration = ++generation;
      const requestId = data.requestId;
      const letterCounts = new Uint8Array(26);

      const preparedGuesses = data.guesses.map(guess => ({
        word: encodeWord(guess.word),
        feedback: feedbackCode(guess.pattern)
      }));

      const candidateIndices = [];

      for (
        let answerIndex = 0;
        answerIndex < answers.length;
        answerIndex++
      ) {
        const target = encodedAnswers[answerIndex];
        let matches = true;

        for (const guess of preparedGuesses) {
          if (
            patternCode(
              guess.word,
              target,
              letterCounts
            ) !== guess.feedback
          ) {
            matches = false;
            break;
          }
        }

        if (matches) {
          candidateIndices.push(answerIndex);
        }
      }

      const candidates = candidateIndices.map(
        index => answers[index]
      );

      self.postMessage({
        type: "candidates",
        requestId,
        candidates
      });

      if (candidateIndices.length === 0) {
        self.postMessage({
          type: "suggestions",
          requestId,
          suggestions: []
        });

        return;
      }

      if (candidateIndices.length === 1) {
        self.postMessage({
          type: "suggestions",
          requestId,
          suggestions: [{
            word: candidates[0],
            score: 0,
            candidate: true
          }]
        });

        return;
      }

      const candidateSet = new Set(candidates);
      const total = candidateIndices.length;

      const logTerms = new Float64Array(total + 1);

      for (let count = 1; count <= total; count++) {
        logTerms[count] = count * Math.log(count);
      }

      const counts = new Uint32Array(patternCount);
      const touched = [];
      const results = [];

      let guessIndex = 0;

      function calculateChunk() {
        if (currentGeneration !== generation) return;

        const deadline = performance.now() + 12;

        while (guessIndex < words.length) {
          const encodedGuess = encodedWords[guessIndex];

          touched.length = 0;

          for (const answerIndex of candidateIndices) {
            const feedback = patternCode(
              encodedGuess,
              encodedAnswers[answerIndex],
              letterCounts
            );

            if (counts[feedback] === 0) {
              touched.push(feedback);
            }

            counts[feedback]++;
          }

          let sum = 0;

          for (const feedback of touched) {
            sum += logTerms[counts[feedback]];
            counts[feedback] = 0;
          }

          results.push({
            word: words[guessIndex],
            score: Math.log(total) - sum / total,
            candidate: candidateSet.has(words[guessIndex])
          });

          guessIndex++;

          if (performance.now() >= deadline) break;
        }

        if (guessIndex < words.length) {
          setTimeout(calculateChunk, 0);
          return;
        }

        results.sort(compareResults);

        if (currentGeneration !== generation) return;

        self.postMessage({
          type: "suggestions",
          requestId,
          suggestions: results.slice(0, 8)
        });
      }

      calculateChunk();
    }

    self.addEventListener("message", event => {
      const data = event.data;

      if (data.type === "init") {
        initialize(data);
        return;
      }

      if (data.type === "cancel") {
        generation++;
        return;
      }

      if (data.type === "solve") {
        startSolve(data);
      }
    });
  }

  function createSolverWorker() {
    const source = `(${solverWorkerMain.toString()})();`;

    const blob = new Blob(
      [source],
      { type: "text/javascript" }
    );

    solverWorkerURL = URL.createObjectURL(blob);

    try {
      return new Worker(solverWorkerURL);
    } catch (error) {
      URL.revokeObjectURL(solverWorkerURL);
      solverWorkerURL = "";
      throw error;
    }
  }

  function installLoadingStyles() {
    const style = document.createElement("style");

    style.textContent = `
      .suggestions-loading {
        display:flex;
        align-items:center;
        justify-content:center;
        gap:6px;
        height:36px;
      }

      .suggestions-loading span {
        width:8px;
        height:8px;
        border-radius:50%;
        background:var(--text);
        opacity:.3;
        animation:wordle-loading 1s ease-in-out infinite;
      }

      .suggestions-loading span:nth-child(2) {
        animation-delay:.15s;
      }

      .suggestions-loading span:nth-child(3) {
        animation-delay:.3s;
      }

      @keyframes wordle-loading {
        0%, 60%, 100% {
          opacity:.3;
          transform:translateY(0);
        }

        30% {
          opacity:1;
          transform:translateY(-4px);
        }
      }

      @media (prefers-reduced-motion:reduce) {
        .suggestions-loading span {
          animation:none;
          opacity:.7;
        }
      }
    `;

    document.head.appendChild(style);
  }

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    installLoadingStyles();
    renderIcons();
    applySettings();
    updateLengthControls();
    updateFirstGuess();
    setupFavicon();
    bindEvents();

    try {
      solverWorker = createSolverWorker();

      solverWorker.addEventListener(
        "message",
        handleSolverMessage
      );

      solverWorker.addEventListener("error", event => {
        suggestionsLoading = false;
        renderSuggestions();

        console.error("[Wordle] Worker error:", {
          message: event.message || "No error message provided",
          filename: event.filename || "No filename provided",
          line: event.lineno || 0,
          column: event.colno || 0,
          error: event.error,
          stack: event.error?.stack
        });
      });
    } catch (error) {
      console.error(
        "[Wordle] Could not create solver worker:",
        error
      );

      return;
    }

    await loadLength(length);
  }

  async function loadList(path, wordLength) {
    const response = await fetch(path);

    if (!response.ok) {
      throw new Error(`${path}: HTTP ${response.status}`);
    }

    const validWord = new RegExp(
      `^[a-z]{${wordLength}}$`
    );

    const list = [...new Set(
      (await response.text())
        .split(/\r?\n/)
        .map(word => word.trim().toLowerCase())
        .filter(word => validWord.test(word))
    )].sort();

    if (!list.length) {
      throw new Error(
        `${path}: no valid ${wordLength}-letter words`
      );
    }

    return list;
  }

  async function loadLength(nextLength) {
    const request = ++loadingRequest;

    session++;
    clearResults();

    length = nextLength;
    defaultGuess = getDefaultGuess(length);
    firstGuess = readFirstGuess(length);

    words = [];
    answers = [];
    wordSet = new Set();

    answer = "";
    row = 0;
    guess = "";
    guesses = [];
    board = [];
    gameOver = false;

    if (editing) {
      closeEditor({ restoreFocus: false });
    }

    settings.wordLength = length;
    saveSettings();

    updateLengthControls();
    updateFirstGuess();

    $("board").replaceChildren();
    $("mobile-guess-input").value = "";

    console.info(
      `[Wordle] Loading ${length}-letter words.`
    );

    const base = `assets/wordle/${length}`;

    try {
      let lists = listCache.get(length);

      if (!lists) {
        const [loadedWords, loadedAnswers] = await Promise.all([
          loadList(`${base}/words.txt`, length),
          loadList(`${base}/answers.txt`, length)
        ]);

        const loadedSet = new Set(loadedWords);

        const missing = loadedAnswers.filter(
          word => !loadedSet.has(word)
        );

        if (missing.length) {
          const preview = missing.slice(0, 10).join(", ");
          const suffix = missing.length > 10 ? ", …" : "";

          throw new Error(
            `${missing.length} answer(s) missing from ` +
            `words.txt: ${preview}${suffix}`
          );
        }

        lists = {
          words: loadedWords,
          answers: loadedAnswers
        };

        listCache.set(length, lists);
      }

      if (request !== loadingRequest) return;

      words = lists.words;
      answers = lists.answers;
      wordSet = new Set(words);

      if (defaultGuess && !wordSet.has(defaultGuess)) {
        console.warn(
          `[Wordle] Default first guess ` +
          `"${defaultGuess.toUpperCase()}" is not in ` +
          `${base}/words.txt.`
        );
      }

      if (firstGuess && !wordSet.has(firstGuess)) {
        console.warn(
          `[Wordle] Saved first guess ` +
          `"${firstGuess.toUpperCase()}" is not in ` +
          `${base}/words.txt.`
        );
      }

      updateFirstGuess();

      solverWorker.postMessage({
        type: "init",
        length,
        words,
        answers
      });

      console.info(
        `[Wordle] Loaded ${length}-letter lists:`,
        words.length,
        "guesses,",
        answers.length,
        "answers"
      );

      resetSession();
    } catch (error) {
      if (request !== loadingRequest) return;

      console.error(
        `[Wordle] Could not load ${length}-letter word lists:`,
        error
      );
    }
  }

  function renderIcons() {
    if (window.lucide) {
      window.lucide.createIcons({
        attrs: {
          width: 18,
          height: 18,
          "stroke-width": 2
        }
      });
    } else {
      console.warn(
        "[Wordle] Lucide icons could not be loaded."
      );
    }
  }

  function applySettings() {
    const systemDark =
      matchMedia("(prefers-color-scheme: dark)").matches;

    const dark =
      settings.darkMode === "dark" ||
      (
        settings.darkMode === "system" &&
        systemDark
      );

    document.documentElement.dataset.theme =
      dark ? "dark" : "light";

    $("toggle-first-guess").checked =
      !!settings.useFirstGuess;

    for (const name of ["system", "light", "dark"]) {
      const button = $(`theme-${name}`);
      const active = settings.darkMode === name;

      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function saveSettings() {
    localStorage.setItem(
      "wdl_settings",
      JSON.stringify(settings)
    );
  }

  function updateLengthControls() {
    for (
      const button of document.querySelectorAll(".length-btn")
    ) {
      const active =
        Number(button.dataset.length) === length;

      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }

    $("mobile-guess-input").maxLength = length;
    $("first-guess-input").maxLength = length;

    $("board").style.setProperty(
      "--word-length",
      String(length)
    );

    const boardWidth =
      length * 56 + (length - 1) * 8;

    $("board").style.setProperty(
      "--board-width",
      `${boardWidth}px`
    );
  }

  function updateFirstGuess() {
    $("first-guess-display").textContent =
      firstGuess ? firstGuess.toUpperCase() : "NOT SET";

    const resetButton = $("fg-reset-btn");

    const canReset =
      !!defaultGuess &&
      wordSet.has(defaultGuess) &&
      firstGuess !== defaultGuess;

    resetButton.disabled = !canReset;

    let label;

    if (!defaultGuess) {
      label = "No default starting word";
    } else if (words.length && !wordSet.has(defaultGuess)) {
      label = "Default starting word is not in the word list";
    } else {
      label =
        `Reset starting word to ${defaultGuess.toUpperCase()}`;
    }

    resetButton.setAttribute("aria-label", label);
    resetButton.title = label;
  }

  function validateFirstGuess() {
    const input = $("first-guess-input");

    input.value = input.value
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, length);

    const valid =
      input.value.length === length &&
      wordSet.has(input.value.toLowerCase());

    $("fg-apply-btn").disabled = !valid;

    return valid;
  }

  function openEditor() {
    if (!words.length) return;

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

    if (restoreFocus) {
      $("fg-change-btn").focus();
    }
  }

  function saveFirstGuess(word) {
    const validWord = new RegExp(
      `^[a-z]{${length}}$`
    );

    if (!validWord.test(word) || !wordSet.has(word)) {
      console.warn(
        "[Wordle] Invalid starting word:",
        word
      );

      return;
    }

    firstGuess = word;

    localStorage.setItem(
      `wdl_first_guess_${length}`,
      word
    );

    if (length === 5) {
      localStorage.setItem("wdl_first_guess", word);
    }

    updateFirstGuess();

    if (editing) {
      closeEditor({ restoreFocus: false });
    }

    resetOnClose = false;
    resetSession();
  }

  function applyFirstGuess() {
    if (!editing || !validateFirstGuess()) return;

    saveFirstGuess(
      $("first-guess-input").value.toLowerCase()
    );
  }

  function buildBoard() {
    const boardElement = $("board");

    boardElement.replaceChildren();
    board = [];

    for (let r = 0; r < ROWS; r++) {
      const rowElement = document.createElement("div");

      rowElement.className = "wordle-row";
      rowElement.id = `row-${r}`;

      const rowData = [];

      for (let c = 0; c < length; c++) {
        const element = document.createElement("div");

        element.className = "wordle-tile";
        element.id = `tile-${r}-${c}`;

        element.addEventListener("click", event => {
          if (mode === "solve" && r < row) {
            event.stopPropagation();
            cycleTile(r, c);
          }
        });

        rowElement.appendChild(element);

        rowData.push({
          letter: "",
          state: -1
        });
      }

      boardElement.appendChild(rowElement);
      board.push(rowData);
    }
  }

  function tile(r, c) {
    return $(`tile-${r}-${c}`);
  }

  function renderInput() {
    if (row >= ROWS) return;

    for (let c = 0; c < length; c++) {
      const letter = guess[c] || "";
      const element = tile(row, c);

      element.textContent = letter;

      element.className = letter
        ? "wordle-tile has-letter"
        : "wordle-tile";

      board[row][c] = {
        letter,
        state: -1
      };
    }

    $("mobile-guess-input").value = guess;
  }

  function clearResults() {
    solverRequest++;

    if (solverWorker) {
      solverWorker.postMessage({ type: "cancel" });
    }

    $("possible-words-list").replaceChildren();
    $("best-guess-area").replaceChildren();

    $("possible-count").textContent = "";
    $("best-guess-area").setAttribute("aria-busy", "false");

    $("solver-panel").classList.remove("visible");

    suggestions = [];
    suggestionPage = 0;
    suggestionsLoading = false;

    updatePagination();
  }

  function resetSession({
    firstWord = null,
    submitFirst = false
  } = {}) {
    if (!words.length || !answers.length) return;

    session++;

    row = 0;
    guess = "";
    guesses = [];
    gameOver = false;

    answer = mode === "play"
      ? answers[Math.floor(Math.random() * answers.length)]
      : "";

    buildBoard();
    clearResults();

    const startingWord =
      firstWord ||
      (
        settings.useFirstGuess &&
        wordSet.has(firstGuess)
          ? firstGuess
          : ""
      );

    guess = startingWord.toUpperCase();

    renderInput();

    console.info(
      `[Wordle] Started ${length}-letter ${mode} session.`
    );

    if (submitFirst && startingWord) {
      submit();
    } else {
      solve();
    }
  }

  function setMode(nextMode) {
    if (!words.length || nextMode === mode) return;

    mode = nextMode;

    $("mode-play-btn").classList.toggle(
      "active",
      mode === "play"
    );

    $("mode-solve-btn").classList.toggle(
      "active",
      mode === "solve"
    );

    $("mode-play-btn").setAttribute(
      "aria-pressed",
      String(mode === "play")
    );

    $("mode-solve-btn").setAttribute(
      "aria-pressed",
      String(mode === "solve")
    );

    resetSession();
  }

  function handleKey(key) {
    if (
      !words.length ||
      gameOver ||
      row >= ROWS ||
      document.querySelector(".slide-panel.open")
    ) {
      return;
    }

    const upper = key.toUpperCase();

    if (upper === "ENTER") {
      submit();
      return;
    }

    if (upper === "BACKSPACE") {
      guess = guess.slice(0, -1);
    } else if (
      /^[A-Z]$/.test(upper) &&
      guess.length < length
    ) {
      guess += upper;
    } else {
      return;
    }

    renderInput();
  }

  function submit() {
    if (!words.length || gameOver || row >= ROWS) {
      return;
    }

    if (guess.length !== length) {
      shake();

      console.warn(
        `[Wordle] Enter a ${length}-letter word.`
      );

      return;
    }

    const word = guess.toLowerCase();

    if (!wordSet.has(word)) {
      shake();

      console.warn(
        "[Wordle] Word is not in the allowed word list:",
        word
      );

      return;
    }

    if (mode === "solve") {
      commitSolver(word);
    } else {
      reveal(word);
    }
  }

  function pattern(guessWord, target) {
    const result = Array(length).fill("");
    const counts = {};

    for (const letter of target) {
      counts[letter] = (counts[letter] || 0) + 1;
    }

    for (let i = 0; i < length; i++) {
      if (guessWord[i] === target[i]) {
        result[i] = "g";
        counts[guessWord[i]]--;
      }
    }

    for (let i = 0; i < length; i++) {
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
    const currentRow = row;
    const feedback = pattern(word, answer);

    guesses[currentRow] = {
      word,
      pattern: feedback
    };

    for (let c = 0; c < length; c++) {
      const state = feedback[c];

      board[currentRow][c] = {
        letter: word[c].toUpperCase(),
        state:
          state === "g" ? 2 :
          state === "y" ? 1 :
          0
      };

      tile(currentRow, c).className =
        `wordle-tile ${
          state === "g" ? "is-green" :
          state === "y" ? "is-yellow" :
          "is-gray"
        }`;
    }

    if (word === answer) {
      gameOver = true;
      recordResult(currentRow + 1);

      console.info(
        `[Wordle] Solved in ${currentRow + 1} ${
          currentRow === 0 ? "guess" : "guesses"
        }. Answer: ${answer.toUpperCase()}`
      );

      celebrateWin(currentRow);
    } else if (currentRow === ROWS - 1) {
      gameOver = true;
      recordResult(null);

      console.info(
        `[Wordle] Game over. Answer: ${answer.toUpperCase()}`
      );
    } else {
      row++;
      guess = "";
      renderInput();
    }

    solve();
  }

  function commitSolver(word) {
    for (let c = 0; c < length; c++) {
      board[row][c] = {
        letter: word[c].toUpperCase(),
        state: 0
      };

      const element = tile(row, c);

      element.textContent = word[c].toUpperCase();
      element.className =
        "wordle-tile is-gray is-editable";

      element.setAttribute(
        "title",
        "Click to change feedback"
      );
    }

    guesses[row] = {
      word,
      pattern: "b".repeat(length)
    };

    row++;
    guess = "";

    if (row < ROWS) {
      renderInput();
    } else {
      $("mobile-guess-input").value = "";
    }

    console.info(
      `[Wordle] Solver guess entered: ${word.toUpperCase()}`
    );

    solve();
  }

  function cycleTile(r, c) {
    const state = (board[r][c].state + 1) % 3;

    board[r][c].state = state;

    tile(r, c).className =
      `wordle-tile is-editable ${
        ["is-gray", "is-yellow", "is-green"][state]
      }`;

    guesses[r].pattern = board[r]
      .map(item => ["b", "y", "g"][item.state])
      .join("");

    solve();
  }

  function solve() {
    if (!solverWorker || !words.length || !answers.length) {
      return;
    }

    const requestId = ++solverRequest;

    suggestions = [];
    suggestionPage = 0;
    suggestionsLoading = true;

    renderSuggestions();

    $("possible-words-list").replaceChildren();
    $("possible-count").textContent = "";

    $("solver-panel").classList.add("visible");

    console.info(
      "[Wordle Solver] Calculating possible words."
    );

    solverWorker.postMessage({
      type: "solve",
      requestId,
      guesses: guesses.filter(Boolean)
    });
  }

  function handleSolverMessage(event) {
    const message = event.data;

    if (message.requestId !== solverRequest) {
      return;
    }

    if (message.type === "candidates") {
      const list = $("possible-words-list");
      const fragment = document.createDocumentFragment();

      list.replaceChildren();

      for (const word of message.candidates) {
        const span = document.createElement("span");

        span.className = "possible-word";
        span.textContent = word.toUpperCase();

        fragment.appendChild(span);
      }

      list.appendChild(fragment);

      $("possible-count").textContent =
        `(${message.candidates.length})`;

      if (message.candidates.length === 0) {
        console.warn(
          "[Wordle Solver] No matching answers. " +
          "Check the feedback and answer list."
        );
      } else {
        console.info(
          `[Wordle Solver] ${message.candidates.length} possible words.`
        );

        console.info(
          "[Wordle Solver] Calculating best guesses."
        );
      }
    }

    if (message.type === "suggestions") {
      suggestions = message.suggestions;
      suggestionPage = 0;
      suggestionsLoading = false;

      renderSuggestions();

      if (suggestions.length) {
        console.info(
          "[Wordle Solver] Best guesses calculated."
        );
      }
    }
  }

  function updatePagination() {
    $("best-prev").disabled =
      suggestionsLoading || suggestionPage === 0;

    $("best-next").disabled =
      suggestionsLoading ||
      (suggestionPage + 1) * PAGE_SIZE >= suggestions.length;
  }

  function renderSuggestions() {
    const area = $("best-guess-area");

    area.replaceChildren();
    area.setAttribute(
      "aria-busy",
      String(suggestionsLoading)
    );

    if (suggestionsLoading) {
      const loading = document.createElement("div");

      loading.className = "suggestions-loading";
      loading.setAttribute("role", "status");
      loading.setAttribute("aria-label", "Calculating best guesses");

      for (let i = 0; i < 3; i++) {
        const dot = document.createElement("span");
        dot.setAttribute("aria-hidden", "true");
        loading.appendChild(dot);
      }

      area.appendChild(loading);
      updatePagination();
      return;
    }

    const visible = suggestions.slice(
      suggestionPage * PAGE_SIZE,
      (suggestionPage + 1) * PAGE_SIZE
    );

    for (const result of visible) {
      const button = document.createElement("button");
      const word = document.createElement("span");
      const score = document.createElement("span");

      button.type = "button";
      button.className = "best-guess-item";

      word.className = "best-guess-word";
      word.textContent = result.word.toUpperCase();

      score.className = "best-guess-score";
      score.textContent =
        (result.score / Math.LN2).toFixed(2);

      button.append(word, score);

      button.addEventListener("click", event => {
        event.currentTarget.blur();

        if (gameOver || row >= ROWS) return;

        guess = result.word.toUpperCase();

        renderInput();
        submit();
      });

      area.appendChild(button);
    }

    updatePagination();
  }

  function shake() {
    const element = $(`row-${row}`);

    if (!element) return;

    element.classList.remove("shake");
    void element.offsetWidth;
    element.classList.add("shake");

    element.addEventListener(
      "animationend",
      () => element.classList.remove("shake"),
      { once: true }
    );
  }

  function celebrateWin(winningRow) {
    const winningSession = session;

    for (let c = 0; c < length; c++) {
      setTimeout(() => {
        if (session !== winningSession) return;

        const element = tile(winningRow, c);

        if (!element) return;

        element.classList.remove("bounce");
        void element.offsetWidth;
        element.classList.add("bounce");

        element.addEventListener(
          "animationend",
          () => element.classList.remove("bounce"),
          { once: true }
        );
      }, c * 60);
    }

    fireConfetti();
  }

  function fireConfetti() {
    const canvas = $("confetti-canvas");
    const ctx = canvas.getContext("2d");

    if (!ctx) return;

    const styles = getComputedStyle(
      document.documentElement
    );

    const colors = [
      styles.getPropertyValue("--primary").trim(),
      styles.getPropertyValue("--secondary").trim()
    ];

    const ratio = window.devicePixelRatio || 1;
    const width = window.innerWidth;
    const height = window.innerHeight;

    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    const pieces = Array.from({ length: 100 }, () => ({
      x: Math.random() * width,
      y: -20 - Math.random() * height * 0.5,
      w: 5 + Math.random() * 7,
      h: 3 + Math.random() * 4,
      vx: (Math.random() - 0.5) * 4,
      vy: 4 + Math.random() * 5,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.22,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    const currentSession = session;
    const duration = 2500;
    const fadeDuration = 1000;

    let startTime = null;
    let previousTime = null;

    function draw(time) {
      ctx.clearRect(0, 0, width, height);

      if (session !== currentSession) return;

      if (startTime === null) {
        startTime = time;
        previousTime = time;
      }

      const elapsed = time - startTime;

      const step = Math.min(
        (time - previousTime) / (1000 / 60),
        3
      );

      previousTime = time;

      if (elapsed >= duration) return;

      const opacity = Math.min(
        1,
        (duration - elapsed) / fadeDuration
      );

      for (const piece of pieces) {
        piece.x += piece.vx * step;
        piece.y += piece.vy * step;
        piece.angle += piece.spin * step;

        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.translate(piece.x, piece.y);
        ctx.rotate(piece.angle);
        ctx.fillStyle = piece.color;

        ctx.fillRect(
          -piece.w / 2,
          -piece.h / 2,
          piece.w,
          piece.h
        );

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

      stats.maxStreak = Math.max(
        stats.maxStreak,
        stats.streak
      );

      stats.dist[number - 1]++;
    } else {
      stats.streak = 0;
    }

    localStorage.setItem(
      "wdl_stats",
      JSON.stringify(stats)
    );
  }

  function openSettings() {
    resetOnClose = false;

    $("settings-panel").classList.add("open");
    $("panel-backdrop").classList.add("visible");

    $("btn-close-settings").focus();
  }

  function closeSettings() {
    const wasOpen =
      $("settings-panel").classList.contains("open");

    if (editing) {
      closeEditor({ restoreFocus: false });
    }

    $("settings-panel").classList.remove("open");
    $("panel-backdrop").classList.remove("visible");

    if (resetOnClose) {
      resetOnClose = false;
      resetSession();
    }

    if (wasOpen) {
      $("btn-settings").focus();
    }
  }

  function setupFavicon() {
    const icon = $("favicon");

    const svg = `
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="64"
        height="64"
        viewBox="0 0 64 64"
      >
        <circle cx="32" cy="32" r="31" fill="#086"/>

        <text
          x="32"
          y="34"
          fill="#fff"
          font-family="Outfit, sans-serif"
          font-size="38"
          font-weight="700"
          text-anchor="middle"
          dominant-baseline="central"
        >W</text>
      </svg>
    `;

    icon.href =
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  function bindEvents() {
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        if (editing) {
          event.preventDefault();
          closeEditor();
        } else {
          closeSettings();
        }

        return;
      }

      if (document.querySelector(".slide-panel.open")) {
        return;
      }

      const active = document.activeElement;

      if (
        active === $("first-guess-input") ||
        active === $("mobile-guess-input") ||
        active?.matches(
          "button, input, textarea, select, [contenteditable]"
        )
      ) {
        return;
      }

      if (
        event.key === "Enter" ||
        event.key === "Backspace" ||
        /^[a-zA-Z]$/.test(event.key)
      ) {
        event.preventDefault();
        handleKey(event.key);
      }
    });

    $("mode-play-btn").addEventListener(
      "click",
      event => {
        setMode("play");

        if (event.detail > 0) {
          event.currentTarget.blur();
        }
      }
    );

    $("mode-solve-btn").addEventListener(
      "click",
      event => {
        setMode("solve");

        if (event.detail > 0) {
          event.currentTarget.blur();
        }
      }
    );

    $("restart-btn").addEventListener(
      "click",
      event => {
        event.stopPropagation();
        event.currentTarget.blur();

        const autoApply =
          settings.useFirstGuess &&
          wordSet.has(firstGuess);

        resetSession({
          submitFirst: autoApply
        });
      }
    );

    $("best-prev").addEventListener("click", () => {
      if (suggestionPage > 0) {
        suggestionPage--;
        renderSuggestions();
      }
    });

    $("best-next").addEventListener("click", () => {
      if (
        (suggestionPage + 1) * PAGE_SIZE <
        suggestions.length
      ) {
        suggestionPage++;
        renderSuggestions();
      }
    });

    $("btn-settings").addEventListener(
      "click",
      openSettings
    );

    $("btn-close-settings").addEventListener(
      "click",
      closeSettings
    );

    $("panel-backdrop").addEventListener(
      "click",
      closeSettings
    );

    for (
      const button of document.querySelectorAll(".length-btn")
    ) {
      button.addEventListener("click", () => {
        const nextLength = Number(
          button.dataset.length
        );

        if (!VALID_LENGTHS.includes(nextLength)) return;

        if (nextLength === length && words.length) return;

        resetOnClose = false;
        loadLength(nextLength);
      });
    }

    for (const name of ["system", "light", "dark"]) {
      $(`theme-${name}`).addEventListener("click", () => {
        settings.darkMode = name;
        saveSettings();
        applySettings();
      });
    }

    $("toggle-first-guess").addEventListener(
      "change",
      event => {
        settings.useFirstGuess = event.target.checked;
        saveSettings();
        resetOnClose = true;
      }
    );

    $("fg-change-btn").addEventListener(
      "click",
      openEditor
    );

    $("fg-cancel-btn").addEventListener(
      "click",
      () => closeEditor()
    );

    $("fg-apply-btn").addEventListener(
      "click",
      event => {
        event.preventDefault();
        applyFirstGuess();
      }
    );

    $("fg-reset-btn").addEventListener(
      "click",
      event => {
        event.preventDefault();

        if (defaultGuess) {
          saveFirstGuess(defaultGuess);
        }
      }
    );

    $("first-guess-input").addEventListener(
      "input",
      validateFirstGuess
    );

    $("first-guess-input").addEventListener(
      "keydown",
      event => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          applyFirstGuess();
        }
      }
    );

    const mobile = $("mobile-guess-input");

    mobile.addEventListener("input", () => {
      if (gameOver || row >= ROWS) {
        mobile.value = guess;
        return;
      }

      guess = mobile.value
        .toUpperCase()
        .replace(/[^A-Z]/g, "")
        .slice(0, length);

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
      if (!document.querySelector(".slide-panel.open")) {
        mobile.focus();
      }
    });

    const colorScheme = matchMedia(
      "(prefers-color-scheme: dark)"
    );

    colorScheme.addEventListener("change", () => {
      if (settings.darkMode === "system") {
        applySettings();
      }
    });

    window.addEventListener("unload", () => {
      if (solverWorker) {
        solverWorker.terminate();
      }

      if (solverWorkerURL) {
        URL.revokeObjectURL(solverWorkerURL);
      }
    });
  }
})();