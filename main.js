var state = "0";
var inputs = {};
var ghostIterations = 25;
var currentVersion = 0.3;
var oldGameSpeed = 1;
var gameSpeed = 0;
var startFrame = 0;
var change = {};
var fps = 60;
var started = -1;
var mode = "record";
var ignoreInputs = false;
const logs = new Array(50).fill("");
const log = msg => {
  logs.shift();
  logs.push(String(msg));
  updateLogs();
}

// ===== TAS VIDEO EXPORT (WebCodecs + mp4-muxer) ===== // holy AI bro

var exportVideo = false;
var recordFps = 60;

var recording = false;
var recordCanvas = null;
var recordCtx = null;
var lastRecordTime = 0;
var prevPlayerSnapshot = null;
var currPlayerSnapshot = null;
var playbackEndFrame = null;

var videoEncoder = null;
var muxer = null;
var encodedFrameCount = 0;


// ------------------------------------------------------------
// Snapshot
// ------------------------------------------------------------

function snapshotFrame() {
  return {
    x: player.x,
    y: player.y,
    camx: camx,
    camy: camy,
    t: player.timePlayed
  };
}


// ------------------------------------------------------------
// WebCodecs
// ------------------------------------------------------------

function checkWebCodecsSupport() {
  if (typeof VideoEncoder === "undefined") {
    console.error(
      "[TAS export] WebCodecs (VideoEncoder) is not supported."
    );
    return false;
  }

  if (typeof VideoFrame === "undefined") {
    console.error(
      "[TAS export] VideoFrame is not supported."
    );
    return false;
  }

  return true;
}


function getAvcLevelHex(width, height) {
  const area = width * height;

  const levels = [
    { hex: "1f", maxArea: 921600 },
    { hex: "20", maxArea: 1310720 },
    { hex: "28", maxArea: 2097152 },
    { hex: "29", maxArea: 2228224 },
    { hex: "32", maxArea: 8912896 },
    { hex: "33", maxArea: 9437184 }
  ];

  for (const level of levels) {
    if (area <= level.maxArea)
      return level.hex;
  }

  return "34";
}


// ------------------------------------------------------------
// Recorder initialization
// ------------------------------------------------------------

async function initRecorder() {
  if (recording) {
    console.log(
      "[TAS export] recorder already initialized, skipping."
    );
    return;
  }

  if (!checkWebCodecsSupport()) {
    exportVideo = false;
    return;
  }

  recordCanvas = document.createElement("canvas");

  recordCanvas.width =
    window.innerWidth -
    (window.innerWidth % 2);

  recordCanvas.height =
    window.innerHeight -
    (window.innerHeight % 2);

  recordCtx = recordCanvas.getContext("2d");

  lastRecordTime = player.timePlayed;
  prevPlayerSnapshot = snapshotFrame();
  currPlayerSnapshot = snapshotFrame();
  encodedFrameCount = 0;

  console.log(
    "[TAS export] loading mp4-muxer..."
  );

  const {
    Muxer,
    ArrayBufferTarget
  } = await import(
    "https://unpkg.com/mp4-muxer@5.2.2/build/mp4-muxer.mjs"
  );

  muxer = new Muxer({
    target: new ArrayBufferTarget(),

    video: {
      codec: "avc",
      width: recordCanvas.width,
      height: recordCanvas.height
    },

    fastStart: "in-memory"
  });

  videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(
          chunk,
          meta
        );
      } catch (e) {
        console.error(
          "[TAS export] muxer.addVideoChunk threw:",
          e
        );
      }
    },

    error: (e) => {
      console.error(
        "[TAS export] VideoEncoder error:",
        e
      );
    }
  });

  const levelHex = getAvcLevelHex(
    recordCanvas.width,
    recordCanvas.height
  );

  videoEncoder.configure({
    codec: `avc1.4200${levelHex}`,
    width: recordCanvas.width,
    height: recordCanvas.height,
    bitrate: 5_000_000,
    framerate: recordFps
  });

  recording = true;

  console.log(
    "[TAS export] recorder initialized, target output fps:",
    recordFps
  );
}


// ------------------------------------------------------------
// Player rendering
// ------------------------------------------------------------

function drawInterpolatedPlayer(ctx, ix, iy) {
  let ratio =
    player.currentJumps /
    player.maxJumps;

  if (player.maxJumps === Infinity)
    ratio = 1;

  if (player.maxJumps === 0)
    ratio = 0;

  let fillStyle =
    `rgb(${255 - ratio * 255},0,${ratio * 255})`;

  if (options.darkMode) {
    fillStyle =
      `rgb(${255 - ratio * 255 * 0.75},` +
      `${255 * 0.25},` +
      `${ratio * 255 * 0.75 + 255 * 0.25})`;
  }

  if (player.isDead)
    fillStyle += "88";

  if (player.godMode) {
    fillStyle =
      godModeDeathIndicator
        ? "#00FF00"
        : "#FF00FF";
  }

  ctx.fillStyle = fillStyle;

  ctx.fillRect(
    Math.floor(ix),
    Math.floor(iy),
    playerSize,
    playerSize
  );
}


function drawRecordHUD(ctx) {
  const pad = 10;
  const lineHeight = 22;

  ctx.save();

  ctx.font = "bold 18px monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#000000CC";
  ctx.fillStyle = "#FFFFFF";

  const fpsText =
    `FPS: ${fps} (interpolated)`;

  const frameText =
    `Frame: ${frame}`;

  ctx.strokeText(
    fpsText,
    pad,
    pad
  );

  ctx.fillText(
    fpsText,
    pad,
    pad
  );

  ctx.strokeText(
    frameText,
    pad,
    pad + lineHeight
  );

  ctx.fillText(
    frameText,
    pad,
    pad + lineHeight
  );

  // now here is the part where I try to modify this myself because I want to distance from AI, and it didn't do this originally
  ctx.strokeText(message,pad,pad+2*lineHeight);
  ctx.fillText(message,pad,pad+2*lineHeight);
  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  ctx.font = "20px monospace";
  const timer = formatTime(player.timePlayed, false);
  ctx.fillText(timer,recordCanvas.width/2,10);
  const timerBranch = formatTime(player.branchTime, false);
  ctx.fillText(timerBranch,recordCanvas.width/2,30);

  ctx.restore();
}


// ------------------------------------------------------------
// Render + encode one interpolated output frame
// ------------------------------------------------------------

async function compositeFrame(interp) {
  const ctx = recordCtx;

  ctx.clearRect(
    0,
    0,
    recordCanvas.width,
    recordCanvas.height
  );

  const bgLayer = id("bgLayer");
  const levelLayer = id("levelLayer");
  // anti-smooth teleport because the AI couldn't do this for the video export feature
  if(Math.abs(currPlayerSnapshot.x-prevPlayerSnapshot.x)>60) {
    prevPlayerSnapshot = deepCopy(currPlayerSnapshot);
  }
  if(Math.abs(currPlayerSnapshot.y-prevPlayerSnapshot.y)>100) {
    prevPlayerSnapshot = deepCopy(currPlayerSnapshot);
  }
  const ix =
    prevPlayerSnapshot.x +
    (
      currPlayerSnapshot.x -
      prevPlayerSnapshot.x
    ) * interp;

  const iy =
    prevPlayerSnapshot.y +
    (
      currPlayerSnapshot.y -
      prevPlayerSnapshot.y
    ) * interp;

  const icamx =
    prevPlayerSnapshot.camx +
    (
      currPlayerSnapshot.camx -
      prevPlayerSnapshot.camx
    ) * interp;

  const icamy =
    prevPlayerSnapshot.camy +
    (
      currPlayerSnapshot.camy -
      prevPlayerSnapshot.camy
    ) * interp;

  ctx.fillStyle =
    document.body.style.backgroundColor ||
    "#FFFFFF";

  ctx.fillRect(
    0,
    0,
    recordCanvas.width,
    recordCanvas.height
  );

  if (bgLayer)
    ctx.drawImage(
      bgLayer,
      icamx,
      icamy
    );

  if (levelLayer)
    ctx.drawImage(
      levelLayer,
      icamx,
      icamy
    );

  drawInterpolatedPlayer(
    ctx,
    ix + icamx,
    iy + icamy
  );

  drawRecordHUD(ctx);

  const timestampUs =
    Math.round(
      (encodedFrameCount / recordFps) *
      1_000_000
    );

  const durationUs =
    Math.round(
      1_000_000 / recordFps
    );

  const vframe = new VideoFrame(
    recordCanvas,
    {
      timestamp: timestampUs,
      duration: durationUs
    }
  );

  const keyFrame =
    encodedFrameCount %
    (recordFps * 2) === 0;

  videoEncoder.encode(
    vframe,
    { keyFrame }
  );

  vframe.close();

  encodedFrameCount++;

  if (
    encodedFrameCount % 300 === 0
  ) {
    await videoEncoder.flush();

    console.log(
      "[TAS export] encoded",
      encodedFrameCount,
      "frames"
    );
  }
}


// ------------------------------------------------------------
// Start recording
// ------------------------------------------------------------

async function startPlaybackRecording() {
  if (
    !exportVideo ||
    mode !== "playback"
  )
    return;

  const frameNumbers =
    Object.keys(inputs)
      .map(Number)
      .filter(Number.isFinite);

  if (frameNumbers.length === 0) {
    console.warn(
      "[TAS export] No playback frames found."
    );
    return;
  }

  playbackEndFrame =
    Math.max(...frameNumbers);

  await initRecorder();
}


// ------------------------------------------------------------
// Recording tick
// ------------------------------------------------------------

async function recordTick() {
  if (
    !exportVideo ||
    mode !== "playback" ||
    !recording
  )
    return;

  prevPlayerSnapshot =
    currPlayerSnapshot;

  currPlayerSnapshot =
    snapshotFrame();

  const frameInterval =
    1000 / recordFps;

  while (
    lastRecordTime + frameInterval <=
    currPlayerSnapshot.t
  ) {
    lastRecordTime += frameInterval;

    const span =
      currPlayerSnapshot.t -
      prevPlayerSnapshot.t;

    const interp =
      span > 0
        ? Math.min(
          1,
          Math.max(
            0,
            (
              lastRecordTime -
              prevPlayerSnapshot.t
            ) / span
          )
        )
        : 1;

    await compositeFrame(interp);
  }

  if (
    frame >= playbackEndFrame
  ) {
    recording = false;
    await finishExport();
  }
}


// ------------------------------------------------------------
// Finish video
// ------------------------------------------------------------

async function finishExport() {
  if (!videoEncoder || !muxer)
    return;

  console.log(
    "[TAS export] playback finished. total frames encoded:",
    encodedFrameCount
  );

  await videoEncoder.flush();

  muxer.finalize();

  const { buffer } =
    muxer.target;

  console.log(
    "[TAS export] output buffer size:",
    `${(
      buffer.byteLength /
      1024 /
      1024
    ).toFixed(2)} MB`
  );

  const blob = new Blob(
    [buffer],
    { type: "video/mp4" }
  );

  const url =
    URL.createObjectURL(blob);

  const link =
    document.createElement("a");

  link.href = url;
  link.download =
    "tas_playback.mp4";

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);

  videoEncoder.close();

  videoEncoder = null;
  muxer = null;
  recordCanvas = null;
  recordCtx = null;

  console.log(
    "[TAS export] done — download triggered."
  );
}
// I sure love doing HTML in my JS, same for hardcoding literally EVERY position.
let uiHTML = `
    <style>
        #TasUI > code {
            z-index: 9999;
            font-weight: 900;
            width: 250px;
            position: absolute;
        }
        code {
            font-size: 12px;
            background-color:black;
            color: white;
        }
        #logs > code {
          word-wrap: break-word;
        }
    </style>
    <code style="top: 0px; left: 5px;">FPS: <span id="fps">60</span><br>Yippeeee :D<br><br><br><span id="message"></span></code>
    <code style="bottom: 0px; left: 5px;">X: <span id="x">0</span></code>
    <code style="bottom: 12px; left: 5px;">XV: <span id="xv">0</span></code>
    <code style="bottom: 24px; left: 5px;">Y: <span id="y">0</span></code>
    <code style="bottom: 36px; left: 5px;">YV: <span id="yv">0</span></code>
    <code style="bottom: 48px; left: 5px;">Frame: <span id="frame">0</span></code>
    <code style="bottom: 60px; left: 5px;">Controls: <span id="controls"></span></code>
    <code style="bottom: 72px; left: 5px;">State loaded: <span id="state">0</span></code>
    <code style="bottom: 280px; right: 5px;" id="logsHeader">Logs: </code>
    <div style="overflow-x: hidden; overflow-y:scroll;scrollbar-width: none;position: absolute; bottom: 0px; right:5px; width: 250px; height: 280px; background-color:black;"id = "logs"></div>
    <code style="bottom: 280px; right: 5px; background-color:#DDDDDD; color: black; display: none;" id="savesHeader">Save Manager: </code>
    <div style="overflow: auto;display: none; position: absolute; bottom: 0px; right:5px; width: 250px; height: 280px; background-color:#DDDDDD;"id = "saves">
      <button id="addsave">Add Save</button><button id="importsave">Import Save</button><button id="resetstate">Reset State</button><br>
    </div>`;
let TASui = document.createElement("div");
TASui.setAttribute("id", "TasUI")
TASui.innerHTML = uiHTML;
document.body.appendChild(TASui);
// I do not know how to make a good log system lol. This is why my personal version used console.
{
  const div = document.getElementById("logs");
  let str = "";
  for (let i = 0; i < logs.length; i++) {
    str += `<code id="log${i}"></code><br>`
  }
  document.getElementById("logs").innerHTML = str;
  div.scrollTop = div.scrollHeight;
}
function updateLogs() {
  const div = document.getElementById("logs");
  for (let i = 0; i < logs.length; i++) {
    document.getElementById(`log${i}`).textContent = logs[i];
  }
  div.scrollTop = div.scrollHeight;
}
function switchMenu() {
  const els = ["logsHeader", "savesHeader", "logs", "saves"];
  for (let el of els) {
    el = document.getElementById(el);
    el.style.display = el.style.display === "none" ? "block" : "none";
  }
}
let savesObj;
{
  let saves;
  try {
    saves = localStorage.getItem("saves");
    if (saves === null) {
      localStorage.setItem("saves", "{}");
      saves = "{}";
    }
  } catch (e) {
    log("Localstorage is nonfunctional. Check console.")
    console.error(e);
  }
  try {
    savesObj = JSON.parse(saves);
  } catch (e) {
    log("Save data may be corrupted. Check console.");
    console.error(e);
  }
}
function renderSave(name) {
  const p = document.createElement("p");
  p.textContent = name;
  const save = document.createElement("button");
  const load = document.createElement("button");
  const exp = document.createElement("button");
  const edit = document.createElement("button");
  const del = document.createElement("button");
  save.textContent = "save";
  load.textContent = "load";
  exp.textContent = "export";
  edit.textContent = "edit";
  del.textContent = "delete";
  save.onclick = function () {
    if (confirm(`Are you sure you want to save to ${name}?`)) {
      savesObj[name] = deepCopy(inputs);
      localStorage.setItem("saves", JSON.stringify(savesObj));
    }
  }
  load.onclick = async function () {
    if (confirm(`Are you sure you want to load ${name}?`)) {
      revert("initial", true);
      inputs = deepCopy(savesObj[name]);
      if (mode === "record") {
        ignoreInputs = true;
        await handleLoadOrExport();
        ignoreInputs = false;
      }
    }
  }
  exp.onclick = function () {
    navigator.clipboard.writeText(JSON.stringify(savesObj[name])).then(_ => {
      alert("Success!");
    }, r => {
      alert(`Failed to copy: ${r}`);
    });
  }
  del.onclick = function () {
    if (confirm(`Are you sure you want to delete ${name}?`)) {
      delete savesObj[name];
      save.remove();
      load.remove();
      exp.remove();
      edit.remove();
      del.remove();
      p.remove();
      localStorage.setItem("saves", JSON.stringify(savesObj));
    }
  }
  edit.onclick = function () {
    const input = prompt("Sorry for lack of edit box, what would you like to change this to?");
    if (input === null) return;
    if (input === "") return;
    try {
      const obj = JSON.parse(input);
      if (typeof obj !== "object") throw new Error();
      savesObj[name] = obj;
      localStorage.setItem("saves", JSON.stringify(savesObj));
    } catch (e) {
      alert("Failed, invalid JSON");
    }
  }
  const saves = document.getElementById("saves");
  saves.appendChild(p);
  saves.appendChild(save);
  saves.appendChild(load);
  saves.appendChild(exp);
  saves.appendChild(edit);
  saves.appendChild(del);
}
if (savesObj) {
  for (let name in savesObj) {
    renderSave(name);
  }
  document.getElementById("resetstate").onclick = function () {
    const warning = confirm("Are you sure you want to reset your state?");
    if(!warning) return;
    revert("initial",true);
    gameSpeed = 0;
    mode = "record";
  }
  document.getElementById("addsave").onclick = function () {
    let name = prompt("Name");
    if (name === null || name.trim() === "") {
      alert("Invalid name");
      return;
    }
    name = name.trim();
    if (name.length > 30) {
      alert("Bit long don'cha think? (max name length: 30)");
      return;
    }
    if (savesObj[name]) {
      alert("That name already exists, if you want to modify it, use edit.");
      return;
    }
    savesObj[name] = deepCopy(inputs);
    localStorage.setItem("saves", JSON.stringify(savesObj));
    renderSave(name);
  }
  document.getElementById("importsave").onclick = function () {
    let name = prompt("Name");
    if (name === null || name.trim() === "") {
      alert("Invalid name");
      return;
    }
    name = name.trim();
    if (name.length > 30) {
      alert("Bit long don'cha think? (max name length: 30)");
      return;
    }
    if (savesObj[name]) {
      alert("That name already exists, if you want to modify it, use edit.");
      return;
    }
    let data = prompt("inputs json");
    try {
      const obj = JSON.parse(data);
      if (typeof obj !== "object") throw new Error();
      savesObj[name] = obj;
      localStorage.setItem("saves", JSON.stringify(savesObj));
      renderSave(name);
    } catch (e) {
      alert("Failed, invalid JSON");
    }
  }
}
var player = {
  spawnPoint: newSave(),
  isDead: false,
  spawnDelay: 0,
  spawnTimer: 0,
  levelCoord: [0, 0],
  get currentLevel() {
    return worldMap[player.levelCoord[0]][player.levelCoord[1]];
  },
  x: 0,
  y: 0,
  xv: 0,
  yv: 0,
  g: 325,
  canWalljump: false,
  canJump: true,
  currentJumps: 0,
  maxJumps: 1,
  moveSpeed: 600,
  triggers: [],
  godMode: false,
  reachedHub: false,
  deaths: 0,
  timePlayed: 0,
  branchTime: 0,
  finalDeaths: 0,
  finalTimePlayed: 0,
  gameComplete: false
};
var control = {
  left: false,
  right: false,
  up: false,
  down: false,
  space: false,
  madeFirstInput: false
};
const hasHitbox = [1, 5, 11, 40];
const prefix = diff === "" ? "" : "../";
const music = {
  hub: initAudio(prefix + "audio/jap_hub.wav"),
  grav: initAudio(prefix + "audio/jap_grav.wav"),
  mj: initAudio(prefix + "audio/jap_mj.wav"),
  wj: initAudio(prefix + "audio/jap_wj.wav"),
  speed: initAudio(prefix + "audio/jap_speed.wav"),
  final: initAudio(prefix + "audio/jap_final.wav"),
  end: initAudio(prefix + "audio/jap_end.wav")
};
var currentlyPlaying = null;
function initAudio(url) {
  let a = new Audio(url);
  a.loop = true;
  a.volume = 0;
  return a;
}
var fadein = null;
var fadeout = null;
var toFadein = null;
function playAudio(target) {
  if (currentlyPlaying === target)
    return;
  if (currentlyPlaying) {
    if (fadeout) {
      fadeout.volume = 0;
      fadeout.pause();
      fadeout.currentTime = 0;
      fadeout = null;
    }
    fadeout = currentlyPlaying;
  }
  if (toFadein)
    clearTimeout(toFadein);
  if (target) {
    toFadein = setTimeout(function () {
      target.play();
      fadein = target;
      currentlyPlaying = target;
      toFadein = null;
    }, 2500);
  } else
    toFadein = null;
}
var controlEl = document.getElementById("controls");
function updateAudio() {
  switch (true) {
    case player.currentLevel === 8 || player.currentLevel === 9:
      playAudio(music.hub);
      break;
    case player.currentLevel >= 10 && player.currentLevel <= 27:
      playAudio(music.grav);
      break;
    case player.currentLevel >= 28 && player.currentLevel <= 45:
      playAudio(music.mj);
      break;
    case player.currentLevel >= 46 && player.currentLevel <= 64:
      playAudio(music.wj);
      break;
    case player.currentLevel >= 65 && player.currentLevel <= 76:
      playAudio(music.speed);
      break;
    case player.currentLevel >= 77 && player.currentLevel <= 87:
      playAudio(music.final);
      break;
    case player.currentLevel === 88:
      playAudio(music.end);
      break;
    default:
      playAudio(null);
  }
}
var audioInitDone = false;
function handlePress(key) {
  switch (key) {
    case "ArrowUp":
    case "KeyW":
    case "u":
      if (mode == "record")
        switch (change.u) {
          case undefined: // none
            change.u = 1;
            break;
          case 0: // r
            change.u = 2;
            break;
          case 1: // p
            return; // invalid case, double press
          case 2: // rp
            return; // invalid, double press
        }
      control.up = true;
      control.madeFirstInput = true;
      break;
    case "ArrowLeft":
    case "KeyA":
    case "l":
      if (mode == "record" && control.left !== true)
        change.l = 1;
      control.left = true;
      control.madeFirstInput = true;
      break;
    case "ArrowRight":
    case "KeyD":
    case "r":
      if (mode == "record" && control.right !== true)
        change.r = 1;
      control.right = true;
      control.madeFirstInput = true;
      break;
    case "Delete":
      if (mode == "record")
        change[key] = 1;
      // just... why?
      wipeSave();
      break;
    case "KeyR":
    case "R":
      if (mode == "record")
        change.R = 1; // capital R
      player.isDead = true;
      player.spawnTimer = 0;
      break;
    case "KeyC":
      openInfo();
      // f### you, KeyC, no TAS
      break;
    default:
      break;
  }
  let text = "";
  for (let c of ["left", "up", "right"]) {
    if (control[c]) {
      text += c.slice(0, 1);
    } else {
      text += "&nbsp;";
    }
  }
  controlEl.innerHTML = text;
}
document.addEventListener("keydown", function (input) {
  if (ignoreInputs||mode==="playback") return;
  if (!audioInitDone) {
    updateAudio();
    audioInitDone = true;
  }
  let key = input.code;
  handlePress(key);
});

function handleRelease(key) {
  switch (key) {
    case "ArrowUp":
    case "KeyW":
    case "u":
      if (mode == "record")
        change.u = 0;
      control.up = false;
      if (!control.down && !control.space)
        player.canJump = true;
      break;
    case "ArrowLeft":
    case "KeyA":
    case "l":
      if (mode == "record" && control.left !== false)
        change.l = 0;
      control.left = false;
      break;
    case "ArrowRight":
    case "KeyD":
    case "r":
      if (mode == "record" && control.right !== false)
        change.r = 0;
      control.right = false;
      break;
    default:
      break;
  }
  let text = "";
  for (let c of ["left", "up", "right"]) {
    if (control[c]) {
      text += c.slice(0, 1);
    } else {
      text += "&nbsp;";
    }
  }
  controlEl.innerHTML = text;
}
document.addEventListener("keyup", function (input) {
  if(mode==="playback") return;
  let key = input.code;
  handleRelease(key);
});
function setControls(obj) {
  control = {
    left: false,
    right: false,
    up: false,
    down: false,
    space: false,
    madeFirstInput: false
  };
  for (let prop in obj) {
    control[prop] = obj[prop];
  }
}

var lastFrame = 0;
var simReruns = 20;
var sinceLastSave = 0;
var noFriction = false;
var branchInProgress = true;
var leftOverDt = 0;
var frame = 0;
var changed = false;
var safetycounter = 0;
async function nextFrame(timeStamp, recursion = false, draw = true) {
  if (exportVideo && recording && !recursion) {
    return;
  }
  if (!recursion) {
    safetycounter = 0;
  }

  // setup stuff (this was made before making it work without refreshing, and I don't trust touching this again, sorry.)
  if (mode == "playback" && started == -1) {
    started = timeStamp + 2000;
    requestAnimationFrame(nextFrame);
    return;
  }
  timeStamp = timeStamp - started;
  let realdt = 0;
  if (timeStamp - lastFrame < 200) realdt = (timeStamp - lastFrame) * gameSpeed + leftOverDt;
  let dt = 1000 / fps;
  while (realdt >= dt && !recursion) {
    if (mode === "record") {
      if (gameSpeed > 0) safetycounter++;
    }
    dt = 1000 / fps;
    changed = true;
    await nextFrame(timeStamp, true);
    realdt -= dt;
    if (safetycounter > 500) {
      gameSpeed = 0;
      realdt = 0;
      log("Too many steps, halting to prevent lagging/freezing");
    }
  }
  if (!recursion) {
    leftOverDt = realdt;
    lastFrame = timeStamp;
    if (mode == "record" && changed) {
      saveState("recordxray");
      let testedControls = [{}, {
        left: true
      }, {
        right: true
      }, {
        up: true
      }, {
        left: true,
        up: true
      }, {
        right: true,
        up: true
      }];
      let recordedPositions = [];
      for (let controlSet of testedControls) {
        setControls(controlSet);
        player.spawnDelay = 99999;
        player.spawnTimer = 99999;
        for (let i = 0; i < ghostIterations; i++) {
          nextFrame(0, true, false);
          recordedPositions.push({
            x: player.x,
            y: player.y
          });
        }
        revert("recordxray");
      }
      let canvas = id("bgLayer");
      let bgL = canvas.getContext("2d");
      bgL.clearRect(0, 0, canvas.width, canvas.height);
      bgL.fillStyle = "#00000008"
      for (let pos of recordedPositions) {
        bgL.fillRect(pos.x, pos.y, 20, 20);
      }
    }
    xEl.innerText = player.x;
    xvEl.innerText = player.xv;
    yEl.innerText = player.y;
    yvEl.innerText = player.yv;
    frameEl.innerText = frame;
    changed = false;
    requestAnimationFrame(nextFrame);
    return;
  }
  frame++;
  if (mode == "record") {
    if (Object.keys(change).length > 0)
      inputs[frame] = change;
    change = {};
  }
  if (mode == "playback") {
    let frameInputs = inputs[frame] || {};
    for (let input in frameInputs) {
      if (input === "fps") {
        fpsChange(frameInputs[input]);
        continue;
      }
      if (input === "msg") {
        message = frameInputs[input];
        continue;
      }
      if (frameInputs[input] === 2) { // because yes, this is unique
        handleRelease(input);
        handlePress(input);
      }
      if (frameInputs[input] === 1)
        handlePress(input);
      if (frameInputs[input] === 0)
        handleRelease(input);
    }
  }
  if (control.madeFirstInput) {
    player.timePlayed += dt;
    if (branchInProgress)
      player.branchTime += dt;
  }
  player.spawnPoint[10] = player.timePlayed;
  player.spawnPoint[15] = player.branchTime;
  id("timePlayed").innerHTML = formatTime(player.timePlayed);
  id("branchTime").innerHTML = formatTime(player.branchTime);
  id("timer").innerHTML = formatTime(player.timePlayed, false) + "<br>" + formatTime(player.branchTime, false);
  if (fadein) {
    fadein.volume = Math.min(fadein.volume + (dt / 5000) * options.volume, options.volume);
    if (fadein.volume === options.volume)
      fadein = null;
  }
  if (fadeout) {
    fadeout.volume = Math.max(fadeout.volume - (dt / 5000) * options.volume, 0);
    if (fadeout.volume === 0) {
      fadeout.pause();
      fadeout.currentTime = 0;
      fadeout = null;
    }
  }
  if (dt < 100) {
    dt = dt / simReruns;
    let xprev = player.x;
    let yprev = player.y;
    let lvlxprev = player.levelCoord[0];
    let lvlyprev = player.levelCoord[1];
    let triggersPrev = [...player.triggers];
    let shouldDrawLevel = false;
    for (let i = 0; i < simReruns; i++) {
      // some weird fricker to do stuff
      if (!player.isDead) {
        player.x += (player.xv * dt) / 500;
        player.y += (player.yv * dt) / 500 + ((player.g / 2) * dt * dt) / 500 / 500;
        // velocity change
        if (!noFriction) {
          player.xv *= Math.pow(0.5, dt / 6);
          if (Math.abs(player.xv) < 1)
            player.xv = 0;
        }
        if ((player.yv > player.g && player.g > 0) || (player.yv < player.g && player.g < 0)) {
          player.yv -= (player.g * dt) / 500;
          if (Math.abs(player.yv) < player.g)
            player.yv = player.g;
        } else {
          player.yv += (player.g * dt) / 500;
        }
      }
      // collision detection
      if (i === 0) {
        player.canWalljump = false;
      }
      let level = levels[player.currentLevel];
      let onIce = false;
      let shouldDie = false;
      let bx1 = Math.floor((player.x - 0.001) / blockSize);
      let bx2 = Math.floor((player.x + playerSize + 0.001) / blockSize);
      let by1 = Math.floor((player.y - 0.001) / blockSize);
      let by2 = Math.floor((player.y + playerSize + 0.001) / blockSize);
      let wallLeft = false;
      let wallRight = false;
      let wallTop = false;
      let wallBottom = false;
      // solid blocks
      for (let x = bx1; x <= bx2; x++) {
        for (let y = by1; y <= by2; y++) {
          if (lvlxprev !== player.levelCoord[0] || lvlyprev !== player.levelCoord[1])
            break;
          let type = getBlockType(x, y);
          let props = type;
          if (typeof type === "object")
            type = type[0];
          let onLeft = false;
          let onRight = false;
          let onTop = false;
          let onBottom = false;
          if (hasHitbox.includes(type)) {
            let dx1 = Math.abs((player.x - (x + 1) * blockSize) / Math.min(-1, player.xv));
            let dx2 = Math.abs((player.x + playerSize - x * blockSize) / Math.max(1, player.xv));
            let dy1 = Math.abs((player.y - (y + 1) * blockSize) / Math.min(-1, player.yv));
            let dy2 = Math.abs((player.y + playerSize - y * blockSize) / Math.max(1, player.yv));
            // top left corner
            if (x === bx1 && y === by1) {
              if (dx1 < dy1 && !hasHitbox.includes(getBlockType(x + 1, y))) {
                onLeft = true;
              } else if (!hasHitbox.includes(getBlockType(x, y + 1))) {
                onTop = true;
              }
            }// bottom left corner
            else if (x === bx1 && y === by2) {
              if (dx1 < dy2 && !hasHitbox.includes(getBlockType(x + 1, y))) {
                onLeft = true;
              } else if (!hasHitbox.includes(getBlockType(x, y - 1))) {
                onBottom = true;
              }
            }// top right corner
            else if (x === bx2 && y === by1) {
              if (dx2 < dy1 && !hasHitbox.includes(getBlockType(x - 1, y))) {
                onRight = true;
              } else if (!hasHitbox.includes(getBlockType(x, y + 1))) {
                onTop = true;
              }
            }// bottom right corner
            else if (x === bx2 && y === by2) {
              if (dx2 < dy2 && !hasHitbox.includes(getBlockType(x - 1, y))) {
                onRight = true;
              } else if (!hasHitbox.includes(getBlockType(x, y - 1))) {
                onBottom = true;
              }
            }// bottom right corner
            else if (x === bx2 && y === by2) {
              if (Math.abs((x * blockSize - (player.x + playerSize)) / Math.max(1, Math.abs(player.xv))) < Math.abs((y * blockSize - (player.y + playerSize)) / Math.max(1, Math.abs(player.yv))) && !hasHitbox.includes(getBlockType(x - 1, y))) {
                onRight = true;
              } else if (!hasHitbox.includes(getBlockType(x, y - 1))) {
                onBottom = true;
              }
            }// left bound
            else if (x === bx1)
              wallLeft = true;
            // right bound
            else if (x === bx2)
              wallRight = true;
            // top bound
            else if (y === by1)
              wallTop = true;
            // bottom bound
            else if (y === by2)
              wallBottom = true;
            // inside
            else
              shouldDie = true;
            // velocity check
            if (player.xv < 0) {
              onRight = false;
            } else if (player.xv > 0)
              onLeft = false;
            if (player.yv < 0) {
              onBottom = false;
            } else if (player.yv > 0)
              onTop = false;
            // touching side special event
            if (onLeft) {
              wallLeft = true;
              switch (type) {
                case 11:
                  if (!player.xg) {
                    player.canWalljump = true;
                    player.wallJumpDir = "right";
                    if (player.yv > player.g / 10 && player.g > 0)
                      player.yv = player.g / 10;
                    if (player.yv < player.g / 10 && player.g < 0)
                      player.yv = player.g / 10;
                  }
                  break;
                default:
                  break;
              }
            }
            if (onRight) {
              wallRight = true;
              switch (type) {
                case 11:
                  if (!player.xg) {
                    player.canWalljump = true;
                    player.wallJumpDir = "left";
                    if (player.yv > player.g / 10 && player.g > 0)
                      player.yv = player.g / 10;
                    if (player.yv < player.g / 10 && player.g < 0)
                      player.yv = player.g / 10;
                  }
                  break;
                default:
                  break;
              }
            }
            if (onTop) {
              wallTop = true;
              switch (type) {
                case 5:
                  for (let j = bx1; j <= bx2; j++) {
                    let jtype = getBlockType(j, y);
                    if (hasHitbox.includes(jtype) && jtype !== 5 && !hasHitbox.includes(getBlockType(j, y + 1)))
                      break;
                    if (j === bx2 && player.g < 0)
                      player.yv = Math.max(275, player.yv);
                  }
                  break;
                case 40:
                  for (let j = bx1; j <= bx2; j++) {
                    let jtype = getBlockType(j, y);
                    if (hasHitbox.includes(jtype) && jtype !== 40 && !hasHitbox.includes(getBlockType(j, y + 1)))
                      break;
                    if (j === bx2)
                      onIce = true;
                  }
                  break;
                default:
                  break;
              }
            }
            if (onBottom) {
              wallBottom = true;
              switch (type) {
                case 5:
                  for (let j = bx1; j <= bx2; j++) {
                    let jtype = getBlockType(j, y);
                    if (hasHitbox.includes(jtype) && jtype !== 5 && !hasHitbox.includes(getBlockType(j, y - 1)))
                      break;
                    if (j === bx2 && player.g > 0)
                      player.yv = Math.min(-275, player.yv);
                  }
                  break;
                case 40:
                  for (let j = bx1; j <= bx2; j++) {
                    let jtype = getBlockType(j, y);
                    if (hasHitbox.includes(jtype) && jtype !== 40 && !hasHitbox.includes(getBlockType(j, y - 1)))
                      break;
                    if (j === bx2)
                      onIce = true;
                  }
                  break;
                default:
                  break;
              }
            }
          }
        }
      }
      if (lvlxprev !== player.levelCoord[0] || lvlyprev !== player.levelCoord[1])
        break;
      // ice lol
      if (onIce) {
        noFriction = true;
      } else
        noFriction = false;
      // collision action
      let onFloor = false;
      if (wallLeft) {
        player.x = (bx1 + 1) * blockSize;
        player.xv = Math.max(0, player.xv);
      }
      if (wallRight) {
        player.x = bx2 * blockSize - playerSize;
        player.xv = Math.min(0, player.xv);
      }
      if (wallTop) {
        player.y = (by1 + 1) * blockSize;
        player.yv = Math.max(0, player.yv);
        if (player.g < 0 && player.yv <= 0)
          onFloor = true;
      }
      if (wallBottom) {
        player.y = by2 * blockSize - playerSize;
        player.yv = Math.min(0, player.yv);
        if (player.g > 0 && player.yv >= 0)
          onFloor = true;
      }
      // fully in block
      if (hasHitbox.includes(getBlockType(bx1, by1)) && hasHitbox.includes(getBlockType(bx1, by2)) && hasHitbox.includes(getBlockType(bx2, by1)) && hasHitbox.includes(getBlockType(bx2, by2)))
        shouldDie = true;
      if (!shouldDie) {
        for (let x = bx1; x <= bx2; x++) {
          for (let y = by1; y <= by2; y++) {
            if (lvlxprev !== player.levelCoord[0] || lvlyprev !== player.levelCoord[1])
              break;
            let type = getBlockType(x, y);
            let props = type;
            if (typeof type === "object")
              type = type[0];
            if (player.x < (x + 1) * blockSize - 0.01 && player.x + playerSize > x * blockSize + 0.01 && player.y < (y + 1) * blockSize - 0.01 && player.y + playerSize > y * blockSize + 0.01) {
              switch (type) {
                // grav-dir
                case 6:
                  player.xg = false;
                  if (player.g > 0)
                    player.g = -player.g;
                  break;
                case 7:
                  player.xg = false;
                  if (player.g < 0)
                    player.g = -player.g;
                  break;
                // grav magnitude
                case 8:
                  player.g = Math.sign(player.g) * 170;
                  break;
                case 9:
                  player.g = Math.sign(player.g) * 325;
                  break;
                case 10:
                  player.g = Math.sign(player.g) * 650;
                  break;
                // multi-jump
                case 12:
                  player.maxJumps = 0;
                  player.currentJumps = player.maxJumps;
                  break;
                case 13:
                  player.maxJumps = 1;
                  player.currentJumps = player.maxJumps;
                  break;
                case 14:
                  player.maxJumps = 2;
                  player.currentJumps = player.maxJumps;
                  break;
                case 15:
                  player.maxJumps = 3;
                  player.currentJumps = player.maxJumps;
                  break;
                case 16:
                  player.maxJumps = Infinity;
                  player.currentJumps = player.maxJumps;
                  break;
                // checkpoint
                case -5:
                  if (!player.gameComplete) {
                    player.gameComplete = true;
                    player.finalTimePlayed = player.timePlayed;
                    player.finalDeaths = player.deaths;
                    id("endStat").style.display = "inline";
                    id("timePlayedEnd").innerHTML = formatTime(player.finalTimePlayed);
                    id("deathCountEnd").innerHTML = player.finalDeaths;
                    if (id("mainInfo").style.bottom != "0%")
                      openInfo();
                  }
                case 3:
                  if (!isSpawn(x, y)) {
                    if (player.currentLevel === 8) {
                      branchInProgress = false;
                      player.reachedHub = true;
                    }
                    player.spawnPoint = [x, y, player.levelCoord[0], player.levelCoord[1], player.g, player.maxJumps, player.moveSpeed, [...player.triggers], currentVersion, player.reachedHub, player.timePlayed, player.deaths, player.gameComplete, player.finalTimePlayed, player.finalDeaths, player.branchTime];
                    shouldDrawLevel = true;
                  }
                  break;
                // speed change
                case 21:
                  player.moveSpeed = 300;
                  break;
                case 22:
                  player.moveSpeed = 600;
                  break;
                case 23:
                  player.moveSpeed = 1200;
                  break;
                // death block
                case 2:
                case -4:
                  shouldDie = true;
                  break;
                // special
                case -3:
                  if (!player.triggers.includes(props[1]))
                    player.triggers.push(props[1]);
                  if (props[1] < 0)
                    branchInProgress = false;
                  break;
                case -2:
                  if (player.currentLevel === 8) {
                    branchInProgress = true;
                    player.branchTime = 0;
                  }
                  let warpId = props[1];
                  if (bx1 < 0) {
                    // left
                    if (props[2] != undefined) {
                      player.levelCoord[0] += props[2];
                      player.levelCoord[1] += props[3];
                    } else
                      player.levelCoord[0]--;
                    player.x = levels[player.currentLevel].length * blockSize - playerSize;
                    player.y = blockSize * levels[player.currentLevel][levels[player.currentLevel].length - 1].findIndex((x) => x[0] == -1 && x[1] == warpId) + ((player.y + blockSize) % blockSize);
                  } else if (bx2 >= level.length) {
                    // right
                    if (props[2] != undefined) {
                      player.levelCoord[0] += props[2];
                      player.levelCoord[1] += props[3];
                    } else
                      player.levelCoord[0]++;
                    player.x = 0;
                    player.y = blockSize * levels[player.currentLevel][0].findIndex((x) => x[0] == -1 && x[1] == warpId) + ((player.y + blockSize) % blockSize);
                  } else if (by1 < 0) {
                    // up
                    if (props[2] != undefined) {
                      player.levelCoord[0] += props[2];
                      player.levelCoord[1] += props[3];
                    } else
                      player.levelCoord[1]++;
                    player.y = levels[player.currentLevel][0].length * blockSize - playerSize;
                    player.x = blockSize * levels[player.currentLevel].findIndex((x) => x[x.length - 1][0] == -1 && x[x.length - 1][1] == warpId) + ((player.x + blockSize) % blockSize);
                  } else if (by2 >= level[0].length) {
                    // down
                    if (props[2] != undefined) {
                      player.levelCoord[0] += props[2];
                      player.levelCoord[1] += props[3];
                    } else
                      player.levelCoord[1]--;
                    player.y = 0;
                    player.x = blockSize * levels[player.currentLevel].findIndex((x) => x[0][0] == -1 && x[0][1] == warpId) + ((player.x + blockSize) % blockSize);
                  }
                  if(draw) updateAudio();
                  if (player.currentLevel === 8) {
                    player.triggers = player.triggers.filter(x => x < 0);
                  }
                  if (player.currentLevel === 46) {
                    id("wjTip").style.bottom = `calc(100% - ${id("wjTip").clientHeight}px)`;
                  } else {
                    id("wjTip").style.bottom = "100%";
                  }
                  break;
                default:
                  break;
              }
            }
          }
        }
      }
      if (onFloor) {
        player.currentJumps = player.maxJumps;
      } else if (player.currentJumps === player.maxJumps)
        player.currentJumps--;
      // die
      if (!player.godMode && shouldDie && !player.isDead)
        player.isDead = true;
      if (player.isDead) {
        player.spawnTimer -= dt;
        if (player.spawnTimer <= 0)
          respawn();
      }
      // triggers
      if (!player.triggers.includes(-1)) {
        levels[9][5][5] = 0;
        levels[9][5][4] = 0;
        levels[9][5][2] = 0;
        levels[9][5][1] = 0;
        levels[9][8][5] = 0;
        levels[9][10][1] = 0;
        levels[9][13][1] = 0;
      } else {
        levels[9][5][5] = 7;
        levels[9][5][4] = 6;
        levels[9][5][2] = 7;
        levels[9][5][1] = 6;
        levels[9][8][5] = 7;
        levels[9][10][1] = 6;
        levels[9][13][1] = 7;
      }
      if (!player.triggers.includes(-2)) {
        levels[9][7][5] = 0;
        levels[9][7][4] = 0;
        levels[9][7][2] = 0;
        levels[9][7][1] = 0;
      } else {
        levels[9][7][5] = 13;
        levels[9][7][4] = 16;
        levels[9][7][2] = 16;
        levels[9][7][1] = 13;
      }
      if (!player.triggers.includes(-3)) {
        levels[9][10][2] = 1;
        levels[9][10][3] = 1;
        levels[9][10][5] = 1;
      } else {
        levels[9][10][2] = 11;
        levels[9][10][3] = 11;
        levels[9][10][5] = 11;
      }
      if (!player.triggers.includes(-4)) {
        levels[9][11][1] = 0;
        levels[9][11][5] = 0;
        levels[9][13][5] = 0;
      } else {
        levels[9][11][1] = 22;
        levels[9][11][5] = 23;
        levels[9][13][5] = 22;
      }
      if (player.triggers.includes(0)) {
        levels[22][6][4] = 0;
      } else
        levels[22][6][4] = -4;
      if (player.triggers.includes(1)) {
        levels[22][6][5] = 0;
      } else
        levels[22][6][5] = -4;
      if (player.triggers.includes(2)) {
        levels[26][27][1] = 0;
        levels[26][27][2] = 0;
      } else {
        levels[26][27][1] = -4;
        levels[26][27][2] = -4;
      }
      if (player.triggers.includes(3)) {
        levels[26][28][1] = 0;
        levels[26][28][2] = 0;
      } else {
        levels[26][28][1] = -4;
        levels[26][28][2] = -4;
      }
      if (player.triggers.includes(4)) {
        levels[26][29][1] = 0;
        levels[26][29][2] = 0;
      } else {
        levels[26][29][1] = -4;
        levels[26][29][2] = -4;
      }
      if (player.triggers.includes(5)) {
        levels[26][31][11] = 0;
        levels[26][31][12] = 0;
      } else {
        levels[26][31][11] = -4;
        levels[26][31][12] = -4;
      }
      if (player.triggers.includes(6)) {
        levels[26][32][11] = 0;
        levels[26][32][12] = 0;
      } else {
        levels[26][32][11] = -4;
        levels[26][32][12] = -4;
      }
      if (player.triggers.includes(7)) {
        levels[26][33][11] = 0;
        levels[26][33][12] = 0;
      } else {
        levels[26][33][11] = -4;
        levels[26][33][12] = -4;
      }
      if (player.triggers.includes(8)) {
        levels[26][38][1] = 0;
      } else
        levels[26][38][1] = -4;
      if (player.triggers.includes(9)) {
        levels[26][39][1] = 0;
      } else
        levels[26][39][1] = -4;
      if (player.triggers.includes(10)) {
        levels[32][15][3] = 0;
      } else
        levels[32][15][3] = -4;
      if (player.triggers.includes(11)) {
        levels[32][9][1] = 0;
      } else
        levels[32][9][1] = -4;
      if (player.triggers.includes(12)) {
        levels[32][7][3] = 0;
      } else
        levels[32][7][3] = -4;
      if (player.triggers.includes(13)) {
        levels[32][3][3] = 0;
      } else
        levels[32][3][3] = -4;
      if (player.triggers.includes(14)) {
        levels[32][1][4] = 0;
      } else
        levels[32][1][4] = -4;
      if (player.triggers.includes(15)) {
        levels[35][15][4] = 0;
        levels[35][15][5] = 0;
      } else {
        levels[35][15][4] = -4;
        levels[35][15][5] = -4;
      }
      if (player.triggers.includes(16)) {
        levels[42][12][9] = 0;
      } else
        levels[42][12][9] = -4;
      if (player.triggers.includes(17)) {
        levels[42][1][1] = 0;
      } else
        levels[42][1][1] = -4;
      if (player.triggers.includes(18)) {
        levels[43][10][6] = 0;
      } else
        levels[43][10][6] = -4;
      if (player.triggers.includes(19)) {
        levels[43][5][9] = 0;
      } else
        levels[43][5][9] = -4;
      if (player.triggers.includes(20)) {
        levels[43][7][10] = 0;
        if (diff === "-HARD")
          levels[43][6][9] = -4;
      } else {
        levels[43][7][10] = -4;
        if (diff === "-HARD")
          levels[43][6][9] = 0;
      }
      if (player.triggers.includes(21)) {
        levels[43][6][12] = 0;
      } else
        levels[43][6][12] = -4;
      if (player.triggers.includes(22)) {
        levels[52][1][2] = 0;
      } else
        levels[52][1][2] = -4;
      if (player.triggers.includes(23)) {
        levels[63][27][5] = 0;
      } else
        levels[63][27][5] = -4;
      if (player.triggers.includes(24)) {
        levels[63][27][2] = 0;
      } else
        levels[63][27][2] = -4;
      if (player.triggers.includes(25)) {
        levels[63][25][5] = 0;
      } else
        levels[63][25][5] = -4;
      if (player.triggers.includes(26)) {
        levels[63][25][8] = 0;
      } else
        levels[63][25][8] = -4;
      if (player.triggers.includes(27)) {
        levels[73][13][4] = 0;
      } else
        levels[73][13][4] = -4;
      if (player.triggers.includes(28)) {
        levels[73][13][3] = 0;
      } else
        levels[73][13][3] = -4;
      if (player.triggers.includes(29)) {
        levels[74][4][8] = 0;
        levels[74][4][9] = 0;
      } else {
        levels[74][4][8] = -4;
        levels[74][4][9] = -4;
      }
      if (player.triggers.includes(30)) {
        levels[74][6][4] = 0;
      } else
        levels[74][6][4] = -4;
      if (player.triggers.includes(31)) {
        levels[74][5][20] = 0;
      } else
        levels[74][5][20] = -4;
      if (player.triggers.includes(32)) {
        levels[75][5][4] = 0;
      } else
        levels[75][5][4] = -4;
      if (player.triggers.includes(33)) {
        levels[75][5][2] = 0;
      } else
        levels[75][5][2] = -4;
      if (player.triggers.includes(34)) {
        levels[75][7][10] = 0;
      } else
        levels[75][7][10] = -4;
      if (player.triggers.includes(35)) {
        levels[85][16][11] = 0;
      } else
        levels[85][16][11] = -4;
      if (player.triggers.includes(36)) {
        levels[85][18][11] = 0;
      } else
        levels[85][18][11] = -4;
      if (player.triggers.includes(37)) {
        levels[85][19][3] = 0;
      } else
        levels[85][19][3] = -4;
      if (player.triggers.includes(38)) {
        levels[85][19][1] = 0;
      } else
        levels[85][19][1] = -4;
      if (player.triggers.includes(39)) {
        levels[87][16][11] = 0;
        levels[87][16][12] = 0;
      } else {
        levels[87][16][11] = -4;
        levels[87][16][12] = -4;
      }
      if (player.triggers.includes(40)) {
        levels[87][18][11] = 0;
        levels[87][18][12] = 0;
      } else {
        levels[87][18][11] = -4;
        levels[87][18][12] = -4;
      }
      if (player.triggers.includes(41)) {
        levels[87][20][11] = 0;
        levels[87][20][12] = 0;
      } else {
        levels[87][20][11] = -4;
        levels[87][20][12] = -4;
      }
      if (player.triggers.includes(42)) {
        levels[87][22][11] = 0;
        levels[87][22][12] = 0;
      } else {
        levels[87][22][11] = -4;
        levels[87][22][12] = -4;
      }
    }
    dt = dt * simReruns;
    // key input
    if (control.left && player.xv > -player.moveSpeed) {
      player.xv -= (player.moveSpeed * dt) / 50 / (noFriction ? 6 : 1);
      if (player.xv < -player.moveSpeed / (noFriction ? 6 : 1))
        player.xv = -player.moveSpeed / (noFriction ? 6 : 1);
    }
    if (control.right && player.xv < player.moveSpeed) {
      player.xv += (player.moveSpeed * dt) / 50 / (noFriction ? 6 : 1);
      if (player.xv > player.moveSpeed / (noFriction ? 6 : 1))
        player.xv = player.moveSpeed / (noFriction ? 6 : 1);
    }
    if (control.up || control.down || control.space) {
      if (player.canWalljump) {
        if (player.wallJumpDir === "left" && control.left) {
          player.canJump = false;
          player.xv = -600;
          player.yv = -Math.sign(player.g) * 205;
        }
        if (player.wallJumpDir === "right" && control.right) {
          player.canJump = false;
          player.xv = 600;
          player.yv = -Math.sign(player.g) * 205;
        }
      } else if (player.canJump && (player.currentJumps > 0 || player.godMode)) {
        player.canJump = false;
        player.yv = -Math.sign(player.g) * 205;
        player.currentJumps--;
      }
    }
    // draw checks
    if ((player.x != xprev || player.y != yprev) && draw)
      drawPlayer();
    if ((player.levelCoord[0] !== lvlxprev || player.levelCoord[1] !== lvlyprev || !arraysEqual(player.triggers, triggersPrev) || shouldDrawLevel) && draw)
      drawLevel();
    if (camx !== lvlx || camy !== lvly)
      if (draw) {
        adjustScreen(player.levelCoord[0] !== lvlxprev || player.levelCoord[1] !== lvlyprev);
      }
  }
  await recordTick();
  if (!recursion)
    window.requestAnimationFrame(nextFrame);
}

function openInfo() {
  if (id("mainInfo").style.bottom == "0%") {
    id("mainInfo").style.bottom = "100%";
    id("mainInfo").style.opacity = 0;
  } else {
    id("mainInfo").style.bottom = "0%";
    id("mainInfo").style.opacity = 1;
  }
}
function newSave() {
  return [1, 6, 0, 8, 325, 1, 600, [], currentVersion, false, 0, 0, false, 0, 0, 0];
}
function wipeSave() {
  if (true) { // prompts would ruin this
    player.spawnPoint = newSave();
    respawn(false);
    branchInProgress = true;
    drawLevel();
    drawPlayer();
    adjustScreen(true);
    if (!control.left && !control.right && !control.up && !control.down && !control.space) {
      control.madeFirstInput = false;
    }
  }
}
function isSpawn(x, y) {
  return (player.spawnPoint[2] == player.levelCoord[0] && player.spawnPoint[3] == player.levelCoord[1] && player.spawnPoint[0] == x && player.spawnPoint[1] == y);
}
function respawn(death = true) {
  if (death) {
    player.deaths++;
    player.spawnPoint[11] = player.deaths;
    id("deathCount").innerHTML = player.deaths;
  }
  player.spawnTimer = player.spawnDelay;
  player.isDead = false;
  player.levelCoord = [player.spawnPoint[2], player.spawnPoint[3]];
  player.xv = 0;
  player.yv = 0;
  player.g = player.spawnPoint[4];
  player.maxJumps = player.spawnPoint[5];
  player.currentJumps = player.maxJumps;
  player.moveSpeed = player.spawnPoint[6];
  player.triggers = [...player.spawnPoint[7]];
  player.reachedHub = player.spawnPoint[9];
  let spawnx = player.spawnPoint[0] * blockSize + (blockSize - playerSize) / 2;
  let spawny = player.spawnPoint[1] * blockSize;
  if (player.g > 0)
    spawny += blockSize - playerSize;
  player.x = spawnx;
  player.y = spawny;
  drawLevel();
  drawPlayer();
  if (audioInitDone)
    updateAudio();
  if (player.currentLevel === 8) {
    player.triggers = player.triggers.filter(x => x < 0);
  }
  if (player.currentLevel === 46) {
    id("wjTip").style.bottom = `calc(100% - ${id("wjTip").clientHeight}px)`;
  } else {
    id("wjTip").style.bottom = "100%";
  }
}
function getBlockType(x, y) {
  let level = levels[player.currentLevel];
  if (x < 0 || x >= level.length || y < 0 || y >= level[0].length) {
    if (level[x - 1] != undefined) {
      if (typeof level[x - 1][y] == "object") {
        if (level[x - 1][y][0] == -1) {
          return [-2, level[x - 1][y][1], level[x - 1][y][2], level[x - 1][y][3]];
        }
      }
    }
    if (level[x + 1] != undefined) {
      if (typeof level[x + 1][y] == "object") {
        if (level[x + 1][y][0] == -1) {
          return [-2, level[x + 1][y][1], level[x + 1][y][2], level[x + 1][y][3]];
        }
      }
    }
    if (level[x] != undefined) {
      if (typeof level[x][y - 1] == "object") {
        if (level[x][y - 1][0] == -1) {
          return [-2, level[x][y - 1][1], level[x][y - 1][2], level[x][y - 1][3]];
        }
      }
      if (typeof level[x][y + 1] == "object") {
        if (level[x][y + 1][0] == -1) {
          return [-2, level[x][y + 1][1], level[x][y + 1][2], level[x][y + 1][3]];
        }
      }
    }
    return 1;
  }
  return level[x][y];
}
function deepCopy(inObject) {
  //definitely not copied from somewhere else
  let outObject, value, key;
  if (typeof inObject !== "object" || inObject === null) {
    return inObject;
  }
  outObject = Array.isArray(inObject) ? [] : {};
  for (key in inObject) {
    value = inObject[key];
    outObject[key] = deepCopy(value);
  }
  return outObject;
}
function arraysEqual(a, b) {
  if (a === b)
    return true;
  if (a == null || b == null)
    return false;
  if (a.length !== b.length)
    return false;
  for (var i = 0; i < a.length; ++i) {
    if (a[i] !== b[i])
      return false;
  }
  return true;
}
function formatTime(ms, word = true) {
  let s = ms / 1000;
  let ds = s % 60;
  let m = Math.floor(s / 60);
  let dm = m % 60;
  let h = Math.floor(m / 60);
  let dh = h % 24;
  let d = Math.floor(h / 24);
  let dd = d % 30.43685;
  let mo = Math.floor(d / 30.43685);
  let dmo = mo % 12;
  let dy = Math.floor(mo / 365.2422);
  let time = "";
  if (word) {
    if (s < 60) {
      time = ds.toFixed(3) + " second" + pluralCheck(ds);
    } else {
      time = "and " + ds.toFixed(3) + " second" + pluralCheck(ds);
    }
    if (dm >= 1)
      time = dm + " minute" + pluralCheck(dm) + ", " + time;
    if (dh >= 1)
      time = dh + " hour" + pluralCheck(dh) + ", " + time;
    if (dd >= 1)
      time = dd + " day" + pluralCheck(dd) + ", " + time;
    if (dmo >= 1)
      time = dmo + " month" + pluralCheck(dmo) + ", " + time;
    if (dy >= 1)
      time = dy + " year" + pluralCheck(dy) + ", " + time;
    if (m < 60)
      time = time.replace(",", "");
    return time;
  } else {
    time = (ds < 10 ? "0" : "") + ds.toFixed(2);
    time = (dm < 10 ? "0" : "") + dm + ":" + time;
    if (dh >= 1)
      time = (dh < 10 ? "0" : "") + dh + ":" + time;
    if (dd >= 1)
      time = dd + ":" + time;
    if (dmo >= 1)
      time = dmo + ":" + time;
    if (dy >= 1)
      time = dy + ":" + time;
    return time;
  }
}
function pluralCheck(n) {
  return n === 1 ? "" : "s";
}
var id = (x) => document.getElementById(x);

respawn(false);
adjustScreen(true);
async function handleLoadOrExport() {
  message = "";
  const initInputLength = Math.max(...(Object.keys(inputs).map(x => +x))); // thanks online source, wth is this.
  if (inputs[0]?.fps) fpsChange(inputs[0].fps); // fps first frame fix
  if (initInputLength > -1 && mode == "record") {
    mode = "playback";
    while (frame <= initInputLength) {
      nextFrame(0, true, false);
    }
    drawLevel();
    drawPlayer();
    mode = "record";
    adjustScreen(true);
  }
  if (mode == "playback" && exportVideo) {
    await startPlaybackRecording();

    const endFrame = Math.max(...Object.keys(inputs).map(Number));

    while (frame < endFrame && recording) {
      await nextFrame(0, true, true);
    }

    if (recording) {
      recording = false;
      await finishExport();
    }

    drawLevel();
    drawPlayer();
    adjustScreen();
  }
}

window.requestAnimationFrame(nextFrame);
setTimeout(drawLevel, 100);
function revert(state = "0", user = false) {
  for (let objName in window["old" + state]) {
    window[objName] = deepCopy(window["old" + state][objName]);
  }
  if (user) {
    leftOverDt = 10 / fps;
    let text = "";
    for (let c of ["left", "up", "right"]) {
      if (control[c]) {
        text += c.slice(0, 1);
      } else {
        text += "&nbsp;";
      }
    }
    controlEl.innerHTML = text;
    fpsEl.innerText = fps;
    adjustScreen(true);
    drawLevel();
    drawPlayer();
  }
  Object.defineProperty(player, "currentLevel", {
    get() {
      return worldMap[player.levelCoord[0]][player.levelCoord[1]];
    },
    configurable: true
  });
}
function saveState(state = "0") {
  window["old" + state] = {
    player: deepCopy(player),
    control: deepCopy(control),
    inputs: deepCopy(inputs),
    frame: deepCopy(frame),
    levels: deepCopy(levels),
    change: deepCopy(change),
    camx,
    camy,
    noFriction, // Fun fact: This noFriction used to actually desync my TAS regarding ghostiterations because it was separate, thank you TheTastyPi for this.
    branchInProgress,
    fps
  };
}
var stateEl = document.getElementById("state");
if (mode != "record") {
  stateEl.parentNode.style.display = "none";
}
window.addEventListener("keydown", (e) => {
  if (ignoreInputs) return;
  if (e.key.match(/\d/)) {
    state = e.key.match(/\d/)[0];
    stateEl.innerText = state;
  }
  if (e.key == "i") {
    saveState(state);
  }
  if (e.key == "o") {
    revert(state, true);
  }
  if (e.key == "e"&&!e.ctrlKey) {
    const stringInputs = JSON.stringify(inputs);
    navigator.clipboard.writeText(stringInputs).then(() => {
      log("successfully copied");
    }
    ).catch(e => {
      alert("failed to copy save");
      log("failed to copy save");
    }
    );
  }
  if (e.key == "e"&&e.ctrlKey) {
    e.preventDefault();
    const warning = confirm("This replays ALL of your inputs to record a video, which could take a while, are you sure?")
    if(!warning) return;
    exportVideo = true;
    const inputsB = deepCopy(inputs);
    revert('initial',true);
    inputs = deepCopy(inputsB);
    const originalMode = mode;
    mode = "playback";
    gameSpeed = 0; // safety
    ignoreInputs = true;
    handleLoadOrExport().then(_=>{
      ignoreInputs=false;
      mode = originalMode;
      requestAnimationFrame(nextFrame);
    });
  }

  if (e.key == "p"&&e.ctrlKey) {
    e.preventDefault();
    if(mode === "playback") {
      const warning = alert("After switching from playback to record, you should load a save or start a new one afterwards to prevent desyncs.");
    }
    if(mode === "record") {
      const warning = confirm("Warning: before switching to playback, you should make a backup of your save. Are you sure?");
      if(!warning) return;
    }
    mode = mode === "record" ? "playback" : "record";
  }
  if (e.key == "q")
    fpsChange(Number(prompt("New FPS:", fps)));
  if (e.key == "p"&&!e.ctrlKey) {
    if (gameSpeed == 0) {
      gameSpeed = window.oldGameSpeed;
    } else {
      window.oldGameSpeed = gameSpeed;
      gameSpeed = 0;
    }
  }
  if (e.key == "t") {
    let time = +prompt("New game speed?");
    if (!Number.isNaN(time) && time >= 0) {
      gameSpeed = time;
    }
  }
  if (e.key == "f") leftOverDt += 1000 / fps;
  if (e.key == "v") {
    const intendedFrames = +prompt("How many frames to skip?", 0);
    if (Number.isNaN(intendedFrames) || intendedFrames <= 0) return;
    if (intendedFrames >= 100000) {
      const check = confirm(`You entered ${intendedFrames} frames, are you sure?`);
      if (!check) return;
    }
    leftOverDt += intendedFrames * 1000 / fps;
  }
  if (e.key == "g")
    ghostIterations = Math.min(100, Math.max(0,Number(prompt("New amount of ghost iterations (max: 100):"))));
  if (e.key == "y") {
    let yNew = +prompt("target y", player.y);
    if (Number.isNaN(yNew)) return;
    let steps = +prompt("in how many frames", 1);
    if (steps === 0) steps = 1;
    if (yNew === player.y) {
      log("You are already there.")
      return;
    }
    if (Number.isNaN(steps)) steps = 1;
    // I don't quite trust this, but it works, so I trust it.
    let targetFps = Math.max((player.yv + Math.sqrt(
      player.yv * player.yv +
      2 * player.g * (yNew - player.y)
    )) / (yNew - player.y), (player.yv - Math.sqrt(
      player.yv * player.yv +
      2 * player.g * (yNew - player.y)
    )) / (yNew - player.y)) * steps;
    if (targetFps <= 10) {
      log("OUT OF RANGE (<=10)");
    } else {
      navigator.clipboard.writeText(targetFps);
      log("Copied fps to clipboard!");
    }
    log(targetFps);
  }
  if (e.key === "x") {
    // warning: this is useless except for any weird microalignments or something
    let xNew = +prompt("target x", player.x);
    if (xNew === player.x) {
      log("You are already there.")
      return;
    }
    const dx = player.x - xNew;
    // ooh, very scary magic math
    let dt = Math.sqrt(Math.abs(500000 * dx / player.moveSpeed));
    const moveSpeed = (player.moveSpeed * dt) / 50;
    let steps = 1;
    if (moveSpeed > 1) {
      steps = Math.ceil(moveSpeed ** 2);
      dt = Math.sqrt(Math.abs(500000 * dx / player.moveSpeed / steps));
    }
    const fps = 1000 / dt;
    log(`FPS: ${fps}`);
    log(`Steps: ${steps}`);
    log("FPS copied to clipboard");
    navigator.clipboard.writeText(fps);
  }
  if (e.key === "m") {
    // genius engineering, I know
    const newMessage = prompt("Set message (will appear in video)");
    if (newMessage !== null) {
      change.msg = newMessage;
      message = newMessage;
    };
  }
  if (e.key === ";") switchMenu();
}
);
const fpsEl = document.getElementById("fps");
const xEl = document.getElementById("x");
const xvEl = document.getElementById("xv");
const yEl = document.getElementById("y");
const yvEl = document.getElementById("yv");
const frameEl = document.getElementById("frame");
const msgEl = document.getElementById("message");
Object.defineProperty(window, "message", {
  set: function (msg) {
    msgEl.innerText = msg;
    return msg;
  },
  get: function() {
    return msgEl.innerText;
  }
});
function fpsChange(newFps) {
  if (newFps === fps)
    return;
  if (Number.isNaN(newFps))
    return;
  if (newFps <= 0) return;
  fpsEl.innerText = newFps;
  if (mode == "record") {
    inputs[frame] ??= {};
    // one off it to counteract the other one off
    inputs[frame].fps = newFps;
    leftOverDt = 0.01 / newFps;
  }
  fps = newFps;
}

wipeSave();
saveState("initial");