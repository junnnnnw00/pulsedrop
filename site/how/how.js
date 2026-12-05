// Figures of "How Pulsedrop hears a song". Every curve is measured data from scripts/how-data.ts (data.json):
// what the code in src/audio produced for two real recordings and a few synthetic ones. Nothing is drawn by hand.
(async () => {
  const ko = document.documentElement.lang === 'ko';
  const T = (en, k) => (ko ? k : en);
  const src = document.querySelector('script[data-data]').dataset.data;
  const D = await (await fetch(src)).json();
  // scores against human annotations (scripts/eval-real.ts --publish), kept apart from the two songs' data
  D.results = await fetch(src.replace('data.json', 'results.json')).then((r) => r.json()).catch(() => undefined);

  // numbers in the text (the pages carry the values already; this keeps them in step with the data files)
  document.querySelectorAll('[data-num]').forEach((el) => {
    const v = el.dataset.num.split('.').reduce((o, k) => o?.[k], D);
    if (v === undefined) return;
    el.textContent = (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(el.dataset.fix ? +el.dataset.fix : 2)) : v) + (el.dataset.suffix ?? '');
  });

  const C = { bg: '#000', grid: '#1d1d2b', dim: '#6f6f8c', text: '#dedeea', gold: '#dcc67d', lcd: '#00e400', red: '#ff5a4d', blue: '#5aa7ff', violet: '#b98cff' };
  const SEC = ['#00e400', '#dcc67d', '#5aa7ff', '#ff5a4d', '#b98cff', '#3fd0c9', '#ff9d3c', '#e86fb5', '#9bd34a', '#8d99ff', '#c9c9c9', '#7a5cff'];
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const secColor = (label) => (label === '-' ? '#33334a' : SEC[(label.charCodeAt(0) - 65 + SEC.length * 4) % SEC.length]);

  // ---------------------------------------------------------------- listening along
  // The recordings are not ours to put on this page. Where the page names a YouTube video of a song (data-yt-…
  // on the script tag: the upload the analysis was made from), it plays in a small docked player and every figure
  // of that song follows its clock. Nothing is loaded from YouTube until a listen button is pressed.
  const cfg = document.querySelector('script[data-data]').dataset;
  const videoOf = (key) => cfg['yt' + key[0].toUpperCase() + key.slice(1)] || '';
  // seconds by which the analysed file runs ahead of the video (data-yt-<song>-offset), for uploads that differ
  const offsetOf = (key) => +cfg['yt' + key[0].toUpperCase() + key.slice(1) + 'Offset'] || 0;
  const figs = [];
  const clock = { key: '', time: NaN, playing: false, yt: null, seek: null };
  /** time in song `key` that is sounding now, NaN when that song is not playing */
  const songNow = (key) => (clock.key === key ? clock.time : NaN);
  const repaintAll = () => figs.forEach((f) => f.paint());
  let ticking = false;
  function tick() {
    if (clock.yt?.getCurrentTime) clock.time = clock.yt.getCurrentTime() + offsetOf(clock.key);
    repaintAll();
    if (clock.playing) requestAnimationFrame(tick);
    else ticking = false;
  }
  const run = () => { if (!ticking) { ticking = true; requestAnimationFrame(tick); } };
  let api = null;
  function listen(key, at) {
    const id = videoOf(key);
    if (!id) return;
    at = Math.max(0, at - offsetOf(key));
    let dock = document.getElementById('how-player');
    if (!dock) {
      dock = document.createElement('div');
      dock.id = 'how-player';
      dock.innerHTML = '<button type="button" aria-label="close">×</button><div id="how-player-frame"></div>';
      document.body.append(dock);
      dock.querySelector('button').addEventListener('click', () => {
        clock.yt?.destroy?.();
        clock.yt = null;
        clock.key = '';
        clock.playing = false;
        clock.time = NaN;
        dock.remove();
        repaintAll();
      });
    }
    if (clock.yt && clock.key === key) {
      clock.yt.seekTo(at, true);
      clock.yt.playVideo();
      return;
    }
    clock.yt?.destroy?.();
    clock.yt = null;
    clock.key = key;
    dock.querySelector('#how-player-frame')?.remove();
    const frame = document.createElement('div');
    frame.id = 'how-player-frame';
    dock.append(frame);
    api ??= new Promise((resolve) => {
      if (window.YT?.Player) return resolve();
      window.onYouTubeIframeAPIReady = () => resolve();
      const sc = document.createElement('script');
      sc.src = 'https://www.youtube.com/iframe_api';
      document.head.append(sc);
    });
    api.then(() => {
      if (clock.key !== key) return;
      clock.yt = new YT.Player(frame, {
        host: 'https://www.youtube-nocookie.com', videoId: id, width: 280, height: 200,
        playerVars: { start: Math.floor(at), autoplay: 1, playsinline: 1, rel: 0 },
        events: {
          onReady: (e) => { e.target.seekTo(at, true); e.target.playVideo(); },
          onStateChange: (e) => { clock.playing = e.data === 1; if (clock.playing) run(); else repaintAll(); },
          // the owner does not allow this video on other sites (or it is gone): offer it on YouTube instead
          onError: (e) => {
            clock.error = e.data;
            const a = document.createElement('a');
            a.href = `https://www.youtube.com/watch?v=${id}&t=${Math.floor(at)}s`;
            a.target = '_blank';
            a.rel = 'noopener';
            a.className = 'how-player-link';
            a.textContent = T('This video cannot play here. Open it on YouTube', '이 영상은 여기서 재생할 수 없습니다. YouTube에서 열기');
            dock.append(a);
          },
        },
      });
    });
  }
  /** a "listen" row under a figure, when a video of that song is named */
  function listenRow(figId, key, at, label) {
    const host = document.getElementById(figId);
    if (!host || !videoOf(key())) return;
    const row = document.createElement('div');
    row.className = 'seg';
    const b = document.createElement('button');
    b.textContent = label ?? T('▶ Listen while you look (YouTube)', '▶ 들으면서 보기 (YouTube)');
    b.addEventListener('click', () => listen(key(), at()));
    row.append(b);
    host.querySelector('canvas').after(row);
  }
  // for checking the figures without a video: __how.at('long', 615)
  window.__how = { clock, at: (key, t) => { clock.key = key; clock.time = t; clock.playing = false; repaintAll(); } };

  /** a canvas that fills its box, redraws when the box changes, and reports the pointer in CSS pixels */
  function figure(id, height, draw) {
    const host = document.getElementById(id);
    if (!host) return null;
    const cv = document.createElement('canvas');
    cv.style.cssText = `display:block;width:100%;height:${height}px;touch-action:pan-y`;
    host.prepend(cv);
    const state = { x: -1, y: -1, w: 0, h: height };
    const paint = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      state.w = cv.clientWidth;
      cv.width = Math.round(state.w * dpr);
      cv.height = Math.round(height * dpr);
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = C.bg;
      g.fillRect(0, 0, state.w, height);
      g.font = '11px Verdana, sans-serif';
      g.textBaseline = 'middle';
      draw(g, state);
    };
    new ResizeObserver(paint).observe(cv);
    const move = (e) => {
      const r = cv.getBoundingClientRect();
      state.x = e.clientX - r.left;
      state.y = e.clientY - r.top;
      paint();
    };
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerdown', move);
    cv.addEventListener('pointerleave', () => { state.x = state.y = -1; paint(); });
    const f = { paint, state, cv };
    figs.push(f);
    return f;
  }
  const text = (g, s, x, y, color = C.dim, align = 'left') => { g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y); };
  const vline = (g, x, y0, y1, color, w = 1) => { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(Math.round(x) + 0.5, y0); g.lineTo(Math.round(x) + 0.5, y1); g.stroke(); };
  function curve(g, arr, x0, x1, y0, y1, max, color, fill) {
    g.beginPath();
    for (let i = 0; i < arr.length; i++) {
      const x = x0 + ((x1 - x0) * i) / (arr.length - 1), y = y1 - (y1 - y0) * Math.min(1, arr[i] / max);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.strokeStyle = color;
    g.lineWidth = 1.5;
    g.stroke();
    if (fill) { g.lineTo(x1, y1); g.lineTo(x0, y1); g.closePath(); g.fillStyle = fill; g.fill(); }
  }
  const bind = (name, fn) => document.querySelectorAll(`[data-set="${name}"]`).forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll(`[data-set="${name}"]`).forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
    fn(b.dataset.v);
  }));

  // ------------------------------------------------------------------ 1. loudness is not a beat
  {
    const E = D.steady.excerpt;
    let show = 'both';
    const f = figure('fig-levels', 250, (g, s) => {
      const L = 8, R = s.w - 8, span = E.t1 - E.t0;
      const X = (t) => L + ((R - L) * (t - E.t0)) / span;
      const maxB = Math.max(...E.bass);
      text(g, T('bass level: what a Milkdrop preset is given', '베이스 레벨: Milkdrop 프리셋이 받는 값'), L, 14, C.gold);
      curve(g, E.bass, L, R, 28, 118, maxB, C.gold, 'rgba(220,198,125,0.12)');
      text(g, T('beat activation: what the model marked', '박 활성도: 모델이 짚은 곳'), L, 138, C.lcd);
      if (show !== 'milkdrop') {
        curve(g, E.act, L, R, 150, 226, 1, C.lcd, 'rgba(0,228,0,0.10)');
        for (const b of E.beats) vline(g, X(b), 150, 232, 'rgba(0,228,0,0.45)');
        for (const b of E.bars) vline(g, X(b), 146, 236, C.text, 2);
      } else text(g, T('(Milkdrop does not know this)', '(Milkdrop은 이걸 모릅니다)'), L, 190, C.dim);
      if (show !== 'milkdrop') for (const b of E.beats) vline(g, X(b), 28, 118, 'rgba(0,228,0,0.22)');
      for (let t = Math.ceil(E.t0); t <= E.t1; t += 2) text(g, mmss(t), X(t), 244, C.dim, 'center');
      const nowT = songNow('steady');
      if (nowT >= E.t0 && nowT <= E.t1) vline(g, X(nowT), 24, 236, '#fff', 2);
      if (s.x >= L && s.x <= R) {
        vline(g, s.x, 24, 236, '#fff');
        const t = E.t0 + (span * (s.x - L)) / (R - L);
        const nb = E.beats.reduce((q, b) => (Math.abs(b - t) < Math.abs(q - t) ? b : q), 1e9);
        const bi = Math.min(E.bass.length - 1, Math.round(((t - E.t0) / span) * E.bass.length));
        text(g, `${mmss(t)}  ${T('bass', '베이스')} ${E.bass[bi].toFixed(2)}  ·  ${T('nearest beat', '가장 가까운 박')} ${Math.abs(nb - t) < 9 ? (Math.abs(nb - t) * 1000).toFixed(0) + ' ms' : '-'}`, Math.min(R - 4, Math.max(L + 150, s.x)), 14, '#fff', 'right');
      }
    });
    bind('levels', (v) => { show = v; f.paint(); });
    listenRow('fig-levels', () => 'steady', () => E.t0, T('▶ Listen to these 16 seconds (YouTube)', '▶ 이 16초 듣기 (YouTube)'));
  }

  // ------------------------------------------------------------------ 2. which level is the beat
  {
    const V = D.steady.level;
    figure('fig-level', 190, (g, s) => {
      const groups = [
        { name: T('onset strength (signal processing)', '온셋 세기 (신호처리)'), on: V.onsetOn, off: V.onsetOff, ratio: V.onsetRatio, color: C.gold },
        { name: T('beat activation (the model)', '박 활성도 (모델)'), on: V.modelOn, off: V.modelOff, ratio: V.modelRatio, color: C.lcd },
      ];
      const gw = (s.w - 24) / 2;
      groups.forEach((q, i) => {
        const x0 = 12 + i * gw, mx = Math.max(q.on, q.off), bw = Math.min(90, gw / 3.2);
        text(g, q.name, x0, 14, q.color);
        [[T('on the beat', '박 위'), q.on], [T('halfway between', '박 사이'), q.off]].forEach(([lab, v], k) => {
          const h = (118 * v) / mx, x = x0 + 8 + k * (bw + 18);
          g.fillStyle = k ? 'rgba(255,255,255,0.28)' : q.color;
          g.fillRect(x, 150 - h, bw, h);
          text(g, lab, x + bw / 2, 162, C.dim, 'center');
        });
        text(g, `${T('halfway ÷ on the beat', '박 사이 ÷ 박 위')} = ${q.ratio.toFixed(2)}`, x0 + 8, 180, C.text);
      });
    });
    const R = D.results?.liveTrace;
    if (R) figure('fig-trace', 110, (g, s) => {
      const rows = [[T('the live model alone', 'Live 모델 단독'), R.raw], [T('with our beat clock', '우리 박 시계를 거친 뒤'), R.after]];
      const L = 150, R2 = s.w - 8, n = R.raw.length, cw = (R2 - L) / n;
      rows.forEach(([name, arr], r) => {
        const y = 12 + r * 40;
        text(g, name, 8, y + 14, C.text);
        arr.forEach((v, i) => {
          const ratio = v / R.truth;
          g.fillStyle = !v ? '#161622' : Math.abs(ratio - 1) < 0.06 ? C.lcd : Math.abs(ratio - 2) < 0.12 ? C.red : C.gold;
          g.fillRect(L + i * cw + 1, y, cw - 2, 28);
          if (cw > 26) text(g, v ? String(v) : '', L + i * cw + cw / 2, y + 14, '#000', 'center');
        });
      });
      text(g, T(`each cell: 10 s of the song · green ≈ ${R.truth} BPM · red = twice that`, `한 칸 = 곡의 10초 · 초록 ≈ ${R.truth} BPM · 빨강 = 그 두 배`), L, 98, C.dim);
    });
  }

  // ------------------------------------------------------------------ 3. how long is a bar
  {
    const F = D.folds;
    const host = document.getElementById('fig-fold');
    if (host && F?.length) {
      let ex = F[0], n = 8, player = null;
      const playBtn = document.getElementById('fold-play');
      const name = (f) => f.id === 'synth' ? T('Test song (7/8, known answer)', '시험용 곡 (7/8, 정답을 아는 곡)') : `${f.title} ${mmss(f.t0)}–${mmss(f.t1)}`;
      const pick = document.getElementById('fold-ex'), nums = document.getElementById('fold-n'), out = document.getElementById('fold-out');
      const fits = (k) => k % ex.h === 0;
      const f = figure('fig-fold', 330, (g, s) => {
        const L = 10, R = s.w - 10, on = ex.onset;
        // 1. as it sounds: the first stretch, with a bar line every n steps
        const show = Math.min(on.length, 56), cw = (R - L) / show;
        text(g, T(`1. As it sounds: each bar is one step (half a beat); taller = a harder hit. White lines: a bar line every ${n} steps.`, `1. 들리는 그대로: 막대 하나가 한 칸(반 박), 높을수록 센 소리입니다. 흰 선은 ${n}칸마다 그은 마디선입니다.`), L, 10, C.text);
        for (let i = 0; i < show; i++) {
          if (Math.floor(i / n) % 2) { g.fillStyle = '#10101a'; g.fillRect(L + i * cw, 22, cw, 78); }
          const h = 4 + 70 * on[i];
          g.fillStyle = fits(n) ? C.lcd : C.gold;
          g.fillRect(L + i * cw + 1, 98 - h, Math.max(1, cw - 2), h);
        }
        for (let i = 0; i <= show; i += n) vline(g, L + i * cw, 20, 102, '#fff', 2);
        // while the test song plays: the step that is sounding now
        let at = player && !player.paused && ex.audio ? Math.floor((player.currentTime - ex.start) / ex.slotSec) : -1;
        const nowT = ex.title ? songNow('odd') : NaN;
        if (nowT >= ex.times[0] && nowT < ex.times[ex.times.length - 1]) at = ex.times.findIndex((t, i) => nowT >= t && nowT < (ex.times[i + 1] ?? 1e9));
        if (at >= 0 && at < show) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(L + at * cw + 0.5, 22, cw - 1, 78); }
        // 2. the bars laid on top of each other
        const rows = Math.min(14, Math.floor(on.length / n)), gw = Math.min(s.w * 0.5, 420) - L, bw = gw / n, rh = 11;
        text(g, T('2. The same bars stacked: one row per bar', '2. 같은 마디들을 위아래로 쌓으면: 한 줄이 한 마디'), L, 122, C.text);
        const mean = new Array(n).fill(0);
        for (let r = 0; r < rows; r++) for (let c = 0; c < n; c++) {
          const v = on[r * n + c];
          mean[c] += v / rows;
          g.fillStyle = `rgba(${fits(n) ? '0,228,0' : '220,198,125'},${0.08 + 0.92 * v})`;
          g.fillRect(L + c * bw, 136 + r * rh, bw - 1, rh - 1);
          if (at === r * n + c) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(L + c * bw + 0.5, 136.5 + r * rh, bw - 2, rh - 2); }
        }
        // 3. the average bar
        const x0 = Math.max(L + gw + 30, s.w * 0.58), aw = (R - x0) / n;
        text(g, T('3. The average of all rows', '3. 모든 줄의 평균'), x0, 122, C.text);
        const mx = Math.max(...mean, 0.01), mn = Math.min(...mean);
        for (let c = 0; c < n; c++) {
          const h = 6 + 120 * (mean[c] / Math.max(mx, 0.35));
          g.fillStyle = fits(n) ? C.lcd : C.gold;
          g.fillRect(x0 + c * aw + 2, 290 - h, Math.max(2, aw - 4), h);
          text(g, String(c + 1), x0 + c * aw + aw / 2, 302, C.dim, 'center');
        }
        text(g, fits(n)
          ? T('The strong hits pile up in the same places: this is the bar.', '센 소리가 같은 자리에 쌓입니다. 이 길이가 마디입니다.')
          : T('Strong and weak cancel out: every place looks alike. Not the bar.', '센 소리와 약한 소리가 섞여 어느 자리나 비슷합니다. 마디가 아닙니다.'), x0, 320, fits(n) ? C.lcd : C.gold);
        void mn;
      });
      const setN = (k) => {
        n = k;
        nums.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.v === n)));
        const sc = ex.scores[n];
        out.textContent = `${T('score the app gave this length', '앱이 이 길이에 준 점수')}: ${sc === undefined ? '-' : sc.toFixed(2)}  ·  ${T('best', '최고')}: ${ex.h}${T(' steps', '칸')} = ${ex.meter}`;
        f.paint();
      };
      const setEx = (e) => {
        ex = e;
        pick.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === ex.id)));
        nums.innerHTML = '';
        for (const k of [...new Set([3, 5, 6, 7, 8, 9, 10, 12, ex.h])].sort((p, q) => p - q)) {
          const b = document.createElement('button');
          b.dataset.v = String(k);
          b.textContent = `${k}`;
          b.addEventListener('click', () => setN(k));
          nums.append(b);
        }
        const note = document.getElementById('fold-note');
        if (note) {
          if (ex.id === 'synth') note.textContent = T('A song made for testing, in 7/8 grouped 2+2+3, so the right answer is known: 7 steps.', '시험용으로 만든 곡입니다. 2+2+3으로 묶은 7/8박자라서 정답은 7칸입니다.');
          else {
            const per = /^(\d+)\/4$/.exec(ex.meter)?.[1];
            const agrees = ex.model && per && ex.model.beats === +per && ex.model.bars >= 0.6 * ex.model.of;
            note.textContent = T(`${ex.title}, ${mmss(ex.t0)} to ${mmss(ex.t1)}: Pulsedrop reads ${ex.meter} at ${Math.round(ex.bpm)} BPM, ${ex.h} steps to the bar.`, `${ex.title} ${mmss(ex.t0)}~${mmss(ex.t1)} 구간입니다. Pulsedrop은 ${Math.round(ex.bpm)} BPM의 ${ex.meter}, 한 마디 ${ex.h}칸으로 읽었습니다.`)
              + (agrees ? T(` The bars the beat model marked on its own agree: ${ex.model.bars} of ${ex.model.of} hold ${ex.model.beats} beats.`, ` 박 모델이 따로 표시한 마디도 ${ex.model.of}개 중 ${ex.model.bars}개가 ${ex.model.beats}박입니다.`) : '');
          }
        }
        setN(ex.h); // the length that fits first; the others are one press away
        // the test song can be listened to; the recordings cannot be put on this page
        player?.pause();
        if (playBtn) playBtn.parentElement.hidden = !ex.audio;
        if (![3, 5, 6, 7, 8, 9, 10, 12].includes(ex.h)) { /* the right answer has to be among the buttons */ }
      };
      for (const e of F) {
        const b = document.createElement('button');
        b.dataset.v = e.id;
        b.textContent = `${name(e)}`;
        b.addEventListener('click', () => setEx(e));
        pick.append(b);
      }
      setEx(F[0]);
      listenRow('fig-fold', () => 'odd', () => (ex.title ? ex.t0 : F.find((q) => q.title)?.t0 ?? 0), T('▶ Listen to this passage (YouTube)', '▶ 이 구간 듣기 (YouTube)'));
      playBtn?.addEventListener('click', () => {
        if (!player) {
          player = new Audio(new URL(ex.audio, new URL(src, location.href)).href);
          player.addEventListener('ended', () => { playBtn.textContent = playBtn.dataset.play; });
        }
        if (player.paused) {
          player.currentTime = 0;
          player.play();
          playBtn.textContent = playBtn.dataset.stop;
          const tick = () => { f.paint(); if (!player.paused) requestAnimationFrame(tick); };
          tick();
        } else { player.pause(); playBtn.textContent = playBtn.dataset.play; f.paint(); }
      });
    }
  }

  // ------------------------------------------------------------------ 4. song form: the bar-by-bar matrix
  {
    let which = 'steady';
    const img = {};
    const shade = ['#000000', '#0a0d12', '#11161f', '#18202d', '#20303c', '#24484a', '#2a6a50', '#3d9a4f', '#7fd24a', '#eaff8a'];
    const build = (M) => {
      const c = document.createElement('canvas');
      c.width = c.height = M.n;
      const g = c.getContext('2d');
      for (let i = 0; i < M.n; i++) for (let j = 0; j < M.n; j++) { g.fillStyle = shade[+M.cells[i * M.n + j]]; g.fillRect(j, i, 1, 1); }
      return c;
    };
    const f = figure('fig-form', 470, (g, s) => {
      const M = D[which].matrix, TL = D[which].timeline;
      img[which] ??= build(M);
      const size = Math.min(s.w - 16, 400), L = 8, top = 44;
      const dur = M.t[M.n];
      const X = (t) => L + (size * t) / dur;
      // sections along the top
      for (const q of TL.sections) {
        if (q.t0 >= dur) continue;
        g.fillStyle = secColor(q.label);
        g.fillRect(X(q.t0), 22, Math.max(1, X(Math.min(dur, q.t1)) - X(q.t0) - 1), 14);
        if (X(q.t1) - X(q.t0) > 12) text(g, q.label, X(q.t0) + 4, 29.5, '#000');
      }
      text(g, T('sections found (same letter = same material)', '찾은 섹션 (같은 글자 = 같은 소재)'), L, 10, C.text);
      g.imageSmoothingEnabled = false;
      g.drawImage(img[which], L, top, size, size);
      for (const q of TL.sections) if (q.t0 > 0 && q.t0 < dur) { vline(g, X(q.t0), top, top + size, 'rgba(255,255,255,0.28)'); g.strokeStyle = 'rgba(255,255,255,0.28)'; g.beginPath(); g.moveTo(L, top + (size * q.t0) / dur + 0.5); g.lineTo(L + size, top + (size * q.t0) / dur + 0.5); g.stroke(); }
      // novelty to the right (or below on a narrow screen)
      const wide = s.w > size + 220;
      if (wide) {
        const x0 = L + size + 24, mx = Math.max(...M.novelty);
        text(g, T('how much changes at each bar line', '마디선마다 얼마나 바뀌는가'), x0, 10, C.text);
        g.beginPath();
        M.novelty.forEach((v, i) => { const y = top + (size * i) / M.n, x = x0 + ((s.w - 12 - x0) * v) / mx; i ? g.lineTo(x, y) : g.moveTo(x, y); });
        g.strokeStyle = C.gold; g.lineWidth = 1.5; g.stroke();
      }
      const nowT = songNow(which);
      if (nowT >= 0 && nowT <= dur) {
        vline(g, X(nowT), 20, top + size, '#fff', 2);
        g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(L, top + (size * nowT) / dur); g.lineTo(L + size, top + (size * nowT) / dur); g.stroke(); g.lineWidth = 1;
      }
      f.timeAt = s.x >= L && s.x <= L + size ? (dur * (s.x - L)) / size : NaN;
      if (s.x >= L && s.x <= L + size && s.y >= top && s.y <= top + size) {
        const ti = (dur * (s.x - L)) / size, tj = (dur * (s.y - top)) / size;
        vline(g, s.x, top, top + size, '#fff');
        g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(L, s.y + 0.5); g.lineTo(L + size, s.y + 0.5); g.stroke();
        const v = +M.cells[Math.min(M.n - 1, Math.floor(((s.y - top) / size) * M.n)) * M.n + Math.min(M.n - 1, Math.floor(((s.x - L) / size) * M.n))];
        const la = TL.sections.find((q) => ti >= q.t0 && ti < q.t1)?.label ?? '', lb = TL.sections.find((q) => tj >= q.t0 && tj < q.t1)?.label ?? '';
        text(g, `${mmss(ti)} (${la})  ×  ${mmss(tj)} (${lb})   ${T('alike', '닮음')} ${v}/9`, L, top + size + 14, '#fff');
      } else text(g, T('bright = these two bars sound alike. Squares are sections; lines parallel to the diagonal are passages that come back.', '밝을수록 두 마디가 닮았어요. 네모는 섹션, 대각선과 나란한 줄은 다시 나오는 구간이에요.'), L, top + size + 14, C.dim);
    });
    bind('form', (v) => { which = v; f.paint(); });
    listenRow('fig-form', () => which, () => 0);
    f.cv.addEventListener('click', () => { if (f.timeAt >= 0 && videoOf(which)) listen(which, f.timeAt); });
  }

  // ------------------------------------------------------------------ 5. a long song, end to end
  for (const [id, key] of [['fig-long', 'long'], ['fig-steady', 'steady']]) {
    const TL = D[key].timeline;
    const f = figure(id, 210, (g, s) => {
      const L = 8, R = s.w - 8, X = (t) => L + ((R - L) * t) / TL.duration;
      f.timeAt = s.x >= L && s.x <= R ? (TL.duration * (s.x - L)) / (R - L) : NaN;
      // loudness
      text(g, T('loudness', '음량'), L, 10, C.dim);
      g.beginPath();
      TL.db.forEach((v, i) => { const x = X(i * 2), y = 62 - 44 * Math.max(0, Math.min(1, (v + 60) / 50)); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.strokeStyle = C.dim; g.stroke();
      // sections, height = energy
      text(g, T('sections (height = intensity)', '섹션 (높이 = 강도)'), L, 78, C.dim);
      for (const q of TL.sections) {
        const h = q.role === 'silence' ? 3 : 6 + 34 * q.energy;
        g.fillStyle = secColor(q.label);
        g.fillRect(X(q.t0), 128 - h, Math.max(1, X(q.t1) - X(q.t0) - 1), h);
      }
      // tempo map
      text(g, T('tempo', '템포'), L, 146, C.dim);
      TL.tempos.forEach((q, i) => {
        const x0 = X(q.t0), x1 = X(TL.tempos[i + 1]?.t0 ?? TL.duration);
        g.fillStyle = i % 2 ? '#20303c' : '#18202d';
        g.fillRect(x0, 156, x1 - x0 - 1, 20);
        if (x1 - x0 > 28) text(g, q.bpm.toFixed(0), x0 + 4, 166.5, C.lcd);
      });
      for (let t = 0; t <= TL.duration; t += TL.duration > 600 ? 120 : 30) text(g, mmss(t), X(t), 196, C.dim, t ? 'center' : 'left');
      if (s.x >= L && s.x <= R) {
        const t = (TL.duration * (s.x - L)) / (R - L);
        vline(g, s.x, 16, 182, '#fff');
        const q = TL.sections.find((z) => t >= z.t0 && t < z.t1);
        const tp = [...TL.tempos].reverse().find((z) => z.t0 <= t);
        if (q) text(g, `${mmss(t)}  ${q.role === 'silence' ? T('silence: no beats, no bars', '무음: 박도 마디도 없음') : `${q.label} · ${q.meter} · ${T('intensity', '강도')} ${q.energy.toFixed(2)} · ${tp ? tp.bpm.toFixed(0) + ' BPM' : ''}`}`, Math.min(R, Math.max(L + 230, s.x)), 10, '#fff', 'right');
      }
      const nowT = songNow(key);
      if (nowT >= 0 && nowT <= TL.duration) vline(g, X(nowT), 16, 182, '#fff', 2);
    });
    if (f) {
      listenRow(id, () => key, () => 0, T('▶ Listen (YouTube): click the figure to jump', '▶ 듣기 (YouTube): 그림을 누르면 그 자리로 이동'));
      f.cv.addEventListener('click', () => { if (f.timeAt >= 0 && videoOf(key)) listen(key, f.timeAt); });
    }
  }

  // ------------------------------------------------------------------ 6. mood by genre
  {
    const M = D.results?.mood;
    if (M) figure('fig-mood', 30 + 24 * M.length, (g, s) => {
      const L = 86, R = s.w - 44;
      text(g, T('grey: how loud it is (what Milkdrop reacts to) · green: intensity as Pulsedrop reads it', '회색: 소리 크기 (Milkdrop이 반응하는 값) · 초록: Pulsedrop이 읽은 강도'), 8, 10, C.dim);
      M.forEach((q, i) => {
        const y = 26 + i * 24;
        text(g, q.genre, 8, y + 9, C.text);
        g.fillStyle = '#4a4a66'; g.fillRect(L, y, (R - L) * q.volume, 8);
        g.fillStyle = C.lcd; g.fillRect(L, y + 9, (R - L) * q.intensity, 8);
        text(g, q.intensity.toFixed(2), L + (R - L) * q.intensity + 6, y + 13, C.lcd);
      });
    });
  }

  // ------------------------------------------------------------------ animated illustrations (not measured data)
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function animated(id, height, draw) {
    const f = figure(id, height, (g, s) => draw(g, s, still ? 0.3 : performance.now() / 1000));
    if (!f || still) return f;
    let on = false;
    const loop = () => { if (!on) return; f.paint(); requestAnimationFrame(loop); };
    new IntersectionObserver((e) => { const v = e[0].isIntersecting; if (v && !on) { on = true; loop(); } else if (!v) on = false; }).observe(f.cv);
    return f;
  }

  // beat, bar, time signature: lights that count
  {
    const kinds = { '4/4': { g: [1, 1, 1, 1], bpm: 100 }, '3/4': { g: [1, 1, 1], bpm: 120 }, '7/8': { g: [1, 1, 1.5], bpm: 150 } };
    let kind = '4/4';
    animated('fig-primer', 172, (g, s, now) => {
      const k = kinds[kind], unit = 60 / k.bpm, total = k.g.reduce((a, b) => a + b, 0) * unit;
      const bars = 2, span = bars * total, t = now % span;
      const L = 24, R = s.w - 24;
      // thin marks where the other beats are, so every light sits on a line
      for (let b = 0; b < bars; b++) { let u = 0; k.g.forEach((len, i) => { if (i) vline(g, L + ((R - L) * (b * total + u)) / span, 52, 92, '#2a2a3c'); u += len * unit; }); }
      let x = 0;
      for (let b = 0; b < bars; b++) {
        vline(g, L + ((R - L) * b * total) / span, 34, 110, '#fff', 2);
        k.g.forEach((len, i) => {
          const t0 = b * total + x, cx = L + ((R - L) * t0) / span; // on its bar line / beat time exactly
          const age = t - t0, lit = age >= 0 && age < 0.18;
          const r = i === 0 ? 15 : 10;
          g.beginPath(); g.arc(cx, 72, r, 0, 6.3);
          g.fillStyle = lit ? (i === 0 ? '#fff' : C.lcd) : i === 0 ? '#3a3a52' : '#18301a';
          g.fill();
          g.font = 'bold 13px Verdana, sans-serif';
          text(g, String(i + 1), cx, 126, lit ? '#fff' : i === 0 ? C.text : C.dim, 'center');
          g.font = '11px Verdana, sans-serif';
          x += len * unit;
        });
        x = 0;
      }
      vline(g, R, 34, 110, '#fff', 2);
      vline(g, L + ((R - L) * t) / span, 26, 112, C.gold);
      text(g, T('one light = one beat · big light = first beat of a bar · white lines = bar lines', '불 하나 = 박 하나 · 큰 불 = 마디의 첫 박 · 흰 선 = 마디선'), L, 12, C.dim);
      text(g, kind === '7/8' ? T(`${kind}: three beats to a bar, the last one longer (2+2+3) · ${k.bpm} beats a minute`, `${kind}: 한 마디에 박 셋, 마지막 박이 더 깁니다 (2+2+3)`) : T(`${kind}: ${k.g.length} beats to a bar · ${k.bpm} beats a minute (BPM)`, `${kind}: 한 마디에 박 ${k.g.length}개 · 1분에 ${k.bpm}박 (BPM)`), L, 156, C.text);
    });
    bind('primer', (v) => { kind = v; });
  }

  // reacting late, or arriving on the beat
  {
    const sl = document.getElementById('clock-delay'), out = document.getElementById('clock-out');
    const f = animated('fig-clock', 190, (g, s, now) => {
      const delay = sl ? +sl.value / 1000 : 0.07;
      const beat = 0.5, span = 1.5, slow = 6; // 120 BPM, shown six times slower
      const t = (now / slow) % span;
      const L = 150, R = s.w - 16, X = (u) => L + ((R - L) * u) / span;
      const rows = [
        [T('the sound', '소리'), 0, '#fff'],
        [T('reacts after measuring', '재고 나서 반응'), delay, C.gold],
        [T('knows the next beat', '다음 박을 미리 앎'), 0, C.lcd],
      ];
      text(g, T('slow motion: 120 BPM, six times slower', '느린 화면: 120 BPM을 6배 느리게'), 8, 10, C.dim);
      rows.forEach(([name, d, color], r) => {
        const y = 30 + r * 48;
        text(g, name, 8, y + 16, C.text);
        g.fillStyle = '#0d0d14'; g.fillRect(L, y, R - L, 32);
        for (let b = 0; b < span; b += beat) {
          const at = b + d;
          vline(g, X(b), y, y + 32, '#2a2a3c');
          const age = t - at;
          const lit = age >= 0 && age < 0.12;
          g.fillStyle = color;
          g.globalAlpha = lit ? 1 : 0.28;
          g.fillRect(X(at), y + 4, Math.max(3, ((R - L) * 0.02) / span), 24);
          if (lit && r > 0) { g.globalAlpha = 0.25 * (1 - age / 0.12); g.fillRect(L, y, R - L, 32); }
          g.globalAlpha = 1;
          if (r === 1 && d > 0.004) text(g, `+${Math.round(d * 1000)} ms`, X(at) + 8, y + 16, C.gold);
        }
      });
      vline(g, X(t), 24, 172, '#fff');
      text(g, T('thin lines: where the beats are', '가는 선: 박의 위치'), L, 182, C.dim);
    });
    const upd = () => { if (out) out.textContent = `${sl.value} ms`; f?.paint(); };
    sl?.addEventListener('input', upd);
    if (sl) upd();
  }

})();
