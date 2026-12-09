'use strict';
// Gera e toca o som de alerta (sintetizado aqui — som original, sem assets de terceiros).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SAMPLE_RATE = 44100;

function synthAlert() {
  // Duas "estocadas" metálicas: uma curta e uma mais aguda e longa.
  const notes = [
    { t0: 0.00, dur: 0.11, freqs: [987.77, 1479.98], decay: 12, amp: 0.85 },
    { t0: 0.12, dur: 0.80, freqs: [1318.51, 1975.53, 2637.02], decay: 4.2, amp: 1.0 },
  ];
  const total = 1.0;
  const n = Math.floor(SAMPLE_RATE * total);
  const out = new Float32Array(n);
  for (const note of notes) {
    const start = Math.floor(note.t0 * SAMPLE_RATE);
    const len = Math.floor(note.dur * SAMPLE_RATE);
    for (let i = 0; i < len && start + i < n; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.min(1, t / 0.003) * Math.exp(-t * note.decay) * Math.min(1, (note.dur - t) / 0.02);
      let s = 0;
      note.freqs.forEach((f, k) => {
        const w = 2 * Math.PI * f * t;
        // onda "quadrada suave" + harmônico, para soar brilhante e metálico
        s += (Math.tanh(2.5 * Math.sin(w)) + 0.25 * Math.sin(2 * w)) / (k + 1);
      });
      out[start + i] += s * env * note.amp;
    }
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0 ? 0.85 / peak : 1;
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, out[i] * gain)) * 32767), i * 2);
  }
  return pcm;
}

function wavFile(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SAMPLE_RATE, 24); h.writeUInt32LE(SAMPLE_RATE * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

function ensureAlertSound(dir) {
  const file = path.join(dir, 'alert-v1.wav');
  if (!fs.existsSync(file)) fs.writeFileSync(file, wavFile(synthAlert()));
  return file;
}

function playSound(file, log = () => {}) {
  let proc;
  if (process.platform === 'win32') {
    const p = file.replace(/'/g, "''");
    const cmd = /\.wav$/i.test(file)
      ? `(New-Object Media.SoundPlayer '${p}').PlaySync()`
      // mp3/m4a/wma etc. via MediaPlayer do Windows (espera a duração do áudio, máx. 15 s)
      : `Add-Type -AssemblyName PresentationCore; $m = New-Object System.Windows.Media.MediaPlayer; ` +
        `$m.Open([uri]'${p}'); $m.Play(); $t = 0; ` +
        `while (-not $m.NaturalDuration.HasTimeSpan -and $t -lt 30) { Start-Sleep -Milliseconds 100; $t++ }; ` +
        `$d = 3; if ($m.NaturalDuration.HasTimeSpan) { $d = [Math]::Min(15, $m.NaturalDuration.TimeSpan.TotalSeconds) }; ` +
        `Start-Sleep -Milliseconds ([int]($d * 1000) + 200); $m.Close()`;
    proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { windowsHide: true, stdio: 'ignore' });
  } else if (process.platform === 'darwin') {
    proc = spawn('afplay', [file], { stdio: 'ignore' });
  } else {
    proc = spawn('paplay', [file], { stdio: 'ignore' });
    proc.on('error', () => spawn('aplay', ['-q', file], { stdio: 'ignore' }).on('error', e => log(`som: ${e.message}`)));
    return;
  }
  proc.on('error', e => log(`som: ${e.message}`));
}

module.exports = { ensureAlertSound, playSound, synthAlert, wavFile };
