const timerView = document.querySelector("#timer");
const clock = document.querySelector("#clock");
const status = document.querySelector("#status");
let sharedTimer = { active: false };
let clockOffset = 0;

function readableTextColor(hex) {
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const values = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2] > 0.32 ? "#171815" : "#ffffff";
}

function render() {
  if (!sharedTimer.active) return;
  const milliseconds = sharedTimer.paused ? sharedTimer.remainingMs : sharedTimer.endTime - (Date.now() + clockOffset);
  const seconds = milliseconds >= 0 ? Math.ceil(milliseconds / 1000) : -Math.floor(Math.abs(milliseconds) / 1000);
  const absolute = Math.abs(seconds);
  const hours = Math.floor(absolute / 3600);
  const minutes = Math.floor((absolute % 3600) / 60);
  const remainder = absolute % 60;
  const showHours = hours > 0;
  clock.textContent = `${seconds < 0 ? "−" : ""}${showHours ? `${String(hours).padStart(2, "0")}:` : ""}${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
  clock.classList.toggle("has-hours", showHours);
  clock.classList.toggle("is-negative", seconds < 0);
  timerView.classList.toggle("is-overdue", seconds < 0);
  timerView.classList.toggle("is-paused", sharedTimer.paused);
  status.textContent = sharedTimer.paused ? "Paused" : seconds < 0 ? "Overtime" : "Time remaining";
  if (seconds < 0) {
    timerView.style.backgroundColor = "";
    timerView.style.color = "";
  } else {
    const step = sharedTimer.steps.findLast((item) => seconds <= item.at);
    timerView.style.backgroundColor = step.color;
    timerView.style.color = readableTextColor(step.color);
  }
}

async function refresh() {
  try {
    const response = await fetch("/api/timer", { cache: "no-store" });
    const next = await response.json();
    clockOffset = next.serverNow - Date.now();
    sharedTimer = next;
    if (!next.active) {
      status.textContent = "Waiting for timer";
      clock.textContent = "--:--";
      timerView.classList.remove("is-overdue", "is-paused");
      timerView.style.backgroundColor = "";
      timerView.style.color = "";
    } else {
      render();
    }
  } catch {
    status.textContent = "Connection lost";
  }
}

document.querySelector("#display-fullscreen").addEventListener("click", async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
});

refresh();
setInterval(refresh, 1000);
setInterval(render, 200);
