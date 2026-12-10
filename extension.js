'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { createSystemIdleWatcher } = require('./lib/systemIdle');
const { ensureAlertSound, playSound } = require('./lib/sound');
const { RadarViewProvider } = require('./lib/radarView');
const { StatsStore } = require('./lib/stats');

const TICK_MS = 1000;
const LEADER_STALE_MS = 3500;   // janela "líder" (toca som / grava stats) quando há várias janelas abertas
const SLEEP_GAP_MS = 15000;     // intervalo grande entre ticks = PC dormiu
const SIM_MS = 6000;

function activate(context) {
  context.subscriptions.push(new StealthFocus(context));
}
function deactivate() {}

class StealthFocus {
  constructor(context) {
    this.context = context;
    this.id = `${vscode.env.sessionId}-${process.pid}`;
    this.subs = [];
    this.state = 'stealth';
    this.prevSim = false;
    this.lastVsActivity = Date.now();
    this.ignoreActivityUntil = 0;
    this.sysIdle = null;
    this.watcher = null;
    this.detection = 'vscode';
    this.lastTick = Date.now();
    this.lastIdleMs = 0;
    this.lastAlertAt = 0;
    this.pauseUntil = 0;
    this.simulateUntil = 0;
    this.blink = false;
    this.isLeader = false;
    this.tickCount = 0;

    this.log = vscode.window.createOutputChannel('Stealth Focus');
    const dir = context.globalStorageUri.fsPath;
    fs.mkdirSync(dir, { recursive: true });
    this.leaderFile = path.join(dir, 'leader.json');
    this.stats = new StatsStore(path.join(dir, 'stats.json'));
    this.defaultSound = ensureAlertSound(dir);

    this.status = vscode.window.createStatusBarItem('stealthFocus.status', vscode.StatusBarAlignment.Right, 1000);
    this.status.name = 'Stealth Focus';
    this.status.command = 'stealthFocus.togglePause'; // clique = pausar/retomar
    this.status.show();

    this.view = new RadarViewProvider(() => this.snapshot());
    this.subs.push(
      this.log, this.status,
      vscode.window.registerWebviewViewProvider('stealthFocus.radar', this.view, { webviewOptions: { retainContextWhenHidden: true } }),
      vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('stealthFocus.detection')) this.setupDetection(); }),
    );
    this.registerActivityEvents();
    this.registerCommands();
    this.setupDetection();

    this.timer = setInterval(() => this.safeTick(), TICK_MS);
    this.safeTick();
  }

  cfg() {
    const c = vscode.workspace.getConfiguration('stealthFocus');
    return {
      th: Math.max(5, c.get('idleThresholdSeconds', 50)) * 1000,
      al: Math.max(10, c.get('alertAfterSeconds', 240)) * 1000,
      soundEnabled: c.get('soundEnabled', true),
      soundFile: c.get('soundFile', ''),
      showNotification: c.get('showNotification', true),
      revealOnAlert: c.get('revealOnAlert', true),
      awayStart: parseHHMM(c.get('awayRuleStart', '20:00')),
      awayEnd: parseHHMM(c.get('awayRuleEnd', '06:00')),
      awayMax: Math.max(0, c.get('awayMaxMinutes', 60)) * 60000,
      repeat: c.get('repeatAlertSeconds', 0) * 1000,
    };
  }

  // ---------- detecção ----------
  setupDetection() {
    if (this.watcher) { this.watcher.dispose(); this.watcher = null; }
    this.sysIdle = null;
    this.detection = 'vscode';
    const mode = vscode.workspace.getConfiguration('stealthFocus').get('detection', 'system');
    if (mode !== 'system') return;
    const w = createSystemIdleWatcher({
      onIdle: ms => { this.sysIdle = { ms, at: Date.now() }; this.detection = 'system'; },
      onFail: reason => {
        if (this.watcher !== w) return;
        this.log.appendLine(`Detecção do sistema indisponível, usando eventos do VS Code: ${reason}`);
        this.watcher = null; this.sysIdle = null; this.detection = 'vscode';
      },
    });
    this.watcher = w;
  }

  registerActivityEvents() {
    const mark = () => this.markActivity();
    this.subs.push(
      vscode.window.onDidChangeTextEditorSelection(mark),
      vscode.window.onDidChangeTextEditorVisibleRanges(mark),
      vscode.window.onDidChangeActiveTextEditor(mark),
      vscode.window.onDidChangeActiveTerminal(mark),
      vscode.window.onDidChangeWindowState(s => { if (s.focused) mark(); }),
      vscode.workspace.onDidChangeTextDocument(e => {
        const ed = vscode.window.activeTextEditor;
        if (ed && e.document === ed.document && e.contentChanges.length) mark();
      }),
    );
  }

  markActivity() {
    if (Date.now() < this.ignoreActivityUntil) return;
    this.lastVsActivity = Date.now();
  }

  currentIdleMs(now) {
    if (this.detection === 'system' && this.sysIdle && now - this.sysIdle.at < 5000) {
      return this.sysIdle.ms + (now - this.sysIdle.at);
    }
    return now - this.lastVsActivity;
  }

  // ---------- comandos ----------
  registerCommands() {
    const reg = (id, fn) => this.subs.push(vscode.commands.registerCommand(id, fn));
    reg('stealthFocus.showRadar', () => vscode.commands.executeCommand('stealthFocus.radar.focus'));
    for (const st of ['stealth', 'caution', 'alert', 'paused', 'away']) {
      reg(`stealthFocus.icon.${st}`, () => vscode.commands.executeCommand('stealthFocus.togglePause'));
    }
    reg('stealthFocus.testAlert', () => {
      this.simulateUntil = Date.now() + SIM_MS;
      this.playAlertSound(this.cfg());
      this.revealView(this.cfg());
      this.safeTick();
    });
    reg('stealthFocus.togglePause', () => {
      this.pauseUntil = this.pauseUntil > Date.now() ? 0 : Number.POSITIVE_INFINITY;
      if (!this.pauseUntil) this.resetIdle();
      this.safeTick();
    });
    reg('stealthFocus.chooseSound', async () => {
      const pick = await vscode.window.showQuickPick([
        { label: '$(folder-opened) Escolher arquivo…', id: 'file', description: '.wav, .mp3, .m4a, .wma' },
        { label: '$(unmute) Usar som embutido', id: 'default' },
      ], { placeHolder: 'Som do alerta' });
      if (!pick) return;
      const cfg = vscode.workspace.getConfiguration('stealthFocus');
      if (pick.id === 'default') {
        await cfg.update('soundFile', '', vscode.ConfigurationTarget.Global);
      } else {
        const uris = await vscode.window.showOpenDialog({
          canSelectMany: false, openLabel: 'Usar como alerta',
          filters: { 'Áudio': ['wav', 'mp3', 'm4a', 'wma'] },
        });
        if (!uris || !uris[0]) return;
        await cfg.update('soundFile', uris[0].fsPath, vscode.ConfigurationTarget.Global);
      }
      this.playAlertSound(this.cfg()); // toca para conferir
    });
    reg('stealthFocus.pause30',() => { this.pauseUntil = Date.now() + 30 * 60000; this.safeTick(); });
    reg('stealthFocus.resetToday', async () => {
      const ok = await vscode.window.showWarningMessage('Zerar as estatísticas de hoje?', { modal: true }, 'Zerar');
      if (ok === 'Zerar') { this.stats.resetToday(); this.safeTick(); }
    });
  }

  resetIdle() {
    this.lastVsActivity = Date.now();
    if (this.sysIdle) this.sysIdle = { ms: 0, at: Date.now() };
  }

  // ---------- multi-janela ----------
  updateLeader(now) {
    try {
      let cur = null;
      try { cur = JSON.parse(fs.readFileSync(this.leaderFile, 'utf8')); } catch { /* sem líder */ }
      if (!cur || cur.id === this.id || now - cur.ts > LEADER_STALE_MS) {
        fs.writeFileSync(this.leaderFile, JSON.stringify({ id: this.id, ts: now }));
        this.isLeader = true;
      } else {
        this.isLeader = false;
      }
    } catch {
      this.isLeader = true;
    }
  }

  // ---------- loop principal ----------
  safeTick() {
    try { this.tick(); } catch (e) { this.log.appendLine(`tick: ${e && e.stack || e}`); }
  }

  tick() {
    const now = Date.now();
    const gap = now - this.lastTick;
    this.lastTick = now;
    this.tickCount++;
    if (gap > SLEEP_GAP_MS) { this.lastVsActivity = now; this.sysIdle = null; } // voltou da suspensão

    this.updateLeader(now);
    const c = this.cfg();
    const sim = now < this.simulateUntil;
    let idle = this.currentIdleMs(now);
    let next;
    if (sim) {
      idle = c.th + c.al + (SIM_MS - (this.simulateUntil - now));
      next = 'alert';
    } else if (now < this.pauseUntil) {
      next = 'paused';
    } else {
      next = idle < c.th ? 'stealth' : idle < c.th + c.al ? 'caution' : 'alert';
      // Regra de AUSENTE: dentro da janela noturna (ex.: 20:00–06:00), ociosidade acima do
      // limite (ex.: 1 h) vira AUSENTE. Fica AUSENTE até você voltar, mesmo após a janela.
      if (next === 'stealth') this.awayEpisode = false;
      else if (this.awayEpisode || (c.awayMax > 0 && idle >= c.awayMax && inWindow(now, c.awayStart, c.awayEnd))) {
        if (!this.awayEpisode) this.enterAway(c);
        this.awayEpisode = true;
        next = 'away';
      }
    }

    const prev = this.prevSim ? 'stealth' : this.state;
    if (!sim) {
      if (next === 'alert' && prev !== 'alert') this.fireAlert(c, false);
      else if (next === 'alert' && c.repeat > 0 && now - this.lastAlertAt >= c.repeat) this.fireAlert(c, true);
      if ((prev === 'caution' || prev === 'alert') && next === 'stealth') this.onReturn(this.lastIdleMs, true);
      if (prev === 'away' && next === 'stealth') this.onReturn(this.lastIdleMs, false);
      if (next === 'stealth') { this.episodeSearchMs = 0; this.episodeExposedMs = 0; }

      if (this.isLeader) {
        const delta = Math.min(gap, 5000);
        if (next === 'stealth') this.stats.add('activeMs', delta);
        else if (next === 'caution') { // amarelo → Procurando
          this.stats.add('searchMs', delta);
          this.episodeSearchMs = (this.episodeSearchMs || 0) + delta;
        } else if (next === 'alert') { // vermelho → Exposto
          this.stats.add('idleMs', delta);
          this.episodeExposedMs = (this.episodeExposedMs || 0) + delta;
        }
      }
    }

    if (next !== this.state || !this.contextSet) {
      // troca o ícone do canto superior direito (menus "editor/title" no package.json)
      vscode.commands.executeCommand('setContext', 'stealthFocus.state', next);
      this.contextSet = true;
    }
    this.state = next;
    this.prevSim = sim;
    this.lastIdleMs = idle;
    this.idleNow = idle;
    this.blink = !this.blink;

    if (this.isLeader) { if (this.tickCount % 10 === 0) this.stats.flush(); }
    else if (this.tickCount % 5 === 0) this.stats.refresh();

    this.render(now, idle, c);
  }

  // Ao virar AUSENTE: a ausência conta no máximo `awayMax` nas métricas.
  enterAway(c) {
    this.log.appendLine(`AUSENTE às ${new Date().toLocaleTimeString('pt-BR')}`);
    if (!this.isLeader) return;
    // Dentro do limite (ex.: 1 h): primeiros 50 s = ativo, depois até 4 min amarelo, o resto vermelho.
    const allowed = Math.max(0, c.awayMax - c.th);
    const allowedSearch = Math.min(c.al, allowed);
    const allowedExposed = Math.max(0, allowed - c.al);
    const exSearch = (this.episodeSearchMs || 0) - allowedSearch;
    const exExposed = (this.episodeExposedMs || 0) - allowedExposed;
    if (exSearch > 0) this.stats.add('searchMs', -exSearch);
    if (exExposed > 0) this.stats.add('idleMs', -exExposed);
    this.episodeSearchMs = 0;
    this.episodeExposedMs = 0;
    this.stats.add('episodes', 1);
    this.stats.max('longestIdleMs', c.awayMax);
    this.stats.flush();
  }

  fireAlert(c, repeat) {
    this.lastAlertAt = Date.now();
    if (!repeat) this.revealView(c);
    if (!this.isLeader) return;
    this.playAlertSound(c);
    if (repeat) return;
    this.stats.add('alerts', 1);
    this.stats.flush();
    if (c.showNotification) {
      vscode.window.showWarningMessage(
        `❗ ALERTA! Você foi avistado — ${fmtDur(c.th + c.al)} sem atividade.`,
        'Voltei!', 'Pausar 30 min',
      ).then(choice => {
        if (choice === 'Voltei!') { this.resetIdle(); this.safeTick(); }
        else if (choice === 'Pausar 30 min') vscode.commands.executeCommand('stealthFocus.pause30');
      });
    }
  }

  playAlertSound(c) {
    if (!c.soundEnabled) return;
    let file = this.defaultSound;
    if (c.soundFile) {
      if (fs.existsSync(c.soundFile)) file = c.soundFile;
      else this.log.appendLine(`soundFile não encontrado: ${c.soundFile}`);
    }
    playSound(file, m => this.log.appendLine(m));
  }

  revealView(c) {
    if (!c.revealOnAlert) return;
    this.ignoreActivityUntil = Date.now() + 2000; // abrir o painel mexe no layout; não conta como atividade
    if (!this.view.reveal()) {
      vscode.commands.executeCommand('stealthFocus.radar.focus').then(
        () => vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'),
        () => {});
    }
  }

  onReturn(idleMs, record) {
    if (record && this.isLeader) { // ausências que viraram AUSENTE já foram registradas em enterAway
      this.stats.add('episodes', 1);
      this.stats.max('longestIdleMs', idleMs);
      this.stats.flush();
    }
    vscode.window.setStatusBarMessage(`$(eye-closed) De volta às sombras — ausente por ${fmtDur(idleMs)}`, 5000);
  }

  // ---------- UI ----------
  snapshot() {
    const c = this.cfg();
    const now = Date.now();
    return {
      state: this.state,
      idleMs: this.idleNow || 0,
      thMs: c.th,
      alMs: c.al,
      detection: this.detection,
      pauseRemainingMs: Number.isFinite(this.pauseUntil) && this.pauseUntil > now ? this.pauseUntil - now : 0,
      stats: this.stats.today(),
    };
  }

  render(now, idle, c) {
    let text, bg;
    switch (this.state) {
      case 'paused': text = '$(debug-pause) PAUSADO'; break;
      case 'away': text = '$(debug-disconnect) AUSENTE'; break;
      case 'stealth': text = '$(eye-closed) OCULTO'; break;
      case 'caution':
        text = `$(eye) PROCURANDO ${clock(c.th + c.al - idle)}`;
        bg = 'statusBarItem.warningBackground';
        break;
      case 'alert':
        text = `$(alert) ${this.blink ? '!' : ' '} AVISTADO +${clock(idle - c.th - c.al)}`;
        bg = 'statusBarItem.errorBackground';
        break;
    }
    // Só toca no item quando algo muda: qualquer atribuição reenvia o item inteiro
    // (com o tooltip) e faz o hover piscar.
    if (text !== this.lastText) { this.lastText = text; this.status.text = text; }
    if (bg !== this.lastBg) { this.lastBg = bg; this.status.backgroundColor = bg ? new vscode.ThemeColor(bg) : undefined; }
    this.updateTooltip(idle, c);
    this.view.post(this.snapshot());
  }

  updateTooltip(idle, c) {
    // Tudo aqui tem resolução de MINUTO: qualquer mudança no tooltip faz o VS Code
    // redesenhar o hover (pisca), então ele só muda quando algo relevante muda.
    const paused = this.state === 'paused';
    const hud = hudSvg({
      state: this.state, idle, c, now: Date.now(),
      stats: this.stats.today(), detection: this.detection,
      pauseUntil: this.pauseUntil,
    });
    const md =
      `![HUD](data:image/svg+xml;base64,${Buffer.from(hud).toString('base64')})\n\n` +
      `[$(radio-tower) Radar](command:stealthFocus.showRadar "Abrir o painel do radar") &nbsp;·&nbsp; ` +
      `[${paused ? '$(play) Retomar' : '$(debug-pause) Pausar'}](command:stealthFocus.togglePause) &nbsp;·&nbsp; ` +
      `[$(clock) 30 min](command:stealthFocus.pause30 "Pausar por 30 minutos") &nbsp;·&nbsp; ` +
      `[$(megaphone) Testar](command:stealthFocus.testAlert "Testar alerta")`;
    if (md === this.lastTooltip) return;
    this.lastTooltip = md;
    const ms = new vscode.MarkdownString(md, true);
    ms.supportHtml = true;
    ms.isTrusted = { enabledCommands: ['stealthFocus.showRadar', 'stealthFocus.togglePause', 'stealthFocus.pause30', 'stealthFocus.testAlert'] };
    this.status.tooltip = ms;
  }

  dispose() {
    clearInterval(this.timer);
    if (this.watcher) this.watcher.dispose();
    try { this.stats.flush(); } catch { /* ignore */ }
    try {
      const cur = JSON.parse(fs.readFileSync(this.leaderFile, 'utf8'));
      if (cur.id === this.id) fs.unlinkSync(this.leaderFile);
    } catch { /* ignore */ }
    this.subs.forEach(d => { try { d.dispose(); } catch { /* ignore */ } });
  }
}

const STATE_COLORS = { stealth: '#3cff8f', caution: '#ffc233', alert: '#ff3b3b', paused: '#7fa89a', away: '#7c95d6' };
const STATE_BG = { stealth: '#040a06', caution: '#0c0902', alert: '#140404', paused: '#060908', away: '#05070d' };

// "20:00" -> minutos desde a meia-noite (null se vazio/inválido = regra desligada)
function parseHHMM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  return (Number(m[1]) % 24) * 60 + Math.min(59, Number(m[2]));
}
// janela de horário que pode atravessar a meia-noite (ex.: 20:00–06:00)
function inWindow(now, start, end) {
  if (start === null) return false;
  const d = new Date(now);
  const t = d.getHours() * 60 + d.getMinutes();
  if (end === null || end === start) return t >= start;
  return start < end ? (t >= start && t < end) : (t >= start || t < end);
}

// Painel HUD (SVG) que forma o tooltip inteiro. Resolução de minuto, para não piscar.
function hudSvg({ state, idle, c, now, stats, detection, pauseUntil }) {
  const col = STATE_COLORS[state] || STATE_COLORS.stealth;
  const bg = STATE_BG[state] || STATE_BG.stealth;
  const hhmm = ms => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const idleStart = now - idle;
  const alertAt = Math.round((idleStart + c.th + c.al) / 60000) * 60000;
  const segs = Math.max(1, Math.min(10, Math.round(c.al / 60000)));
  let label, sub, big, filled;
  if (state === 'away') {
    label = 'AUSENTE'; sub = 'FORA DE SERVIÇO · NADA É CONTADO'; big = 'DESDE ' + hhmm(idleStart); filled = 0;
  } else if (state === 'paused') {
    label = 'PAUSADO'; sub = 'MISSÃO EM ESPERA';
    big = Number.isFinite(pauseUntil) ? 'ATÉ ' + hhmm(pauseUntil) : 'MANUAL'; filled = 0;
  } else if (state === 'stealth') {
    label = 'OCULTO'; sub = 'NENHUMA AMEAÇA'; big = clock(c.al); filled = 0;
  } else if (state === 'caution') {
    label = 'PROCURANDO'; sub = 'INIMIGO SE APROXIMANDO'; big = 'ALERTA ÀS ' + hhmm(alertAt);
    filled = Math.min(segs, Math.floor((idle - c.th) / 60000));
  } else {
    label = 'AVISTADO!'; sub = 'VOCÊ FOI DETECTADO'; big = 'DESDE ' + hhmm(alertAt); filled = segs;
  }
  const progress = state === 'caution' ? filled / segs : state === 'alert' ? 1 : 0;

  const W = 364, H = 168;
  const R = 36, cx = 50, cy = 50;
  const dist = state === 'caution' ? 0.85 - 0.65 * progress : state === 'alert' ? 0.18 : 0.85;
  const ang = -0.7;
  const pt = (a, r) => `${(cx + Math.cos(a) * r).toFixed(1)} ${(cy + Math.sin(a) * r).toFixed(1)}`;
  const [ex, ey] = pt(ang, R * dist).split(' ');
  const dim = state === 'stealth' || state === 'paused' || state === 'away' ? 0.45 : 1;
  const bang = state === 'alert'
    ? `<text x="${cx}" y="${cy - 6}" text-anchor="middle" font-family="Impact,Arial Black,sans-serif" font-size="40" fill="#ff2a2a" stroke="#fff" stroke-width="2">!</text>`
    : '';

  // barra segmentada: 1 bloco por minuto do timer
  const bx = 104, bw = 200, gap = 3, sw = (bw - gap * (segs - 1)) / segs;
  let bar = '';
  for (let i = 0; i < segs; i++) {
    const x = (bx + i * (sw + gap)).toFixed(1);
    bar += `<rect x="${x}" y="84" width="${sw.toFixed(1)}" height="6" fill="${i < filled ? col : 'none'}" stroke="${col}" stroke-opacity=".7"/>`;
  }

  const mins = ms => { const m = Math.floor(ms / 60000); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0'); };
  const cols = [['ATIVO HOJE', mins(stats.activeMs)], ['PROCURANDO', mins(stats.searchMs || 0)], ['EXPOSTO', mins(stats.idleMs)], ['ALERTAS', String(stats.alerts)], ['AUSÊNCIA MÁX', mins(stats.longestIdleMs)]];
  const statsSvg = cols.map(([k, v], i) => {
    const x = 16 + i * 68;
    return `<text x="${x}" y="120" font-size="8" letter-spacing="1" opacity=".6">${k}</text>` +
           `<text x="${x}" y="139" font-size="16" font-weight="bold">${v}</text>`;
  }).join('');
  const sensor = detection === 'system' ? 'SISTEMA · MOUSE + TECLADO DO PC' : 'VS CODE';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <pattern id="s" width="3" height="3" patternUnits="userSpaceOnUse"><rect width="3" height="1" fill="#000" opacity=".35"/></pattern>
  <radialGradient id="g"><stop offset="0" stop-color="${col}" stop-opacity=".18"/><stop offset="1" stop-color="${col}" stop-opacity=".03"/></radialGradient>
</defs>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="3" fill="${bg}" stroke="${col}" stroke-opacity=".8"/>
<path d="M4 4h10M4 4v10M${W - 4} 4h-10M${W - 4} 4v10M4 ${H - 4}h10M4 ${H - 4}v-10M${W - 4} ${H - 4}h-10M${W - 4} ${H - 4}v-10" stroke="${col}" stroke-width="2" fill="none"/>
<circle cx="${cx}" cy="${cy}" r="${R}" fill="url(#g)" stroke="${col}" stroke-opacity=".85" stroke-width="1.5"/>
<circle cx="${cx}" cy="${cy}" r="${(R * 2 / 3).toFixed(1)}" fill="none" stroke="${col}" stroke-opacity=".3"/>
<circle cx="${cx}" cy="${cy}" r="${(R / 3).toFixed(1)}" fill="none" stroke="${col}" stroke-opacity=".3"/>
<path d="M${cx - R} ${cy}H${cx + R}M${cx} ${cy - R}V${cy + R}" stroke="${col}" stroke-opacity=".3"/>
<path d="M${cx} ${cy}L${pt(ang - 0.5, R)}A${R} ${R} 0 0 1 ${pt(ang, R)}Z" fill="${col}" opacity=".22"/>
<circle cx="${ex}" cy="${ey}" r="3.5" fill="${col}" opacity="${dim}"/>
<rect x="${cx - 3}" y="${cy - 3}" width="6" height="6" fill="#e8fff2" transform="rotate(45 ${cx} ${cy})"/>
${bang}
<g font-family="Consolas,'Courier New',monospace" fill="${col}">
  <text x="104" y="20" font-size="9" letter-spacing="2" opacity=".6">// RADAR TÁTICO</text>
  <text x="104" y="40" font-size="18" font-weight="bold" letter-spacing="3">${label}</text>
  <text x="104" y="53" font-size="8.5" letter-spacing="1.5" opacity=".7">${sub}</text>
  <text x="104" y="76" font-size="${big.length > 8 ? 15 : 22}" font-weight="bold" letter-spacing="2" opacity="${state === 'stealth' || state === 'paused' || state === 'away' ? 0.45 : 1}">${big}</text>
  <path d="M12 102H${W - 12}" stroke="${col}" stroke-opacity=".35" stroke-dasharray="2 3"/>
  ${statsSvg}
  <text x="16" y="158" font-size="7.5" letter-spacing="1.5" opacity=".45">SENSOR: ${sensor}</text>
</g>
${bar}
<rect width="${W}" height="${H}" fill="url(#s)"/>
</svg>`;
}

const pad = n => String(n).padStart(2, '0');
function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
function fmtDur(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 ? ' ' + pad(s % 60) + 's' : ''}`;
  return `${Math.floor(m / 60)}h${pad(m % 60)}`;
}

module.exports = { activate, deactivate };
