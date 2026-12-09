# Stealth Focus

Monitor de produtividade para VS Code com estética de radar tático.

| Estado | Quando | Status bar |
|---|---|---|
| **OCULTO** | você está ativo | `👁 OCULTO` |
| **PROCURANDO** | 50 s sem mexer no mouse ou teclado: começa o timer de 4 min | `PROCURANDO 03:12` (amarelo) |
| **AVISTADO!** | o timer zerou: som de alerta, notificação e "!" no radar | `! AVISTADO +00:35` (vermelho) |

Qualquer movimento de mouse ou tecla volta o estado para OCULTO e zera o timer.

## Rodar / instalar

**Testar (modo dev):** abra a pasta `mgs-controller` no VS Code e aperte **F5**.

**Instalar de vez:**
```powershell
cd d:\projetos\mgs-controller
npx @vscode/vsce package --allow-missing-repository
code --install-extension stealth-focus-0.1.0.vsix
```

## Uso
- Clique no item da status bar (canto inferior direito) para abrir o painel **Radar Tático**.
- Paleta de comandos (`Ctrl+Shift+P`) → `Stealth Focus: …`:
  - **Testar alerta**
  - **Pausar / retomar** (para reuniões)
  - **Pausar 30 min**
  - **Zerar estatísticas de hoje**

## Configurações (`stealthFocus.*`)
| Chave | Padrão | |
|---|---|---|
| `idleThresholdSeconds` | 50 | ociosidade até o timer começar |
| `alertAfterSeconds` | 240 | duração do timer |
| `detection` | `system` | `system` = mouse/teclado do PC inteiro; `vscode` = só dentro do editor |
| `soundFile` | — | caminho para um `.wav` seu para usar no lugar do som embutido |
| `repeatAlertSeconds` | 0 | repetir o som enquanto avistado |
| `soundEnabled`, `showNotification`, `revealOnAlert` | true | |

## Como funciona
- No Windows, um processo PowerShell oculto lê `GetLastInputInfo` (user32) a cada segundo. No macOS a leitura usa `ioreg`, e no Linux usa `xprintidle`. Se o sensor falhar, a extensão passa a usar os eventos do VS Code.
- Com várias janelas abertas, só uma delas toca o som e grava as estatísticas.
- As estatísticas diárias ficam em `stats.json`, no globalStorage da extensão.
- Se o PC entrar em suspensão, o tempo dormindo não conta.
