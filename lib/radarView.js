'use strict';
const vscode = require('vscode');

const ALLOWED_COMMANDS = new Set([
  'stealthFocus.testAlert', 'stealthFocus.togglePause', 'stealthFocus.pause30', 'stealthFocus.resetToday',
]);

class RadarViewProvider {
  constructor(getSnapshot) {
    this.getSnapshot = getSnapshot;
    this.view = null;
  }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.html = html();
    view.webview.onDidReceiveMessage(m => {
      if (m && m.type === 'ready') this.post(this.getSnapshot());
      else if (m && m.type === 'command' && ALLOWED_COMMANDS.has(m.command)) vscode.commands.executeCommand(m.command);
    });
    view.onDidChangeVisibility(() => { if (view.visible) this.post(this.getSnapshot()); });
    view.onDidDispose(() => { this.view = null; });
  }

  post(data) {
    if (this.view) this.view.webview.postMessage({ type: 'update', data });
  }

  reveal() {
    if (!this.view) return false;
    this.view.show(true); // preserveFocus: não rouba o foco do editor
    return true;
  }
}

function html() {
  const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
  return /* html */ `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  :root { --c:#3cff8f; --bg:#040a06; }
  body.caution { --c:#ffc233; --bg:#0c0902; }
  body.alert   { --c:#ff3b3b; --bg:#110303; }
  body.paused  { --c:#7fa89a; --bg:#060908; }
  body.away    { --c:#7c95d6; --bg:#05070d; }
  html,body { height:100%; }
  body { margin:0; background:var(--bg); color:var(--c); font-family:Consolas,'Courier New',monospace;
         overflow:auto; transition:background .4s; }
  .wrap { display:flex; gap:18px; align-items:center; min-height:100%; padding:10px 16px; box-sizing:border-box; }
  canvas { flex:0 0 auto; }
  .hud { display:flex; flex-direction:column; gap:6px; }
  /* radar e bloco do estado funcionam como o botão pausar/retomar */
  .toggle { cursor:pointer; user-select:none; -webkit-user-select:none; transition:filter .15s; }
  .toggle:hover { filter:brightness(1.25) drop-shadow(0 0 6px var(--c)); }
  .toggle:active { filter:brightness(.8); }
  .stats { user-select:none; }
  .info { flex:1; min-width:180px; display:flex; flex-direction:column; gap:6px; }
  .tag { font-size:10px; letter-spacing:3px; opacity:.55; }
  .label { font-size:22px; letter-spacing:5px; font-weight:bold; text-shadow:0 0 8px var(--c); }
  body.alert .label { animation:blink 0.8s steps(2,start) infinite; }
  .sub { font-size:11px; opacity:.75; letter-spacing:2px; text-transform:uppercase; min-height:14px; }
  .time { font-size:46px; font-weight:bold; letter-spacing:3px; text-shadow:0 0 14px var(--c); line-height:1; }
  body.stealth .time, body.paused .time, body.away .time { opacity:.35; text-shadow:none; }
  .bar { height:6px; border:1px solid var(--c); position:relative; opacity:.9; }
  .bar > i { position:absolute; left:0; top:0; bottom:0; width:0; background:var(--c); transition:width .9s linear; }
  .stats { display:grid; grid-template-columns:repeat(5, minmax(56px,auto)); gap:4px 16px; font-size:10px;
           letter-spacing:1px; margin-top:6px; opacity:.85; }
  .stats b { display:block; font-size:15px; letter-spacing:0; }
  .btns { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
  button { background:transparent; color:var(--c); border:1px solid var(--c); font-family:inherit; font-size:10px;
           padding:3px 9px; cursor:pointer; letter-spacing:2px; }
  button:hover { background:var(--c); color:var(--bg); }
  .scan { pointer-events:none; position:fixed; inset:0;
          background:repeating-linear-gradient(0deg, rgba(0,0,0,.28) 0 1px, transparent 1px 3px); }
  .vignette { pointer-events:none; position:fixed; inset:0; box-shadow:inset 0 0 80px rgba(0,0,0,.8); }
  .flash { position:fixed; inset:0; background:#ff1e1e; opacity:0; pointer-events:none; }
  .flash.on { animation:flash .7s ease-out; }
  @keyframes flash { 0% { opacity:.6 } 100% { opacity:0 } }
  @keyframes blink { 50% { opacity:.25 } }
  @media (max-width:480px) { .wrap { flex-direction:column; align-items:stretch; } canvas { align-self:center; } }
</style></head>
<body class="stealth">
  <div class="wrap">
    <canvas id="radar" class="toggle" title="Clique para pausar"></canvas>
    <div class="info">
      <div class="hud toggle" id="hud" title="Clique para pausar">
      <div class="tag">// RADAR TÁTICO · <span id="det">—</span></div>
      <div class="label" id="label">OCULTO</div>
      <div class="sub" id="sub">Nenhuma ameaça detectada</div>
      <div class="time" id="time">04:00</div>
      <div class="bar"><i id="bar"></i></div>
      </div>
      <div class="stats">
        <div>ATIVO HOJE<b id="sActive">0m</b></div>
        <div>PROCURANDO<b id="sSearch">0m</b></div>
        <div>EXPOSTO<b id="sIdle">0m</b></div>
        <div>ALERTAS<b id="sAlerts">0</b></div>
        <div>MAIOR AUSÊNCIA<b id="sLongest">0m</b></div>
      </div>
      <div class="btns">
        <button data-cmd="stealthFocus.togglePause" id="btnPause">PAUSAR</button>
        <button data-cmd="stealthFocus.pause30">PAUSAR 30 MIN</button>
        <button data-cmd="stealthFocus.testAlert">TESTAR ALERTA</button>
      </div>
    </div>
  </div>
  <div class="flash" id="flash"></div>
  <div class="scan"></div><div class="vignette"></div>

<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const $ = id => document.getElementById(id);
  const cv = $('radar'), ctx = cv.getContext('2d');
  const COLORS = { stealth:'#3cff8f', caution:'#ffc233', alert:'#ff3b3b', paused:'#7fa89a', away:'#7c95d6' };
  const TAU = Math.PI * 2;

  let S = { state:'stealth', idleMs:0, thMs:50000, alMs:240000, stats:{}, detection:'vscode' };
  let size = 200, dpr = 1;
  let sweep = 0, enemyAngle = Math.random() * TAU, alertAt = 0, last = performance.now();
  let enemyDist = 0.85;

  document.querySelectorAll('.toggle').forEach(el =>
    el.addEventListener('click', () => vscode.postMessage({ type:'command', command:'stealthFocus.togglePause' })));
  document.querySelectorAll('button[data-cmd]').forEach(b =>
    b.addEventListener('click', () => vscode.postMessage({ type:'command', command:b.dataset.cmd })));

  function resize() {
    const narrow = window.innerWidth <= 480;
    const avail = narrow ? window.innerWidth - 32 : window.innerHeight - 20;
    size = Math.max(110, Math.min(avail, 260));
    dpr = window.devicePixelRatio || 1;
    cv.width = size * dpr; cv.height = size * dpr;
    cv.style.width = size + 'px'; cv.style.height = size + 'px';
  }
  window.addEventListener('resize', resize); resize();

  const pad = n => String(n).padStart(2, '0');
  function clock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? h + ':' + pad(m) + ':' + pad(sec) : pad(m) + ':' + pad(sec);
  }
  function dur(ms) {
    const m = Math.round(ms / 60000);
    if (m < 60) return m + 'm';
    return Math.floor(m / 60) + 'h' + pad(m % 60);
  }

  window.addEventListener('message', e => {
    const m = e.data;
    if (!m || m.type !== 'update') return;
    const prev = S.state;
    S = m.data;
    document.body.className = S.state;
    if (S.state === 'alert' && prev !== 'alert') {
      alertAt = performance.now();
      const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
    }
    renderText();
  });

  function renderText() {
    const { state, idleMs, thMs, alMs } = S;
    let label, sub, time, bar;
    if (state === 'away') {
      label = 'AUSENTE';
      sub = 'Fora de serviço · nada é contado';
      time = '--:--'; bar = 0;
    } else if (state === 'paused') {
      label = 'PAUSADO';
      sub = S.pauseRemainingMs ? 'Retoma em ' + clock(S.pauseRemainingMs) : 'Até retomar manualmente';
      time = '--:--'; bar = 0;
    } else if (state === 'stealth') {
      label = 'OCULTO';
      sub = idleMs > 5000 ? 'Sem atividade há ' + Math.floor(idleMs / 1000) + 's' : 'Nenhuma ameaça detectada';
      time = clock(alMs); bar = Math.min(1, idleMs / thMs);
    } else if (state === 'caution') {
      label = 'PROCURANDO…';
      sub = 'Inimigo se aproximando · alerta em';
      time = clock(thMs + alMs - idleMs); bar = (idleMs - thMs) / alMs;
    } else {
      label = '! AVISTADO';
      sub = 'Você foi avistado · exposto há';
      time = '+' + clock(idleMs - thMs - alMs); bar = 1;
    }
    $('label').textContent = label;
    $('sub').textContent = sub;
    $('time').textContent = time;
    $('bar').style.width = (Math.max(0, Math.min(1, bar)) * 100) + '%';
    $('det').textContent = S.detection === 'system' ? 'SENSOR: SISTEMA' : 'SENSOR: VS CODE';
    $('btnPause').textContent = state === 'paused' ? 'RETOMAR' : 'PAUSAR';
    const tip = state === 'paused' ? 'Clique para retomar' : 'Clique para pausar';
    cv.title = tip; $('hud').title = tip;
    const st = S.stats || {};
    $('sActive').textContent = dur(st.activeMs || 0);
    $('sSearch').textContent = dur(st.searchMs || 0);
    $('sIdle').textContent = dur(st.idleMs || 0);
    $('sAlerts').textContent = st.alerts || 0;
    $('sLongest').textContent = dur(st.longestIdleMs || 0);
  }

  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function targetDist() {
    if (S.state === 'caution') return 0.85 - 0.65 * Math.max(0, Math.min(1, (S.idleMs - S.thMs) / S.alMs));
    if (S.state === 'alert') return 0.17;
    return 0.85;
  }

  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    const speed = { stealth:1.0, caution:2.0, alert:3.6, paused:0.25, away:0.2 }[S.state] || 1;
    sweep = (sweep + speed * dt) % TAU;
    if (S.state === 'stealth' || S.state === 'paused' || S.state === 'away') enemyAngle = (enemyAngle + 0.12 * dt) % TAU;
    enemyDist += (targetDist() - enemyDist) * Math.min(1, dt * 2);
    draw(now);
    requestAnimationFrame(frame);
  }

  function draw(now) {
    const c = COLORS[S.state] || COLORS.stealth;
    const cx = size / 2, cy = size / 2, r = size / 2 - 4;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    // fundo
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    bg.addColorStop(0, rgba(c, 0.10)); bg.addColorStop(1, rgba(c, 0.02));
    ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();

    // grade
    ctx.strokeStyle = rgba(c, 0.35); ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) { ctx.beginPath(); ctx.arc(cx, cy, r * k / 3, 0, TAU); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();
    ctx.strokeStyle = rgba(c, 0.6);
    for (let a = 0; a < 360; a += 10) {
      const t = a * Math.PI / 180, l = a % 30 === 0 ? 7 : 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r);
      ctx.lineTo(cx + Math.cos(t) * (r - l), cy + Math.sin(t) * (r - l));
      ctx.stroke();
    }

    // varredura
    const trail = 1.0;
    if (ctx.createConicGradient) {
      const g = ctx.createConicGradient(sweep - trail, cx, cy);
      const p = trail / TAU;
      g.addColorStop(0, rgba(c, 0)); g.addColorStop(p, rgba(c, 0.45)); g.addColorStop(Math.min(1, p + 0.0005), rgba(c, 0)); g.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
    }
    ctx.strokeStyle = rgba(c, 0.9); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(sweep) * r, cy + Math.sin(sweep) * r); ctx.stroke();

    // inimigo + cone de visão
    const ex = cx + Math.cos(enemyAngle) * r * enemyDist;
    const ey = cy + Math.sin(enemyAngle) * r * enemyDist;
    const hunting = S.state === 'caution' || S.state === 'alert';
    const facing = hunting ? enemyAngle + Math.PI : enemyAngle + Math.PI / 2 + Math.sin(now / 900) * 0.6;
    const coneLen = hunting ? Math.max(r * 0.3, r * enemyDist + r * 0.12) : r * 0.28;
    const half = S.state === 'alert' ? 0.45 : 0.32;
    ctx.fillStyle = rgba(c, S.state === 'alert' ? 0.28 : 0.16);
    ctx.beginPath(); ctx.moveTo(ex, ey);
    ctx.arc(ex, ey, coneLen, facing - half, facing + half); ctx.closePath(); ctx.fill();

    let diff = (sweep - enemyAngle) % TAU; if (diff < 0) diff += TAU;
    const bright = hunting ? 1 : Math.max(0.2, 1 - diff / 2.2);
    ctx.save();
    ctx.shadowColor = c; ctx.shadowBlur = 10 * bright;
    ctx.fillStyle = rgba(c, bright);
    ctx.beginPath(); ctx.arc(ex, ey, 4.5, 0, TAU); ctx.fill();
    ctx.restore();

    // você (centro)
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#e8fff2'; ctx.shadowColor = c; ctx.shadowBlur = 8;
    ctx.fillRect(-3.5, -3.5, 7, 7);
    ctx.restore();

    // "!" de alerta
    if (S.state === 'alert') {
      const t = (now - alertAt) / 1000;
      let s = t < 0.12 ? (t / 0.12) * 1.35 : t < 0.3 ? 1.35 - ((t - 0.12) / 0.18) * 0.35 : 1 + 0.06 * Math.sin(t * 7);
      const fs = r * 0.62 * s;
      ctx.save();
      ctx.translate(cx, cy - r * 0.32);
      ctx.font = 'bold ' + fs + 'px Impact, "Arial Black", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = '#ff0000'; ctx.shadowBlur = 18;
      ctx.lineWidth = Math.max(2, fs * 0.08); ctx.strokeStyle = '#ffffff';
      ctx.strokeText('!', 0, 0);
      ctx.fillStyle = '#ff2a2a'; ctx.fillText('!', 0, 0);
      ctx.restore();
    }

    // borda
    ctx.strokeStyle = rgba(c, 0.85); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
  }

  renderText();
  requestAnimationFrame(frame);
  vscode.postMessage({ type:'ready' });
})();
</script>
</body></html>`;
}

module.exports = { RadarViewProvider };
