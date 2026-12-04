(() => {
  "use strict";

  const STORAGE_KEY = "pulseflow_state_v1";
  const MAX_TASKS = 50;

  let durationSeconds = 25 * 60;
  let remainingSeconds = durationSeconds;
  let timerId = null;

  let audioCtx = null;
  let noiseNode = null;
  let gainNode = null;

  const timerDisplay = document.getElementById("timer-display");
  const startPauseBtn = document.getElementById("start-pause-btn");
  const resetBtn = document.getElementById("reset-btn");
  const modeButtons = document.querySelectorAll(".mode-btn");
  const ambientSelect = document.getElementById("ambient-select");
  const volumeSlider = document.getElementById("volume-slider");
  const taskForm = document.getElementById("task-form");
  const taskInput = document.getElementById("task-input");
  const taskList = document.getElementById("task-list");
  const completedCountEl = document.getElementById("completed-count");
  const clearCompletedBtn = document.getElementById("clear-completed-btn");

  const proCtaBtn = document.getElementById("pro-cta-btn");
  const proModal = document.getElementById("pro-modal");
  const proInterestBtn = document.getElementById("pro-interest-btn");
  const proCloseBtn = document.getElementById("pro-close-btn");
  const proFeedback = document.getElementById("pro-feedback");

  function ensureAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playCompletionChime() {
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const chimeGain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, ctx.currentTime);
      chimeGain.gain.setValueAtTime(0.06, ctx.currentTime);
      chimeGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
      osc.connect(chimeGain);
      chimeGain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.65);
    } catch {
      // Ignore audio restrictions safely
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { tasks: [], completedSessions: 0 };
      const parsed = JSON.parse(raw);
      const safeTasks = Array.isArray(parsed.tasks)
        ? parsed.tasks
            .filter(
              (item) =>
                item &&
                typeof item.id === "string" &&
                typeof item.text === "string" &&
                typeof item.done === "boolean"
            )
            .slice(0, MAX_TASKS)
        : [];
      const safeSessions =
        typeof parsed.completedSessions === "number" &&
        Number.isFinite(parsed.completedSessions) &&
        parsed.completedSessions >= 0
          ? Math.floor(parsed.completedSessions)
          : 0;
      return { tasks: safeTasks, completedSessions: safeSessions };
    } catch {
      return { tasks: [], completedSessions: 0 };
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function renderTimer() {
    timerDisplay.textContent = formatTime(remainingSeconds);
    document.title = `${formatTime(remainingSeconds)} — PulseFlow Studio`;
  }

  function stopTimer() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    startPauseBtn.textContent = "Start Session";
  }

  function startTimer() {
    if (timerId !== null) return;
    ensureAudioContext();
    startPauseBtn.textContent = "Pause";
    timerId = setInterval(() => {
      if (remainingSeconds > 0) {
        remainingSeconds -= 1;
        renderTimer();
      } else {
        stopTimer();
        playCompletionChime();
        state.completedSessions += 1;
        saveState();
        renderTasks();
        remainingSeconds = durationSeconds;
        renderTimer();
      }
    }, 1000);
  }

  function stopNoise() {
    if (noiseNode) {
      try {
        noiseNode.disconnect();
      } catch {
        // Already disconnected
      }
      noiseNode = null;
    }
  }

  function startNoise(type) {
    stopNoise();
    if (type === "off") return;

    const ctx = ensureAudioContext();
    if (!ctx) return;

    const bufferSize = 4096;
    const processor = ctx.createScriptProcessor(bufferSize, 1, 1);
    let lastOut = 0.0;
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;

    processor.onaudioprocess = (e) => {
      const output = e.outputBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        if (type === "brown") {
          output[i] = (lastOut + 0.02 * white) / 1.02;
          lastOut = output[i];
          output[i] *= 2.5;
        } else {
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          output[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
          b6 = white * 0.115926;
        }
      }
    };

    gainNode = ctx.createGain();
    gainNode.gain.value = Number(volumeSlider.value) || 0.08;

    processor.connect(gainNode);
    gainNode.connect(ctx.destination);
    noiseNode = processor;
  }

  function renderTasks() {
    taskList.textContent = "";
    state.tasks.forEach((task) => {
      const li = document.createElement("li");
      li.className = `task-item${task.done ? " done" : ""}`;

      const left = document.createElement("div");
      left.className = "task-left";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = task.done;
      checkbox.addEventListener("change", () => {
        task.done = checkbox.checked;
        saveState();
        renderTasks();
      });

      const span = document.createElement("span");
      span.className = "task-text";
      span.textContent = task.text;

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "delete-btn";
      delBtn.textContent = "Remove";
      delBtn.addEventListener("click", () => {
        state.tasks = state.tasks.filter((t) => t.id !== task.id);
        saveState();
        renderTasks();
      });

      left.appendChild(checkbox);
      left.appendChild(span);
      li.appendChild(left);
      li.appendChild(delBtn);
      taskList.appendChild(li);
    });

    completedCountEl.textContent = `Completed sessions: ${state.completedSessions}`;
  }

  startPauseBtn.addEventListener("click", () => {
    if (timerId === null) startTimer();
    else stopTimer();
  });

  resetBtn.addEventListener("click", () => {
    stopTimer();
    remainingSeconds = durationSeconds;
    renderTimer();
  });

  modeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      modeButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      stopTimer();
      const mins = Number(btn.dataset.minutes) || 25;
      durationSeconds = mins * 60;
      remainingSeconds = durationSeconds;
      renderTimer();
    });
  });

  ambientSelect.addEventListener("change", () => {
    startNoise(ambientSelect.value);
  });

  volumeSlider.addEventListener("input", () => {
    if (gainNode) {
      gainNode.gain.value = Number(volumeSlider.value) || 0.08;
    }
  });

  taskForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const cleaned = taskInput.value.trim().slice(0, 120);
    if (!cleaned) return;
    if (state.tasks.length >= MAX_TASKS) {
      state.tasks.pop();
    }
    state.tasks.unshift({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      text: cleaned,
      done: false
    });
    taskInput.value = "";
    saveState();
    renderTasks();
  });

  clearCompletedBtn.addEventListener("click", () => {
    state.tasks = state.tasks.filter((t) => !t.done);
    saveState();
    renderTasks();
  });

  if (proCtaBtn && proModal) {
    proCtaBtn.addEventListener("click", () => {
      if (typeof proModal.showModal === "function") {
        proModal.showModal();
      }
    });
  }

  if (proCloseBtn && proModal) {
    proCloseBtn.addEventListener("click", () => {
      proModal.close();
    });
  }

  if (proInterestBtn && proFeedback) {
    proInterestBtn.addEventListener("click", () => {
      try {
        localStorage.setItem("pulseflow_pro_interest", "1");
      } catch {
        // Ignore storage error
      }
      proFeedback.textContent = "Spot reserved locally! Lifetime Early Bird ($9) checkout link will unlock here.";
    });
  }

  renderTimer();
  renderTasks();
})();
