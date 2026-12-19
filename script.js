const setupView = document.querySelector("#setup");
const timerView = document.querySelector("#timer");
const timerForm = document.querySelector("#timer-form");
const stepsView = document.querySelector("#steps");
const addStepButton = document.querySelector("#add-step");
const formError = document.querySelector("#form-error");
const clock = document.querySelector("#clock");
const status = document.querySelector("#status");
const stopButton = document.querySelector("#stop-button");
const resetButton = document.querySelector("#reset-button");
const timerResetButton = document.querySelector("#timer-reset-button");
const pauseButton = document.querySelector("#pause-button");
const startButton = document.querySelector(".start-button");
const fullscreenButtons = document.querySelectorAll("#setup-fullscreen, #timer-fullscreen");
const soundToggle = document.querySelector("#sound-toggle");
const timerSoundToggle = document.querySelector("#timer-sound-toggle");
const soundLabel = document.querySelector("#sound-label");
const timerSoundLabel = document.querySelector("#timer-sound-label");
const shareView = document.querySelector("#share");
const shareLink = document.querySelector("#share-link");

let timerInterval = null;
let endTime = 0;
let totalSeconds = 0;
let pausedMilliseconds = null;
let activeSteps = [];
let wakeLock = null;
let audioContext = null;
let alarmPlayed = false;
let activeChimeNodes = [];
let soundEnabled = true;

try {
  soundEnabled = localStorage.getItem("traffictimer-sound") !== "off";
} catch {
  soundEnabled = true;
}

const presetColors = ["#08784a", "#e3ad16", "#c73735", "#1976d2", "#8e44ad", "#e85d04", "#00a6a6"];
let nextStepId = 0;

function formatInputDigits(digits) {
  const padded = digits.replace(/\D/g, "").slice(-6).padStart(6, "0");
  return `${padded.slice(0, 2)}:${padded.slice(2, 4)}:${padded.slice(4, 6)}`;
}

function setTimeInputDigits(input, digits, replace = false) {
  const incomingDigits = digits.replace(/\D/g, "");
  const currentDigits = replace || input.dataset.replaceOnNext === "true"
    ? ""
    : input.dataset.rawDigits || "";
  const nextDigits = `${currentDigits}${incomingDigits}`.slice(-6);

  input.dataset.rawDigits = nextDigits;
  input.dataset.replaceOnNext = "false";
  input.value = formatInputDigits(nextDigits);
}

function removeLastInputDigit(input) {
  const currentDigits = input.dataset.replaceOnNext === "true"
    ? ""
    : input.dataset.rawDigits || "";
  const nextDigits = currentDigits.slice(0, -1);

  input.dataset.rawDigits = nextDigits;
  input.dataset.replaceOnNext = "false";
  input.value = formatInputDigits(nextDigits);
}

function initializeTimeInput(input) {
    input.value = formatInputDigits(input.value);
    input.dataset.rawDigits = input.value.replace(/\D/g, "");
    input.dataset.replaceOnNext = "true";

    input.addEventListener("beforeinput", (event) => {
      if (event.inputType === "deleteContentBackward") {
        event.preventDefault();
        removeLastInputDigit(input);
        return;
      }

      if (event.inputType === "deleteContentForward") {
        event.preventDefault();
        setTimeInputDigits(input, "", true);
        return;
      }

      if (event.inputType.startsWith("insert") && event.inputType !== "insertFromPaste") {
        event.preventDefault();
        setTimeInputDigits(input, event.data || "");
      }
    });

    input.addEventListener("paste", (event) => {
      event.preventDefault();
      setTimeInputDigits(input, event.clipboardData.getData("text"), true);
    });

    input.addEventListener("blur", () => {
      input.dataset.replaceOnNext = "true";
    });
}

function addStep(time = "00:00:00", color = presetColors[stepsView.children.length % presetColors.length]) {
  const id = ++nextStepId;
  const row = document.createElement("div");
  row.className = "step-row";
  row.innerHTML = `<div class="step-top"><span class="step-number"></span><button class="remove-step" type="button" aria-label="Remove step">×</button></div><div class="step-controls"><label class="field step-time"><span>Time remaining</span><input type="text" inputmode="numeric" autocomplete="off" value="${formatInputDigits(time)}" aria-label="Step time remaining"></label><div class="step-colors" aria-label="Step color"><div class="presets"></div><label class="custom-color" title="Custom color"><input type="color" aria-label="Custom step color" value="${color}"><span>Custom</span></label></div></div>`;
  row.dataset.id = id;
  stepsView.append(row);
  const timeInput = row.querySelector(".step-time input");
  initializeTimeInput(timeInput);
  const presets = row.querySelector(".presets");
  presetColors.forEach((preset, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "preset";
    button.style.backgroundColor = preset;
    button.title = `Preset color ${index + 1}`;
    button.setAttribute("aria-label", button.title);
    button.dataset.color = preset;
    button.addEventListener("click", () => selectColor(row, preset));
    presets.append(button);
  });
  row.querySelector('input[type="color"]').addEventListener("input", (event) => selectColor(row, event.target.value));
  row.querySelector(".remove-step").addEventListener("click", () => {
    row.remove();
    renumberSteps();
  });
  selectColor(row, color);
  renumberSteps();
  return row;
}

function selectColor(row, color) {
  row.dataset.color = color;
  row.querySelector('input[type="color"]').value = color;
  row.querySelectorAll(".preset").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.color === color));
  });
}

function renumberSteps() {
  [...stepsView.children].forEach((row, index) => {
    row.querySelector(".step-number").textContent = `Step ${index + 1}`;
    row.querySelector(".step-time span").textContent = index === 0 ? "Total time" : "Time remaining";
    row.querySelector(".remove-step").disabled = stepsView.children.length === 1;
  });
}

function parseTime(value) {
  const cleanValue = value.trim();

  if (/^\d+$/.test(cleanValue)) {
    return Number(cleanValue) * 60;
  }

  const parts = cleanValue.split(":");
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) {
    return null;
  }

  const numbers = parts.map(Number);
  if (numbers.some((number) => !Number.isSafeInteger(number))) {
    return null;
  }

  if (numbers.length === 2) {
    return numbers[0] * 60 + numbers[1];
  }

  return numbers[0] * 3600 + numbers[1] * 60 + numbers[2];
}

function formatTime(seconds, showHours) {
  const isNegative = seconds < 0;
  const absoluteSeconds = Math.abs(seconds);
  const hours = Math.floor(absoluteSeconds / 3600);
  const minutes = Math.floor((absoluteSeconds % 3600) / 60);
  const remainingSeconds = absoluteSeconds % 60;
  const sign = isNegative ? "−" : "";

  if (showHours || hours > 0) {
    return `${sign}${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
  }

  return `${sign}${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function setColorState(secondsRemaining) {
  timerView.classList.remove("is-overdue");

  if (secondsRemaining < 0) {
    timerView.style.backgroundColor = "";
    timerView.style.color = "";
    timerView.classList.add("is-overdue");
    status.textContent = "Overtime";
  } else {
    const step = activeSteps.findLast((item) => secondsRemaining <= item.at);
    timerView.style.backgroundColor = step.color;
    timerView.style.color = step.textColor;
    timerView.style.setProperty("--step-color", step.color);
    status.textContent = "Time remaining";
  }
}

function armAudio() {
  if (!soundEnabled) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;

  if (!audioContext) {
    audioContext = new AudioContextClass();
  }

  if (audioContext.state === "suspended") {
    audioContext.resume();
  }
}

function stopCompletionChime() {
  activeChimeNodes.forEach((oscillator) => {
    try {
      oscillator.stop();
      oscillator.disconnect();
    } catch {
      // The oscillator may already have ended naturally.
    }
  });
  activeChimeNodes = [];
}

function playCompletionChime() {
  if (!soundEnabled || !audioContext) return;

  stopCompletionChime();
  const startAt = audioContext.currentTime;
  const notes = [
    { frequency: 523.25, offset: 0 },
    { frequency: 659.25, offset: 1.2 },
    { frequency: 783.99, offset: 2.4 },
    { frequency: 659.25, offset: 3.6 },
    { frequency: 587.33, offset: 4.8 },
    { frequency: 698.46, offset: 6 },
    { frequency: 783.99, offset: 7.2 },
    { frequency: 659.25, offset: 8.4 },
  ];

  notes.forEach(({ frequency, offset }) => {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const noteStart = startAt + offset;
    const noteEnd = Math.min(noteStart + 1.6, startAt + 10);

    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, noteStart);
    gain.gain.setValueAtTime(0.0001, noteStart);
    gain.gain.exponentialRampToValueAtTime(0.11, noteStart + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    activeChimeNodes.push(oscillator);
    oscillator.addEventListener("ended", () => {
      activeChimeNodes = activeChimeNodes.filter((node) => node !== oscillator);
    }, { once: true });
    oscillator.start(noteStart);
    oscillator.stop(noteEnd);
  });
}

function updateSoundControls(enabled) {
  soundEnabled = enabled;
  soundToggle.checked = enabled;
  timerSoundToggle.checked = enabled;
  soundLabel.textContent = enabled ? "Sound on" : "Sound off";
  timerSoundLabel.textContent = enabled ? "Sound on" : "Sound off";
  try {
    localStorage.setItem("traffictimer-sound", enabled ? "on" : "off");
  } catch {
    // The setting still works for this session when storage is unavailable.
  }

  if (enabled) {
    armAudio();
  } else {
    stopCompletionChime();
  }
}

function updateTimer() {
  const millisecondsRemaining = pausedMilliseconds ?? endTime - Date.now();
  const secondsRemaining = millisecondsRemaining >= 0
    ? Math.ceil(millisecondsRemaining / 1000)
    : -Math.floor(Math.abs(millisecondsRemaining) / 1000);
  const showHours = Math.abs(secondsRemaining) >= 3600;

  clock.textContent = formatTime(secondsRemaining, showHours);
  clock.classList.toggle("has-hours", showHours);
  clock.classList.toggle("is-negative", secondsRemaining < 0);
  clock.dateTime = secondsRemaining >= 0 ? `PT${secondsRemaining}S` : `-PT${Math.abs(secondsRemaining)}S`;
  setColorState(secondsRemaining);
  if (pausedMilliseconds !== null) status.textContent = "Paused";

  if (secondsRemaining === 0 && !alarmPlayed && pausedMilliseconds === null) {
    alarmPlayed = true;
    playCompletionChime();
  }

}

async function requestWakeLock() {
  if (!("wakeLock" in navigator)) return;

  try {
    wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    wakeLock = null;
  }
}

async function releaseWakeLock() {
  if (!wakeLock) return;
  await wakeLock.release();
  wakeLock = null;
}

function validateTimes() {
  const rows = [...stepsView.children];
  const steps = rows.map((row, index) => ({
    at: parseTime(row.querySelector(".step-time input").value),
    color: row.dataset.color,
  }));
  const total = steps[0].at;

  if (total === null || steps.some((step) => step.at === null)) {
    return { error: "Enter a valid HH:MM:SS value for each time." };
  }

  if (total <= 0) {
    return { error: "Total time must be greater than zero." };
  }

  if (steps.some((step, index) => index > 0 && (step.at < 0 || step.at >= steps[index - 1].at))) {
    return { error: "Each step must start with less time remaining than the previous step." };
  }

  return { total, steps };
}

function readableTextColor(hex) {
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const luminance = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * luminance[0] + 0.7152 * luminance[1] + 0.0722 * luminance[2] > 0.32 ? "#171815" : "#ffffff";
}

function publishTimer() {
  if (location.protocol === "file:") return;
  const remainingMs = pausedMilliseconds ?? endTime - Date.now();
  fetch("/api/timer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ active: totalSeconds > 0, paused: pausedMilliseconds !== null, remainingMs, steps: activeSteps.map(({ at, color }) => ({ at, color })) }),
  }).catch(() => {});
}

async function loadShareLink() {
  if (location.protocol === "file:") return;
  try {
    const response = await fetch("/api/share");
    if (!response.ok) return;
    const { url } = await response.json();
    shareLink.href = url;
    shareLink.textContent = url;
    document.querySelector("#share-qr").src = "/qr.svg";
    shareView.hidden = false;
  } catch {
    shareView.hidden = true;
  }
}

function startTimer(event) {
  event.preventDefault();
  if (totalSeconds > 0) {
    setupView.hidden = true;
    timerView.hidden = false;
    updateTimer();
    return;
  }

  const result = validateTimes();

  if (result.error) {
    formError.textContent = result.error;
    return;
  }

  formError.textContent = "";
  armAudio();
  alarmPlayed = false;
  activeSteps = result.steps.map((step) => ({ ...step, textColor: readableTextColor(step.color) }));
  totalSeconds = result.total;
  pausedMilliseconds = null;
  timerView.classList.remove("is-paused");
  endTime = Date.now() + totalSeconds * 1000;
  setupView.hidden = true;
  timerView.hidden = false;
  startButton.textContent = "Back to Timer";
  resetButton.disabled = false;
  updateTimer();
  timerInterval = window.setInterval(updateTimer, 200);
  requestWakeLock();
  publishTimer();
}

function returnToSetup() {
  timerView.hidden = true;
  setupView.hidden = false;
  stepsView.querySelector(".step-time input").focus();
}

function resetTimer() {
  if (totalSeconds === 0) return;
  stopCompletionChime();
  alarmPlayed = false;
  pausedMilliseconds = null;
  timerView.classList.remove("is-paused");
  endTime = Date.now() + totalSeconds * 1000;
  pauseButton.setAttribute("aria-label", "Pause timer");
  pauseButton.title = "Pause timer";
  pauseButton.querySelector(".pause-icon").textContent = "Ⅱ";
  pauseButton.querySelector(".pause-label").textContent = "Pause";
  if (timerInterval === null) timerInterval = window.setInterval(updateTimer, 200);
  setupView.hidden = true;
  timerView.hidden = false;
  requestWakeLock();
  updateTimer();
  publishTimer();
}

function togglePause() {
  if (pausedMilliseconds === null) {
    pausedMilliseconds = endTime - Date.now();
    timerView.classList.add("is-paused");
    window.clearInterval(timerInterval);
    timerInterval = null;
    stopCompletionChime();
    releaseWakeLock();
    pauseButton.setAttribute("aria-label", "Resume timer");
    pauseButton.title = "Resume timer";
    pauseButton.querySelector(".pause-icon").textContent = "▶";
    pauseButton.querySelector(".pause-label").textContent = "Resume";
  } else {
    endTime = Date.now() + pausedMilliseconds;
    pausedMilliseconds = null;
    timerView.classList.remove("is-paused");
    timerInterval = window.setInterval(updateTimer, 200);
    requestWakeLock();
    pauseButton.setAttribute("aria-label", "Pause timer");
    pauseButton.title = "Pause timer";
    pauseButton.querySelector(".pause-icon").textContent = "Ⅱ";
    pauseButton.querySelector(".pause-label").textContent = "Pause";
  }
  updateTimer();
  publishTimer();
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    formError.textContent = "Fullscreen is not available in this browser.";
  }
}

timerForm.addEventListener("submit", startTimer);
stopButton.addEventListener("click", returnToSetup);
resetButton.addEventListener("click", resetTimer);
timerResetButton.addEventListener("click", resetTimer);
pauseButton.addEventListener("click", togglePause);
fullscreenButtons.forEach((button) => button.addEventListener("click", toggleFullscreen));
soundToggle.addEventListener("change", () => updateSoundControls(soundToggle.checked));
timerSoundToggle.addEventListener("change", () => updateSoundControls(timerSoundToggle.checked));

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !timerView.hidden) {
    returnToSetup();
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !timerView.hidden && !wakeLock) {
    requestWakeLock();
  }
});

addStep("00:15:00", presetColors[0]);
addStep("00:10:00", presetColors[1]);
addStep("00:01:00", presetColors[2]);
addStepButton.addEventListener("click", () => addStep("00:00:00"));
updateSoundControls(soundEnabled);
loadShareLink();
