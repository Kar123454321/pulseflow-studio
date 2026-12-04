(() => {
  "use strict";

  const STORAGE_KEY = "pulseflow_state_v2";
  const MAX_TASKS = 50;
  // 추후 MoR(Lemon Squeezy / Gumroad 등) 체크아웃 URL 확정 시 아래 값만 채워 넣으면 즉시 실결제 연결 가능
  const PRO_CHECKOUT_URL = "";

  let durationSeconds = 25 * 60;
  let remainingSeconds = durationSeconds;
  let activeModeLabel = "Deep Focus (25m)";
  let timerId = null;

  let audioCtx = null;
  let noiseNode = null;
  let gainNode = null;

  const timerDisplay = document.getElementById("timer-display");
  const startPauseBtn = document.getElementById("start-pause-btn");
  const resetBtn = document.getElementById("reset-btn");
  const modeButtons = document.querySelectorAll(".mode-btn");
  const customModeBtn = document.getElementById("custom-mode-btn");
  const customMinutesLabel = document.getElementById("custom-minutes-label");
  const customMinutesInput = document.getElementById("custom-minutes-input");
  const applyCustomBtn = document.getElementById("apply-custom-btn");
  const exportCsvBtn = document.getElementById("export-csv-btn");
  const ambientSelect = document.getElementById("ambient-select");
  const volumeSlider = document.getElementById("volume-slider");
  const taskForm = document.getElementById("task-form");
  const taskInput = document.getElementById("task-input");
  const taskList = document.getElementById("task-list");
  const completedCountEl = document.getElementById("completed-count");
  const clearCompletedBtn = document.getElementById("clear-completed-btn");
  const planBadge = document.getElementById("plan-badge");

  const proCtaBtn = document.getElementById("pro-cta-btn");
  const proModal = document.getElementById("pro-modal");
  const proCheckoutBtn = document.getElementById("pro-checkout-btn");
  const proCloseBtn = document.getElementById("pro-close-btn");
  const proFeedback = document.getElementById("pro-feedback");

  function clampMinutes(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return 45;
    return Math.min(180, Math.max(1, Math.floor(num)));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return { tasks: [], completedSessions: 0, customMinutes: 45, proUnlocked: false };
      }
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
            .map((item) => ({
              id: item.id,
              text: item.text,
              done: item.done,
              createdAt: typeof item.createdAt === "string" ? item.createdAt : ""
            }))
        : [];
      const safeSessions =
        typeof parsed.completedSessions === "number" &&
        Number.isFinite(parsed.completedSessions) &&
        parsed.completedSessions >= 0
          ? Math.floor(parsed.completedSessions)
          : 0;
      const safeCustomMinutes = clampMinutes(parsed.customMinutes ?? 45);
      const safeProUnlocked = Boolean(parsed.proUnlocked);

      return {
        tasks: safeTasks,
        completedSessions: safeSessions,
        customMinutes: safeCustomMinutes,
        proUnlocked: safeProUnlocked
      };
    } catch {
      return { tasks: [], completedSessions: 0, customMinutes: 45, proUnlocked: false };
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }

  function syncProUi() {
    if (customMinutesLabel) {
      customMinutesLabel.textContent = String(state.customMinutes);
    }
    if (customMinutesInput) {
      customMinutesInput.value = String(state.customMinutes);
    }
    if (planBadge) {
      planBadge.textContent = state.proUnlocked
        ? "Pro Lifetime • Local-First"
        : "Zero-Tracking • Local-First";
    }
    if (exportCsvBtn) {
      exportCsvBtn.textContent = state.proUnlocked ? "Export CSV" : "Export CSV (Pro)";
    }
    if (proCtaBtn) {
      proCtaBtn.textContent = state.proUnlocked ? "Pro Active" : "Unlock Pro Features";
    }
  }

  function openProModal(messageText) {
    if (proFeedback && messageText) {
      proFeedback.textContent = messageText;
    }
    if (proModal && typeof proModal.showModal === "function") {
      proModal.showModal();
    }
  }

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

  function escapeCsvField(val) {
    const str = String(val ?? "");
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  function exportSessionCsv() {
    const exportedAt = new Date().toISOString();
    const plannedMinutes = Math.round(durationSeconds / 60);
    const rows = [
      [
        "exported_at_utc",
        "active_mode",
        "planned_minutes",
        "completed_sessions",
        "task_status",
        "task_created_utc",
        "task_outcome"
      ]
        .map(escapeCsvField)
        .join(",")
    ];

    if (state.tasks.length === 0) {
      rows.push(
        [
          exportedAt,
          activeModeLabel,
          plannedMinutes,
          state.completedSessions,
          "session_summary",
          "",
          "No queue tasks recorded"
        ]
          .map(escapeCsvField)
          .join(",")
      );
    } else {
      state.tasks.forEach((task) => {
        rows.push(
          [
            exportedAt,
            activeModeLabel,
            plannedMinutes,
            state.completedSessions,
            task.done ? "completed" : "pending",
            task.createdAt || "",
            task.text
          ]
            .map(escapeCsvField)
            .join(",")
        );
      });
    }

    const csvContent = `\uFEFF${rows.join("\n")}`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pulseflow-log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function activateCustomMode() {
    modeButtons.forEach((b) => b.classList.remove("active"));
    if (customModeBtn) {
      customModeBtn.classList.add("active");
    }
    stopTimer();
    activeModeLabel = `Custom (${state.customMinutes}m)`;
    durationSeconds = state.customMinutes * 60;
    remainingSeconds = durationSeconds;
    renderTimer();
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
      if (btn.dataset.custom === "true") {
        if (!state.proUnlocked) {
          openProModal("Custom focus intervals are a Pro Lifetime feature. Unlock below to use.");
          return;
        }
        activateCustomMode();
        return;
      }

      modeButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      stopTimer();
      const mins = Number(btn.dataset.minutes) || 25;
      activeModeLabel = btn.textContent ? btn.textContent.trim() : `${mins}m`;
      durationSeconds = mins * 60;
      remainingSeconds = durationSeconds;
      renderTimer();
    });
  });

  if (applyCustomBtn) {
    applyCustomBtn.addEventListener("click", () => {
      if (!state.proUnlocked) {
        openProModal("Set custom timer intervals (1–180m) with Pro Lifetime.");
        return;
      }
      state.customMinutes = clampMinutes(customMinutesInput ? customMinutesInput.value : 45);
      saveState();
      syncProUi();
      activateCustomMode();
    });
  }

  if (exportCsvBtn) {
    exportCsvBtn.addEventListener("click", () => {
      if (!state.proUnlocked) {
        openProModal("Exporting CSV focus & task logs is included in Pro Lifetime.");
        return;
      }
      exportSessionCsv();
    });
  }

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
      done: false,
      createdAt: new Date().toISOString()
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

  if (proCtaBtn) {
    proCtaBtn.addEventListener("click", () => {
      openProModal(
        state.proUnlocked
          ? "Pro Lifetime is active in this browser."
          : "One-time $9 early-bird lifetime access. Zero recurring fees."
      );
    });
  }

  if (proCloseBtn && proModal) {
    proCloseBtn.addEventListener("click", () => {
      proModal.close();
    });
  }

  if (proCheckoutBtn) {
    proCheckoutBtn.addEventListener("click", () => {
      if (PRO_CHECKOUT_URL) {
        window.open(PRO_CHECKOUT_URL, "_blank", "noopener,noreferrer");
        return;
      }
      state.proUnlocked = true;
      saveState();
      syncProUi();
      if (proFeedback) {
        proFeedback.textContent = "Pro preview unlocked locally! Custom timer & CSV export are now active.";
      }
    });
  }

  syncProUi();
  renderTimer();
  renderTasks();
})();
