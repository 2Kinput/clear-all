// "Desativar funções do Windows": ajustes reversíveis de privacidade, anúncios, desempenho e serviços.
// Cada item tem: check (expressão PS que retorna $true quando JÁ está otimizado), on (otimiza) e off (volta ao padrão).

const HELPERS = String.raw`
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
function RegGet([string]$path, [string]$name) { try { return (Get-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop).$name } catch { return $null } }
function RegSet([string]$path, [string]$name, $val, [string]$type = 'DWord') {
  if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
  New-ItemProperty -LiteralPath $path -Name $name -Value $val -PropertyType $type -Force -ErrorAction Stop | Out-Null
}
function RegDel([string]$path, [string]$name) { Remove-ItemProperty -LiteralPath $path -Name $name -ErrorAction SilentlyContinue }
function SvcExists([string]$n) { return [bool](Get-Service -Name $n -ErrorAction SilentlyContinue) }
function SvcDisabled([string]$n) { $s = Get-Service -Name $n -ErrorAction SilentlyContinue; if (-not $s) { return $null }; return ([string]$s.StartType -eq 'Disabled') }
function SvcOff([string]$n) {
  if (-not (SvcExists $n)) { return }
  Stop-Service -Name $n -Force -ErrorAction SilentlyContinue
  Set-Service -Name $n -StartupType Disabled -ErrorAction Stop
}
function SvcOn([string]$n, [string]$mode) {
  if (-not (SvcExists $n)) { return }
  sc.exe config $n start= $mode | Out-Null
  if ($mode -ne 'demand') { Start-Service -Name $n -ErrorAction SilentlyContinue }
}
$CDM = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'
$ADV = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
`;

const ITEMS = [
  /* ---------- Privacidade ---------- */
  {
    id: 'telemetry', cat: 'Privacidade', admin: true, rec: true,
    name: 'Telemetria (envio de dados de uso para a Microsoft)',
    desc: 'Reduz a coleta ao mínimo e desativa o serviço “Experiências do Usuário Conectado e Telemetria”.',
    check: "((RegGet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection' 'AllowTelemetry') -eq 0) -and (SvcDisabled 'DiagTrack')",
    on: "RegSet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection' 'AllowTelemetry' 0; SvcOff 'DiagTrack'",
    off: "RegDel 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection' 'AllowTelemetry'; SvcOn 'DiagTrack' 'auto'",
  },
  {
    id: 'adId', cat: 'Privacidade', rec: true,
    name: 'ID de publicidade',
    desc: 'Impede que apps usem seu ID para mostrar anúncios personalizados.',
    check: "(RegGet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo' 'Enabled') -eq 0",
    on: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo' 'Enabled' 0",
    off: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo' 'Enabled' 1",
  },
  {
    id: 'activity', cat: 'Privacidade', admin: true, rec: true,
    name: 'Histórico de atividades',
    desc: 'Para de registrar os apps e arquivos que você abre.',
    check: "(RegGet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' 'PublishUserActivities') -eq 0",
    on: "RegSet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' 'EnableActivityFeed' 0; RegSet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' 'PublishUserActivities' 0; RegSet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' 'UploadUserActivities' 0",
    off: "RegDel 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' 'EnableActivityFeed'; RegDel 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' 'PublishUserActivities'; RegDel 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' 'UploadUserActivities'",
  },
  {
    id: 'tailored', cat: 'Privacidade', rec: true,
    name: 'Experiências personalizadas com dados de diagnóstico',
    desc: 'A Microsoft deixa de usar seus dados para dicas e ofertas personalizadas.',
    check: "(RegGet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Privacy' 'TailoredExperiencesWithDiagnosticDataEnabled') -eq 0",
    on: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Privacy' 'TailoredExperiencesWithDiagnosticDataEnabled' 0",
    off: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Privacy' 'TailoredExperiencesWithDiagnosticDataEnabled' 1",
  },
  {
    id: 'deliveryP2P', cat: 'Privacidade', admin: true, rec: true,
    name: 'Enviar atualizações para outros PCs pela internet',
    desc: 'Impede que seu PC use sua internet para enviar partes de atualizações a computadores de outras pessoas.',
    check: "(RegGet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization' 'DODownloadMode') -eq 0",
    on: "RegSet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization' 'DODownloadMode' 0",
    off: "RegDel 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization' 'DODownloadMode'",
  },

  /* ---------- Anúncios e distrações ---------- */
  {
    id: 'suggestions', cat: 'Anúncios e distrações', rec: true,
    name: 'Anúncios, sugestões e apps instalados sem pedir',
    desc: 'Remove sugestões no Iniciar, dicas na tela de bloqueio e a instalação automática de apps “patrocinados”.',
    check: "((RegGet $CDM 'SystemPaneSuggestionsEnabled') -eq 0) -and ((RegGet $CDM 'SilentInstalledAppsEnabled') -eq 0)",
    on: "foreach ($n in 'SystemPaneSuggestionsEnabled','SilentInstalledAppsEnabled','SoftLandingEnabled','SubscribedContent-338388Enabled','SubscribedContent-338389Enabled','SubscribedContent-353694Enabled','SubscribedContent-353696Enabled','SubscribedContent-310093Enabled','RotatingLockScreenOverlayEnabled','PreInstalledAppsEnabled','OemPreInstalledAppsEnabled') { RegSet $CDM $n 0 }",
    off: "foreach ($n in 'SystemPaneSuggestionsEnabled','SilentInstalledAppsEnabled','SoftLandingEnabled','SubscribedContent-338388Enabled','SubscribedContent-338389Enabled','SubscribedContent-353694Enabled','SubscribedContent-353696Enabled','SubscribedContent-310093Enabled','RotatingLockScreenOverlayEnabled','PreInstalledAppsEnabled','OemPreInstalledAppsEnabled') { RegSet $CDM $n 1 }",
  },
  {
    id: 'nag', cat: 'Anúncios e distrações', rec: true,
    name: 'Tela “Vamos concluir a configuração do seu dispositivo”',
    desc: 'Para de oferecer Microsoft 365, OneDrive e Game Pass ao iniciar o Windows.',
    check: "(RegGet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\UserProfileEngagement' 'ScoobeSystemSettingEnabled') -eq 0",
    on: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\UserProfileEngagement' 'ScoobeSystemSettingEnabled' 0",
    off: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\UserProfileEngagement' 'ScoobeSystemSettingEnabled' 1",
  },
  {
    id: 'bing', cat: 'Anúncios e distrações', rec: true, explorer: true,
    name: 'Pesquisa na web (Bing) no menu Iniciar',
    desc: 'A pesquisa do Iniciar passa a mostrar só seus apps e arquivos — mais rápida.',
    check: "(RegGet 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer' 'DisableSearchBoxSuggestions') -eq 1",
    on: "RegSet 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer' 'DisableSearchBoxSuggestions' 1",
    off: "RegDel 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer' 'DisableSearchBoxSuggestions'",
  },
  {
    id: 'widgets', cat: 'Anúncios e distrações', admin: true, rec: true, explorer: true,
    name: 'Widgets (notícias e clima na barra de tarefas)',
    desc: 'Remove o painel de notícias, que fica carregando conteúdo em segundo plano.',
    check: "(RegGet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Dsh' 'AllowNewsAndInterests') -eq 0",
    on: "RegSet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Dsh' 'AllowNewsAndInterests' 0",
    off: "RegDel 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Dsh' 'AllowNewsAndInterests'",
  },
  {
    id: 'copilot', cat: 'Anúncios e distrações', explorer: true,
    name: 'Copilot do Windows',
    desc: 'Desativa o assistente Copilot integrado ao Windows.',
    check: "(RegGet 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot' 'TurnOffWindowsCopilot') -eq 1",
    on: "RegSet 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot' 'TurnOffWindowsCopilot' 1",
    off: "RegDel 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot' 'TurnOffWindowsCopilot'",
  },
  {
    id: 'edgeBg', cat: 'Anúncios e distrações', admin: true, rec: true,
    name: 'Microsoft Edge rodando em segundo plano',
    desc: 'Impede o Edge de ficar aberto escondido (Startup Boost) consumindo memória.',
    check: "((RegGet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge' 'StartupBoostEnabled') -eq 0) -and ((RegGet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge' 'BackgroundModeEnabled') -eq 0)",
    on: "RegSet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge' 'StartupBoostEnabled' 0; RegSet 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge' 'BackgroundModeEnabled' 0",
    off: "RegDel 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge' 'StartupBoostEnabled'; RegDel 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge' 'BackgroundModeEnabled'",
  },

  /* ---------- Desempenho ---------- */
  {
    id: 'bgApps', cat: 'Desempenho', rec: true,
    name: 'Apps da Store rodando em segundo plano',
    desc: 'Apps da Microsoft Store só funcionam quando estão abertos.',
    check: "(RegGet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' 'GlobalUserDisabled') -eq 1",
    on: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' 'GlobalUserDisabled' 1; RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Search' 'BackgroundAppGlobalToggle' 0",
    off: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' 'GlobalUserDisabled' 0; RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Search' 'BackgroundAppGlobalToggle' 1",
  },
  {
    id: 'startupDelay', cat: 'Desempenho', rec: true,
    name: 'Atraso dos programas de inicialização',
    desc: 'Remove a espera que o Windows faz antes de abrir os programas da inicialização.',
    check: "(RegGet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Serialize' 'StartupDelayInMSec') -eq 0",
    on: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Serialize' 'StartupDelayInMSec' 0",
    off: "Remove-Item -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Serialize' -Recurse -Force -ErrorAction SilentlyContinue",
  },
  {
    id: 'transparency', cat: 'Desempenho', rec: false,
    name: 'Efeitos de transparência',
    desc: 'Deixa barra de tarefas e menus sólidos. Alivia a placa de vídeo em PCs mais fracos.',
    check: "(RegGet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' 'EnableTransparency') -eq 0",
    on: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' 'EnableTransparency' 0",
    off: "RegSet 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' 'EnableTransparency' 1",
  },
  {
    id: 'animations', cat: 'Desempenho', rec: false, explorer: true,
    name: 'Animações de janelas e da barra de tarefas',
    desc: 'Janelas abrem e minimizam instantaneamente. Vale a partir do próximo login.',
    check: "((RegGet 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' 'MinAnimate') -eq '0') -and ((RegGet $ADV 'TaskbarAnimations') -eq 0)",
    on: "RegSet 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' 'MinAnimate' '0' 'String'; RegSet $ADV 'TaskbarAnimations' 0",
    off: "RegSet 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' 'MinAnimate' '1' 'String'; RegSet $ADV 'TaskbarAnimations' 1",
  },
  {
    id: 'hibernate', cat: 'Desempenho', admin: true, rec: false,
    name: 'Hibernação',
    desc: 'Apaga o arquivo hiberfil.sys (libera vários GB no disco C:). Também desliga a “Inicialização rápida”.',
    check: "(RegGet 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Power' 'HibernateEnabled') -eq 0",
    on: 'powercfg /hibernate off | Out-Null',
    off: 'powercfg /hibernate on | Out-Null',
  },

  /* ---------- Serviços ---------- */
  {
    id: 'sysmain', cat: 'Serviços', admin: true, rec: false,
    name: 'SysMain (Superfetch)',
    desc: 'Pré-carrega programas na memória. Em PCs com pouca RAM ou com uso de disco a 100%, desativar costuma ajudar.',
    check: "SvcDisabled 'SysMain'",
    on: "SvcOff 'SysMain'",
    off: "SvcOn 'SysMain' 'auto'",
  },
  {
    id: 'search', cat: 'Serviços', admin: true, rec: false, warn: true,
    name: 'Indexação da Pesquisa do Windows',
    desc: 'Para de indexar arquivos (menos uso de disco). A pesquisa de arquivos fica mais lenta e o Outlook pode ser afetado.',
    check: "SvcDisabled 'WSearch'",
    on: "SvcOff 'WSearch'",
    off: "SvcOn 'WSearch' 'delayed-auto'",
  },
  {
    id: 'maps', cat: 'Serviços', admin: true, rec: true,
    name: 'Gerenciador de Mapas Baixados',
    desc: 'Serviço de mapas offline, raramente usado.',
    check: "SvcDisabled 'MapsBroker'",
    on: "SvcOff 'MapsBroker'",
    off: "SvcOn 'MapsBroker' 'delayed-auto'",
  },
  {
    id: 'fax', cat: 'Serviços', admin: true, rec: true,
    name: 'Fax',
    desc: 'Serviço de envio de fax.',
    check: "SvcDisabled 'Fax'",
    on: "SvcOff 'Fax'",
    off: "SvcOn 'Fax' 'demand'",
  },
  {
    id: 'retailDemo', cat: 'Serviços', admin: true, rec: true,
    name: 'Modo de demonstração de loja',
    desc: 'Serviço usado só em PCs de exposição em lojas.',
    check: "SvcDisabled 'RetailDemo'",
    on: "SvcOff 'RetailDemo'",
    off: "SvcOn 'RetailDemo' 'demand'",
  },
  {
    id: 'xbox', cat: 'Serviços', admin: true, rec: false, warn: true,
    name: 'Serviços do Xbox',
    desc: 'Desative só se você não usa o app Xbox / Game Pass (os jogos do Xbox no PC param de funcionar).',
    check: "(SvcDisabled 'XblAuthManager') -and (SvcDisabled 'XblGameSave') -and (SvcDisabled 'XboxNetApiSvc')",
    on: "SvcOff 'XblAuthManager'; SvcOff 'XblGameSave'; SvcOff 'XboxNetApiSvc'; SvcOff 'XboxGipSvc'",
    off: "SvcOn 'XblAuthManager' 'demand'; SvcOn 'XblGameSave' 'demand'; SvcOn 'XboxNetApiSvc' 'demand'; SvcOn 'XboxGipSvc' 'demand'",
  },
];

const BY_ID = Object.fromEntries(ITEMS.map((i) => [i.id, i]));

const STATUS = HELPERS + String.raw`
$st = [ordered]@{}
` + ITEMS.map((i) => `try { $v = (${i.check}); $st['${i.id}'] = $(if ($v -eq $null) { $null } else { [bool]$v }) } catch { $st['${i.id}'] = $null }`).join('\n') + String.raw`
$result = [ordered]@{ isAdmin = $isAdmin; status = $st }
`;

function apply(ids, on) {
  const list = ids.map((id) => BY_ID[id]).filter(Boolean);
  if (!list.length) throw new Error('Nada selecionado.');
  return HELPERS + String.raw`
$report = New-Object System.Collections.ArrayList
` + list.map((i) => String.raw`
try {
  ${i.admin ? "if (-not $isAdmin) { throw 'Requer administrador.' }" : ''}
  ${on ? i.on : i.off}
  [void]$report.Add([ordered]@{ id = '${i.id}'; ok = $true; error = $null })
} catch { [void]$report.Add([ordered]@{ id = '${i.id}'; ok = $false; error = [string]$_.Exception.Message }) }`).join('\n') + String.raw`
$st = [ordered]@{}
` + ITEMS.map((i) => `try { $v = (${i.check}); $st['${i.id}'] = $(if ($v -eq $null) { $null } else { [bool]$v }) } catch { $st['${i.id}'] = $null }`).join('\n') + String.raw`
$result = [ordered]@{ items = @($report); status = $st }
`;
}

const RESTORE_POINT = String.raw`
$err = $null
try {
  Enable-ComputerRestore -Drive ($env:SystemDrive + '\') -ErrorAction SilentlyContinue
  Checkpoint-Computer -Description 'Clear All - antes de otimizar o Windows' -RestorePointType MODIFY_SETTINGS -ErrorAction Stop
} catch { $err = $_.Exception.Message }
$result = [ordered]@{ error = $err }
`;

const RESTART_EXPLORER = String.raw`
Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
if (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }
$result = $true
`;

// Versão enviada para a interface (sem os scripts).
const PUBLIC = ITEMS.map(({ id, cat, name, desc, admin, rec, warn, explorer }) => ({ id, cat, name, desc, admin: !!admin, rec: !!rec, warn: !!warn, explorer: !!explorer }));

module.exports = { ITEMS, BY_ID, PUBLIC, STATUS, apply, RESTORE_POINT, RESTART_EXPLORER };
