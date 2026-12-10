# Stealth Focus

Monitor de produtividade para VS Code com estética de radar tático. Ele percebe quando você para de mexer no mouse e no teclado, inicia um timer e, se você não voltar a tempo, dispara um alerta: **você foi avistado!**

| Estado | Quando | Barra de status | Ícone |
|---|---|---|---|
| **OCULTO** | você está ativo | `OCULTO` | bloco verde |
| **PROCURANDO** | 50 s sem atividade: começa o timer de 4 min | `PROCURANDO 03:12` (amarelo) | bloco amarelo **?** |
| **AVISTADO!** | o timer zerou: som, notificação e **!** no radar | `! AVISTADO +00:35` (vermelho) | bloco vermelho **!** |
| **PAUSADO** | pausa manual ou de 30 min | `PAUSADO` | bloco cinza **II** |
| **AUSENTE** | entre 20:00 e 06:00, mais de 1 h sem atividade | `AUSENTE` | bloco azul **Z** |

Qualquer movimento de mouse ou tecla volta para **OCULTO** e zera o timer.

## Instalação

1. Baixe o `.vsix` da [última Release](https://github.com/JoaoVitor603/mgs-controller/releases/latest).
2. No VS Code: **Extensions** (`Ctrl+Shift+X`) → **`···`** → **Install from VSIX…** → selecione o arquivo.
3. `Ctrl+Shift+P` → **Developer: Reload Window**.

Para atualizar, instale o `.vsix` novo por cima.

<details>
<summary>Gerar o .vsix a partir do código</summary>

```powershell
git clone https://github.com/JoaoVitor603/mgs-controller.git
cd mgs-controller
npx @vscode/vsce package --allow-missing-repository
code --install-extension stealth-focus-<versão>.vsix
```

Para testar sem instalar, abra a pasta no VS Code e aperte **F5**.
</details>

## Onde aparece

- **Barra de status** (canto inferior direito): o estado e o timer ao vivo. **Clique para pausar/retomar.** Passe o mouse para ver o **HUD**, um mini radar com o estado, o horário do alerta, as estatísticas do dia e os botões *Radar · Pausar · 30 min · Testar*.
- **Ícone no canto superior direito** do editor: muda de cor e símbolo conforme o estado. **Clique para pausar/retomar.** Ele só aparece quando há algum arquivo aberto.
- **Painel Radar Tático** (painel inferior): um radar animado em que o inimigo se aproxima de você durante o timer, com o **!** quando você é avistado e as estatísticas do dia. **Clique no radar ou no bloco do estado para pausar/retomar.**

## Comandos (`Ctrl+Shift+P` → `Stealth Focus: …`)

| Comando | O que faz |
|---|---|
| Abrir radar | mostra o painel Radar Tático (também pelo link *Radar* no tooltip) |
| Testar alerta | simula o alerta por alguns segundos |
| Pausar / retomar missão | pausa até você retomar (para reuniões, almoço) |
| Pausar por 30 minutos | pausa e retoma sozinho |
| Escolher som de alerta… | seleciona um arquivo de áudio seu ou volta ao som embutido |
| Zerar estatísticas de hoje | apaga só os números do dia atual |

## Som de alerta

A extensão traz um som próprio, sintetizado por ela mesma. Para usar outro, rode **Escolher som de alerta…** e selecione um arquivo **.wav, .mp3, .m4a ou .wma**. Ele toca na hora para você conferir.

O caminho do arquivo fica salvo nas configurações locais do VS Code, então em outro PC é preciso escolher o arquivo de novo.

## Estatísticas

Os números são **por dia**, pela data local do PC:

| Métrica | O que conta |
|---|---|
| Ativo hoje | tempo no 🟩 **OCULTO** (inclui os primeiros 50 s de cada parada) |
| Procurando | tempo no 🟨 **PROCURANDO** (o timer de 4 min correndo) |
| Exposto | tempo no 🟥 **AVISTADO** (só depois que o alerta disparou) |
| Alertas | quantas vezes você foi avistado |
| Ausência máx. | a maior ociosidade contínua do dia |

- A cada novo dia a contagem começa do zero. Os dias anteriores ficam guardados (últimos 60) em `stats.json`, no armazenamento global da extensão.
- **Enquanto está pausado, nada é contado.** Se a pausa atravessar a meia-noite, ao retomar a contagem já cai no dia novo.
- A pausa fica só na memória. Fechar ou recarregar o VS Code desfaz a pausa.
- Tempo com o PC em suspensão não conta.
- Com várias janelas do VS Code abertas, só uma delas grava as estatísticas e toca o som, então nada é contado em dobro.

## Regra de AUSENTE (fim do expediente)

Se você esquecer de pausar ao ir embora, a noite não entra nas métricas:

- Entre **20:00 e 06:00**, se a ociosidade passar de **1 h**, o estado vira **AUSENTE**.
- Em AUSENTE **nada é contado** e nenhum alerta toca. Ele continua AUSENTE até você voltar, mesmo depois das 06:00.
- Ao entrar em AUSENTE, aquela ausência entra nas métricas **limitada a 1 h**: Procurando e Exposto são corrigidos e a Ausência máx. fica em 1 h.

Exemplo: você para às 17:00 e volta às 09:00 do dia seguinte. Às 20:00 vira AUSENTE, o dia 1 fica com 4 min de Procurando, cerca de 55 min de Exposto e 1 h de Ausência máx., e o dia 2 começa zerado.

Antes das 20:00 a ausência conta normalmente (um almoço de 2 h aparece como 2 h).

## Configurações (`stealthFocus.*`)

| Chave | Padrão | Descrição |
|---|---|---|
| `idleThresholdSeconds` | 50 | ociosidade até o timer começar |
| `alertAfterSeconds` | 240 | duração do timer até o alerta |
| `detection` | `system` | `system` = mouse/teclado do PC inteiro; `vscode` = só dentro do editor |
| `soundFile` | — | arquivo de áudio próprio (.wav/.mp3/.m4a/.wma); vazio = som embutido |
| `soundEnabled` | true | tocar som no alerta |
| `showNotification` | true | notificação com *Voltei!* / *Pausar 30 min* |
| `revealOnAlert` | true | abrir o painel do radar no alerta (sem roubar o foco do editor) |
| `repeatAlertSeconds` | 0 | repetir o som a cada N s enquanto avistado (0 = não repetir) |
| `awayRuleStart` | `20:00` | início da janela da regra de AUSENTE (vazio = desligada) |
| `awayRuleEnd` | `06:00` | fim da janela (pode atravessar a meia-noite) |
| `awayMaxMinutes` | 60 | ociosidade que vira AUSENTE dentro da janela (0 = desligada) |

## Como funciona

- **Detecção do sistema:** no Windows, um processo PowerShell oculto lê `GetLastInputInfo` (user32) a cada segundo. No macOS a leitura usa `ioreg`, e no Linux usa `xprintidle`. Se falhar (por exemplo, PowerShell bloqueado em PC corporativo), a extensão passa a usar os eventos do VS Code, e o painel mostra **SENSOR: VS CODE**. O motivo aparece em **View → Output → Stealth Focus**.
- **Som:** `.wav` toca via `Media.SoundPlayer`; os outros formatos tocam via `MediaPlayer` do Windows. No macOS usa `afplay`, e no Linux `paplay` ou `aplay`.
- **Ícone de estado:** quatro comandos com ícones próprios em `media/state-*.svg`, alternados por um context key (`stealthFocus.state`).

## Licença

MIT
