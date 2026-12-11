// Catálogo de apps essenciais e instalação via winget (Gerenciador de Pacotes do Windows).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CATALOG = [
  { cat: 'Navegadores', items: [
    { id: 'Google.Chrome', name: 'Google Chrome', desc: 'Navegador do Google' },
    { id: 'Mozilla.Firefox', name: 'Mozilla Firefox', desc: 'Navegador focado em privacidade' },
    { id: 'Brave.Brave', name: 'Brave', desc: 'Navegador com bloqueio de anúncios' },
    { id: 'Opera.OperaGX', name: 'Opera GX', desc: 'Navegador para gamers' },
  ] },
  { cat: 'Acesso remoto', items: [
    { id: 'AnyDesk.AnyDesk', name: 'AnyDesk', desc: 'Acesso remoto rápido' },
    { id: 'TeamViewer.TeamViewer', name: 'TeamViewer', desc: 'Acesso e suporte remoto' },
  ] },
  { cat: 'Comunicação', items: [
    { id: '9NKSQGP7F2NH', source: 'msstore', name: 'WhatsApp', desc: 'App oficial (Microsoft Store)' },
    { id: 'Telegram.TelegramDesktop', name: 'Telegram', desc: 'Mensagens' },
    { id: 'Discord.Discord', name: 'Discord', desc: 'Voz e chat para comunidades e jogos' },
    { id: 'Zoom.Zoom', name: 'Zoom', desc: 'Reuniões por vídeo' },
    { id: 'Microsoft.Teams', name: 'Microsoft Teams', desc: 'Reuniões e chat' },
  ] },
  { cat: 'Jogos', items: [
    { id: 'Valve.Steam', name: 'Steam', desc: 'Loja e biblioteca de jogos' },
    { id: 'EpicGames.EpicGamesLauncher', name: 'Epic Games Launcher', desc: 'Loja da Epic Games' },
    { id: 'ArtCraft.CraftLauncher', name: 'ArtCraft Launcher', desc: 'Launcher da ArtCraft' },
    { id: 'OBSProject.OBSStudio', name: 'OBS Studio', desc: 'Gravação e transmissão' },
  ] },
  { cat: 'Componentes essenciais (jogos e programas)', items: [
    { id: 'abbodi1406.vcredist', name: 'Visual C++ (todas as versões)', desc: 'Resolve erros de “DLL ausente” em jogos' },
    { id: 'Microsoft.DirectX', name: 'DirectX Runtime', desc: 'Bibliotecas DirectX para jogos antigos' },
    { id: 'Microsoft.DotNet.DesktopRuntime.8', name: '.NET Desktop Runtime 8', desc: 'Necessário para vários programas' },
    { id: 'Oracle.JavaRuntimeEnvironment', name: 'Java', desc: 'Para programas e jogos em Java' },
  ] },
  { cat: 'Utilitários', items: [
    { id: '7zip.7zip', name: '7-Zip', desc: 'Compactador de arquivos (grátis)' },
    { id: 'RARLab.WinRAR', name: 'WinRAR', desc: 'Compactador de arquivos' },
    { id: 'Adobe.Acrobat.Reader.64-bit', name: 'Adobe Acrobat Reader', desc: 'Leitor de PDF' },
    { id: 'TheDocumentFoundation.LibreOffice', name: 'LibreOffice', desc: 'Pacote de escritório gratuito' },
    { id: 'Notepad++.Notepad++', name: 'Notepad++', desc: 'Editor de texto' },
    { id: 'Microsoft.PowerToys', name: 'PowerToys', desc: 'Ferramentas extras da Microsoft' },
    { id: 'qBittorrent.qBittorrent', name: 'qBittorrent', desc: 'Cliente de torrent' },
  ] },
  { cat: 'Mídia', items: [
    { id: 'VideoLAN.VLC', name: 'VLC', desc: 'Reproduz qualquer vídeo' },
    { id: 'CodecGuide.K-LiteCodecPack.Standard', name: 'K-Lite Codec Pack', desc: 'Codecs de vídeo e áudio' },
    { id: 'Spotify.Spotify', name: 'Spotify', desc: 'Música' },
  ] },
  { cat: 'Hardware, overclock e diagnóstico', items: [
    { id: 'Guru3D.Afterburner', name: 'MSI Afterburner', desc: 'Overclock de placa de vídeo NVIDIA e AMD' },
    { id: 'CPUID.CPU-Z', name: 'CPU-Z', desc: 'Detalhes do processador e memória' },
    { id: 'TechPowerUp.GPU-Z', name: 'GPU-Z', desc: 'Detalhes da placa de vídeo' },
    { id: 'CPUID.HWMonitor', name: 'HWMonitor', desc: 'Temperaturas e voltagens' },
    { id: 'JamesCJ60.Universalx86TuningUtility', name: 'Universal x86 Tuning Utility', desc: 'Ajuste de energia de CPUs AMD/Intel' },
    { id: 'Wagnardsoft.DisplayDriverUninstaller', name: 'Display Driver Uninstaller', desc: 'Remove drivers de vídeo por completo' },
  ] },
];

// Drivers de vídeo por fabricante.
const GPU_DRIVERS = {
  intel: { id: 'Intel.IntelDriverAndSupportAssistant', name: 'Intel Driver & Support Assistant', desc: 'Detecta e instala os drivers Intel (vídeo, Wi-Fi, Bluetooth).' },
  amd: { name: 'AMD Software: Adrenalin Edition', desc: 'Driver oficial das placas AMD Radeon (inclui ajuste/overclock).', url: 'https://www.amd.com/pt/support/download/drivers.html' },
  nvidia: { name: 'NVIDIA App (driver GeForce)', desc: 'Driver oficial das placas NVIDIA GeForce, com otimização de jogos.', url: 'https://www.nvidia.com/pt-br/software/nvidia-app/' },
};

const CPU_TOOLS = {
  amd: { name: 'AMD Ryzen Master', desc: 'Overclock oficial dos processadores AMD Ryzen.', url: 'https://www.amd.com/pt/products/software/ryzen-master.html' },
  intel: { name: 'Intel Extreme Tuning Utility (XTU)', desc: 'Overclock oficial de processadores Intel desbloqueados (série K/HX).', url: 'https://www.intel.com.br/content/www/br/pt/download/17881/intel-extreme-tuning-utility-intel-xtu.html' },
};

const ALL_IDS = new Set(CATALOG.flatMap((c) => c.items.map((i) => i.id)).concat(GPU_DRIVERS.intel.id));
const SOURCES = Object.fromEntries(CATALOG.flatMap((c) => c.items.map((i) => [i.id, i.source || 'winget'])));
const DOWNLOAD_URLS = new Set([GPU_DRIVERS.amd.url, GPU_DRIVERS.nvidia.url, CPU_TOOLS.amd.url, CPU_TOOLS.intel.url]);

function run(args, timeout = 0) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn('winget', args, { windowsHide: true });
    let timer = timeout ? setTimeout(() => child.kill(), timeout) : null;
    child.stdout.on('data', (d) => (out += d.toString('utf8')));
    child.stderr.on('data', (d) => (out += d.toString('utf8')));
    child.on('error', (e) => { if (timer) clearTimeout(timer); resolve({ code: -1, out: e.message, missing: e.code === 'ENOENT' }); });
    child.on('close', (code) => { if (timer) clearTimeout(timer); resolve({ code, out }); });
    child.stdin.end();
  });
}

const COMMON = ['--accept-source-agreements', '--disable-interactivity'];

/** Lista os IDs instalados (que o winget reconhece). */
async function installed() {
  const file = path.join(os.tmpdir(), `clearall-winget-${process.pid}.json`);
  const r = await run(['export', '-o', file, '--include-versions', ...COMMON], 180000);
  if (r.missing) throw new Error('O winget (Gerenciador de Pacotes do Windows) não está instalado. Instale o “Instalador de Aplicativo” pela Microsoft Store.');
  const ids = [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    for (const s of data.Sources || []) for (const p of s.Packages || []) ids.push(p.PackageIdentifier);
  } catch { /* sem resultado */ }
  try { fs.unlinkSync(file); } catch { /* ok */ }
  return ids;
}

function explain(code, out) {
  const hex = (code >>> 0).toString(16).toUpperCase();
  const map = {
    '8A15002B': 'Já está instalado e atualizado.',
    '8A150061': 'Já está instalado.',
    '8A150014': 'Pacote não encontrado no catálogo.',
    '8A150011': 'Falha no download. Verifique a internet.',
    '8A150056': 'A instalação foi cancelada (UAC recusado?).',
    '8A150010': 'O instalador terminou com erro.',
  };
  return map[hex] || (out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[-\\|/█▒ ]+$/.test(l)).slice(-2).join(' ') || `Código 0x${hex}`);
}

async function install(id) {
  if (!ALL_IDS.has(id)) throw new Error('Aplicativo fora do catálogo.');
  const source = SOURCES[id] || 'winget';
  const args = ['install', '--id', id, '-e', '--source', source, '--silent', '--accept-package-agreements', ...COMMON];
  const r = await run(args);
  if (r.missing) throw new Error('winget não encontrado neste Windows.');
  const ok = r.code === 0 || (r.code >>> 0) === 0x8a150061 || (r.code >>> 0) === 0x8a15002b;
  return { ok, message: ok ? 'Instalado com sucesso.' : explain(r.code, r.out) };
}

async function upgradeAll() {
  const r = await run(['upgrade', '--all', '--silent', '--accept-package-agreements', '--include-unknown', ...COMMON]);
  return { ok: r.code === 0 || (r.code >>> 0) === 0x8a15002b, message: r.code === 0 ? 'Apps atualizados.' : explain(r.code, r.out) };
}

module.exports = { CATALOG, GPU_DRIVERS, CPU_TOOLS, DOWNLOAD_URLS, installed, install, upgradeAll };
