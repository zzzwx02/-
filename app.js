const DEFAULT_DURATION_MINUTES = 25;
const MIN_DURATION_MINUTES = 1;
const MAX_DURATION_MINUTES = 180;
const STORAGE_KEY = "local-pomodoro-today";
const WINDOW_NAME_PREFIX = "local-pomodoro-today:";
const ringCircumference = 2 * Math.PI * 96;
let memoryStats = null;

const elements = {
  panel: document.querySelector(".timer-panel"),
  time: document.querySelector("[data-testid='time-display']"),
  status: document.querySelector("[data-testid='status-label']"),
  note: document.querySelector("[data-testid='round-note']"),
  completedDuration: document.querySelector("[data-testid='completed-duration']"),
  duration: document.querySelector("[data-testid='duration-input']"),
  progress: document.querySelector("[data-testid='progress-ring']"),
  toggle: document.querySelector("[data-testid='toggle-button']"),
  toggleLabel: document.querySelector("[data-testid='toggle-label']"),
  toggleIcon: document.querySelector("[data-action='toggle'] .button-icon"),
  reset: document.querySelector("[data-testid='reset-button']"),
};

let timerId = null;
let expectedFinishAt = null;
let todayStats = loadTodayStats();
let totalSeconds = normalizeDurationMinutes(todayStats.durationMinutes) * 60;
let remainingSeconds = totalSeconds;

function readStoredStats() {
  if (memoryStats) return memoryStats;

  try {
    const storedValue = window.localStorage?.getItem(STORAGE_KEY);
    if (storedValue) return JSON.parse(storedValue);
  } catch {
    // Some local file previews block storage. Try the tab-scoped fallback below.
  }

  try {
    if (window.name?.startsWith(WINDOW_NAME_PREFIX)) {
      return JSON.parse(window.name.slice(WINDOW_NAME_PREFIX.length));
    }
  } catch {
    return null;
  }

  return null;
}

function writeStoredStats(stats) {
  memoryStats = stats;

  try {
    window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(stats));
    return;
  } catch {
    // Keep the timer usable even when a file preview blocks storage.
  }

  try {
    window.name = `${WINDOW_NAME_PREFIX}${JSON.stringify(stats)}`;
  } catch {
    // Memory state still keeps the current page working.
  }
}

function todayKey() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function loadTodayStats() {
  const parsed = readStoredStats();
  const durationMinutes = normalizeDurationMinutes(parsed?.durationMinutes);
  const isToday = parsed?.date === todayKey();
  const completedSeconds = isToday ? normalizeCompletedSeconds(parsed, durationMinutes) : 0;

  if (isToday && Number.isInteger(parsed.completed)) {
    return {
      date: parsed.date,
      completed: parsed.completed,
      completedSeconds,
      durationMinutes,
    };
  }

  return { date: todayKey(), completed: 0, completedSeconds, durationMinutes };
}

function saveTodayStats() {
  writeStoredStats(todayStats);
}

function refreshTodayStats() {
  if (todayStats.date !== todayKey()) {
    todayStats = {
      date: todayKey(),
      completed: 0,
      completedSeconds: 0,
      durationMinutes: normalizeDurationMinutes(todayStats.durationMinutes),
    };
    saveTodayStats();
  }
}

function normalizeCompletedSeconds(stats, durationMinutes) {
  if (Number.isFinite(stats?.completedSeconds) && stats.completedSeconds >= 0) {
    return stats.completedSeconds;
  }

  if (Number.isInteger(stats?.completed) && stats.completed > 0) {
    return stats.completed * durationMinutes * 60;
  }

  return 0;
}

function normalizeDurationMinutes(value) {
  const minutes = Number.parseInt(value, 10);

  if (!Number.isFinite(minutes)) {
    return DEFAULT_DURATION_MINUTES;
  }

  return Math.min(MAX_DURATION_MINUTES, Math.max(MIN_DURATION_MINUTES, minutes));
}

function applyDurationInput() {
  if (timerId || remainingSeconds !== totalSeconds) return;

  const durationMinutes = normalizeDurationMinutes(elements.duration.value);
  totalSeconds = durationMinutes * 60;
  remainingSeconds = totalSeconds;
  todayStats.durationMinutes = durationMinutes;
  saveTodayStats();
  render();
}

function formatTime(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatCompletedHours(completedSeconds) {
  const hours = completedSeconds / 3600;
  const rounded = Math.round(hours * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}h`;
}

function setProgress() {
  const elapsedRatio = (totalSeconds - remainingSeconds) / totalSeconds;
  const offset = ringCircumference * elapsedRatio;
  elements.progress.style.strokeDasharray = `${ringCircumference}`;
  elements.progress.style.strokeDashoffset = `${offset}`;
}

function render() {
  refreshTodayStats();
  const isRunning = Boolean(timerId);
  const isPaused = !isRunning && remainingSeconds < totalSeconds;

  elements.time.textContent = formatTime(remainingSeconds);
  elements.time.setAttribute("datetime", `PT${remainingSeconds}S`);
  elements.completedDuration.textContent = formatCompletedHours(todayStats.completedSeconds);
  elements.duration.disabled = isRunning || isPaused;
  if (document.activeElement !== elements.duration) {
    elements.duration.value = `${Math.round(totalSeconds / 60)}`;
  }
  elements.toggleLabel.textContent = isRunning ? "暂停" : isPaused ? "继续" : "开始";
  elements.toggleIcon.textContent = isRunning ? "Ⅱ" : "▶";
  elements.status.textContent = isRunning ? "正在专注" : isPaused ? "已暂停" : "准备专注";
  elements.note.textContent = isRunning
    ? "完成后会自动计入今天"
    : isPaused
      ? "继续后完成本轮"
      : "完成一轮后会自动计入今天";

  elements.panel.classList.toggle("is-running", isRunning);
  elements.panel.classList.toggle("is-complete", remainingSeconds === 0);
  setProgress();
}

function completeRound() {
  stopTimer();
  remainingSeconds = totalSeconds;
  todayStats.completed += 1;
  todayStats.completedSeconds += totalSeconds;
  saveTodayStats();
  render();

  elements.status.textContent = "本轮完成";
  elements.note.textContent = "很好，今天又多一轮专注";
  elements.panel.classList.add("is-complete");
}

function tick() {
  const secondsLeft = Math.max(0, Math.ceil((expectedFinishAt - Date.now()) / 1000));
  remainingSeconds = secondsLeft;
  render();

  if (secondsLeft <= 0) {
    completeRound();
  }
}

function startTimer() {
  if (timerId) return;

  if (remainingSeconds === totalSeconds) {
    applyDurationInput();
  }
  refreshTodayStats();
  expectedFinishAt = Date.now() + remainingSeconds * 1000;
  timerId = window.setInterval(tick, 250);
  tick();
}

function stopTimer() {
  if (!timerId) return;

  window.clearInterval(timerId);
  timerId = null;
  expectedFinishAt = null;
}

function pauseTimer() {
  stopTimer();
  render();
}

function resetTimer() {
  stopTimer();
  remainingSeconds = totalSeconds;
  render();
}

elements.toggle.addEventListener("click", () => {
  if (timerId) {
    pauseTimer();
    return;
  }

  startTimer();
});

elements.reset.addEventListener("click", resetTimer);
elements.duration.addEventListener("change", applyDurationInput);
elements.duration.addEventListener("blur", applyDurationInput);
elements.duration.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    elements.duration.blur();
  }
});

window.addEventListener("storage", () => {
  todayStats = loadTodayStats();
  render();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && timerId) {
    tick();
  }
});

saveTodayStats();
render();
