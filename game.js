(() => {
  "use strict";

  // =========================================================================
  // 1. KONFIGURASI GAME, DIMENSI LAPANGAN & PARAMETER LEVEL BOT
  // =========================================================================
  const COURT = {
    halfWidth: 2.59,        // Setengah lebar lapangan tunggal (total 5.18 m)
    halfLength: 6.70,       // Setengah panjang lapangan (total 13.40 m, net di z = 0)
    netHeight: 1.55,        // Tinggi pita net di tengah/tiang (m)
    netTapeThickness: 0.08, // Lebar pita putih net
    shortServiceZ: 1.98,    // Garis servis pendek dari net
    longServiceZ: 5.94,     // Garis servis panjang ganda (referensi visual)
    lineWidth: 0.05         // Toleransi garis masuk (5 cm)
  };

  const PHYSICS = {
    fixedDt: 1 / 120,       // Langkah simulasi tetap 120Hz agar smash cepat akurat
    maxFrameDt: 0.05,       // Batas delta frame maksimum (anti-spiral)
    gravity: 13.8,          // Gravitasi kok (m/s^2)
    airDrag: 0.42           // Hambatan udara kok bulu tangkis
  };

  const BOT_CONFIG = {
    Easy: {
      reactionDelay: 0.34,
      moveSpeed: 3.15,
      predictionNoise: 0.68,
      aimSpread: 0.55,
      smashChance: 0.05,
      smashMinHeight: 2.35,
      missChance: 0.14,
      homeZ: -4.15
    },
    Medium: {
      reactionDelay: 0.20,
      moveSpeed: 4.35,
      predictionNoise: 0.28,
      aimSpread: 0.85,
      smashChance: 0.36,
      smashMinHeight: 2.08,
      missChance: 0.04,
      homeZ: -4.35
    },
    Hard: {
      reactionDelay: 0.11,
      moveSpeed: 5.45,
      predictionNoise: 0.09,
      aimSpread: 1.15,
      smashChance: 0.68,
      smashMinHeight: 1.92,
      missChance: 0.01,
      homeZ: -4.50
    }
  };

  // =========================================================================
  // 2. AUDIO SYNTHESIZER OFFLINE (WEB AUDIO API)
  // =========================================================================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.enabled = true;
    }

    unlock() {
      if (!this.enabled) return;
      try {
        if (!this.ctx) {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx) this.ctx = new AudioCtx();
        }
        if (this.ctx && this.ctx.state === "suspended") {
          this.ctx.resume();
        }
      } catch (_) {
        // Abaikan jika browser memblokir audio
      }
    }

    playTone({ freq = 440, endFreq = 220, duration = 0.09, type = "triangle", gain = 0.18 }) {
      if (!this.enabled || !this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const amp = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);

        amp.gain.setValueAtTime(gain, now);
        amp.gain.exponentialRampToValueAtTime(0.001, now + duration);

        osc.connect(amp);
        amp.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + duration);
      } catch (_) {}
    }

    hitNormal() {
      this.playTone({ freq: 520, endFreq: 210, duration: 0.085, type: "triangle", gain: 0.2 });
    }

    hitSmash() {
      this.playTone({ freq: 760, endFreq: 110, duration: 0.15, type: "sawtooth", gain: 0.26 });
    }

    shuttleDrop() {
      this.playTone({ freq: 190, endFreq: 85, duration: 0.11, type: "sine", gain: 0.16 });
    }

    netHit() {
      this.playTone({ freq: 140, endFreq: 75, duration: 0.14, type: "square", gain: 0.14 });
    }

    pointScore(playerWon) {
      if (playerWon) {
        this.playTone({ freq: 523.25, endFreq: 659.25, duration: 0.12, type: "triangle", gain: 0.18 });
        setTimeout(() => {
          this.playTone({ freq: 659.25, endFreq: 783.99, duration: 0.16, type: "triangle", gain: 0.18 });
        }, 90);
      } else {
        this.playTone({ freq: 330, endFreq: 246.94, duration: 0.18, type: "sine", gain: 0.16 });
      }
    }
  }

  // =========================================================================
  // 3. ELEMEN DOM & MANAJEMEN TAMPILAN
  // =========================================================================
  const dom = {
    app: document.getElementById("app"),
    hudTop: document.getElementById("hud-top"),
    arenaStage: document.getElementById("arena-stage"),
    canvas: document.getElementById("game-canvas"),
    scorePlayer: document.getElementById("score-player"),
    scoreBot: document.getElementById("score-bot"),
    servePlayer: document.getElementById("serve-player"),
    serveBot: document.getElementById("serve-bot"),
    hudLevel: document.getElementById("hud-level"),
    statusBanner: document.getElementById("status-banner"),
    timingToast: document.getElementById("timing-toast"),
    desktopHint: document.getElementById("desktop-hint"),
    screenMenu: document.getElementById("screen-menu"),
    screenPause: document.getElementById("screen-pause"),
    screenResult: document.getElementById("screen-result"),
    pauseReason: document.getElementById("pause-reason"),
    resultTitle: document.getElementById("result-title"),
    resultLevelBadge: document.getElementById("result-level-badge"),
    finalPlayerScore: document.getElementById("final-player-score"),
    finalBotScore: document.getElementById("final-bot-score"),
    resultSummary: document.getElementById("result-summary"),
    touchControls: document.getElementById("touch-controls"),
    touchLeft: document.getElementById("touch-left"),
    touchRight: document.getElementById("touch-right"),
    touchHit: document.getElementById("touch-hit"),
    touchHitLabel: document.getElementById("touch-hit-label"),
    touchSmash: document.getElementById("touch-smash"),
    btnStart: document.getElementById("btn-start"),
    btnPause: document.getElementById("btn-pause"),
    btnResume: document.getElementById("btn-resume"),
    btnRestartPause: document.getElementById("btn-restart-pause"),
    btnMenuPause: document.getElementById("btn-menu-pause"),
    btnPlayAgain: document.getElementById("btn-play-again"),
    btnResultMenu: document.getElementById("btn-result-menu"),
    btnSound: document.getElementById("btn-sound"),
    btnMenuSound: document.getElementById("btn-menu-sound"),
    btnFx: document.getElementById("btn-fx"),
    btnMenuFx: document.getElementById("btn-menu-fx"),
    diffButtons: Array.from(document.querySelectorAll(".diff-btn"))
  };

  const ctx = dom.canvas.getContext("2d");
  const sound = new SoundEngine();

  // Offscreen canvas untuk latar lapangan statis (di-render ulang saat resize)
  const bgCanvas = document.createElement("canvas");
  const bgCtx = bgCanvas.getContext("2d");

  // =========================================================================
  // 4. PROYEKSI PERSPEKTIF KAMERA BELAKANG BASELINE
  // =========================================================================
  // Koordinat dunia:
  // x: kiri (-2.59) ke kanan (+2.59) dari sudut pandang pemain
  // z: kedalaman lapangan, +6.70 (baseline pemain) -> 0 (net) -> -6.70 (baseline bot)
  // y: ketinggian vertikal dari lantai (0 m = lantai)
  const camera = {
    width: 800,
    height: 600,
    dpr: 1,
    camZ: 10.6,          // Kamera berada di belakang baseline pemain
    camY: 2.52,          // Sedikit lebih tinggi dari kepala pemain (~1.75 m)
    lookAtY: 0.65,       // Sedikit menunduk agar garis lapangan & net terbaca jelas
    focal: 640
  };

  function updateCameraMetrics() {
    const rect = dom.arenaStage.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width));
    const h = Math.max(220, Math.floor(rect.height));
    const rawDpr = window.devicePixelRatio || 1;
    const dpr = Math.min(rawDpr, w < 600 ? 2 : 2);

    camera.width = w;
    camera.height = h;
    camera.dpr = dpr;

    dom.canvas.width = Math.round(w * dpr);
    dom.canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    bgCanvas.width = Math.round(w * dpr);
    bgCanvas.height = Math.round(h * dpr);
    bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Penyesuaian FOV responsif agar baseline pemain (+6.7), net (0), dan baseline lawan (-6.7)
    // selalu muat dengan nyaman di portrait maupun landscape.
    const aspect = w / h;
    if (aspect < 0.85) {
      // HP Portrait
      camera.camZ = 11.4;
      camera.camY = 2.95;
      camera.focal = w * 1.12;
    } else if (aspect > 1.55) {
      // HP Landscape / Ultrawide
      camera.camZ = 10.3;
      camera.camY = 2.45;
      camera.focal = h * 1.05;
    } else {
      // Tablet & Desktop
      camera.camZ = 10.5;
      camera.camY = 2.55;
      camera.focal = Math.min(w * 0.86, h * 1.02);
    }

    renderStaticCourtBackground();
  }

  function projectPoint(x, y, z) {
    const dz = Math.max(0.6, camera.camZ - z);
    const scale = camera.focal / dz;
    const screenX = camera.width * 0.5 + x * scale;
    const horizonY = camera.height * 0.25;
    const screenY = horizonY + (camera.camY - y) * scale;
    return { x: screenX, y: screenY, scale, dz };
  }

  // =========================================================================
  // 5. STATE PERTANDINGAN, KARAKTER & KOK
  // =========================================================================
  function createCharacter(isPlayer) {
    return {
      isPlayer,
      x: 0,
      z: isPlayer ? 4.4 : -4.4,
      y: 0,
      vy: 0,
      vx: 0,
      vz: 0,
      targetX: 0,
      targetZ: isPlayer ? 4.4 : -4.4,
      facingStep: 0,
      walkCycle: 0,
      // Status ayunan & lompat
      swingTimer: 0,
      swingDuration: 0.30,
      swingType: "none",     // "none" | "normal" | "smash"
      hasHitThisSwing: false,
      aimBiasX: 0,
      isJumping: false,
      recoverTimer: 0,
      // Khusus AI bot
      aiReactionTimer: 0,
      aiPerceivedX: 0,
      aiPerceivedZ: -4.4,
      aiShouldSwing: false,
      aiWantsSmash: false
    };
  }

  const state = {
    phase: "menu",           // "menu" | "serve_wait" | "rally" | "point_pause" | "paused" | "gameover"
    prevPhaseBeforePause: "serve_wait",
    difficulty: "Easy",
    fxFull: true,
    scores: { player: 0, bot: 0 },
    server: "player",        // "player" | "bot"
    pointTimer: 0,
    botServeTimer: 0,
    toastTimer: 0,
    player: createCharacter(true),
    bot: createCharacter(false),
    shuttle: {
      active: false,
      x: 0,
      y: 1.2,
      z: 4.4,
      vx: 0,
      vy: 0,
      vz: 0,
      lastHitter: null,      // "player" | "bot"
      isSmash: false,
      trail: []
    },
    input: {
      leftKey: false,
      rightKey: false,
      touchLeft: false,
      touchRight: false
    }
  };

  function getHorizontalInput() {
    const left = state.input.leftKey || state.input.touchLeft;
    const right = state.input.rightKey || state.input.touchRight;
    return (right ? 1 : 0) - (left ? 1 : 0);
  }

  function clearInputs() {
    state.input.leftKey = false;
    state.input.rightKey = false;
    state.input.touchLeft = false;
    state.input.touchRight = false;
    dom.touchLeft.classList.remove("pressed");
    dom.touchRight.classList.remove("pressed");
    dom.touchHit.classList.remove("pressed");
    dom.touchSmash.classList.remove("pressed");
  }

  // =========================================================================
  // 6. ATURAN SKOR, SERVIS & TRANSISI RELI
  // =========================================================================
  function updateHud() {
    dom.scorePlayer.textContent = String(state.scores.player);
    dom.scoreBot.textContent = String(state.scores.bot);
    dom.hudLevel.textContent = state.difficulty;

    dom.servePlayer.classList.toggle("hidden", state.server !== "player");
    dom.serveBot.classList.toggle("hidden", state.server !== "bot");

    const isPlayerServe = state.phase === "serve_wait" && state.server === "player";
    dom.touchHitLabel.textContent = isPlayerServe ? "Servis" : "Pukul";
  }

  function showBanner(text) {
    if (!text) {
      dom.statusBanner.classList.add("hidden");
      return;
    }
    dom.statusBanner.textContent = text;
    dom.statusBanner.classList.remove("hidden");
  }

  function showTimingToast(text, color = "#ffffff") {
    dom.timingToast.textContent = text;
    dom.timingToast.style.color = color;
    dom.timingToast.classList.remove("hidden");
    state.toastTimer = 0.95;
  }

  function resetPositionsForServe() {
    const p = state.player;
    const b = state.bot;

    p.x = 0.35;
    p.z = 4.55;
    p.y = 0;
    p.vy = 0;
    p.vx = 0;
    p.vz = 0;
    p.swingTimer = 0;
    p.swingType = "none";
    p.isJumping = false;
    p.recoverTimer = 0;

    b.x = -0.35;
    b.z = BOT_CONFIG[state.difficulty].homeZ;
    b.y = 0;
    b.vy = 0;
    b.vx = 0;
    b.vz = 0;
    b.swingTimer = 0;
    b.swingType = "none";
    b.isJumping = false;
    b.recoverTimer = 0;
    b.aiReactionTimer = 0;

    const s = state.shuttle;
    s.active = false;
    s.vx = 0;
    s.vy = 0;
    s.vz = 0;
    s.isSmash = false;
    s.trail.length = 0;

    if (state.server === "player") {
      s.x = p.x + 0.25;
      s.y = 1.15;
      s.z = p.z - 0.35;
      s.lastHitter = "player";
      const isTouchVisible = window.getComputedStyle(dom.touchControls).display !== "none";
      showBanner(isTouchVisible ? "Giliranmu: Tekan Servis" : "Klik di lapangan untuk servis");
    } else {
      s.x = b.x - 0.25;
      s.y = 1.15;
      s.z = b.z + 0.35;
      s.lastHitter = "bot";
      state.botServeTimer = 1.05;
      showBanner("Servis lawan...");
    }

    updateHud();
  }

  function startMatch() {
    sound.unlock();
    state.scores.player = 0;
    state.scores.bot = 0;
    state.server = "player";
    state.phase = "serve_wait";
    clearInputs();

    dom.screenMenu.classList.add("hidden");
    dom.screenPause.classList.add("hidden");
    dom.screenResult.classList.add("hidden");
    dom.hudTop.classList.remove("hidden");

    const isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;
    dom.touchControls.classList.toggle("hidden", !isTouchDevice && window.innerWidth >= 900);
    dom.desktopHint.classList.toggle("hidden", isTouchDevice && window.innerWidth < 900);

    updateCameraMetrics();
    resetPositionsForServe();
  }

  function executeServe(byPlayer) {
    const serverChar = byPlayer ? state.player : state.bot;
    const dirBias = byPlayer ? getHorizontalInput() : (Math.random() * 2 - 1) * 0.65;

    serverChar.swingType = "normal";
    serverChar.swingDuration = 0.28;
    serverChar.swingTimer = serverChar.swingDuration;
    serverChar.hasHitThisSwing = true;

    const targetX = clamp(dirBias * 1.45 + (Math.random() - 0.5) * 0.35, -1.9, 1.9);
    const targetZ = byPlayer ? -3.45 : 3.45;
    const flightTime = 1.12;

    const startX = serverChar.x + (byPlayer ? 0.22 : -0.22);
    const startY = 1.12;
    const startZ = serverChar.z + (byPlayer ? -0.35 : 0.35);

    launchShuttleToTarget(startX, startY, startZ, targetX, targetZ, flightTime, byPlayer ? "player" : "bot", false);
    sound.hitNormal();
    state.phase = "rally";
    showBanner("");
    updateHud();
  }

  function checkMatchWinner() {
    const p = state.scores.player;
    const b = state.scores.bot;

    if (p >= 15 && p > b) return "player";
    if (b >= 15 && b > p) return "bot";
    if ((p >= 11 || b >= 11) && Math.abs(p - b) >= 2) {
      return p > b ? "player" : "bot";
    }
    return null;
  }

  function awardPoint(winner, reasonText) {
    if (state.phase !== "rally") return;

    state.shuttle.active = false;
    state.scores[winner] += 1;
    state.server = winner;
    updateHud();
    sound.pointScore(winner === "player");

    const who = winner === "player" ? "Poin Pemain" : "Poin Bot";
    showBanner(`${reasonText} — ${who}`);

    const champion = checkMatchWinner();
    if (champion) {
      state.phase = "gameover";
      setTimeout(() => {
        if (state.phase !== "gameover") return;
        dom.resultLevelBadge.textContent = `Level: ${state.difficulty}`;
        dom.resultTitle.textContent = champion === "player" ? "Kamu Menang!" : "Kamu Kalah";
        dom.finalPlayerScore.textContent = String(state.scores.player);
        dom.finalBotScore.textContent = String(state.scores.bot);
        dom.resultSummary.textContent =
          champion === "player"
            ? `Permainan solid melawan bot ${state.difficulty}.`
            : `Bot ${state.difficulty} unggul di poin penentuan.`;
        dom.screenResult.classList.remove("hidden");
        showBanner("");
      }, 950);
    } else {
      state.phase = "point_pause";
      state.pointTimer = 1.35;
    }
  }

  function pauseMatch(reason = "Reli dihentikan sementara.") {
    if (state.phase !== "serve_wait" && state.phase !== "rally" && state.phase !== "point_pause") {
      return;
    }
    state.prevPhaseBeforePause = state.phase;
    state.phase = "paused";
    clearInputs();
    dom.pauseReason.textContent = reason;
    dom.screenPause.classList.remove("hidden");
  }

  function resumeMatch() {
    if (state.phase !== "paused") return;
    dom.screenPause.classList.add("hidden");
    state.phase = state.prevPhaseBeforePause;
  }

  function returnToMenu() {
    clearInputs();
    state.phase = "menu";
    state.shuttle.active = false;
    showBanner("");
    dom.hudTop.classList.add("hidden");
    dom.touchControls.classList.add("hidden");
    dom.desktopHint.classList.add("hidden");
    dom.screenPause.classList.add("hidden");
    dom.screenResult.classList.add("hidden");
    dom.screenMenu.classList.remove("hidden");
  }

  // =========================================================================
  // 7. MEKANIK PUKULAN, LOMPAT SMASH & BALISTIK KOK
  // =========================================================================
  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function launchShuttleToTarget(x0, y0, z0, targetX, targetZ, flightTime, hitter, isSmash) {
    // Kompensasi hambatan udara sederhana agar kok mendarat dekat targetX, targetZ
    const k = PHYSICS.airDrag;
    const expFactor = (1 - Math.exp(-k * flightTime)) / k;
    const vx = (targetX - x0) / Math.max(0.15, expFactor);
    const vz = (targetZ - z0) / Math.max(0.15, expFactor);
    const vy = (0 - y0 + 0.5 * PHYSICS.gravity * flightTime * flightTime) / flightTime;

    const s = state.shuttle;
    s.active = true;
    s.x = x0;
    s.y = y0;
    s.z = z0;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.lastHitter = hitter;
    s.isSmash = isSmash;
  }

  function triggerPlayerNormalAction() {
    sound.unlock();
    if (state.phase === "serve_wait" && state.server === "player") {
      executeServe(true);
      return;
    }
    if (state.phase !== "rally") return;

    const p = state.player;
    if (p.swingTimer > 0) return; // Satu klik = satu ayunan

    p.swingType = "normal";
    p.swingDuration = 0.28;
    p.swingTimer = p.swingDuration;
    p.hasHitThisSwing = false;
    p.aimBiasX = getHorizontalInput();
  }

  function triggerPlayerSmashAction() {
    sound.unlock();
    if (state.phase !== "rally") return;

    const p = state.player;
    if (p.isJumping || p.swingTimer > 0 || p.recoverTimer > 0) return;

    p.isJumping = true;
    p.vy = 5.35; // Puncak lompatan sekitar +1.03 m
    p.swingType = "smash";
    p.swingDuration = 0.48;
    p.swingTimer = p.swingDuration;
    p.hasHitThisSwing = false;
    p.aimBiasX = getHorizontalInput();
  }

  function evaluateShuttleLanding(x, z, lastHitter) {
    const inX = Math.abs(x) <= COURT.halfWidth + COURT.lineWidth;
    const onBotCourt = z <= 0 + COURT.lineWidth && z >= -(COURT.halfLength + COURT.lineWidth);
    const onPlayerCourt = z >= 0 - COURT.lineWidth && z <= COURT.halfLength + COURT.lineWidth;

    if (lastHitter === "player") {
      if (inX && onBotCourt) {
        awardPoint("player", "Masuk!");
      } else {
        awardPoint("bot", "Keluar!");
      }
    } else {
      if (inX && onPlayerCourt) {
        awardPoint("bot", "Masuk!");
      } else {
        awardPoint("player", "Keluar!");
      }
    }
  }

  function predictShuttleLandingOnSide(targetSideSign) {
    // Simulasi cepat ke depan untuk memperkirakan titik jatuh kok di sisi pemain (+1) atau bot (-1)
    const s = state.shuttle;
    if (!s.active) {
      return { x: 0, z: targetSideSign * 4.4, reachable: false };
    }

    let px = s.x;
    let py = s.y;
    let pz = s.z;
    let pvx = s.vx;
    let pvy = s.vy;
    let pvz = s.vz;
    const step = 1 / 60;

    for (let i = 0; i < 150; i++) {
      pvx *= Math.exp(-PHYSICS.airDrag * step);
      pvz *= Math.exp(-PHYSICS.airDrag * step);
      pvy -= PHYSICS.gravity * step;

      px += pvx * step;
      py += pvy * step;
      pz += pvz * step;

      if (py <= 0.15) break;
    }

    return {
      x: clamp(px, -COURT.halfWidth, COURT.halfWidth),
      z: clamp(pz, targetSideSign > 0 ? 1.15 : -COURT.halfLength, targetSideSign > 0 ? COURT.halfLength : -1.15),
      reachable: targetSideSign > 0 ? pvz > 0 : pvz < 0
    };
  }

  function isShuttleInPlayerZone() {
    const p = state.player;
    const s = state.shuttle;
    if (!s.active || s.lastHitter === "player") return false;
    const dx = Math.abs(s.x - p.x);
    const dz = Math.abs(s.z - p.z);
    const racketCenterY = p.y + 1.25;
    const dy = Math.abs(s.y - racketCenterY);
    return dx <= 1.28 && dz <= 1.45 && dy <= 1.25;
  }

  function checkPlayerRacketContact() {
    const p = state.player;
    const s = state.shuttle;
    if (!s.active || p.swingTimer <= 0 || p.hasHitThisSwing) return;

    // Fase aktif ayunan (antara 88% hingga 18% sisa waktu ayunan)
    const progress = 1 - p.swingTimer / p.swingDuration;
    if (progress < 0.12 || progress > 0.85) return;

    const dx = Math.abs(s.x - p.x);
    const dz = Math.abs(s.z - p.z);

    if (p.swingType === "smash") {
      // Smash membutuhkan lompatan & kok cukup tinggi di udara
      const inAirRange = p.y >= 0.25 && s.y >= 1.55 && s.y <= 3.35 && dx <= 1.22 && dz <= 1.38;
      if (inAirRange) {
        p.hasHitThisSwing = true;
        const aimX = clamp(p.aimBiasX * 1.85 + (Math.random() - 0.5) * 0.28, -2.25, 2.25);
        const aimZ = clamp(-3.1 - Math.random() * 2.1, -6.1, -2.3);
        const smashTime = 0.56; // Lintasan tajam & cepat
        launchShuttleToTarget(s.x, s.y, s.z, aimX, aimZ, smashTime, "player", true);
        sound.hitSmash();
        showTimingToast("SMASH!", "#fb923c");
      }
    } else if (p.swingType === "normal") {
      const racketY = p.y + 1.22;
      const dy = Math.abs(s.y - racketY);
      if (dx <= 1.28 && dz <= 1.48 && dy <= 1.18) {
        p.hasHitThisSwing = true;

        // Evaluasi ketepatan timing berdasarkan jarak Z ideal di depan badan
        const idealZOffset = -0.35;
        const timingError = s.z - (p.z + idealZOffset);
        const absErr = Math.abs(timingError);

        let quality = 1.0;
        if (absErr <= 0.48) {
          showTimingToast("Pas!", "#4ade80");
        } else if (timingError < -0.48) {
          quality = 0.65;
          showTimingToast("Terlalu cepat", "#facc15");
        } else {
          quality = 0.65;
          showTimingToast("Terlalu lambat", "#facc15");
        }

        const dir = p.aimBiasX;
        const targetX = clamp(
          dir * (1.85 * quality) + (Math.random() - 0.5) * 0.35,
          -2.32,
          2.32
        );
        const targetZ = clamp(-4.2 - quality * 1.45 + (Math.random() - 0.5) * 0.5, -6.25, -2.5);
        const flightTime = quality > 0.8 ? 0.96 : 1.12;

        launchShuttleToTarget(s.x, s.y, s.z, targetX, targetZ, flightTime, "player", false);
        sound.hitNormal();
      }
    }
  }

  function updateBotAI(dt) {
    const b = state.bot;
    const s = state.shuttle;
    const cfg = BOT_CONFIG[state.difficulty];

    // Update timer reaksi & prediksi posisi kok
    if (s.active && s.lastHitter === "player") {
      b.aiReactionTimer -= dt;
      if (b.aiReactionTimer <= 0) {
        b.aiReactionTimer = cfg.reactionDelay;
        const pred = predictShuttleLandingOnSide(-1);
        const noiseX = (Math.random() * 2 - 1) * cfg.predictionNoise;
        const noiseZ = (Math.random() * 2 - 1) * (cfg.predictionNoise * 0.7);
        b.aiPerceivedX = clamp(pred.x + noiseX, -COURT.halfWidth, COURT.halfWidth);
        b.aiPerceivedZ = clamp(pred.z + noiseZ, -COURT.halfLength + 0.3, -1.25);
      }
      b.targetX = b.aiPerceivedX;
      b.targetZ = b.aiPerceivedZ;
    } else {
      // Kembali ke posisi siap di tengah lapangan lawan
      b.targetX = 0;
      b.targetZ = cfg.homeZ;
    }

    // Gerakan langkah bot dengan batas kecepatan
    const dx = b.targetX - b.x;
    const dz = b.targetZ - b.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.04) {
      const stepDist = Math.min(dist, cfg.moveSpeed * dt);
      b.vx = (dx / dist) * cfg.moveSpeed;
      b.vz = (dz / dist) * cfg.moveSpeed;
      b.x += (dx / dist) * stepDist;
      b.z += (dz / dist) * stepDist;
      b.walkCycle += dt * 11;
    } else {
      b.vx = 0;
      b.vz = 0;
    }

    b.x = clamp(b.x, -COURT.halfWidth, COURT.halfWidth);
    b.z = clamp(b.z, -COURT.halfLength, -1.0);

    // Lompatan bot
    if (b.isJumping) {
      b.y += b.vy * dt;
      b.vy -= 14.5 * dt;
      if (b.y <= 0) {
        b.y = 0;
        b.vy = 0;
        b.isJumping = false;
        b.recoverTimer = 0.22;
      }
    }
    if (b.recoverTimer > 0) b.recoverTimer -= dt;
    if (b.swingTimer > 0) b.swingTimer -= dt;

    // Keputusan ayunan bot saat kok memasuki zona jangkauannya
    if (s.active && s.lastHitter === "player" && b.swingTimer <= 0 && b.recoverTimer <= 0) {
      const distX = Math.abs(s.x - b.x);
      const distZ = Math.abs(s.z - b.z);

      if (distX <= 1.25 && distZ <= 1.38 && s.y <= 3.1 && s.y >= 0.35) {
        // Peluang salah pukul sesuai tingkat kesulitan
        if (Math.random() < cfg.missChance) {
          b.swingType = "normal";
          b.swingDuration = 0.30;
          b.swingTimer = b.swingDuration;
          b.hasHitThisSwing = true; // Sengaja meleset
          return;
        }

        const canSmash = s.y >= cfg.smashMinHeight && Math.random() < cfg.smashChance;
        if (canSmash) {
          b.isJumping = true;
          b.vy = 4.6;
          b.swingType = "smash";
          b.swingDuration = 0.42;
          b.swingTimer = b.swingDuration;
          b.hasHitThisSwing = true;

          // Arahkan menjauh dari posisi pemain
          const awaySign = state.player.x >= 0 ? -1 : 1;
          const aimX = clamp(
            awaySign * (0.9 + Math.random() * cfg.aimSpread),
            -2.25,
            2.25
          );
          const aimZ = clamp(3.3 + Math.random() * 2.3, 2.6, 6.1);
          launchShuttleToTarget(s.x, s.y, s.z, aimX, aimZ, 0.62, "bot", true);
          sound.hitSmash();
        } else {
          b.swingType = "normal";
          b.swingDuration = 0.28;
          b.swingTimer = b.swingDuration;
          b.hasHitThisSwing = true;

          const awaySign = state.player.x >= 0 ? -1 : 1;
          const aimX = clamp(
            awaySign * (0.35 + Math.random() * cfg.aimSpread) + (Math.random() - 0.5) * 0.5,
            -2.3,
            2.3
          );
          const aimZ = clamp(4.0 + Math.random() * 1.9, 2.7, 6.2);
          const flightTime = state.difficulty === "Easy" ? 1.15 : state.difficulty === "Medium" ? 1.02 : 0.92;
          launchShuttleToTarget(s.x, s.y, s.z, aimX, aimZ, flightTime, "bot", false);
          sound.hitNormal();
        }
      }
    }
  }

  function updateSimulation(dt) {
    if (state.toastTimer > 0) {
      state.toastTimer -= dt;
      if (state.toastTimer <= 0) {
        dom.timingToast.classList.add("hidden");
      }
    }

    if (state.phase === "point_pause") {
      state.pointTimer -= dt;
      if (state.pointTimer <= 0) {
        state.phase = "serve_wait";
        resetPositionsForServe();
      }
      return;
    }

    if (state.phase === "serve_wait") {
      // Izinkan pemain menyesuaikan posisi X sedikit saat siap servis
      const p = state.player;
      const moveX = getHorizontalInput();
      p.x = clamp(p.x + moveX * 3.4 * dt, -COURT.halfWidth + 0.2, COURT.halfWidth - 0.2);
      if (moveX !== 0) p.walkCycle += dt * 10;

      if (state.server === "player") {
        state.shuttle.x = p.x + 0.24;
        state.shuttle.y = 1.12;
        state.shuttle.z = p.z - 0.32;
      } else {
        state.botServeTimer -= dt;
        if (state.botServeTimer <= 0) {
          executeServe(false);
        }
      }
      return;
    }

    if (state.phase !== "rally") return;

    // 1. Update pergerakan pemain (horizontal manual + bantuan kedalaman otomatis)
    const p = state.player;
    const moveX = getHorizontalInput();
    const playerHorizSpeed = 5.35;
    p.vx = moveX * playerHorizSpeed;
    p.x = clamp(p.x + p.vx * dt, -COURT.halfWidth, COURT.halfWidth);

    // Bantuan kedalaman Z yang mulus dengan kecepatan terbatas
    let desiredZ = 4.45;
    if (state.shuttle.active && state.shuttle.lastHitter === "bot") {
      const pred = predictShuttleLandingOnSide(1);
      if (pred.reachable) {
        desiredZ = clamp(pred.z + 0.32, 1.35, COURT.halfLength - 0.15);
      }
    }
    const dzAssist = desiredZ - p.z;
    const maxAssistSpeed = 2.75; // Kecepatan terbatas agar terasa alami
    if (Math.abs(dzAssist) > 0.03) {
      const stepZ = Math.sign(dzAssist) * Math.min(Math.abs(dzAssist), maxAssistSpeed * dt);
      p.vz = stepZ / dt;
      p.z += stepZ;
    } else {
      p.vz = 0;
    }

    if (Math.hypot(p.vx, p.vz) > 0.25) {
      p.walkCycle += dt * 12;
    }

    // Lompatan & pemulihan smash pemain
    if (p.isJumping) {
      p.y += p.vy * dt;
      p.vy -= 14.2 * dt;
      if (p.y <= 0) {
        p.y = 0;
        p.vy = 0;
        p.isJumping = false;
        p.recoverTimer = 0.26;
      }
    }
    if (p.recoverTimer > 0) p.recoverTimer -= dt;
    if (p.swingTimer > 0) p.swingTimer -= dt;

    // 2. Update Bot AI
    updateBotAI(dt);

    // 3. Simulasi fisik kok dengan deteksi lintasan kontinyu (anti-tunneling)
    const s = state.shuttle;
    if (!s.active) return;

    const prevX = s.x;
    const prevY = s.y;
    const prevZ = s.z;

    s.vx *= Math.exp(-PHYSICS.airDrag * dt);
    s.vz *= Math.exp(-PHYSICS.airDrag * dt);
    s.vy -= PHYSICS.gravity * dt;

    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.z += s.vz * dt;

    // Deteksi persilangan bidang net (z = 0) di antara langkah simulasi
    if ((prevZ > 0 && s.z <= 0) || (prevZ < 0 && s.z >= 0)) {
      const tNet = Math.abs(prevZ) / (Math.abs(prevZ) + Math.abs(s.z));
      const yAtNet = prevY + (s.y - prevY) * tNet;
      const xAtNet = prevX + (s.x - prevX) * tNet;

      if (Math.abs(xAtNet) <= COURT.halfWidth + 0.35 && yAtNet < COURT.netHeight) {
        // Kena net dan gagal menyeberang
        s.z = prevZ > 0 ? 0.05 : -0.05;
        s.y = Math.max(0.2, yAtNet);
        sound.netHit();
        const winner = s.lastHitter === "player" ? "bot" : "player";
        awardPoint(winner, "Kena net!");
        return;
      }
    }

    // Cek kontak raket pemain
    checkPlayerRacketContact();
    if (!s.active) return;

    // Deteksi kok menyentuh lantai (y <= 0) di antara langkah simulasi
    if (s.y <= 0) {
      const tFloor = prevY / Math.max(0.0001, prevY - s.y);
      const landX = prevX + (s.x - prevX) * clamp(tFloor, 0, 1);
      const landZ = prevZ + (s.z - prevZ) * clamp(tFloor, 0, 1);
      s.x = landX;
      s.y = 0;
      s.z = landZ;
      sound.shuttleDrop();
      evaluateShuttleLanding(landX, landZ, s.lastHitter);
    }
  }

  // =========================================================================
  // 8. RENDERING LAPANGAN, NET, KARAKTER 2D & KOK
  // =========================================================================
  function drawCourtPolygon(c, pts, fillStyle) {
    c.beginPath();
    c.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      c.lineTo(pts[i].x, pts[i].y);
    }
    c.closePath();
    c.fillStyle = fillStyle;
    c.fill();
  }

  function drawLineSegment3D(c, x1, y1, z1, x2, y2, z2, widthWorld = 0.04, color = "#f8fafc") {
    const p1 = projectPoint(x1, y1, z1);
    const p2 = projectPoint(x2, y2, z2);
    c.beginPath();
    c.moveTo(p1.x, p1.y);
    c.lineTo(p2.x, p2.y);
    c.strokeStyle = color;
    c.lineWidth = Math.max(1.5, ((p1.scale + p2.scale) * 0.5) * widthWorld);
    c.stroke();
  }

  function renderStaticCourtBackground() {
    const w = camera.width;
    const h = camera.height;

    // Latar dinding & lantai GOR indoor
    const hallGrad = bgCtx.createLinearGradient(0, 0, 0, h);
    hallGrad.addColorStop(0, "#0b1120");
    hallGrad.addColorStop(0.28, "#172554");
    hallGrad.addColorStop(0.29, "#14532d");
    hallGrad.addColorStop(1, "#052e16");
    bgCtx.fillStyle = hallGrad;
    bgCtx.fillRect(0, 0, w, h);

    // Lampu sorot arena di bagian atas dinding
    bgCtx.fillStyle = "rgba(255, 255, 255, 0.06)";
    for (let i = 1; i <= 4; i++) {
      const lx = (w / 5) * i;
      bgCtx.beginPath();
      bgCtx.ellipse(lx, h * 0.11, w * 0.055, h * 0.015, 0, 0, Math.PI * 2);
      bgCtx.fill();
    }

    // Area luar lapangan (karpet hijau tua)
    const padX = COURT.halfWidth + 1.1;
    const padZ = COURT.halfLength + 1.1;
    const outerCorners = [
      projectPoint(-padX, 0, -padZ),
      projectPoint(padX, 0, -padZ),
      projectPoint(padX, 0, padZ),
      projectPoint(-padX, 0, padZ)
    ];
    drawCourtPolygon(bgCtx, outerCorners, "#166534");

    // Area bermain utama (karpet biru-hijau badminton kontras)
    const courtCorners = [
      projectPoint(-COURT.halfWidth, 0, -COURT.halfLength),
      projectPoint(COURT.halfWidth, 0, -COURT.halfLength),
      projectPoint(COURT.halfWidth, 0, COURT.halfLength),
      projectPoint(-COURT.halfWidth, 0, COURT.halfLength)
    ];
    drawCourtPolygon(bgCtx, courtCorners, "#0d9488");

    // Bayangan tipis di bawah net
    const netShadow = [
      projectPoint(-COURT.halfWidth, 0, -0.18),
      projectPoint(COURT.halfWidth, 0, -0.18),
      projectPoint(COURT.halfWidth, 0, 0.18),
      projectPoint(-COURT.halfWidth, 0, 0.18)
    ];
    drawCourtPolygon(bgCtx, netShadow, "rgba(0, 0, 0, 0.22)");

    // Garis-garis putih lapangan
    const hw = COURT.halfWidth;
    const hl = COURT.halfLength;
    const ssz = COURT.shortServiceZ;

    // Garis samping tunggal (kiri & kanan)
    drawLineSegment3D(bgCtx, -hw, 0, -hl, -hw, 0, hl, 0.045);
    drawLineSegment3D(bgCtx, hw, 0, -hl, hw, 0, hl, 0.045);

    // Baseline belakang (lawan) & depan (pemain)
    drawLineSegment3D(bgCtx, -hw, 0, -hl, hw, 0, -hl, 0.05);
    drawLineSegment3D(bgCtx, -hw, 0, hl, hw, 0, hl, 0.055);

    // Garis servis pendek (sisi lawan & sisi pemain)
    drawLineSegment3D(bgCtx, -hw, 0, -ssz, hw, 0, -ssz, 0.04);
    drawLineSegment3D(bgCtx, -hw, 0, ssz, hw, 0, ssz, 0.04);

    // Garis tengah servis
    drawLineSegment3D(bgCtx, 0, 0, -hl, 0, 0, -ssz, 0.035);
    drawLineSegment3D(bgCtx, 0, 0, ssz, 0, 0, hl, 0.035);
  }

  function drawNet() {
    const postX = COURT.halfWidth + 0.24;
    const topY = COURT.netHeight;
    const bottomY = 0.72;

    const pLeftTop = projectPoint(-postX, topY, 0);
    const pRightTop = projectPoint(postX, topY, 0);
    const pLeftBot = projectPoint(-postX, bottomY, 0);
    const pRightBot = projectPoint(postX, bottomY, 0);
    const pLeftFloor = projectPoint(-postX, 0, 0);
    const pRightFloor = projectPoint(postX, 0, 0);

    // Jaring net semi-transparan
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pLeftTop.x, pLeftTop.y);
    ctx.lineTo(pRightTop.x, pRightTop.y);
    ctx.lineTo(pRightBot.x, pRightBot.y);
    ctx.lineTo(pLeftBot.x, pLeftBot.y);
    ctx.closePath();
    ctx.fillStyle = "rgba(15, 23, 42, 0.36)";
    ctx.fill();

    // Pola kotak-kotak net
    ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
    ctx.lineWidth = 1;
    const cols = 26;
    for (let i = 1; i < cols; i++) {
      const t = i / cols;
      const tx = pLeftTop.x + (pRightTop.x - pLeftTop.x) * t;
      const ty = pLeftTop.y + (pRightTop.y - pLeftTop.y) * t;
      const bx = pLeftBot.x + (pRightBot.x - pLeftBot.x) * t;
      const by = pLeftBot.y + (pRightBot.y - pLeftBot.y) * t;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    for (let r = 1; r <= 3; r++) {
      const rt = r / 4;
      ctx.beginPath();
      ctx.moveTo(pLeftTop.x, pLeftTop.y + (pLeftBot.y - pLeftTop.y) * rt);
      ctx.lineTo(pRightTop.x, pRightTop.y + (pRightBot.y - pRightTop.y) * rt);
      ctx.stroke();
    }

    // Tiang net kiri & kanan
    const postWidth = Math.max(3, pLeftFloor.scale * 0.065);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = postWidth;
    ctx.beginPath();
    ctx.moveTo(pLeftFloor.x, pLeftFloor.y);
    ctx.lineTo(pLeftTop.x, pLeftTop.y - 2);
    ctx.moveTo(pRightFloor.x, pRightFloor.y);
    ctx.lineTo(pRightTop.x, pRightTop.y - 2);
    ctx.stroke();

    // Pita putih atas net yang tegas
    const tapeWidth = Math.max(3.5, pLeftTop.scale * COURT.netTapeThickness);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = tapeWidth;
    ctx.beginPath();
    ctx.moveTo(pLeftTop.x, pLeftTop.y);
    ctx.lineTo(pRightTop.x, pRightTop.y);
    ctx.stroke();
    ctx.restore();
  }

  function drawCharacter(char) {
    const floorProj = projectPoint(char.x, 0, char.z);
    const bodyProj = projectPoint(char.x, char.y, char.z);
    const s = bodyProj.scale;

    // Bayangan di lantai
    const shadowScale = Math.max(0.55, 1 - char.y * 0.28);
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
    ctx.beginPath();
    ctx.ellipse(
      floorProj.x,
      floorProj.y,
      s * 0.34 * shadowScale,
      s * 0.11 * shadowScale,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // Indikator lingkaran zona pukul di bawah pemain saat kok masuk jangkauan
    if (char.isPlayer && isShuttleInPlayerZone()) {
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = Math.max(2, s * 0.035);
      ctx.beginPath();
      ctx.ellipse(floorProj.x, floorProj.y, s * 0.65, s * 0.22, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const cx = bodyProj.x;
    const baseY = bodyProj.y;

    // Animasi langkah kaki
    const stepOffset = Math.sin(char.walkCycle) * s * 0.07;
    const jerseyColor = char.isPlayer ? "#0284c7" : "#e11d48";
    const jerseyTrim = char.isPlayer ? "#7dd3fc" : "#fda4af";
    const shortsColor = "#0f172a";
    const skinColor = char.isPlayer ? "#eab308" : "#f59e0b";

    // Kaki kiri & kanan
    ctx.strokeStyle = "#f8fafc";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(3, s * 0.09);

    ctx.beginPath();
    ctx.moveTo(cx - s * 0.11, baseY - s * 0.56);
    ctx.lineTo(cx - s * 0.13, baseY - s * 0.06 + stepOffset);
    ctx.moveTo(cx + s * 0.11, baseY - s * 0.56);
    ctx.lineTo(cx + s * 0.13, baseY - s * 0.06 - stepOffset);
    ctx.stroke();

    // Sepatu
    ctx.fillStyle = char.isPlayer ? "#38bdf8" : "#fb7185";
    ctx.fillRect(cx - s * 0.2, baseY - s * 0.1 + stepOffset, s * 0.14, s * 0.08);
    ctx.fillRect(cx + s * 0.06, baseY - s * 0.1 - stepOffset, s * 0.14, s * 0.08);

    // Celana pendek
    ctx.fillStyle = shortsColor;
    ctx.beginPath();
    ctx.roundRect(cx - s * 0.2, baseY - s * 0.72, s * 0.4, s * 0.22, s * 0.05);
    ctx.fill();

    // Badan / Jersey
    ctx.fillStyle = jerseyColor;
    ctx.beginPath();
    ctx.roundRect(cx - s * 0.24, baseY - s * 1.24, s * 0.48, s * 0.55, s * 0.09);
    ctx.fill();

    // Detail bahu / punggung jersey agar sudut kamera belakang/depan sangat jelas
    ctx.fillStyle = jerseyTrim;
    if (char.isPlayer) {
      // Pemain terlihat dari belakang: garis punggung & nomor
      ctx.fillRect(cx - s * 0.16, baseY - s * 1.12, s * 0.32, s * 0.06);
      ctx.fillStyle = "#ffffff";
      ctx.font = `bold ${Math.max(8, Math.round(s * 0.16))}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText("1", cx, baseY - s * 0.85);
    } else {
      // Bot terlihat dari depan: kerah V & garis dada
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.09, baseY - s * 1.24);
      ctx.lineTo(cx, baseY - s * 1.11);
      ctx.lineTo(cx + s * 0.09, baseY - s * 1.24);
      ctx.closePath();
      ctx.fill();
    }

    // Kepala & rambut
    const headY = baseY - s * 1.44;
    ctx.fillStyle = "#f1c27d";
    ctx.beginPath();
    ctx.arc(cx, headY, s * 0.17, 0, Math.PI * 2);
    ctx.fill();

    // Rambut (jika pemain dari belakang menutupi bagian belakang kepala, jika bot hanya atas kepala)
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    if (char.isPlayer) {
      ctx.arc(cx, headY - s * 0.02, s * 0.175, 0, Math.PI * 2);
    } else {
      ctx.arc(cx, headY - s * 0.03, s * 0.175, Math.PI, Math.PI * 2);
    }
    ctx.fill();

    // Lengan kiri (penyeimbang)
    ctx.strokeStyle = "#f1c27d";
    ctx.lineWidth = Math.max(2.5, s * 0.075);
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.24, baseY - s * 1.16);
    ctx.lineTo(cx - s * 0.36, baseY - s * 0.88);
    ctx.stroke();

    // Lengan kanan & Raket (animasi ayunan & smash)
    let swingAngle = -0.55; // Pose siap
    if (char.swingTimer > 0) {
      const prog = 1 - char.swingTimer / char.swingDuration;
      if (char.swingType === "smash") {
        swingAngle = -1.6 + prog * 3.1;
      } else {
        swingAngle = -1.1 + prog * 2.3;
      }
    }

    const shoulderX = cx + s * 0.24;
    const shoulderY = baseY - s * 1.16;
    const handX = shoulderX + Math.cos(swingAngle) * s * 0.28;
    const handY = shoulderY + Math.sin(swingAngle) * s * 0.28;

    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.lineTo(handX, handY);
    ctx.stroke();

    // Gagang & kepala raket
    const racketTipX = handX + Math.cos(swingAngle - 0.35) * s * 0.42;
    const racketTipY = handY + Math.sin(swingAngle - 0.35) * s * 0.42;

    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = Math.max(2, s * 0.035);
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(racketTipX, racketTipY);
    ctx.stroke();

    // Bingkai kepala raket
    ctx.strokeStyle = char.swingType === "smash" && char.swingTimer > 0 ? "#fb923c" : skinColor;
    ctx.lineWidth = Math.max(2, s * 0.035);
    ctx.beginPath();
    ctx.ellipse(
      racketTipX,
      racketTipY,
      s * 0.11,
      s * 0.16,
      swingAngle + 0.4,
      0,
      Math.PI * 2
    );
    ctx.stroke();

    ctx.restore();
  }

  function drawShuttle() {
    const s = state.shuttle;
    const floorProj = projectPoint(s.x, 0, s.z);
    const shuttleProj = projectPoint(s.x, s.y, s.z);
    const sc = shuttleProj.scale;

    ctx.save();

    // Bayangan kok di permukaan lapangan (membantu baca titik jatuh)
    const heightFactor = Math.max(0.35, 1 - s.y * 0.16);
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.beginPath();
    ctx.ellipse(
      floorProj.x,
      floorProj.y,
      Math.max(3, sc * 0.13 * heightFactor),
      Math.max(1.5, sc * 0.05 * heightFactor),
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // Jejak gerak saat smash (jika FX penuh aktif)
    if (state.fxFull && s.isSmash && s.trail.length > 1) {
      for (let i = 0; i < s.trail.length; i++) {
        const pt = projectPoint(s.trail[i].x, s.trail[i].y, s.trail[i].z);
        const alpha = ((i + 1) / s.trail.length) * 0.45;
        ctx.fillStyle = `rgba(251, 146, 60, ${alpha})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(2, pt.scale * 0.07), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Lingkaran sorot saat kok masuk zona pukul pemain
    const inZone = isShuttleInPlayerZone();
    const radius = Math.max(4.5, sc * 0.095);

    if (inZone) {
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(shuttleProj.x, shuttleProj.y, radius * 1.9, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Bulu kok (kerucut putih terang dengan garis luar kontras)
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(shuttleProj.x - radius * 0.95, shuttleProj.y - radius * 1.1);
    ctx.lineTo(shuttleProj.x + radius * 0.95, shuttleProj.y - radius * 1.1);
    ctx.lineTo(shuttleProj.x + radius * 0.45, shuttleProj.y + radius * 0.4);
    ctx.lineTo(shuttleProj.x - radius * 0.45, shuttleProj.y + radius * 0.4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Kepala gabus kok
    ctx.fillStyle = inZone ? "#facc15" : "#f8fafc";
    ctx.beginPath();
    ctx.arc(shuttleProj.x, shuttleProj.y + radius * 0.45, radius * 0.58, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  function renderFrame() {
    // 1. Gambar latar lapangan statis dari buffer
    ctx.drawImage(bgCanvas, 0, 0, camera.width, camera.height);

    // 2. Urutkan objek dinamis dari jauh ke dekat (painter's algorithm)
    // Objek dengan z lebih kecil berada lebih jauh dari kamera.
    // Net berada tepat pada z = 0.
    const renderList = [
      { z: state.bot.z, draw: () => drawCharacter(state.bot) },
      { z: 0, draw: () => drawNet() },
      { z: state.shuttle.z, draw: () => drawShuttle() },
      { z: state.player.z, draw: () => drawCharacter(state.player) }
    ];

    renderList.sort((a, b) => a.z - b.z);
    for (let i = 0; i < renderList.length; i++) {
      renderList[i].draw();
    }
  }

  // =========================================================================
  // 9. LOOP UTAMA (FIXED TIMESTEP + REQUESTANIMATIONFRAME)
  // =========================================================================
  let lastTimestamp = 0;
  let accumulator = 0;
  let trailSampleTimer = 0;

  function gameLoop(timestamp) {
    if (!lastTimestamp) lastTimestamp = timestamp;
    const rawDt = (timestamp - lastTimestamp) / 1000;
    lastTimestamp = timestamp;
    const frameDt = Math.min(rawDt, PHYSICS.maxFrameDt);

    if (state.phase !== "menu" && state.phase !== "paused" && state.phase !== "gameover") {
      accumulator += frameDt;
      let subSteps = 0;
      while (accumulator >= PHYSICS.fixedDt && subSteps < 10) {
        updateSimulation(PHYSICS.fixedDt);
        accumulator -= PHYSICS.fixedDt;
        subSteps++;
      }

      if (state.shuttle.active && state.shuttle.isSmash) {
        trailSampleTimer += frameDt;
        if (trailSampleTimer >= 0.02) {
          trailSampleTimer = 0;
          state.shuttle.trail.push({
            x: state.shuttle.x,
            y: state.shuttle.y,
            z: state.shuttle.z
          });
          if (state.shuttle.trail.length > 7) state.shuttle.trail.shift();
        }
      } else {
        state.shuttle.trail.length = 0;
      }
    }

    renderFrame();
    window.requestAnimationFrame(gameLoop);
  }

  // =========================================================================
  // 10. EVENT LISTENER KEYBOARD, MOUSE, SENTUH, RESIZE & VISIBILITY
  // =========================================================================
  window.addEventListener("keydown", (e) => {
    const isPlayingState =
      state.phase === "serve_wait" ||
      state.phase === "rally" ||
      state.phase === "point_pause" ||
      state.phase === "paused";

    if (isPlayingState && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(e.code)) {
      e.preventDefault();
    }

    if (e.code === "Escape") {
      if (state.phase === "paused") {
        resumeMatch();
      } else if (state.phase === "serve_wait" || state.phase === "rally" || state.phase === "point_pause") {
        pauseMatch("Pertandingan dijeda (Esc).");
      }
      return;
    }

    if (e.repeat) return; // Satu aksi per penekanan tombol

    if (e.code === "KeyA" || e.code === "ArrowLeft") {
      state.input.leftKey = true;
    } else if (e.code === "KeyD" || e.code === "ArrowRight") {
      state.input.rightKey = true;
    } else if (e.code === "Space") {
      if (state.phase === "rally") {
        triggerPlayerSmashAction();
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "KeyA" || e.code === "ArrowLeft") {
      state.input.leftKey = false;
    } else if (e.code === "KeyD" || e.code === "ArrowRight") {
      state.input.rightKey = false;
    }
  });

  // Klik kiri khusus di area canvas lapangan
  dom.canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (state.phase === "serve_wait" || state.phase === "rally") {
      triggerPlayerNormalAction();
    }
  });

  // Helper tombol sentuh dengan pointer capture agar multi-touch halus
  function bindTouchHoldButton(btn, onChange) {
    let activePointerId = null;

    const release = (e) => {
      if (activePointerId !== null && (!e || e.pointerId === activePointerId)) {
        activePointerId = null;
        btn.classList.remove("pressed");
        onChange(false);
      }
    };

    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activePointerId !== null) return;
      activePointerId = e.pointerId;
      try {
        btn.setPointerCapture(e.pointerId);
      } catch (_) {}
      btn.classList.add("pressed");
      onChange(true);
    });

    btn.addEventListener("pointerup", release);
    btn.addEventListener("pointercancel", release);
    btn.addEventListener("lostpointercapture", () => release(null));
  }

  function bindTouchActionButton(btn, onTrigger) {
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.classList.add("pressed");
      onTrigger();
    });
    const clearPress = () => btn.classList.remove("pressed");
    btn.addEventListener("pointerup", clearPress);
    btn.addEventListener("pointercancel", clearPress);
    btn.addEventListener("pointerleave", clearPress);
  }

  bindTouchHoldButton(dom.touchLeft, (pressed) => {
    state.input.touchLeft = pressed;
  });

  bindTouchHoldButton(dom.touchRight, (pressed) => {
    state.input.touchRight = pressed;
  });

  bindTouchActionButton(dom.touchHit, () => {
    triggerPlayerNormalAction();
  });

  bindTouchActionButton(dom.touchSmash, () => {
    triggerPlayerSmashAction();
  });

  // Pilihan tingkat kesulitan
  dom.diffButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.difficulty = btn.dataset.level;
      dom.diffButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-checked", String(active));
      });
    });
  });

  // Toggle Suara & Efek Visual
  function syncToggleLabels() {
    const soundText = `Suara: ${sound.enabled ? "Nyala" : "Mati"}`;
    dom.btnSound.textContent = soundText;
    dom.btnMenuSound.textContent = soundText;
    dom.btnSound.setAttribute("aria-pressed", String(sound.enabled));

    const fxText = `FX: ${state.fxFull ? "Penuh" : "Ringan"}`;
    dom.btnFx.textContent = fxText;
    dom.btnMenuFx.textContent = `Efek: ${state.fxFull ? "Penuh" : "Ringan"}`;
    dom.btnFx.setAttribute("aria-pressed", String(state.fxFull));
  }

  function toggleSound() {
    sound.enabled = !sound.enabled;
    if (sound.enabled) sound.unlock();
    syncToggleLabels();
  }

  function toggleFx() {
    state.fxFull = !state.fxFull;
    syncToggleLabels();
  }

  dom.btnSound.addEventListener("click", toggleSound);
  dom.btnMenuSound.addEventListener("click", toggleSound);
  dom.btnFx.addEventListener("click", toggleFx);
  dom.btnMenuFx.addEventListener("click", toggleFx);

  // Navigasi Menu, Jeda, dan Ulangi
  dom.btnStart.addEventListener("click", startMatch);
  dom.btnPause.addEventListener("click", () => pauseMatch("Pertandingan dijeda."));
  dom.btnResume.addEventListener("click", resumeMatch);
  dom.btnRestartPause.addEventListener("click", startMatch);
  dom.btnPlayAgain.addEventListener("click", startMatch);
  dom.btnMenuPause.addEventListener("click", returnToMenu);
  dom.btnResultMenu.addEventListener("click", returnToMenu);

  // Jeda otomatis saat pindah tab atau jendela kehilangan fokus
  document.addEventListener("visibilitychange", () => {
    clearInputs();
    if (document.hidden && (state.phase === "rally" || state.phase === "serve_wait" || state.phase === "point_pause")) {
      pauseMatch("Tab disembunyikan. Tekan Lanjutkan saat siap.");
    }
  });

  window.addEventListener("blur", () => {
    clearInputs();
    if (state.phase === "rally" || state.phase === "serve_wait" || state.phase === "point_pause") {
      pauseMatch("Jendela kehilangan fokus. Tekan Lanjutkan saat siap.");
    }
  });

  // Responsivitas resize & rotasi layar tanpa mereset status pertandingan
  window.addEventListener("resize", () => {
    updateCameraMetrics();
    if (state.phase !== "menu") {
      const isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;
      dom.touchControls.classList.toggle("hidden", !isTouchDevice && window.innerWidth >= 900);
      dom.desktopHint.classList.toggle("hidden", isTouchDevice && window.innerWidth < 900);
    }
  });

  // Inisialisasi awal
  syncToggleLabels();
  updateCameraMetrics();
  window.requestAnimationFrame(gameLoop);
})();