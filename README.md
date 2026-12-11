# Clear All

Aplicativo para Windows (Electron) que verifica a segurança e a saúde do computador e ajuda a deixá-lo mais rápido.

**Created by [@brunno_s0uza](https://www.instagram.com/brunno_s0uza/)**

## Download

Baixe o instalador **`Clear-All-Setup-x.y.z.exe`** na página de [Releases](../../releases/latest).

> O instalador não tem assinatura digital paga, por isso o Windows SmartScreen pode mostrar
> “O Windows protegeu o computador”. Clique em **Mais informações → Executar assim mesmo**.

## Funções

| Aba | O que faz |
| --- | --- |
| **Painel** | Verificação completa com nota de 0 a 100 e lista de problemas com atalho para resolver. |
| **Antivírus** | Status do Microsoft Defender, verificação rápida/completa/de pasta, atualização das definições, histórico e remoção de ameaças. |
| **Drivers** | Dispositivos com erro, drivers antigos ou sem assinatura e **download e instalação de drivers pelo próprio app** (Windows Update), avisando quando o driver oferecido é mais antigo que o instalado. |
| **Atividades suspeitas** | Analisa processos, tarefas agendadas e programas de inicialização (arquivos sem assinatura, pastas temporárias, comandos ocultos, nomes falsos do Windows). Permite verificar o arquivo com o Defender, encerrar o processo ou desativar a tarefa. |
| **Desempenho** | CPU e RAM em tempo real, discos e saúde do SSD/HD, processos que mais consomem e dicas. |
| **Jogos & Turbo** | Detector de gargalos (CPU, GPU, RAM, VRAM) enquanto você joga, com sugestões que podem ser aplicadas no próprio app: plano de desempenho máximo, turbo do processador, Modo de Jogo, desativar Game DVR, agendamento de GPU por hardware, forçar a placa dedicada no jogo, prioridade alta e fechar programas em segundo plano. Overclock de placas NVIDIA (limite de energia e clock) direto no app; para AMD Radeon, Ryzen e Intel desbloqueados, indica a ferramenta oficial. |
| **Configurações do PC** | Processador, memória (slots e módulos), placa de vídeo, discos, placa-mãe/BIOS, telas, rede, áudio e bateria. |
| **Windows** | Edição, versão, build, ativação, Secure Boot, TPM, atualizações instaladas e **busca/instalação de atualizações de segurança** direto dos servidores da Microsoft (Windows Update). |
| **Instaladores** | Instala com um clique (winget/Microsoft Store) Chrome, Firefox, AnyDesk, TeamViewer, WhatsApp, Discord, Steam, Epic, ArtCraft Launcher, Visual C++, DirectX, 7-Zip, VLC, MSI Afterburner e outros, além do driver de vídeo certo para a placa detectada (Intel, NVIDIA ou AMD). |
| **Otimizar** | Limpeza de temporários, cache de navegadores, relatórios de erro, cache do Windows Update e Lixeira; limpeza de DNS; plano de energia; otimização (TRIM/desfragmentação) da unidade; **desativar funções do Windows** (telemetria, anúncios, Bing no Iniciar, Widgets, Copilot, apps em segundo plano, animações, hibernação, SysMain, serviços sem uso…), tudo reversível e com ponto de restauração. |

Tema **claro** ou **escuro** no menu lateral. Ao **minimizar**, o app vai para a **bandeja do Windows** (perto do relógio) e pausa as atualizações de tela para não pesar no PC.

Algumas ações (instalar atualizações, remover ameaças, limpar arquivos do Windows, otimizar a unidade)
precisam de administrador: use o botão **Reiniciar como administrador** no menu lateral.

## Rodar a partir do código

Requer [Node.js](https://nodejs.org/) 18 ou superior.

```powershell
npm install
npm start
```

## Gerar o instalador

```powershell
npm run dist
```

O instalador é criado na pasta `dist/`.
