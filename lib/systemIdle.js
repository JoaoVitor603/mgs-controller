'use strict';
// Detecta ociosidade do sistema inteiro (mouse + teclado), não só do VS Code.
const { spawn, execFile } = require('child_process');

function windowsWatcher({ onIdle, onFail }) {
  const script = `
$ErrorActionPreference = 'Stop'
$parentPid = ${process.pid}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SfIdle {
  [StructLayout(LayoutKind.Sequential)]
  struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")]
  static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  public static uint Get() {
    LASTINPUTINFO l = new LASTINPUTINFO();
    l.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref l)) return 0;
    return unchecked((uint)Environment.TickCount - l.dwTime);
  }
}
'@
$i = 0
while ($true) {
  [Console]::Out.WriteLine([SfIdle]::Get())
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 1000
  $i++
  if ($i % 10 -eq 0 -and -not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { exit }
}
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  let disposed = false;
  const proc = spawn('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

  let buf = '';
  let stderr = '';
  proc.stdout.on('data', chunk => {
    buf += chunk.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    for (const line of lines) {
      const ms = parseInt(line.trim(), 10);
      if (!Number.isNaN(ms)) onIdle(ms);
    }
  });
  proc.stderr.on('data', c => { stderr += c.toString(); });
  proc.on('error', err => { if (!disposed) onFail(err.message); });
  proc.on('exit', code => { if (!disposed) onFail(`powershell saiu (código ${code}) ${stderr.slice(0, 500)}`); });

  return { dispose() { disposed = true; try { proc.kill(); } catch { /* ignore */ } } };
}

function pollWatcher({ onIdle, onFail }, cmd, args, parse) {
  let failures = 0;
  let stopped = false;
  const timer = setInterval(() => {
    execFile(cmd, args, { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (stopped) return;
      const ms = err ? NaN : parse(stdout);
      if (Number.isNaN(ms)) {
        if (++failures >= 3) { stopped = true; clearInterval(timer); onFail(err ? err.message : 'saída inválida'); }
        return;
      }
      failures = 0;
      onIdle(ms);
    });
  }, 1000);
  return { dispose() { stopped = true; clearInterval(timer); } };
}

function createSystemIdleWatcher(handlers) {
  switch (process.platform) {
    case 'win32':
      return windowsWatcher(handlers);
    case 'darwin':
      return pollWatcher(handlers, 'ioreg', ['-c', 'IOHIDSystem', '-d', '4'], out => {
        const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(out);
        return m ? Math.floor(Number(m[1]) / 1e6) : NaN;
      });
    case 'linux':
      return pollWatcher(handlers, 'xprintidle', [], out => parseInt(out.trim(), 10));
    default:
      setTimeout(() => handlers.onFail('plataforma não suportada'), 0);
      return { dispose() {} };
  }
}

module.exports = { createSystemIdleWatcher };
