/* ==========================================================================
   BDI302c EXAM & STUDY ENGINE
   Zero dependencies · Offline-ready · Persistent progress · Full keyboard UX
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEYS = {
    theme: "bdi302c_v1_theme",
    saved: "bdi302c_v2_saved",
    mastered: "bdi302c_v2_mastered",
    mistakes: "bdi302c_v2_mistakes",
    setBest: "bdi302c_v2_set_best",
    history: "bdi302c_v2_history",
    activeExam: "bdi302c_v2_active_exam",
  };

  const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      /* ignore quota errors */
    }
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  function formatHumanDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m === 0) return `${rem} giây`;
    return `${m}p ${String(rem).padStart(2, "0")}s`;
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function arraysEqualAsSet(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    const setB = new Set(b);
    return a.every((x) => setB.has(x));
  }

  const state = {
    data: null,
    qMap: new Map(),
    setMap: new Map(),

    currentView: "sets",
    setGroup: "sequential", // 'sequential' | 'balanced'

    customConfig: {
      count: 75,
      timeMinutes: 75,
    },

    // Persistent user records
    savedIds: new Set(readStore(STORAGE_KEYS.saved, [])),
    masteredMap: readStore(STORAGE_KEYS.mastered, {}),
    mistakesMap: readStore(STORAGE_KEYS.mistakes, {}),
    setBestMap: readStore(STORAGE_KEYS.setBest, {}),
    history: readStore(STORAGE_KEYS.history, []),

    // Active Exam Session
    exam: null,
    timerHandle: null,
    paletteFilter: "all",

    // Exam Result View
    currentResult: null,
    resultFilter: "all",

    // Study View
    studyMode: "interactive", // 'interactive' | 'reader' | 'flashcard'
    studyFilteredIds: [],
    studyPage: 1,
    studyPageSize: 25,
    flashcardIndex: 0,
    studyDraft: {}, // { [qid]: { selected: ['A'], checked: bool } }

    // Notebook View
    notebookTab: "mistakes", // 'mistakes' | 'saved'
  };

  /* ========================================================================
     INITIALIZATION & THEME
     ======================================================================== */
  async function init() {
    initTheme();

    if (window.BDI302C_DATA) {
      hydrateData(window.BDI302C_DATA);
    } else {
      const resp = await fetch("questions.json");
      const json = await resp.json();
      hydrateData(json);
    }

    // Restore unfinished exam metadata if present
    const savedExam = readStore(STORAGE_KEYS.activeExam, null);
    if (savedExam && savedExam.items && savedExam.items.length > 0 && !savedExam.submitted) {
      state.exam = savedExam;
    }

    bindKeyboardShortcuts();
    populateStaticControls();
    refreshGlobalBadges();
    renderHub();
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = saved || (prefersDark ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme") || "light";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(STORAGE_KEYS.theme, next);
  }

  function hydrateData(data) {
    state.data = data;
    state.qMap.clear();
    data.questions.forEach((q) => state.qMap.set(q.id, q));

    state.setMap.clear();
    const setsList = Array.isArray(data.examSets) ? data.examSets : [...(data.examSets.balanced || [])];
    setsList.forEach((s) => state.setMap.set(s.id, s));
  }

  function populateStaticControls() {
    const { course, sections } = state.data;
    const deckLink = document.getElementById("link-source-deck");
    const theoryLink = document.getElementById("link-theory-doc");
    if (deckLink) deckLink.href = course.sourceDeckUrl;
    if (theoryLink) theoryLink.href = course.theoryDocUrl;

    // Populate Study Section Filter
    const secSelect = document.getElementById("study-section-filter");
    if (secSelect) {
      sections.forEach((sec) => {
        const opt = document.createElement("option");
        opt.value = sec.id;
        opt.textContent = `${sec.label} (${sec.count})`;
        secSelect.appendChild(opt);
      });
    }

    // Populate Hub Topics Quick Jump
    const hubTopics = document.getElementById("hub-topics-list");
    if (hubTopics) {
      hubTopics.innerHTML = sections
        .map(
          (sec) => `
          <button type="button" class="topic-jump-btn" onclick="app.openStudyWithFilter({ section: '${sec.id}' })">
            <span>${escapeHtml(sec.label)}</span>
            <span class="topic-jump-count">${sec.count} câu</span>
          </button>
        `
        )
        .join("");
    }
  }

  function persistUserCollections() {
    writeStore(STORAGE_KEYS.saved, Array.from(state.savedIds));
    writeStore(STORAGE_KEYS.mastered, state.masteredMap);
    writeStore(STORAGE_KEYS.mistakes, state.mistakesMap);
    writeStore(STORAGE_KEYS.setBest, state.setBestMap);
    writeStore(STORAGE_KEYS.history, state.history);
    refreshGlobalBadges();
  }

  function refreshGlobalBadges() {
    if (!state.data) return;
    const total = state.data.course.verbatimQuestions || state.data.course.totalQuestions;
    const masteredCount = Object.keys(state.masteredMap).length;
    const pct = Math.min(100, Math.round((masteredCount / total) * 100));

    const headerMastery = document.getElementById("header-mastery-text");
    if (headerMastery) headerMastery.textContent = `${masteredCount} / ${total} đã nắm`;

    const metricMastered = document.getElementById("metric-mastered");
    const metricBar = document.getElementById("metric-mastered-bar");
    if (metricMastered) metricMastered.textContent = `${pct}%`;
    if (metricBar) metricBar.style.width = `${pct}%`;

    const avgEl = document.getElementById("metric-avg-score");
    const subEl = document.getElementById("metric-attempts-sub");
    if (avgEl && subEl) {
      if (state.history.length === 0) {
        avgEl.textContent = "—";
        subEl.textContent = "Chưa có lượt nộp bài";
      } else {
        const sum = state.history.reduce((acc, h) => acc + h.score10, 0);
        const avg = (sum / state.history.length).toFixed(2);
        avgEl.textContent = `${avg}`;
        subEl.textContent = `Qua ${state.history.length} lượt thi đã nộp`;
      }
    }

    const mistakeIds = Object.keys(state.mistakesMap).filter((k) => state.mistakesMap[k] > 0);
    const nbBadge = document.getElementById("nav-notebook-count");
    if (nbBadge) {
      const count = mistakeIds.length;
      nbBadge.hidden = count === 0;
      nbBadge.textContent = String(count);
    }
  }

  /* ========================================================================
     VIEW NAVIGATION
     ======================================================================== */
  function setExamViewportLock(locked) {
    document.documentElement.classList.toggle("is-exam-locked", locked);
    document.body.classList.toggle("is-exam-mode", locked);
  }

  function navigate(view) {
    if (state.currentView === "exam" && view !== "exam" && view !== "result") {
      pauseExamTimer();
      saveActiveExam();
    }

    setExamViewportLock(view === "exam");
    state.currentView = view;
    document.querySelectorAll(".view-section").forEach((el) => {
      el.classList.toggle("active", el.id === `view-${view}`);
    });

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });

    window.scrollTo({ top: 0, behavior: "instant" });

    if (view === "sets") renderHub();
    else if (view === "study") {
      if (state.studyFilteredIds.length === 0) applyStudyFilters();
      else renderStudyContent();
    } else if (view === "notebook") renderNotebook();
    else if (view === "history") renderHistory();
  }

  /* ========================================================================
     VIEW 1: EXAM HUB & 75-QUESTION SETS
     ======================================================================== */
  function switchSetGroup(group) {
    state.setGroup = group;
    document.querySelectorAll("[data-setgroup]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setgroup === group);
    });
    const desc = document.getElementById("sets-mode-desc");
    if (desc) {
      desc.textContent =
        group === "sequential"
          ? "Chia tuần tự từ Câu 1 đến Câu 500 thành 7 đề (mỗi đề đúng 75 câu). Làm trọn 7 đề phủ kín 100% file gốc."
          : "Đã lọc 75 câu trùng slide và phân bổ đều 9 chuyên đề vào 6 đề (mỗi đề đúng 75 câu) sát cấu trúc thi EOS.";
    }
    renderSetsGrid();
  }

  function renderHub() {
    refreshGlobalBadges();
    renderResumeBanner();
    renderSetsGrid();
  }

  function renderResumeBanner() {
    const banner = document.getElementById("resume-exam-banner");
    if (!banner) return;
    const ex = state.exam;
    if (!ex || ex.submitted) {
      banner.hidden = true;
      return;
    }

    const answered = Object.values(ex.answers).filter((a) => a && a.length > 0).length;
    const total = ex.items.length;
    const timeLabel =
      ex.durationSec > 0 ? `Còn lại ${formatDuration(ex.remainingSec)}` : `Đã làm ${formatDuration(ex.elapsedSec || 0)}`;

    banner.hidden = false;
    banner.innerHTML = `
      <div class="resume-strip-info">
        <span class="resume-indicator"></span>
        <div>
          <div style="font-weight:700; font-size:0.9rem;">Đang có bài thi làm dở: ${escapeHtml(ex.title)}</div>
          <div style="font-size:0.8rem; color:var(--text-secondary);">
            Tiến độ: <strong class="mono">${answered}/${total}</strong> câu đã chọn · <span class="mono">${timeLabel}</span>
          </div>
        </div>
      </div>
      <div style="display:flex; gap:0.5rem;">
        <button type="button" class="btn btn-primary btn-sm" onclick="app.resumeActiveExam()">Tiếp tục làm bài</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick="app.discardActiveExam()">Huỷ bài này</button>
      </div>
    `;
  }

  function renderSetsGrid() {
    const grid = document.getElementById("exam-sets-grid");
    if (!grid || !state.data) return;

    const sets = Array.isArray(state.data.examSets) ? state.data.examSets : [];
    grid.innerHTML = sets
      .map((s) => {
        const qList = s.questionIds.map((id) => state.qMap.get(id)).filter(Boolean);
        const total = qList.length;
        const multiCount = qList.filter((q) => q.isMulti).length;
        const numCount = qList.filter((q) => q.sectionId === "numerical").length;
        const negCount = qList.filter((q) => q.sectionId === "negative").length;
        const masteredInSet = qList.filter((q) => state.masteredMap[q.id]).length;
        const masteredPct = Math.round((masteredInSet / total) * 100);

        const best = state.setBestMap[s.id];
        const scoreHtml = best
          ? `<span class="set-score-pill">Cao nhất: ${best.score10.toFixed(2)}/10 (${best.correct}/${best.total})</span>`
          : `<span class="set-score-pill unattempted">75 phút · Chưa thi</span>`;

        return `
          <div class="set-card">
            <div>
              <div class="set-card-top">
                <span class="set-code-badge">${escapeHtml(s.code)}</span>
                ${scoreHtml}
              </div>
              <h3 class="set-title">${escapeHtml(s.title)}</h3>
              <p class="set-subtitle">${escapeHtml(s.subtitle)}</p>
              <div class="set-tags">
                <span class="mini-tag mono">${total} câu</span>
                <span class="mini-tag">${multiCount} nhiều đáp án</span>
                <span class="mini-tag">${numCount} số liệu/code</span>
                <span class="mini-tag">${negCount} phủ định</span>
              </div>
              <div class="set-progress-wrap">
                <div class="set-progress-meta">
                  <span>Độ phủ kiến thức đề này</span>
                  <span class="mono">${masteredInSet}/${total} (${masteredPct}%)</span>
                </div>
                <div class="set-progress-track">
                  <div class="set-progress-fill" style="width:${masteredPct}%"></div>
                </div>
              </div>
            </div>

            <div class="set-actions">
              <button type="button" class="btn btn-primary btn-sm" onclick="app.startFixedSetExam('${s.id}')">
                Vào thi (75 câu)
              </button>
              <button type="button" class="btn btn-secondary btn-sm" onclick="app.openStudyWithFilter({ set: '${s.id}' })">
                Ôn tập đề này
              </button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function selectPill(kind, val) {
    if (kind === "count") {
      state.customConfig.count = val;
      document.querySelectorAll("#custom-count-pills .pill-choice").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.val) === val);
      });
    } else if (kind === "time") {
      state.customConfig.timeMinutes = val;
      document.querySelectorAll("#custom-time-pills .pill-choice").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.val) === val);
      });
    }
  }

  /* ========================================================================
     LAUNCHING EXAMS
     ======================================================================== */
  function startFixedSetExam(setId) {
    const s = state.setMap.get(setId);
    if (!s) return;
    confirmOverwriteActiveExam(() => {
      launchExamSession({
        setId: s.id,
        title: `${s.title} (${s.code})`,
        questionIds: s.questionIds.slice(),
        durationMinutes: 75,
        shuffleQuestions: false,
        shuffleChoices: false,
        instantFeedback: false,
      });
    });
  }

  function startSet7TailOnly() {
    const s = state.setMap.get("seq-7");
    if (!s || !s.coreIds) return;
    confirmOverwriteActiveExam(() => {
      launchExamSession({
        setId: "seq-7-tail",
        title: "Đề Thi Số 7 (50 câu cuối: Câu 451–500)",
        questionIds: s.coreIds.slice(),
        durationMinutes: 50,
        shuffleQuestions: false,
        shuffleChoices: false,
        instantFeedback: false,
      });
    });
  }

  function buildProportionalSample(pool, desiredCount) {
    if (pool.length <= desiredCount) return shuffleArray(pool);
    const byCat = {};
    pool.forEach((q) => {
      const k = q.isMulti ? "multi_select" : q.sectionId;
      (byCat[k] = byCat[k] || []).push(q);
    });
    Object.keys(byCat).forEach((k) => {
      byCat[k] = shuffleArray(byCat[k]);
    });
    const total = pool.length;
    const picked = [];
    const cats = Object.keys(byCat);
    const quotas = {};
    cats.forEach((c) => {
      quotas[c] = Math.floor((byCat[c].length * desiredCount) / total);
    });
    let rem = desiredCount - Object.values(quotas).reduce((a, b) => a + b, 0);
    cats
      .slice()
      .sort((a, b) => (byCat[b].length * desiredCount) / total - quotas[b] - ((byCat[a].length * desiredCount) / total - quotas[a]))
      .forEach((c) => {
        if (rem > 0 && quotas[c] < byCat[c].length) {
          quotas[c]++;
          rem--;
        }
      });
    cats.forEach((c) => {
      picked.push(...byCat[c].slice(0, quotas[c]));
    });
    return shuffleArray(picked);
  }

  function startCustomExam() {
    const poolType = document.getElementById("custom-pool-select").value;
    const shuffleQuestions = document.getElementById("opt-shuffle-questions").checked;
    const shuffleChoices = document.getElementById("opt-shuffle-choices").checked;
    const skipTopicOnly = document.getElementById("opt-skip-topic-only").checked;
    const instantFeedback = document.getElementById("opt-instant-feedback").checked;

    let candidates = state.data.questions.slice();
    if (skipTopicOnly) {
      candidates = candidates.filter((q) => q.format !== "topic_key");
    }

    const desiredCount = Math.min(state.customConfig.count, candidates.length);
    let selectedQuestions = [];

    if (poolType === "balanced") {
      selectedQuestions = buildProportionalSample(candidates, desiredCount);
    } else if (poolType === "highfreq") {
      const hf = candidates.filter((q) => (q.frequency || 1) > 1);
      selectedQuestions = shuffleArray(hf).slice(0, Math.min(state.customConfig.count, hf.length));
    } else if (poolType === "multi") {
      const mp = candidates.filter((q) => q.isMulti);
      selectedQuestions = shuffleArray(mp).slice(0, Math.min(state.customConfig.count, mp.length));
    } else if (poolType === "mistakes") {
      const mk = candidates.filter((q) => (state.mistakesMap[q.id] || 0) > 0);
      if (mk.length === 0) {
        showNoticeModal("Chưa có câu làm sai", "Bạn chưa có câu hỏi nào làm sai trong sổ tay. Hãy thử làm một bộ đề 75 câu trước!");
        return;
      }
      selectedQuestions = shuffleArray(mk).slice(0, Math.min(state.customConfig.count, mk.length));
    } else if (poolType === "unmastered") {
      const unmastered = candidates.filter((q) => !state.masteredMap[q.id]);
      const rest = candidates.filter((q) => state.masteredMap[q.id]);
      selectedQuestions = [...shuffleArray(unmastered), ...shuffleArray(rest)].slice(0, desiredCount);
    } else {
      selectedQuestions = shuffleArray(candidates).slice(0, desiredCount);
    }

    let pickedIds = selectedQuestions.map((q) => q.id);
    if (!shuffleQuestions) {
      pickedIds.sort((a, b) => a - b);
    }

    const poolLabels = {
      balanced: "Đề Cân Bằng 9 Chuyên Đề",
      unique: "Đề Ngẫu Nhiên Đã Lọc Trùng",
      highfreq: "Đề Câu Tần Suất Cao Trong Slide",
      unmastered: "Đề Ưu Tiên Câu Chưa Thuộc",
      multi: "Đề Chuyên Luyện Nhiều Đáp Án",
      mistakes: "Đề Khắc Phục Câu Hay Sai",
    };

    confirmOverwriteActiveExam(() => {
      launchExamSession({
        setId: null,
        title: `${poolLabels[poolType] || "Đề Thi Thử"} (${pickedIds.length} câu)`,
        questionIds: pickedIds,
        durationMinutes: state.customConfig.timeMinutes,
        shuffleQuestions,
        shuffleChoices,
        instantFeedback,
      });
    });
  }

  function confirmOverwriteActiveExam(onProceed) {
    if (state.exam && !state.exam.submitted) {
      const answered = Object.values(state.exam.answers).filter((a) => a && a.length > 0).length;
      if (answered > 0) {
        openModal({
          title: "Bắt đầu đề thi mới?",
          body: `<p>Bạn đang có bài <strong>${escapeHtml(state.exam.title)}</strong> đã làm <strong>${answered}/${state.exam.items.length}</strong> câu. Bắt đầu đề mới sẽ thay thế bài đang làm dở này.</p>`,
          footer: `
            <button type="button" class="btn btn-secondary btn-sm" onclick="app.closeModal()">Giữ bài cũ</button>
            <button type="button" class="btn btn-primary btn-sm" id="modal-confirm-overwrite">Bắt đầu đề mới</button>
          `,
        });
        document.getElementById("modal-confirm-overwrite").onclick = () => {
          closeModal();
          onProceed();
        };
        return;
      }
    }
    onProceed();
  }

  function launchExamSession({ setId, title, questionIds, durationMinutes, shuffleChoices, instantFeedback }) {
    pauseExamTimer();

    const items = questionIds.map((qid) => {
      const q = state.qMap.get(qid);
      const rawKeys = q.options.map((o) => o.key);
      const optionOrder = shuffleChoices ? shuffleArray(rawKeys) : rawKeys;
      return { qid, optionOrder };
    });

    const durationSec = durationMinutes > 0 ? durationMinutes * 60 : 0;

    state.exam = {
      id: "ex_" + Date.now(),
      setId: setId || null,
      title,
      startedAt: new Date().toISOString(),
      durationSec,
      remainingSec: durationSec,
      elapsedSec: 0,
      instantFeedback: Boolean(instantFeedback),
      shuffleChoices: Boolean(shuffleChoices),
      items,
      currentIndex: 0,
      answers: {}, // { [index]: ['A', ...] } (stores true option keys)
      checkedMap: {}, // { [index]: true } used when instantFeedback=true
      flagged: {}, // { [index]: true }
      submitted: false,
    };

    state.paletteFilter = "all";
    saveActiveExam();
    enterExamView();
  }

  function resumeActiveExam() {
    if (!state.exam || state.exam.submitted) return;
    enterExamView();
  }

  function discardActiveExam() {
    pauseExamTimer();
    state.exam = null;
    localStorage.removeItem(STORAGE_KEYS.activeExam);
    renderResumeBanner();
  }

  function saveActiveExam() {
    if (state.exam && !state.exam.submitted) {
      writeStore(STORAGE_KEYS.activeExam, state.exam);
    } else {
      localStorage.removeItem(STORAGE_KEYS.activeExam);
    }
  }

  /* ========================================================================
     VIEW 2: ACTIVE EXAM EXECUTION
     ======================================================================== */
  function enterExamView() {
    setExamViewportLock(true);
    state.currentView = "exam";
    document.querySelectorAll(".view-section").forEach((el) => {
      el.classList.toggle("active", el.id === "view-exam");
    });
    document.querySelectorAll(".nav-tab").forEach((btn) => btn.classList.remove("active"));

    renderExamHeader();
    renderExamQuestion();
    renderExamPalette();
    startExamTimer();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function startExamTimer() {
    pauseExamTimer();
    updateTimerUI();
    state.timerHandle = setInterval(() => {
      if (!state.exam || state.exam.submitted) {
        pauseExamTimer();
        return;
      }
      state.exam.elapsedSec = (state.exam.elapsedSec || 0) + 1;
      if (state.exam.durationSec > 0) {
        state.exam.remainingSec = Math.max(0, state.exam.remainingSec - 1);
        updateTimerUI();
        if (state.exam.elapsedSec % 5 === 0) saveActiveExam();
        if (state.exam.remainingSec <= 0) {
          pauseExamTimer();
          finalizeExamSubmission(true);
        }
      } else {
        updateTimerUI();
        if (state.exam.elapsedSec % 5 === 0) saveActiveExam();
      }
    }, 1000);
  }

  function pauseExamTimer() {
    if (state.timerHandle) {
      clearInterval(state.timerHandle);
      state.timerHandle = null;
    }
  }

  function updateTimerUI() {
    const box = document.getElementById("exam-timer-box");
    const txt = document.getElementById("exam-timer-text");
    if (!box || !txt || !state.exam) return;

    box.classList.remove("warn", "danger");
    if (state.exam.durationSec > 0) {
      const rem = state.exam.remainingSec;
      txt.textContent = formatDuration(rem);
      if (rem <= 120) box.classList.add("danger");
      else if (rem <= 600) box.classList.add("warn");
    } else {
      txt.textContent = formatDuration(state.exam.elapsedSec || 0);
    }
  }

  function exitExamWithSave() {
    pauseExamTimer();
    saveActiveExam();
    navigate("sets");
  }

  function renderExamHeader() {
    const ex = state.exam;
    if (!ex) return;
    const total = ex.items.length;
    const answered = Object.values(ex.answers).filter((a) => a && a.length > 0).length;
    const pct = total > 0 ? Math.round((answered / total) * 100) : 0;

    document.getElementById("exam-header-title").textContent = ex.title;
    document.getElementById("exam-header-progress").textContent = `Đã làm ${answered} / ${total}`;
    document.getElementById("palette-answered-stat").textContent = `${answered}/${total}`;
    document.getElementById("exam-thin-bar").style.width = `${pct}%`;
  }

  function formatSlideBadgeText(q) {
    if (q.slides && q.slides.length > 1) {
      return `Slides ${q.slides.join(", ")}`;
    }
    return `Slide ${q.slide}`;
  }

  function renderMultiBadgeHtml(q, selectedCount, staticOnly) {
    if (!q.isMulti) return "";
    const req = q.answer.length;
    if (staticOnly) {
      return `<span class="q-multi-badge">Chọn ${req} đáp án</span>`;
    }
    const sel = selectedCount || 0;
    if (sel === 0) {
      return `<span class="q-multi-badge">Chọn ${req} đáp án (0/${req})</span>`;
    }
    if (sel < req) {
      return `<span class="q-multi-badge is-incomplete">Chọn ${req} đáp án · Đã chọn ${sel}/${req} (thiếu ${req - sel})</span>`;
    }
    if (sel === req) {
      return `<span class="q-multi-badge is-ready">Chọn ${req} đáp án · Đã đủ ${req}/${req}</span>`;
    }
    return `<span class="q-multi-badge is-over">Chọn ${req} đáp án · Đang chọn ${sel}/${req} (thừa ${sel - req})</span>`;
  }

  function renderQuestionPromptHtml(q) {
    const parts = [];
    if (q.context) {
      let ctxBody = "";
      if (q.context.code) {
        ctxBody = `<pre class="q-code-block" translate="no" style="margin-top:0.35rem;"><code>${escapeHtml(q.context.code)}</code></pre>`;
      } else if (q.context.table) {
        ctxBody = renderTableBlock(q.context.table);
      } else if (q.context.text) {
        ctxBody = `<div>${escapeHtml(q.context.text)}</div>`;
      }
      parts.push(`
        <div class="q-context-box">
          <div class="q-context-label">${escapeHtml(q.context.label)}</div>
          ${ctxBody}
        </div>
      `);
    }

    q.blocks.forEach((b) => {
      if (b.type === "code") {
        parts.push(`<pre class="q-code-block" translate="no"><code>${escapeHtml(b.content)}</code></pre>`);
      } else if (b.type === "table") {
        parts.push(renderTableBlock(b));
      } else {
        parts.push(`<div class="q-prompt-text">${escapeHtml(b.content)}</div>`);
      }
    });

    if (q.isMulti) {
      parts.push(
        `<div class="q-multi-hint">Yêu cầu: Chọn đúng <strong>${q.answer.length} đáp án</strong> cho câu hỏi này.</div>`
      );
    }

    return parts.join("");
  }

  function renderTableBlock(tbl) {
    const ths = tbl.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
    const trs = tbl.rows
      .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
      .join("");
    return `
      <div class="q-table-wrap">
        <table class="q-data-table">
          <thead><tr>${ths}</tr></thead>
          <tbody>${trs}</tbody>
        </table>
      </div>
    `;
  }

  function renderExamQuestion() {
    const ex = state.exam;
    if (!ex) return;
    const idx = ex.currentIndex;
    const item = ex.items[idx];
    const q = state.qMap.get(item.qid);
    const selected = ex.answers[idx] || [];
    const isChecked = ex.instantFeedback && ex.checkedMap[idx];

    // Badges
    const badgesEl = document.getElementById("exam-q-badges");
    badgesEl.innerHTML = `
      <span class="q-num-badge">Câu ${String(idx + 1).padStart(2, "0")} / ${ex.items.length}</span>
      <span class="q-meta-badge" translate="no">#${q.id} · ${formatSlideBadgeText(q)}</span>
      <span class="q-meta-badge">${escapeHtml(q.sectionLabel)}</span>
      ${renderMultiBadgeHtml(q, selected.length, isChecked)}
    `;

    // Flag & Star tools
    const flagBtn = document.getElementById("exam-btn-flag");
    const isFlagged = Boolean(ex.flagged[idx]);
    flagBtn.classList.toggle("active-flag", isFlagged);
    flagBtn.querySelector("span").textContent = isFlagged ? "Đã cắm cờ" : "Đặt cờ";

    const starBtn = document.getElementById("exam-btn-star");
    const isStarred = state.savedIds.has(q.id);
    starBtn.classList.toggle("active-star", isStarred);
    starBtn.querySelector("span").textContent = isStarred ? "Đã lưu" : "Lưu câu";

    const slideLink = document.getElementById("exam-link-slide");
    slideLink.href = state.data.course.sourceDeckUrl;
    document.getElementById("exam-slide-label").textContent = `Slide ${q.slide}`;

    // Prompt body
    document.getElementById("exam-q-body").innerHTML = renderQuestionPromptHtml(q);
    const qScroll = document.getElementById("exam-q-scroll");
    if (qScroll) qScroll.scrollTop = 0;

    // Options
    const optMap = new Map(q.options.map((o) => [o.key, o.text]));
    const optsContainer = document.getElementById("exam-q-options");
    optsContainer.innerHTML = item.optionOrder
      .map((trueKey, displayIdx) => {
        const displayLetter = ex.shuffleChoices ? LETTERS[displayIdx] : trueKey;
        const optText = optMap.get(trueKey) || "";
        const picked = selected.includes(trueKey);
        const isAns = q.answer.includes(trueKey);

        let cls = "opt-row";
        let tagHtml = "";

        if (isChecked) {
          cls += " opt-static";
          if (picked && isAns) {
            cls += " is-correct";
            tagHtml = `<span class="opt-status-tag" style="color:var(--correct)">ĐÚNG</span>`;
          } else if (picked && !isAns) {
            cls += " is-wrong";
            tagHtml = `<span class="opt-status-tag" style="color:var(--wrong)">CHỌN SAI</span>`;
          } else if (!picked && isAns) {
            cls += " is-missed";
            tagHtml = `<span class="opt-status-tag" style="color:var(--correct)">ĐÁP ÁN ĐÚNG</span>`;
          }
        } else if (picked) {
          cls += " is-selected";
        }

        const shapeCls = q.isMulti ? "is-multi" : "is-single";
        return `
          <button type="button" class="${cls}" onclick="app.selectExamOption('${trueKey}')">
            <span class="opt-indicator ${shapeCls}" translate="no">${displayLetter}</span>
            <span class="opt-text">${escapeHtml(optText)}</span>
            ${tagHtml}
          </button>
        `;
      })
      .join("");

    // Instant feedback block (only when opt-instant-feedback is checked)
    const fbEl = document.getElementById("exam-instant-feedback");
    if (!ex.instantFeedback) {
      fbEl.hidden = true;
      fbEl.innerHTML = "";
    } else if (!isChecked) {
      if (q.isMulti) {
        fbEl.hidden = false;
        fbEl.innerHTML = `
          <div class="study-check-bar">
            <span style="font-size:0.8rem; color:var(--text-secondary);">Cần chọn đúng <strong>${q.answer.length} đáp án</strong> rồi bấm Kiểm tra:</span>
            <button type="button" class="btn btn-accent btn-sm" onclick="app.checkInstantExamQuestion()" ${selected.length === 0 ? "disabled" : ""}>
              Kiểm tra đáp án (${selected.length}/${q.answer.length})
            </button>
          </div>
        `;
      } else {
        fbEl.hidden = true;
        fbEl.innerHTML = "";
      }
    } else {
      const ok = arraysEqualAsSet(selected, q.answer);
      fbEl.hidden = false;
      fbEl.innerHTML = renderFeedbackNotesHtml(q, ok);
    }

    // Prev / Next buttons
    document.getElementById("exam-prev-btn").disabled = idx === 0;
    const nextBtn = document.getElementById("exam-next-btn");
    if (idx === ex.items.length - 1) {
      nextBtn.innerHTML = `<span>Nộp bài thi</span>`;
      nextBtn.onclick = () => requestSubmitExam();
    } else {
      nextBtn.innerHTML = `
        <span>Câu tiếp theo</span>
        <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
      `;
      nextBtn.onclick = () => stepExamQuestion(1);
    }
  }

  function selectExamOption(trueKey) {
    const ex = state.exam;
    if (!ex || ex.submitted) return;
    const idx = ex.currentIndex;
    if (ex.instantFeedback && ex.checkedMap[idx]) return;

    const q = state.qMap.get(ex.items[idx].qid);
    const cur = (ex.answers[idx] || []).slice();

    if (q.isMulti) {
      const pos = cur.indexOf(trueKey);
      if (pos >= 0) cur.splice(pos, 1);
      else cur.push(trueKey);
      cur.sort();
      ex.answers[idx] = cur;
    } else {
      if (cur.length === 1 && cur[0] === trueKey && !ex.instantFeedback) {
        ex.answers[idx] = [];
      } else {
        ex.answers[idx] = [trueKey];
      }
      if (ex.instantFeedback && ex.answers[idx].length === 1) {
        ex.checkedMap[idx] = true;
        recordQuestionAttempt(q, ex.answers[idx]);
      }
    }

    saveActiveExam();
    renderExamHeader();
    renderExamQuestion();
    renderExamPalette();
  }

  function checkInstantExamQuestion() {
    const ex = state.exam;
    if (!ex || !ex.instantFeedback) return;
    const idx = ex.currentIndex;
    const selected = ex.answers[idx] || [];
    if (selected.length === 0) return;
    ex.checkedMap[idx] = true;
    const q = state.qMap.get(ex.items[idx].qid);
    recordQuestionAttempt(q, selected);
    saveActiveExam();
    renderExamQuestion();
  }

  function stepExamQuestion(delta) {
    const ex = state.exam;
    if (!ex) return;
    const next = ex.currentIndex + delta;
    if (next < 0 || next >= ex.items.length) return;
    ex.currentIndex = next;
    saveActiveExam();
    renderExamQuestion();
    renderExamPalette();
  }

  function jumpExamQuestion(idx) {
    const ex = state.exam;
    if (!ex || idx < 0 || idx >= ex.items.length) return;
    ex.currentIndex = idx;
    saveActiveExam();
    renderExamQuestion();
    renderExamPalette();
  }

  function jumpNextUnanswered() {
    const ex = state.exam;
    if (!ex) return;
    const total = ex.items.length;
    for (let offset = 1; offset <= total; offset++) {
      const idx = (ex.currentIndex + offset) % total;
      const ans = ex.answers[idx];
      const q = state.qMap.get(ex.items[idx].qid);
      const incompleteMulti = q && q.isMulti && ans && ans.length > 0 && ans.length !== q.answer.length;
      if (!ans || ans.length === 0 || incompleteMulti) {
        jumpExamQuestion(idx);
        return;
      }
    }
    showNoticeModal("Đã hoàn thành đủ tất cả câu", "Bạn đã chọn đủ số lượng đáp án cho toàn bộ các câu hỏi trong đề này. Có thể kiểm tra lại hoặc bấm Nộp bài.");
  }

  function toggleExamFlag() {
    const ex = state.exam;
    if (!ex) return;
    const idx = ex.currentIndex;
    if (ex.flagged[idx]) delete ex.flagged[idx];
    else ex.flagged[idx] = true;
    saveActiveExam();
    renderExamQuestion();
    renderExamPalette();
  }

  function toggleExamStar() {
    const ex = state.exam;
    if (!ex) return;
    const qid = ex.items[ex.currentIndex].qid;
    toggleBookmark(qid);
    renderExamQuestion();
  }

  function toggleBookmark(qid) {
    if (state.savedIds.has(qid)) state.savedIds.delete(qid);
    else state.savedIds.add(qid);
    persistUserCollections();
  }

  function setPaletteFilter(filter) {
    state.paletteFilter = filter;
    document.querySelectorAll(".p-filter").forEach((b) => {
      b.classList.toggle("active", b.dataset.pfilter === filter);
    });
    renderExamPalette();
  }

  function renderExamPalette() {
    const ex = state.exam;
    const matrix = document.getElementById("exam-palette-matrix");
    if (!ex || !matrix) return;

    matrix.classList.toggle("cols-10", ex.items.length > 80);

    matrix.innerHTML = ex.items
      .map((item, idx) => {
        const q = state.qMap.get(item.qid);
        const selLen = (ex.answers[idx] || []).length;
        const answered = selLen > 0;
        const partial = q && q.isMulti && selLen > 0 && selLen !== q.answer.length;
        const flagged = Boolean(ex.flagged[idx]);
        const current = idx === ex.currentIndex;

        let dimmed = false;
        if (state.paletteFilter === "unanswered" && answered && !partial) dimmed = true;
        if (state.paletteFilter === "flagged" && !flagged) dimmed = true;

        const classes = [
          "p-cell",
          partial ? "is-partial" : answered ? "is-answered" : "",
          flagged ? "is-flagged" : "",
          current ? "is-current" : "",
          dimmed ? "is-dimmed" : "",
        ]
          .filter(Boolean)
          .join(" ");

        const titleAttr =
          q && q.isMulti ? `title="Câu ${idx + 1}: Đã chọn ${selLen}/${q.answer.length} đáp án"` : "";

        return `<button type="button" translate="no" class="${classes}" ${titleAttr} onclick="app.jumpExamQuestion(${idx})">${String(idx + 1).padStart(2, "0")}</button>`;
      })
      .join("");
  }

  /* ========================================================================
     SUBMITTING & GRADING EXAM
     ======================================================================== */
  function requestSubmitExam() {
    const ex = state.exam;
    if (!ex) return;
    const total = ex.items.length;
    const answered = Object.values(ex.answers).filter((a) => a && a.length > 0).length;
    const unanswered = total - answered;
    const flaggedCount = Object.keys(ex.flagged).length;
    const mismatchMultiCount = ex.items.filter((item, idx) => {
      const q = state.qMap.get(item.qid);
      const selLen = (ex.answers[idx] || []).length;
      return q && q.isMulti && selLen > 0 && selLen !== q.answer.length;
    }).length;

    let warningHtml = `<p>Bạn đã trả lời <strong>${answered} / ${total}</strong> câu hỏi.</p>`;
    if (unanswered > 0) {
      warningHtml += `<p style="margin-top:0.5rem; color:var(--wrong); font-weight:600;">Còn ${unanswered} câu chưa chọn đáp án.</p>`;
    }
    if (mismatchMultiCount > 0) {
      warningHtml += `<p style="margin-top:0.35rem; color:var(--warn); font-weight:600;">Có ${mismatchMultiCount} câu nhiều đáp án bạn chọn chưa đủ hoặc thừa số lượng yêu cầu.</p>`;
    }
    if (flaggedCount > 0) {
      warningHtml += `<p style="margin-top:0.35rem; color:var(--warn);">Đang có ${flaggedCount} câu được cắm cờ xem lại.</p>`;
    }

    openModal({
      title: "Xác nhận nộp bài thi",
      body: warningHtml,
      footer: `
        <button type="button" class="btn btn-secondary btn-sm" onclick="app.closeModal()">Làm tiếp</button>
        <button type="button" class="btn btn-primary btn-sm" id="modal-confirm-submit">Nộp bài & Chấm điểm</button>
      `,
    });

    document.getElementById("modal-confirm-submit").onclick = () => {
      closeModal();
      finalizeExamSubmission(false);
    };
  }

  function recordQuestionAttempt(q, selectedKeys) {
    const isCorrect = arraysEqualAsSet(selectedKeys, q.answer);
    if (isCorrect) {
      state.masteredMap[q.id] = true;
    } else if (selectedKeys && selectedKeys.length > 0) {
      state.mistakesMap[q.id] = (state.mistakesMap[q.id] || 0) + 1;
    }
    return isCorrect;
  }

  function finalizeExamSubmission(autoTimeout) {
    pauseExamTimer();
    const ex = state.exam;
    if (!ex) return;
    ex.submitted = true;

    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;

    const reviewItems = ex.items.map((item, idx) => {
      const q = state.qMap.get(item.qid);
      const picked = ex.answers[idx] || [];
      const flagged = Boolean(ex.flagged[idx]);
      let status = "unanswered";

      if (picked.length === 0) {
        unansweredCount++;
      } else if (arraysEqualAsSet(picked, q.answer)) {
        status = "correct";
        correctCount++;
        state.masteredMap[q.id] = true;
      } else {
        status = "wrong";
        wrongCount++;
        state.mistakesMap[q.id] = (state.mistakesMap[q.id] || 0) + 1;
      }

      return {
        index: idx,
        qid: q.id,
        optionOrder: item.optionOrder,
        picked,
        flagged,
        status,
      };
    });

    const total = ex.items.length;
    const score10 = total > 0 ? Number(((correctCount / total) * 10).toFixed(2)) : 0;
    const accuracyPct = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    // Save best score for fixed set
    if (ex.setId && state.setMap.has(ex.setId)) {
      const prev = state.setBestMap[ex.setId];
      if (!prev || correctCount >= prev.correct) {
        state.setBestMap[ex.setId] = {
          score10,
          correct: correctCount,
          total,
          updatedAt: new Date().toISOString(),
        };
      }
    }

    const resultRecord = {
      id: ex.id,
      setId: ex.setId,
      title: ex.title,
      finishedAt: new Date().toISOString(),
      elapsedSec: ex.elapsedSec || 0,
      autoTimeout: Boolean(autoTimeout),
      shuffleChoices: Boolean(ex.shuffleChoices),
      total,
      correctCount,
      wrongCount,
      unansweredCount,
      score10,
      accuracyPct,
      reviewItems,
    };

    state.history.unshift(resultRecord);
    if (state.history.length > 40) state.history.length = 40;

    state.exam = null;
    localStorage.removeItem(STORAGE_KEYS.activeExam);
    persistUserCollections();

    openResultView(resultRecord);
  }

  /* ========================================================================
     VIEW 3: EXAM RESULT & POST-MORTEM REVIEW
     ======================================================================== */
  function openResultView(resultRecord) {
    setExamViewportLock(false);
    state.currentResult = resultRecord;
    state.resultFilter = "all";
    state.currentView = "result";

    document.querySelectorAll(".view-section").forEach((el) => {
      el.classList.toggle("active", el.id === "view-result");
    });
    document.querySelectorAll(".nav-tab").forEach((btn) => btn.classList.remove("active"));

    renderResultHero();
    renderResultFilterCounts();
    renderResultList();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function renderResultHero() {
    const r = state.currentResult;
    const container = document.getElementById("result-hero-container");
    if (!r || !container) return;

    const pass = r.score10 >= 5.0;
    const wrongOrEmptyIds = r.reviewItems.filter((i) => i.status !== "correct").map((i) => i.qid);

    container.innerHTML = `
      <div class="result-hero">
        <div class="score-dial">
          <div class="eyebrow">${r.autoTimeout ? "HẾT GIỜ TỰ ĐỘNG NỘP" : "KẾT QUẢ BÀI THI"}</div>
          <div class="score-grade-num mono ${pass ? "pass" : "fail"}">${r.score10.toFixed(2)}</div>
          <div class="score-scale-label">Thang điểm 10.0 · ${r.accuracyPct}% chính xác</div>
        </div>

        <div class="result-breakdown">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
            <div>
              <h2 style="font-size:1.25rem; font-weight:700;">${escapeHtml(r.title)}</h2>
              <div style="font-size:0.8rem; color:var(--text-muted);">
                Thời gian hoàn thành: <strong class="mono">${formatHumanDuration(r.elapsedSec)}</strong> · ${new Date(r.finishedAt).toLocaleString("vi-VN")}
              </div>
            </div>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              ${
                wrongOrEmptyIds.length > 0
                  ? `<button type="button" class="btn btn-accent btn-sm" onclick="app.retryCurrentResultMistakes()">
                       Thi lại ${wrongOrEmptyIds.length} câu sai / bỏ trống
                     </button>`
                  : ""
              }
              <button type="button" class="btn btn-secondary btn-sm" onclick="app.navigate('sets')">
                Về danh sách đề 75 câu
              </button>
            </div>
          </div>

          <div class="result-stats-row">
            <div class="r-stat">
              <div class="r-stat-val mono" style="color:var(--correct)">${r.correctCount} / ${r.total}</div>
              <div class="r-stat-lbl">Câu trả lời đúng</div>
            </div>
            <div class="r-stat">
              <div class="r-stat-val mono" style="color:var(--wrong)">${r.wrongCount}</div>
              <div class="r-stat-lbl">Câu trả lời sai</div>
            </div>
            <div class="r-stat">
              <div class="r-stat-val mono" style="color:var(--warn)">${r.unansweredCount}</div>
              <div class="r-stat-lbl">Câu bỏ trống</div>
            </div>
            <div class="r-stat">
              <div class="r-stat-val mono">${r.reviewItems.filter((i) => i.flagged).length}</div>
              <div class="r-stat-lbl">Câu đã cắm cờ</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderResultFilterCounts() {
    const r = state.currentResult;
    if (!r) return;
    const counts = {
      all: r.reviewItems.length,
      wrong: r.reviewItems.filter((i) => i.status === "wrong").length,
      unanswered: r.reviewItems.filter((i) => i.status === "unanswered").length,
      correct: r.reviewItems.filter((i) => i.status === "correct").length,
      flagged: r.reviewItems.filter((i) => i.flagged).length,
    };
    const labels = {
      all: `Tất cả (${counts.all})`,
      wrong: `Làm sai (${counts.wrong})`,
      unanswered: `Bỏ trống (${counts.unanswered})`,
      correct: `Làm đúng (${counts.correct})`,
      flagged: `Đã cắm cờ (${counts.flagged})`,
    };
    document.querySelectorAll("#result-filter-tabs .seg-btn").forEach((btn) => {
      const f = btn.dataset.rfilter;
      btn.textContent = labels[f] || f;
      btn.classList.toggle("active", f === state.resultFilter);
    });
  }

  function setResultFilter(filter) {
    state.resultFilter = filter;
    renderResultFilterCounts();
    renderResultList();
  }

  function retryCurrentResultMistakes() {
    const r = state.currentResult;
    if (!r) return;
    const ids = r.reviewItems.filter((i) => i.status !== "correct").map((i) => i.qid);
    if (ids.length === 0) return;
    launchExamSession({
      setId: null,
      title: `Làm lại câu sai — ${r.title} (${ids.length} câu)`,
      questionIds: ids,
      durationMinutes: Math.max(15, ids.length),
      shuffleQuestions: false,
      shuffleChoices: false,
      instantFeedback: true,
    });
  }

  function renderFeedbackNotesHtml(q, isCorrect, wasUnanswered) {
    const ansStr = q.answer.join(", ");
    let statusLine = "";
    if (wasUnanswered) {
      statusLine = `<strong style="color:var(--warn)">Bỏ trống chưa chọn</strong> · Đáp án chuẩn Slide ${q.slide}: <strong class="mono">${ansStr}</strong>`;
    } else if (isCorrect) {
      statusLine = `<strong style="color:var(--correct)">Chính xác</strong> · Đáp án chuẩn Slide ${q.slide}: <strong class="mono">${ansStr}</strong>`;
    } else {
      statusLine = `<strong style="color:var(--wrong)">Chưa chính xác</strong> · Đáp án chuẩn Slide ${q.slide}: <strong class="mono">${ansStr}</strong>`;
    }

    const notesHtml =
      q.notes && q.notes.length > 0
        ? `<div style="color:var(--text-secondary); font-size:0.81rem;">Ghi chú Slide: ${q.notes.map(escapeHtml).join(" · ")}</div>`
        : "";

    const conflictHtml = q.conflict
      ? `
        <div class="q-conflict-callout">
          <div class="q-conflict-title">${escapeHtml(q.conflict.title)}</div>
          <div>${escapeHtml(q.conflict.detail)}</div>
        </div>
      `
      : "";

    const cls = wasUnanswered ? "" : isCorrect ? "fb-correct" : "fb-wrong";
    return `
      <div class="q-feedback-box ${cls}">
        <div>${statusLine}</div>
        ${notesHtml}
      </div>
      ${conflictHtml}
    `;
  }

  function renderResultList() {
    const r = state.currentResult;
    const listEl = document.getElementById("result-review-list");
    if (!r || !listEl) return;

    const filtered = r.reviewItems.filter((item) => {
      if (state.resultFilter === "wrong") return item.status === "wrong";
      if (state.resultFilter === "unanswered") return item.status === "unanswered";
      if (state.resultFilter === "correct") return item.status === "correct";
      if (state.resultFilter === "flagged") return item.flagged;
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-panel">
          <div class="empty-title">Không có câu hỏi nào trong mục lọc này</div>
          <p>Hãy chuyển sang tab lọc khác để xem chi tiết từng câu.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered
      .map((item) => {
        const q = state.qMap.get(item.qid);
        const optMap = new Map(q.options.map((o) => [o.key, o.text]));
        const order = item.optionOrder || q.options.map((o) => o.key);
        const isStarred = state.savedIds.has(q.id);

        const optsHtml = order
          .map((trueKey, dispIdx) => {
            const dispLetter = r.shuffleChoices ? LETTERS[dispIdx] : trueKey;
            const picked = item.picked.includes(trueKey);
            const isAns = q.answer.includes(trueKey);

            let cls = "opt-row opt-static";
            let tag = "";
            if (picked && isAns) {
              cls += " is-correct";
              tag = `<span class="opt-status-tag" style="color:var(--correct)">BẠN CHỌN · ĐÚNG</span>`;
            } else if (picked && !isAns) {
              cls += " is-wrong";
              tag = `<span class="opt-status-tag" style="color:var(--wrong)">BẠN CHỌN · SAI</span>`;
            } else if (!picked && isAns) {
              cls += " is-missed";
              tag = `<span class="opt-status-tag" style="color:var(--correct)">ĐÁP ÁN ĐÚNG</span>`;
            }

            const origHint = r.shuffleChoices && dispLetter !== trueKey ? ` (Slide: ${trueKey})` : "";
            return `
              <div class="${cls}">
                <span class="opt-indicator ${q.isMulti ? "is-multi" : "is-single"}">${dispLetter}</span>
                <span class="opt-text">${escapeHtml(optMap.get(trueKey) || "")}${escapeHtml(origHint)}</span>
                ${tag}
              </div>
            `;
          })
          .join("");

        return `
          <article class="q-card">
            <div class="q-card-top">
              <div class="q-badges">
                <span class="q-num-badge">Câu ${String(item.index + 1).padStart(2, "0")}</span>
                <span class="q-meta-badge" translate="no">#${q.id} · ${formatSlideBadgeText(q)}</span>
                <span class="q-meta-badge">${escapeHtml(q.sectionLabel)}</span>
                ${renderMultiBadgeHtml(q, 0, true)}
                ${q.conflict ? `<span class="q-conflict-badge">Xung đột Slide gốc</span>` : ""}
              </div>
              <div class="q-tools">
                <button type="button" class="tool-chip ${isStarred ? "active-star" : ""}" onclick="app.toggleBookmarkAndRefresh(${q.id}, 'result')">
                  <span>${isStarred ? "Đã lưu sổ tay" : "Lưu câu này"}</span>
                </button>
                <a class="tool-chip" href="${state.data.course.sourceDeckUrl}" target="_blank" rel="noopener">
                  <span>Slide ${q.slide}</span>
                </a>
              </div>
            </div>
            <div class="q-body">${renderQuestionPromptHtml(q)}</div>
            <div class="q-options">${optsHtml}</div>
            ${renderFeedbackNotesHtml(q, item.status === "correct", item.status === "unanswered")}
          </article>
        `;
      })
      .join("");
  }

  /* ========================================================================
     VIEW 4: INTERACTIVE STUDY & FLASHCARD STUDIO
     ======================================================================== */
  function openStudyWithFilter({ set, section, special, query } = {}) {
    document.getElementById("study-set-filter").value = set || (special === "conflicts" ? "all" : "verbatim");
    document.getElementById("study-section-filter").value = section || "all";
    document.getElementById("study-special-filter").value = special || "all";
    document.getElementById("study-search").value = query || "";
    applyStudyFilters();
    navigate("study");
  }

  function setStudyMode(mode) {
    state.studyMode = mode;
    document.querySelectorAll("[data-smode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.smode === mode);
    });
    state.flashcardIndex = 0;
    renderStudyContent();
  }

  function onStudyFilterChange() {
    applyStudyFilters();
  }

  function applyStudyFilters() {
    if (!state.data) return;
    const rawQuery = (document.getElementById("study-search").value || "").trim().toLowerCase();
    const setFilter = document.getElementById("study-set-filter").value;
    const secFilter = document.getElementById("study-section-filter").value;
    const specialFilter = document.getElementById("study-special-filter").value;

    let allowedSetIds = null;
    if (setFilter !== "all" && setFilter !== "verbatim") {
      const s = state.setMap.get(setFilter);
      if (s) allowedSetIds = new Set(s.questionIds);
    }

    const matched = state.data.questions.filter((q) => {
      if (setFilter === "verbatim" && q.format === "topic_key") return false;
      if (allowedSetIds && !allowedSetIds.has(q.id)) return false;
      if (secFilter !== "all" && q.sectionId !== secFilter) return false;

      if (specialFilter === "multi" && !q.isMulti) return false;
      if (specialFilter === "highfreq" && (q.frequency || 1) <= 1) return false;
      if (specialFilter === "unmastered" && state.masteredMap[q.id]) return false;
      if (specialFilter === "conflicts" && !q.conflict && q.format === "full") return false;

      if (rawQuery) {
        const slidesArr = q.slides || [q.slide];
        if (
          rawQuery === `#${q.id}` ||
          rawQuery === String(q.id) ||
          slidesArr.some((sl) => rawQuery === `slide ${sl}`)
        ) {
          return true;
        }
        const slideTokens = slidesArr.map((sl) => `slide ${sl}`).join(" ");
        const hay = (
          `#${q.id} ${slideTokens} ` +
          q.prompt +
          " " +
          q.options.map((o) => o.text).join(" ")
        ).toLowerCase();
        if (!hay.includes(rawQuery)) return false;
      }
      return true;
    });

    // Preserve set ordering if filtering by a specific set
    if (allowedSetIds) {
      const s = state.setMap.get(setFilter);
      const matchedSet = new Set(matched.map((q) => q.id));
      state.studyFilteredIds = s.questionIds.filter((id) => matchedSet.has(id));
    } else {
      state.studyFilteredIds = matched.map((q) => q.id);
    }

    state.studyPage = 1;
    state.flashcardIndex = 0;
    renderStudyContent();
  }

  function resetStudySelections() {
    state.studyDraft = {};
    renderStudyContent();
  }

  function startExamFromCurrentStudyFilter() {
    const ids = state.studyFilteredIds.slice();
    if (ids.length === 0) return;
    const capped = ids.length > 75 ? shuffleArray(ids).slice(0, 75) : ids;
    confirmOverwriteActiveExam(() => {
      launchExamSession({
        setId: null,
        title: `Đề Luyện Theo Bộ Lọc (${capped.length} câu)`,
        questionIds: capped,
        durationMinutes: capped.length,
        shuffleQuestions: false,
        shuffleChoices: false,
        instantFeedback: false,
      });
    });
  }

  function renderStudyContent() {
    const summaryEl = document.getElementById("study-result-summary");
    const area = document.getElementById("study-content-area");
    if (!area || !summaryEl) return;

    const total = state.studyFilteredIds.length;
    summaryEl.textContent = `Đang hiển thị ${total} câu hỏi phù hợp`;

    if (total === 0) {
      area.innerHTML = `
        <div class="empty-panel">
          <div class="empty-title">Không tìm thấy câu hỏi phù hợp</div>
          <p>Hãy thử xoá từ khoá tìm kiếm hoặc nới rộng bộ lọc chuyên đề.</p>
        </div>
      `;
      return;
    }

    if (state.studyMode === "flashcard") {
      renderFlashcardStage(area);
      return;
    }

    const totalPages = Math.ceil(total / state.studyPageSize);
    if (state.studyPage > totalPages) state.studyPage = totalPages;
    const start = (state.studyPage - 1) * state.studyPageSize;
    const pageIds = state.studyFilteredIds.slice(start, start + state.studyPageSize);

    const cardsHtml = pageIds
      .map((qid, offset) => renderStudyCardHtml(state.qMap.get(qid), start + offset + 1, "study"))
      .join("");

    let paginationHtml = "";
    if (totalPages > 1) {
      const btns = [];
      btns.push(
        `<button type="button" class="btn btn-secondary btn-sm" onclick="app.setStudyPage(${state.studyPage - 1})" ${
          state.studyPage === 1 ? "disabled" : ""
        }>← Trang trước</button>`
      );
      for (let p = 1; p <= totalPages; p++) {
        if (p === 1 || p === totalPages || Math.abs(p - state.studyPage) <= 2) {
          btns.push(
            `<button type="button" class="btn ${p === state.studyPage ? "btn-primary" : "btn-ghost"} btn-sm mono" onclick="app.setStudyPage(${p})">${p}</button>`
          );
        } else if (Math.abs(p - state.studyPage) === 3) {
          btns.push(`<span style="color:var(--text-muted); padding:0 0.25rem;">…</span>`);
        }
      }
      btns.push(
        `<button type="button" class="btn btn-secondary btn-sm" onclick="app.setStudyPage(${state.studyPage + 1})" ${
          state.studyPage === totalPages ? "disabled" : ""
        }>Trang sau →</button>`
      );
      paginationHtml = `<div class="pagination-bar">${btns.join("")}</div>`;
    }

    area.innerHTML = `<div class="study-cards-stack">${cardsHtml}</div>${paginationHtml}`;
  }

  function setStudyPage(p) {
    const totalPages = Math.ceil(state.studyFilteredIds.length / state.studyPageSize);
    if (p < 1 || p > totalPages) return;
    state.studyPage = p;
    renderStudyContent();
    window.scrollTo({ top: 140, behavior: "smooth" });
  }

  function renderStudyCardHtml(q, seqNumber, contextView) {
    const isReader = state.studyMode === "reader" && contextView === "study";
    const draft = state.studyDraft[q.id] || { selected: [], checked: false };
    const revealed = isReader || draft.checked;
    const isStarred = state.savedIds.has(q.id);
    const mistakeCount = state.mistakesMap[q.id] || 0;

    const optsHtml = q.options
      .map((opt) => {
        const picked = draft.selected.includes(opt.key);
        const isAns = q.answer.includes(opt.key);
        let cls = "opt-row";
        let tag = "";

        if (isReader) {
          cls += " opt-static";
          if (isAns) {
            cls += " is-correct";
            tag = `<span class="opt-status-tag" style="color:var(--correct)">ĐÁP ÁN ĐÚNG</span>`;
          }
        } else if (draft.checked) {
          cls += " opt-static";
          if (picked && isAns) {
            cls += " is-correct";
            tag = `<span class="opt-status-tag" style="color:var(--correct)">ĐÚNG</span>`;
          } else if (picked && !isAns) {
            cls += " is-wrong";
            tag = `<span class="opt-status-tag" style="color:var(--wrong)">CHỌN SAI</span>`;
          } else if (!picked && isAns) {
            cls += " is-missed";
            tag = `<span class="opt-status-tag" style="color:var(--correct)">ĐÁP ÁN ĐÚNG</span>`;
          }
        } else if (picked) {
          cls += " is-selected";
        }

        const clickAttr = isReader || draft.checked ? "" : `onclick="app.onStudyOptionClick(${q.id}, '${opt.key}', '${contextView}')"`;
        return `
          <button type="button" class="${cls}" ${clickAttr}>
            <span class="opt-indicator ${q.isMulti ? "is-multi" : "is-single"}">${opt.key}</span>
            <span class="opt-text">${escapeHtml(opt.text)}</span>
            ${tag}
          </button>
        `;
      })
      .join("");

    let bottomBar = "";
    if (!revealed) {
      bottomBar = `
        <div class="study-check-bar">
          <div style="display:flex; gap:0.5rem; align-items:center;">
            ${
              q.isMulti
                ? `<button type="button" class="btn btn-accent btn-sm" onclick="app.checkStudyQuestion(${q.id}, '${contextView}')" ${
                    draft.selected.length === 0 ? "disabled" : ""
                  }>Kiểm tra đáp án (${draft.selected.length}/${q.answer.length})</button>`
                : `<span style="font-size:0.78rem; color:var(--text-muted);">Chọn 1 đáp án để chấm ngay</span>`
            }
          </div>
          <button type="button" class="btn btn-ghost btn-sm" onclick="app.revealStudyAnswer(${q.id}, '${contextView}')">
            Xem ngay đáp án
          </button>
        </div>
      `;
    } else if (isReader) {
      const notesLine =
        q.notes && q.notes.length > 0
          ? `<div style="font-size:0.81rem; color:var(--text-secondary);">Ghi chú Slide: ${q.notes.map(escapeHtml).join(" · ")}</div>`
          : "";
      const conflictHtml = q.conflict
        ? `<div class="q-conflict-callout"><div class="q-conflict-title">${escapeHtml(q.conflict.title)}</div><div>${escapeHtml(q.conflict.detail)}</div></div>`
        : "";
      bottomBar = `
        <div class="q-feedback-box">
          <div>Đáp án chuẩn Slide ${q.slide}: <strong class="mono" style="color:var(--correct)">${q.answer.join(", ")}</strong></div>
          ${notesLine}
        </div>
        ${conflictHtml}
      `;
    } else {
      const ok = arraysEqualAsSet(draft.selected, q.answer);
      const resetBtn = `
        <div style="margin-top:0.6rem; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-ghost btn-sm" onclick="app.resetSingleStudyQuestion(${q.id}, '${contextView}')">Làm lại câu này</button>
        </div>
      `;
      bottomBar = renderFeedbackNotesHtml(q, ok, draft.selected.length === 0) + resetBtn;
    }

    const removeMistakeChip =
      contextView === "notebook" && state.notebookTab === "mistakes" && mistakeCount > 0
        ? `<button type="button" class="tool-chip" onclick="app.clearMistakeItem(${q.id})" title="Đánh dấu đã thuộc, xoá khỏi danh sách câu sai">
             <span>Đã khắc phục</span>
           </button>`
        : "";

    return `
      <article class="q-card" id="study-card-${q.id}">
        <div class="q-card-top">
          <div class="q-badges">
            <span class="q-num-badge" translate="no">#${String(q.id).padStart(3, "0")}</span>
            <span class="q-meta-badge" translate="no">${formatSlideBadgeText(q)}</span>
            <span class="q-meta-badge">${escapeHtml(q.sectionLabel)}</span>
            ${q.frequency > 1 ? `<span class="q-meta-badge">Lặp ${q.frequency}x trong slide</span>` : ""}
            ${renderMultiBadgeHtml(q, draft.selected.length, revealed)}
            ${q.conflict ? `<span class="q-conflict-badge">Xung đột đáp án gốc</span>` : ""}
            ${mistakeCount > 0 ? `<span class="q-meta-badge" style="color:var(--wrong); border-color:var(--wrong-border);">Sai ${mistakeCount} lần</span>` : ""}
          </div>
          <div class="q-tools">
            ${removeMistakeChip}
            <button type="button" class="tool-chip ${isStarred ? "active-star" : ""}" onclick="app.toggleBookmarkAndRefresh(${q.id}, '${contextView}')">
              <span>${isStarred ? "Đã lưu" : "Lưu sổ tay"}</span>
            </button>
            <a class="tool-chip" href="${state.data.course.sourceDeckUrl}" target="_blank" rel="noopener">
              <span>Slide ${q.slide}</span>
            </a>
          </div>
        </div>
        <div class="q-body">${renderQuestionPromptHtml(q)}</div>
        <div class="q-options">${optsHtml}</div>
        ${bottomBar}
      </article>
    `;
  }

  function renderFlashcardStage(area) {
    const total = state.studyFilteredIds.length;
    if (state.flashcardIndex >= total) state.flashcardIndex = total - 1;
    if (state.flashcardIndex < 0) state.flashcardIndex = 0;

    const qid = state.studyFilteredIds[state.flashcardIndex];
    const q = state.qMap.get(qid);

    area.innerHTML = `
      <div class="flashcard-stage">
        <div class="flashcard-progress-row">
          <span class="mono">Thẻ <strong>${state.flashcardIndex + 1}</strong> / ${total}</span>
          <span style="font-size:0.77rem;">Phím tắt: <kbd>1</kbd>–<kbd>8</kbd> chọn · <kbd>Space</kbd> kiểm tra · <kbd>←</kbd><kbd>→</kbd> qua thẻ</span>
        </div>
        ${renderStudyCardHtml(q, state.flashcardIndex + 1, "study")}
        <div class="exam-nav-footer">
          <button type="button" class="btn btn-secondary" onclick="app.stepFlashcard(-1)" ${state.flashcardIndex === 0 ? "disabled" : ""}>
            ← Thẻ trước
          </button>
          <button type="button" class="btn btn-primary" onclick="app.stepFlashcard(1)" ${state.flashcardIndex === total - 1 ? "disabled" : ""}>
            Thẻ tiếp theo →
          </button>
        </div>
      </div>
    `;
  }

  function stepFlashcard(delta) {
    const next = state.flashcardIndex + delta;
    if (next < 0 || next >= state.studyFilteredIds.length) return;
    state.flashcardIndex = next;
    renderStudyContent();
  }

  function onStudyOptionClick(qid, key, contextView) {
    const q = state.qMap.get(qid);
    if (!q) return;
    const cur = state.studyDraft[qid] || { selected: [], checked: false };
    if (cur.checked) return;

    if (q.isMulti) {
      const sel = cur.selected.slice();
      const idx = sel.indexOf(key);
      if (idx >= 0) sel.splice(idx, 1);
      else sel.push(key);
      sel.sort();
      state.studyDraft[qid] = { selected: sel, checked: false };
    } else {
      state.studyDraft[qid] = { selected: [key], checked: true };
      recordQuestionAttempt(q, [key]);
      persistUserCollections();
    }

    refreshSingleCardOrView(qid, contextView);
  }

  function checkStudyQuestion(qid, contextView) {
    const q = state.qMap.get(qid);
    const cur = state.studyDraft[qid];
    if (!q || !cur || cur.selected.length === 0) return;
    cur.checked = true;
    recordQuestionAttempt(q, cur.selected);
    persistUserCollections();
    refreshSingleCardOrView(qid, contextView);
  }

  function revealStudyAnswer(qid, contextView) {
    const cur = state.studyDraft[qid] || { selected: [], checked: false };
    cur.checked = true;
    state.studyDraft[qid] = cur;
    refreshSingleCardOrView(qid, contextView);
  }

  function resetSingleStudyQuestion(qid, contextView) {
    delete state.studyDraft[qid];
    refreshSingleCardOrView(qid, contextView);
  }

  function refreshSingleCardOrView(qid, contextView) {
    if (contextView === "notebook") {
      renderNotebook();
      return;
    }
    if (state.studyMode === "flashcard") {
      renderStudyContent();
      return;
    }
    const existing = document.getElementById(`study-card-${qid}`);
    if (existing) {
      const q = state.qMap.get(qid);
      const temp = document.createElement("div");
      temp.innerHTML = renderStudyCardHtml(q, 0, contextView).trim();
      existing.replaceWith(temp.firstElementChild);
    } else {
      renderStudyContent();
    }
  }

  function toggleBookmarkAndRefresh(qid, viewName) {
    toggleBookmark(qid);
    if (viewName === "result") renderResultList();
    else if (viewName === "notebook") renderNotebook();
    else refreshSingleCardOrView(qid, "study");
  }

  /* ========================================================================
     VIEW 5: NOTEBOOK (MISTAKES & BOOKMARKS)
     ======================================================================== */
  function setNotebookTab(tab) {
    state.notebookTab = tab;
    document.querySelectorAll("#notebook-tabs .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.ntab === tab);
    });
    renderNotebook();
  }

  function clearMistakeItem(qid) {
    delete state.mistakesMap[qid];
    persistUserCollections();
    renderNotebook();
  }

  function renderNotebook() {
    const mistakeEntries = Object.entries(state.mistakesMap)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]));

    const mistakeIds = mistakeEntries.map(([id]) => Number(id));
    const savedIds = Array.from(state.savedIds).sort((a, b) => a - b);

    document.getElementById("nb-mistakes-count").textContent = String(mistakeIds.length);
    document.getElementById("nb-saved-count").textContent = String(savedIds.length);

    const activeIds = state.notebookTab === "mistakes" ? mistakeIds : savedIds;
    const actionsEl = document.getElementById("notebook-actions");
    if (actionsEl) {
      const clearMistakesBtn =
        state.notebookTab === "mistakes" && activeIds.length > 0
          ? `<button type="button" class="btn btn-ghost btn-sm text-danger" onclick="app.clearAllMistakes()">Xoá danh sách câu sai</button>`
          : "";
      actionsEl.innerHTML =
        activeIds.length > 0
          ? `<div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
               ${clearMistakesBtn}
               <button type="button" class="btn btn-primary btn-sm" onclick="app.startNotebookExam()">
                 Thi lại danh sách này (${Math.min(75, activeIds.length)} câu)
               </button>
             </div>`
          : "";
    }

    const listEl = document.getElementById("notebook-list-area");
    if (activeIds.length === 0) {
      listEl.innerHTML = `
        <div class="empty-panel">
          <div class="empty-title">${
            state.notebookTab === "mistakes" ? "Chưa có câu hỏi làm sai nào" : "Sổ tay đánh dấu đang trống"
          }</div>
          <p>${
            state.notebookTab === "mistakes"
              ? "Mọi câu bạn trả lời sai khi thi thử hoặc tự luyện sẽ tự động tập hợp tại đây để ôn lại."
              : "Bấm nút 'Lưu câu' trên bất kỳ câu hỏi nào khi thi hoặc ôn tập để ghim vào sổ tay."
          }</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = `<div class="study-cards-stack">${activeIds
      .map((id, i) => renderStudyCardHtml(state.qMap.get(id), i + 1, "notebook"))
      .join("")}</div>`;
  }

  function startNotebookExam() {
    const ids =
      state.notebookTab === "mistakes"
        ? Object.keys(state.mistakesMap)
            .filter((k) => state.mistakesMap[k] > 0)
            .map(Number)
        : Array.from(state.savedIds);

    if (ids.length === 0) return;
    const picked = shuffleArray(ids).slice(0, 75);
    confirmOverwriteActiveExam(() => {
      launchExamSession({
        setId: null,
        title:
          state.notebookTab === "mistakes"
            ? `Đề Khắc Phục Câu Sai (${picked.length} câu)`
            : `Đề Ôn Câu Đã Lưu (${picked.length} câu)`,
        questionIds: picked,
        durationMinutes: Math.max(15, picked.length),
        shuffleQuestions: true,
        shuffleChoices: false,
        instantFeedback: false,
      });
    });
  }

  /* ========================================================================
     VIEW 6: EXAM HISTORY
     ======================================================================== */
  function renderHistory() {
    const area = document.getElementById("history-content-area");
    if (!area) return;

    if (state.history.length === 0) {
      area.innerHTML = `
        <div class="empty-panel">
          <div class="empty-title">Chưa có lịch sử nộp bài</div>
          <p>Chọn một bộ đề 75 câu ở trang Bộ đề để bắt đầu lượt thi đầu tiên của bạn.</p>
        </div>
      `;
      return;
    }

    const rows = state.history
      .map(
        (h, idx) => `
        <tr>
          <td class="mono">${state.history.length - idx}</td>
          <td>
            <div style="font-weight:700;">${escapeHtml(h.title)}</div>
            <div style="font-size:0.75rem; color:var(--text-muted);">${new Date(h.finishedAt).toLocaleString("vi-VN")}</div>
          </td>
          <td class="mono" style="font-weight:700; color:${h.score10 >= 5 ? "var(--correct)" : "var(--wrong)"};">
            ${h.score10.toFixed(2)} / 10
          </td>
          <td class="mono">${h.correctCount} / ${h.total} (${h.accuracyPct}%)</td>
          <td class="mono">${formatHumanDuration(h.elapsedSec)}</td>
          <td style="text-align:right;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="app.reviewHistoryAttempt(${idx})">
              Xem chi tiết bài làm
            </button>
          </td>
        </tr>
      `
      )
      .join("");

    area.innerHTML = `
      <div class="history-table-card">
        <table class="history-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Đề thi</th>
              <th>Điểm số</th>
              <th>Số câu đúng</th>
              <th>Thời gian</th>
              <th style="text-align:right;">Thao tác</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  function reviewHistoryAttempt(idx) {
    const rec = state.history[idx];
    if (rec && rec.reviewItems) {
      openResultView(rec);
    }
  }

  function clearAllMistakes() {
    state.mistakesMap = {};
    persistUserCollections();
    renderNotebook();
  }

  function resetAllProgressPrompt() {
    openModal({
      title: "Đặt lại toàn bộ tiến độ học & thi?",
      body: `<p>Thao tác này sẽ đặt lại toàn bộ lịch sử thi, điểm cao nhất của các đề, tiến độ câu đã thuộc, danh sách câu sai và sổ tay đã lưu về trạng thái ban đầu.</p>`,
      footer: `
        <button type="button" class="btn btn-secondary btn-sm" onclick="app.closeModal()">Huỷ</button>
        <button type="button" class="btn btn-primary btn-sm" id="modal-confirm-reset-all">Đặt lại toàn bộ</button>
      `,
    });
    document.getElementById("modal-confirm-reset-all").onclick = () => {
      state.savedIds.clear();
      state.masteredMap = {};
      state.mistakesMap = {};
      state.setBestMap = {};
      state.history = [];
      state.studyDraft = {};
      state.exam = null;
      localStorage.removeItem(STORAGE_KEYS.activeExam);
      persistUserCollections();
      closeModal();
      navigate("sets");
    };
  }

  function clearHistoryPrompt() {
    if (state.history.length === 0) return;
    openModal({
      title: "Xoá toàn bộ lịch sử thi?",
      body: `<p>Thao tác này sẽ xoá danh sách ${state.history.length} lượt thi đã lưu (tiến độ câu đã thuộc và sổ tay câu lưu vẫn được giữ nguyên).</p>`,
      footer: `
        <button type="button" class="btn btn-secondary btn-sm" onclick="app.closeModal()">Huỷ</button>
        <button type="button" class="btn btn-primary btn-sm" id="modal-confirm-clear-hist">Xoá lịch sử</button>
      `,
    });
    document.getElementById("modal-confirm-clear-hist").onclick = () => {
      state.history = [];
      state.setBestMap = {};
      persistUserCollections();
      closeModal();
      renderHistory();
    };
  }

  /* ========================================================================
     MODALS & KEYBOARD SHORTCUTS
     ======================================================================== */
  function openModal({ title, body, footer }) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-body").innerHTML = body;
    document.getElementById("modal-footer").innerHTML = footer || "";
    document.getElementById("app-modal").hidden = false;
  }

  function closeModal(event) {
    if (event && event.target !== document.getElementById("app-modal")) return;
    document.getElementById("app-modal").hidden = true;
  }

  function showNoticeModal(title, message) {
    openModal({
      title,
      body: `<p>${escapeHtml(message)}</p>`,
      footer: `<button type="button" class="btn btn-primary btn-sm" onclick="app.closeModal()">Đã hiểu</button>`,
    });
  }

  function openShortcutsModal() {
    openModal({
      title: "Phím tắt thao tác nhanh",
      body: `
        <div class="shortcut-grid">
          <div><kbd>1</kbd> – <kbd>8</kbd> hoặc <kbd>A</kbd> – <kbd>H</kbd></div>
          <div>Chọn / bỏ chọn đáp án tương ứng</div>
          <div><kbd>←</kbd> / <kbd>→</kbd></div>
          <div>Chuyển về câu trước / câu tiếp theo</div>
          <div><kbd>F</kbd></div>
          <div>Đặt cờ xem lại câu hỏi trong phòng thi</div>
          <div><kbd>S</kbd></div>
          <div>Lưu / bỏ lưu câu hỏi vào sổ tay</div>
          <div><kbd>Space</kbd> / <kbd>Enter</kbd></div>
          <div>Kiểm tra đáp án (trong Flashcard hoặc Chế độ luyện đề)</div>
          <div><kbd>Esc</kbd></div>
          <div>Đóng hộp thoại đang mở</div>
        </div>
      `,
      footer: `<button type="button" class="btn btn-primary btn-sm" onclick="app.closeModal()">Đóng</button>`,
    });
  }

  function bindKeyboardShortcuts() {
    document.addEventListener("keydown", (e) => {
      const modalOpen = !document.getElementById("app-modal").hidden;
      if (e.key === "Escape" && modalOpen) {
        closeModal();
        return;
      }
      if (modalOpen) return;

      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "?") {
        e.preventDefault();
        openShortcutsModal();
        return;
      }

      // Active Exam Shortcuts
      if (state.currentView === "exam" && state.exam && !state.exam.submitted) {
        const item = state.exam.items[state.exam.currentIndex];
        if (e.key === "ArrowRight") {
          e.preventDefault();
          stepExamQuestion(1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          stepExamQuestion(-1);
        } else if (e.key.toLowerCase() === "f") {
          e.preventDefault();
          toggleExamFlag();
        } else if (e.key.toLowerCase() === "s") {
          e.preventDefault();
          toggleExamStar();
        } else if ((e.key === " " || e.key === "Enter") && state.exam.instantFeedback) {
          e.preventDefault();
          checkInstantExamQuestion();
        } else {
          const num = parseInt(e.key, 10);
          if (num >= 1 && num <= item.optionOrder.length) {
            e.preventDefault();
            selectExamOption(item.optionOrder[num - 1]);
            return;
          }
          const upper = e.key.toUpperCase();
          const lIdx = LETTERS.indexOf(upper);
          if (lIdx >= 0 && lIdx < item.optionOrder.length) {
            e.preventDefault();
            selectExamOption(item.optionOrder[lIdx]);
          }
        }
        return;
      }

      // Flashcard Study Shortcuts
      if (state.currentView === "study" && state.studyMode === "flashcard" && state.studyFilteredIds.length > 0) {
        const qid = state.studyFilteredIds[state.flashcardIndex];
        const q = state.qMap.get(qid);
        if (!q) return;

        if (e.key === "ArrowRight") {
          e.preventDefault();
          stepFlashcard(1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          stepFlashcard(-1);
        } else if (e.key.toLowerCase() === "s") {
          e.preventDefault();
          toggleBookmarkAndRefresh(qid, "study");
        } else if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          const draft = state.studyDraft[qid];
          if (draft && draft.selected.length > 0 && !draft.checked) {
            checkStudyQuestion(qid, "study");
          } else {
            revealStudyAnswer(qid, "study");
          }
        } else {
          const num = parseInt(e.key, 10);
          if (num >= 1 && num <= q.options.length) {
            e.preventDefault();
            onStudyOptionClick(qid, q.options[num - 1].key, "study");
            return;
          }
          const upper = e.key.toUpperCase();
          const opt = q.options.find((o) => o.key === upper);
          if (opt) {
            e.preventDefault();
            onStudyOptionClick(qid, opt.key, "study");
          }
        }
      }
    });
  }

  /* Expose public controller API */
  window.app = {
    navigate,
    toggleTheme,
    switchSetGroup,
    selectPill,
    startFixedSetExam,
    startSet7TailOnly,
    startCustomExam,
    resumeActiveExam,
    discardActiveExam,
    exitExamWithSave,
    selectExamOption,
    checkInstantExamQuestion,
    stepExamQuestion,
    jumpExamQuestion,
    jumpNextUnanswered,
    toggleExamFlag,
    toggleExamStar,
    setPaletteFilter,
    requestSubmitExam,
    setResultFilter,
    retryCurrentResultMistakes,
    openStudyWithFilter,
    setStudyMode,
    onStudyFilterChange,
    resetStudySelections,
    startExamFromCurrentStudyFilter,
    setStudyPage,
    stepFlashcard,
    onStudyOptionClick,
    checkStudyQuestion,
    revealStudyAnswer,
    resetSingleStudyQuestion,
    toggleBookmarkAndRefresh,
    setNotebookTab,
    clearMistakeItem,
    startNotebookExam,
    reviewHistoryAttempt,
    clearHistoryPrompt,
    resetAllProgressPrompt,
    clearAllMistakes,
    openShortcutsModal,
    closeModal,
  };

  document.addEventListener("DOMContentLoaded", init);
})();
