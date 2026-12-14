// 主催PCから会場スピーカーに流す音（参加者のスマホは鳴らさない）。
// 音源ファイルは使わず、その場で合成している（考え中のBGM・残り5秒・締め切りのゴング・正解発表・順位発表）。
const Sound = (() => {
  let ctx = null, master = null, bgmIv = null, bgmNext = 0, bgmStep = 0, tickIv = null;
  const isPhone = matchMedia("(pointer:coarse)").matches;
  const st = {
    on: localStorage.getItem("soundOn") !== null ? localStorage.getItem("soundOn") === "1" : !isPhone,
    vol: +(localStorage.getItem("soundVol") || 0.7),
  };

  function ac() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = st.vol;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  // ブラウザは画面を触るまで音を出せないので、最初のクリックで準備する
  addEventListener("pointerdown", () => st.on && ac(), { capture: true });

  function tone(freq, t, dur, { type = "sine", vol = 0.3, attack = 0.005, release = dur, to = null } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.01, release));
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + Math.max(dur, release) + 0.05);
  }
  function noise(t, dur, vol = 0.2, hp = 1000) {
    const n = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; f.type = "highpass"; f.frequency.value = hp;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t);
  }
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);

  // 考え中のBGM: 軽いベースと、ころころしたアルペジオ（16ステップを繰り返す）
  const BASS = [48, 48, 55, 55, 53, 53, 55, 55];
  const ARP = [72, 76, 79, 76, 74, 77, 81, 77, 72, 76, 79, 84, 79, 76, 74, 71];
  const STEP = 60 / 132 / 2; // 8分音符
  function bgmSchedule() {
    while (bgmNext < ctx.currentTime + 0.25) {
      const i = bgmStep % 16, bar = Math.floor(bgmStep / 16) % 2;
      if (i % 2 === 0) tone(hz(BASS[(i / 2) % 8]), bgmNext, STEP * 1.6, { type: "triangle", vol: 0.22 });
      tone(hz(ARP[i] + (bar ? 2 : 0)), bgmNext, STEP * 0.9, { type: "square", vol: 0.045, release: STEP * 0.8 });
      if (i % 4 === 2) noise(bgmNext, 0.05, 0.05, 6000);
      bgmNext += STEP;
      bgmStep++;
    }
  }
  function startBgm(deadline, offset) {
    stopBgm();
    if (!st.on) return;
    ac();
    bgmNext = ctx.currentTime + 0.05;
    bgmStep = 0;
    bgmIv = setInterval(bgmSchedule, 80);
    bgmSchedule();
    // 残り5秒から1秒ごとに「ピッ」
    if (deadline) {
      let last = null;
      tickIv = setInterval(() => {
        const left = Math.ceil((deadline - Date.now() - offset) / 1000);
        if (left !== last && left >= 1 && left <= 5) tone(left === 1 ? 1760 : 1320, ctx.currentTime, 0.12, { vol: 0.25 });
        last = left;
      }, 100);
    }
  }
  function stopBgm() {
    clearInterval(bgmIv); clearInterval(tickIv);
    bgmIv = tickIv = null;
  }

  const fx = {
    // 締め切りのゴング
    gong() {
      const t = ac().currentTime;
      [[110, 0.5], [164, 0.3], [231, 0.2], [298, 0.15], [415, 0.08]].forEach(([f, v]) => tone(f, t, 3.2, { vol: v, attack: 0.01, release: 3.2 }));
      noise(t, 0.15, 0.15, 2000);
    },
    // 答え合わせ: 「ピンポン」
    chime() {
      const t = ac().currentTime;
      tone(hz(88), t, 0.5, { vol: 0.3, release: 0.6 });
      tone(hz(84), t + 0.22, 0.9, { vol: 0.3, release: 1.0 });
    },
    // 順位発表: 短いファンファーレ
    fanfare(big = false) {
      const t0 = ac().currentTime;
      let t = t0;
      if (big) { // ドラムロール
        for (let i = 0; i < 24; i++) noise(t0 + i * 0.06, 0.08, 0.06 + i * 0.006, 300);
        t = t0 + 1.5;
      }
      const notes = [[67, 0.12], [67, 0.12], [67, 0.12], [72, 0.5], [67, 0.2], [72, 0.9]];
      for (const [m, d] of notes) {
        [0, 4, 7].forEach((iv, k) => tone(hz(m + iv - (k ? 12 : 0)), t, d, { type: "sawtooth", vol: k ? 0.05 : 0.09, attack: 0.02, release: d + 0.15 }));
        t += d + 0.03;
      }
    },
  };

  // 主催画面に届いた状態の変わり目で鳴らす
  let prev = null, last = null;
  function onState(s, offset, bonus) {
    const p = prev;
    last = { s, offset };
    prev = { phase: s.phase, qi: s.qi, openedAt: s.openedAt };
    if (s.phase !== "answering") stopBgm();
    if (!st.on) return;
    if (s.phase === "answering" && (!p || p.phase !== "answering" || p.openedAt !== s.openedAt)) startBgm(s.deadline, offset);
    if (!p || p.phase === s.phase) return;
    if (p.phase === "answering" && s.phase === "closed") fx.gong();
    if (p.phase === "closed" && s.phase === "reveal") fx.chime();
    // 特別問題を出したとき
    if (bonus && s.phase === "question" && p.phase !== "answering") fx.fanfare(false);
    if (s.phase === "ranking") fx.fanfare(false);
    if (s.phase === "final") fx.fanfare(true);
  }

  function setOn(on) {
    st.on = on;
    localStorage.setItem("soundOn", on ? "1" : "0");
    if (!on) return stopBgm();
    ac();
    if (last && last.s.phase === "answering") startBgm(last.s.deadline, last.offset);
  }
  function setVol(v) {
    st.vol = v;
    localStorage.setItem("soundVol", String(v));
    if (master) master.gain.value = v;
  }
  function test() {
    if (!st.on) return;
    fx.chime();
  }
  return { st, onState, setOn, setVol, test, fx };
})();
