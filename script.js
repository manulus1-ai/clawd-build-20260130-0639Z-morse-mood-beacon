/* Morse Mood Beacon — no deps, tiny shareable Morse player */

const $ = (sel) => document.querySelector(sel);

const msgEl = $("#msg");
const wpmEl = $("#wpm");
const freqEl = $("#freq");
const loopEl = $("#loop");

const wpmLabel = $("#wpmLabel");
const freqLabel = $("#freqLabel");

const btnPlay = $("#play");
const btnStop = $("#stop");
const btnCopy = $("#copy");
const btnCopyText = $("#copyText");

const beaconEl = $("#beacon");
const morseOut = $("#morseOut");
const statusPill = $("#statusPill");
const timeHint = $("#timeHint");
const noveltyBadgeEl = $("#noveltyBadge");

// Basic ITU mapping (subset, practical)
const MORSE = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..", J: ".---",
  K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...", T: "-",
  U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..",
  0: "-----", 1: ".----", 2: "..---", 3: "...--", 4: "....-", 5: ".....", 6: "-....", 7: "--...", 8: "---..", 9: "----.",
  ".": ".-.-.-", ",": "--..--", "?": "..--..", "!": "-.-.--", ":": "---...", ";": "-.-.-.", "=": "-...-",
  "/": "-..-.", "(": "-.--.", ")": "-.--.-", "@": ".--.-.", "&": ".-...", "-": "-....-", "_": "..--.-",
};

function sanitizeText(s){
  return (s || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function textToMorse(text){
  const t = sanitizeText(text).toUpperCase();
  if (!t) return { pretty: "—", tokens: [] };

  const words = t.split(" ");
  const tokens = [];
  const prettyWords = [];

  for (const w of words){
    const letters = [];
    for (const ch of w){
      const code = MORSE[ch];
      if (!code) continue;
      letters.push(code);
      tokens.push({ kind: "letter", code });
    }
    if (letters.length) prettyWords.push(letters.join(" "));
    tokens.push({ kind: "wordGap" });
  }

  // drop trailing word gap
  while (tokens.length && tokens[tokens.length-1].kind === "wordGap") tokens.pop();

  const pretty = prettyWords.length ? prettyWords.join(" / ") : "—";
  return { pretty, tokens };
}

function unitMsFromWpm(wpm){
  // Standard: 1 dot = 1200ms / WPM (PARIS)
  return Math.round(1200 / Math.max(1, wpm));
}

let audioCtx = null;
let osc = null;
let gain = null;
let running = false;
let stopFlag = false;

function ensureAudio(){
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  osc = audioCtx.createOscillator();
  gain = audioCtx.createGain();
  osc.type = "sine";
  gain.gain.value = 0.0001;
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
}

function setStatus(text, state){
  statusPill.textContent = text;
  statusPill.style.borderColor = state === "on" ? "rgba(52,211,153,.55)" : state === "warn" ? "rgba(251,191,36,.55)" : "rgba(255,255,255,.14)";
}

function sleep(ms){
  return new Promise(res => setTimeout(res, ms));
}

async function keyDown(ms){
  // light + sound ON
  beaconEl.classList.add("on");
  if (gain) gain.gain.value = 0.05;
  await sleep(ms);
  // OFF
  beaconEl.classList.remove("on");
  if (gain) gain.gain.value = 0.0001;
}

async function gap(ms){
  // ensure OFF
  beaconEl.classList.remove("on");
  if (gain) gain.gain.value = 0.0001;
  await sleep(ms);
}

async function playOnce(){
  const msg = sanitizeText(msgEl.value);
  const wpm = parseInt(wpmEl.value, 10);
  const freq = parseInt(freqEl.value, 10);
  const loop = loopEl.value === "on";

  const { tokens } = textToMorse(msg);
  if (!tokens.length){
    setStatus("Type something", "warn");
    return;
  }

  ensureAudio();
  if (audioCtx.state === "suspended") {
    try { await audioCtx.resume(); } catch (_) {}
  }
  osc.frequency.value = freq;

  const unit = unitMsFromWpm(wpm);
  timeHint.textContent = `dot=${unit}ms`;

  running = true;
  stopFlag = false;
  btnPlay.disabled = true;
  btnStop.disabled = false;
  setStatus("Playing", "on");

  // Sequence rules:
  // dot: 1u ON
  // dash: 3u ON
  // intra-symbol gap: 1u OFF
  // letter gap: 3u OFF (but we already did 1u after symbol, so add 2u)
  // word gap: 7u OFF (but we already did letter gap logic; easiest: explicit 7u)

  while (true){
    for (const t of tokens){
      if (stopFlag) break;

      if (t.kind === "wordGap") {
        await gap(unit * 7);
        continue;
      }

      const code = t.code;
      for (let i = 0; i < code.length; i++){
        if (stopFlag) break;
        const sym = code[i];
        if (sym === ".") await keyDown(unit * 1);
        if (sym === "-") await keyDown(unit * 3);
        if (stopFlag) break;
        // intra-symbol gap (only if not last symbol)
        if (i !== code.length - 1) await gap(unit * 1);
      }

      if (stopFlag) break;
      // letter gap: 3u
      await gap(unit * 3);
    }

    if (stopFlag) break;
    if (!loop) break;

    setStatus("Looping", "on");
    await gap(unit * 10);
  }

  running = false;
  btnPlay.disabled = false;
  btnStop.disabled = true;
  setStatus("Idle", "off");
  timeHint.textContent = "·";
  beaconEl.classList.remove("on");
  if (gain) gain.gain.value = 0.0001;
}

function stop(){
  stopFlag = true;
  setStatus("Stopping…", "warn");
}

function updateMorseUI(){
  const { pretty } = textToMorse(msgEl.value);
  morseOut.textContent = pretty;
  renderNoveltyBadge();
}

function encodeState(){
  const msg = sanitizeText(msgEl.value);
  const wpm = parseInt(wpmEl.value, 10);
  const freq = parseInt(freqEl.value, 10);
  const loop = loopEl.value === "on" ? 1 : 0;
  const params = new URLSearchParams();
  if (msg) params.set("m", btoa(unescape(encodeURIComponent(msg))).replaceAll("=", ""));
  params.set("w", String(wpm));
  params.set("f", String(freq));
  params.set("l", String(loop));
  return params;
}

function decodeState(){
  const p = new URLSearchParams(location.search);
  const m = p.get("m");
  const w = p.get("w");
  const f = p.get("f");
  const l = p.get("l");

  if (m){
    try {
      const padded = m + "===".slice((m.length + 3) % 4);
      const txt = decodeURIComponent(escape(atob(padded)));
      msgEl.value = txt;
    } catch (_) {}
  }
  if (w) wpmEl.value = String(Math.max(5, Math.min(30, parseInt(w, 10) || 16)));
  if (f) freqEl.value = String(Math.max(320, Math.min(980, parseInt(f, 10) || 650)));
  if (l) loopEl.value = (parseInt(l, 10) ? "on" : "off");
}

function renderNoveltyBadge(){
  const msg = sanitizeText(msgEl.value) || "(empty)";
  const wpm = parseInt(wpmEl.value, 10);
  const freq = parseInt(freqEl.value, 10);

  // simple deterministic "aura" from message
  let h = 2166136261;
  const s = `${msg}|${wpm}|${freq}`;
  for (let i=0;i<s.length;i++){
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hue = Math.abs(h % 360);

  noveltyBadgeEl.innerHTML = `Aura: <strong style="color:hsl(${hue} 85% 72%)">hsl(${hue} 85% 72%)</strong> · share link encodes your beacon`; 
}

function syncLabels(){
  wpmLabel.textContent = wpmEl.value;
  freqLabel.textContent = freqEl.value;
}

function copyLink(){
  const u = new URL(location.href);
  u.search = encodeState().toString();
  navigator.clipboard.writeText(u.toString()).then(() => {
    setStatus("Link copied", "on");
    setTimeout(() => { if (!running) setStatus("Idle", "off"); }, 900);
  }).catch(() => {
    setStatus("Copy failed", "warn");
  });
}

function copyMorse(){
  navigator.clipboard.writeText(morseOut.textContent).then(() => {
    setStatus("Morse copied", "on");
    setTimeout(() => { if (!running) setStatus("Idle", "off"); }, 900);
  }).catch(() => setStatus("Copy failed", "warn"));
}

// events
btnPlay.addEventListener("click", () => playOnce());
btnStop.addEventListener("click", () => stop());
btnCopy.addEventListener("click", () => copyLink());
btnCopyText.addEventListener("click", () => copyMorse());

[msgEl, wpmEl, freqEl, loopEl].forEach(el => {
  el.addEventListener("input", () => {
    syncLabels();
    updateMorseUI();
    // keep URL lightweight but reflect settings
    const u = new URL(location.href);
    u.search = encodeState().toString();
    history.replaceState(null, "", u.toString());
  });
});

window.addEventListener("keydown", (e) => {
  if (e.key === " "){
    e.preventDefault();
    if (running) stop(); else playOnce();
  }
});

// init
syncLabels();
decodeState();
updateMorseUI();
setStatus("Idle", "off");

// if URL has message, reflect it
try{
  const u = new URL(location.href);
  if (u.search) history.replaceState(null, "", u.toString());
}catch(_){ }
